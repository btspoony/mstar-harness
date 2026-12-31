import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { executeCommand } from "../src/index.js";
import { invocation, lintCodes, lintFiles, lintFilesWithCode, realSpawn, runLintInRepo } from "./validation-lint.test-support.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeTempRepo(prefix: string): string {
  const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), prefix)));
  tempDirs.push(dir);
  git(dir, "init", "-q", "-b", "main");
  return dir;
}

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function writeText(repo: string, rel: string, content: string): void {
  const full = path.join(repo, rel);
  mkdirSync(path.dirname(full), { recursive: true });
  writeFileSync(full, content, "utf8");
}

function commitAll(repo: string, message: string): string {
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", message);
  return git(repo, "rev-parse", "HEAD");
}

function skillMd(slug: string, syncCommit: string, body: string): string {
  return [
    "---",
    `name: ${slug}`,
    `description: Project-local ${slug} skill.`,
    `sync_commit: "${syncCommit}"`,
    "covered_paths:",
    '  - "src/app.ts"',
    "---",
    "",
    `# ${slug}`,
    "",
    body,
    "",
  ].join("\n");
}

describe("lint --diff-base corpus scoping", () => {
  test("repo-skills reports changed skills only while structural index drift still blocks", async () => {
    const repo = makeTempRepo("mstar-diffbase-repo-skills-");
    writeText(repo, "src/app.ts", "export const value = 1;\n");
    const baseSha = commitAll(repo, "initial");

    writeText(repo, ".agents/skills/untouched-bad/SKILL.md", skillMd("untouched-bad", baseSha, "Broken [ref](./missing-untouched.md)."));
    writeText(repo, ".agents/skills/touched/SKILL.md", skillMd("touched", baseSha, "Clean body."));
    writeText(
      repo,
      "AGENTS.md",
      [
        "# Root",
        "",
        "<!-- mstar:repo-skills:start -->",
        "- [`touched`](.agents/skills/touched/SKILL.md) - Project-local touched skill.",
        "- [`untouched-bad`](.agents/skills/untouched-bad/SKILL.md) - Project-local untouched-bad skill.",
        "<!-- mstar:repo-skills:end -->",
        "",
      ].join("\n"),
    );
    commitAll(repo, "add skills");

    writeText(repo, ".agents/skills/touched/SKILL.md", skillMd("touched", baseSha, "Broken [ref](./missing-touched.md)."));
    commitAll(repo, "touch one skill");

    const touched = await runLintInRepo(repo, { type: "repo-skills", target: repo, diffBase: "HEAD~1" });
    expect(touched.status).toBe("refused");
    expect(lintCodes(touched)).toContain("repo-skills.broken-link");
    expect(lintFiles(touched)).toEqual([path.join(repo, ".agents/skills/touched/SKILL.md")]);
    expect(lintFilesWithCode(touched, "repo-skills.broken-link")).toEqual([path.join(repo, ".agents/skills/touched/SKILL.md")]);
    expect(JSON.stringify(touched.details)).not.toContain("missing-untouched.md");

    const whole = await runLintInRepo(repo, { type: "repo-skills", target: repo });
    expect(whole.status).toBe("refused");
    expect(JSON.stringify(whole.details)).toContain("missing-untouched.md");
  });

  test("repo-skills structural index drift still refuses under --diff-base when the diff touches only unrelated files", async () => {
    const repo = makeTempRepo("mstar-diffbase-repo-skills-drift-");
    writeText(repo, "src/app.ts", "export const value = 1;\n");
    const baseSha = commitAll(repo, "initial");
    writeText(repo, ".agents/skills/alpha/SKILL.md", skillMd("alpha", baseSha, "Clean body."));
    writeText(
      repo,
      "AGENTS.md",
      "# Root\n\n<!-- mstar:repo-skills:start -->\n- [`ghost`](.agents/skills/ghost/SKILL.md) - stale\n<!-- mstar:repo-skills:end -->\n",
    );
    commitAll(repo, "add skill and drifted index");
    writeText(repo, "README.md", "# Docs\n");
    commitAll(repo, "touch unrelated file");

    const result = await runLintInRepo(repo, { type: "repo-skills", target: repo, diffBase: "HEAD~1" });
    expect(result.status).toBe("refused");
    expect(lintCodes(result)).toContain("repo-skills.agents-index-drift");
    expect(lintFilesWithCode(result, "repo-skills.agents-index-drift")).toEqual([path.join(repo, "AGENTS.md")]);
  });

  test("decisions keeps unreadable and invalid precedent invariants blocking under --diff-base", async () => {
    const repo = makeTempRepo("mstar-diffbase-decisions-precedents-");
    writeText(repo, "README.md", "# Decisions\n");
    commitAll(repo, "initial");
    const seeded = await executeCommand("harness.init", { path: repo, decisions: true }, invocation(repo, realSpawn));
    expect(seeded.status).toBe("ok");
    commitAll(repo, "seed decisions");

    const precedentsDir = path.join(repo, ".agents/decisions/precedents");
    mkdirSync(path.join(precedentsDir, "2026-01-01-dir.md"), { recursive: true });
    const unreadable = path.join(precedentsDir, "2026-01-02-locked.md");
    writeText(repo, ".agents/decisions/precedents/2026-01-02-locked.md", '---\nkind: "precedent"\n---\n\n# Locked precedent\n');

    writeText(repo, "README.md", "# Decisions, unrelated edit\n");
    git(repo, "add", "README.md");
    git(repo, "commit", "-q", "-m", "touch unrelated file");

    const invalid = await runLintInRepo(repo, { type: "decisions", diffBase: "HEAD~1" });
    expect(invalid.status).toBe("refused");
    expect(lintCodes(invalid)).toContain("decisions.precedent-invalid");

    if (typeof process.getuid !== "function" || process.getuid() === 0) return;
    chmodSync(unreadable, 0o000);
    try {
      const result = await runLintInRepo(repo, { type: "decisions", diffBase: "HEAD~1" });
      expect(result.status).toBe("refused");
      expect(lintCodes(result)).toContain("decisions.precedent-invalid");
      expect(lintCodes(result)).toContain("decisions.precedent-unreadable");
      expect(lintFilesWithCode(result, "decisions.precedent-unreadable")).toEqual([unreadable]);
    } finally {
      chmodSync(unreadable, 0o644);
    }
  });

  test("decisions reports changed documents only while missing core files still block", async () => {
    const repo = makeTempRepo("mstar-diffbase-decisions-");
    writeText(repo, "README.md", "# Decisions\n");
    commitAll(repo, "initial");
    const seeded = await executeCommand("harness.init", { path: repo, decisions: true }, invocation(repo, realSpawn));
    expect(seeded.status).toBe("ok");
    commitAll(repo, "seed decisions");

    writeText(repo, ".agents/decisions/precedents/bad-name.md", '---\nkind: "precedent"\n---\n\n# Bad precedent\n');
    commitAll(repo, "add untouched bad precedent");

    const goalsPath = path.join(repo, ".agents/decisions/goals.md");
    writeText(repo, ".agents/decisions/goals.md", `${readFileSync(goalsPath, "utf8")}\n<!-- touched -->\n`);
    commitAll(repo, "touch goals");

    const scoped = await runLintInRepo(repo, { type: "decisions", diffBase: "HEAD~1" });
    expect(scoped.status).toBe("ok");
    expect(lintCodes(scoped)).toEqual([]);
    expect(JSON.stringify(scoped.status === "ok" ? scoped.data : scoped.details)).not.toContain("bad-name");

    const whole = await runLintInRepo(repo, { type: "decisions" });
    expect(whole.status).toBe("refused");
    expect(lintCodes(whole)).toContain("decisions.precedent-filename");

    writeText(repo, ".agents/decisions/precedents/bad-name.md", '---\nkind: "precedent"\n---\n\n# Bad precedent, edited\n');
    commitAll(repo, "touch bad precedent");
    const touched = await runLintInRepo(repo, { type: "decisions", diffBase: "HEAD~1" });
    expect(touched.status).toBe("refused");
    expect(lintCodes(touched)).toContain("decisions.precedent-filename");
    expect(lintFilesWithCode(touched, "decisions.precedent-filename")).toEqual([path.join(repo, ".agents/decisions/precedents/bad-name.md")]);

    rmSync(path.join(repo, ".agents/decisions/autonomy.md"));
    commitAll(repo, "delete core file");
    writeText(repo, "README.md", "# Decisions, updated\n");
    commitAll(repo, "touch unrelated file");
    const structural = await runLintInRepo(repo, { type: "decisions", diffBase: "HEAD~1" });
    expect(structural.status).toBe("refused");
    expect(lintCodes(structural)).toContain("decisions.file-missing");
  });
});
