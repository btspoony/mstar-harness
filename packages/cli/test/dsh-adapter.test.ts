/**
 * dsh target adapter — install orchestration (`runInstallInit`) and doctor (`diagnoseDshHost`).
 * see packages/cli/src/adapters/dsh.ts
 */
import { describe, expect, test } from "bun:test";
import { parse as parseYaml } from "yaml";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dshAdapter } from "../src/adapters/dsh";
import { diagnoseDshHost, dshFallbacksSpec, dshFallbacksVersion } from "@mstar-harness/commands";
import { readHarnessVersion } from "../src/utils";
import { runCli, type RunResult } from "./harness";

interface CommandEnvelope {
  command: string;
  status: "ok" | "refused" | "usage" | "error";
  code: string;
  message?: string;
  data?: Record<string, unknown>;
  details?: Record<string, unknown>;
}

const envelope = (result: RunResult): CommandEnvelope => JSON.parse(result.stdout) as CommandEnvelope;
function responseData(result: RunResult): Record<string, unknown> {
  const value = envelope(result);
  const payload = value.data ?? value.details;
  if (!payload) throw new Error("expected command response data");
  return payload;
}

interface FakeDsh {
  binDir: string;
  logFile: string;
  homeDir: string;
  dshHome: string;
  remove: () => void;
}

type FakeDshOpts = { dumpExit?: number; addExit?: number; addSleepSec?: number; addText?: string };

function withTempDir<T>(prefix: string, fn: (dir: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function makeFakeDsh(dumpFixture: string, opts: FakeDshOpts = {}): FakeDsh {
  const binDir = mkdtempSync(join(tmpdir(), "dsh-fake-"));
  let homeDir: string;
  try {
    homeDir = mkdtempSync(join(tmpdir(), "dsh-user-"));
  } catch (error) {
    rmSync(binDir, { recursive: true, force: true });
    throw error;
  }
  const dshHome = join(homeDir, ".dsh");
  mkdirSync(dshHome);
  const logFile = join(binDir, "argv.log");
  const dumpFile = join(binDir, "dump.yml");
  writeFileSync(dumpFile, dumpFixture);
  const addSleep = opts.addSleepSec ? `  /bin/sleep ${opts.addSleepSec}\n` : "";
  let addPrint = "";
  if (opts.addText !== undefined) {
    const addTextFile = join(binDir, "add-output.txt");
    writeFileSync(addTextFile, `${opts.addText}\n`);
    addPrint = `  while IFS= read -r line; do printf '%s\\n' "$line"; done < "${addTextFile}"\n`;
  }
  const binPath = join(binDir, "dsh");
  writeFileSync(
    binPath,
    [
      "#!/bin/sh",
      `echo "$@" >> "${logFile}"`,
      'if [ "$1" = "--version" ]; then exit 0; fi',
      'if [ "$1" = "--profile" ] && [ "$3" = "--dump-config" ]; then',
      `  while IFS= read -r line; do printf '%s\\n' "$line"; done < "${dumpFile}"`,
      `  exit ${opts.dumpExit ?? 0}`,
      "fi",
      'if [ "$1" = "plugin" ]; then',
      addSleep,
      addPrint,
      `  exit ${opts.addExit ?? 0}`,
      "fi",
      "exit 0",
      "",
    ].join("\n"),
  );
  chmodSync(binPath, 0o755);
  return {
    binDir,
    logFile,
    homeDir,
    dshHome,
    remove: () => {
      rmSync(binDir, { recursive: true, force: true });
      rmSync(homeDir, { recursive: true, force: true });
    },
  };
}

function withFakeDsh<T>(dump: string, fn: (fake: FakeDsh) => T, opts: FakeDshOpts = {}): T {
  const fake = makeFakeDsh(dump, opts);
  try {
    return fn(fake);
  } finally {
    fake.remove();
  }
}

function withEnv<T>(key: string, value: string | undefined, fn: () => T): T {
  const prev = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env[key];
    else process.env[key] = prev;
  }
}

const withPath = <T>(pathEntry: string, fn: () => T): T => withEnv("PATH", pathEntry, fn);

function argvLines(fake: FakeDsh): string[] {
  if (!existsSync(fake.logFile)) return [];
  const raw = readFileSync(fake.logFile, "utf8").trim();
  return raw ? raw.split("\n") : [];
}

const addLines = (fake: FakeDsh): string[] =>
  argvLines(fake).filter((line) => line.startsWith("plugin --profile web add "));

const expectNote = (notes: string[], marker: string): void => {
  expect(notes.some((note) => note.startsWith(marker))).toBe(true);
};

function seedProfilePkg(dshHome: string, pkgName: string, version: string): void {
  const pkgDir = join(dshHome, "profiles", "web", "node_modules", ...pkgName.split("/"));
  mkdirSync(pkgDir, { recursive: true });
  writeFileSync(join(pkgDir, "package.json"), JSON.stringify({ name: pkgName, version }));
}

const seedProfileFallbacksPkg = (dshHome: string, version: string) => seedProfilePkg(dshHome, "dsh-llm-fallbacks", version);
const seedProfileMstarPkg = (dshHome: string, version: string) => seedProfilePkg(dshHome, "@mstar-harness/dsh", version);

function withDshHomeAndPath<T>(
  fake: FakeDsh,
  fn: (dshHome: string) => T,
  seeds: { fallbacksVersion?: string; mstarVersion?: string } = {},
): T {
  return withTempDir("dsh-home-", (dshHome) => {
    if (seeds.mstarVersion !== undefined) seedProfileMstarPkg(dshHome, seeds.mstarVersion);
    if (seeds.fallbacksVersion !== undefined) seedProfileFallbacksPkg(dshHome, seeds.fallbacksVersion);
    return withEnv("DSH_HOME", dshHome, () => withPath(fake.binDir, () => fn(dshHome)));
  });
}

function captureInitError(fake: FakeDsh, extraEnv?: [string, string]): string {
  let error: unknown;
  const invoke = () => {
    try {
      dshAdapter.runInstallInit?.("global", false);
    } catch (e) {
      error = e;
    }
  };
  withPath(fake.binDir, () => (extraEnv ? withEnv(extraEnv[0], extraEnv[1], invoke) : invoke()));
  return String(error);
}

const MSTAR_SPEC = `@mstar-harness/dsh@${readHarnessVersion()}`;
const MSTAR_ROW = "@mstar-harness/dsh";
const FALLBACKS_SPEC = dshFallbacksSpec();
const FAKE_DSH_RUNTIME_TOKEN = "<runtime-version>";
const FAKE_DSH_PROSE_TOKEN = "<reported-dsh-version>";

const DSH_INCOMPATIBLE_OUTPUT = [
  `dsh: installation rejected: ${MSTAR_SPEC} is incompatible with dsh ${FAKE_DSH_PROSE_TOKEN}: peerDependencies {"@deepseek-ai/dsh": "<previous-dsh-line>"}.`,
  "dsh: to grant the exact-version exemption for this install, run `dsh plugin allow-version` or use the plugin manager.",
  `dsh: to accept the risk, run: dsh plugin --profile web allow-version ${MSTAR_SPEC} --dsh-version ${FAKE_DSH_RUNTIME_TOKEN} --accept-risk`,
  "dsh: restored package.json, pnpm-lock.yaml, and node_modules.",
].join("\n");

const row = (header: string, id: string, name: string, extra: string[] = []): string[] => [
  `# == ${header}`,
  `- id: ${id}`,
  `  name: ${name}`,
  "  config: {}",
  ...extra,
];
const MSTAR_OK = row("@mstar-harness/dsh", "mstar", "'@mstar-harness/dsh'");
const FALLBACKS_OK = row("dsh-llm-fallbacks", "llm-fallbacks", "dsh-llm-fallbacks");
const dumpOf = (...blocks: string[][]): string => (blocks.length === 0 ? "" : `${blocks.flat().join("\n")}\n`);

const DUMP_EMPTY = dumpOf();
const DUMP_BOTH = dumpOf(MSTAR_OK, FALLBACKS_OK);
const DUMP_FALLBACKS_DISABLED = dumpOf(MSTAR_OK, row("dsh-llm-fallbacks, patched by .../cordis.patch.yml", "llm-fallbacks", "dsh-llm-fallbacks", ["  enabled: false"]));
const DUMP_FALLBACKS_DISABLED_TRUE = dumpOf(MSTAR_OK, row("dsh-llm-fallbacks, patched by .../cordis.patch.yml", "llm-fallbacks", "dsh-llm-fallbacks", ["  disabled: true"]));
const DUMP_FALLBACKS_DISABLED_INLINE_ID = dumpOf(MSTAR_OK, ["# == dsh-llm-fallbacks, patched by .../cordis.patch.yml", "- id: llm-fallbacks, disabled: true", "  name: dsh-llm-fallbacks", "  config: {}"]);
const DUMP_FALLBACKS_DISABLED_INLINE_NAME = dumpOf(MSTAR_OK, ["# == dsh-llm-fallbacks, patched by .../cordis.patch.yml", "- id: llm-fallbacks", "  name: dsh-llm-fallbacks, disabled: true", "  config: {}"]);
const DUMP_FALLBACKS_MISSING = dumpOf(MSTAR_OK);
const DUMP_MSTAR_MISSING = dumpOf(FALLBACKS_OK);
const DUMP_MSTAR_DISABLED = dumpOf(row("@mstar-harness/dsh", "mstar", "'@mstar-harness/dsh'", ["  enabled: false"]), FALLBACKS_OK);
const DUMP_MALFORMED = "not a loader dump\nsome: other: thing\n";

const fakePathEnv = (fake: FakeDsh): Record<string, string> => ({
  PATH: `${fake.binDir}${process.platform === "win32" ? ";" : ":"}${process.env.PATH ?? ""}`,
  HOME: fake.homeDir,
  DSH_HOME: fake.dshHome,
});

describe("dshAdapter.runInstallInit", () => {
  test("a mstar row at another version is realigned and the installed version reported", () => {
    withFakeDsh(DUMP_BOTH, (fake) => {
      const result = withDshHomeAndPath(
        fake,
        () => dshAdapter.runInstallInit?.("global", false),
        { mstarVersion: "0.0.0-other-synthetic", fallbacksVersion: dshFallbacksVersion() },
      );
      expect(addLines(fake)).toContain(`plugin --profile web add ${MSTAR_SPEC}`);
      expect(result?.pluginVersion).toBe(readHarnessVersion());
    });
  });

  test("default install: two adds, mstar first then fallbacks (AC-6)", () => {
    withFakeDsh(DUMP_EMPTY, (fake) => {
      const result = withPath(fake.binDir, () => dshAdapter.runInstallInit?.("global", false))!;
      expect(addLines(fake)).toEqual([`plugin --profile web add ${MSTAR_SPEC}`, `plugin --profile web add ${FALLBACKS_SPEC}`]);
      expectNote(result.notes, `installed: ${MSTAR_SPEC}`);
      expectNote(result.notes, `installed: ${FALLBACKS_SPEC}`);
      expect(result.location).toContain(join("profiles", "web"));
    });
  });

  test("--no-fallbacks: only the mstar add runs; fallbacks noted skipped-by-flag", () => {
    withFakeDsh(DUMP_EMPTY, (fake) => {
      const result = withPath(fake.binDir, () => dshAdapter.runInstallInit?.("global", false, { noFallbacks: true }))!;
      expect(addLines(fake)).toEqual([`plugin --profile web add ${MSTAR_SPEC}`]);
      expectNote(result.notes, `skipped-by-flag: ${FALLBACKS_SPEC}`);
    });
  });

  test("missing dsh bin: fail-loud throw carrying an install hint", () => {
    withTempDir("dsh-nobin-", (emptyDir) => {
      let error: unknown;
      withPath(emptyDir, () => {
        try {
          dshAdapter.runInstallInit?.("global", false);
        } catch (e) {
          error = e;
        }
      });
      expect(String(error)).toContain("dsh CLI not found on PATH");
      expect(String(error)).toContain("@deepseek-ai/dsh");
    });
  });

  test.each([
    { label: "dry-run: no subprocess at all; notes preview the would-run adds", noFallbacks: false, expectedCount: 2 },
    { label: "dry-run + --no-fallbacks: previews a single add, zero subprocesses", noFallbacks: true, expectedCount: 1 },
  ])("$label", ({ noFallbacks, expectedCount }) => {
    withFakeDsh(DUMP_EMPTY, (fake) => {
      const opts = noFallbacks ? { noFallbacks: true } : undefined;
      const result = withPath(fake.binDir, () => dshAdapter.runInstallInit?.("global", true, opts))!;
      expect(argvLines(fake)).toEqual([]);
      expectNote(result.notes, `Would run: dsh plugin --profile web add ${MSTAR_SPEC}`);
      expect(result.notes.filter((note) => note.startsWith("Would run:")).length).toBe(expectedCount);
      if (noFallbacks) {
        expectNote(result.notes, `skipped-by-flag: ${FALLBACKS_SPEC}`);
      } else {
        expectNote(result.notes, `Would run: dsh plugin --profile web add ${FALLBACKS_SPEC}`);
        expectNote(result.notes, `Alternate manual install: dsh plugin --profile web add ${MSTAR_SPEC} && dsh plugin --profile web add ${FALLBACKS_SPEC}`);
      }
    });
  });

  test("idempotent: already-installed lines are skipped (skipped-existing)", () => {
    withFakeDsh(DUMP_BOTH, (fake) => {
      const result = withDshHomeAndPath(
        fake,
        () => dshAdapter.runInstallInit?.("global", false),
        { fallbacksVersion: dshFallbacksVersion() },
      )!;
      expect(addLines(fake)).toEqual([]);
      expect(argvLines(fake)).toEqual(["--version", "--profile web --dump-config"]);
      expectNote(result.notes, `skipped-existing: ${MSTAR_SPEC}`);
      expectNote(result.notes, `skipped-existing: ${FALLBACKS_SPEC}`);
    });
  });

  test("fallbacks loader row present but node_modules semver drifted: re-runs versioned add", () => {
    withFakeDsh(DUMP_BOTH, (fake) => {
      const result = withDshHomeAndPath(
        fake,
        () => dshAdapter.runInstallInit?.("global", false),
        { fallbacksVersion: "0.5.1" },
      )!;
      expectNote(result.notes, `skipped-existing: ${MSTAR_SPEC}`);
      expect(addLines(fake)).toEqual([`plugin --profile web add ${FALLBACKS_SPEC}`]);
      expectNote(result.notes, `installed: ${FALLBACKS_SPEC}`);
    });
  });

  test("idempotent: a present-but-disabled row still counts as installed (skipped-existing)", () => {
    withFakeDsh(DUMP_FALLBACKS_DISABLED, (fake) => {
      const result = withPath(fake.binDir, () => dshAdapter.runInstallInit?.("global", false))!;
      expect(addLines(fake)).toEqual([]);
      expectNote(result.notes, `skipped-existing: ${MSTAR_SPEC}`);
      expectNote(result.notes, `skipped-existing: ${FALLBACKS_SPEC}`);
    });
  });

  test.each([
    ["probe failure (dump non-zero exit): warning note + still adds both (M4)", DUMP_EMPTY, { dumpExit: 1 }, "Warning: could not probe installed plugins"],
    ["malformed dump (format drift): parse-degradation warning + still adds both (M3)", DUMP_MALFORMED, {}, "Warning: could not parse installed plugins from dump"],
  ])("%s", (_label, dump, opts, warning) => {
    withFakeDsh(dump, (fake) => {
      const result = withPath(fake.binDir, () => dshAdapter.runInstallInit?.("global", false))!;
      expectNote(result.notes, warning);
      expect(addLines(fake)).toEqual([`plugin --profile web add ${MSTAR_SPEC}`, `plugin --profile web add ${FALLBACKS_SPEC}`]);
    }, opts);
  });

  test("add non-zero exit: throws Failed to install <spec> (M6)", () => {
    withFakeDsh(DUMP_EMPTY, (fake) => {
      const message = captureInitError(fake);
      expect(message).toContain(`Failed to install ${MSTAR_SPEC}`);
      expect(message).not.toContain("allow-version");
      expect(message).toContain("Recovery:");
      expect(message).toContain("mstar-harness doctor --target dsh");
      expect(addLines(fake)).toEqual([`plugin --profile web add ${MSTAR_SPEC}`]);
    }, { addExit: 1 });
  });

  test("incompatibility refusal: names spec, runtime version, and dsh's own allow-version recovery", () => {
    withFakeDsh(DUMP_EMPTY, (fake) => {
      const message = captureInitError(fake);
      expect(message).toContain(MSTAR_SPEC);
      expect(message).toContain(DSH_INCOMPATIBLE_OUTPUT.split("\n")[0]);
      expect(message).toContain(FAKE_DSH_RUNTIME_TOKEN);
      expect(message).toContain(FAKE_DSH_PROSE_TOKEN);
      expect(message).toContain("incompatible");
      expect(message).toContain("allow-version");
      expect(message).toContain("--accept-risk");
      expect(message).toContain("restored package.json, pnpm-lock.yaml, and node_modules.");
      expect(message).not.toContain(`Failed to install ${MSTAR_SPEC}`);
      expect(addLines(fake)).toEqual([`plugin --profile web add ${MSTAR_SPEC}`]);
    }, { addExit: 1, addText: DSH_INCOMPATIBLE_OUTPUT });
  });

  test("stalled add (hung pnpm forward) is killed by the subprocess timeout (S-001)", () => {
    withFakeDsh(DUMP_EMPTY, (fake) => {
      const message = captureInitError(fake, ["MSTAR_DSH_SUBPROCESS_TIMEOUT_MS", "300"]);
      expect(message).toContain(`Failed to install ${MSTAR_SPEC}`);
      expect(message).toContain("ETIMEDOUT");
      expect(addLines(fake)).toEqual([`plugin --profile web add ${MSTAR_SPEC}`]);
    }, { addSleepSec: 30 });
  });
});

const liveDshDoctor = () =>
  diagnoseDshHost((args) => execFileSync("dsh", args, { encoding: "utf8", env: process.env, stdio: ["ignore", "pipe", "pipe"] }).trimEnd());

describe("diagnoseDshHost (live doctor)", () => {
  test.each([
    { label: "both rows mounted: healthy, capability words present in notes", dump: DUMP_BOTH, fallbacksVersion: dshFallbacksVersion(), notes: [`${MSTAR_ROW}: mounted`, `${FALLBACKS_SPEC}: mounted`], error: undefined },
    { label: "fallbacks mounted in dump but profile semver drifted: drifted error", dump: DUMP_BOTH, fallbacksVersion: "0.5.1", notes: [`${FALLBACKS_SPEC}: drifted`], error: `${FALLBACKS_SPEC} is drifted` },
    { label: "fallbacks disabled (enabled: false standalone)", dump: DUMP_FALLBACKS_DISABLED, fallbacksVersion: undefined, notes: [`${MSTAR_ROW}: mounted`, `${FALLBACKS_SPEC}: disabled`], error: `${FALLBACKS_SPEC} is disabled` },
    { label: "fallbacks disabled (disabled: true standalone)", dump: DUMP_FALLBACKS_DISABLED_TRUE, fallbacksVersion: undefined, notes: [`${MSTAR_ROW}: mounted`, `${FALLBACKS_SPEC}: disabled`], error: `${FALLBACKS_SPEC} is disabled` },
    { label: "fallbacks disabled (disabled: true inline on the - id: line)", dump: DUMP_FALLBACKS_DISABLED_INLINE_ID, fallbacksVersion: undefined, notes: [`${MSTAR_ROW}: mounted`, `${FALLBACKS_SPEC}: disabled`], error: `${FALLBACKS_SPEC} is disabled` },
    { label: "fallbacks disabled (disabled: true inline on the name: line)", dump: DUMP_FALLBACKS_DISABLED_INLINE_NAME, fallbacksVersion: undefined, notes: [`${MSTAR_ROW}: mounted`, `${FALLBACKS_SPEC}: disabled`], error: `${FALLBACKS_SPEC} is disabled` },
    { label: "fallbacks missing: notes say uninstalled, errors carry the issue", dump: DUMP_FALLBACKS_MISSING, fallbacksVersion: undefined, notes: [`${MSTAR_ROW}: mounted`, `${FALLBACKS_SPEC}: uninstalled`], error: `${FALLBACKS_SPEC} is uninstalled` },
    { label: "mstar missing: errors carry the uninstalled issue", dump: DUMP_MSTAR_MISSING, fallbacksVersion: dshFallbacksVersion(), notes: [`${MSTAR_ROW}: uninstalled`, `${FALLBACKS_SPEC}: mounted`], error: `${MSTAR_ROW} is uninstalled` },
    { label: "mstar disabled: errors carry the disabled issue", dump: DUMP_MSTAR_DISABLED, fallbacksVersion: dshFallbacksVersion(), notes: [`${MSTAR_ROW}: disabled`, `${FALLBACKS_SPEC}: mounted`], error: `${MSTAR_ROW} is disabled` },
  ])("$label", ({ dump, fallbacksVersion, notes, error }) => {
    withFakeDsh(dump, (fake) => {
      const result = fallbacksVersion === undefined
        ? withPath(fake.binDir, liveDshDoctor)
        : withDshHomeAndPath(fake, liveDshDoctor, { fallbacksVersion });
      for (const note of notes) expectNote(result.notes, note);
      if (error === undefined) expect(result.errors).toEqual([]);
      else expect(result.errors.some((line) => line.includes(error))).toBe(true);
    });
  });

  test.each([
    ["probe failure: explicit degradation error, not a silent pass", DUMP_BOTH, { dumpExit: 1 }, "could not probe installed plugins"],
    ["malformed dump: explicit parse-degradation error, not a silent pass", DUMP_MALFORMED, {}, "could not parse installed plugins from dump"],
  ])("%s", (_label, dump, opts, expectedError) => {
    withFakeDsh(dump, (fake) => {
      const result = withPath(fake.binDir, liveDshDoctor);
      expect(result.errors.some((line) => line.includes(expectedError))).toBe(true);
      expect(result.errors.some((line) => line.includes("cannot verify install state"))).toBe(true);
    }, opts);
  });

  test("missing dsh bin: doctor reports the fail-loud error", () => {
    withTempDir("dsh-nobin-", (emptyDir) => {
      const result = withPath(emptyDir, liveDshDoctor);
      expect(result.errors.some((line) => line.includes("dsh CLI not found on PATH"))).toBe(true);
    });
  });
});

describe("CLI init --target dsh (fake dsh on PATH)", () => {
  const INIT_ARGS = ["init", "--target", "dsh", "--no-global-cli"];

  test("wires --target dsh through the adapter (two adds, exit 0)", { timeout: 30_000 }, () => {
    withFakeDsh(DUMP_EMPTY, (fake) => {
      const result = runCli([...INIT_ARGS], { env: fakePathEnv(fake) });
      expect(result.stdout).toContain(`installed: ${MSTAR_SPEC}`);
      expect(result.stdout).toContain(`installed: ${FALLBACKS_SPEC}`);
      expect(addLines(fake)).toEqual([`plugin --profile web add ${MSTAR_SPEC}`, `plugin --profile web add ${FALLBACKS_SPEC}`]);
    });
  });

  test("--no-fallbacks maps to a single mstar add", { timeout: 30_000 }, () => {
    withFakeDsh(DUMP_EMPTY, (fake) => {
      const result = runCli([...INIT_ARGS, "--no-fallbacks"], { env: fakePathEnv(fake) });
      expect(result.stdout).toContain(`skipped-by-flag: ${FALLBACKS_SPEC}`);
      expect(addLines(fake)).toEqual([`plugin --profile web add ${MSTAR_SPEC}`]);
    });
  });

  test("incompatibility refusal surfaces dsh's recovery line and exits 1", { timeout: 30_000 }, () => {
    withFakeDsh(DUMP_EMPTY, (fake) => {
      const result = runCli([...INIT_ARGS], { env: fakePathEnv(fake) });
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain(`Setup failed: Cannot install ${MSTAR_SPEC} via dsh`);
      expect(result.stderr).toContain(FAKE_DSH_RUNTIME_TOKEN);
      expect(result.stderr).toContain(`dsh plugin --profile web allow-version ${MSTAR_SPEC} --dsh-version ${FAKE_DSH_RUNTIME_TOKEN} --accept-risk`);
    }, { addExit: 1, addText: DSH_INCOMPATIBLE_OUTPUT });
  });

  test("missing dsh bin: Setup failed + exit 1 (fail-loud, no silent skip)", { timeout: 30_000 }, () => {
    withTempDir("dsh-nobin-", (emptyDir) => {
      const gitPath = Bun.which("git");
      if (!gitPath) throw new Error("git is required to run the CLI fixture");
      symlinkSync(gitPath, join(emptyDir, "git"));
      const result = runCli([...INIT_ARGS], { env: { PATH: emptyDir } });
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("Setup failed: dsh CLI not found on PATH");
    });
  });
});

describe("CLI doctor --target dsh (fake dsh on PATH)", () => {
  const INIT_ARGS = ["init", "--target", "dsh", "--no-global-cli"];
  test("both plugins mounted: DSH MCP is off by default and does not fail doctor", { timeout: 30_000 }, () => {
    withFakeDsh(DUMP_BOTH, (fake) => {
      seedProfileFallbacksPkg(fake.dshHome, dshFallbacksVersion());
      const result = runCli(["doctor", "--target", "dsh"], { env: fakePathEnv(fake) });
      const data = responseData(result);
      expect(result.exitCode).toBe(0);
      expect((data.mcpHealth as { status: string }).status).toBe("unavailable");
      expect(data.notes).toEqual(expect.arrayContaining([
        expect.stringContaining("off by default"),
        expect.stringContaining(`${MSTAR_ROW}: mounted`),
        expect.stringContaining(`${FALLBACKS_SPEC}: mounted`),
      ]));
    });
  });

  test("init --with-mcp --mcp-profile runtime writes the profile-layer mstar-mcp row", { timeout: 30_000 }, () => {
    withFakeDsh(DUMP_EMPTY, (fake) => {
      const result = runCli([...INIT_ARGS, "--with-mcp"], { env: fakePathEnv(fake) });
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("MCP: enabled (profile runtime)");
      const patch = readFileSync(join(fake.dshHome, "profiles", "web", "cordis.patch.yml"), "utf8");
      expect(patch).toContain("id: mstar-mcp");
      expect(patch).toContain("@mstar-harness/cli@");
      expect(patch).toContain("--trust-caller-session-id");
      expect(patch).not.toContain("--profile");
    });
  });

  test("init --with-mcp --mcp-profile full writes the full MCP profile tail", { timeout: 30_000 }, () => {
    withFakeDsh(DUMP_EMPTY, (fake) => {
      const result = runCli([...INIT_ARGS, "--with-mcp", "--mcp-profile", "full"], { env: fakePathEnv(fake) });
      expect(result.exitCode).toBe(0);
      const patch = readFileSync(join(fake.dshHome, "profiles", "web", "cordis.patch.yml"), "utf8");
      expect(patch).toContain('"mcp","--profile","full"');
    });
  });

  test("repeated init --with-mcp updates the existing mstar-mcp row in place instead of appending", { timeout: 30_000 }, () => {
    withFakeDsh(DUMP_EMPTY, (fake) => {
      expect(runCli([...INIT_ARGS, "--with-mcp", "--mcp-profile", "full"], { env: fakePathEnv(fake) }).exitCode).toBe(0);
      expect(runCli([...INIT_ARGS, "--with-mcp"], { env: fakePathEnv(fake) }).exitCode).toBe(0);
      const patch = readFileSync(join(fake.dshHome, "profiles", "web", "cordis.patch.yml"), "utf8");
      expect(patch.match(/-\s+id:\s*mstar-mcp/g)).toHaveLength(1);
      expect(patch.match(/-\s+insert:/g)).toHaveLength(1);
      expect(patch).not.toContain("--profile");
    });
  });

  test("re-init over same-indent block-list args, blank lines, and nested same-named keys yields valid YAML", { timeout: 30_000 }, () => {
    withFakeDsh(DUMP_EMPTY, (fake) => {
      const patchPath = join(fake.dshHome, "profiles", "web", "cordis.patch.yml");
      mkdirSync(join(fake.dshHome, "profiles", "web"), { recursive: true });
      const customized = [
        "- insert:",
        "    - id: mstar-mcp",
        "      when: session.starts",
        "      name: '@deepseek-ai/dsh-mcp-client'",
        "      config:",
        "        serverName: mstar",
        "        transport: stdio",
        "        args:",
        "        - -y",
        "        - '@mstar-harness/cli'",
        "",
        "        - mcp",
        "        timeout: 30",
        "        env:",
        "          command: keep-me",
        "          args:",
        "            - keep",
        "        when: nested",
        "",
      ].join("\n");
      writeFileSync(patchPath, customized, "utf8");
      expect(runCli([...INIT_ARGS, "--with-mcp"], { env: fakePathEnv(fake) }).exitCode).toBe(0);
      const once = readFileSync(patchPath, "utf8");
      const parsed = parseYaml(once) as { insert: { id?: string; when?: string; config?: Record<string, unknown> }[] }[];
      const row = parsed[0]!.insert.find((entry) => entry.id === "mstar-mcp");
      expect(row).toBeDefined();
      const config = row!.config!;
      expect(row.when).toBe("session.starts");
      expect(config.timeout).toBe(30);
      expect(config.env).toEqual({ command: "keep-me", args: ["keep"] });
      expect(config.when).toBe("nested");
      expect(config.command).toBe("npx");
      expect(config.args).toEqual(["-y", `@mstar-harness/cli@${readHarnessVersion()}`, "mcp", "--trust-caller-session-id"]);
      expect(config.serverName).toBe("mstar");
      expect(config.transport).toBe("stdio");
      expect(once.match(/args:/g)).toHaveLength(2);
      expect(once).not.toMatch(/^\s*-\s+-y$/m);
      expect(once).not.toMatch(/^\s*-\s+mcp$/m);
      expect(runCli([...INIT_ARGS, "--with-mcp"], { env: fakePathEnv(fake) }).exitCode).toBe(0);
      expect(readFileSync(patchPath, "utf8")).toBe(once);
    });
  });

  test("re-init preserves operator-added mstar-mcp keys while updating managed args", { timeout: 30_000 }, () => {
    withFakeDsh(DUMP_EMPTY, (fake) => {
      const patchPath = join(fake.dshHome, "profiles", "web", "cordis.patch.yml");
      mkdirSync(join(fake.dshHome, "profiles", "web"), { recursive: true });
      const customized = [
        "- insert:",
        "    - id: mstar-mcp",
        "      when: session.starts",
        "      name: '@deepseek-ai/dsh-mcp-client'",
        "      config:",
        "        serverName: mstar",
        "        transport: stdio",
        "        command: npx",
        '        args: ["stale","--profile","full"]',
        "        timeout: 30",
        "        env:",
        "          MSTAR_DEBUG: '1'",
        "",
      ].join("\n");
      writeFileSync(patchPath, customized, "utf8");
      expect(runCli([...INIT_ARGS, "--with-mcp"], { env: fakePathEnv(fake) }).exitCode).toBe(0);
      const once = readFileSync(patchPath, "utf8");
      expect(once).toContain("when: session.starts");
      expect(once).toContain("timeout: 30");
      expect(once).toContain("env:");
      expect(once).toContain("MSTAR_DEBUG: '1'");
      expect(once).toContain(`args: ${JSON.stringify(["-y", `@mstar-harness/cli@${readHarnessVersion()}`, "mcp", "--trust-caller-session-id"])}`);
      expect(once).not.toContain("--profile");
      expect(once.match(/-\s+id:\s*mstar-mcp/g)).toHaveLength(1);
      expect(runCli([...INIT_ARGS, "--with-mcp"], { env: fakePathEnv(fake) }).exitCode).toBe(0);
      expect(readFileSync(patchPath, "utf8")).toBe(once);
    });
  });

  test.each([
    { label: "fallbacks disabled: exit 1 and the disabled issue is printed", dump: DUMP_FALLBACKS_DISABLED, opts: {}, notes: [`${FALLBACKS_SPEC}: disabled`], error: `${FALLBACKS_SPEC} is disabled`, unhealthy: false },
    { label: "disabled: true standalone row: exit 1 and the disabled issue is printed", dump: DUMP_FALLBACKS_DISABLED_TRUE, opts: {}, notes: [`${FALLBACKS_SPEC}: disabled`], error: `${FALLBACKS_SPEC} is disabled`, unhealthy: false },
    { label: "fallbacks uninstalled: exit 1 and the uninstalled issue is printed", dump: DUMP_FALLBACKS_MISSING, opts: {}, notes: [`${MSTAR_ROW}: mounted`, `${FALLBACKS_SPEC}: uninstalled`], error: `${FALLBACKS_SPEC} is uninstalled`, unhealthy: false },
    { label: "probe failure: exit 1 with the explicit degradation line (no silent pass)", dump: DUMP_EMPTY, opts: { dumpExit: 1 }, notes: [], error: "could not probe installed plugins", unhealthy: true },
  ])("$label", { timeout: 30_000 }, ({ dump, opts, notes, error, unhealthy }) => {
    withFakeDsh(dump, (fake) => {
      const result = runCli(["doctor", "--target", "dsh"], { env: fakePathEnv(fake) });
      const data = responseData(result);
      if (notes.length > 0) expect(data.notes).toEqual(expect.arrayContaining(notes.map((n) => expect.stringContaining(n))));
      expect(data.errors).toEqual(expect.arrayContaining([expect.stringContaining(error)]));
      if (unhealthy) {
        expect(envelope(result).status).toBe("refused");
        expect(envelope(result).code).toBe("doctor.unhealthy");
      }
    }, opts);
  });
});
