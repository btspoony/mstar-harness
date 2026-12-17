/**
 * store-cutover.test.ts — G4b: the ZCode PreToolUse(Write|Edit) gate's
 * authority boundary: what the store cutover refuses once it
 * is the authority, and what it leaves untouched.
 *
 * Two runtimes are exercised deliberately:
 *
 * - the SOURCE entry under the test runner (`process.execPath`), pinning the
 *   refusal dialect (exit 2 + stderr-only 3-line block, empty stdout) for the
 *   authority paths and the untouched document paths;
 * - the COMMITTED BUNDLE (`hooks/mstar-write-gate.mjs`, rebuilt from source by
 *   `scripts/build-zcode-hooks.ts` in `beforeAll`) under NATIVE `node` — the
 *   runtime hooks.json spawns. That run exercises the store-backed refusal and
 *   document-validation outcomes under the runtime that hooks.json launches.
 *
 * Stores are REAL (`initializeStore` / `openStore`, real `node:sqlite`
 * migrations); the refusals are the entry's own.
 */
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initializeStore, probeCollaborationAuthority } from "@mstar-harness/engine/kernel";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { HOOK_ENTRIES, HOOK_OUTFILE_REL, buildZcodeHooks } from "../../scripts/build-zcode-hooks.ts";

const HOOK_SRC = join(import.meta.dir, "mstar-write-gate.ts");
const HOOK_BUNDLE = join(import.meta.dir, "..", "..", HOOK_OUTFILE_REL);
/** Tracked bundles as committed; `beforeAll` rebuilds them in place, `afterAll`
 * puts these exact bytes back so a green run leaves the worktree clean. */
const COMMITTED_BUNDLES = HOOK_ENTRIES.map(({ outfile }) => {
  const path = join(import.meta.dir, "..", "..", outfile);
  return [path, readFileSync(path)] as const;
});
const SKILL_POINTER = "(skill: mstar-artifacts/references/status-and-residuals.md)";
const AUTHORITY_LINE =
  "Authority invariant (not the enforcement flag) \u2014 harness authority state is not hand-writable; disable for this session with MSTAR_WRITE_GATE=off.";

const VALID_STATUS = JSON.stringify({ version: 2, updated_at: "2026-09-08", workflows: [] });
const BAD_JSON = "{ not json";

const roots: string[] = [];

/** Isolated user home for the collaboration lane (the child inherits it). */
const FIXTURE_HOME = mkdtempSync(join(tmpdir(), "wgate-g4b-home-"));
let homeSpy: { mockRestore(): void } | undefined;

beforeAll(async () => {
  homeSpy = spyOn(nodeOs, "homedir").mockImplementation(() => FIXTURE_HOME);
  await buildZcodeHooks(); // regenerate the committed artifact (deterministic)
});

afterAll(() => {
  // The suite rebuilds the tracked bundles in `beforeAll`; put the committed
  // bytes back so a green run does not leave the worktree dirty.
  for (const [path, bytes] of COMMITTED_BUNDLES) writeFileSync(path, bytes);
  // Restore the shared module's homedir before removing its target: a leaked
  // spy would make every later test file depend on this deleted directory.
  homeSpy?.mockRestore();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  rmSync(FIXTURE_HOME, { recursive: true, force: true });
});

function makeHarness(id: string, enforcement?: "hard" | "soft"): { root: string; harness: string; storeDb: string } {
  const root = mkdtempSync(join(tmpdir(), `wgate-g4b-${id}-`));
  roots.push(root);
  // A real git worktree: collaboration resolution names the main checkout.
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: "ignore" });
  const harness = join(root, ".mstar");
  mkdirSync(join(harness, "workflows"), { recursive: true });
  writeFileSync(join(harness, "status.json"), VALID_STATUS);
  writeFileSync(
    join(root, ".mstarc"),
    `${enforcement === undefined ? "" : `[config]\nenforcement=${enforcement}\n\n`}[collaboration]\nmode=local\nrepo_id=wgate-${id}\n`,
  );
  return { root, harness, storeDb: join(harness, "store.db") };
}

/** REAL ACTIVE authorities (the `store init` pair), warmed for a child read. */
async function seedActiveStore(harness: string): Promise<void> {
  await ensureCollaborationAuthority({ harnessDir: harness });
  const handle = await initializeStore({ harnessDir: harness });
  handle.close();
  expect(await probeCollaborationAuthority({ harnessDir: harness })).toMatchObject({ kind: "active" });
}

/** Unreadable EXECUTION store: bytes no SQLite connection opens. */
function corruptExecution(harness: string): void {
  for (const suffix of ["", "-wal", "-shm"]) rmSync(join(harness, `store.db${suffix}`), { force: true });
  writeFileSync(join(harness, "store.db"), "not a sqlite database\n");
}

interface RunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

/** Run one hook entry (`binary` = the runtime that would spawn it) with a
 * synthetic stdin envelope; harness-affecting env vars are scrubbed. */
function runGate(
  binary: string,
  entry: string,
  payload: unknown,
  env: Record<string, string> = {},
  extraArgs: string[] = [],
): RunResult {
  const merged = { ...process.env, HOME: FIXTURE_HOME };
  delete merged.MSTAR_WRITE_GATE;
  delete merged.MSTAR_HARNESS_DIR;
  Object.assign(merged, env);
  const proc = spawnSync(binary, [...extraArgs, entry], {
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    env: merged,
    encoding: "utf8",
  });
  return { exitCode: proc.status ?? -1, stdout: proc.stdout ?? "", stderr: proc.stderr ?? "" };
}

function writeEvent(filePath: string, content: string): unknown {
  return { tool_name: "Write", tool_input: { file_path: filePath, content } };
}

function lines(run: RunResult): string[] {
  return run.stderr.trimEnd().split("\n");
}

describe("ZCode write gate \u2014 authority paths (source entry)", () => {
  test("store.db write is refused unconditionally: exit 2, empty stdout, authority line", () => {
    const fixture = makeHarness("store-db-hard", "hard");
    const run = runGate(process.execPath, HOOK_SRC, writeEvent(fixture.storeDb, "not a database"));
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    const out = lines(run);
    expect(out).toHaveLength(3);
    expect(out[0]).toBe("[Morning Star write gate] blocked Write to store.db");
    expect(out[1]!.startsWith("[high] store.direct-write-refused: ")).toBe(true);
    expect(out[1]!.endsWith(SKILL_POINTER)).toBe(true);
    expect(out[2]).toBe(AUTHORITY_LINE);
  });

  test("the WAL sidecars are the authority too, and soft mode does not excuse them", () => {
    const fixture = makeHarness("store-db-soft", "soft");
    for (const target of [`${fixture.storeDb}-wal`, `${fixture.storeDb}-shm`]) {
      const run = runGate(process.execPath, HOOK_SRC, writeEvent(target, "not a database"));
      expect(run.exitCode).toBe(2);
      expect(run.stderr).toContain("store.direct-write-refused");
      expect(run.stderr).toContain(AUTHORITY_LINE);
    }
  });

  test("a CASE-VARIANT authority basename (Store.db) is refused like the file itself (FW-3)", () => {
    const fixture = makeHarness("store-case", "soft");
    // On a case-insensitive volume (Darwin/APFS) this write lands on the
    // authority database itself; the folded basename match refuses it on a
    // case-sensitive volume too (the authority name is volume-invariant).
    const run = runGate(process.execPath, HOOK_SRC, writeEvent(join(fixture.harness, "Store.db"), "not a database"));
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("store.direct-write-refused");
    expect(run.stderr).toContain(AUTHORITY_LINE);
  });

  test("a symlink alias that resolves into the harness is refused like the authority (S-G4b-03)", async () => {
    const fixture = makeHarness("alias", "soft");
    await seedActiveStore(fixture.harness);
    const aliases = join(fixture.root, "aliases");
    mkdirSync(aliases, { recursive: true });
    const storeAlias = join(aliases, "cache.db");
    symlinkSync(fixture.storeDb, storeAlias);

    const store = runGate(process.execPath, HOOK_SRC, writeEvent(storeAlias, "not a database"));
    expect(store.exitCode).toBe(2);
    expect(store.stdout).toBe("");
    expect(store.stderr).toContain("store.direct-write-refused");
    expect(lines(store)[2]).toBe(AUTHORITY_LINE);

    // An unrelated alias keeps the silent pass (non-authority unchanged).
    writeFileSync(join(fixture.root, "notes.md"), "# notes\n");
    const notesAlias = join(aliases, "notes.md");
    symlinkSync(join(fixture.root, "notes.md"), notesAlias);
    const unrelated = runGate(process.execPath, HOOK_SRC, writeEvent(notesAlias, BAD_JSON));
    expect(unrelated.exitCode).toBe(0);
    expect(unrelated.stdout).toBe("");
    expect(unrelated.stderr).toBe("");
  });

  test("a fresh authority write through a SYMLINKED PARENT is refused by the landed classification (S-G4b-03)", async () => {
    // The final component is simply ABSENT: realpath fails and the target is
    // not itself a link, but an ANCESTOR directory is a symlink INTO the
    // harness tree — the filesystem lands the write at the protected
    // destination, so the landed classification must canonicalize the nearest
    // existing ancestor instead of trusting the textual path.
    const fixture = makeHarness("alias-fresh-parent", "soft");
    const outside = join(fixture.root, "outside");
    mkdirSync(outside, { recursive: true });
    symlinkSync(fixture.harness, join(outside, "link")); // directory symlink into the harness root

    // store.db is still absent at this point (seeded below): the walk hits.
    const store = runGate(
      process.execPath,
      HOOK_SRC,
      writeEvent(join(outside, "link", "store.db"), "not a database"),
    );
    expect(store.exitCode).toBe(2);
    expect(store.stdout).toBe("");
    expect(store.stderr).toContain("store.direct-write-refused");
    expect(lines(store)[2]).toBe(AUTHORITY_LINE);

    // A plain fresh file with NO symlinked ancestor keeps the silent pass —
    // the walk only canonicalizes when an ancestor actually exists.
    const fresh = runGate(process.execPath, HOOK_SRC, writeEvent(join(outside, "fresh.db"), "not a database"));
    expect(fresh.exitCode).toBe(0);
    expect(fresh.stdout).toBe("");
    expect(fresh.stderr).toBe("");
  });

  test("unrelated targets and MSTAR_WRITE_GATE=off still pass silently", async () => {
    const fixture = makeHarness("unrelated", "hard");
    await seedActiveStore(fixture.harness);
    const readme = runGate(process.execPath, HOOK_SRC, writeEvent(join(fixture.root, "README.md"), BAD_JSON));
    expect(readme.exitCode).toBe(0);
    expect(readme.stderr).toBe("");

    const off = runGate(process.execPath, HOOK_SRC, writeEvent(fixture.storeDb, "not a database"), { MSTAR_WRITE_GATE: "off" });
    expect(off.exitCode).toBe(0);
    expect(off.stderr).toBe("");
  });
});

describe("ZCode write gate \u2014 committed bundle under native node", () => {
  test("bundle refuses the authority database and passes unrelated targets", async () => {
    const fixture = makeHarness("bundle", "hard");
    await seedActiveStore(fixture.harness);

    const storeDb = runGate("node", HOOK_BUNDLE, writeEvent(fixture.storeDb, "not a database"));
    expect(storeDb.exitCode).toBe(2);
    expect(storeDb.stdout).toBe("");
    expect(lines(storeDb)[2]).toBe(AUTHORITY_LINE);

    const unrelated = runGate("node", HOOK_BUNDLE, writeEvent(join(fixture.root, "notes.md"), "# notes"));
    expect(unrelated.exitCode).toBe(0);
    expect(unrelated.stdout).toBe("");
    expect(unrelated.stderr).toBe("");

    // The committed artifact carries the same canonicalization (S-G4b-03).
    const aliases = join(fixture.root, "aliases");
    mkdirSync(aliases, { recursive: true });
    const storeAlias = join(aliases, "cache.db");
    symlinkSync(fixture.storeDb, storeAlias);
    const aliased = runGate("node", HOOK_BUNDLE, writeEvent(storeAlias, "not a database"));
    expect(aliased.exitCode).toBe(2);
    expect(aliased.stdout).toBe("");
    expect(aliased.stderr).toContain("store.direct-write-refused");
  });

  test("bundle: a bound checkout leaves a corrupt execution store to the execution domain", async () => {
    const fixture = makeHarness("bundle-bound-corrupt", "hard");
    // The REAL adopted pair: `ensureCollaborationAuthority` records this
    // checkout's binding, so the lane is owned and the execution file is not a
    // possible legacy owner.
    await seedActiveStore(fixture.harness);
    corruptExecution(fixture.harness);

    // The coordination-document route surfaces the execution store's own
    // refusal, and never the legacy-owner probe's collaboration code.
    const status = runGate("node", HOOK_BUNDLE, writeEvent(join(fixture.harness, "status.json"), BAD_JSON));
    expect(status.exitCode).toBe(2);
    expect(status.stderr).toContain("store.corrupt");
  });

  test("active store bundle refuses the retired status route through the authority", async () => {
    const fixture = makeHarness("bundle-active-status", "hard");
    await seedActiveStore(fixture.harness);
    const run = runGate("node", HOOK_BUNDLE, writeEvent(join(fixture.harness, "status.json"), BAD_JSON));
    expect(run.exitCode).toBe(2);
    // ACTIVE authority: the §5 execution route vetoes unconditionally — the
    // document validator never runs (plan S4, execution-authority.test.ts).
    expect(lines(run)[1]!.startsWith("[high] execution.direct-write-refused: ")).toBe(true);
    expect(lines(run)[2]).toBe(AUTHORITY_LINE);
  });


});

