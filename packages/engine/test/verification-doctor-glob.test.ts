import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { bootstrapVerification, doctorVerification } from "../src/domains/run/verification.js";

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const ENGINE_RUN_BUNDLE = join(REPO_ROOT, "packages/engine/dist/domains/run/index.js");
const NODE_BIN = process.env.MSTAR_TEST_NODE_BIN ?? "node";
const TEMP_DIRS: string[] = [];

afterEach(() => {
  while (TEMP_DIRS.length > 0) rmSync(TEMP_DIRS.pop()!, { recursive: true, force: true });
});

function makeTempDir(label: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), `mstar-verify-doctor-glob-${label}-`)));
  TEMP_DIRS.push(dir);
  return dir;
}

function git(cwd: string, ...args: string[]): void {
  execFileSync(
    "git",
    ["-c", "user.email=test@example.com", "-c", "user.name=Test", "-c", "commit.gpgsign=false", ...args],
    { cwd, stdio: "ignore" },
  );
}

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

describe("verify doctor covered-path globs under the Node CLI", () => {
  test("accepts a matching src/**/*.ts covered_paths glob", () => {
    const root = makeTempDir("project");
    const home = makeTempDir("home");
    const harness = join(root, ".mstar");
    git(root, "init", "-q", "-b", "main");
    mkdirSync(join(root, "src", "nested"), { recursive: true });
    writeFileSync(join(root, "src", "nested", "app.ts"), "export const value = 1;\n");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "initial");
    const boot = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    setSkillCoveredPaths(join(boot.target_dir, "SKILL.md"), ["src/**/*.ts"]);

    const scriptPath = join(home, "run-doctor.mjs");
    writeFileSync(
      scriptPath,
      `import { doctorVerification } from ${JSON.stringify(pathToFileURL(ENGINE_RUN_BUNDLE).href)};\n` +
        `const result = doctorVerification({ harnessRoot: ${JSON.stringify(harness)}, projectDir: ${JSON.stringify(root)}, app: "demo-app" });\n` +
        `process.stdout.write(JSON.stringify(result));\n`,
      "utf8",
    );
    const env: Record<string, string | undefined> = { ...process.env, HOME: home, USERPROFILE: home };
    env.MSTAR_LEAF_SEAT = undefined;
    env.DSH_MSTAR_LEAF_SEAT = undefined;
    const proc = spawnSync(NODE_BIN, [scriptPath], { cwd: root, env, encoding: "utf8", timeout: 30_000 });
    expect(proc.stderr).toBe("");
    const stdout = proc.stdout ?? "";
    let result: { ok?: boolean; checks?: Array<{ id?: string; ok?: boolean; detail?: string }> };
    try {
      result = JSON.parse(stdout) as typeof result;
    } catch (error) {
      throw new Error(`expected JSON result on stdout: ${stdout}\n${String(error)}`);
    }
    expect(proc.status).toBe(0);
    expect(result.ok).toBe(true);
    const checks = result.checks ?? [];
    const covered = checks.find((check) => check.id === "covered-paths");
    expect(covered).toMatchObject({ id: "covered-paths", ok: true });
    expect(checks.some((check) => check.id === "covered-paths-missing" && check.ok === false)).toBe(false);
  });

  test("accepts brace alternatives in covered_paths globs", () => {
    const root = makeTempDir("project-brace");
    const harness = join(root, ".mstar");
    git(root, "init", "-q", "-b", "main");
    mkdirSync(join(root, "src", "nested"), { recursive: true });
    writeFileSync(join(root, "src", "nested", "app.ts"), "export const value = 1;\n");
    writeFileSync(join(root, "src", "nested", "view.tsx"), "export const View = () => null;\n");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "initial");
    const boot = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    setSkillCoveredPaths(join(boot.target_dir, "SKILL.md"), ["src/**/*.{ts,tsx}"]);
    const result = doctorVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    expect(result.ok).toBe(true);
    const checks = result.checks ?? [];
    expect(checks.find((check) => check.id === "covered-paths")).toMatchObject({ id: "covered-paths", ok: true });
  });

  test("preserves brace alternatives in the features/README.md covered-path column", () => {
    const root = makeTempDir("project-readme-brace");
    const harness = join(root, ".mstar");
    git(root, "init", "-q", "-b", "main");
    mkdirSync(join(root, "src", "only-tsx"), { recursive: true });
    writeFileSync(join(root, "src", "only-tsx", "widget.tsx"), "export const Widget = () => null;\n");
    git(root, "add", "-A");
    git(root, "commit", "-q", "-m", "initial");
    const boot = bootstrapVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    const readmePath = join(boot.target_dir, "features", "README.md");
    const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
    const writeReadme = (covered: string): void => {
      writeFileSync(
        readmePath,
        [
          "---",
          `sync_commit: ${head}`,
          "---",
          "",
          "# Demo App Verification Feature Map",
          "",
          "| Feature | Covered paths | Journey scenario | Probe command |",
          "| --- | --- | --- | --- |",
          `| TSX widget | \`${covered}\` | smoke | none |`,
          "",
        ].join("\n"),
        "utf8",
      );
    };
    writeReadme("src/only-tsx/*.{ts,tsx}");
    const positive = doctorVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    expect(positive.ok).toBe(true);
    expect(positive.checks.find((check) => check.id === "covered-paths")).toMatchObject({ id: "covered-paths", ok: true });
    writeReadme("src/only-tsx/*.{py,rs}");
    const negative = doctorVerification({ harnessRoot: harness, projectDir: root, app: "demo-app" });
    expect(negative.ok).toBe(false);
    const missing = negative.checks.find((check) => check.id === "covered-paths-missing");
    expect(missing?.ok).toBe(false);
    expect(missing?.detail).toContain("src/only-tsx/*.{py,rs}");
    expect(missing?.detail).not.toContain("src/only-tsx/*.{py, rs}");
  });
});
