import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { lintRepoSkills } from "../src/domains/lint/repo-skills.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function writeText(filePath: string, content: string): void {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, "utf8");
}

function repoWithSkill(): string {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-repo-skills-drift-")));
  tempDirs.push(root);
  git(root, "init", "-q", "-b", "main");
  writeText(path.join(root, "src", "app.ts"), "export const value = 1;\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "initial");
  const head = git(root, "rev-parse", "HEAD");
  writeText(
    path.join(root, ".agents", "skills", "alpha", "SKILL.md"),
    `---\nname: alpha\ndescription: Project-local alpha skill.\nsync_commit: "${head}"\n---\n\n# alpha\n`,
  );
  return root;
}

describe("repo-skills.agents-index-drift", () => {
  test("blocks with a violation and sync-agents recovery when the root AGENTS.md index drifts", () => {
    const root = repoWithSkill();
    writeText(
      path.join(root, "AGENTS.md"),
      [
        "# Root",
        "",
        "<!-- mstar:repo-skills:start -->",
        "- [`ghost`](.agents/skills/ghost/SKILL.md) - stale",
        "<!-- mstar:repo-skills:end -->",
        "",
      ].join("\n"),
    );
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "add drifted index");

    const result = lintRepoSkills(root);
    expect(result.ok).toBe(false);
    const driftViolations = result.rows.flatMap((row) => row.violations).filter((violation) => violation.code === "repo-skills.agents-index-drift");
    expect(driftViolations).toHaveLength(1);
    expect(driftViolations[0]?.message).toContain("missing: alpha");
    expect(driftViolations[0]?.message).toContain("stale: ghost");
    expect(driftViolations[0]?.fix).toBe("Run mstar harness sync-agents --apply to refresh the root AGENTS.md marker block.");
    expect(result.warnings.some((warning) => warning.code === "repo-skills.agents-index-drift")).toBe(false);
  });

  test("passes when the root AGENTS.md index matches .agents/skills", () => {
    const root = repoWithSkill();
    writeText(
      path.join(root, "AGENTS.md"),
      [
        "# Root",
        "",
        "<!-- mstar:repo-skills:start -->",
        "- [`alpha`](.agents/skills/alpha/SKILL.md) - Project-local alpha skill.",
        "<!-- mstar:repo-skills:end -->",
        "",
      ].join("\n"),
    );
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "add synced index");

    const result = lintRepoSkills(root);
    expect(result.ok).toBe(true);
    expect(result.rows.flatMap((row) => row.violations)).toEqual([]);
  });
});
