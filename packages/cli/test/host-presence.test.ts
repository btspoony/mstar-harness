import { afterAll, afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ensureHostPresent, HOST_PRESENCE_BINARIES, HOST_PRESENCE_TIMEOUT_MS, HostPresenceRefusal } from "../src/adapters/host-presence";
import type { ProbeCommandRunner } from "../src/types";

const originalPath = process.env.PATH;
const originalHome = process.env.HOME;
const originalProjectRoot = process.env.MSTAR_CLI_PROJECT_ROOT;
const tempDirs: string[] = [];
const adapterHome = mkdtempSync(path.join(os.tmpdir(), "host-presence-adapter-home-"));
afterAll(() => rmSync(adapterHome, { recursive: true, force: true }));

afterEach(() => {
  process.env.PATH = originalPath;
  if (originalHome === undefined) delete process.env.HOME;
  else process.env.HOME = originalHome;
  if (originalProjectRoot === undefined) delete process.env.MSTAR_CLI_PROJECT_ROOT;
  else process.env.MSTAR_CLI_PROJECT_ROOT = originalProjectRoot;
  for (const directory of tempDirs.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const directory = mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(directory);
  return directory;
}

function absentOnPath(): string {
  const directory = tempDir("host-presence-empty-path-");
  // Keep `git` available: codex/dsh real-install refusal fires after
  // shared-install's ensureLocalHarnessRepo, which shells out to git. The
  // shim succeeds with empty output; the assertions below verify the refusal
  // text and that no repo/config was materialized, so a no-op shim cannot
  // mask a regression.
  writeFileSync(path.join(directory, "git"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  process.env.PATH = directory;
  return directory;
}
function useAdapterHome(existingHarness = false): string {
  process.env.HOME = adapterHome;
  if (existingHarness) {
    const harness = path.join(adapterHome, ".mstar", "harness");
    mkdirSync(path.join(harness, ".omp-plugin"), { recursive: true });
    mkdirSync(path.join(harness, ".git"), { recursive: true });
    writeFileSync(path.join(harness, ".omp-plugin", "plugin.json"), "{}");
  }
  return adapterHome;
}

function captureError(action: () => unknown): Error {
  try {
    action();
  } catch (error) {
    if (error instanceof Error) return error;
    throw error;
  }
  throw new Error("Expected the adapter to refuse the install.");
}

describe("shared host-presence probe (injectable runner)", () => {
  test("throws typed, actionable refusals for the CLI targets with missing binaries", async () => {
    const expected = [
      ["omp", "omp", "Install Oh My Pi"],
      ["codex", "codex", "Install the Codex CLI"],
      ["dsh", "dsh", "Install the DeepSeek Harness CLI"],
      ["cursor", "cursor-agent", "https://cursor.com"],
      ["kimi", "kimi", "https://www.kimi.com/code/docs/kimi-code-cli/"],
      ["agy", "agy", "https://antigravity.google"],
    ] as const;
    const runner: ProbeCommandRunner = async () => {
      throw Object.assign(new Error("missing"), { code: "ENOENT" });
    };
    for (const [target, binary, hint] of expected) {
      let refusal: unknown;
      try {
        await ensureHostPresent(target, runner);
      } catch (error) {
        refusal = error;
      }
      expect(refusal).toBeInstanceOf(HostPresenceRefusal);
      expect(refusal).toMatchObject({ target, binary });
      expect((refusal as Error).message).toContain(hint);
      if (target === "cursor") {
        expect((refusal as Error).message).toContain("curl https://cursor.com/install -fsS | bash");
        expect((refusal as Error).message).toContain("cursor-agent CLI");
        expect((refusal as Error).message).toContain("re-run init");
      }
    }
  });

  test("a present host passes the gate using its mapped executable", async () => {
    const calls: string[][] = [];
    const runner: ProbeCommandRunner = async (command) => {
      calls.push([...command]);
      return "version";
    };
    const targets = ["omp", "cursor", "kimi", "agy"] as const;
    for (const target of targets) {
      await expect(ensureHostPresent(target, runner)).resolves.toBe(HOST_PRESENCE_BINARIES[target]);
    }
    expect(calls.map((command) => command[command.length - 1])).toEqual(["omp", "cursor-agent", "kimi", "agy"]);
  });

  test("a never-settling runner is cut off by the presence timeout", async () => {
    const startedAt = Date.now();
    await expect(ensureHostPresent("opencode", () => new Promise<string>(() => {}))).rejects.toBeInstanceOf(HostPresenceRefusal);
    const elapsed = Date.now() - startedAt;
    expect(elapsed).toBeGreaterThanOrEqual(HOST_PRESENCE_TIMEOUT_MS - 250);
    expect(elapsed).toBeLessThan(HOST_PRESENCE_TIMEOUT_MS + 2_000);
  }, HOST_PRESENCE_TIMEOUT_MS + 3_000);
  test("zcode is absent from the host-presence map", () => {
    expect(HOST_PRESENCE_BINARIES).not.toHaveProperty("zcode");
  });
});

describe("omp host presence at init", () => {
  test("the unsupported project scope refuses before probing; the supported scope keeps presence behavior", async () => {
    const root = tempDir("omp-presence-project-");
    const home = useAdapterHome();
    process.env.PATH = tempDir("omp-presence-path-");
    process.env.MSTAR_CLI_PROJECT_ROOT = root;
    // Dynamic import is intentional: shared-install captures its HOME-derived path at module load.
    const adapter = await import("../src/adapters/omp");

    // omp has one user-wide plugin root: a project-scoped run is refused before
    // the host probe, so a missing omp cannot send the operator to install it and
    // re-run an impossible command — and a preview of that command is refused too.
    for (const dryRun of [false, true]) {
      let refusal: unknown;
      try {
        await adapter.ompAdapter.runInstallInit?.("project", dryRun);
      } catch (error) {
        refusal = error;
      }
      expect((refusal as Error).message).toContain("omp has no project-scoped plugin installation");
      expect((refusal as Error).message).toContain("--scope global");
    }
    expect(existsSync(path.join(home, ".mstar", "harness"))).toBe(false);
    expect(existsSync(path.join(root, ".gitignore"))).toBe(false);

    // At the scope omp supports, the presence contract is unchanged.
    let presenceRefusal: unknown;
    try {
      await adapter.ompAdapter.runInstallInit?.("global", false);
    } catch (error) {
      presenceRefusal = error;
    }
    expect(presenceRefusal).toBeInstanceOf(HostPresenceRefusal);
    expect((presenceRefusal as Error).message).toContain("omp plugin install @mstar-harness/omp");
    expect(existsSync(path.join(home, ".mstar", "harness"))).toBe(false);

    const preview = await adapter.ompAdapter.runInstallInit?.("global", true);
    const dryRunNotes = preview?.notes.join("\n") ?? "";
    expect(dryRunNotes).toContain("presence is unchecked under --dry-run (would-run preview)");
    expect(dryRunNotes).not.toContain("omp CLI not found on PATH");
    expect(dryRunNotes).toContain("Would run: omp plugin install @mstar-harness/omp@");
    expect(existsSync(path.join(home, ".mstar", "harness"))).toBe(false);
    expect(existsSync(path.join(root, ".gitignore"))).toBe(false);
  });
});
describe("cursor and kimi host presence at init", () => {
  test("real init refuses before writes; dry-run previews without probing", async () => {
    for (const target of ["cursor", "kimi"] as const) {
      const home = useAdapterHome();
      const root = tempDir(`${target}-presence-project-`);
      absentOnPath();
      process.env.MSTAR_CLI_PROJECT_ROOT = root;
      // Dynamic import is intentional: shared-install captures HOME-derived paths at module load.
      const adapter = target === "cursor"
        ? (await import("../src/adapters/cursor")).cursorAdapter
        : (await import("../src/adapters/kimi")).kimiAdapter;
      let refusal: unknown;
      try {
        await adapter.runInstallInit?.("project", false);
      } catch (error) {
        refusal = error;
      }
      expect(refusal).toBeInstanceOf(HostPresenceRefusal);
      expect(refusal).toMatchObject({
        target,
        binary: target === "cursor" ? "cursor-agent" : "kimi",
      });
      expect((refusal as Error).message).toContain(`${target === "cursor" ? "cursor-agent" : "kimi"} CLI not found on PATH`);
      expect(existsSync(path.join(root, ".gitignore"))).toBe(false);
      expect(existsSync(path.join(home, ".mstar", "harness"))).toBe(false);
      const message = (refusal as Error).message;
      if (target === "cursor") {
        expect(message).toContain("curl https://cursor.com/install -fsS | bash");
        expect(message).toContain("then re-run init");
      } else {
        expect(message).toContain("Install the Kimi Code CLI (https://www.kimi.com/code/docs/kimi-code-cli/)");
        expect(message).toContain("npx @mstar-harness/cli init --target kimi --scope <global|project>");
      }
      const preview = await adapter.runInstallInit?.("project", true);
      expect(preview?.notes.length).toBeGreaterThan(0);
      expect(existsSync(path.join(root, ".gitignore"))).toBe(false);
      expect(existsSync(path.join(home, ".mstar", "harness"))).toBe(false);
    }
  });
});

// These are product-behaviour pins for existing adapter paths; no source behavior
// changes are intended for codex or dsh in this task.
const CLI_DIST = path.resolve(import.meta.dir, "../dist/mstar-harness.js");

function smokeCli(target: string, mode: "missing" | "stub", dryRun = false, seedGitignore?: string) {
  const home = tempDir(`host-presence-${target}-home-`);
  const root = tempDir(`host-presence-${target}-project-`);
  const binDir = tempDir(`host-presence-${target}-bin-`);
  const harness = path.join(home, ".mstar", "harness");
  mkdirSync(path.join(harness, ".omp-plugin"), { recursive: true });
  mkdirSync(path.join(harness, ".git"), { recursive: true });
  writeFileSync(path.join(harness, ".omp-plugin", "plugin.json"), "{}");
  if (seedGitignore !== undefined) writeFileSync(path.join(root, ".gitignore"), seedGitignore);
  if (mode === "stub") {
    const commands: Record<string, string> = {
      omp: `if [ "$1" = "--version" ]; then echo "omp test"; fi
exit 0`,
      codex: `if [ "$1" = "--version" ]; then echo "codex test"; elif [ "$*" = "plugin marketplace list --json" ]; then printf '{"marketplaces":[]}'; fi
exit 0`,
      dsh: `if [ "$1" = "--version" ]; then echo "dsh test"; elif [ "$*" = "--profile web --dump-config" ]; then echo "[]"; fi
exit 0`,
      "cursor-agent": `if [ "$1" = "--version" ]; then echo "cursor-agent test"; fi
exit 0`,
      kimi: `if [ "$1" = "--version" ]; then echo "kimi test"; fi
exit 0`,
      agy: `if [ "$1" = "--version" ]; then echo "agy test"; elif [ "$1" = "plugin" ] && [ "$2" = "list" ]; then echo "[]"; fi
exit 0`,
      git: "exit 0",
    };
    for (const [name, script] of Object.entries(commands)) {
      const executable = path.join(binDir, name);
      writeFileSync(executable, `#!/bin/sh\n${script}\n`);
      chmodSync(executable, 0o755);
    }
  }
  const args = [
    // omp has one user-wide plugin root: its presence and preview paths are only
    // reachable at the scope it supports (a project scope refuses up front).
    "init", "--target", target, "--scope", target === "omp" ? "global" : "project", "--yes", "--no-global-cli",
    ...(dryRun ? ["--dry-run"] : []),
  ];
  const result = Bun.spawnSync([process.execPath, CLI_DIST, ...args], {
    cwd: root,
    env: {
      ...process.env,
      PATH: binDir,
      HOME: home,
      MSTAR_CLI_PROJECT_ROOT: root,
    },
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    home,
    root,
    result,
    output: `${result.stdout.toString()}\n${result.stderr.toString()}`,
  };
}

describe("repo-built CLI host-presence smoke", () => {
  test("real init refuses missing hosts, dry-run previews, and stub hosts pass presence gate", () => {
    const installLine = {
      omp: "omp plugin install @mstar-harness/omp",
      codex: "npm install -g @openai/codex",
      dsh: "pnpm add -g @deepseek-ai/dsh",
      cursor: "curl https://cursor.com/install -fsS | bash",
      kimi: "https://www.kimi.com/code/docs/kimi-code-cli/",
      agy: "https://antigravity.google",
    };
    const previewLine = {
      omp: "Would run: omp plugin install @mstar-harness/omp@",
      codex: "Would run: codex plugin marketplace add",
      dsh: "Would run: dsh plugin",
      cursor: "Would clone",
      kimi: "Install via Kimi TUI: /plugins install",
      agy: "Would run: agy plugin install",
    };
    for (const target of ["omp", "codex", "dsh", "cursor", "kimi", "agy"] as const) {
      const refused = smokeCli(target, "missing");
      expect(refused.result.exitCode).not.toBe(0);
      expect(refused.output).toContain(installLine[target]);
      if (target === "cursor") {
        expect(refused.output).toContain("curl https://cursor.com/install -fsS | bash");
        expect(refused.output).toContain("cursor-agent CLI");
        expect(refused.output).toContain("re-run init");
      }
      expect(existsSync(path.join(refused.root, ".gitignore"))).toBe(false);
      expect(readFileSync(path.join(refused.home, ".mstar", "harness", ".omp-plugin", "plugin.json"), "utf8")).toBe("{}");
      console.log(`[smoke ${target} real/missing] ${refused.output.split("\n").find((line) => line.includes(installLine[target]))}`);

      const preview = smokeCli(target, "missing", true);
      expect(preview.result.exitCode).toBe(0);
      expect(preview.output).toContain(previewLine[target]);
      expect(existsSync(path.join(preview.root, ".gitignore"))).toBe(false);
      console.log(`[smoke ${target} dry-run] ${preview.output.split("\n").find((line) => line.includes(previewLine[target]))}`);

      const present = smokeCli(target, "stub");
      expect(present.output).not.toContain(`${target === "cursor" ? "cursor-agent" : target} CLI not found on PATH`);
      if (target === "cursor" || target === "kimi") {
        expect(present.result.exitCode).toBe(0);
        expect(present.output).toContain("Status: configured");
      }
      console.log(`[smoke ${target} real/stub] ${present.output.trim().replaceAll("\n", " | ")}`);
    }
  }, 30_000);

  test("project-scoped init writes nothing to .gitignore", () => {
    const seeded = "# user rules\nnode_modules\n";
    const absent = smokeCli("cursor", "stub");
    expect(absent.result.exitCode).toBe(0);
    expect(existsSync(path.join(absent.root, ".gitignore"))).toBe(false);

    const preserved = smokeCli("cursor", "stub", false, seeded);
    expect(preserved.result.exitCode).toBe(0);
    expect(readFileSync(path.join(preserved.root, ".gitignore"), "utf8")).toBe(seeded);
  }, 30_000);
});

describe("codex and dsh presence behavior remains pinned", () => {
  test("codex missing-binary refusal and dry-run preview are unchanged", async () => {
    const home = useAdapterHome(true);
    const root = tempDir("codex-presence-project-");
    absentOnPath();
    process.env.MSTAR_CLI_PROJECT_ROOT = root;
    // Dynamic import is intentional: shared-install captures its HOME-derived path at module load.
    const adapter = await import("../src/adapters/codex");
    const refusal = captureError(() => adapter.codexAdapter.runInstallInit?.("project", false));
    expect(refusal.message).toContain("codex CLI not found on PATH");
    expect(refusal.message).toContain("npm install -g @openai/codex");
    expect(refusal.message).toContain("then re-run init");
    expect(existsSync(path.join(root, ".gitignore"))).toBe(false);
    const preview = adapter.codexAdapter.runInstallInit?.("project", true);
    expect(preview?.notes.some((note) => note.includes("Would run: codex plugin marketplace add"))).toBe(true);
    expect(existsSync(path.join(home, ".mstar", "harness"))).toBe(true);
    expect(existsSync(path.join(root, ".gitignore"))).toBe(false);
  });

  test("dsh missing-binary refusal and pure dry-run preview are unchanged", async () => {
    const home = useAdapterHome();
    const root = tempDir("dsh-presence-project-");
    absentOnPath();
    process.env.MSTAR_CLI_PROJECT_ROOT = root;
    // Dynamic import is intentional: shared-install captures its HOME-derived path at module load.
    const adapter = await import("../src/adapters/dsh");
    const refusal = captureError(() => adapter.dshAdapter.runInstallInit?.("project", false));
    expect(refusal.message).toContain("dsh CLI not found on PATH");
    expect(refusal.message).toContain("pnpm add -g @deepseek-ai/dsh");
    expect(refusal.message).toContain("then re-run init");
    expect(existsSync(path.join(home, ".dsh"))).toBe(false);
    const preview = adapter.dshAdapter.runInstallInit?.("project", true);
    expect(preview?.notes.some((note) => note.includes("Would run: dsh plugin"))).toBe(true);
    expect(existsSync(path.join(home, ".dsh"))).toBe(false);
    expect(existsSync(path.join(root, ".gitignore"))).toBe(false);
  });
});
