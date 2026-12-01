import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Severity levels used across harness validation results.
 *
 * Machine SSOT — `mstar-artifacts/references/status-and-residuals.md`
 * § "Residual findings: `severity` (SSOT, machine field)" defines the same
 * five lowercase-English values; `warning` / `Major` / any other value are
 * forbidden in JSON severity fields.
 */
export type Severity = "critical" | "high" | "medium" | "low" | "nit";

/**
 * Total order, heavy → light (spec: status-and-residuals.md § severity):
 * `critical` > `high` > `medium` > `low` > `nit`; `nit` is informational.
 */
export const SEVERITY_ORDER: readonly Severity[] = ["critical", "high", "medium", "low", "nit"];

/**
 * Result of one harness validation check.
 *
 * Shape per roadmap §8.5 C4:
 * `{ ok: boolean, severity, code, message, fix? }`. v1 enforcement is
 * non-blocking: callers (CLI output readers, host hooks) surface it as a
 * warning, never a hard stop.
 */
export type ValidationResult = {
  ok: boolean;
  severity: Severity;
  code: string;
  message: string;
  fix?: string;
  /**
   * The document this violation is about, when a check walks a TREE and one row
   * covers many files (`lintSpecsTree`): the tree-relative path, or `README.md`
   * for an index-level finding. A single-document check leaves it unset — its
   * caller already knows the file.
   */
  file?: string;
  /**
   * Backward-compat alias codes for the same violation, emitted by the
   * engine's single parser (e.g. the Slice-2 `assignment.presence.*`
   * namespace kept as aliases on the three core Assignment field
   * violations — see `dispatch.requireField`). Consumers keyed off either
   * namespace see exactly ONE violation per missing field.
   */
  aliases?: readonly string[];
  /**
   * Terminal refusal flag: when `true`, this result is a veto independent of
   * enforcement — there is no verified input to evaluate, so a caller that
   * can refuse an action MUST refuse without consulting `applyEnforcement`
   * or any hard/soft setting. Emitted by `readAssignmentSource` for its
   * source-resolution refusals.
   * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
   */
  terminal?: boolean;
};

/**
 * Aggregate of validation checks for one gate (spec: roadmap §8.2 core row).
 * `ok` is the gate verdict over `violations` — a gate with any violation
 * does not pass.
 *
 * `hardBlocked` (Slice 5 / roadmap §8.5 C4 + D2) is the hard-enforcement
 * overlay: `true` when the gate has violations AND the caller requested hard
 * mode via `applyEnforcement`. Absent/`false` means warn-only — the caller
 * may proceed with a warning. A caller that can refuse an action MUST refuse
 * when `hardBlocked === true`.
 */
export type GateResult = {
  ok: boolean;
  violations: ValidationResult[];
  hardBlocked?: boolean;
};

/**
 * Apply hard-enforcement semantics to a gate result (roadmap §8.5 C4/D2):
 * `hardBlocked` is `true` exactly when `hard` is requested AND the gate has
 * violations. `ok` and `violations` are preserved — enforcement is an
 * overlay on the verdict, never a re-validation. When `hard` is false
 * (flag absent/unset) the result is warn-only (`hardBlocked: false`), so
 * rollback is simply unsetting the flag. Returns a NEW result; the input
 * gate is not mutated.
 */
export function applyEnforcement(gate: GateResult, opts: { hard: boolean }): GateResult {
  return { ...gate, hardBlocked: opts.hard && gate.violations.length > 0 };
}

/**
 * Read and parse a JSON document. Missing or empty files read as `{}`
 * (same contract as the CLI helper this consolidates); malformed JSON
 * throws with the file path in the message.
 */
export function readJson(filePath: string): Record<string, unknown> {
  if (!existsSync(filePath)) return {};
  const content = readFileSync(filePath, "utf8").trim();
  if (!content) return {};
  try {
    return JSON.parse(content) as Record<string, unknown>;
  } catch (error) {
    throw new Error(`Invalid JSON in ${filePath}: ${(error as Error).message}`);
  }
}

/**
 * Serialize `value` as pretty JSON with a trailing newline and write it
 * atomically: temp file in the same directory, then rename over the target.
 * Creates parent directories as needed; on failure the temp file is removed
 * and the error rethrown, so the target is never partially written.
 *
 * Durability note : no fsync before the rename — atomicity (no
 * partial file) is guaranteed by the same-dir temp + rename, but a power
 * loss immediately after rename may lose the write. Acceptable for
 * coordination files (status.json) whose writers re-read + verify the
 * stored state; revisit if the harness moves to a filesystem without
 * rename-atomicity guarantees.
 */
export function writeJson<T>(filePath: string, value: T): void {
  const parent = dirname(filePath);
  mkdirSync(parent, { recursive: true });
  const tmp = join(parent, `.${basename(filePath)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    renameSync(tmp, filePath);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
      // temp file already renamed away or never created — nothing to clean
    }
    throw error;
  }
}

/**
 * Resolve the project root by walking up from `startDir` (default: cwd) to
 * the nearest ancestor containing `package.json` or `bun.lock`. Falls back
 * to the resolved `startDir` when no marker exists up to the filesystem root.
 */
export function resolveProjectRoot(startDir: string = process.cwd()): string {
  const start = resolve(startDir);
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, "package.json")) || existsSync(join(dir, "bun.lock"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return start;
    dir = parent;
  }
}

/**
 * Locate the monorepo root `package.json` (`name: "morning-star"`) by walking
 * up from a start directory. Works from source and from any bundled output
 * layout (`import.meta.url` anchors the walk at the module's own location).
 */
function findRootPackageJson(startDir: string): string | null {
  let dir = startDir;
  for (;;) {
    const candidate = resolve(dir, "package.json");
    try {
      const pkg = JSON.parse(readFileSync(candidate, "utf8")) as { name?: string };
      if (pkg.name === "morning-star") return candidate;
    } catch {
      // not a parseable manifest — keep walking up
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Resolve the harness version from a module directory: the module's OWN
 * manifest first (`<moduleDir>/../package.json` — always shipped by npm,
 * e.g. `node_modules/@mstar-harness/engine/package.json` next to
 * `dist/engine.js`, or the CLI/opencode package.json next to their bundles),
 * falling back to the monorepo root `morning-star` `package.json` walk.
 * The single-version invariant makes both equivalent in-repo; the
 * own-manifest-first order fixes published installs, where no
 * `morning-star` manifest exists anywhere above `node_modules` and the walk
 * alone would regress to `"0.0.0"`. */
export function harnessVersionFrom(moduleDir: string): string {
  return harnessVersionOrNullFrom(moduleDir) ?? "0.0.0";
}

/**
 * The same resolution as `harnessVersionFrom`, without the invented
 * `"0.0.0"` fallback: `null` when no owning manifest declares a version.
 *
 * A fact that cannot be established must not be fabricated — an attestation
 * consumer row carries this value into a durable receipt, so it uses this
 * variant and refuses instead (`activation-provisioning.ts`). The fallback
 * spelling survives only in `harnessVersionFrom`, whose consumers print a
 * version rather than record it as evidence.
 */
export function harnessVersionOrNullFrom(moduleDir: string): string | null {
  const ownManifest = join(moduleDir, "..", "package.json");
  try {
    const pkg = JSON.parse(readFileSync(ownManifest, "utf8")) as { version?: string };
    if (typeof pkg.version === "string" && pkg.version !== "") return pkg.version;
  } catch {
    // no own manifest (e.g. source layout without package.json) — fall through
  }
  const root = findRootPackageJson(moduleDir);
  if (root === null) return null;
  try {
    const pkg = JSON.parse(readFileSync(root, "utf8")) as { version?: string };
    return typeof pkg.version === "string" && pkg.version !== "" ? pkg.version : null;
  } catch {
    return null;
  }
}

/**
 * Read the harness version (own-manifest first — see `harnessVersionFrom`).
 *
 * Single source for the harness version inside TS (roadmap §8.5 C6, moved
 * from `packages/cli/src/utils.ts`); the CLI re-exports it unchanged. The
 * single-version invariant keeps root, engine, cli and opencode aligned.
 */
export function readHarnessVersion(): string {
  return harnessVersionFrom(dirname(fileURLToPath(import.meta.url)));
}

/**
 * The same read, without the invented `"0.0.0"` fallback: `null` when no
 * owning manifest declares a version. A fact recorded as evidence (an
 * attestation consumer row) uses this variant and refuses rather than
 * fabricating a version; `readHarnessVersion` keeps the display fallback.
 */
export function readHarnessVersionOrNull(): string | null {
  return harnessVersionOrNullFrom(dirname(fileURLToPath(import.meta.url)));
}

/**
 * The Node floor the owning manifest declares (`engines.node`), as a bare
 * dotted version (`>=24.18.0` → `24.18.0`), or `null` when no visible manifest
 * declares one — never an invented fallback.
 *
 * Same resolution as `harnessVersionFrom`: the module's OWN manifest first (a
 * published install ships `package.json` next to the bundle), then the monorepo
 * root walk. A runtime floor is a version, so `package.json` owns it; nothing
 * here is compiled in. Bun has no counterpart: it is a development toolchain,
 * so product code never gates on the Bun version.
 */
/**
 * Name an uncheckable Node floor instead of letting the version comparison be
 * skipped in silence. The layout that cannot resolve one (a lone copied bundle,
 * a hook entry without the engine package beside it) still runs the capability
 * check; the operator gets the reason and the supported recovery on stderr.
 */
export function warnUncheckableNodeFloor(): void {
  process.stderr.write(
    "mstar: the runtime version floor is uncheckable in this layout - no visible manifest declares `engines.node`, " +
      "so the Node version is not compared (the native node:sqlite capability check still applies). " +
      "Recovery: run this from an installed package or a full checkout so the manifest that declares the floor is reachable " +
      "(`npm i -g @mstar-harness/cli` for the CLI; the harness checkout, not a copied bundle, for a hook entrypoint).\n",
  );
}

export function readDeclaredNodeFloor(): string | null {
  const moduleDir = dirname(fileURLToPath(import.meta.url));
  const root = findRootPackageJson(moduleDir);
  const candidates: string[] = [];
  let dir = moduleDir;
  for (let depth = 0; depth < 6; depth += 1) {
    // A published install ships the manifest next to the bundle; the monorepo
    // layout keeps this package one level down from a bundled entrypoint (a
    // `hooks/*.mjs` bundle inlines this module, so its own module directory is
    // the repository root's `hooks/`).
    candidates.push(join(dir, "..", "package.json"), join(dir, "package.json"));
    if (depth === 1) candidates.push(join(dir, "packages", "engine", "package.json"));
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  if (root !== null) candidates.push(root);
  for (const manifestPath of [...new Set(candidates)]) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch {
      continue; // unreadable or unparseable manifest — try the next candidate
    }
    if (parsed === null || typeof parsed !== "object") continue;
    const manifest = parsed as Record<string, unknown>; // parsed JSON; every read below is narrowed
    // Only a manifest that owns this product may declare the floor: a checkout
    // nested under an unrelated Node project must not inherit that project's
    // engines.node (a higher one refuses a supported runtime; a lower one
    // weakens the gate).
    const name = manifest["name"];
    if (
      name !== "morning-star" &&
      name !== "@mstar-harness/engine" &&
      name !== "@mstar-harness/cli" &&
      // Host plugins embed this engine and declare the same Node floor, so a
      // bundled extension (an omp coordinator, for one) can still resolve it.
      name !== "@mstar-harness/omp" &&
      name !== "@mstar-harness/dsh" &&
      name !== "@mstar-harness/opencode" &&
      name !== "@mstar-harness/opencode-v2"
    ) {
      continue;
    }
    const engines = manifest["engines"];
    if (engines === null || typeof engines !== "object" || !("node" in engines)) continue;
    const node = engines.node;
    if (typeof node === "string" && node !== "") return node.replace(/^\D+/, "");
  }
  return null;
}

/**
 * Protocol version of the activation attestation, its receipts and the
 * retirement ledger. It lives in this leaf module (not `store-activation.ts`)
 * so the document builder can import it without closing a value-cycle with the
 * module that consumes the builder; `store-activation.ts` re-exports it, so
 * every existing importer is unchanged.
 */
export const ACTIVATION_PROTOCOL_VERSION = 1;
