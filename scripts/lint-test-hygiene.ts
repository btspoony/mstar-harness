#!/usr/bin/env bun
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";

const CLI_PATH = resolve(import.meta.dir, "..", "packages", "cli", "dist", "mstar-harness.js");

function usage(): void {
  console.log(
    [
      "Usage: bun scripts/lint-test-hygiene.ts [--diff-base <ref>]",
      "  Runs mstar lint for test-hygiene, locked-paths, and arch-boundary using the repo-built CLI.",
      "  --diff-base <ref>  Git ref to diff against (defaults to origin/main, then HEAD~1)",
    ].join("\n"),
  );
}

function parseArgs(argv: string[]): { help: boolean; diffBase?: string } | { error: string } {
  let help = false;
  let diffBase: string | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      help = true;
    } else if (arg === "--diff-base") {
      const next = argv[i + 1];
      if (!next || next.trim() === "") return { error: "--diff-base requires a git ref" };
      if (next.startsWith("-")) return { error: `--diff-base ref must not start with "-": ${next}` };
      diffBase = next;
      i += 1;
    } else {
      return { error: `Unknown argument: ${arg}` };
    }
  }
  return { help, ...(diffBase === undefined ? {} : { diffBase }) };
}

function refExists(cwd: string, ref: string): boolean {
  if (ref.startsWith("-")) return false;
  try {
    execFileSync("git", ["rev-parse", "--verify", "--quiet", ref], { cwd, stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

function resolveDefaultDiffBase(cwd: string): string | undefined {
  if (refExists(cwd, "origin/main")) return "origin/main";
  if (refExists(cwd, "HEAD~1")) return "HEAD~1";
  return undefined;
}

function runCli(args: readonly string[], cwd: string): number {
  const result = spawnSync("node", [CLI_PATH, ...args], {
    cwd,
    stdio: "inherit",
  });
  if (result.error !== undefined) {
    console.error(`lint:test-hygiene: failed to invoke CLI: ${result.error.message}`);
    return 2;
  }
  return result.status ?? 1;
}

function main(): number {
  const parsed = parseArgs(process.argv.slice(2));
  if ("error" in parsed) {
    console.error(`lint:test-hygiene: ${parsed.error}`);
    usage();
    return 2;
  }
  if (parsed.help) {
    usage();
    return 0;
  }
  if (!existsSync(CLI_PATH)) {
    console.error("lint:test-hygiene: Run bun run cli:build before bun run lint:test-hygiene");
    return 2;
  }
  const cwd = process.cwd();
  const diffBase = parsed.diffBase ?? resolveDefaultDiffBase(cwd);
  let exitCode = 0;

  if (diffBase === undefined) {
    console.error("lint:test-hygiene: no resolvable diff base (origin/main or HEAD~1); skipping diff-based test-hygiene and locked-paths checks (pass --diff-base <ref> to enable them)");
    const archCode = runCli(["lint", "--type", "arch-boundary"], cwd);
    return archCode !== 0 ? archCode : 0;
  }

  for (const args of [
    ["lint", "--type", "test-hygiene", "--diff-base", diffBase],
    ["lint", "--type", "locked-paths", "--diff-base", diffBase],
    ["lint", "--type", "arch-boundary", "--diff-base", diffBase],
  ]) {
    const code = runCli(args, cwd);
    if (code === 2) return 2;
    if (code !== 0) exitCode = code;
  }
  return exitCode;
}

if (import.meta.main) {
  process.exit(main());
}
