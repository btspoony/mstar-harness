/**
 * Engine artifact store — ArtifactStore contract + FsStore + injection.
 *
 * Spec sources (each test cites the section it enforces; roadmap §8.5 C2
 * — engine unit tests cover each contract area):
 * - Contract + FsStore path table (`review` + the `json` escape hatch only;
 * the retired `status` / `snapshot` kinds no longer resolve) + key discipline
 * + async-only store (locks stay with callers, single path table, default
 * store resolution). The legacy status/snapshot paths survive only as the
 * protected-target classification reached through a `json` alias.
 * - Review path table (plan-shaped → `{HARNESS_DIR}/sdd/<key>/review/
 * report.json`, other keys → `{HARNESS_DIR}/sdd/_reviews/<key>.json`) —
 * product-locked.
 * - `json` escape hatch (absolute path only; reject `..` / non-absolute)
 * — not a user-facing acceptance criterion.
 * - Default store resolution (`setArtifactStore(undefined)` resets; a
 * `null` harness-dir resolution throws fail-loud, never a silent cwd
 * fallback).
 * - Module loader (`loadStoreModule` — named export / default factory /
 * default object; URI-scheme rejection before import; missing file and
 * non-store shape throw).
 * - `put` schema guard (throw on `doc.schema !== undefined`, canonical
 * message; `payload.schema` unaffected).
 * - Protected-write authorization seam (§C4): every FsStore write below runs
 * inside `withProtectedWrite`, the private context the locked coordination
 * writers open, so the read/write/delete and path-guard coverage stays
 * truthful against the authorization the boundary now requires.
 * - Injected-store canonical control-target guard (retained-body contract): an
 * injected non-FsStore refuses the protected control targets (root register,
 * workflow snapshot, and a `json` alias of either) while the CANONICAL control
 * authority is active — before its own method runs, judged against a root the
 * injector's `root` claim cannot establish — and it refuses the retired
 * project register unconditionally (the stale runtime kind, and a `json` alias
 * of the register). The wrapper exposes no `root` at all: a custom adapter's
 * claim is not the FsStore capability the path-agreement check and the direct
 * CAS/versioned consumers verify against. Body refs still round-trip, optional
 * members stay absent when declined, and the pre-activation route is
 * unchanged.
 * - `list?` interface + FsStore enumeration (review union with the one
 * PLAN_SHAPED_KEY_RE detector, json non-enumerable, `[]` on missing backing,
 * sorted ascending, listed keys round-trip through `get`).
 */
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, sep } from "node:path";
import {
  createFsStore,
  getArtifactStore,
  legacyStatusDocPath,
  loadStoreModule,
  resolveArtifactPath,
  setArtifactStore,
  type ArtifactDoc,
  type ArtifactKind,
  type ArtifactRef,
  type ArtifactStore,
} from "../src/domains/workflow/store.js";
import { withProtectedWrite } from "../src/kernel/coordination-primitives.js";
import { initializeStore } from "../src/kernel/store-db.js";
import { PERSIST_PAYLOAD_CONTRACTS } from "../src/domains/workflow/coordination.js";

const ENV_KEY = "MSTAR_HARNESS_DIR";

function tmpRoot(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

async function withTmpRoot<T>(prefix: string, fn: (root: string) => T | Promise<T>): Promise<T> {
  const root = tmpRoot(prefix);
  try {
    return await fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

async function withTempModule<T>(name: string, content: string, fn: (filePath: string) => T | Promise<T>): Promise<T> {
  return withTmpRoot("store-module-", (dir) => {
    const filePath = join(dir, name);
    writeFileSync(filePath, content, "utf8");
    return fn(filePath);
  });
}

/** why: Run `fn` with the process cwd set to `value` (undefined leaves it
 * unchanged), restoring the previous cwd after the await. `value` must be an
 * existing directory; cwd is process-global, so the window closes only once
 * the async callback settles.
 */
async function withEnv<T>(value: string | undefined, fn: () => T | Promise<T>): Promise<T> {
  const previousCwd = process.cwd();
  try {
    // why: The process control root is derived from cwd under the fixed-root
    // contract; chdir keeps the async call inside the fixture.
    if (value !== undefined) process.chdir(value);
    return await fn();
  } finally {
    process.chdir(previousCwd);
  }
}


/** why: Initialize a git repo at `root` so the fixed `<repo>/.mstar` root resolves. */
function gitInit(root: string): void {
  execFileSync("git", ["init", "-q"], { cwd: root });
}
/** Recording store for the injection tests (recording-store pattern). */
function recordingStore(): ArtifactStore & { puts: ArtifactDoc[] } {
  const puts: ArtifactDoc[] = [];
  return {
    puts,
    async put(doc: ArtifactDoc): Promise<void> {
      puts.push(doc);
    },
    async get(): Promise<undefined> {
      return undefined;
    },
  };
}

/** Recording store for the injected-store guard cases: every data port is
 * recorded, and an arbitrary `root` claim can be attached (a custom store names
 * its own root — the guard must not read it as authority). */
function probeStore(
  rootClaim?: string,
): ArtifactStore & { root?: string; puts: ArtifactDoc[]; gets: ArtifactRef[]; deletes: ArtifactRef[]; lists: ArtifactKind[] } {
  const puts: ArtifactDoc[] = [];
  const gets: ArtifactRef[] = [];
  const deletes: ArtifactRef[] = [];
  const lists: ArtifactKind[] = [];
  const store: ArtifactStore & {
    root?: string;
    puts: ArtifactDoc[];
    gets: ArtifactRef[];
    deletes: ArtifactRef[];
    lists: ArtifactKind[];
  } = {
    puts,
    gets,
    deletes,
    lists,
    async put(doc: ArtifactDoc): Promise<void> {
      puts.push(doc);
    },
    async get(ref: ArtifactRef): Promise<undefined> {
      gets.push(ref);
      return undefined;
    },
    async delete(ref: ArtifactRef): Promise<void> {
      deletes.push(ref);
    },
    async list(kind: ArtifactKind): Promise<ArtifactRef[]> {
      lists.push(kind);
      return [];
    },
  };
  if (rootClaim !== undefined) store.root = rootClaim;
  return store;
}

/** Map-backed injected store: a body store that really round-trips. */
function memoryStore(): ArtifactStore {
  const docs = new Map<string, unknown>();
  return {
    async put(doc: ArtifactDoc): Promise<void> {
      docs.set(`${doc.kind}:${doc.key}`, doc.payload);
    },
    async get<T = unknown>(ref: ArtifactRef): Promise<T | undefined> {
      return docs.get(`${ref.kind}:${ref.key}`) as T | undefined;
    },
    async list(kind: ArtifactKind): Promise<ArtifactRef[]> {
      return [...docs.keys()]
        .filter((entry) => entry.startsWith(`${kind}:`))
        .map((entry) => ({ kind, key: entry.slice(kind.length + 1) }));
    },
  };
}

/** A legacy-route control root. `initializeStore` now creates ACTIVE
 * execution authority, so restore the legacy state explicitly for tests whose
 * purpose is to exercise the pre-activation transport behavior. */
async function legacyControlRoot(label: string): Promise<string> {
  const root = tmpRoot(label);
  gitInit(root);
  mkdirSync(join(root, ".mstar"), { recursive: true });
  const handle = await initializeStore({ harnessDir: join(root, ".mstar") });
  handle.db.prepare("update execution_meta set authority_state = 'staged' where id = 1").run();
  handle.db.prepare("update store_meta set authority_state = 'staged' where id = 1").run();
  handle.close();
  return root;
}

/** A control root whose execution authority is ACTIVE — the authority an
 * injected store's protected targets must be judged against. */
async function activeControlRoot(label: string): Promise<string> {
  const root = tmpRoot(label);
  gitInit(root);
  mkdirSync(join(root, ".mstar"), { recursive: true });
  const handle = await initializeStore({ harnessDir: join(root, ".mstar") });
  handle.close();
  return root;
}

/**
 * A writer view of the FsStore: every call runs inside the same private
 * authorization context the locked coordination writers open (spec §C4). A
 * protected document — `status.json` or a workflow `snapshot.json`, directly
 * or through a `json` alias — may only be written from that context, so a
 * bare `store.put`/`store.delete` is refused; the unprotected kinds
 * (`review`, unrelated `json`) are unaffected by it. The retired register
 * kind refuses everywhere (issue authority), inside or outside the context.
 * This
 * keeps the file's read/write/delete, alias-classification and path-guard
 * coverage intact against the authorization the boundary requires.
 */
function authorizedStore(store: ArtifactStore & { root: string }): ArtifactStore & { root: string } {
  return {
    root: store.root,
    async put(doc: ArtifactDoc): Promise<void> {
      await withProtectedWrite(resolveArtifactPath(store.root, doc), "put", () => store.put(doc));
    },
    get: (ref) => store.get(ref),
    async delete(ref: ArtifactRef): Promise<void> {
      await withProtectedWrite(resolveArtifactPath(store.root, ref), "delete", () => store.delete?.(ref) ?? Promise.resolve());
    },
    list: (kind) => store.list!(kind),
  };
}

/**
 * Narrow `delete` to its required form for the protected-kind probes:
 * `ArtifactStore.delete` is optional (read-only stores omit the port), the
 * FsStore under test implements it, and a missing port must fail the probe
 * loudly instead of being read as a refused write.
 */
function requiredDelete(store: ArtifactStore): (ref: ArtifactRef) => Promise<void> {
  const remove = store.delete;
  if (remove === undefined) throw new Error("the FsStore under test must implement delete");
  return (ref) => remove.call(store, ref);
}

beforeEach(() => {
  setArtifactStore(undefined);
  delete process.env[ENV_KEY];
});

afterEach(() => {
  setArtifactStore(undefined);
  delete process.env[ENV_KEY];
});

describe("persist-family kind retirement", () => {
  test("persist payload contracts contain only review and json", () => {
    expect(Object.keys(PERSIST_PAYLOAD_CONTRACTS)).toEqual(["review", "json"]);
    expect(PERSIST_PAYLOAD_CONTRACTS).not.toHaveProperty("status");
    expect(PERSIST_PAYLOAD_CONTRACTS).not.toHaveProperty("snapshot");
  });
});

// ---------------------------------------------------------------------------
// FsStore path mapping (single kind→path table)
// ---------------------------------------------------------------------------

describe("createFsStore path mapping", () => {
  test("the retired status/snapshot/residuals kinds no longer resolve or persist", async () => {
    await withTmpRoot("store-legacy-kinds-", async (root) => {
      for (const kind of ["status", "snapshot"]) {
        expect(() => resolveArtifactPath(root, { kind: kind as never, key: "root" })).toThrow(/no longer admits/);
      }
      const store = authorizedStore(createFsStore(root));
      await expect(store.put({ kind: "residuals", key: "proj-1", payload: { entries: [] } } as never)).rejects.toThrow(
        /no longer persists project registers/,
      );
      expect(existsSync(join(root, "projects", "proj-1", "residuals.json"))).toBe(false);
    });
  });

  test.each([
    ["20260827-artifact-store", join("sdd", "20260827-artifact-store", "review", "report.json")],
    ["review-abc", join("sdd", "_reviews", "review-abc.json")],
    ["20260827", join("sdd", "_reviews", "20260827.json")],
  ] as const)("review key %s maps to %s", async (key, relPath) => {
    await withTmpRoot("store-review-map-", async (root) => {
      const store = authorizedStore(createFsStore(root));
      await store.put({ kind: "review", key, payload: { verdict: "approve" } });
      expect(existsSync(join(root, relPath))).toBe(true);
    });
  });

  test("a json alias through a symlinked parent cannot create a missing protected document", async () => {
    await withTmpRoot("store-symlink-parent-", async (root) => {
      const canonical = realpathSync(root);
      mkdirSync(join(canonical, "workflows"), { recursive: true });
      symlinkSync(canonical, join(canonical, "alias"), "dir");
      const snapshotPath = join(canonical, "workflows", "wf-symlink-parent", "snapshot.json");
      const snapshotAlias = join(canonical, "alias", "workflows", "wf-symlink-parent", "snapshot.json");
      const statusAlias = join(canonical, "alias", "status.json");
      const store = createFsStore(canonical);

      await expect(store.put({ kind: "json", key: snapshotAlias, payload: { id: "wf-symlink-parent" } })).rejects.toMatchObject({
        code: "coordination.direct-write-refused",
      });
      await expect(store.put({ kind: "json", key: statusAlias, payload: { version: 2 } })).rejects.toMatchObject({
        code: "coordination.direct-write-refused",
      });
      expect(existsSync(snapshotPath)).toBe(false);
      expect(existsSync(join(canonical, "status.json"))).toBe(false);

      const notesAlias = join(canonical, "alias", "notes.json");
      await store.put({ kind: "json", key: notesAlias, payload: { note: "escape hatch" } });
      const notes = await store.get({ kind: "json", key: notesAlias });
      expect(notes).toEqual({ note: "escape hatch" });

      await withProtectedWrite(snapshotPath, "put", () =>
        store.put({ kind: "json", key: snapshotAlias, payload: { id: "wf-symlink-parent" } }),
      );
      expect(existsSync(snapshotPath)).toBe(true);
    });
  });

  test("a json alias of a legacy snapshot under a .mstarc workflow_dir override is still classified protected", async () => {
    await withTmpRoot("store-mstarc-", async (root) => {
      writeFileSync(join(root, ".mstarc"), "[config]\nworkflow_dir=wf-custom\n");
      const store = createFsStore(root);
      const snapshotPath = join(root, "wf-custom", "wf-1", "snapshot.json");
      await expect(store.put({ kind: "json", key: snapshotPath, payload: { probe: true } })).rejects.toMatchObject({
        code: "coordination.direct-write-refused",
      });
      expect(existsSync(snapshotPath)).toBe(false);
    });
  });
});

describe("FsStore round-trip", () => {
  test("review put/get/delete round-trips and missing returns undefined", async () => {
    await withTmpRoot("store-roundtrip-", async (root) => {
      const store = authorizedStore(createFsStore(root));
      const review = { verdict: "approve" };
      expect(await store.get({ kind: "review", key: "20260827-artifact-store" })).toBeUndefined();
      await store.put({ kind: "review", key: "20260827-artifact-store", payload: review });
      const gotReview = await store.get({ kind: "review", key: "20260827-artifact-store" });
      expect(gotReview).toEqual(review);
      await store.delete?.({ kind: "review", key: "20260827-artifact-store" });
      expect(await store.get({ kind: "review", key: "20260827-artifact-store" })).toBeUndefined();
      await store.delete?.({ kind: "review", key: "20260827-artifact-store" });
    });
  });

  test("get on malformed JSON throws with the file path (readJson contract)", async () => {
    await withTmpRoot("store-malformed-", async (root) => {
      const malformed = join(root, "sdd", "_reviews", "r-1.json");
      mkdirSync(dirname(malformed), { recursive: true });
      writeFileSync(malformed, "{ not json", "utf8");
      const store = authorizedStore(createFsStore(root));
      await expect(store.get({ kind: "review", key: "r-1" })).rejects.toThrow(
        /Invalid JSON in .*sdd[\\/]_reviews[\\/]r-1\.json/,
      );
    });
  });
});

// ---------------------------------------------------------------------------
// Schema guard — store-contract-completion D3 (fail-loud on doc.schema)
// ---------------------------------------------------------------------------

/** Canonical rejection message (single home: spec store-contract-completion
 * § D3 — do not reword). Source escapes the em-dash per lint:ascii-literals. */
const SCHEMA_GUARD_MESSAGE =
  "FsStore does not persist schema ids \u2014 omit --schema or inject a store module that persists it";

describe("FsStore schema guard (D3)", () => {
  test("doc carrying an envelope schema is rejected with the canonical message and no file is written", async () => {
    await withTmpRoot("store-schema-guard-", async (root) => {
      const store = authorizedStore(createFsStore(root));
      const doc: ArtifactDoc = { kind: "review", key: "r-1", payload: { verdict: "approve" }, schema: "mstar.review/v1" };
      await expect(store.put(doc)).rejects.toThrow(SCHEMA_GUARD_MESSAGE);
      expect(existsSync(resolveArtifactPath(root, doc))).toBe(false);
      expect(await store.get({ kind: "review", key: "r-1" })).toBeUndefined();
    });
  });

  test("doc without envelope schema and payload.schema both write verbatim", async () => {
    await withTmpRoot("store-schema-ok-", async (root) => {
      const store = authorizedStore(createFsStore(root));
      const plain = { verdict: "approve", findings: [] };
      await store.put({ kind: "review", key: "review-verbatim", payload: plain });
      expect(await store.get({ kind: "review", key: "review-verbatim" })).toEqual(plain);
      const ref = { kind: "review", key: "20260828-store-engine-contract" } as const;
      const withInner = { schema: "mstar.review/v1", verdict: "approve", findings: [] };
      await store.put({ ...ref, payload: withInner });
      expect(await store.get(ref)).toEqual(withInner);
    });
  });
});

const LIST_JSON_MESSAGE = "ArtifactStore json keys are absolute paths and cannot be listed";

describe("FsStore list (D4)", () => {
  test("retired status/snapshot/residuals kinds are refused by list", async () => {
    await withTmpRoot("store-list-legacy-", async (root) => {
      const store = authorizedStore(createFsStore(root));
      for (const kind of ["status", "snapshot"]) {
        await expect(store.list!(kind as never)).rejects.toThrow(/no longer admits/);
      }
      expect(() => store.list!("residuals" as never)).toThrow();
    });
  });

  test("review union lists _reviews flat keys + plan-shaped dirs with report.json, ascending; non-qualifying entries excluded", async () => {
    await withTmpRoot("store-list-review-", async (root) => {
      const store = authorizedStore(createFsStore(root));
      expect(await store.list!("review")).toEqual([]);
      await store.put({ kind: "review", key: "review-inline", payload: { verdict: "approve" } });
      await store.put({ kind: "review", key: "20260828-store-engine", payload: { verdict: "approve" } });
      mkdirSync(join(root, "sdd", "20260828-empty-plan"), { recursive: true });
      mkdirSync(join(root, "sdd", "scratch"));
      expect(await store.list!("review")).toEqual([
        { kind: "review", key: "20260828-store-engine" },
        { kind: "review", key: "review-inline" },
      ]);
      for (const ref of await store.list!("review")) {
        const got = await store.get(ref);
        expect(got).toEqual({ verdict: "approve" });
      }
    });
  });

  test("review: orphan plan-shaped _reviews file and unsafe filenames are excluded", async () => {
    await withTmpRoot("store-list-review-guard-", async (root) => {
      const store = authorizedStore(createFsStore(root));
      mkdirSync(join(root, "sdd", "_reviews"), { recursive: true });
      writeFileSync(join(root, "sdd", "_reviews", "20260828-orphan.json"), "{}", "utf8");
      writeFileSync(join(root, "sdd", "_reviews", "bad name.json"), "{}", "utf8");
      expect(await store.list!("review")).toEqual([]);
      await store.put({ kind: "review", key: "20260828-orphan", payload: { verdict: "approve" } });
      expect(await store.list!("review")).toEqual([{ kind: "review", key: "20260828-orphan" }]);
    });
  });

  test("json kind throws the canonical usage error", async () => {
    await withTmpRoot("store-list-json-", async (root) => {
      const store = authorizedStore(createFsStore(root));
      await expect(store.list!("json")).rejects.toThrow(LIST_JSON_MESSAGE);
    });
  });

  test("a readdir ENOENT/ENOTDIR 'path gone' race maps to [], never throws out of list (greptile P1)", async () => {
    await withTmpRoot("store-list-race-", async (root) => {
      const store = authorizedStore(createFsStore(root));
      writeFileSync(join(root, "sdd"), "not a dir", "utf8");
      expect(await store.list!("review")).toEqual([]);
      rmSync(root, { recursive: true, force: true });
      expect(await store.list!("review")).toEqual([]);
    });
  });

  test("optional-member absence: a store with only put/get stays a valid ArtifactStore (D1-adapter class declines)", async () => {
    const store = recordingStore();
    setArtifactStore(store);
    const active = getArtifactStore();
    expect(active.delete).toBeUndefined();
    expect(active.list).toBeUndefined();
    await active.put({ kind: "review", key: "review-declining", payload: { verdict: "approve" } });
    expect(store.puts.map((doc) => doc.key)).toEqual(["review-declining"]);
  });
});

describe("FsStore key discipline", () => {
  test("unsafe review keys are rejected by assertSafePathComponent before mapping", async () => {
    await withTmpRoot("store-unsafe-key-", async (root) => {
      const store = authorizedStore(createFsStore(root));
      for (const key of ["../evil", "a/b", "", ".", ".."]) {
        await expect(store.put({ kind: "review", key, payload: {} })).rejects.toThrow(/single safe path component/);
      }
    });
  });
});

describe("FsStore json escape hatch", () => {
  test("absolute key round-trips while relative and dotdot keys reject", async () => {
    await withTmpRoot("store-json-ok-", async (root) => {
      const store = authorizedStore(createFsStore(root));
      const target = join(root, "out", "doc.json");
      await store.put({ kind: "json", key: target, payload: { note: "escape hatch" } });
      expect(existsSync(target)).toBe(true);
      const got = await store.get({ kind: "json", key: target });
      expect(got).toEqual({ note: "escape hatch" });
      await expect(store.put({ kind: "json", key: "relative/path.json", payload: {} })).rejects.toThrow(/json key must be an absolute path/);
      await expect(store.put({ kind: "json", key: `${root}/../escape.json`, payload: {} })).rejects.toThrow(/must not contain "\.\." segments/);
    });
  });
});

// ---------------------------------------------------------------------------
// Injection
// ---------------------------------------------------------------------------

describe("setArtifactStore / getArtifactStore", () => {
  test("the active store serves the injected store's body port while set", async () => {
    const store = recordingStore();
    setArtifactStore(store);
    // The injected instance is what the accessor serves — not the default
    // FsStore. Its protected targets are guarded (see the injected-store guard
    // cases), and a body document is still its document to persist.
    await getArtifactStore().put({ kind: "review", key: "review-served", payload: { verdict: "approve" } });
    expect(store.puts.map((doc) => doc.key)).toEqual(["review-served"]);
  });

  test("setArtifactStore(undefined) resets to the default FsStore", async () => {
    const root = tmpRoot("store-default-");
    try {
      gitInit(root);
      mkdirSync(join(root, ".mstar"), { recursive: true });
      setArtifactStore(recordingStore());
      setArtifactStore(undefined);
      const previousCwd = process.cwd();
      try {
        // why: The default FsStore resolves the fixed root from cwd, not env.
        process.chdir(root);
        const store = authorizedStore(getArtifactStore() as ArtifactStore & { root: string });
        const payload = { verdict: "approve" };
        await store.put({ kind: "review", key: "review-default", payload });
        const got = await store.get({ kind: "review", key: "review-default" });
        expect(got).toEqual(payload);
        expect(existsSync(join(root, ".mstar", "sdd", "_reviews", "review-default.json"))).toBe(true);
      } finally {
        process.chdir(previousCwd);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("default store resolves the fixed harness root; MSTAR_HARNESS_DIR is ignored", async () => {
    const root = tmpRoot("store-default-env-");
    const elsewhere = tmpRoot("store-default-env-elsewhere-");
    try {
      gitInit(root);
      mkdirSync(join(root, ".mstar"), { recursive: true });
      const previousCwd = process.cwd();
      try {
        // why: A stale env pin cannot redirect the fixed root.
        process.env[ENV_KEY] = elsewhere;
        process.chdir(root);
        const store = authorizedStore(getArtifactStore() as ArtifactStore & { root: string });
        await store.put({ kind: "review", key: "review-env", payload: { verdict: "approve" } });
        expect(existsSync(join(root, ".mstar", "sdd", "_reviews", "review-env.json"))).toBe(true);
        expect(existsSync(join(elsewhere, "sdd"))).toBe(false);
      } finally {
        delete process.env[ENV_KEY];
        process.chdir(previousCwd);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  test("getArtifactStore throws fail-loud when no harness dir resolves", () => {
    const root = tmpRoot("store-no-harness-");
    const previousCwd = process.cwd();
    try {
      process.chdir(root);
      expect(() => getArtifactStore()).toThrow(/harness dir not found from .* cannot create the default FsStore/);
    } finally {
      process.chdir(previousCwd);
    }
  });
});

// ---------------------------------------------------------------------------
// Injected stores remain prohibited from serving the retired project register.
describe("injected ArtifactStore \u2014 retired project-register guard", () => {
  test("body refs still round-trip through the injected store while the authority is active", async () => {
    const root = await activeControlRoot("injected-guard-bodies-");
    try {
      const store = memoryStore();
      setArtifactStore(store);
      const active = getArtifactStore();
      const review = { verdict: "approve", findings: [] };

      const putReview = withEnv(root, () =>
        active.put({ kind: "review", key: "20260922-injected-body", payload: review }),
      );
      await expect(putReview).resolves.toBeUndefined();
      const getReview = withEnv(root, () => active.get({ kind: "review", key: "20260922-injected-body" }));
      await expect(getReview).resolves.toEqual(review);
      const listReview = withEnv(root, () => active.list!("review"));
      await expect(listReview).resolves.toEqual([{ kind: "review", key: "20260922-injected-body" }]);

      // A document body outside the protected classes is an ordinary target.
      const body = join(root, "bodies", "doc.json");
      const putBody = withEnv(root, () => active.put({ kind: "json", key: body, payload: { note: "body" } }));
      await expect(putBody).resolves.toBeUndefined();
      const getBody = withEnv(root, () => active.get({ kind: "json", key: body }));
      await expect(getBody).resolves.toEqual({ note: "body" });

      // Nothing the injected store was asked to hold landed as a control file.
      expect(existsSync(join(root, "status.json"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an injected store cannot serve the retired status/snapshot kinds on any data port", async () => {
    const store = probeStore();
    setArtifactStore(store);
    const active = getArtifactStore();

    // A JS consumer or a previously compiled adapter calls with a kind the type
    // no longer admits. Every port must refuse with the same coordination code
    // the FsStore path table raises, and no adapter port may be reached — the
    // facade is the public installation boundary, so a union type cannot be the
    // only enforcement.
    for (const kind of ["status", "snapshot"]) {
      for (const port of ["put", "get", "delete", "list"] as const) {
        const call = port === "put"
          ? () => active.put({ kind, key: "root", payload: {} } as never)
          : port === "list"
            ? () => active.list!(kind as never)
            : port === "get"
              ? () => active.get({ kind, key: "root" } as never)
              : () => active.delete!({ kind, key: "root" } as never);
        await expect(call()).rejects.toMatchObject({ code: "coordination.direct-write-refused" });
      }
    }
    expect(store.puts).toEqual([]);
    expect(store.gets).toEqual([]);
    expect(store.deletes).toEqual([]);
    expect(store.lists).toEqual([]);

    // Supported kinds are unaffected: review and an unrelated json body still
    // delegate to the injected adapter.
    await active.put({ kind: "review", key: "20260922-injected-kind", payload: { verdict: "approve" } });
    await active.put({ kind: "json", key: join(tmpdir(), "injected-kind-body.json"), payload: { note: "body" } });
    expect(store.puts.map((doc) => doc.kind)).toEqual(["review", "json"]);
  });

  test("an injected store cannot recreate, read or delete the retired project register", async () => {
    const root = await legacyControlRoot("injected-guard-register-");
    const previousCwd = process.cwd();
    try {
      // why: The process control root is derived from cwd under the fixed-root
      // contract (the retired env rung is gone), so the store's targets are
      // judged against this fixture's `.mstar`.
      process.chdir(root);
      const store = probeStore();
      setArtifactStore(store);
      const active = getArtifactStore();

      // The stale runtime kind: refused on every data port, and — unlike the
      // protected control documents — refused whatever the execution state.
      const putKind = withEnv(root, () =>
        active.put({ kind: "residuals", key: "proj-1", payload: { entries: [] } } as never),
      );
      await expect(putKind).rejects.toThrow(/no longer persists project registers/);
      const getKind = withEnv(root, () => active.get({ kind: "residuals", key: "proj-1" } as never));
      await expect(getKind).rejects.toThrow(/no longer persists project registers/);
      const deleteKind = withEnv(root, () => active.delete!({ kind: "residuals", key: "proj-1" } as never));
      await expect(deleteKind).rejects.toThrow(/no longer persists project registers/);

      // A `json` alias is classified by its CANONICAL target: the register path
      // the project layer would use, the same path before it exists (a missing
      // leaf must not create one), and a symlink onto it.
      const register = join(root, ".mstar", "projects", "proj-1", "residuals.json");
      const missingLeaf = withEnv(root, () => active.put({ kind: "json", key: register, payload: { entries: [] } }));
      await expect(missingLeaf).rejects.toThrow(/project registers are retired migration history/);

      mkdirSync(join(root, ".mstar", "projects", "proj-1"), { recursive: true });
      writeFileSync(register, `${JSON.stringify({ entries: [] })}\n`, "utf8");
      const alias = join(root, "register-alias.json");
      symlinkSync(register, alias);
      const aliasRead = withEnv(root, () => active.get({ kind: "json", key: alias }));
      await expect(aliasRead).rejects.toThrow(/project registers are retired migration history/);
      const aliasDelete = withEnv(root, () => active.delete!({ kind: "json", key: alias }));
      await expect(aliasDelete).rejects.toThrow(/project registers are retired migration history/);

      // Refuse before the injected callback, and the planted register is intact.
      expect(store.puts).toEqual([]);
      expect(store.gets).toEqual([]);
      expect(store.deletes).toEqual([]);
      expect(existsSync(register)).toBe(true);
    } finally {
      process.chdir(previousCwd);
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an injected store's root claim is not exposed as an FsStore capability", async () => {
    const root = tmpRoot("injected-guard-rootcap-");
    const elsewhere = tmpRoot("injected-guard-rootcap-other-");
    try {
      const store = probeStore(root);
      setArtifactStore(store);
      const injected = getArtifactStore();
      // A custom adapter's `root` is a claim about a directory it may write
      // somewhere else entirely, so the active store exposes NO root: the
      // path-agreement check skips it (the adapter owns its own mapping) and the
      // direct byte/CAS and `--versioned` consumers find no FsStore capability.
      expect("root" in injected).toBe(false);

      // The engine's own FsStore keeps the capability it is verified by.
      setArtifactStore(createFsStore(elsewhere));
      const active = getArtifactStore() as ArtifactStore & { root: string };
      expect("root" in active).toBe(true);
      // Equivalence of the retired root-agreement check, asserted locally: a
      // differing declared root is a divergence, an equal one is not.
      expect(active.root).not.toBe(root);
      expect(active.root).toBe(elsewhere);
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// FsStore root capability (the retired root-agreement guard's fact)
// ---------------------------------------------------------------------------

describe("FsStore root capability", () => {
  test("the engine FsStore declares its resolved root", () => {
    const root = tmpRoot("store-root-ok-");
    try {
      expect(createFsStore(root).root).toBe(root);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("custom (non-FS) stores claim no root - the caller owns the mapping", () => {
    expect("root" in recordingStore()).toBe(false);
  });
});
// loadStoreModule (trust boundary)
// ---------------------------------------------------------------------------

describe("loadStoreModule", () => {
  test.each([
    ["named export", "store-mod.ts", "export function createArtifactStore() { const docs = new Map(); return { async put(doc) { docs.set(doc.key, doc.payload); }, async get(ref) { return docs.get(ref.key); } }; }", "review-module", { verdict: "approve" }],
    ["default factory", "store-mod.ts", "export default function createArtifactStore() { const docs = new Map(); return { async put(doc) { docs.set(doc.key, doc.payload); }, async get(ref) { return docs.get(ref.key); } }; }", "default-factory", { note: "default factory" }],
    ["default object", "store-mod.ts", "const docs = new Map(); export default { async put(doc) { docs.set(doc.key, doc.payload); }, async get(ref) { return docs.get(ref.key); } };", "review-1", { note: "default object" }],
  ] as const)("loads a module with a %s", async (_label, name, source, key, payload) => {
    await withTempModule(name, source, async (filePath) => {
      const store = await loadStoreModule(filePath);
      await store.put({ kind: "review", key, payload });
      const got = await store.get({ kind: "review", key });
      expect(got).toEqual(payload);
    });
  });

  test("loads a CommonJS module via the default interop (module.exports)", async () => {
    await withTempModule("store-mod.cjs", "module.exports = { async put() {}, async get() { return undefined; } };", async (filePath) => {
      const store = await loadStoreModule(filePath);
      expect(typeof store.put).toBe("function");
      expect(typeof store.get).toBe("function");
    });
  });

  test("rejects empty paths, URI schemes, missing files, and invalid exports", async () => {
    await expect(loadStoreModule("")).rejects.toThrow(/module path must not be empty/);
    for (const modulePath of [
      "http://example.com/store.mjs",
      "https://example.com/store.mjs",
      "file:///tmp/store.mjs",
      "data:text/javascript,export default {}",
      "node:fs",
    ]) {
      await expect(loadStoreModule(modulePath)).rejects.toThrow(/only filesystem paths are allowed/);
    }
    await withTmpRoot("store-module-missing-", async (dir) => {
      await expect(loadStoreModule(join(dir, "does-not-exist.ts"))).rejects.toThrow(/module file not found/);
    });
    await withTempModule("store-mod.ts", "export const unrelated = 42;\n", async (filePath) => {
      await expect(loadStoreModule(filePath)).rejects.toThrow(/does not export an ArtifactStore/);
    });
    await withTempModule("store-mod.ts", 'export default { put: "not a function" };\n', async (filePath) => {
      await expect(loadStoreModule(filePath)).rejects.toThrow(/does not export an ArtifactStore/);
    });
  });
});

// ---------------------------------------------------------------------------
// coordinated-writer — the protected-write boundary (spec C4)
// ---------------------------------------------------------------------------

describe("coordinated-writer \u2014 protected FsStore boundary", () => {
  test("refuses a raw put/delete on every protected kind and leaves the bytes unchanged", async () => {
    const root = tmpRoot("coordinated-writer-store-");
    try {
      const store = createFsStore(root);
      const remove = requiredDelete(store);
      const statusPath = legacyStatusDocPath(root);
      const snapshotPath = join(root, "workflows", "wf-1", "snapshot.json");
      // The legacy docs are reachable only through a json alias, and that alias
      // is classified by its CANONICAL target: an un-authorized write or delete
      // of either is refused, and nothing is created.
      await expect(
        store.put({ kind: "json", key: statusPath, payload: { version: 2, updated_at: "2026-09-15", workflows: [] } }),
      ).rejects.toMatchObject({ code: "coordination.direct-write-refused" });
      await expect(remove({ kind: "json", key: statusPath })).rejects.toMatchObject({
        code: "coordination.direct-write-refused",
      });
      await expect(store.put({ kind: "json", key: snapshotPath, payload: { probe: true } })).rejects.toMatchObject({
        code: "coordination.direct-write-refused",
      });
      await expect(remove({ kind: "json", key: snapshotPath })).rejects.toMatchObject({
        code: "coordination.direct-write-refused",
      });
      await expect(store.put({ kind: "residuals", key: "p1", payload: { probe: true } } as never)).rejects.toThrow();
      expect(existsSync(snapshotPath)).toBe(false);
      expect(existsSync(join(root, "projects", "p1", "residuals.json"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("accepts the same write from inside the authorized context", async () => {
    const root = tmpRoot("coordinated-writer-store-authorized-");
    try {
      const store = createFsStore(root);
      const statusPath = legacyStatusDocPath(root);
      await withProtectedWrite(statusPath, "put", () =>
        store.put({ kind: "json", key: statusPath, payload: { version: 2, updated_at: "2026-09-15", workflows: [] } }),
      );
      expect(existsSync(statusPath)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a json key never routes around the selected checkout", () => {
    const root = mkdtempSync(join(tmpdir(), "store-cross-root-"));
    try {
      const selected = join(root, "checkout-a", ".mstar");
      mkdirSync(join(root, "checkout-a"), { recursive: true });
      gitInit(join(root, "checkout-a"));
      execFileSync("git", ["-c", "user.email=t@example.com", "-c", "user.name=t", "-c", "commit.gpgsign=false", "commit", "-q", "--allow-empty", "-m", "init"], { cwd: join(root, "checkout-a") });
      const foreign = join(root, "checkout-b", ".mstar", "sdd", "_reviews", "x.json");
      const nested = join(root, "checkout-a", "vendor", "sub", ".mstar", "status.json");
      const ownCorpus = join(root, "checkout-a", ".agents", "specs", "x.json");
      const ordinary = join(root, "export.mstar", "x.json");
      expect(() => resolveArtifactPath(selected, { kind: "json", key: foreign })).toThrow(/another checkout's harness state/);
      expect(() => resolveArtifactPath(selected, { kind: "json", key: nested })).toThrow(/another checkout's harness state/);
      expect(() => resolveArtifactPath(selected, { kind: "json", key: ownCorpus })).not.toThrow();
      expect(() => resolveArtifactPath(selected, { kind: "json", key: ordinary })).not.toThrow();
      // why: a non-`.mstar` selected root is still owned by its checkout.
      expect(() => resolveArtifactPath(join(root, "checkout-a", ".agents"), { kind: "json", key: join(root, "checkout-a", ".plans", "x.json") })).not.toThrow();
      // why: an ordinary `plans` directory is not a harness marker, even with a status.json.
      mkdirSync(join(root, "checkout-a", "docs", "plans"), { recursive: true });
      writeFileSync(join(root, "checkout-a", "docs", "plans", "status.json"), "{}");
      expect(() => resolveArtifactPath(selected, { kind: "json", key: join(root, "checkout-a", "docs", "plans", "x.json") })).not.toThrow();
      // why: a legacy plans-rooted corpus at another checkout's root is still foreign.
      mkdirSync(join(root, "checkout-b", "plans"), { recursive: true });
      gitInit(join(root, "checkout-b"));
      writeFileSync(join(root, "checkout-b", "plans", "status.json"), "{}");
      expect(() => resolveArtifactPath(selected, { kind: "json", key: join(root, "checkout-b", "plans", "x.json") })).toThrow(/another checkout's harness state/);
      // why: a linked worktree of the selected repository shares its main root.
      const linked = join(root, "linked");
      execFileSync("git", ["worktree", "add", "-q", linked, "-b", "feature/linked-plans"], { cwd: join(root, "checkout-a") });
      mkdirSync(join(linked, "plans"), { recursive: true });
      writeFileSync(join(linked, "plans", "status.json"), "{}");
      expect(() => resolveArtifactPath(selected, { kind: "json", key: join(linked, "plans", "x.json") })).not.toThrow();
      // why: another harness root stays protected even in the same repository.
      expect(() => resolveArtifactPath(selected, { kind: "json", key: join(linked, ".mstar", "status.json") })).toThrow(/harness state belongs to the main worktree/);
      // why: a root-level `.mstar` still belongs to a foreign owner.
      expect(() => resolveArtifactPath(selected, { kind: "json", key: join(sep, ".mstar", "status.json") })).toThrow(/another checkout's harness state/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
