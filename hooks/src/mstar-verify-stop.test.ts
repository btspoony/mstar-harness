import { afterAll, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const HOOK_SRC = join(import.meta.dir, "mstar-verify-stop.ts");
const HOOK_BUNDLE = join(import.meta.dir, "..", "mstar-verify-stop.mjs");

interface RunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

interface RepoFixture {
  root: string;
  checkScript: string;
}

const tempRoots: string[] = [];
const activeCounters: Array<{ root: string; sessionId: string }> = [];

function makeTempGitRepo(prefix: string, checkBody?: string): RepoFixture {
  const root = realpathSync(mkdtempSync(join(tmpdir(), `${prefix}-`)));
  tempRoots.push(root);
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: "ignore" });
  const checkScript = join(root, "scripts", "check.sh");
  if (checkBody !== undefined) {
    setCheckScript(root, checkBody);
  }
  return { root, checkScript };
}

function setCheckScript(root: string, body: string): void {
  const scriptsDir = join(root, "scripts");
  mkdirSync(scriptsDir, { recursive: true });
  const checkScript = join(scriptsDir, "check.sh");
  writeFileSync(checkScript, `#!/usr/bin/env bash\n${body}\n`, "utf8");
  chmodSync(checkScript, 0o755);
}

function runStopHook(
  runtime: string,
  scriptPath: string,
  payload: unknown,
  options: { env?: Record<string, string>; cwd?: string } = {},
): RunResult {
  const env = { ...process.env };
  delete env.CLAUDE_CODE_REMOTE;
  delete env.MSTAR_AUTONOMOUS_STOP;
  delete env.MSTAR_STOP_HOOK;
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_COMMON_DIR;
  delete env.GIT_INDEX_FILE;
  Object.assign(env, options.env);
  const proc = spawnSync(runtime, [scriptPath], {
    cwd: options.cwd,
    input: typeof payload === "string" ? payload : JSON.stringify(payload),
    env,
    encoding: "utf8",
  });
  return {
    exitCode: proc.status ?? -1,
    stdout: proc.stdout ?? "",
    stderr: proc.stderr ?? "",
  };
}

function runSource(payload: unknown, options: { env?: Record<string, string>; cwd?: string } = {}): RunResult {
  return runStopHook(process.execPath, HOOK_SRC, payload, options);
}

function runBundle(payload: unknown, options: { env?: Record<string, string>; cwd?: string } = {}): RunResult {
  return runStopHook("node", HOOK_BUNDLE, payload, options);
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

function runStopHookWithTty(
  runtime: string,
  scriptPath: string,
  payload: unknown,
  stdoutPath: string,
  options: { env?: Record<string, string>; cwd?: string } = {},
): { exitCode: number; stdout: string; terminal: string; statuses: Array<Record<string, string>> } {
  const env = { ...process.env };
  delete env.CLAUDE_CODE_REMOTE;
  delete env.MSTAR_AUTONOMOUS_STOP;
  delete env.MSTAR_STOP_HOOK;
  delete env.GIT_DIR;
  delete env.GIT_WORK_TREE;
  delete env.GIT_COMMON_DIR;
  delete env.GIT_INDEX_FILE;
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
      cwd: options.cwd,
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

function trackCounter(root: string, sessionId: string): void {
  activeCounters.push({ root, sessionId });
}

afterAll(() => {
  for (const { root, sessionId } of activeCounters.splice(0)) {
    if (existsSync(root)) {
      setCheckScript(root, "exit 0");
      runSource({ cwd: root, session_id: sessionId }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } });
    }
  }
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

describe("mstar-verify-stop - autonomous-only activation and kill-switch", () => {
  test("local interactive default exits 0 silently without executing scripts/check.sh", () => {
    const sentinel = ".check-ran";
    const { root } = makeTempGitRepo("vstop-local", `touch "${sentinel}"\necho "should not run" >&2\nexit 1`);
    const run = runSource({ cwd: root, session_id: "sess-local" });
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
    expect(existsSync(join(root, sentinel))).toBe(false);
  });

  test("kill-switch MSTAR_AUTONOMOUS_STOP=0 and =off override CLAUDE_CODE_REMOTE=true and marker file", () => {
    const sentinel = ".check-ran";
    const { root } = makeTempGitRepo("vstop-kill", `touch "${sentinel}"\nexit 1`);
    writeFileSync(join(root, ".mstar-autonomous-stop"), "", "utf8");

    for (const offValue of ["0", "off"]) {
      const run = runSource(
        { cwd: root, session_id: `sess-kill-${offValue}` },
        { env: { CLAUDE_CODE_REMOTE: "true", MSTAR_AUTONOMOUS_STOP: offValue } },
      );
      expect(run.exitCode).toBe(0);
      expect(run.stdout).toBe("");
      expect(run.stderr).toBe("");
      expect(existsSync(join(root, sentinel))).toBe(false);
    }
  });

  test("activates under CLAUDE_CODE_REMOTE=true and sets MSTAR_STOP_HOOK=1 for check.sh", () => {
    const { root } = makeTempGitRepo("vstop-remote", 'echo "hook_env=${MSTAR_STOP_HOOK:-unset}" >&2\nexit 1');
    const sessionId = "sess-remote";
    trackCounter(root, sessionId);
    const run = runSource({ cwd: root, session_id: sessionId }, { env: { CLAUDE_CODE_REMOTE: "true" } });
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("[Morning Star verify-stop]");
    expect(run.stderr).toContain("hook_env=1");
  });

  test("activates under MSTAR_AUTONOMOUS_STOP=1", () => {
    const { root } = makeTempGitRepo("vstop-env", 'echo "env trigger failed" >&2\nexit 1');
    const sessionId = "sess-env";
    trackCounter(root, sessionId);
    const run = runSource({ cwd: root, session_id: sessionId }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } });
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("env trigger failed");
  });

  test("activates under regular file .mstar-autonomous-stop from nested cwd, but ignores a directory marker", () => {
    const { root } = makeTempGitRepo("vstop-marker", 'echo "marker trigger failed" >&2\nexit 1');
    const nested = join(root, "packages", "nested");
    mkdirSync(nested, { recursive: true });
    const markerPath = join(root, ".mstar-autonomous-stop");
    mkdirSync(markerPath);

    const dirMarkerRun = runSource({ cwd: nested, session_id: "sess-marker-dir" });
    expect(dirMarkerRun.exitCode).toBe(0);
    expect(dirMarkerRun.stdout).toBe("");
    expect(dirMarkerRun.stderr).toBe("");

    rmSync(markerPath, { recursive: true, force: true });
    writeFileSync(markerPath, "enabled\n", "utf8");
    const sessionId = "sess-marker-file";
    trackCounter(root, sessionId);

    const fileMarkerRun = runSource({ cwd: nested, session_id: sessionId });
    expect(fileMarkerRun.exitCode).toBe(2);
    expect(fileMarkerRun.stdout).toBe("");
    expect(fileMarkerRun.stderr).toContain("marker trigger failed");
  });

  test("consumer repo without scripts/check.sh exits 0 silently even when active", () => {
    const { root } = makeTempGitRepo("vstop-no-check");
    const run = runSource({ cwd: root, session_id: "sess-no-check" }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } });
    expect(run.exitCode).toBe(0);
    expect(run.stdout).toBe("");
    expect(run.stderr).toBe("");
  });
});

describe("mstar-verify-stop - tries, truncation, pass reset, and circuit breaker", () => {
  test("failing check exits 2 with bounded <=80 lines and <=8000 bytes tail on tries 1-3, then trips breaker on try 4", () => {
    const noisyScript = [
      'echo "HEAD_MARKER_LINE_001"',
      'for i in $(seq 1 149); do',
      '  printf "FAILURE_DETAIL_%03d_%080d\\n" "$i" 0',
      "done",
      'echo "TAIL_MARKER_LINE_150" >&2',
      "exit 1",
    ].join("\n");
    const { root } = makeTempGitRepo("vstop-breaker", noisyScript);
    const sessionId = "sess-breaker";
    trackCounter(root, sessionId);

    for (let attempt = 1; attempt <= 3; attempt++) {
      const run = runSource(
        { cwd: root, session_id: sessionId, stop_hook_active: attempt > 1 },
        { env: { MSTAR_AUTONOMOUS_STOP: "1" } },
      );
      expect(run.exitCode).toBe(2);
      expect(run.stdout).toBe("");
      expect(run.stderr).toContain("[Morning Star verify-stop]");
      expect(run.stderr).toContain(`attempt ${attempt}/3`);
      expect(run.stderr).toContain("TAIL_MARKER_LINE_150");
      expect(run.stderr).not.toContain("HEAD_MARKER_LINE_001");
      const lineCount = run.stderr.replace(/\n$/, "").split("\n").length;
      expect(lineCount).toBeLessThanOrEqual(80);
      expect(Buffer.byteLength(run.stderr, "utf8")).toBeLessThanOrEqual(8000);
    }

    const try4 = runSource(
      { cwd: root, session_id: sessionId, stop_hook_active: true },
      { env: { MSTAR_AUTONOMOUS_STOP: "1" } },
    );
    expect(try4.exitCode).toBe(0);
    expect(try4.stderr).toBe("");
    const stdoutTrimmed = try4.stdout.trim();
    expect(stdoutTrimmed.split("\n")).toHaveLength(1);
    const parsed = JSON.parse(stdoutTrimmed) as { systemMessage?: string };
    expect(parsed.systemMessage).toContain("[Morning Star verify-stop]");
    expect(parsed.systemMessage).toContain("Circuit breaker tripped after 3 failed attempts");
    expect(parsed.systemMessage).toContain(root);
    expect(parsed.systemMessage).toContain("MSTAR_AUTONOMOUS_STOP=0");

    const postBreaker = runSource(
      { cwd: root, session_id: sessionId },
      { env: { MSTAR_AUTONOMOUS_STOP: "1" } },
    );
    expect(postBreaker.exitCode).toBe(2);
    expect(postBreaker.stderr).toContain("attempt 1/3");
  });

  test("single-line output >10KB is byte-capped at <=8000 bytes while preserving tail", () => {
    const hugeLineScript = [
      'printf "START_LONG_LINE_%012000d_END_TAIL_TOKEN\\n" 0 >&2',
      "exit 1",
    ].join("\n");
    const { root } = makeTempGitRepo("vstop-bytes", hugeLineScript);
    const sessionId = "sess-bytes";
    trackCounter(root, sessionId);

    const run = runSource({ cwd: root, session_id: sessionId }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } });
    expect(run.exitCode).toBe(2);
    expect(run.stdout).toBe("");
    expect(run.stderr).toContain("END_TAIL_TOKEN");
    expect(run.stderr).not.toContain("START_LONG_LINE_");
    expect(Buffer.byteLength(run.stderr, "utf8")).toBeLessThanOrEqual(8000);
    expect(run.stderr.replace(/\n$/, "").split("\n").length).toBeLessThanOrEqual(80);
  });

  test("passing scripts/check.sh exits 0 silently and resets prior failed tries", () => {
    const { root } = makeTempGitRepo("vstop-reset", 'echo "temporary failure" >&2\nexit 1');
    const sessionId = "sess-reset";
    trackCounter(root, sessionId);

    expect(runSource({ cwd: root, session_id: sessionId }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } }).exitCode).toBe(2);
    expect(runSource({ cwd: root, session_id: sessionId }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } }).exitCode).toBe(2);

    setCheckScript(root, 'echo "all checks green"\nexit 0');
    const passRun = runSource({ cwd: root, session_id: sessionId }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } });
    expect(passRun.exitCode).toBe(0);
    expect(passRun.stdout).toBe("");
    expect(passRun.stderr).toBe("");

    setCheckScript(root, 'echo "new failure" >&2\nexit 1');
    for (let attempt = 1; attempt <= 3; attempt++) {
      const retry = runSource({ cwd: root, session_id: sessionId }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } });
      expect(retry.exitCode).toBe(2);
      expect(retry.stderr).toContain(`attempt ${attempt}/3`);
    }
  });
});

describe("mstar-verify-stop - per-worktree and per-session isolation", () => {
  test("separate checkouts do not share try counters even with the same session_id", () => {
    const repoA = makeTempGitRepo("vstop-iso-a", 'echo "fail A" >&2\nexit 1');
    const repoB = makeTempGitRepo("vstop-iso-b", 'echo "fail B" >&2\nexit 1');
    const sessionId = "shared-session";
    trackCounter(repoA.root, sessionId);
    trackCounter(repoB.root, sessionId);

    for (let i = 1; i <= 3; i++) {
      expect(runSource({ cwd: repoA.root, session_id: sessionId }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } }).exitCode).toBe(2);
    }

    const repoBTry1 = runSource({ cwd: repoB.root, session_id: sessionId }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } });
    expect(repoBTry1.exitCode).toBe(2);
    expect(repoBTry1.stderr).toContain("attempt 1/3");

    const repoATry4 = runSource({ cwd: repoA.root, session_id: sessionId }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } });
    expect(repoATry4.exitCode).toBe(0);
    expect(JSON.parse(repoATry4.stdout.trim()).systemMessage).toContain("Circuit breaker tripped");

    const repoBTry2 = runSource({ cwd: repoB.root, session_id: sessionId }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } });
    expect(repoBTry2.exitCode).toBe(2);
    expect(repoBTry2.stderr).toContain("attempt 2/3");
  });

  test("separate session_ids in the same checkout do not share try counters", () => {
    const { root } = makeTempGitRepo("vstop-sess-iso", 'echo "fail" >&2\nexit 1');
    trackCounter(root, "sess-alpha");
    trackCounter(root, "sess-beta");

    for (let i = 1; i <= 3; i++) {
      expect(runSource({ cwd: root, session_id: "sess-alpha" }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } }).exitCode).toBe(2);
    }

    const betaTry1 = runSource({ cwd: root, session_id: "sess-beta" }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } });
    expect(betaTry1.exitCode).toBe(2);
    expect(betaTry1.stderr).toContain("attempt 1/3");

    const alphaTry4 = runSource({ cwd: root, session_id: "sess-alpha" }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } });
    expect(alphaTry4.exitCode).toBe(0);
    expect(JSON.parse(alphaTry4.stdout.trim()).systemMessage).toContain("Circuit breaker tripped");

    const betaTry2 = runSource({ cwd: root, session_id: "sess-beta" }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } });
    expect(betaTry2.exitCode).toBe(2);
    expect(betaTry2.stderr).toContain("attempt 2/3");
  });

  test("scopes try-counter directory per UID with 0o700 permissions on POSIX", () => {
    if (typeof process.getuid !== "function") return;
    const { root } = makeTempGitRepo("vstop-uid", 'echo "fail" >&2\nexit 1');
    const isolatedTmp = realpathSync(mkdtempSync(join(tmpdir(), "vstop-tmp-")));
    tempRoots.push(isolatedTmp);

    const run = runSource(
      { cwd: root, session_id: "sess-uid" },
      { env: { MSTAR_AUTONOMOUS_STOP: "1", TMPDIR: isolatedTmp } },
    );
    expect(run.exitCode).toBe(2);
    const counterDir = join(isolatedTmp, `mstar-verify-stop-${process.getuid()}`);
    expect(existsSync(counterDir)).toBe(true);
    expect(statSync(counterDir).mode & 0o777).toBe(0o700);
  });
});

describe("mstar-verify-stop - invalid/empty stdin and built node bundle smoke", () => {
  test("tolerates empty and malformed stdin gracefully", () => {
    const { root } = makeTempGitRepo("vstop-stdin", "exit 0");
    for (const badInput of ["", "{ not json"]) {
      const inactive = runSource(badInput, { cwd: root });
      expect(inactive.exitCode).toBe(0);
      expect(inactive.stdout).toBe("");
      expect(inactive.stderr).toBe("");

      const activePass = runSource(badInput, { cwd: root, env: { MSTAR_AUTONOMOUS_STOP: "1" } });
      expect(activePass.exitCode).toBe(0);
      expect(activePass.stdout).toBe("");
      expect(activePass.stderr).toBe("");
    }
  });

  test("built hooks/mstar-verify-stop.mjs runs identically under node", () => {
    const { root } = makeTempGitRepo("vstop-bundle", 'echo "bundle check failed" >&2\nexit 1');
    const sessionId = "sess-bundle";
    trackCounter(root, sessionId);

    const local = runBundle({ cwd: root, session_id: sessionId });
    expect(local.exitCode).toBe(0);
    expect(local.stdout).toBe("");
    expect(local.stderr).toBe("");

    for (let attempt = 1; attempt <= 3; attempt++) {
      const failRun = runBundle({ cwd: root, session_id: sessionId }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } });
      expect(failRun.exitCode).toBe(2);
      expect(failRun.stdout).toBe("");
      expect(failRun.stderr).toContain(`attempt ${attempt}/3`);
      expect(failRun.stderr).toContain("bundle check failed");
    }

    const breaker = runBundle({ cwd: root, session_id: sessionId }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } });
    expect(breaker.exitCode).toBe(0);
    expect(breaker.stderr).toBe("");
    expect(JSON.parse(breaker.stdout.trim()).systemMessage).toContain("Circuit breaker tripped after 3 failed attempts");

    setCheckScript(root, "exit 0");
    const pass = runBundle({ cwd: root, session_id: sessionId }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } });
    expect(pass.exitCode).toBe(0);
    expect(pass.stdout).toBe("");
    expect(pass.stderr).toBe("");
  });
});

describe("mstar-verify-stop - Rex status transitions", () => {
  const runtimes = [
    ["source", runSource, process.execPath, HOOK_SRC],
    ["bundle", runBundle, "node", HOOK_BUNDLE],
  ] as const;
  const statusCases: Array<[string, Record<string, string>, string[]]> = [
    ["enabled", { MSTAR_AUTONOMOUS_STOP: "1", REX_BLOCK: "block-test", MSTAR_REX_STATUS: "1" }, ["working", "done"]],
    ["disabled with 0", { MSTAR_AUTONOMOUS_STOP: "1", REX_BLOCK: "block-test", MSTAR_REX_STATUS: "0" }, []],
    ["disabled with off", { MSTAR_AUTONOMOUS_STOP: "1", REX_BLOCK: "block-test", MSTAR_REX_STATUS: "off" }, []],
    ["unavailable", { MSTAR_AUTONOMOUS_STOP: "1", MSTAR_REX_STATUS: "1" }, []],
  ];

  for (const [runtimeName, run, runtime, scriptPath] of runtimes) {
    test(`${runtimeName} reports working then blocked for a failed check`, () => {
      const { root } = makeTempGitRepo(`vstop-status-blocked-${runtimeName}`, 'echo "status check failed" >&2\nexit 1');
      const sessionId = `sess-status-blocked-${runtimeName}`;
      trackCounter(root, sessionId);
      const result = runStopHookWithTty(
        runtime,
        scriptPath,
        { cwd: root, session_id: sessionId },
        join(root, "hook-stdout"),
        { env: { MSTAR_AUTONOMOUS_STOP: "1", REX_BLOCK: "block-test", MSTAR_REX_STATUS: "1" } },
      );
      expect(result.exitCode).toBe(2);
      expect(result.stdout).toBe("");
      expect(result.terminal).toContain("status check failed");
      expect(result.statuses.map((status) => status.state)).toEqual(["working", "blocked"]);
      for (const status of result.statuses) {
        expect(status).toMatchObject({ id: "mstar/hook", app: "mstar" });
      }
    });

    test.each(statusCases)(`${runtimeName} passing check %s preserves exit code and stdout with expected status output`, (_name, env, expectedStates) => {
      const { root } = makeTempGitRepo(`vstop-status-pass-${runtimeName}`, "exit 0");
      const sessionId = `sess-status-pass-${runtimeName}-${_name}`;
      trackCounter(root, sessionId);
      const result = runStopHookWithTty(
        runtime,
        scriptPath,
        { cwd: root, session_id: sessionId },
        join(root, "hook-stdout"),
        { env },
      );
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toBe("");
      expect(result.terminal).not.toContain("[Morning Star verify-stop]");
      expect(result.statuses.map((status) => status.state)).toEqual(expectedStates);
      for (const status of result.statuses) {
        expect(status).toMatchObject({ id: "mstar/hook", app: "mstar" });
      }
    });

    test(`${runtimeName} status-enabled circuit breaker preserves systemMessage and exit code`, () => {
      const { root } = makeTempGitRepo(`vstop-status-breaker-${runtimeName}`, 'echo "breaker failure" >&2\nexit 1');
      const sessionId = `sess-status-breaker-${runtimeName}`;
      trackCounter(root, sessionId);
      for (let attempt = 1; attempt <= 3; attempt++) {
        const failed = run({ cwd: root, session_id: sessionId }, { env: { MSTAR_AUTONOMOUS_STOP: "1" } });
        expect(failed.exitCode).toBe(2);
        expect(failed.stdout).toBe("");
        expect(failed.stderr).toContain(`attempt ${attempt}/3`);
      }
      const breaker = runStopHookWithTty(
        runtime,
        scriptPath,
        { cwd: root, session_id: sessionId },
        join(root, "hook-stdout"),
        { env: { MSTAR_AUTONOMOUS_STOP: "1", REX_BLOCK: "block-test", MSTAR_REX_STATUS: "1" } },
      );
      expect(breaker.exitCode).toBe(0);
      const message = JSON.parse(breaker.stdout.trim()) as { systemMessage?: string };
      expect(message.systemMessage).toContain("Circuit breaker tripped after 3 failed attempts");
      expect(breaker.statuses.map((status) => status.state)).toEqual(["working", "blocked"]);
      for (const status of breaker.statuses) {
        expect(status).toMatchObject({ id: "mstar/hook", app: "mstar" });
      }
    });
  }
});
