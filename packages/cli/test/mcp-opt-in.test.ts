// see docs/adr/implemented/architecture/2026-12-29-core-pure-method-and-cli-first.md
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const CLI_DIST = resolve(import.meta.dir, "../dist/mstar-harness.js");

type Env = Record<string, string>;

function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function stubBinary(dir: string, name: string, body = "exit 0"): string {
  const file = join(dir, name);
  writeFileSync(file, `#!/bin/sh\n${body}\n`);
  chmodSync(file, 0o755);
  return file;
}

function seedHarnessRepo(home: string): void {
  mkdirSync(join(home, ".mstar", "harness", ".git"), { recursive: true });
  mkdirSync(join(home, ".mstar", "harness", ".omp-plugin"), { recursive: true });
  writeFileSync(join(home, ".mstar", "harness", ".omp-plugin", "plugin.json"), "{}");
}

function runAdapterScript(root: string, home: string, script: string, extraEnv: Env = {}) {
  const file = join(root, "run.ts");
  writeFileSync(file, script);
  const env: Env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === "string" && !key.startsWith("MSTAR_") && key !== "DSH_HOME") env[key] = value;
  }
  Object.assign(env, {
    HOME: home,
    XDG_DATA_HOME: "",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    ...extraEnv,
  });
  const result = Bun.spawnSync([process.execPath, file], { cwd: root, env, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return JSON.parse(result.stdout.toString()) as { location: string; notes: string[] };
}

const adapterUrl = (name: string) => new URL(`../src/adapters/${name}.ts`, import.meta.url).href;

describe("adapter --with-mcp opt-in", () => {
  test("omp writes ~/.omp/mcp.json only with --with-mcp and carries --trust-caller-session-id", { timeout: 30_000 }, () => {
    const root = tempDir("mstar-mcp-omp-");
    const home = join(root, "home");
    const binDir = join(root, "bin");
    mkdirSync(home, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    seedHarnessRepo(home);
    const entry = join(home, ".omp", "plugins", "node_modules", "@mstar-harness", "omp");
    stubBinary(
      binDir,
      "omp",
      `if [ "$1" = "plugin" ] && [ "$2" = "list" ]; then\n  printf '[{"name":"@mstar-harness/omp","path":"${entry}","manifest":{"name":"@mstar-harness/omp","version":"9.9.9-synthetic"}}]\\n'\n  exit 0\nfi\nif [ "$1" = "plugin" ] && [ "$2" = "install" ]; then\n  mkdir -p "${entry}"\nfi\nexit 0`,
    );
    const env = { PATH: `${binDir}:${process.env.PATH ?? ""}`, MSTAR_CLI_PROJECT_ROOT: root };
    try {
      const script = (flags: string) => `import os from "node:os";
os.homedir = () => ${JSON.stringify(home)};
const { ompAdapter } = await import(${JSON.stringify(adapterUrl("omp"))});
console.log(JSON.stringify(await ompAdapter.runInstallInit("global", false, ${flags})));`;
      runAdapterScript(root, home, script('{ pluginVersion: "9.9.9-synthetic" }'), env);
      expect(existsSync(join(home, ".omp", "mcp.json"))).toBe(false);
      runAdapterScript(root, home, script('{ withMcp: true, mcpProfile: "full", pluginVersion: "9.9.9-synthetic" }'), env);
      const written = JSON.parse(readFileSync(join(home, ".omp", "mcp.json"), "utf8")) as { mcpServers: Record<string, { command: string; args: string[] }> };
      const args = written.mcpServers["morning-star"]!.args;
      expect(args).toContain("mcp");
      expect(args).toContain("--trust-caller-session-id");
      expect(args.slice(args.indexOf("--profile"), args.indexOf("--profile") + 2)).toEqual(["--profile", "full"]);
      expect(args.some((arg) => arg.includes("@mstar-harness/cli@9.9.9-synthetic"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("cursor and kimi write host mcp.json only on opt-in with the requested profile", { timeout: 30_000 }, () => {
    const root = tempDir("mstar-mcp-cursor-kimi-");
    const home = join(root, "home");
    const binDir = join(root, "bin");
    mkdirSync(home, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    seedHarnessRepo(home);
    stubBinary(binDir, "cursor-agent", "exit 0");
    stubBinary(binDir, "kimi", "exit 0");
    stubBinary(binDir, "git", "exit 0");
    const env = { PATH: `${binDir}:${process.env.PATH ?? ""}`, MSTAR_CLI_PROJECT_ROOT: root };
    try {
      const makeScript = (name: string, flags: string) => `import os from "node:os";
os.homedir = () => ${JSON.stringify(home)};
const { ${name}Adapter } = await import(${JSON.stringify(adapterUrl(name))});
console.log(JSON.stringify(await ${name}Adapter.runInstallInit("global", false, ${flags})));`;
      for (const name of ["cursor", "kimi"]) {
        runAdapterScript(root, home, makeScript(name, "{}"), env);
        const target = name === "cursor" ? join(home, ".cursor", "mcp.json") : join(home, ".kimi-code", "mcp.json");
        expect(existsSync(target)).toBe(false);
        runAdapterScript(root, home, makeScript(name, '{ withMcp: true, mcpProfile: "full" }'), env);
        const args = (JSON.parse(readFileSync(target, "utf8")) as { mcpServers: Record<string, { args: string[] }> }).mcpServers["morning-star"]!.args;
        expect(args).toContain("mcp");
        expect(args).toContain("--profile");
        expect(args[args.indexOf("--profile") + 1]).toBe("full");
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("zcode previews ~/.zcode/config.json MCP config only on opt-in", { timeout: 30_000 }, () => {
    const root = tempDir("mstar-mcp-zcode-");
    const home = join(root, "home");
    mkdirSync(home, { recursive: true });
    seedHarnessRepo(home);
    const env = { MSTAR_CLI_PROJECT_ROOT: root };
    try {
      const script = (flags: string) => `import os from "node:os";
os.homedir = () => ${JSON.stringify(home)};
const { zcodeAdapter } = await import(${JSON.stringify(adapterUrl("zcode"))});
console.log(JSON.stringify(await zcodeAdapter.runInstallInit("global", true, ${flags})));`;
      const off = runAdapterScript(root, home, script("{}"), env);
      expect(off.notes.some((note) => note.includes("Would write MCP config"))).toBe(false);
      const on = runAdapterScript(root, home, script("{ withMcp: true }"), env);
      expect(on.notes.some((note) => note.includes(join(home, ".zcode", "config.json")))).toBe(true);
      expect(existsSync(join(home, ".zcode", "config.json"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("codex repeated init --with-mcp replaces the whole mcp_servers.mstar table and leaves valid TOML", { timeout: 30_000 }, () => {
    const root = tempDir("mstar-mcp-codex-repeat-");
    const home = join(root, "home");
    const binDir = join(root, "bin");
    mkdirSync(home, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    seedHarnessRepo(home);
    const repoRoot = resolve(import.meta.dir, "../../..");
    mkdirSync(join(home, ".mstar", "harness", "codex"), { recursive: true });
    Bun.spawnSync(["cp", "-R", join(repoRoot, "codex", "agents"), join(home, ".mstar", "harness", "codex", "agents")]);
    stubBinary(binDir, "git", "exit 0");
    stubBinary(binDir, "codex", `printf '%s\\n' '{"marketplaces":[{"name":"mstar-repo"}]}'`);
    mkdirSync(join(home, ".codex"), { recursive: true });
    const configPath = join(home, ".codex", "config.toml");
    writeFileSync(configPath, 'model = "gpt-5"\n\n[mcp_servers.other]\ncommand = "npx"\nargs = ["other"]\n');
    const env = { PATH: `${binDir}:${process.env.PATH ?? ""}`, MSTAR_CLI_PROJECT_ROOT: root };
    try {
      const script = `import os from "node:os";
os.homedir = () => ${JSON.stringify(home)};
const { codexAdapter } = await import(${JSON.stringify(adapterUrl("codex"))});
console.log(JSON.stringify(await codexAdapter.runInstallInit("global", false, { withMcp: true, mcpProfile: "full", pluginVersion: "9.9.9-synthetic" })));`;
      runAdapterScript(root, home, script, env);
      const once = readFileSync(configPath, "utf8");
      runAdapterScript(root, home, script, env);
      const twice = readFileSync(configPath, "utf8");
      expect(twice).toBe(once);
      const parsed = Bun.TOML.parse(twice) as { model?: string; mcp_servers?: Record<string, { command?: string; args?: string[] }> };
      expect(parsed.model).toBe("gpt-5");
      expect(parsed.mcp_servers?.other?.args).toEqual(["other"]);
      expect(parsed.mcp_servers?.mstar).toEqual({
        command: "npx",
        args: ["-y", "@mstar-harness/cli@9.9.9-synthetic", "mcp", "--profile", "full"],
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("codex previews MCP config only with --with-mcp and never writes config.toml in dry-run", { timeout: 30_000 }, () => {
    const root = tempDir("mstar-mcp-codex-");
    const home = join(root, "home");
    const binDir = join(root, "bin");
    mkdirSync(home, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    stubBinary(binDir, "git", "exit 0");
    const env = { PATH: `${binDir}:${process.env.PATH ?? ""}`, MSTAR_CLI_PROJECT_ROOT: root };
    try {
      const script = (flags: string) => `import os from "node:os";
os.homedir = () => ${JSON.stringify(home)};
const { codexAdapter } = await import(${JSON.stringify(adapterUrl("codex"))});
console.log(JSON.stringify(await codexAdapter.runInstallInit("global", true, ${flags})));`;
      const off = runAdapterScript(root, home, script("{}"), env);
      expect(off.notes.some((note) => note.includes("MCP"))).toBe(false);
      const on = runAdapterScript(root, home, script("{ withMcp: true }"), env);
      expect(on.notes.some((note) => note.includes(join(home, ".codex", "config.toml")))).toBe(true);
      expect(existsSync(join(home, ".codex", "config.toml"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("agy default preview notes no MCP config", { timeout: 30_000 }, () => {
    const root = tempDir("mstar-mcp-agy-");
    const home = join(root, "home");
    const binDir = join(root, "bin");
    mkdirSync(home, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    stubBinary(binDir, "git", "exit 0");
    try {
      const script = `import os from "node:os";
os.homedir = () => ${JSON.stringify(home)};
process.env.MSTAR_CLI_PROJECT_ROOT = ${JSON.stringify(root)};
const { agyAdapter } = await import(${JSON.stringify(adapterUrl("agy"))});
console.log(JSON.stringify(await agyAdapter.runInstallInit("global", true)));`;
      const result = runAdapterScript(root, home, script, { PATH: `${binDir}:${process.env.PATH ?? ""}` });
      expect(result.notes.some((note) => note.includes("Would write MCP config"))).toBe(false);
      expect(existsSync(join(home, ".gemini", "config", "mcp_config.json"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("CLI init --with-mcp across install targets (dry-run)", () => {
  test("targets advertise the MCP state line and refuse --mcp-profile without --with-mcp", { timeout: 30_000 }, () => {
    const root = tempDir("mstar-mcp-cli-targets-");
    const home = join(root, "home");
    const binDir = join(root, "bin");
    mkdirSync(home, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    stubBinary(binDir, "git", "exit 0");
    try {
      const env: Env = { HOME: home, PATH: `${binDir}:${process.env.PATH ?? ""}`, MSTAR_CLI_PROJECT_ROOT: root };
      const off = Bun.spawnSync([process.execPath, CLI_DIST, "init", "--target", "cursor", "--scope", "global", "--dry-run"], { cwd: root, env, stdout: "pipe", stderr: "pipe" });
      expect(off.exitCode).toBe(0);
      expect(off.stdout.toString()).toContain("MCP: off (default 0 MCP tools)");
      const on = Bun.spawnSync([process.execPath, CLI_DIST, "init", "--target", "cursor", "--scope", "global", "--dry-run", "--with-mcp", "--mcp-profile", "full"], { cwd: root, env, stdout: "pipe", stderr: "pipe" });
      expect(on.exitCode).toBe(0);
      expect(on.stdout.toString()).toContain("MCP: enabled (profile full)");
      const refused = Bun.spawnSync([process.execPath, CLI_DIST, "init", "--target", "cursor", "--scope", "global", "--dry-run", "--mcp-profile", "full"], { cwd: root, env, stdout: "pipe", stderr: "pipe" });
      expect(refused.exitCode).not.toBe(0);
      expect(`${refused.stdout}\n${refused.stderr}`).toContain("--with-mcp");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
