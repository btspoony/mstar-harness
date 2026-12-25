import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { accessSync, chmodSync, constants, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join } from "node:path";
import { cliEnv, runCli, type RunResult } from "./harness";
import { expectUsageDiagnostic } from "./support/cli-assertions";

interface CommandEnvelope {
  command: string;
  status: "ok" | "refused" | "usage" | "error";
  code: string;
  exitCode: number;
  message?: string;
  data?: unknown;
  details?: unknown;
}

const envelope = (result: RunResult) => JSON.parse(result.stdout) as CommandEnvelope;
const data = (result: RunResult) => {
  const value = envelope(result).data;
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("expected command envelope data object");
  return value as Record<string, unknown>;
};
const message = (result: RunResult) => envelope(result).message ?? "";
const prompt = (result: RunResult) => data(result).prompt as string;

function violationCodes(result: RunResult): string[] {
  const details = envelope(result).details;
  if (!details || typeof details !== "object") return [];
  const value = details as { violations?: unknown; results?: unknown };
  if (Array.isArray(value.violations)) return value.violations.map((item) => (item as { code: string }).code);
  if (!Array.isArray(value.results)) return [];
  return value.results.flatMap((row) =>
    row && typeof row === "object" && Array.isArray((row as { violations?: unknown }).violations)
      ? ((row as { violations: Array<{ code: string }> }).violations).map((item) => item.code)
      : [],
  );
}

function withTempDir(fn: (dir: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), "mstar-prreview-t3-"));
  try { fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}

const git = (args: string[], cwd: string) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
const realGit = () => execFileSync("which", ["git"], { encoding: "utf8" }).trim();

function initTestRepo(root: string, opts: { remote?: string } = {}): void {
  mkdirSync(root, { recursive: true });
  git(["init", "-q", "-b", "main"], root);
  git(["config", "user.email", "t@t.io"], root);
  git(["config", "user.name", "T"], root);
  git(["config", "commit.gpgsign", "false"], root);
  if (opts.remote !== undefined) git(["remote", "add", "origin", opts.remote], root);
}

function repoWithAddedLines(root: string, lines: number): void {
  initTestRepo(root);
  writeFileSync(join(root, "a.txt"), "base\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base"], root);
  if (lines > 0) {
    writeFileSync(join(root, "big.txt"), `${Array.from({ length: lines }, (_, i) => `line-${i}`).join("\n")}\n`);
    git(["add", "-A"], root);
    git(["commit", "-q", "-m", "bulk"], root);
  }
}

function createRemoteFixture(dir: string, branch = "feature", ref = branch, narrowFetch = false) {
  const gitBin = realGit();
  const g = (args: string[], cwd: string) => execFileSync(gitBin, args, { cwd, encoding: "utf8" }).trim();
  const seed = join(dir, "seed");
  initTestRepo(seed);
  writeFileSync(join(seed, "a.txt"), "base\n");
  g(["add", "-A"], seed);
  g(["commit", "-q", "-m", "base"], seed);
  const remote = join(dir, "remote.git");
  g(["init", "--bare", "-b", "main", remote], seed);
  g(["remote", "add", "origin", remote], seed);
  g(["push", "-q", "origin", "HEAD:refs/heads/main"], seed);
  g(["checkout", "-q", "-b", branch], seed);
  writeFileSync(join(seed, "feat.txt"), "feat\n");
  g(["add", "-A"], seed);
  g(["commit", "-q", "-m", `${branch} work`], seed);
  g(["push", "-q", "origin", ref], seed);

  const clone = join(dir, "clone");
  initTestRepo(clone, { remote });
  if (narrowFetch) g(["config", "remote.origin.fetch", "+refs/heads/feature:refs/remotes/origin/feature"], clone);
  g(["fetch", "-q", "origin"], clone);
  return { clone, g, gitBin };
}

function gitFailShim(dir: string, subcmd: string, stderr: string): Record<string, string> {
  const fakeBin = join(dir, "fakebin");
  mkdirSync(fakeBin, { recursive: true });
  const fakeGit = join(fakeBin, "git");
  writeFileSync(fakeGit, `#!/bin/sh\nif [ "$1" = "${subcmd}" ]; then\n  echo "${stderr}" >&2\n  exit 128\nfi\nexec "${realGit()}" "$@"\n`);
  chmodSync(fakeGit, 0o755);
  return { ...cliEnv(), PATH: `${fakeBin}:${cliEnv().PATH ?? ""}` };
}

function commitModeFixture(dir: string): { repo: string; wtPath: string; sha: string } {
  const repo = join(dir, "repo");
  repoWithAddedLines(repo, 10);
  const sha = git(["rev-parse", "HEAD"], repo);
  const wtPath = join(dir, "rev-wt");
  const setup = runCli(["review", "prepare", "--commit", sha, "--path", wtPath], { cwd: repo });
  if (setup.exitCode !== 0) throw new Error(`fixture setup failed: ${setup.stderr}`);
  return { repo, wtPath, sha };
}

const ghlessPaths: string[] = [];
function ghlessPath(): string {
  const dir = mkdtempSync(join(tmpdir(), "ghless-path-"));
  ghlessPaths.push(dir);
  for (const prefix of (process.env.PATH ?? "").split(delimiter)) {
    if (!prefix) continue;
    const candidate = join(prefix, "git");
    try {
      accessSync(candidate, constants.X_OK);
      symlinkSync(candidate, join(dir, "git"));
      break;
    } catch {}
  }
  return dir;
}

describe("mstar lint --type finding", () => {
  const validDoc = [
    "# Findings", "", "### [BUG-01] Broken boundary check", "",
    "- **Evidence**: `src/x.ts:12` - what is there", "- **Impact**: why it matters",
    "- **Effort**: S", "- **Risk**: HIGH", "- **Confidence**: HIGH (read the code)",
    "- **Merge class**: must-fix", "",
  ].join("\n");

  test.each([
    { name: "well-formed PR finding doc", content: validDoc, exitCode: 0, codes: [] },
    {
      name: "bad category and missing Merge class",
      content: "### [NOPE-01] Bad\n\n- **Evidence**: `src/x.ts:12` - e\n- **Impact**: i\n- **Effort**: S\n- **Risk**: HIGH\n- **Confidence**: HIGH\n",
      exitCode: 1,
      codes: ["prreview.finding.invalid-category", "prreview.finding.missing-merge-class"],
    },
    {
      name: "Merge class placement violation",
      content: "### [BUG-02] Order\n\n- **Evidence**: `src/y.ts:30` - e\n- **Impact**: i\n- **Effort**: M\n- **Risk**: MED\n- **Merge class**: nit\n- **Confidence**: HIGH\n",
      exitCode: 1,
      codes: ["prreview.finding.merge-class-placement"],
    },
  ])("$name → exit $exitCode", ({ content, exitCode, codes }) => {
    withTempDir((dir) => {
      const file = join(dir, "findings.md");
      writeFileSync(file, content);
      const result = runCli(["lint", "--type", "finding", "--pr-variant", file, "--profile", "mstar"]);
      expect(result.exitCode).toBe(exitCode);
      if (exitCode === 0) expect(envelope(result)).toMatchObject({ command: "lint", status: "ok", code: "lint.ok" });
      else expect(violationCodes(result)).toEqual(expect.arrayContaining(codes));
    });
  });

  test("missing target and unknown --type exit 2 as usage", () => {
    const noTarget = runCli(["lint", "--type", "finding", "--profile", "mstar"]);
    expect(noTarget.exitCode).toBe(2);
    expect(envelope(noTarget)).toMatchObject({ command: "lint", status: "usage", code: "usage" });
    withTempDir((dir) => {
      const file = join(dir, "findings.md");
      writeFileSync(file, validDoc);
      const badType = runCli(["lint", "--type", "nope", file]);
      expect(badType.exitCode).toBe(2);
      expect(envelope(badType)).toMatchObject({ command: "lint", status: "usage", code: "usage" });
    });
  });
});

describe("mstar review seat-prompt", () => {
  test("renders stage/tier/diff/folded prompts and rejects invalid CLI flags", () => {
    const ok = runCli(["review", "seat-prompt", "--stage", "2", "--domain", "backend", "--seat", "7", "--worktree", "/abs/wt", "--diff-file", "/abs/x.diff", "--collect-folded", "--recon", "lang: TypeScript"]);
    expect(ok.exitCode).toBe(0);
    expect(prompt(ok)).toContain("Collect wave folded");
    expect(prompt(ok)).toContain("Read the pinned diff snapshot FIRST");
    expect(prompt(ok)).toContain("- lang: TypeScript");
    expect(prompt(ok)).toContain("`backend-7`");

    const foldedS1 = runCli(["review", "seat-prompt", "--stage", "1", "--domain", "b", "--seat", "7", "--worktree", "/abs/wt", "--diff-file", "/abs/x.diff", "--collect-folded"]);
    expect(foldedS1.exitCode).toBe(2);
    expect(expectUsageDiagnostic(foldedS1, "stage").details?.diagnostics?.[0]).toMatchObject({ path: "stage", code: "not_allowed", expected: '"2"', received: '"1"' });

    const badStage = runCli(["review", "seat-prompt", "--stage", "3", "--domain", "d", "--seat", "s", "--worktree", "/w"]);
    expect(badStage.exitCode).toBe(2);
    expect(expectUsageDiagnostic(badStage, "stage").details?.diagnostics).toEqual(expect.arrayContaining([expect.objectContaining({ path: "stage", expected: '"1" | "2"', received: '"3"' })]));

    const badTier = runCli(["review", "seat-prompt", "--stage", "1", "--domain", "d", "--seat", "s", "--worktree", "/w", "--tier", "nope"]);
    expect(badTier.exitCode).toBe(2);
    expect(message(badTier)).toContain("--tier must be quick | default | deep");

    const missing = runCli(["review", "seat-prompt"]);
    expect(missing.exitCode).toBe(2);
    expect(envelope(missing)).toMatchObject({ status: "usage", code: "command.invalid-input" });
  }, { timeout: 30_000 });
});

describe("mstar review size", () => {
  test("computes git diff size, honors --largest-file-total, reads --head tree on renames, and counts +/- lines via numstat", () => {
    withTempDir((dir) => {
      const repo = join(dir, "repo");
      repoWithAddedLines(repo, 150);
      const small = runCli(["review", "size", "--base", "HEAD~1", "--head", "HEAD"], { cwd: repo });
      expect(small.exitCode).toBe(0);
      expect(data(small)).toMatchObject({ band: "small", collectSeats: 2, adviseSplit: false, tier: "default", changedLines: 150 });

      const watch = runCli(["review", "size", "--base", "HEAD~1", "--head", "HEAD", "--largest-file-total", "1500"], { cwd: repo });
      expect(watch.exitCode).toBe(0);
      expect(data(watch)).toMatchObject({ band: "small", fileDecomposeAdvice: true, tier: "default" });

      const renamed = join(dir, "renamed");
      initTestRepo(renamed);
      writeFileSync(join(renamed, "a.txt"), "base\n");
      git(["add", "-A"], renamed);
      git(["commit", "-q", "-m", "base"], renamed);
      git(["checkout", "-q", "-b", "feature"], renamed);
      writeFileSync(join(renamed, "big.js"), `${Array.from({ length: 1500 }, (_, i) => `line-${i}`).join("\n")}\n`);
      git(["add", "-A"], renamed);
      git(["commit", "-q", "-m", "add big.js"], renamed);
      git(["mv", "big.js", "renamed-big.js"], renamed);
      git(["commit", "-q", "-m", "rename big.js"], renamed);
      git(["checkout", "-q", "-b", "elsewhere"], renamed);
      writeFileSync(join(renamed, "other.txt"), "unrelated\n");
      git(["add", "-A"], renamed);
      git(["commit", "-q", "-m", "unrelated"], renamed);
      expect(data(runCli(["review", "size", "--base", "main", "--head", "feature"], { cwd: renamed }))).toMatchObject({ fileDecomposeAdvice: true });

      const trickyRepo = join(dir, "tricky");
      initTestRepo(trickyRepo);
      writeFileSync(join(trickyRepo, "a.txt"), "base\n");
      git(["add", "-A"], trickyRepo);
      git(["commit", "-q", "-m", "base"], trickyRepo);
      const tricky = [...Array.from({ length: 40 }, (_, i) => `++plus-${i}`), ...Array.from({ length: 40 }, (_, i) => `--minus-${i}`), ...Array(20).fill("")];
      writeFileSync(join(trickyRepo, "tricky.txt"), `${tricky.join("\n")}\n`);
      git(["add", "-A"], trickyRepo);
      git(["commit", "-q", "-m", "tricky"], trickyRepo);
      expect(data(runCli(["review", "size", "--base", "HEAD~1", "--head", "HEAD"], { cwd: trickyRepo }))).toMatchObject({ changedLines: 100, band: "small" });
    });
  }, { timeout: 30_000 });
});

describe("mstar review prepare & cleanup — hermetic git journeys", () => {
  test("commit mode creates detached worktree, sidecar, snapshot (>1 MiB buffer), default sibling root, and cleans up", () => {
    withTempDir((dir) => {
      const repo = join(dir, "repo");
      repoWithAddedLines(repo, 10);
      const sha = git(["rev-parse", "HEAD"], repo);
      const shortSha = git(["rev-parse", "--short", sha], repo);
      const wtPath = join(dir, "rev-wt");

      const prepared = runCli(["review", "prepare", "--commit", sha, "--path", wtPath], { cwd: repo });
      expect(prepared.exitCode).toBe(0);
      const diffFile = join(dir, ".rev-wt.prreview.diff");
      const sidecarFile = join(dir, ".rev-wt.prreview.json");
      expect(data(prepared)).toMatchObject({ worktreePath: wtPath, reviewBranch: null, diffFile });
      expect(String(data(prepared).diffCmd)).toContain(`git show ${sha}`);
      const content = readFileSync(diffFile, "utf8");
      expect(content.startsWith(`# Review package: ${sha}^ (single commit)\n\n## Commits\n${shortSha} bulk`)).toBe(true);
      expect(content).toContain("## Files changed");
      expect(content).toContain("## Diff");
      expect(JSON.parse(readFileSync(sidecarFile, "utf8"))).toMatchObject({ reviewBranch: "", reportSaved: false, diffFile });

      expect(runCli(["review", "cleanup", "--path", wtPath, "--branch", ""], { cwd: repo }).exitCode).toBe(1);
      expect(runCli(["review", "cleanup", "--path", wtPath, "--branch", "someone-else", "--report-saved"], { cwd: repo }).exitCode).toBe(1);
      expect(existsSync(wtPath)).toBe(true);

      const cleaned = runCli(["review", "cleanup", "--path", wtPath, "--branch", "", "--report-saved"], { cwd: repo });
      expect(cleaned.exitCode).toBe(0);
      expect(existsSync(wtPath)).toBe(false);
      expect(existsSync(sidecarFile)).toBe(false);
      expect(existsSync(diffFile)).toBe(false);

      const def = runCli(["review", "prepare", "--commit", sha], { cwd: repo });
      expect(def.exitCode).toBe(0);
      const defWt = String(data(def).worktreePath);
      expect(defWt.startsWith(join(dirname(realpathSync(repo)), `${basename(repo)}.worktrees`, "review-"))).toBe(true);
      expect(defWt.endsWith(`-${sha.slice(0, 8)}`)).toBe(true);
      expect(git(["status", "--porcelain"], repo)).toBe("");
      expect(runCli(["review", "cleanup", "--path", defWt, "--branch", "", "--report-saved"], { cwd: repo }).exitCode).toBe(0);
      expect(existsSync(defWt)).toBe(false);

      const bigRepo = join(dir, "big");
      initTestRepo(bigRepo);
      writeFileSync(join(bigRepo, "a.txt"), "base\n");
      git(["add", "-A"], bigRepo);
      git(["commit", "-q", "-m", "base"], bigRepo);
      writeFileSync(join(bigRepo, "big.txt"), `${Array.from({ length: 120_000 }, (_, i) => `line-${i}`).join("\n")}\n`);
      git(["add", "-A"], bigRepo);
      git(["commit", "-q", "-m", "bulk"], bigRepo);
      const bigSha = git(["rev-parse", "HEAD"], bigRepo);
      const bigWt = join(dir, "big-wt");
      expect(runCli(["review", "prepare", "--commit", bigSha, "--path", bigWt], { cwd: bigRepo }).exitCode).toBe(0);
      expect(readFileSync(join(dir, ".big-wt.prreview.diff"), "utf8")).toContain("+line-119999");
    });
  }, { timeout: 30_000 });

  test("working-tree, --diff, usage errors, missing ref, non-repo, empty changeset, and probe failure", () => {
    withTempDir((dir) => {
      const nonRepo = runCli(["review", "prepare", "--branch", "main"], { cwd: dir });
      expect(nonRepo.exitCode).toBe(1);
      expect(envelope(nonRepo)).toMatchObject({ status: "refused", code: "prreview.setup.not-a-repository" });

      const repo = join(dir, "repo");
      repoWithAddedLines(repo, 3);
      expect(runCli(["review", "prepare"], { cwd: repo }).exitCode).toBe(2);
      expect(runCli(["review", "prepare", "--diff", "--working-tree"], { cwd: repo }).exitCode).toBe(2);

      const emptyWt = runCli(["review", "prepare", "--working-tree"], { cwd: repo });
      expect(emptyWt.exitCode).toBe(1);
      expect(message(emptyWt)).toContain("changeset is empty");

      writeFileSync(join(repo, "untracked.txt"), "untracked\n");
      const wt = runCli(["review", "prepare", "--working-tree"], { cwd: repo });
      expect(wt.exitCode).toBe(0);
      expect(data(wt)).toMatchObject({ worktreePath: realpathSync(repo), diffFile: null });
      expect(existsSync(join(dir, ".repo.prreview.diff"))).toBe(false);

      const diffMode = runCli(["review", "prepare", "--diff"], { cwd: repo });
      expect(diffMode.exitCode).toBe(0);
      expect(data(diffMode).diffFile).toBeNull();

      const badRef = runCli(["review", "prepare", "--commit", "0".repeat(40), "--path", join(dir, "bad-wt")], { cwd: repo });
      expect(badRef.exitCode).toBe(1);
      expect(envelope(badRef)).toMatchObject({ status: "refused", code: "prreview.preflight.refs-unresolved" });

      git(["commit", "-q", "--allow-empty", "-m", "empty"], repo);
      const emptySha = git(["rev-parse", "HEAD"], repo);
      const emptyWtPath = join(dir, "empty-wt");
      expect(runCli(["review", "prepare", "--commit", emptySha, "--path", emptyWtPath], { cwd: repo }).exitCode).toBe(1);
      expect(existsSync(emptyWtPath)).toBe(false);

      const realSha = git(["rev-parse", "HEAD~1"], repo);
      const probeEnv = gitFailShim(dir, "diff", "fatal: simulated probe failure");
      const probeWt = join(dir, "probe-wt");
      const probed = runCli(["review", "prepare", "--commit", realSha, "--path", probeWt], { cwd: repo, env: probeEnv });
      expect(probed.exitCode).toBe(0);
      expect(existsSync(join(dir, ".probe-wt.prreview.diff"))).toBe(true);
    });
  }, { timeout: 30_000 });

  test("snapshot write/capture failures and foreign sidecar/snapshot pairs roll back without touching unowned files", () => {
    withTempDir((dir) => {
      const repo = join(dir, "repo");
      repoWithAddedLines(repo, 10);
      const sha = git(["rev-parse", "HEAD"], repo);
      const wtPath = join(dir, "rev-wt");
      const sidecarPath = join(dir, ".rev-wt.prreview.json");
      const snapshotPath = join(dir, ".rev-wt.prreview.diff");

      mkdirSync(snapshotPath);
      expect(runCli(["review", "prepare", "--commit", sha, "--path", wtPath], { cwd: repo }).exitCode).toBe(1);
      expect(existsSync(wtPath)).toBe(false);
      expect(existsSync(sidecarPath)).toBe(false);
      expect(existsSync(snapshotPath)).toBe(true);
      rmSync(snapshotPath, { recursive: true, force: true });

      const captureEnv = gitFailShim(dir, "show", "fatal: simulated capture failure");
      expect(runCli(["review", "prepare", "--commit", sha, "--path", wtPath], { cwd: repo, env: captureEnv }).exitCode).toBe(1);
      expect(existsSync(wtPath)).toBe(false);
      expect(existsSync(sidecarPath)).toBe(false);

      const preExisting = "pre-existing contents\n";
      writeFileSync(snapshotPath, preExisting);
      expect(runCli(["review", "prepare", "--commit", sha, "--path", wtPath], { cwd: repo, env: captureEnv }).exitCode).toBe(1);
      expect(readFileSync(snapshotPath, "utf8")).toBe(preExisting);

      const crafted = "# Review package: deadbeef..cafebabe\n\n## Commits\nabc1234 x\n## Files changed\n a.txt | 1 +\n## Diff\ndiff --git a/a.txt b/a.txt\n";
      writeFileSync(snapshotPath, crafted);
      expect(runCli(["review", "prepare", "--commit", sha, "--path", wtPath], { cwd: repo }).exitCode).toBe(1);
      expect(existsSync(wtPath)).toBe(false);
      expect(existsSync(sidecarPath)).toBe(false);
      expect(readFileSync(snapshotPath, "utf8")).toBe(crafted);

      const sidecarText = JSON.stringify({ reviewBranch: "", worktreePath: wtPath, repoRoot: repo, reportSaved: false });
      writeFileSync(sidecarPath, sidecarText);
      expect(runCli(["review", "prepare", "--commit", sha, "--path", wtPath], { cwd: repo }).exitCode).toBe(1);
      expect(readFileSync(sidecarPath, "utf8")).toBe(sidecarText);
      expect(readFileSync(snapshotPath, "utf8")).toBe(crafted);
      rmSync(snapshotPath, { force: true });

      expect(runCli(["review", "prepare", "--commit", sha, "--path", wtPath], { cwd: repo }).exitCode).toBe(1);
      expect(readFileSync(sidecarPath, "utf8")).toBe(sidecarText);
      expect(runCli(["review", "cleanup", "--path", wtPath, "--branch", "", "--report-saved"], { cwd: repo }).exitCode).toBe(0);
      expect(existsSync(sidecarPath)).toBe(false);
      expect(runCli(["review", "prepare", "--commit", sha, "--path", wtPath], { cwd: repo }).exitCode).toBe(0);
      const written = JSON.parse(readFileSync(sidecarPath, "utf8")) as Record<string, unknown>;
      expect(typeof written.diffFileIno).toBe("string");
      expect(typeof written.diffFileDev).toBe("number");
      expect(typeof written.diffFileMtimeMs).toBe("number");
    });
  }, { timeout: 30_000 });

  test("branch (narrow fetch) and pr modes write range-split snapshots", () => {
    withTempDir((dir) => {
      const branchCase = createRemoteFixture(join(dir, "branch"), "feature", "feature", true);
      expect(() => branchCase.g(["rev-parse", "--verify", "--quiet", "refs/remotes/origin/main"], branchCase.clone)).toThrow();
      const bWt = join(dir, "b-wt");
      expect(runCli(["review", "prepare", "--branch", "feature", "--path", bWt], { cwd: branchCase.clone }).exitCode).toBe(0);
      branchCase.g(["rev-parse", "--verify", "--quiet", "refs/remotes/origin/main"], branchCase.clone);
      const bDiff = readFileSync(join(dir, ".b-wt.prreview.diff"), "utf8");
      expect(bDiff.startsWith("# Review package: origin/main..origin/feature\n\n## Commits\n")).toBe(true);
      expect(bDiff).toContain("feat.txt");
      expect(bDiff).toContain("+feat");

      const prCase = createRemoteFixture(join(dir, "pr"), "pr-work", "HEAD:refs/pull/9/head");
      const mockBin = join(dir, "mockbin");
      mkdirSync(mockBin, { recursive: true });
      writeFileSync(join(mockBin, "gh"), '#!/bin/sh\nif [ "$1" = "pr" ] && [ "$2" = "view" ]; then printf \'main\'; exit 0; fi\nexit 1\n');
      chmodSync(join(mockBin, "gh"), 0o755);
      const pWt = join(dir, "p-wt");
      const prRes = runCli(["review", "prepare", "--pr", "9", "--path", pWt], { cwd: prCase.clone, env: { PATH: `${mockBin}:${process.env.PATH ?? ""}` } });
      expect(prRes.exitCode).toBe(0);
      const pDiff = readFileSync(join(dir, ".p-wt.prreview.diff"), "utf8");
      expect(pDiff.startsWith("# Review package: origin/main..")).toBe(true);
      expect(pDiff).toContain("pr-work work");
      expect(JSON.parse(readFileSync(join(dir, ".p-wt.prreview.json"), "utf8"))).toMatchObject({ reviewBranch: "pr-9" });
    });
  }, { timeout: 30_000 });

  test("cleanup enforces fd-bound snapshot ownership, escape guard, unowned dir, foreign worktree, foreign cwd, and stale sidecar", () => {
    withTempDir((dir) => {
      const c1 = commitModeFixture(join(dir, "dir-snap"));
      const snap1 = join(dir, "dir-snap", ".rev-wt.prreview.diff");
      rmSync(snap1, { force: true });
      mkdirSync(snap1);
      expect(runCli(["review", "cleanup", "--path", c1.wtPath, "--branch", "", "--report-saved"], { cwd: c1.repo }).exitCode).toBe(0);
      expect(existsSync(c1.wtPath)).toBe(false);
      expect(existsSync(join(dir, "dir-snap", ".rev-wt.prreview.json"))).toBe(false);
      expect(existsSync(snap1)).toBe(true);

      const c2 = commitModeFixture(join(dir, "escape"));
      const outside = join(dir, "escape", "outside", "victim.txt");
      mkdirSync(dirname(outside), { recursive: true });
      writeFileSync(outside, "do not delete\n");
      const sidecar2 = join(dir, "escape", ".rev-wt.prreview.json");
      const s2 = JSON.parse(readFileSync(sidecar2, "utf8")) as Record<string, unknown>;
      writeFileSync(sidecar2, JSON.stringify({ ...s2, diffFile: outside }));
      expect(runCli(["review", "cleanup", "--path", c2.wtPath, "--branch", "", "--report-saved"], { cwd: c2.repo }).exitCode).toBe(0);
      expect(existsSync(c2.wtPath)).toBe(false);
      expect(existsSync(sidecar2)).toBe(false);
      expect(existsSync(outside)).toBe(true);
      expect(readFileSync(outside, "utf8")).toBe("do not delete\n");
      expect(existsSync(join(dir, "escape", ".rev-wt.prreview.diff"))).toBe(false);

      const c3 = commitModeFixture(join(dir, "same-bytes"));
      const snap3 = join(dir, "same-bytes", ".rev-wt.prreview.diff");
      const orig3 = readFileSync(snap3, "utf8");
      rmSync(snap3, { force: true });
      writeFileSync(snap3, orig3);
      expect(runCli(["review", "cleanup", "--path", c3.wtPath, "--branch", "", "--report-saved"], { cwd: c3.repo }).exitCode).toBe(0);
      expect(existsSync(c3.wtPath)).toBe(false);
      expect(existsSync(join(dir, "same-bytes", ".rev-wt.prreview.json"))).toBe(false);
      expect(existsSync(snap3)).toBe(true);
      expect(readFileSync(snap3, "utf8")).toBe(orig3);

      const c4 = commitModeFixture(join(dir, "mtime"));
      const snap4 = join(dir, "mtime", ".rev-wt.prreview.diff");
      rmSync(snap4, { force: true });
      writeFileSync(snap4, "replacement\n");
      const st = lstatSync(snap4);
      const sidecar4 = join(dir, "mtime", ".rev-wt.prreview.json");
      const s4 = JSON.parse(readFileSync(sidecar4, "utf8")) as Record<string, unknown>;
      writeFileSync(sidecar4, JSON.stringify({ ...s4, diffFileIno: String(st.ino), diffFileDev: st.dev, diffFileMtimeMs: st.mtimeMs - 1000 }));
      expect(runCli(["review", "cleanup", "--path", c4.wtPath, "--branch", "", "--report-saved"], { cwd: c4.repo }).exitCode).toBe(0);
      expect(existsSync(c4.wtPath)).toBe(false);
      expect(existsSync(sidecar4)).toBe(false);
      expect(existsSync(snap4)).toBe(true);
      expect(readFileSync(snap4, "utf8")).toBe("replacement\n");

      const c5 = commitModeFixture(join(dir, "no-id"));
      const snap5 = join(dir, "no-id", ".rev-wt.prreview.diff");
      const orig5 = readFileSync(snap5, "utf8");
      const sidecar5 = join(dir, "no-id", ".rev-wt.prreview.json");
      const s5 = JSON.parse(readFileSync(sidecar5, "utf8")) as Record<string, unknown>;
      delete s5.diffFileIno;
      delete s5.diffFileDev;
      delete s5.diffFileMtimeMs;
      writeFileSync(sidecar5, JSON.stringify(s5));
      expect(runCli(["review", "cleanup", "--path", c5.wtPath, "--branch", "", "--report-saved"], { cwd: c5.repo }).exitCode).toBe(0);
      expect(existsSync(c5.wtPath)).toBe(false);
      expect(existsSync(sidecar5)).toBe(false);
      expect(existsSync(snap5)).toBe(true);
      expect(readFileSync(snap5, "utf8")).toBe(orig5);

      const foreignRepo = join(dir, "foreign", "repo");
      repoWithAddedLines(foreignRepo, 2);
      const handMade = join(dir, "foreign", "hand-made");
      git(["worktree", "add", handMade, "HEAD"], foreignRepo);
      const refused = runCli(["review", "cleanup", "--path", handMade, "--branch", "", "--report-saved"], { cwd: foreignRepo });
      expect(refused.exitCode).toBe(1);
      expect(message(refused)).toContain("sidecar");
      expect(existsSync(handMade)).toBe(true);

      const branchRepo = join(dir, "pr-clean", "repo");
      repoWithAddedLines(branchRepo, 10);
      git(["branch", "pr-777", "HEAD"], branchRepo);
      git(["branch", "keeper-a", "HEAD"], branchRepo);
      const prWt = join(dir, "pr-clean", "rev-wt");
      git(["worktree", "add", prWt, "HEAD"], branchRepo);
      writeFileSync(join(dir, "pr-clean", ".rev-wt.prreview.json"), JSON.stringify({
        reviewBranch: "pr-777", worktreePath: prWt, base: "origin/main", mergeBase: git(["rev-parse", "HEAD"], branchRepo),
        diffCmd: "git diff HEAD~1...HEAD", reportSaved: false, createdAt: new Date().toISOString(), repoRoot: realpathSync(branchRepo),
      }));
      const foreignCwd = join(dir, "elsewhere");
      mkdirSync(foreignCwd);
      expect(runCli(["review", "cleanup", "--path", prWt, "--branch", "pr-777", "--report-saved"], { cwd: foreignCwd }).exitCode).toBe(0);
      expect(git(["for-each-ref", "--format=%(refname:short)", "refs/heads"], branchRepo).split("\n").sort()).toEqual(["keeper-a", "main"]);
    });
  }, { timeout: 30_000 });
});

describe("mstar pr review post", () => {
  afterEach(() => { for (const dir of ghlessPaths.splice(0)) rmSync(dir, { recursive: true, force: true }); });

  function ghMockBinDir(dir: string): string {
    const bin = join(dir, "mockbin");
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, "gh"), [
      "#!/bin/sh",
      'if [ "$1" = "pr" ] && [ "$2" = "view" ]; then printf \'{"url":"https://github.com/own/repo/pull/9","headRefOid":"%s"}\' "$GH_MOCK_HEAD_SHA"; exit 0; fi',
      'case "$2" in *"/reviews?per_page="*) echo "$@" >> "$GH_MOCK_CALLS_FILE.gets"; printf \'[]\'; exit 0 ;; esac',
      'echo "$@" >> "$GH_MOCK_CALLS_FILE"',
      'if [ ! -f "$GH_MOCK_CALLS_FILE.payload-1" ]; then dd of="$GH_MOCK_CALLS_FILE.payload-1" 2>/dev/null; printf "%s" "${GH_MOCK_STDERR:-}" >&2; exit ${GH_MOCK_EXIT:-1}; fi',
      'dd of="$GH_MOCK_CALLS_FILE.payload-2" 2>/dev/null',
      "printf '%s' '{\"html_url\":\"https://example.invalid/review-9\"}'",
      "exit 0",
    ].join("\n"));
    chmodSync(join(bin, "gh"), 0o755);
    return bin;
  }

  test("surfaces missing gh, validates --pr / --body-file / --findings, and handles 422 fallback vs non-422", () => {
    withTempDir((dir) => {
      const body = join(dir, "body.md");
      writeFileSync(body, "## Summary\nall good\n");
      const findings = join(dir, "inline.json");
      writeFileSync(findings, JSON.stringify([{ path: "src/x.ts", line: 3, body: "off-by-one" }]));

      const missingGh = runCli(["pr", "review", "post", "--pr", "42", "--body-file", body, "--findings", findings], { env: { PATH: ghlessPath() } });
      expect(missingGh.exitCode).toBe(1);
      expect(envelope(missingGh).code).toBe("process.not-found");
      expect(message(missingGh)).toContain("executable not found in $PATH: gh");

      expect(runCli(["pr", "review", "post", "--pr", "4x2", "--body-file", body]).exitCode).toBe(2);
      expect(runCli(["pr", "review", "post", "--pr", "42", "--body-file", join(dir, "absent.md")]).exitCode).toBe(1);

      const broken = join(dir, "broken.json");
      writeFileSync(broken, "{nope");
      expect(runCli(["pr", "review", "post", "--pr", "42", "--body-file", body, "--findings", broken]).exitCode).toBe(1);

      const badLine = join(dir, "bad.json");
      writeFileSync(badLine, JSON.stringify([{ path: "a.ts", line: 0, body: "b" }]));
      expect(runCli(["pr", "review", "post", "--pr", "42", "--body-file", body, "--findings", badLine]).exitCode).toBe(2);

      const d422 = join(dir, "c422");
      mkdirSync(d422);
      const calls422 = join(d422, "calls.log");
      const r422 = runCli(["pr", "review", "post", "--pr", "9", "--body-file", body, "--findings", findings], {
        cwd: d422,
        env: { PATH: `${ghMockBinDir(d422)}:${process.env.PATH ?? ""}`, GH_MOCK_HEAD_SHA: "a".repeat(40), GH_MOCK_STDERR: "gh: HTTP 422: Unprocessable Entity", GH_MOCK_EXIT: "1", GH_MOCK_CALLS_FILE: calls422 },
      });
      expect(r422.exitCode).toBe(0);
      expect(readFileSync(calls422, "utf8").trim().split("\n")).toHaveLength(2);
      expect(readFileSync(`${calls422}.gets`, "utf8").trim().split("\n")).toHaveLength(1);
      expect((JSON.parse(readFileSync(`${calls422}.payload-1`, "utf8")) as { comments?: unknown[] }).comments).toHaveLength(1);
      const retryPayload = JSON.parse(readFileSync(`${calls422}.payload-2`, "utf8")) as { comments?: unknown[]; body?: string };
      expect(retryPayload.comments).toBeUndefined();
      expect(retryPayload.body).toContain("## Inline comments folded into this summary");
      expect(retryPayload.body).toContain("`src/x.ts:3`");

      const d500 = join(dir, "c500");
      mkdirSync(d500);
      const calls500 = join(d500, "calls.log");
      const r500 = runCli(["pr", "review", "post", "--pr", "9", "--body-file", body, "--findings", findings], {
        cwd: d500,
        env: { PATH: `${ghMockBinDir(d500)}:${process.env.PATH ?? ""}`, GH_MOCK_HEAD_SHA: "b".repeat(40), GH_MOCK_STDERR: "gh: HTTP 500: kaboom\n", GH_MOCK_EXIT: "1", GH_MOCK_CALLS_FILE: calls500 },
      });
      expect(r500.exitCode).toBe(1);
      expect(message(r500)).toContain("gh: HTTP 500: kaboom");
      expect(readFileSync(calls500, "utf8").trim().split("\n")).toHaveLength(1);
    });
  }, { timeout: 30_000 });
});
