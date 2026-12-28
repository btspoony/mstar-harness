import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildHermeticJourneyEnv,
  recordVerificationJourney,
  resolveJourneyShell,
} from "../src/domains/workflow/verification-journey.js";

const TEMP_DIRS: string[] = [];
let savedProcessLang: string | undefined;
let savedComSpec: string | undefined;

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `mstar-journey-shell-${label}-`));
  TEMP_DIRS.push(dir);
  return dir;
}

beforeEach(() => {
  savedProcessLang = process.env.MSTAR_PROCESS_LANG;
  savedComSpec = process.env.ComSpec;
  process.env.MSTAR_PROCESS_LANG = "en";
});

afterEach(() => {
  if (savedProcessLang === undefined) delete process.env.MSTAR_PROCESS_LANG;
  else process.env.MSTAR_PROCESS_LANG = savedProcessLang;
  if (savedComSpec === undefined) delete process.env.ComSpec;
  else process.env.ComSpec = savedComSpec;
  while (TEMP_DIRS.length > 0) rmSync(TEMP_DIRS.pop()!, { recursive: true, force: true });
});

describe("resolveJourneyShell", () => {
  test("POSIX platforms use sh -c", () => {
    for (const platform of ["linux", "darwin"] as const) {
      const shell = resolveJourneyShell({ platform, probe: () => false });
      expect(shell.command).toBe("sh");
      expect(shell.args("echo hello")).toEqual(["-c", "echo hello"]);
      expect(shell.verbatim).toBe(false);
    }
  });

  test("win32 uses sh -c when sh is available on PATH", () => {
    const probed: string[] = [];
    const shell = resolveJourneyShell({
      platform: "win32",
      probe: (cmd) => {
        probed.push(cmd);
        return cmd === "sh";
      },
      comspec: "C:\\Windows\\System32\\cmd.exe",
    });
    expect(probed).toEqual(["sh"]);
    expect(shell.command).toBe("sh");
    expect(shell.args("echo hello")).toEqual(["-c", "echo hello"]);
    expect(shell.verbatim).toBe(false);
  });

  test("win32 falls back to ComSpec with cmd flags when sh is unavailable", () => {
    const shell = resolveJourneyShell({
      platform: "win32",
      probe: () => false,
      comspec: "C:\\Windows\\System32\\cmd.exe",
    });
    expect(shell.command).toBe("C:\\Windows\\System32\\cmd.exe");
    expect(shell.args("echo hello")).toEqual(["/d", "/s", "/c", '"echo hello"']);
    expect(shell.verbatim).toBe(true);
  });

  test("win32 ComSpec fallback keeps embedded double quotes in one verbatim command argument", () => {
    const shell = resolveJourneyShell({
      platform: "win32",
      probe: () => false,
      comspec: "C:\\Windows\\System32\\cmd.exe",
    });
    const command = 'test "$MSTAR_HERMETIC" = "1" && echo ok';
    expect(shell.args(command)).toEqual(["/d", "/s", "/c", `"${command}"`]);
    expect(shell.verbatim).toBe(true);
  });

  test("win32 uses ComSpec from env and defaults to cmd.exe", () => {
    process.env.ComSpec = "D:\\Windows\\cmd.exe";
    const fromEnv = resolveJourneyShell({ platform: "win32", probe: () => false });
    expect(fromEnv.command).toBe("D:\\Windows\\cmd.exe");
    expect(fromEnv.args("echo hello")).toEqual(["/d", "/s", "/c", '"echo hello"']);
    expect(fromEnv.verbatim).toBe(true);

    delete process.env.ComSpec;
    const fallback = resolveJourneyShell({ platform: "win32", probe: () => false });
    expect(fallback.command).toBe("cmd.exe");
    expect(fallback.args("echo hello")).toEqual(["/d", "/s", "/c", '"echo hello"']);
    expect(fallback.verbatim).toBe(true);
  });
});

describe("recordVerificationJourney command execution", () => {
  test("executes hermetic commands through the resolved shell and preserves outcome semantics", () => {
    const harness = join(makeTempDir("run"), ".mstar");
    mkdirSync(harness, { recursive: true });

    const passed = recordVerificationJourney({
      harnessRoot: harness,
      workflowId: "wf-shell",
      scenario: "S-hermetic",
      command: 'test "$MSTAR_HERMETIC" = "1" && echo shell-ok',
      abilityToFail: "exits 1 when MSTAR_HERMETIC is missing",
    });
    expect(passed).toMatchObject({ outcome: "passed", exit_code: 0, attempt: { verdict: "on-track" } });

    const failed = recordVerificationJourney({
      harnessRoot: harness,
      workflowId: "wf-shell",
      scenario: "S-fail",
      command: "echo shell-failure >&2 && exit 4",
    });
    expect(failed).toMatchObject({ outcome: "failed", exit_code: 4, attempt: { verdict: "impl-drift" } });
    expect(failed.attempt.counterexample).toContain("shell-failure");
  });

  test("preserves commandResult timeout, signal, and error handling boundaries", () => {
    const harness = join(makeTempDir("boundary"), ".mstar");
    mkdirSync(harness, { recursive: true });

    const timedOut = recordVerificationJourney({
      harnessRoot: harness,
      workflowId: "wf-boundary",
      scenario: "S-timeout",
      command: "curl http://127.0.0.1:3000/health",
      commandResult: { exitCode: null, signal: "SIGTERM", stdout: "", stderr: "", timedOut: true },
    });
    expect(timedOut).toMatchObject({ outcome: "failed", exit_code: null });
    expect(timedOut.attempt.counterexample).toContain("timed out");

    const errored = recordVerificationJourney({
      harnessRoot: harness,
      workflowId: "wf-boundary",
      scenario: "S-error",
      command: "curl http://127.0.0.1:3000/health",
      commandResult: { exitCode: null, signal: null, stdout: "", stderr: "", errorMessage: "spawn failed" },
    });
    expect(errored).toMatchObject({ outcome: "failed", exit_code: null });
    expect(errored.attempt.counterexample).toContain("spawn failed");

    expect(buildHermeticJourneyEnv({ PATH: "/usr/bin", GIT_DIR: "/tmp/git" })).toMatchObject({
      MSTAR_HERMETIC: "1",
      PATH: "/usr/bin",
    });
    expect(buildHermeticJourneyEnv({ PATH: "/usr/bin", GIT_DIR: "/tmp/git" }).GIT_DIR).toBeUndefined();
  });
});
