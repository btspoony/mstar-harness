/**
 * ensureGlobalCli — post-init helper that installs the matching-version @mstar-harness/cli globally.
 * see packages/cli/src/global-cli.ts
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { detectDoctorTargets } from "@mstar-harness/commands/lazy";
import { defaultDetectVersion, ensureGlobalCli, formatCliDoctorNote, formatVersionSkewWarning } from "../src/global-cli";
import { readHarnessVersion } from "../src/utils";

const SYNTH_VERSION = "0.0.0-synthetic";
const SYNTH_OTHER_VERSION = "0.0.0-synthetic-other";
const SYNTH_PUBLISHED_LATER = "99.0.0-synthetic";
const BASE = { version: SYNTH_VERSION, dryRun: false, noGlobalCli: false };
const FAKE_BIN_DIR = path.join(tmpdir(), `mstar-cli-test-bin-${process.pid}`);
const CLI_ENTRY = path.resolve(import.meta.dir, "../src/index.ts");
const PACKAGE_VERSION = readHarnessVersion();

beforeAll(() => mkdirSync(FAKE_BIN_DIR, { recursive: true }));
afterAll(() => rmSync(FAKE_BIN_DIR, { recursive: true, force: true }));

function withTempDir(prefix: string, fn: (dir: string) => void): void {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function writeFakeBin(name: string, body: string): void {
  const file = `${FAKE_BIN_DIR}/${name}`;
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
}

describe("ensureGlobalCli", () => {
  const refuseInstall = () => {
    throw new Error("install must not be called");
  };

  test.each([
    { label: "skips entirely when --no-global-cli is set (reason: flag)", overrides: { noGlobalCli: true }, expected: { action: "skipped", reason: "flag" } },
    { label: "skips when the PATH version already matches (reason: already-matching)", overrides: { detectVersion: () => SYNTH_VERSION }, expected: { action: "skipped", reason: "already-matching" } },
  ])("$label", ({ overrides, expected }) => {
    expect(ensureGlobalCli({ ...BASE, ...overrides, install: refuseInstall })).toEqual(expected);
  });

  test("skips on dry-run (reason: dry-run) and prints the exact npm command", () => {
    const lines: string[] = [];
    expect(ensureGlobalCli({ ...BASE, dryRun: true, install: refuseInstall, log: (line) => lines.push(line) })).toEqual({
      action: "skipped",
      reason: "dry-run",
    });
    expect(lines.join("\n")).toContain(`npm i -g @mstar-harness/cli@${SYNTH_VERSION}`);
  });

  test.each([
    ["differs", () => SYNTH_OTHER_VERSION],
    ["is missing", () => null],
  ])("installs with the exact pinned spec when the PATH version %s", (_label, detectVersion) => {
    const specs: string[] = [];
    expect(ensureGlobalCli({ ...BASE, detectVersion, install: (spec) => specs.push(spec) })).toEqual({
      action: "installed",
      spec: `@mstar-harness/cli@${SYNTH_VERSION}`,
    });
    expect(specs).toEqual([`@mstar-harness/cli@${SYNTH_VERSION}`]);
  });

  test("install throw becomes action: failed with failure kind and retry hint (F-101)", () => {
    const lines: string[] = [];
    const result = ensureGlobalCli({
      ...BASE,
      detectVersion: () => null,
      install: () => {
        throw new Error("EACCES: permission denied");
      },
      log: (line) => lines.push(line),
    });
    expect(result).toEqual({
      action: "failed",
      spec: `@mstar-harness/cli@${SYNTH_VERSION}`,
      message: "EACCES: permission denied",
    });
    const out = lines.join("\n");
    expect(out).toContain("Global CLI install failed: EACCES: permission denied");
    expect(out).toContain("Failure kind: permission");
    expect(out).toContain(`npm i -g @mstar-harness/cli@${SYNTH_VERSION}`);
    expect(out).toContain("mstar doctor");
  });
});

describe("formatCliDoctorNote", () => {
  test.each([
    ["missing on PATH", null, `CLI on PATH: mstar-harness not found (expected version ${SYNTH_VERSION})`],
    ["version mismatch", SYNTH_OTHER_VERSION, `CLI on PATH: mstar-harness ${SYNTH_OTHER_VERSION} (expected ${SYNTH_VERSION})`],
    ["matching version", SYNTH_VERSION, `CLI on PATH: mstar-harness ${SYNTH_VERSION} (matching)`],
  ])("%s", (_label, detected, expected) => {
    expect(formatCliDoctorNote(detected, SYNTH_VERSION)).toBe(expected);
  });
});

describe("detectDoctorTargets", () => {
  test("returns empty when neither project nor global host markers exist", () => {
    withTempDir("mstar-detect-empty-", (root) => {
      const project = path.join(root, "project");
      const home = path.join(root, "home");
      mkdirSync(project, { recursive: true });
      mkdirSync(home, { recursive: true });
      expect(detectDoctorTargets({ projectRoot: project, home })).toEqual([]);
    });
  });

  test("prefers project markers over global markers when scope is omitted", () => {
    withTempDir("mstar-detect-pref-", (root) => {
      const project = path.join(root, "project");
      const home = path.join(root, "home");
      mkdirSync(path.join(project, ".codex"), { recursive: true });
      mkdirSync(path.join(home, ".config", "opencode"), { recursive: true });
      writeFileSync(path.join(home, ".config", "opencode", "opencode.json"), "{}");
      expect(detectDoctorTargets({ projectRoot: project, home })).toEqual([{ target: "codex", scope: "project" }]);
      expect(detectDoctorTargets({ projectRoot: project, home, scope: "global" })).toEqual([{ target: "opencode", scope: "global" }]);
    });
  });
});

describe("defaultDetectVersion", () => {
  test("returns the trimmed single-line version with and without a trailing newline (F-202)", () => {
    const oldPath = process.env.PATH;
    try {
      writeFakeBin("mstar-harness", `printf "${SYNTH_VERSION}"`);
      process.env.PATH = `${FAKE_BIN_DIR}:${oldPath ?? ""}`;
      expect(defaultDetectVersion()).toBe(SYNTH_VERSION);
      writeFakeBin("mstar-harness", `echo "${SYNTH_VERSION}"`);
      expect(defaultDetectVersion()).toBe(SYNTH_VERSION);
    } finally {
      process.env.PATH = oldPath;
    }
  });
});

type CliResult = { status: number; stdout: string; stderr: string };

function runInitCli(args: string[], env: Record<string, string>): CliResult {
  try {
    const stdout = execFileSync(process.execPath, [CLI_ENTRY, "init", ...args], {
      env: { ...process.env, ...env },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { status: 0, stdout, stderr: "" };
  } catch (error) {
    const e = error as { status?: number; stdout?: string; stderr?: string };
    return { status: e.status ?? 1, stdout: e.stdout ?? "", stderr: e.stderr ?? "" };
  }
}

describe("init wiring (end-to-end CLI harness)", () => {
  let tmp: string;
  let npmLog: string;
  let dshLog: string;

  beforeEach(() => {
    tmp = mkdtempSync(path.join(tmpdir(), "mstar-init-"));
    npmLog = path.join(tmp, "npm.log");
    dshLog = path.join(tmp, "dsh.log");
  });

  afterEach(() => rmSync(tmp, { recursive: true, force: true }));

  const cliEnv = (extra: Record<string, string> = {}): Record<string, string> => ({
    MSTAR_CLI_PROJECT_ROOT: tmp,
    DSH_HOME: path.join(tmp, "dsh-home"),
    PATH: `${FAKE_BIN_DIR}:${process.env.PATH ?? ""}`,
    ...extra,
  });
  const opencodeConfig = () => path.join(tmp, "opencode.json");
  const fakeNpm = (exitCode: number) => writeFakeBin("npm", `printf '%s\\n' "$*" >> "${npmLog}"\nexit ${exitCode}`);
  const fakeDsh = () => writeFakeBin("dsh", `printf '%s\\n' "$*" >> "${dshLog}"\nexit 0`);
  const fakeOpencode = () => writeFakeBin("opencode", 'echo "opencode v2.0.26"\nexit 0');
  const fakeKimi = () => writeFakeBin("kimi", "exit 0");
  const fakeMstarHarness = (version = SYNTH_OTHER_VERSION) => writeFakeBin("mstar-harness", `echo "${version}"\nexit 0`);
  const fakeNpmLatest = (latest: string, installExit = 0, stderrNoise = "") =>
    writeFakeBin(
      "npm",
      `if [ "$1" = "view" ]; then echo "${latest}"; ${stderrNoise ? `printf '%s\\n' "${stderrNoise}" >&2; ` : ""}exit 0; fi\nprintf '%s\\n' "$*" >> "${npmLog}"\nexit ${installExit}`,
    );
  const fakeNpmHang = () =>
    writeFakeBin("npm", `if [ "$1" = "view" ]; then exit 0; fi\nprintf '%s\\n' "$*" >> "${npmLog}"\nexec sleep 10`);

  function installLines(): string[] {
    if (!existsSync(npmLog)) return [];
    return readFileSync(npmLog, "utf8")
      .trim()
      .split("\n")
      .filter((line) => line.startsWith("i -g "))
      .map((line) => line.split(" --userconfig")[0]!);
  }

  test("the optional probe's stderr never reaches init's output, and older CLI installs latest", { timeout: 30_000 }, () => {
    fakeNpmLatest(SYNTH_PUBLISHED_LATER, 0, "npm noise on stderr");
    fakeMstarHarness(PACKAGE_VERSION);
    fakeOpencode();
    const result = runInitCli(["--target", "opencode", "--output", opencodeConfig()], cliEnv());
    expect(result.status).toBe(0);
    expect(result.stderr).not.toContain("npm noise on stderr");
    expect(result.stdout).toContain("the published latest is");
    expect(result.stdout).toContain(SYNTH_PUBLISHED_LATER);
    expect(installLines()).toEqual([`i -g @mstar-harness/cli@${SYNTH_PUBLISHED_LATER}`]);
  });

  test("a PATH already at the published latest is left alone", { timeout: 30_000 }, () => {
    fakeNpmLatest(SYNTH_PUBLISHED_LATER);
    fakeMstarHarness(SYNTH_PUBLISHED_LATER);
    fakeOpencode();
    const result = runInitCli(["--target", "opencode", "--output", opencodeConfig()], cliEnv());
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("already on PATH");
    expect(installLines()).toEqual([]);
  });

  test("an unreadable registry leaves init quiet on the version question", { timeout: 30_000 }, () => {
    fakeNpm(1);
    fakeMstarHarness(PACKAGE_VERSION);
    fakeOpencode();
    const result = runInitCli(["--target", "opencode", "--output", opencodeConfig()], cliEnv());
    expect(result.status).toBe(0);
    expect(result.stdout).not.toContain("the published latest is");
  });

  test("dry-run prints the exact npm command and never spawns npm", { timeout: 30_000 }, () => {
    fakeNpm(0);
    const configPath = opencodeConfig();
    const result = runInitCli(["--dry-run", "--target", "opencode", "--output", configPath], cliEnv());
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`Would run: npm i -g @mstar-harness/cli@${PACKAGE_VERSION}`);
    expect(result.stdout).toContain("Status: ready (dry-run)");
    expect(existsSync(npmLog)).toBe(false);
    expect(existsSync(configPath)).toBe(false);
  });

  test("config-mode success installs the exact pinned spec", { timeout: 30_000 }, () => {
    fakeNpm(0);
    fakeMstarHarness();
    fakeOpencode();
    const configPath = opencodeConfig();
    const result = runInitCli(["--target", "opencode", "--output", configPath], cliEnv());
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`Installed @mstar-harness/cli@${PACKAGE_VERSION} globally.`);
    expect(result.stdout).toContain("Status: configured");
    expect(installLines()).toEqual([`i -g @mstar-harness/cli@${PACKAGE_VERSION}`]);
    expect(existsSync(configPath)).toBe(true);
  });

  test("OpenCode refuses to replace a symlink config and leaves its target untouched", { timeout: 30_000 }, () => {
    fakeOpencode();
    const configPath = path.join(tmp, "linked-opencode.json");
    const targetPath = path.join(tmp, "user-config.json");
    writeFileSync(targetPath, '{"user":"config"}');
    symlinkSync(targetPath, configPath);
    const result = runInitCli(["--target", "opencode", "--output", configPath, "--no-global-cli"], cliEnv());
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain(configPath);
    expect(result.stderr).toContain("regular path or resolve the link intentionally");
  });

  test("config-mode stays exit 0 when the global install fails", { timeout: 30_000 }, () => {
    fakeNpm(1);
    fakeMstarHarness();
    fakeOpencode();
    const result = runInitCli(["--target", "opencode", "--output", opencodeConfig()], cliEnv());
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Global CLI install failed:");
    expect(result.stdout).toContain("Status: configured");
  });

  test("install-mode success installs the exact pinned spec", { timeout: 30_000 }, () => {
    fakeNpm(0);
    fakeMstarHarness();
    fakeDsh();
    const result = runInitCli(["--target", "dsh"], cliEnv());
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`Installed @mstar-harness/cli@${PACKAGE_VERSION} globally.`);
    expect(result.stdout).toContain("Status: configured");
    expect(installLines()).toEqual([`i -g @mstar-harness/cli@${PACKAGE_VERSION}`]);
    expect(result.stdout).toMatch(/Plugin version: .+; global CLI: installed @mstar-harness\/cli@/);
    expect(result.stdout).toContain(`npx -y @mstar-harness/cli@${PACKAGE_VERSION} doctor --target dsh`);
  });

  test("install-mode stays exit 0 when the global install fails", { timeout: 30_000 }, () => {
    fakeNpm(1);
    fakeMstarHarness();
    fakeDsh();
    const result = runInitCli(["--target", "dsh"], cliEnv());
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Global CLI install failed:");
    expect(result.stdout).toMatch(/Plugin version: .+; global CLI: install FAILED for @mstar-harness\/cli@/);
    expect(result.stdout).toContain("Status: configured");
  });

  test("a plugin newer than the CLI on PATH is a refusal, not a success", { timeout: 30_000 }, () => {
    fakeNpmLatest(SYNTH_PUBLISHED_LATER, 1);
    fakeMstarHarness(PACKAGE_VERSION);
    fakeDsh();
    const result = runInitCli(["--target", "dsh"], cliEnv());
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("--no-global-cli");
    expect(result.stderr).toContain(SYNTH_PUBLISHED_LATER);
  });

  test("config mode refuses a failed global install of a newer published CLI", { timeout: 30_000 }, () => {
    fakeNpmLatest(SYNTH_PUBLISHED_LATER, 1);
    fakeMstarHarness(PACKAGE_VERSION);
    fakeOpencode();
    const result = runInitCli(["--target", "opencode", "--output", opencodeConfig()], cliEnv());
    expect(result.status).not.toBe(0);
    // see packages/cli/src/index.ts (global-install refusal): failed spec, PATH version, and recovery command.
    expect(result.stderr).toContain(`@mstar-harness/cli@${SYNTH_PUBLISHED_LATER}`);
    expect(result.stderr).toContain(PACKAGE_VERSION);
    expect(result.stderr).toContain("Recovery:");
    expect(result.stderr).toContain(`npm i -g @mstar-harness/cli@${SYNTH_PUBLISHED_LATER}`);
  });

  test("install mode with no plugin version refuses a failed newer-version global update (I-000688)", { timeout: 30_000 }, () => {
    fakeNpmLatest(SYNTH_PUBLISHED_LATER, 1);
    fakeMstarHarness(PACKAGE_VERSION);
    fakeKimi();
    const result = runInitCli(["--target", "kimi"], cliEnv());
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("Recovery:");
    expect(result.stderr).toContain(`npm i -g @mstar-harness/cli@${SYNTH_PUBLISHED_LATER}`);
    expect(result.stderr).toContain("--no-global-cli");
    expect(result.stdout).not.toContain("Next: npx");
  });

  test("--no-global-cli skips the global install entirely", { timeout: 30_000 }, () => {
    fakeNpm(0);
    fakeOpencode();
    const result = runInitCli(["--target", "opencode", "--output", opencodeConfig(), "--no-global-cli"], cliEnv());
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Skipping global CLI install (--no-global-cli).");
    expect(installLines()).toEqual([]);
  });

  test("a stalled npm install times out and fail-softs with exit 0 (F-201)", { timeout: 30_000 }, () => {
    fakeNpmHang();
    fakeMstarHarness();
    fakeOpencode();
    const result = runInitCli(
      ["--target", "opencode", "--output", opencodeConfig()],
      cliEnv({ MSTAR_CLI_INSTALL_TIMEOUT_MS: "500" }),
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Global CLI install failed:");
    expect(result.stdout).toContain("Failure kind: npm");
    expect(result.stdout).toContain("Status: configured");
    expect(existsSync(npmLog)).toBe(true);
  });

  test("a matching PATH version skips the install (repeated-init idempotency, F-203)", { timeout: 30_000 }, () => {
    fakeNpm(0);
    fakeMstarHarness(PACKAGE_VERSION);
    fakeOpencode();
    const result = runInitCli(["--target", "opencode", "--output", opencodeConfig()], cliEnv());
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("already on PATH");
    expect(result.stdout).toContain("Status: configured");
    expect(installLines()).toEqual([]);
  });
});

describe("published-latest skew warning", () => {
  test("stays silent when the registry could not be read, matches, or running is ahead", () => {
    expect(formatVersionSkewWarning(SYNTH_VERSION, null)).toBeNull();
    expect(formatVersionSkewWarning(SYNTH_VERSION, SYNTH_VERSION)).toBeNull();
    expect(formatVersionSkewWarning(SYNTH_PUBLISHED_LATER, SYNTH_OTHER_VERSION)).toBeNull();
    expect(formatVersionSkewWarning(SYNTH_PUBLISHED_LATER, SYNTH_PUBLISHED_LATER)).toBeNull();
  });

  test("names both versions and the pinned-latest recovery", () => {
    const line = formatVersionSkewWarning(SYNTH_VERSION, SYNTH_OTHER_VERSION);
    expect(line).toContain(SYNTH_VERSION);
    expect(line).toContain(SYNTH_OTHER_VERSION);
    expect(line).toContain("@mstar-harness/cli@latest");
  });
});
