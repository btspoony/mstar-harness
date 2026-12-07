/** see skills/mstar-artifacts/references/status-and-residuals.md
 * Engine artifact store — type-only persist port (HostAdapter pattern).
 * JSON coordination docs (review and unrelated `json`) round-trip through an
 * `ArtifactStore`; the default `FsStore` keeps today's `.mstar/` paths and
 * atomic write semantics. No concrete non-FS adapter lives in this package
 * (roadmap §8.4 discipline), and an injected one stays a body store: its data
 * ports are guarded at the canonical control targets, never at a root the
 * injector claims.
 *
 * The former `status` / `snapshot` writer kinds are gone: the legacy root
 * `status.json` and `workflows/<id>/snapshot.json` documents are migration
 * sources / retained history that no store round-trip writes. Their exact
 * paths survive only as the protected-target classification used by the
 * `json` escape hatch, so an alias cannot dodge the coordination boundary.
 */
import { existsSync, readdirSync, unlinkSync } from "node:fs";
import type { Dirent } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { readJson, writeJson } from "../../kernel/core.js";
import { mainWorktreeRoot, realpathNearest } from "../../kernel/git-probe.js";
import { CoordinationError, assertProtectedWriteAuthorized, canonicalTarget, type ProtectedWriteKind } from "../../kernel/coordination-primitives.js";
import { resolveProcessHarnessDir } from "./coordination.js";
import {
  assertSafePathComponent,
  resolveHarnessDir,
  resolveProjectDir,
  resolveWorkflowDir,
} from "../../kernel/path.js";

/** Store artifact kinds: the governed `review` documents and the `json`
 * escape hatch (a caller-supplied absolute path). The former `status` /
 * `snapshot` migration-staging kinds and the `residuals` kind are retired:
 * `store.db` is the findings/execution authority, and the legacy files are
 * migration history that must never be recreated. */
export type ArtifactKind = "review" | "json";

/** Legacy root status document path (`{HARNESS_DIR}/status.json`). Only
 * reachable through the protected-target classification of a `json` alias. */
export function legacyStatusDocPath(harnessRoot: string): string {
  return join(harnessRoot, "status.json");
}

/** Stable key inside the kind. Review id or absolute `json` path. */
export type ArtifactRef = {
  kind: ArtifactKind;
  key: string;
};

/** A store document: the ref plus the payload and an optional schema id. */
export type ArtifactDoc<T = unknown> = ArtifactRef & {
  payload: T;
 /** see docs/specs/architecture/store-authority.md - Optional content-type / schema id (e.g. mstar.review/v1). */
  schema?: string;
};

/** Type-only persist contract (HostAdapter pattern). `put` / `get` /
 * `delete` are async-only — a network-backed store never needs a sync
 * facade (architect-locked 2026-08-27: no `putSync` anywhere). `list?`
 * is optional enumeration (D4): stores that cannot enumerate decline by
 * omitting the member — callers probe `typeof store.list === "function"`
 * (same pattern as `delete?`). */
export interface ArtifactStore {
  put(doc: ArtifactDoc): Promise<void>;
  get<T = unknown>(ref: ArtifactRef): Promise<T | undefined>;
  delete?(ref: ArtifactRef): Promise<void>;
  /** see docs/specs/architecture/store-authority.md - Enumerate refs of `kind`, sorted by key ascending (spec D4). Uniform
 * rule: report what exists — missing backing dir/file → `[]`; every
 * listed key round-trips through `get`. `json` is not enumerable. */
  list?(kind: ArtifactKind): Promise<ArtifactRef[]>;
}

/** see docs/specs/architecture/store-authority.md - Plan-shaped review key detector (architect-locked 2026-08-27): full
 * match of the single-segment key against the existing `plan_id` shape,
 * evaluated after the key passes `assertSafePathComponent`. */
const PLAN_SHAPED_KEY_RE = /^[0-9]{8}-[a-z0-9-]+$/;

/** see docs/specs/architecture/store-authority.md - The single kind-admission rule (one home for the retirement refusal). The
 * type no longer admits the retired kinds, but a runtime caller — a JavaScript
 * consumer or an already-compiled adapter — must be refused by kind alone,
 * before any path mapping or delegation, rather than silently resolving or
 * forwarding a legacy target. */
function assertKindAdmitted(kind: string): void {
  if (kind === "residuals") {
    throw new Error(
      "ArtifactStore no longer persists project registers \u2014 the collaboration issue authority is the only findings authority; a residuals.json is migration history",
    );
  }
  if (kind === "status" || kind === "snapshot") {
    throw new CoordinationError(
      "coordination.direct-write-refused",
      "ArtifactStore no longer admits status or snapshot kinds \u2014 root status.json and workflow snapshot.json are read-only legacy sources. Run mstar schema --help for the supported native workflow and plan mutation contracts.",
      { kind },
    );
  }
}

/** see docs/specs/architecture/store-authority.md — The owner is the checkout whose harness/corpus directory this path traverses first.
 * A bare `plans/` counts only when it carries legacy harness state; an ordinary
 * documentation `plans` directory is not a checkout marker. */
function harnessOwnerOf(target: string): string | null {
  const segments = target.split(sep);
  const index = segments.findIndex((segment, position) => {
    if (segment === ".mstar" || segment === ".agents" || segment === ".plans") return true;
    if (segment !== "plans") return false;
    const dir = segments.slice(0, position + 1).join(sep) || sep;
    if (!existsSync(join(dir, "status.json"))) return false;
    // see docs/specs/architecture/store-authority.md — a legacy plans-rooted harness is the checkout root's direct child;
    // every checkout (plain or linked) carries `.git`, while an ordinary documentation tree does not.
    return existsSync(join(dirname(dir), ".git"));
  });
  if (index <= 0) return null;
  return segments.slice(0, index).join(sep) || sep;
}

/** why: machine consumers branch on codes; a plain message would be the only signal. */
export class CrossRootRefusedError extends Error {
  readonly code = "store.cross-root-refused";
  constructor(message: string) {
    super(message);
    this.name = "CrossRootRefusedError";
  }
}

/** why: Map an artifact ref to its file path under `harnessRoot` (the store contract — the single kind→path
 * mapping). Exported so host adapters import the contract instead of
 * re-deriving it textually. */
export function resolveArtifactPath(harnessRoot: string, ref: ArtifactRef): string {
  const { kind, key } = ref;
  assertKindAdmitted(kind as string);
  if (kind === "json") {
    // see docs/specs/architecture/store-authority.md - escape hatch — caller-supplied absolute path. Not a user-facing AC.
    if (!isAbsolute(key)) {
      throw new Error(`ArtifactStore json key must be an absolute path \u2014 got ${JSON.stringify(key)}`);
    }
    if (key.split(/[\\/]+/).includes("..")) {
      throw new Error(`ArtifactStore json key must not contain ".." segments \u2014 got ${JSON.stringify(key)}`);
    }
    // see docs/specs/architecture/store-authority.md - a json key is an absolute escape hatch, but never a cross-checkout
    // one — ownership is the checkout that owns the FIRST harness marker in the
    // path, so a nested checkout inside the selected one is still foreign.
    const keyReal = realpathNearest(resolve(key));
    const rootReal = realpathNearest(resolve(harnessRoot));
    const selectedOwner = harnessOwnerOf(rootReal) ?? dirname(rootReal);
    const keyOwner = harnessOwnerOf(keyReal);
    if (keyOwner !== null && keyOwner !== selectedOwner) {
      // see docs/specs/architecture/store-authority.md - a linked worktree shares the selected repository's main root, so
      // its tracked plans are the same checkout; a different repo stays foreign.
      // Another harness root (`.mstar`) is never writable through this port.
      const selectedMain = mainWorktreeRoot(selectedOwner);
      const keyMain = mainWorktreeRoot(keyOwner);
      const sameRepo = selectedMain !== null && keyMain !== null && selectedMain === keyMain;
      if (!sameRepo) {
        throw new CrossRootRefusedError(`${key} belongs to another checkout's harness state; select that checkout's root instead of routing around it`);
      }
      if (keyReal.includes(`${sep}.mstar${sep}`)) {
        // see docs/specs/architecture/store-authority.md - a linked worktree's process root is not selectable and its state
        // belongs to the main worktree — name the recovery that actually works.
        throw new CrossRootRefusedError(`${key} is another worktree's process root; harness state belongs to the main worktree. Run \`mstar path resolve\` and use its controlHarnessDir.`);
      }
    }
    return key;
  }
  assertSafePathComponent(key, "ArtifactStore key");
 // see docs/specs/architecture/store-authority.md - kind === "review" — product-locked table: plan-shaped
 // key → {HARNESS_DIR}/sdd/<key>/review/report.json; other keys →
 // {HARNESS_DIR}/sdd/_reviews/<key>.json. Never a key-less
 // {SDD_DIR}/review/report.json (that would clobber every review).
  if (PLAN_SHAPED_KEY_RE.test(key)) {
    return join(harnessRoot, "sdd", key, "review", "report.json");
  }
  return join(harnessRoot, "sdd", "_reviews", `${key}.json`);
}

/** see docs/specs/architecture/store-authority.md - Directory names directly under `dir` — `[]` when the backing dir is
 * missing (D4 uniform rule: enumerate what exists, never throw). */
function listDirNames(dir: string): string[] {
  return readDirEntries(dir)
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

/** see docs/specs/architecture/store-authority.md - Keys for the `*.json` files directly under `dir` (extension stripped) —
 * `[]` when the backing dir is missing. */
function listJsonKeys(dir: string): string[] {
  return readDirEntries(dir)
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => entry.name.slice(0, -".json".length));
}

/** see docs/specs/architecture/store-authority.md - Read dir entries, or `[]` when the path is gone (ENOENT) or not a
 * directory (ENOTDIR). No `existsSync` pre-check: a dir removed between
 * check and readdir would throw ENOENT out of `list`, breaking the D4
 * "missing backing → `[]`" rule (greptile P1) — catch it instead. Other
 * errors (EACCES, …) still throw. */
function readDirEntries(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return [];
    throw error;
  }
}

/** see docs/specs/architecture/store-authority.md - Refuse a `json` alias (`--json <abs path>`, symlink) whose CANONICAL
 * target is a `residuals.json` under the resolved project dir — it must not
 * recreate the legacy authority; it refuses, it never falls through to an
 * ordinary write. The retired `residuals` KIND itself is refused by
 * `assertKindAdmitted`, which every caller applies first. */
function assertNotRetiredRegisterTarget(root: string, ref: ArtifactRef, filePath: string): void {
  if (ref.kind === "json") {
    const canonical = canonicalTarget(filePath);
    if (basename(canonical) !== "residuals.json") return;
    const projectDir = canonicalTarget(resolveProjectDir(root, { harnessDir: root }));
    if (canonical.startsWith(`${projectDir}${sep}`)) {
      throw new Error(
        `refusing to persist ${canonical} through a json alias \u2014 project registers are retired migration history; the collaboration issue authority is the only findings authority`,
      );
    }
  }
}

/** see docs/specs/architecture/store-authority.md
 * Protected document class of a resolved target (spec §C4): the legacy
 * coordination documents. Only a `json` alias
 * (`--json <abs path>`, symlink) can reach them, and it is classified by its
 * CANONICAL target against the resolved protected roots, so no alias can dodge
 * the boundary. `review` and unrelated `json` keep current behavior.
 */
function protectedKindOf(root: string, ref: ArtifactRef, filePath: string): ProtectedWriteKind | null {
  if (ref.kind !== "json") return null;
  const canonical = canonicalTarget(filePath);
  if (canonical === canonicalTarget(legacyStatusDocPath(root))) return "root";
  const workflowDir = canonicalTarget(resolveWorkflowDir(root, { harnessDir: root }));
  if (basename(canonical) === "snapshot.json" && canonical.startsWith(`${workflowDir}${sep}`)) return "snapshot";
  return null;
}

/** see docs/specs/architecture/store-authority.md - Resolve the get-path for `key` through the single path table, or
 * `undefined` when the name is outside the safe path-component charset.
 * Enumeration probes every discovered name through this guard: a stray unsafe
 * name is skipped — never thrown, never advertised —
 * so every listed key round-trips through `get`. */
function tryResolveGetPath(root: string, kind: ArtifactKind, key: string): string | undefined {
  try {
    return resolveArtifactPath(root, { kind, key });
  } catch {
    return undefined;
  }
}

/** see docs/specs/architecture/store-authority.md
 * Every store `createFsStore` built. Membership is what marks a store as the
 * filesystem adapter, and it is the ONLY thing that does: an injected store's
 * own `root` claim is not evidence, because any custom store can name any
 * root — the protected-target guard below therefore resolves the root it
 * consults itself.
 */
const fsStoreInstances = new WeakSet<ArtifactStore>();

/** Default local adapter: maps kinds to the existing `.mstar/` paths.
 * `put` uses the sync `writeJson` (atomic temp+rename unchanged) and
 * returns a resolved Promise; no lock is taken anywhere (architect-locked
 * 2026-08-27). `get` mirrors `readJson`: missing file → `undefined`,
 * malformed JSON → throw with the path in the message. The returned store
 * also exposes its resolved `root`; `root` is not part of the
 * `ArtifactStore` contract.
 * `list` enumerates per the D4 table: report what exists — missing
 * backing dir/file → `[]`, `json` throws, keys sorted ascending. */
export function createFsStore(harnessRoot: string): ArtifactStore & { root: string } {
  const root = resolve(harnessRoot);
  const store: ArtifactStore & { root: string } = {
    root,
    async put(doc: ArtifactDoc): Promise<void> {
 // see docs/specs/architecture/store-authority.md - D3 schema fail-loud: FsStore writes only `doc.payload`, so it
 // cannot persist the envelope schema id honestly — refuse instead of
 // silently dropping it. `doc.schema` ≠ `payload.schema`: a review
 // envelope's inner "schema" is payload data and stays unaffected.
 // Canonical message (single home: spec store-contract-completion D3).
      if (doc.schema !== undefined) {
        throw new Error(
          "FsStore does not persist schema ids \u2014 omit --schema or inject a store module that persists it",
        );
      }
      const filePath = resolveArtifactPath(root, doc);
      assertNotRetiredRegisterTarget(root, doc, filePath);
      // see docs/specs/architecture/store-authority.md - Legacy protected documents may be written only inside their own
      // private authorization context (never through a raw store port).
      const protectedKind = protectedKindOf(root, doc, filePath);
      if (protectedKind !== null) {
        assertProtectedWriteAuthorized(filePath, "put", protectedKind);
      }
      writeJson(filePath, doc.payload);
    },
    async get<T = unknown>(ref: ArtifactRef): Promise<T | undefined> {
      const filePath = resolveArtifactPath(root, ref);
      // see docs/specs/architecture/store-authority.md - Retired project-register aliases are never served as body documents.
      assertNotRetiredRegisterTarget(root, ref, filePath);
      if (!existsSync(filePath)) return undefined;
      return readJson(filePath) as unknown as T;
    },
    async delete(ref: ArtifactRef): Promise<void> {
      const filePath = resolveArtifactPath(root, ref);
      assertNotRetiredRegisterTarget(root, ref, filePath);
      const protectedKind = protectedKindOf(root, ref, filePath);
      if (protectedKind !== null) {
        assertProtectedWriteAuthorized(filePath, "delete", protectedKind);
      }
      if (existsSync(filePath)) unlinkSync(filePath);
    },
    async list(kind: ArtifactKind): Promise<ArtifactRef[]> {
 // see docs/specs/architecture/store-authority.md - json keys are caller-supplied absolute paths — nothing to
 // enumerate (canonical message, single home: spec D4).
      if (kind === "json") {
        throw new Error("ArtifactStore json keys are absolute paths and cannot be listed");
      }
      // see docs/specs/architecture/store-authority.md - Retired kinds are refused by the single path table (one home for the
      // refusal), before any enumeration.
      resolveArtifactPath(root, { kind, key: "root" });
      const keys: string[] = [];
      // see docs/specs/architecture/store-authority.md - review — union enumeration (D4), single detector (PLAN_SHAPED_KEY_RE),
      // same sdd root as the path table.
      const sddDir = join(root, "sdd");
      // see docs/specs/architecture/store-authority.md - (a) flat keys from _reviews/<key>.json. Plan-shaped names are excluded:
      // get routes such a key to <key>/review/report.json, so listing the
      // _reviews file would advertise an unreachable key.
      for (const key of listJsonKeys(join(sddDir, "_reviews"))) {
        if (!PLAN_SHAPED_KEY_RE.test(key) && tryResolveGetPath(root, kind, key) !== undefined) {
          keys.push(key);
        }
      }
      // see docs/specs/architecture/store-authority.md - (b) plan-shaped dirs carrying <dir>/review/report.json.
      for (const name of listDirNames(sddDir)) {
        if (PLAN_SHAPED_KEY_RE.test(name)) {
          // see docs/specs/architecture/store-authority.md - PLAN_SHAPED_KEY_RE is a subset of the safe charset, so this probe
          // never throws — same uniform guard as the other arms.
          const getPath = tryResolveGetPath(root, kind, name);
          if (getPath !== undefined && existsSync(getPath)) keys.push(name);
        }
      }
      return keys.sort().map((key) => ({ kind, key }));
    },
  };
  fsStoreInstances.add(store);
  return store;
}

/** see docs/specs/architecture/store-authority.md - In-process injected store (Inspector / tests); `undefined` resets to
 * the default FsStore. A non-FsStore is guarded (see `guardedInjectedStore`),
 * so `injectedStore` always holds the wrapper the accessors serve. */
let injectedStore: ArtifactStore | undefined;

/** see docs/specs/architecture/store-authority.md
 * The canonical CONTROL harness root this process resolves to. Discover from
 * cwd before selecting a store: linked feature worktrees and artifact
 * directories must still consult the main worktree's execution authority.
 */
function processControlRoot(): string {
  return resolveProcessHarnessDir(process.cwd()) ?? resolve(process.cwd());
}

/** see docs/specs/architecture/store-authority.md
 * Prevent custom stores from recreating or aliasing the retired project
 * register. The legacy status/snapshot documents stay unreachable except
 * through their own authorization boundary.
 */
function assertInjectedAccessAllowed(ref: ArtifactRef): void {
  // see docs/specs/architecture/store-authority.md - The retired-kind refusal is the same rule the FsStore path table applies
  // (`resolveArtifactPath` → `assertKindAdmitted`): an injected store must not
  // forward a kind the engine no longer admits, whatever a caller's TypeScript
  // union claims. Applied before the canonical target classification, so a
  // status/snapshot request never reaches a delegated port.
  assertKindAdmitted(ref.kind as string);
  if (ref.kind !== "json") return;
  assertNotRetiredRegisterTarget(processControlRoot(), ref, ref.key);
}

/**
 * Guard a non-FsStore store's data ports. The wrapper delegates `list` when the
 * injected store implements it and keeps the optional members absent when the
 * injected store declines them, and it deliberately exposes **no** `root`: a
 * custom adapter's `root` is a claim about a directory it may not write to at
 * all, while consumers read a string `root` as the FsStore capability that
 * authorizes the direct byte/CAS and `--versioned` routes. Dropping the claim
 * makes an injected adapter a body
 * store by construction; the engine-created FsStore is served unwrapped and
 * keeps its own root.
 */
export function guardInjectedStore(store: ArtifactStore): ArtifactStore {
  const guarded: ArtifactStore = {
    async put(doc: ArtifactDoc): Promise<void> {
      assertInjectedAccessAllowed(doc);
      return store.put(doc);
    },
    async get<T = unknown>(ref: ArtifactRef): Promise<T | undefined> {
      assertInjectedAccessAllowed(ref);
      return store.get<T>(ref);
    },
  };
  const remove = store.delete;
  if (remove !== undefined) {
    guarded.delete = async (ref: ArtifactRef): Promise<void> => {
      assertInjectedAccessAllowed(ref);
      return remove.call(store, ref);
    };
  }
  const list = store.list;
  if (list !== undefined) {
    // see docs/specs/architecture/store-authority.md - Async like every other port (and like FsStore.list), so a refused kind
    // rejects rather than throwing through a caller's promise chain.
    guarded.list = async (kind: ArtifactKind): Promise<ArtifactRef[]> => {
      assertKindAdmitted(kind as string);
      return list.call(store, kind);
    };
  }
  return guarded;
}

/** Inject the active store. An `FsStore` guards its own protected targets from
 * its own root and keeps the root capability consumers verify against, so it is
 * served as it is; any other store is wrapped in the canonical control-target
 * guard and keeps no root claim (see `guardInjectedStore`). */
export function setArtifactStore(store: ArtifactStore | undefined): void {
  injectedStore = store === undefined || fsStoreInstances.has(store) ? store : guardInjectedStore(store);
}

/** The active store: the injected one when set, otherwise a lazily
 * created `FsStore` from `resolveHarnessDir(process.cwd())`. A `null`
 * resolution throws the same fail-loud "harness dir not found" style as
 * `resolveHarnessSubdir` — never a silent cwd fallback. */
export function getArtifactStore(): ArtifactStore {
  if (injectedStore !== undefined) return injectedStore;
  const root = resolveHarnessDir(process.cwd());
  if (root === null) {
    throw new Error(
      `harness dir not found from ${resolve(process.cwd())} \u2014 cannot create the default FsStore (run \`mstar harness scaffold\` from the repository, or pass opts.harnessDir)`,
    );
  }
  return createFsStore(root);
}

/** see docs/specs/architecture/store-authority.md - Trust boundary (architect-locked 2026-08-27): `loadStoreModule` accepts
 * filesystem paths only. Any URI scheme (`http:`, `https:`, `file:`,
 * `data:`, `node:`, ...) is rejected before `import()` — no remote loader. */
const URI_SCHEME_RE = /^[A-Za-z][A-Za-z0-9+.-]*:/;

/** see docs/specs/architecture/store-authority.md - Structural check: the loaded value must implement `put` + `get` as
 * functions (the store contract). */
function isArtifactStore(value: unknown): value is ArtifactStore {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as ArtifactStore).put === "function" &&
    typeof (value as ArtifactStore).get === "function"
  );
}

/** Load a store module from a filesystem path (the store module-loading trust boundary). Resolves against cwd; rejects empty values and any
 * URI scheme before `import()`; throws when the file is missing. Accepts a
 * `createArtifactStore` named export, a default-exported factory, or a
 * default-exported object; the result is structurally verified (`put` +
 * `get` functions) before use.
 *
 * CJS interop: `import()` of a CommonJS module surfaces `module.exports`
 * as `default` (plus statically detected named exports on the namespace);
 * the `?? mod` fallback covers loaders that surface `module.exports`
 * directly as the namespace. No loader protocol beyond `import()`. */
export async function loadStoreModule(modulePath: string): Promise<ArtifactStore> {
  if (modulePath === "") {
    throw new Error("loadStoreModule: module path must not be empty");
  }
  if (URI_SCHEME_RE.test(modulePath)) {
    throw new Error(
      `loadStoreModule: only filesystem paths are allowed \u2014 got ${JSON.stringify(modulePath)} (URI schemes such as http:/https:/file: are rejected)`,
    );
  }
  const resolved = resolve(modulePath);
  if (!existsSync(resolved)) {
    throw new Error(`loadStoreModule: module file not found \u2014 ${JSON.stringify(resolved)}`);
  }
 // see docs/specs/architecture/store-authority.md - The module path is runtime-selected (CLI --store / MSTAR_STORE_MODULE),
 // so a static import cannot name it; dynamic import() is the loader.
  const mod = (await import(resolved)) as Record<string, unknown>;
  const candidate = mod.createArtifactStore ?? mod.default ?? mod;
  const store = typeof candidate === "function" ? await (candidate as () => unknown)() : candidate;
  if (!isArtifactStore(store)) {
    throw new Error(
      `loadStoreModule: module ${JSON.stringify(resolved)} does not export an ArtifactStore \u2014 expected a createArtifactStore named export, a default factory, or a default object with put() and get() functions`,
    );
  }
  return store;
}
