/** why: scripts/build-zcode-hooks.ts — build + bundle smoke (cross-host hooks
 * contract D2, knowledge doc
 * bun-bundle-ascii-literals two-layer guard). Covers:
 * - the artifact carries the generated banner and INLINES the engine:
 *   no bare `@mstar-harness/engine` import survives (omp bundle-smoke
 *   precedent) and engine symbols are present;
 * - RENDERED assertion of the BUILT artifact under node: a hard-mode block
 *   whose violation message carries a multibyte engine literal renders the
 *   character intact (em-dash present, no latin-1 mojibake `a-tilde`),
 *   exit 2, stdout empty — and pass paths stay fully silent. The hook
 *   executes under node (safe per the isolation matrix), so this is
 *   belt-and-braces for the bun-bundle misdecode bug class plus protection
 *   for any future host that runs the bundle under bun.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { GENERATED_BANNER, HOOK_ENTRIES, buildZcodeHooks } from "./build-zcode-hooks.ts";

const OUTFILE = join(import.meta.dir, "..", HOOK_ENTRIES[0].outfile);
const SESSION_CONTEXT_OUTFILE = join(import.meta.dir, "..", HOOK_ENTRIES[1].outfile);
const VERIFY_STOP_OUTFILE = join(import.meta.dir, "..", HOOK_ENTRIES[2].outfile);
const SKILL_POINTER = "(skill: mstar-artifacts/references/status-and-residuals.md)";

const BAD_JSON = "{ not json";
const VALID_STATUS = JSON.stringify({ version: 2, updated_at: "2026-09-08", workflows: [] });

const fixtures: string[] = [];

function buildHarness(id: string, mstarc?: string): string {
  const root = mkdtempSync(join(tmpdir(), `${id}-`));
  const harness = join(root, ".mstar");
  mkdirSync(join(harness, "runs"), { recursive: true });
  mkdirSync(join(harness, "projects"), { recursive: true });
  writeFileSync(join(harness, "status.json"), VALID_STATUS);
  if (mstarc) writeFileSync(join(root, ".mstarc"), mstarc);
  return root;
}

function hardRepo(): string {
  const root = buildHarness("bgate-hard-", "[config]\nenforcement=hard\n");
  fixtures.push(root);
  return root;
}

function plainRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "bgate-plain-"));
  fixtures.push(root);
  return root;
}

function envWithout(keys: string[], overrides: Record<string, string> = {}): NodeJS.ProcessEnv {
  const merged = { ...process.env };
  for (const key of keys) delete merged[key];
  return Object.assign(merged, overrides);
}

/** Run the BUILT artifact under node (the host's hook command) with a
 * synthetic stdin envelope; scrub harness-affecting env vars. */
function nodeRunGate(payload: unknown, env: Record<string, string> = {}): {
  exitCode: number;
  stdout: string;
  stderr: string;
} {
  const proc = spawnSync("node", [OUTFILE], {
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    env: envWithout(["MSTAR_WRITE_GATE", "MSTAR_HARNESS_DIR", "MSTAR_LOCKED_PATHS"], env),
    encoding: "utf8",
  });
  return { exitCode: proc.status ?? -1, stdout: proc.stdout ?? "", stderr: proc.stderr ?? "" };
}

const COMMITTED_BUNDLES = HOOK_ENTRIES.map(({ outfile }) => {
  const path = join(import.meta.dir, "..", outfile);
  return [path, existsSync(path) ? readFileSync(path) : null] as const;
});

beforeAll(async () => {
  await buildZcodeHooks();
});

afterAll(() => {
  for (const [path, bytes] of COMMITTED_BUNDLES) {
    if (bytes !== null) writeFileSync(path, bytes);
  }
  for (const root of fixtures) rmSync(root, { recursive: true, force: true });
});

describe("build-zcode-hooks — committed artifacts", () => {
  test("git-guard is appended as a canonical bundled entry without moving existing indexed entries", () => {
    expect(HOOK_ENTRIES.slice(0, 3).map(({ outfile }) => outfile)).toEqual([
      "hooks/mstar-write-gate.mjs",
      "hooks/session-context.mjs",
      "hooks/mstar-verify-stop.mjs",
    ]);
    expect(HOOK_ENTRIES[HOOK_ENTRIES.length - 1]).toEqual({
      entry: "hooks/src/git-guard.ts",
      outfile: "hooks/git-guard.mjs",
    });
  });

  test("artifacts carry generated banners naming their sources", () => {
    for (const { entry, outfile } of HOOK_ENTRIES) {
      const bundle = readFileSync(join(import.meta.dir, "..", outfile), "utf8");
      expect(bundle.startsWith(GENERATED_BANNER(entry))).toBe(true);
      expect(bundle).toContain(entry);
    }
  });

  test.each<[string, string, string[]]>([
    ["session-context bundles file-native run summary without a bare import", SESSION_CONTEXT_OUTFILE, ["summarizeRuns", "File-native runs"]],
    ["engine is inlined: no bare @mstar-harness/engine import survives (omp precedent)", OUTFILE, ["harnessDocKindOfTarget", "status.invalid-json"]],
    ["verify-stop bundle is standalone with no bare @mstar-harness/engine import", VERIFY_STOP_OUTFILE, ["MSTAR_AUTONOMOUS_STOP"]],
  ])("%s", (_title, outfile, symbols) => {
    const bundle = readFileSync(outfile, "utf8");
    expect(bundle).not.toMatch(/from\s*["']@mstar-harness\/engine["']/);
    expect(bundle).not.toMatch(/require\(["']@mstar-harness\/engine["']\)/);
    expect(bundle).not.toMatch(/import\(["']@mstar-harness\/engine["']\)/);
    for (const symbol of symbols) expect(bundle).toContain(symbol);
  });
});

describe("build-zcode-hooks — node-run rendered smoke of the BUILT artifact", () => {
  test("hard-mode block: exit 2, stdout empty, contract stderr shape, multibyte literal intact", () => {
    const root = hardRepo();
    // `version` on a snapshot trips workflow.snapshot.reserved-version whose
    // engine message literal carries an em-dash (\u2014 in engine src,
    // re-normalized to raw UTF-8 bytes by bun build) — the rendered
    // assertion that actually exercises the bundle misdecode class.
    const run = nodeRunGate({
      tool_name: "Write",
      tool_input: {
        file_path: join(root, ".mstar", "runs", "wf-x", "snapshot.json"),
        content: JSON.stringify({ schema_version: 1, id: "wf-x", type: "plan", status: "running", started_at: "2026-09-08", updated_at: "2026-09-08", plans: [], version: 2 }),
      },
    });
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    const lines = run.stderr.trimEnd().split("\n");
    expect(lines[0]).toContain("[Morning Star write gate] blocked Write to ");
    expect(lines[0]).toContain("runs/wf-x/snapshot.json");
    expect(lines.some((line) => line.startsWith("[medium] workflow.snapshot.reserved-version: ") && line.endsWith(SKILL_POINTER))).toBe(true);
    expect(run.stderr).toContain("\u2014");
    expect(run.stderr).not.toContain("\u00e2"); // latin-1 mojibake marker
  });

  test("invalid-JSON status write blocks through the built bundle", () => {
    const root = hardRepo();
    const run = nodeRunGate({
      tool_name: "Write",
      tool_input: { file_path: join(root, ".mstar", "status.json"), content: BAD_JSON },
    });
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    const lines = run.stderr.trimEnd().split("\n");
    expect(lines[0]).toContain("[Morning Star write gate] blocked Write to ");
    expect(lines[0]).toContain("status.json");
    expect(lines[1]!.startsWith("[high] status.invalid-json: ")).toBe(true);
  });

  test("non-harness write passes silently (exit 0, both streams empty)", () => {
    const root = plainRepo();
    const run = nodeRunGate({
      tool_name: "Write",
      tool_input: { file_path: join(root, ".mstar", "status.json"), content: BAD_JSON },
    });
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });

  test("MSTAR_WRITE_GATE=off passes a would-block hard write through the built bundle", () => {
    const root = hardRepo();
    const run = nodeRunGate(
      { tool_name: "Write", tool_input: { file_path: join(root, ".mstar", "status.json"), content: BAD_JSON } },
      { MSTAR_WRITE_GATE: "off" },
    );
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });

  test("verify-stop built bundle stays silent in local mode and gates failures in autonomous mode", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "bgate-vstop-")));
    fixtures.push(root);
    execFileSync("git", ["init", "-q"], { cwd: root, stdio: "ignore" });
    mkdirSync(join(root, "scripts"), { recursive: true });
    const checkScript = join(root, "scripts", "check.sh");
    writeFileSync(checkScript, '#!/usr/bin/env bash\necho "smoke fail" >&2\nexit 1\n', "utf8");
    chmodSync(checkScript, 0o755);

    const runStop = (envOverrides: Record<string, string> = {}) => {
      const proc = spawnSync("node", [VERIFY_STOP_OUTFILE], {
        input: JSON.stringify({ cwd: root, session_id: "build-smoke" }),
        env: envWithout(
          ["CLAUDE_CODE_REMOTE", "MSTAR_AUTONOMOUS_STOP", "MSTAR_STOP_HOOK", "GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"],
          envOverrides,
        ),
        encoding: "utf8",
      });
      return { exitCode: proc.status ?? -1, stdout: proc.stdout ?? "", stderr: proc.stderr ?? "" };
    };

    const local = runStop();
    expect(local.exitCode).toBe(0);
    expect(local.stdout).toBe("");
    expect(local.stderr).toBe("");

    const fail = runStop({ MSTAR_AUTONOMOUS_STOP: "1" });
    expect(fail.exitCode).toBe(2);
    expect(fail.stdout).toBe("");
    expect(fail.stderr).toContain("[Morning Star verify-stop]");
    expect(fail.stderr).toContain("smoke fail");

    writeFileSync(checkScript, "#!/usr/bin/env bash\nexit 0\n", "utf8");
    const pass = runStop({ MSTAR_AUTONOMOUS_STOP: "1" });
    expect(pass.exitCode).toBe(0);
    expect(pass.stdout).toBe("");
    expect(pass.stderr).toBe("");
  });
});

