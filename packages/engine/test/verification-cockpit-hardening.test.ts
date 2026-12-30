import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseDocumentFrontmatter } from "../src/kernel/document-frontmatter.js";
import { bootstrapVerification, doctorVerification } from "../src/domains/run/verification.js";

const TEMP_DIRS: string[] = [];

function makeTempDir(label: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `mstar-verify-cockpit-${label}-`)));
  TEMP_DIRS.push(dir);
  return dir;
}

function writeText(filePath: string, content: string): string {
  mkdirSync(join(filePath, ".."), { recursive: true });
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

function git(cwd: string, ...args: string[]): void {
  execFileSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args], {
    cwd,
    stdio: "ignore",
  });
}

function initRepo(label: string): { root: string; harness: string; head: string } {
  const root = makeTempDir(label);
  const harness = join(root, ".mstar");
  git(root, "init", "-q", "-b", "main");
  writeText(join(root, "src", "app.ts"), "export const value = 1;\n");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "initial");
  const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  return { root, harness, head };
}

function readFrontmatter(filePath: string): { frontmatter: Record<string, unknown>; body: string } {
  const content = readFileSync(filePath, "utf8");
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(content);
  if (match === null) throw new Error(`Expected opening frontmatter in ${filePath}`);
  return {
    frontmatter: parseDocumentFrontmatter(match[1]!, filePath),
    body: content.slice(match[0].length),
  };
}

// see packages/engine/src/domains/run/verification-cockpit.ts - rewrite SKILL.md frontmatter covered_paths without assuming whether bootstrap already emits it.
function setSkillCoveredPaths(skillPath: string, paths: readonly string[]): void {
  const content = readFileSync(skillPath, "utf8");
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(content);
  if (match === null) throw new Error(`Expected opening frontmatter in ${skillPath}`);
  const lines = match[1]!.split("\n");
  const kept: string[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i]!.startsWith("covered_paths:")) {
      while (i + 1 < lines.length && /^[ \t]/.test(lines[i + 1]!)) i += 1;
      continue;
    }
    kept.push(lines[i]!);
  }
  kept.push("covered_paths:", ...paths.map((entry) => `  - "${entry}"`));
  writeFileSync(skillPath, `---\n${kept.join("\n")}\n---\n${content.slice(match[0].length)}`, "utf8");
}

afterEach(() => {
  while (TEMP_DIRS.length > 0) rmSync(TEMP_DIRS.pop()!, { recursive: true, force: true });
});

describe("verify doctor covered-path existence", () => {
  test("reports covered-paths-missing when a SKILL.md covered_paths entry does not exist on disk", () => {
    const { root, harness } = initRepo("doctor-skill-covered");
    const boot = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    const skillPath = join(boot.target_dir, "SKILL.md");
    setSkillCoveredPaths(skillPath, ["src/", "missing/skill-surface"]);

    const result = doctorVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    expect(result.ok).toBe(false);
    const missing = result.checks.find((check) => check.id === "covered-paths-missing");
    expect(missing).toBeDefined();
    expect(missing?.ok).toBe(false);
    expect(missing?.detail).toContain("missing/skill-surface");
    expect(result.warnings.some((warning) => warning.includes("missing/skill-surface"))).toBe(true);

    setSkillCoveredPaths(skillPath, ["src/"]);
    const healthy = doctorVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    expect(healthy.ok).toBe(true);
    expect(healthy.checks.some((check) => check.id === "covered-paths-missing" && !check.ok)).toBe(false);
  });

  test("reports covered-paths-missing when a features/README.md table path does not exist on disk", () => {
    const { root, harness, head } = initRepo("doctor-readme-covered");
    const boot = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    writeText(
      join(boot.target_dir, "features", "README.md"),
      [
        "---",
        `sync_commit: ${head}`,
        "---",
        "",
        "# Demo App Verification Feature Map",
        "",
        "| Feature | Covered paths | Journey scenario | Probe command |",
        "| --- | --- | --- | --- |",
        "| App shell | `src/` | smoke | none |",
        "| Ghost feature | `lib/ghost/` | ghost | none |",
        "",
      ].join("\n"),
    );

    const result = doctorVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    expect(result.ok).toBe(false);
    const missing = result.checks.find((check) => check.id === "covered-paths-missing");
    expect(missing).toBeDefined();
    expect(missing?.ok).toBe(false);
    expect(missing?.detail).toContain("lib/ghost");
  });

  test("passes the covered-paths check when every declared covered path exists", () => {
    const { root, harness } = initRepo("doctor-covered-ok");
    writeText(join(root, "lib", "feature.ts"), "export const feature = 1;\n");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "add feature");
    const boot = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    setSkillCoveredPaths(join(boot.target_dir, "SKILL.md"), ["src/", "lib/feature.ts"]);

    const result = doctorVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    expect(result.ok).toBe(true);
    expect(result.checks.find((check) => check.id === "covered-paths")?.ok).toBe(true);
    expect(result.checks.some((check) => check.id === "covered-paths-missing" && !check.ok)).toBe(false);
  });
});

describe("verify bootstrap SKILL.md frontmatter and repo-skills refresh", () => {
  test("generates SKILL.md frontmatter with kind verify and a non-empty starter covered_paths list", () => {
    const { root, harness } = initRepo("bootstrap-frontmatter");
    const boot = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    const { frontmatter } = readFrontmatter(join(boot.target_dir, "SKILL.md"));

    expect(frontmatter.kind).toBe("verify");
    expect(Array.isArray(frontmatter.covered_paths)).toBe(true);
    expect((frontmatter.covered_paths as unknown[]).length).toBeGreaterThan(0);

    const doctor = doctorVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    expect(doctor.ok).toBe(true);
    expect(doctor.checks.find((check) => check.id === "covered-paths")?.ok).toBe(true);
  });

  test("refreshes the AGENTS.md repo-skills index when the markers are present", () => {
    const { root, harness } = initRepo("bootstrap-repo-skills");
    const agentsPath = join(root, "AGENTS.md");
    writeText(
      agentsPath,
      [
        "# Demo Agents",
        "",
        "<!-- mstar:repo-skills:start -->",
        "<!-- mstar:repo-skills:end -->",
        "",
        "Keep this footer.",
        "",
      ].join("\n"),
    );

    const boot = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    expect(boot.skipped).toEqual([]);

    const agents = readFileSync(agentsPath, "utf8");
    expect(agents).toContain(".agents/skills/verify-demo-app/SKILL.md");
    expect(agents).toContain("Keep this footer.");
    expect(agents.split("<!-- mstar:repo-skills:start -->").length - 1).toBe(1);
    expect(agents.split("<!-- mstar:repo-skills:end -->").length - 1).toBe(1);

    bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "demo-app", force: true });
    const refreshed = readFileSync(agentsPath, "utf8");
    expect(refreshed.split(".agents/skills/verify-demo-app/SKILL.md").length - 1).toBe(1);
  });

  test("succeeds without AGENTS.md or repo-skills markers", () => {
    const plain = initRepo("bootstrap-no-agents");
    const boot = bootstrapVerification({ harnessRoot: plain.harness, projectDir: plain.root, app: "demo-app" });
    expect(boot.created).toHaveLength(2);
    expect(existsSync(join(plain.root, "AGENTS.md"))).toBe(false);

    const withAgents = initRepo("bootstrap-plain-agents");
    const agentsPath = join(withAgents.root, "AGENTS.md");
    const original = "# Plain Agents\n\nNo repo-skills markers here.\n";
    writeText(agentsPath, original);
    const second = bootstrapVerification({ harnessRoot: withAgents.harness, projectDir: withAgents.root, app: "demo-app" });
    expect(second.created).toHaveLength(2);
    expect(readFileSync(agentsPath, "utf8")).toBe(original);
  });
});
