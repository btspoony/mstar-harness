import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { evaluateHostWriteGate, type HostWriteGateDecision } from "../src/domains/run/index.js";

const roots: string[] = [];
let previousEnvLock: string | undefined;

beforeEach(() => {
  previousEnvLock = process.env.MSTAR_LOCKED_PATHS;
  delete process.env.MSTAR_LOCKED_PATHS;
});

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
  if (previousEnvLock === undefined) delete process.env.MSTAR_LOCKED_PATHS;
  else process.env.MSTAR_LOCKED_PATHS = previousEnvLock;
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args],
    { cwd, encoding: "utf8" },
  ).trim();
}

function makeBase(label: string): string {
  const base = realpathSync(mkdtempSync(join(tmpdir(), `mstar-host-write-gate-${label}-`)));
  roots.push(base);
  return base;
}

function initRepo(root: string): void {
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "locked.ts"), "const before = 1;\n");
  git(root, "init", "-q", "-b", "main");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "initial");
}

function refusalText(decision: HostWriteGateDecision): string {
  if (!decision.blocked) return "";
  return [
    decision.message,
    ...decision.violations.flatMap((violation) => [violation.message, violation.fix ?? ""]),
  ].join("\n");
}

describe("evaluateHostWriteGate tamper-lock scope resolution", () => {
  test("blocks a main-checkout locked path from a real linked git worktree checkout", async () => {
    const base = makeBase("linked-worktree");
    const main = join(base, "main");
    const linked = join(base, "linked");
    mkdirSync(main, { recursive: true });
    initRepo(main);
    mkdirSync(join(main, ".mstar"), { recursive: true });
    writeFileSync(
      join(main, ".mstar", "locked-paths.json"),
      JSON.stringify({ paths: ["src/locked.ts"], reason: "acceptance contract" }),
    );
    git(main, "worktree", "add", "-q", "-b", "linked-worktree", linked);
    expect(lstatSync(join(linked, ".git")).isFile()).toBe(true);

    const decision = await evaluateHostWriteGate({
      tool: "write",
      targets: [{ path: join(linked, "src", "locked.ts"), content: "const after = 2;\n" }],
    });
    expect(decision).toMatchObject({ blocked: true, code: "write.tamper-lock" });
    const text = refusalText(decision);
    expect(text).toContain("mstar verify unlock-tests");
    expect(text).toContain("src/locked.ts");
  });

  test("keeps the repository-root manifest authoritative when a nested manifest is empty", async () => {
    const root = join(makeBase("nested-manifest"), "repo");
    mkdirSync(root, { recursive: true });
    initRepo(root);
    mkdirSync(join(root, ".mstar"), { recursive: true });
    writeFileSync(
      join(root, ".mstar", "locked-paths.json"),
      JSON.stringify({ paths: ["tests/locked.ts"], reason: "root lock" }),
    );
    mkdirSync(join(root, "tests", ".mstar"), { recursive: true });
    writeFileSync(join(root, "tests", ".mstar", "locked-paths.json"), JSON.stringify({ paths: [] }));

    const decision = await evaluateHostWriteGate({
      tool: "write",
      targets: [{ path: join(root, "tests", "locked.ts"), content: "const bypass = true;\n" }],
    });
    expect(decision).toMatchObject({ blocked: true, code: "write.tamper-lock" });
    expect(refusalText(decision)).toContain("tests/locked.ts");
  });
});
