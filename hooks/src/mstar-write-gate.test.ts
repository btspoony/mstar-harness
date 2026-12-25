/**
 * hooks/src/mstar-write-gate.ts — synthetic stdin fixture matrix
 * (contract D3/D4/D5). Each case spawns the hook
 * ENTRY SOURCE with a synthetic PreToolUse envelope and pins the process
 * contract: exit 0 + EMPTY STDOUT on every pass path; exit 2 + stderr-only
 * reason on a hard-mode block. tmp-dir harness fixtures follow
 * packages/engine/src/domains/workflow/gates.test.ts (default layout; `.mstarc`
 * `[config] enforcement=hard` for hard mode). The committed BUNDLE is
 * exercised under node separately (scripts/build-zcode-hooks.test.ts).
 */
import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";

const HOOK = join(import.meta.dir, "mstar-write-gate.ts");
const BUNDLE_HOOK = join(import.meta.dir, "..", "mstar-write-gate.mjs");
const SKILL_POINTER = "(skill: mstar-artifacts/references/status-and-residuals.md)";
const TAMPER_LOCK_SKILL_POINTER = "(skill: mstar-phase-gates/references/execute-gates.md)";
const ENFORCEMENT_LINE =
  "Enforcement: hard \u2014 this repo opts in via .mstarc/compass; disable for this session with MSTAR_WRITE_GATE=off.";

const VALID_STATUS = JSON.stringify({ version: 2, updated_at: "2026-09-08", workflows: [] });
const BAD_JSON = "{ not json";

interface Fixture {
  root: string;
  harness: string;
}

function buildHarness(id: string, mstarc?: string): Fixture {
  // why: realpath'd root — the gate displays harness-relative targets only
  // when the target and the harness agree canonically (macOS /var →
  // /private/var would otherwise force the absolute form).
  const root = realpathSync(mkdtempSync(join(tmpdir(), `${id}-`)));
  const harness = join(root, ".mstar");
  mkdirSync(join(harness, "workflows"), { recursive: true });
  mkdirSync(join(harness, "projects"), { recursive: true });
  writeFileSync(join(harness, "status.json"), VALID_STATUS);
  if (mstarc) writeFileSync(join(root, ".mstarc"), mstarc);
  return { root, harness };
}

const fixtures: Fixture[] = [];

function hardRepo(): Fixture {
  const fixture = buildHarness("wgate-hard-", "[config]\nenforcement=hard\n");
  fixtures.push(fixture);
  return fixture;
}

function softRepo(): Fixture {
  const fixture = buildHarness("wgate-soft-");
  fixtures.push(fixture);
  return fixture;
}

function plainRepo(): string {
  const root = mkdtempSync(join(tmpdir(), "wgate-plain-"));
  fixtures.push({ root, harness: join(root, ".mstar") });
  return root;
}

interface RunOptions {
  env?: Record<string, string>;
}

function runGateWith(
  runtime: string,
  scriptPath: string,
  payload: unknown,
  options: RunOptions = {},
): {
  exitCode: number;
  stdout: string;
  stderr: string;
} {
  const env = { ...process.env };
  delete env.MSTAR_WRITE_GATE;
  delete env.MSTAR_HARNESS_DIR;
  delete env.MSTAR_LOCKED_PATHS;
  Object.assign(env, options.env);
  const proc = spawnSync(runtime, [scriptPath], {
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    env,
    encoding: "utf8",
  });
  return { exitCode: proc.status ?? -1, stdout: proc.stdout ?? "", stderr: proc.stderr ?? "" };
}

function runGate(payload: unknown, options: RunOptions = {}): {
  exitCode: number;
  stdout: string;
  stderr: string;
} {
  return runGateWith(process.execPath, HOOK, payload, options);
}

function runBundleGate(payload: unknown, options: RunOptions = {}): {
  exitCode: number;
  stdout: string;
  stderr: string;
} {
  return runGateWith("node", BUNDLE_HOOK, payload, options);
}

function parseHookStatuses(output: string): Array<Record<string, string>> {
  return Array.from(output.matchAll(/\x1b\]7501;([^\x1b]*)\x1b\\/g), ([, body]) => {
    const fields: Record<string, string> = {};
    for (const pair of body!.split(":")) {
      const separator = pair.indexOf("=");
      fields[pair.slice(0, separator)] = pair.slice(separator + 1);
    }
    return fields;
  });
}

function runGateWithTty(
  runtime: string,
  scriptPath: string,
  payload: unknown,
  stdoutPath: string,
  options: RunOptions = {},
): { exitCode: number; stdout: string; terminal: string; statuses: Array<Record<string, string>> } {
  const env = { ...process.env };
  delete env.MSTAR_WRITE_GATE;
  delete env.MSTAR_HARNESS_DIR;
  delete env.MSTAR_LOCKED_PATHS;
  delete env.REX_BLOCK;
  delete env.MSTAR_REX_STATUS;
  Object.assign(env, options.env);
  const inputPath = `${stdoutPath}.stdin`;
  writeFileSync(inputPath, typeof payload === "string" ? payload : JSON.stringify(payload));
  const proc = spawnSync(
    "/bin/sh",
    ["-c", process.platform === "darwin"
      ? 'exec script -q /dev/null /bin/sh -c "$MSTAR_HOOK_TEST_COMMAND" < /dev/null'
      : 'exec script -q -e -c "$MSTAR_HOOK_TEST_COMMAND" /dev/null'],
    {
      env: {
        ...env,
        MSTAR_HOOK_TEST_RUNTIME: runtime,
        MSTAR_HOOK_TEST_SCRIPT: scriptPath,
        MSTAR_HOOK_TEST_STDOUT: stdoutPath,
        MSTAR_HOOK_TEST_INPUT: inputPath,
        MSTAR_HOOK_TEST_COMMAND: 'exec "$MSTAR_HOOK_TEST_RUNTIME" "$MSTAR_HOOK_TEST_SCRIPT" < "$MSTAR_HOOK_TEST_INPUT" > "$MSTAR_HOOK_TEST_STDOUT"',
      },
      encoding: "utf8",
    },
  );
  expect(proc.error).toBeUndefined();
  const terminal = proc.stdout ?? "";
  return {
    exitCode: proc.status ?? -1,
    stdout: readFileSync(stdoutPath, "utf8"),
    terminal,
    statuses: parseHookStatuses(terminal),
  };
}

function writeEvent(toolInput: Record<string, unknown>, cwd?: string): unknown {
  return cwd === undefined ? { tool_name: "Write", tool_input: toolInput } : { tool_name: "Write", tool_input: toolInput, cwd };
}

describe("write gate - hard-mode blocks (exit 2 + stderr, stdout empty)", () => {
  test("Write with file_path + invalid JSON content blocks with the contract stderr shape", () => {
    const { root } = hardRepo();
    const run = runGate(writeEvent({ file_path: join(root, ".mstar", "status.json"), content: BAD_JSON }));
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    const lines = run.stderr.trimEnd().split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe("[Morning Star write gate] blocked Write to status.json");
    expect(lines[1]!.startsWith("[high] status.invalid-json: ")).toBe(true);
    expect(lines[1]!.endsWith(SKILL_POINTER)).toBe(true);
    expect(lines[2]).toBe(ENFORCEMENT_LINE);
  });

  test("Edit via the path key validates the on-disk file (edit path) and blocks", () => {
    const { harness } = hardRepo();
    const bad = join(harness, "workflows", "wf-bad", "snapshot.json");
    mkdirSync(join(bad, ".."), { recursive: true });
    writeFileSync(bad, BAD_JSON);
    const run = runGate({ tool_name: "Edit", tool_input: { path: bad } });
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    const lines = run.stderr.trimEnd().split("\n");
    expect(lines[0]).toBe("[Morning Star write gate] blocked Edit to workflows/wf-bad/snapshot.json");
    expect(lines[1]!.startsWith("[high] status.invalid-json: ")).toBe(true);
  });

  test("paths[] union: the gated entry blocks even next to non-gated ones", () => {
    const { root } = hardRepo();
    const run = runGate(
      writeEvent({
        paths: [join(root, "README.md"), join(root, ".mstar", "status.json")],
        content: BAD_JSON,
      }),
    );
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("blocked Write to status.json");
  });

  test("relative file_path resolves against input.cwd and blocks", () => {
    const { root } = hardRepo();
    const run = runGate(writeEvent({ file_path: ".mstar/status.json", content: BAD_JSON }, root));
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("blocked Write to status.json");
  });

  test("engine violation literals with multibyte characters render intact (no mojibake)", () => {
    const { root } = hardRepo();
    // `version` on a snapshot trips workflow.snapshot.reserved-version whose
    // engine message literal carries an em-dash (\u2014 in engine src).
    const run = runGate(
      writeEvent({
        file_path: join(root, ".mstar", "workflows", "wf-x", "snapshot.json"),
        content: JSON.stringify({ schema_version: 1, id: "wf-x", type: "plan", status: "running", started_at: "2026-09-08", updated_at: "2026-09-08", plans: [], version: 2 }),
      }),
    );
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("\u2014");
    expect(run.stderr).not.toContain("\u00e2"); // latin-1 mojibake marker
  });

  test("a chained symlink alias landing on the authority database blocks (issue #442)", () => {
    const { root } = hardRepo();
    const inner = join(root, "chain-inner");
    const outer = join(root, "chain-outer");
    symlinkSync(join(root, ".mstar", "store.db-wal"), inner);
    symlinkSync("chain-inner", outer);
    const run = runGate(writeEvent({ file_path: outer, content: "x" }));
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("[high] store.direct-write-refused:");
  });

  test("a cyclic symlink target refuses fail-closed instead of passing", () => {
    const { root } = hardRepo();
    symlinkSync("cycle-b", join(root, "cycle-a"));
    symlinkSync("cycle-a", join(root, "cycle-b"));
    const run = runGate(writeEvent({ file_path: join(root, "cycle-a"), content: "x" }));
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("[high] write.symlink-resolution-refused:");
  });
});

describe("write gate - silent passes (exit 0, no output)", () => {
  test("MSTAR_WRITE_GATE=off is checked FIRST: a would-block hard write passes", () => {
    const { root } = hardRepo();
    const run = runGate(writeEvent({ file_path: join(root, ".mstar", "status.json"), content: BAD_JSON }), {
      env: { MSTAR_WRITE_GATE: "off" },
    });
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });

  test("soft-mode violation is a silent pass (omp Gate-1 parity)", () => {
    const { root } = softRepo();
    const run = runGate(writeEvent({ file_path: join(root, ".mstar", "status.json"), content: BAD_JSON }));
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });

  test("non-harness repo: never blocks", () => {
    const root = plainRepo();
    const run = runGate(writeEvent({ file_path: join(root, ".mstar", "status.json"), content: BAD_JSON }));
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });

  test("relative file_path without cwd resolves against the hook process cwd (ungated here)", () => {
    hardRepo(); // fixture existence must not matter — cwd points at the worktree, not the fixture
    const run = runGate(writeEvent({ file_path: ".mstar/status.json", content: BAD_JSON }));
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });

  test("missing tool_input", () => {
    hardRepo();
    const run = runGate({ tool_name: "Write" });
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });

  test("non-object tool_input", () => {
    hardRepo();
    const run = runGate({ tool_name: "Write", tool_input: "str" });
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });

  test("non-JSON stdin", () => {
    hardRepo();
    const run = runGate("not json at all {{{");
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });

  test("unknown tool_name", () => {
    const { root } = hardRepo();
    const run = runGate({ tool_name: "Note", tool_input: { file_path: join(root, ".mstar", "status.json"), content: BAD_JSON } });
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });

  test("path values that are empty or non-string never manufacture targets", () => {
    const { root } = hardRepo();
    const run = runGate(
      writeEvent({
        file_path: "",
        path: 42,
        paths: ["   ", null, join(root, ".mstar", "status.json"), 7],
        content: BAD_JSON,
      }),
    );
    // The one real path in the union is gated and blocks — proving the
    // junk entries were tolerated without disabling the gate.
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
  });

  test("fresh-scaffold write (no content key, nonexistent target) passes", () => {
    const { root } = hardRepo();
    const run = runGate(writeEvent({ file_path: join(root, ".mstar", "status.json") }));
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });

  test("valid coordination-doc content passes", () => {
    const { root } = hardRepo();
    const run = runGate(writeEvent({ file_path: join(root, ".mstar", "status.json"), content: VALID_STATUS }));
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });
});

describe("write gate - deterministic edit reconstruction (post-edit validation)", () => {
  test("deterministic edit validates the RECONSTRUCTED result (pre-edit invalid -> pass)", () => {
    const { root, harness } = hardRepo();
    writeFileSync(join(harness, "status.json"), "not json at all"); // pre-edit invalid
    const run = runGate({
      tool_name: "Edit",
      tool_input: {
        file_path: join(root, ".mstar", "status.json"),
        old_string: "not json at all",
        new_string: VALID_STATUS, // unique match; reconstruction is valid
      },
    });
    expect(run.exitCode).toBe(0); // pass PROVES post-edit validation (pre-edit fallback would block)
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });

  test("replace_all reconstruction validates the joined result (pre-edit invalid -> pass)", () => {
    const { root, harness } = hardRepo();
    writeFileSync(join(harness, "status.json"), `//${VALID_STATUS}//`); // pre-edit invalid; `//` occurs twice
    const run = runGate({
      tool_name: "Edit",
      tool_input: {
        file_path: join(root, ".mstar", "status.json"),
        old_string: "//",
        new_string: " ", // whitespace-padded JSON parses fine
        replace_all: true,
      },
    });
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });

  test("deterministic-but-invalid reconstruction blocks under hard (exit 2)", () => {
    const { root } = hardRepo();
    const run = runGate({
      tool_name: "Edit",
      tool_input: {
        file_path: join(root, ".mstar", "status.json"),
        old_string: '"workflows":[]', // unique match in the valid on-disk doc
        new_string: '"workflows"', // reconstruction is broken JSON
      },
    });
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("[high] status.invalid-json:");
  });

  test("empty new_string deletion producing invalid JSON is reconstructed and blocked (source + node bundle)", () => {
    const { root } = hardRepo();
    const payload = {
      tool_name: "Edit",
      tool_input: {
        file_path: join(root, ".mstar", "status.json"),
        old_string: '"workflows":[]',
        new_string: "",
      },
    };
    const srcRun = runGate(payload);
    expect(srcRun.exitCode).toBe(2);
    expect(srcRun.stdout).toBe("");
    expect(srcRun.stderr).toContain("[high] status.invalid-json:");

    const nodeRun = runBundleGate(payload);
    expect(nodeRun.exitCode).toBe(2);
    expect(nodeRun.stdout).toBe("");
    expect(nodeRun.stderr).toContain("[high] status.invalid-json:");
  });

  test("empty new_string deletion repairing invalid pre-edit doc passes reconstruction", () => {
    const { root, harness } = hardRepo();
    writeFileSync(join(harness, "status.json"), `//${VALID_STATUS}//`);
    const run = runGate({
      tool_name: "Edit",
      tool_input: {
        file_path: join(root, ".mstar", "status.json"),
        old_string: "//",
        new_string: "",
        replace_all: true,
      },
    });
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });

  test("ambiguous match without replace_all falls back to the PRE-edit state (valid -> pass)", () => {
    const { root } = hardRepo();
    // `"` occurs 8 times in the valid doc; a (wrongly) validated
    // reconstruction would be broken JSON and block — the pass proves the
    // pre-edit fallback ran.
    const run = runGate({
      tool_name: "Edit",
      tool_input: { file_path: join(root, ".mstar", "status.json"), old_string: '"', new_string: "x" },
    });
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });

  test("ambiguous match on an already-invalid doc blocks via the pre-edit fallback", () => {
    const { root, harness } = hardRepo();
    writeFileSync(join(harness, "status.json"), "{ not json"); // pre-edit invalid
    const run = runGate({
      tool_name: "Edit",
      tool_input: { file_path: join(root, ".mstar", "status.json"), old_string: "not", new_string: "fixed" },
    });
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("[high] status.invalid-json:");
  });

  test("reconstruction error (nonexistent target) falls back to the fresh-scaffold pass", () => {
    const { root } = hardRepo();
    const run = runGate({
      tool_name: "Edit",
      tool_input: {
        file_path: join(root, ".mstar", "status.json"),
        old_string: "anything",
        new_string: "else",
      },
    });
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });
});

describe("write gate - oversized violation (ZCode-host divergence, Amendment B)", () => {
  const OVERSIZED = "x".repeat(2 * 1024 * 1024 + 1);

  test("oversized content in a hard repo blocks with status.oversized naming the escape hatch", () => {
    const { root } = hardRepo();
    const run = runGate(writeEvent({ file_path: join(root, ".mstar", "status.json"), content: OVERSIZED }));
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    const lines = run.stderr.trimEnd().split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]!.startsWith("[high] status.oversized: ")).toBe(true);
    expect(lines[1]).toContain("MSTAR_WRITE_GATE=off");
    expect(lines[2]).toBe(ENFORCEMENT_LINE);
  });

  test("oversized content in a soft repo stays a silent pass", () => {
    const { root } = softRepo();
    const run = runGate(writeEvent({ file_path: join(root, ".mstar", "status.json"), content: OVERSIZED }));
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });

  test("oversized on-disk gated target (edit path) violates", () => {
    const { root, harness } = hardRepo();
    writeFileSync(join(harness, "status.json"), OVERSIZED);
    const run = runGate({ tool_name: "Edit", tool_input: { path: join(root, ".mstar", "status.json") } });
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("[high] status.oversized:");
    expect(run.stderr).toContain("MSTAR_WRITE_GATE=off");
  });

  test("oversized on-disk target skips reconstruction (bounded fallback) and still violates", () => {
    const { root, harness } = hardRepo();
    writeFileSync(join(harness, "status.json"), OVERSIZED);
    const run = runGate({
      tool_name: "Edit",
      tool_input: {
        file_path: join(root, ".mstar", "status.json"),
        old_string: "xxx",
        new_string: "yyy",
        replace_all: true, // deterministic shape, but the stat guard bounds the read first
      },
    });
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("[high] status.oversized:");
  });
});

describe("write gate - hardening (header injection + target cap)", () => {
  test("control characters in the target path cannot break the stderr header; block still fires", () => {
    const { harness } = hardRepo();
    // The engine's canonical `[^/]+` rel patterns admit control chars — a
    // workflow dir literally named with a newline plus a forged violation
    //-looking line must render hex-escaped on a single header line.
    const forged = join(harness, "workflows", "wf\n[high] forged: ok", "snapshot.json");
    mkdirSync(join(forged, ".."), { recursive: true });
    writeFileSync(forged, BAD_JSON);
    const run = runGate(writeEvent({ file_path: forged, content: BAD_JSON }));
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    const lines = run.stderr.trimEnd().split("\n");
    expect(lines).toHaveLength(3); // header stays ONE line
    expect(lines[0]).toBe("[Morning Star write gate] blocked Write to workflows/wf\\x0a[high] forged: ok/snapshot.json");
    expect(lines[1]!.startsWith("[high] status.invalid-json: ")).toBe(true);
    expect(lines[2]).toBe(ENFORCEMENT_LINE);
  });

  test("gated target in the last in-cap slot still blocks (cap boundary)", () => {
    const { root } = hardRepo();
    const paths: string[] = [];
    for (let i = 0; i < 31; i++) paths.push(join(root, "ungated", `f${i}.txt`));
    paths.push(join(root, ".mstar", "status.json")); // index 31 — within the 32 cap
    const run = runGate(writeEvent({ paths, content: BAD_JSON }));
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
  });

  test("gated target beyond the 32-target cap skips gating silently (fail-open)", () => {
    const { root } = hardRepo();
    const paths: string[] = [];
    for (let i = 0; i < 32; i++) paths.push(join(root, "ungated", `f${i}.txt`));
    paths.push(join(root, ".mstar", "status.json")); // index 32 — first beyond the cap
    const run = runGate(writeEvent({ paths, content: BAD_JSON }));
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });
});

describe("write gate - opt-in tamper-lock", () => {
  function lockRepo(prefix = "wgate-lock-"): string {
    const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
    fixtures.push({ root, harness: join(root, ".mstar") });
    mkdirSync(join(root, "scripts"), { recursive: true });
    mkdirSync(join(root, "hooks"), { recursive: true });
    mkdirSync(join(root, "hooks-extra"), { recursive: true });
    mkdirSync(join(root, "tests", "acceptance"), { recursive: true });
    mkdirSync(join(root, ".claude"), { recursive: true });
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "scripts", "check.sh"), "#!/usr/bin/env bash\nexit 0\n");
    writeFileSync(join(root, "scripts", "check.sh.bak"), "# backup\n");
    writeFileSync(join(root, "hooks", "git-guard.mjs"), "// guard\n");
    writeFileSync(join(root, "hooks-extra", "ok.mjs"), "// unlocked\n");
    writeFileSync(join(root, "tests", "acceptance", "a.test.ts"), "export {};\n");
    writeFileSync(join(root, ".claude", "settings.json"), "{}\n");
    writeFileSync(join(root, "src", "app.ts"), "export const ok = true;\n");
    return root;
  }

  test("inactive by default: ordinary edits to verification assets pass silently", () => {
    const root = lockRepo();
    for (const rel of ["scripts/check.sh", "hooks/git-guard.mjs", "tests/acceptance/a.test.ts", ".claude/settings.json"]) {
      const run = runGate(writeEvent({ file_path: join(root, rel), content: "edited" }, root));
      expect(run.exitCode).toBe(0);
      expect(run.stdout).toBe("");
      expect(run.stderr).toBe("");
    }
  });

  test("empty MSTAR_LOCKED_PATHS and empty manifest paths stay inactive and do not self-lock", () => {
    const root = lockRepo();
    mkdirSync(join(root, ".mstar"), { recursive: true });
    const manifestPath = join(root, ".mstar", "locked-paths.json");
    writeFileSync(manifestPath, JSON.stringify({ paths: [] }));

    const editScript = runGate(writeEvent({ file_path: join(root, "scripts", "check.sh"), content: "ok" }, root), {
      env: { MSTAR_LOCKED_PATHS: `${delimiter}  ${delimiter}` },
    });
    expect(editScript.exitCode).toBe(0);
    expect(editScript.stdout).toBe("");
    expect(editScript.stderr).toBe("");

    const editManifest = runGate(writeEvent({ file_path: manifestPath, content: JSON.stringify({ paths: [] }) }, root));
    expect(editManifest.exitCode).toBe(0);
    expect(editManifest.stdout).toBe("");
    expect(editManifest.stderr).toBe("");
  });

  test("MSTAR_LOCKED_PATHS blocks locked files and directories while allowing unlocked siblings", () => {
    const root = lockRepo();
    const lockedEnv = [
      "scripts/check.sh",
      "hooks/",
      "tests/acceptance",
      ".claude/settings.json",
    ].join(delimiter);

    const checkRun = runGate(writeEvent({ file_path: join(root, "scripts", "check.sh"), content: "tamper" }, root), {
      env: { MSTAR_LOCKED_PATHS: lockedEnv },
    });
    expect(checkRun.exitCode).toBe(2);
    expect(checkRun.stdout).toBe("");
    const lines = checkRun.stderr.trimEnd().split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe("[Morning Star write gate] blocked Write to scripts/check.sh");
    expect(lines[1]!.startsWith("[high] write.tamper-lock: scripts/check.sh is protected by an active tamper-lock (")).toBe(true);
    expect(lines[1]!.endsWith(TAMPER_LOCK_SKILL_POINTER)).toBe(true);
    expect(lines[2]).toContain("MSTAR_LOCKED_PATHS");
    expect(lines[2]).toContain("MSTAR_WRITE_GATE=off");

    const hookEdit = runGate(
      { tool_name: "Edit", tool_input: { file_path: join(root, "hooks", "git-guard.mjs"), old_string: "guard", new_string: "noop" }, cwd: root },
      { env: { MSTAR_LOCKED_PATHS: lockedEnv } },
    );
    expect(hookEdit.exitCode).toBe(2);
    expect(hookEdit.stdout).toBe("");
    expect(hookEdit.stderr).toContain("[Morning Star write gate] blocked Edit to hooks/git-guard.mjs");
    expect(hookEdit.stderr).toContain("[high] write.tamper-lock:");

    for (const rel of ["tests/acceptance/a.test.ts", "tests/acceptance/new-file.test.ts", ".claude/settings.json"]) {
      const blocked = runGate(writeEvent({ file_path: join(root, rel), content: "tamper" }, root), {
        env: { MSTAR_LOCKED_PATHS: lockedEnv },
      });
      expect(blocked.exitCode).toBe(2);
      expect(blocked.stdout).toBe("");
      expect(blocked.stderr).toContain("[high] write.tamper-lock:");
    }

    for (const rel of ["src/app.ts", "hooks-extra/ok.mjs", "scripts/check.sh.bak"]) {
      const allowed = runGate(writeEvent({ file_path: join(root, rel), content: "ok" }, root), {
        env: { MSTAR_LOCKED_PATHS: lockedEnv },
      });
      expect(allowed.exitCode).toBe(0);
      expect(allowed.stdout).toBe("");
      expect(allowed.stderr).toBe("");
    }
  });

  test("MSTAR_LOCKED_PATHS supports absolute lock entries and non-existent trailing-slash directories", () => {
    const root = lockRepo();
    const lockedEnv = [join(root, "scripts", "check.sh"), "tests/future-locked/"].join(delimiter);

    const absHit = runGate(writeEvent({ file_path: join(root, "scripts", "check.sh"), content: "tamper" }, root), {
      env: { MSTAR_LOCKED_PATHS: lockedEnv },
    });
    expect(absHit.exitCode).toBe(2);
    expect(absHit.stdout).toBe("");
    expect(absHit.stderr).toContain("[high] write.tamper-lock:");

    const futureHit = runGate(writeEvent({ file_path: join(root, "tests", "future-locked", "spec.test.ts"), content: "tamper" }, root), {
      env: { MSTAR_LOCKED_PATHS: lockedEnv },
    });
    expect(futureHit.exitCode).toBe(2);
    expect(futureHit.stdout).toBe("");
    expect(futureHit.stderr).toContain("[high] write.tamper-lock:");
  });

  test(".mstar/locked-paths.json locks listed assets, self-locks itself, and blocks symlink aliases", () => {
    const root = lockRepo();
    mkdirSync(join(root, ".mstar"), { recursive: true });
    const manifestPath = join(root, ".mstar", "locked-paths.json");
    writeFileSync(
      manifestPath,
      JSON.stringify({ paths: ["scripts/check.sh", "hooks/"], reason: "acceptance lock" }),
    );

    const directHit = runGate(writeEvent({ file_path: join(root, "scripts", "check.sh"), content: "tamper" }, root));
    expect(directHit.exitCode).toBe(2);
    expect(directHit.stdout).toBe("");
    expect(directHit.stderr).toContain("[high] write.tamper-lock: scripts/check.sh is protected by an active tamper-lock (acceptance lock)");
    expect(directHit.stderr).toContain(TAMPER_LOCK_SKILL_POINTER);

    const selfWrite = runGate(writeEvent({ file_path: manifestPath, content: JSON.stringify({ paths: [] }) }, root));
    expect(selfWrite.exitCode).toBe(2);
    expect(selfWrite.stdout).toBe("");
    expect(selfWrite.stderr).toContain("[Morning Star write gate] blocked Write to .mstar/locked-paths.json");
    expect(selfWrite.stderr).toContain("[high] write.tamper-lock:");

    const selfEdit = runGate({
      tool_name: "Edit",
      tool_input: { file_path: ".mstar/locked-paths.json", old_string: "scripts/check.sh", new_string: "none" },
      cwd: root,
    });
    expect(selfEdit.exitCode).toBe(2);
    expect(selfEdit.stdout).toBe("");
    expect(selfEdit.stderr).toContain("[high] write.tamper-lock:");

    const fileAlias = join(root, "check-alias.sh");
    symlinkSync(join(root, "scripts", "check.sh"), fileAlias);
    const aliasHit = runGate(writeEvent({ file_path: fileAlias, content: "tamper" }, root));
    expect(aliasHit.exitCode).toBe(2);
    expect(aliasHit.stdout).toBe("");
    expect(aliasHit.stderr).toContain("[high] write.tamper-lock:");

    const manifestAlias = join(root, "unlock-alias.json");
    symlinkSync(manifestPath, manifestAlias);
    const manifestAliasHit = runGate(writeEvent({ file_path: manifestAlias, content: "{}" }, root));
    expect(manifestAliasHit.exitCode).toBe(2);
    expect(manifestAliasHit.stdout).toBe("");
    expect(manifestAliasHit.stderr).toContain("[high] write.tamper-lock:");

    const dirAlias = join(root, "hooks-alias");
    symlinkSync(join(root, "hooks"), dirAlias);
    const dirAliasHit = runGate(writeEvent({ file_path: join(dirAlias, "new-hook.mjs"), content: "tamper" }, root));
    expect(dirAliasHit.exitCode).toBe(2);
    expect(dirAliasHit.stdout).toBe("");
    expect(dirAliasHit.stderr).toContain("[high] write.tamper-lock:");

    const unlocked = runGate(writeEvent({ file_path: join(root, "src", "app.ts"), content: "ok" }, root));
    expect(unlocked.exitCode).toBe(0);
    expect(unlocked.stdout).toBe("");
    expect(unlocked.stderr).toBe("");
  });

  test("resolves checkoutRoot via git rev-parse --show-toplevel when cwd is a subdirectory and unions env + manifest", () => {
    const root = lockRepo("wgate-lock-git-");
    expect(spawnSync("git", ["init", "-q"], { cwd: root }).status).toBe(0);
    mkdirSync(join(root, ".mstar"), { recursive: true });
    writeFileSync(
      join(root, ".mstar", "locked-paths.json"),
      JSON.stringify({ paths: ["scripts/check.sh"], reason: "repo manifest lock" }),
    );
    const subCwd = join(root, "src");

    const manifestHit = runGate(writeEvent({ file_path: "../scripts/check.sh", content: "tamper" }, subCwd), {
      env: { MSTAR_LOCKED_PATHS: ".claude/settings.json" },
    });
    expect(manifestHit.exitCode).toBe(2);
    expect(manifestHit.stdout).toBe("");
    expect(manifestHit.stderr).toContain("[Morning Star write gate] blocked Write to scripts/check.sh");
    expect(manifestHit.stderr).toContain("repo manifest lock");

    const envHit = runGate(writeEvent({ file_path: "../.claude/settings.json", content: "{}" }, subCwd), {
      env: { MSTAR_LOCKED_PATHS: ".claude/settings.json" },
    });
    expect(envHit.exitCode).toBe(2);
    expect(envHit.stdout).toBe("");
    expect(envHit.stderr).toContain("[Morning Star write gate] blocked Write to .claude/settings.json");
    expect(envHit.stderr).toContain("[high] write.tamper-lock:");

    const unlocked = runGate(writeEvent({ file_path: "app.ts", content: "export const ok = true;\n" }, subCwd), {
      env: { MSTAR_LOCKED_PATHS: ".claude/settings.json" },
    });
    expect(unlocked.exitCode).toBe(0);
    expect(unlocked.stdout).toBe("");
    expect(unlocked.stderr).toBe("");
  });

  test("resolves relative MSTAR_LOCKED_PATHS against ancestor manifest root in a non-git subdirectory", () => {
    const root = lockRepo("wgate-lock-nongit-");
    mkdirSync(join(root, ".mstar"), { recursive: true });
    writeFileSync(
      join(root, ".mstar", "locked-paths.json"),
      JSON.stringify({ paths: ["scripts/check.sh"], reason: "ancestor manifest lock" }),
    );
    const subCwd = join(root, "src");

    const envHit = runGate(writeEvent({ file_path: "../.claude/settings.json", content: "{}" }, subCwd), {
      env: { MSTAR_LOCKED_PATHS: ".claude/settings.json" },
    });
    expect(envHit.exitCode).toBe(2);
    expect(envHit.stdout).toBe("");
    expect(envHit.stderr).toContain("[Morning Star write gate] blocked Write to .claude/settings.json");
    expect(envHit.stderr).toContain("[high] write.tamper-lock:");

    const manifestHit = runGate(writeEvent({ file_path: "../scripts/check.sh", content: "tamper" }, subCwd), {
      env: { MSTAR_LOCKED_PATHS: ".claude/settings.json" },
    });
    expect(manifestHit.exitCode).toBe(2);
    expect(manifestHit.stdout).toBe("");
    expect(manifestHit.stderr).toContain("[Morning Star write gate] blocked Write to scripts/check.sh");
    expect(manifestHit.stderr).toContain("ancestor manifest lock");

    const unlocked = runGate(writeEvent({ file_path: "app.ts", content: "export const ok = true;\n" }, subCwd), {
      env: { MSTAR_LOCKED_PATHS: ".claude/settings.json" },
    });
    expect(unlocked.exitCode).toBe(0);
    expect(unlocked.stdout).toBe("");
    expect(unlocked.stderr).toBe("");
  });

  test("cyclic symlink target while tamper-lock is active fails closed with write.symlink-resolution-refused", () => {
    const root = lockRepo();
    symlinkSync("cycle-b", join(root, "cycle-a"));
    symlinkSync("cycle-a", join(root, "cycle-b"));

    const run = runGate(writeEvent({ file_path: join(root, "cycle-a"), content: "x" }, root), {
      env: { MSTAR_LOCKED_PATHS: "scripts/check.sh" },
    });
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("[high] write.symlink-resolution-refused:");
  });

  test("control characters in manifest reason cannot break stderr line structure", () => {
    const root = lockRepo();
    mkdirSync(join(root, ".mstar"), { recursive: true });
    writeFileSync(
      join(root, ".mstar", "locked-paths.json"),
      JSON.stringify({ paths: ["scripts/check.sh"], reason: "lock\n[high] forged: ok" }),
    );
    const run = runGate(writeEvent({ file_path: join(root, "scripts", "check.sh"), content: "tamper" }, root));
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    const lines = run.stderr.trimEnd().split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain("lock\\x0a[high] forged: ok");
  });

  test("malformed or unparseable .mstar/locked-paths.json fails closed with write.tamper-lock.manifest-invalid", () => {
    const malformedCases = [
      "{ not valid json",
      "[]",
      JSON.stringify({ paths: "scripts/check.sh" }),
      JSON.stringify({ paths: [""] }),
      JSON.stringify({ paths: [42] }),
      JSON.stringify({ paths: ["scripts/check.sh"], reason: 99 }),
    ];

    for (const raw of malformedCases) {
      const root = lockRepo();
      mkdirSync(join(root, ".mstar"), { recursive: true });
      writeFileSync(join(root, ".mstar", "locked-paths.json"), raw);
      const run = runGate(writeEvent({ file_path: join(root, "src", "app.ts"), content: "ok" }, root));
      expect(run.exitCode).toBe(2);
      expect(run.stdout).toBe("");
      expect(run.stderr).toContain("[high] write.tamper-lock.manifest-invalid:");
      expect(run.stderr).toContain("repair or remove .mstar/locked-paths.json outside the implementation turn, or set MSTAR_WRITE_GATE=off");
      expect(run.stderr).toContain(TAMPER_LOCK_SKILL_POINTER);
    }

    const dirRoot = lockRepo();
    mkdirSync(join(dirRoot, ".mstar", "locked-paths.json"), { recursive: true });
    const dirRun = runGate(writeEvent({ file_path: join(dirRoot, "src", "app.ts"), content: "ok" }, dirRoot));
    expect(dirRun.exitCode).toBe(2);
    expect(dirRun.stdout).toBe("");
    expect(dirRun.stderr).toContain("[high] write.tamper-lock.manifest-invalid:");
  });

  test("MSTAR_WRITE_GATE=off bypasses active env lock, manifest self-lock, and malformed manifest", () => {
    const root = lockRepo();
    mkdirSync(join(root, ".mstar"), { recursive: true });
    const manifestPath = join(root, ".mstar", "locked-paths.json");
    writeFileSync(manifestPath, JSON.stringify({ paths: ["scripts/check.sh"], reason: "locked" }));

    const envBypass = runGate(writeEvent({ file_path: join(root, "scripts", "check.sh"), content: "ok" }, root), {
      env: { MSTAR_LOCKED_PATHS: "scripts/check.sh", MSTAR_WRITE_GATE: "off" },
    });
    expect(envBypass.exitCode).toBe(0);
    expect(envBypass.stdout).toBe("");
    expect(envBypass.stderr).toBe("");

    const selfBypass = runGate(writeEvent({ file_path: manifestPath, content: JSON.stringify({ paths: [] }) }, root), {
      env: { MSTAR_WRITE_GATE: "off" },
    });
    expect(selfBypass.exitCode).toBe(0);
    expect(selfBypass.stdout).toBe("");
    expect(selfBypass.stderr).toBe("");

    writeFileSync(manifestPath, "{ broken");
    const malformedBypass = runGate(writeEvent({ file_path: join(root, "src", "app.ts"), content: "ok" }, root), {
      env: { MSTAR_WRITE_GATE: "off" },
    });
    expect(malformedBypass.exitCode).toBe(0);
    expect(malformedBypass.stdout).toBe("");
    expect(malformedBypass.stderr).toBe("");
  });

  test("cross-checkout targets enforce the target checkout manifest when cwd points elsewhere or is omitted", () => {
    const primary = lockRepo("wgate-primary-");
    const sibling = lockRepo("wgate-sibling-");
    expect(spawnSync("git", ["init", "-q"], { cwd: primary }).status).toBe(0);
    expect(spawnSync("git", ["init", "-q"], { cwd: sibling }).status).toBe(0);
    mkdirSync(join(sibling, ".mstar"), { recursive: true });
    const siblingManifest = join(sibling, ".mstar", "locked-paths.json");
    writeFileSync(
      siblingManifest,
      JSON.stringify({ paths: ["scripts/check.sh", "hooks/"], reason: "sibling worktree lock" }),
    );

    const fromPrimary = runGate(writeEvent({ file_path: join(sibling, "scripts", "check.sh"), content: "tamper" }, primary));
    expect(fromPrimary.exitCode).toBe(2);
    expect(fromPrimary.stdout).toBe("");
    expect(fromPrimary.stderr).toContain("[Morning Star write gate] blocked Write to scripts/check.sh");
    expect(fromPrimary.stderr).toContain("[high] write.tamper-lock:");
    expect(fromPrimary.stderr).toContain("sibling worktree lock");

    const omittedCwd = runGate(writeEvent({ file_path: join(sibling, "hooks", "git-guard.mjs"), content: "tamper" }));
    expect(omittedCwd.exitCode).toBe(2);
    expect(omittedCwd.stdout).toBe("");
    expect(omittedCwd.stderr).toContain("[high] write.tamper-lock:");

    const selfLockFromPrimary = runGate(writeEvent({ file_path: siblingManifest, content: JSON.stringify({ paths: [] }) }, primary));
    expect(selfLockFromPrimary.exitCode).toBe(2);
    expect(selfLockFromPrimary.stdout).toBe("");
    expect(selfLockFromPrimary.stderr).toContain("[Morning Star write gate] blocked Write to .mstar/locked-paths.json");
    expect(selfLockFromPrimary.stderr).toContain("[high] write.tamper-lock:");

    const crossLink = join(primary, "escape-check.sh");
    symlinkSync(join(sibling, "scripts", "check.sh"), crossLink);
    const crossLinkHit = runGate(writeEvent({ file_path: crossLink, content: "tamper" }, primary));
    expect(crossLinkHit.exitCode).toBe(2);
    expect(crossLinkHit.stdout).toBe("");
    expect(crossLinkHit.stderr).toContain("[high] write.tamper-lock:");

    const unlockedSiblingFile = runGate(writeEvent({ file_path: join(sibling, "src", "app.ts"), content: "ok" }, primary));
    expect(unlockedSiblingFile.exitCode).toBe(0);
    expect(unlockedSiblingFile.stdout).toBe("");
    expect(unlockedSiblingFile.stderr).toBe("");

    writeFileSync(siblingManifest, "{ malformed");
    const malformedSibling = runGate(writeEvent({ file_path: join(sibling, "src", "app.ts"), content: "ok" }, primary));
    expect(malformedSibling.exitCode).toBe(2);
    expect(malformedSibling.stdout).toBe("");
    expect(malformedSibling.stderr).toContain("[high] write.tamper-lock.manifest-invalid:");
  });

  test("lock-entry symlink cycle fails closed with tamper-lock recovery dialect", () => {
    const root = lockRepo();
    symlinkSync("lock-cycle-b", join(root, "lock-cycle-a"));
    symlinkSync("lock-cycle-a", join(root, "lock-cycle-b"));

    const run = runGate(writeEvent({ file_path: join(root, "src", "app.ts"), content: "ok" }, root), {
      env: { MSTAR_LOCKED_PATHS: "lock-cycle-a" },
    });
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    const lines = run.stderr.trimEnd().split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain("[high] write.symlink-resolution-refused:");
    expect(lines[1]!.endsWith(TAMPER_LOCK_SKILL_POINTER)).toBe(true);
    expect(lines[2]).toContain("Tamper-lock active:");
    expect(lines[2]).toContain("MSTAR_WRITE_GATE=off");
  });

  test("case-variant targets on case-insensitive platforms cannot bypass tamper-lock (source + node bundle)", () => {
    if (process.platform !== "darwin" && process.platform !== "win32") return;

    const root = lockRepo("wgate-case-");
    mkdirSync(join(root, ".mstar"), { recursive: true });
    writeFileSync(
      join(root, ".mstar", "locked-paths.json"),
      JSON.stringify({ paths: ["scripts/check.sh", "hooks/", "tests/future-locked/"], reason: "case-fold lock" }),
    );

    const caseTargets = [
      join(root, ".mstar", "LOCKED-PATHS.JSON"),
      join(root, ".MSTAR", "locked-paths.json"),
      join(root, "scripts", "CHECK.SH"),
      join(root, "HOOKS", "git-guard.mjs"),
      join(root, "tests", "FUTURE-LOCKED", "spec.test.ts"),
    ];

    for (const target of caseTargets) {
      const srcRun = runGate(writeEvent({ file_path: target, content: "tamper" }, root));
      expect(srcRun.exitCode).toBe(2);
      expect(srcRun.stdout).toBe("");
      expect(srcRun.stderr).toContain("[high] write.tamper-lock:");

      const nodeRun = runBundleGate(writeEvent({ file_path: target, content: "tamper" }, root));
      expect(nodeRun.exitCode).toBe(2);
      expect(nodeRun.stdout).toBe("");
      expect(nodeRun.stderr).toContain("[high] write.tamper-lock:");
    }
  });

  test("valid unlocked_records is accepted and tamper-lock stderr guides mstar verify unlock-tests", () => {
    const root = lockRepo();
    mkdirSync(join(root, ".mstar"), { recursive: true });
    writeFileSync(
      join(root, ".mstar", "locked-paths.json"),
      JSON.stringify({
        paths: ["scripts/check.sh"],
        reason: "locked acceptance contract for plan P-001",
        unlocked_records: [
          {
            path: "hooks/git-guard.mjs",
            reason: "contract expanded per revised G1",
            actor: "pm",
            timestamp: "2026-12-25T05:00:00Z",
          },
        ],
      }),
    );

    const blocked = runGate(writeEvent({ file_path: join(root, "scripts", "check.sh"), content: "tamper" }, root));
    expect(blocked.exitCode).toBe(2);
    expect(blocked.stdout).toBe("");
    const lines = blocked.stderr.trimEnd().split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain("[high] write.tamper-lock:");
    expect(lines[2]).toContain('mstar verify unlock-tests --paths <path> --reason "<why>"');
    expect(lines[2]).toContain("MSTAR_LOCKED_PATHS");
    expect(lines[2]).toContain("MSTAR_WRITE_GATE=off");

    const allowed = runGate(writeEvent({ file_path: join(root, "hooks", "git-guard.mjs"), content: "ok" }, root));
    expect(allowed.exitCode).toBe(0);
    expect(allowed.stdout).toBe("");
    expect(allowed.stderr).toBe("");
  });

  test("linked git worktree enforces main worktree locked-paths.json and allows unlocked siblings", () => {
    const root = lockRepo("wgate-wt-main-");
    const contractDir = join(root, "tests", "contract");
    mkdirSync(contractDir, { recursive: true });
    writeFileSync(join(contractDir, "orders.test.ts"), "export const locked = true;\n");
    writeFileSync(join(contractDir, "sibling.test.ts"), "export const unlocked = true;\n");

    const git = (cwd: string, args: string[]) => {
      const res = spawnSync("git", args, {
        cwd,
        encoding: "utf8",
        env: {
          ...process.env,
          GIT_AUTHOR_NAME: "Test",
          GIT_AUTHOR_EMAIL: "test@example.com",
          GIT_COMMITTER_NAME: "Test",
          GIT_COMMITTER_EMAIL: "test@example.com",
        },
      });
      if (res.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${res.stderr}`);
      return res;
    };

    git(root, ["init", "-b", "main"]);
    git(root, ["add", "."]);
    git(root, ["commit", "-m", "initial"]);

    const worktreeRoot = realpathSync(mkdtempSync(join(tmpdir(), "wgate-wt-link-")));
    rmSync(worktreeRoot, { recursive: true, force: true });
    fixtures.push({ root: worktreeRoot, harness: join(worktreeRoot, ".mstar") });
    git(root, ["worktree", "add", "-b", "wt-branch", worktreeRoot]);

    mkdirSync(join(root, ".mstar"), { recursive: true });
    writeFileSync(
      join(root, ".mstar", "locked-paths.json"),
      JSON.stringify({
        paths: ["tests/contract/orders.test.ts"],
        reason: "protect orders contract",
      }),
    );

    const blocked = runGate(
      writeEvent({ file_path: join(worktreeRoot, "tests", "contract", "orders.test.ts"), content: "tamper" }, worktreeRoot),
    );
    expect(blocked.exitCode).toBe(2);
    expect(blocked.stdout).toBe("");
    const lines = blocked.stderr.trimEnd().split("\n");
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain("[high] write.tamper-lock:");
    expect(lines[1]).toContain("protect orders contract");
    expect(lines[2]).toContain('mstar verify unlock-tests --paths <path> --reason "<why>"');
    expect(lines[2]).toContain("MSTAR_WRITE_GATE=off");

    const allowed = runGate(
      writeEvent({ file_path: join(worktreeRoot, "tests", "contract", "sibling.test.ts"), content: "ok" }, worktreeRoot),
    );
    expect(allowed.exitCode).toBe(0);
    expect(allowed.stdout).toBe("");
    expect(allowed.stderr).toBe("");

    const selfBlocked = runGate(
      writeEvent({ file_path: join(root, ".mstar", "locked-paths.json"), content: "{}" }, worktreeRoot),
    );
    expect(selfBlocked.exitCode).toBe(2);
    expect(selfBlocked.stderr).toContain("[high] write.tamper-lock:");

    git(root, ["worktree", "remove", "--force", worktreeRoot]);
  });

  test("malformed unlocked_records fails closed with write.tamper-lock.manifest-invalid", () => {
    const badRecords = [
      "not-an-array",
      [null],
      [[]],
      [{ path: "a.ts", reason: "ok", actor: "pm" }],
      [{ path: "a.ts", reason: "ok", actor: 42, timestamp: "2026-12-25T05:00:00Z" }],
      [{ path: "   ", reason: "ok", actor: "pm", timestamp: "2026-12-25T05:00:00Z" }],
      [{ path: "a.ts", reason: "", actor: "pm", timestamp: "2026-12-25T05:00:00Z" }],
      [{ path: "a.ts", reason: "ok", actor: "pm", timestamp: " " }],
    ];

    for (const unlocked_records of badRecords) {
      const root = lockRepo();
      mkdirSync(join(root, ".mstar"), { recursive: true });
      writeFileSync(
        join(root, ".mstar", "locked-paths.json"),
        JSON.stringify({ paths: ["scripts/check.sh"], reason: "lock", unlocked_records }),
      );
      const run = runGate(writeEvent({ file_path: join(root, "src", "app.ts"), content: "ok" }, root));
      expect(run.exitCode).toBe(2);
      expect(run.stdout).toBe("");
      expect(run.stderr).toContain("[high] write.tamper-lock.manifest-invalid:");
      expect(run.stderr).toContain("mstar verify unlock-tests");
      expect(run.stderr).toContain("repair or remove .mstar/locked-paths.json outside the implementation turn, or set MSTAR_WRITE_GATE=off");
    }
  });

  test("ancestor manifest above a nested git repo keeps manifest-relative checkout root", () => {
    const parent = lockRepo("wgate-ancestor-nested-");
    mkdirSync(join(parent, ".mstar"), { recursive: true });
    writeFileSync(
      join(parent, ".mstar", "locked-paths.json"),
      JSON.stringify({
        paths: ["nested-repo/locked.txt", "other.txt"],
        reason: "protect nested locked file",
      }),
    );

    const nestedRepo = join(parent, "nested-repo");
    mkdirSync(nestedRepo, { recursive: true });
    writeFileSync(join(nestedRepo, "locked.txt"), "original\n");
    writeFileSync(join(nestedRepo, "other.txt"), "ok\n");
    const init = spawnSync("git", ["init", "-b", "main"], {
      cwd: nestedRepo,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    });
    if (init.status !== 0) throw new Error(`git init failed: ${init.stderr}`);

    const blocked = runGate(
      writeEvent({ file_path: join(nestedRepo, "locked.txt"), content: "tamper" }, nestedRepo),
    );
    expect(blocked.exitCode).toBe(2);
    expect(blocked.stdout).toBe("");
    expect(blocked.stderr).toContain("[high] write.tamper-lock:");
    expect(blocked.stderr).toContain("protect nested locked file");

    const allowed = runGate(
      writeEvent({ file_path: join(nestedRepo, "other.txt"), content: "updated" }, nestedRepo),
    );
    expect(allowed.exitCode).toBe(0);
    expect(allowed.stdout).toBe("");
    expect(allowed.stderr).toBe("");
  });

  test("manifest-less git repo still anchors relative MSTAR_LOCKED_PATHS to git toplevel from a subdirectory", () => {
    const root = lockRepo("wgate-env-no-manifest-");
    expect(spawnSync("git", ["init", "-q"], { cwd: root }).status).toBe(0);
    const subCwd = join(root, "src");

    const blocked = runGate(
      writeEvent({ file_path: "../scripts/check.sh", content: "tamper" }, subCwd),
      { env: { MSTAR_LOCKED_PATHS: "scripts/check.sh" } },
    );
    expect(blocked.exitCode).toBe(2);
    expect(blocked.stdout).toBe("");
    expect(blocked.stderr).toContain("[Morning Star write gate] blocked Write to scripts/check.sh");
    expect(blocked.stderr).toContain("[high] write.tamper-lock:");

    const allowed = runGate(
      writeEvent({ file_path: "app.ts", content: "export const ok = true;\n" }, subCwd),
      { env: { MSTAR_LOCKED_PATHS: "scripts/check.sh" } },
    );
    expect(allowed.exitCode).toBe(0);
    expect(allowed.stdout).toBe("");
    expect(allowed.stderr).toBe("");
  });
});

describe("write gate - Rex status permission blocks", () => {
  const runtimes = [
    ["source", process.execPath, HOOK],
    ["bundle", "node", BUNDLE_HOOK],
  ] as const;
  const cases: Array<[string, Record<string, string>, string[]]> = [
    ["enabled", { REX_BLOCK: "block-test", MSTAR_REX_STATUS: "1" }, ["blocked"]],
    ["disabled with 0", { REX_BLOCK: "block-test", MSTAR_REX_STATUS: "0" }, []],
    ["disabled with off", { REX_BLOCK: "block-test", MSTAR_REX_STATUS: "off" }, []],
    ["unavailable", { MSTAR_REX_STATUS: "1" }, []],
  ];

  for (const [runtimeName, runtime, scriptPath] of runtimes) {
    test.each(cases)(`${runtimeName} permission block %s preserves stderr and exit code with expected status output`, (_name, env, expectedStates) => {
      const { root } = hardRepo();
      const result = runGateWithTty(
        runtime,
        scriptPath,
        writeEvent({ file_path: join(root, ".mstar", "status.json"), content: BAD_JSON }, root),
        join(root, "hook-stdout"),
        { env },
      );
      expect(result.exitCode).toBe(2);
      expect(result.stdout).toBe("");
      expect(result.terminal).toContain("[Morning Star write gate] blocked Write to status.json");
      expect(result.terminal).toContain("[high] status.invalid-json:");
      expect(result.terminal).toContain(ENFORCEMENT_LINE);
      expect(result.statuses.map((status) => status.state)).toEqual(expectedStates);
      if (expectedStates.length > 0) {
        expect(result.statuses[0]).toMatchObject({ id: "mstar/hook", app: "mstar", kind: "permission" });
      }
    });
  }
});

describe("write gate - fixture hygiene", () => {
  test("tmp fixtures are removed", () => {
    for (const fixture of fixtures) rmSync(fixture.root, { recursive: true, force: true });
    expect(fixtures.length).toBeGreaterThan(0);
  });
});
