/**
 * why: guard scripts/comment-gate-select.sh directly so widening the selection
 * to hooks/src stays NUL-safe and never pulls generated hooks/*.mjs bundles
 * or non-code files into the comment ratchet.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, expect, test } from "bun:test";

const selectScript = resolve(import.meta.dir, "comment-gate-select.sh");

function git(repo: string, ...args: string[]): string {
  return execFileSync("git", ["-C", repo, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function commitAll(repo: string, message: string): string {
  git(repo, "add", "-A");
  git(
    repo,
    "-c",
    "user.name=Fixture",
    "-c",
    "user.email=fixture@example.invalid",
    "commit",
    "-q",
    "-m",
    message,
  );
  return git(repo, "rev-parse", "HEAD").trim();
}

function createFixtureRepo(): { repo: string; base: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), "comment-gate-select-"));
  const repo = join(dir, "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.name", "Fixture");
  git(repo, "config", "user.email", "fixture@example.invalid");
  writeFileSync(join(repo, "README.md"), "fixture\n");
  const base = commitAll(repo, "base");
  return {
    repo,
    base,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

function writeFiles(repo: string, files: readonly string[]): void {
  for (const relPath of files) {
    const absPath = join(repo, ...relPath.split("/"));
    mkdirSync(dirname(absPath), { recursive: true });
    writeFileSync(absPath, "export {};\n");
  }
}

describe("comment-gate-select.sh", () => {
  test("emits packages, scripts, and hooks/src code files as NUL-terminated records while excluding generated hook bundles and non-code files", () => {
    const fixture = createFixtureRepo();
    try {
      writeFiles(fixture.repo, [
        "packages/engine/mod.ts",
        "scripts/helper.sh",
        "hooks/src/foo.ts",
        "hooks/src/with space.ts",
        "hooks/foo.mjs",
        "hooks/src/notes.md",
        "packages/README.md",
        "scripts/notes.txt",
      ]);
      commitAll(fixture.repo, "changes");

      const raw = execFileSync("bash", [selectScript, fixture.base], {
        cwd: fixture.repo,
        encoding: "utf8",
      });
      expect(raw.endsWith("\0")).toBe(true);

      const records = raw.split("\0").filter((entry) => entry !== "");
      expect(records.sort()).toEqual([
        "hooks/src/foo.ts",
        "hooks/src/with space.ts",
        "packages/engine/mod.ts",
        "scripts/helper.sh",
      ]);
    } finally {
      fixture.cleanup();
    }
  });

  test("emits empty output when only generated hook bundles or non-code files change", () => {
    const fixture = createFixtureRepo();
    try {
      writeFiles(fixture.repo, [
        "hooks/generated.mjs",
        "hooks/src/README.md",
        "docs/guide.md",
      ]);
      commitAll(fixture.repo, "excluded only");

      const raw = execFileSync("bash", [selectScript, fixture.base], {
        cwd: fixture.repo,
        encoding: "utf8",
      });
      expect(raw).toBe("");
    } finally {
      fixture.cleanup();
    }
  });
});
