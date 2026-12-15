// see packages/omp/README.md
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveHarnessDir } from "@mstar-harness/engine/kernel";

const HARNESS_ENV = process.env.MSTAR_HARNESS_DIR;
const roots: string[] = [];

beforeAll(() => {
  delete process.env.MSTAR_HARNESS_DIR;
});

afterAll(() => {
  if (HARNESS_ENV !== undefined) process.env.MSTAR_HARNESS_DIR = HARNESS_ENV;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

interface Fixture {
  root: string;
  main: string;
  harness: string;
}

function git(args: readonly string[], cwd: string): void {
  execFileSync("git", args, { cwd, stdio: ["ignore", "ignore", "ignore"] });
}

function makeFixture(label: string): Fixture {
  const root = realpathSync(mkdtempSync(join(tmpdir(), `omp-s3-${label}-`)));
  roots.push(root);
  const main = join(root, "main");
  mkdirSync(main, { recursive: true });
  git(["init", "-q", "-b", "main"], main);
  writeFileSync(
    join(main, ".mstarc"),
    `[collaboration]\nmode=local\nrepo_id=omp-s3-${root.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`,
  );
  git(
    ["-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-qm", "init"],
    main,
  );
  const harness = join(main, ".mstar");
  mkdirSync(join(harness, "workflows"), { recursive: true });
  mkdirSync(join(harness, "projects", "_default"), { recursive: true });
  return { root, main, harness };
}

describe("execution-omp-harness-root — the fixed root is the Git main worktree's .mstar", () => {
  test("a linked worktree resolves the main checkout's .mstar, never its own", () => {
    const fixture = makeFixture("linked-worktree");
    const linked = join(fixture.root, "linked");
    git(["worktree", "add", "-q", "-b", "linked-branch", linked], fixture.main);
    try {
      expect(resolveHarnessDir(linked)).toBe(realpathSync(fixture.harness));
      mkdirSync(join(linked, ".mstar"), { recursive: true });
      expect(resolveHarnessDir(linked)).toBe(realpathSync(fixture.harness));
      expect(resolveHarnessDir(fixture.main)).toBe(realpathSync(fixture.harness));
    } finally {
      git(["worktree", "remove", "--force", linked], fixture.main);
    }
  });
});
