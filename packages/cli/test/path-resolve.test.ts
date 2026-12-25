import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { runCli, type RunResult } from "./harness";

interface PathEnvelope {
  command: string;
  status: "ok" | "refused" | "usage" | "error";
  code: string;
  message?: string;
  recovery?: string;
  details?: Record<string, unknown>;
  data?: {
    startDir: string;
    harnessDir: string | null;
    specsDir: string | null;
    workflowDir: string;
    projectDir: string;
    knowledgeDir?: string | null;
    adrDir?: string | null;
    collaboration?: { repoKey: string; mode: string; dbPath: string } | { code: string; message: string };
    trackedHarness?: string | null;
    processHarness?: string | null;
    callerCheckoutRoot?: string | null;
    ok?: boolean;
    findings?: Array<{ path: string; expect?: string; code: string; severity: string; message: string }>;
    warnings?: Array<{ path: string; code: string; severity: string; message: string }>;
    checked?: Array<{ path: string; result?: boolean; kind?: "directory" | "file" }>;
  };
}

function envelope(result: RunResult): PathEnvelope {
  return JSON.parse(result.stdout) as PathEnvelope;
}

function data(result: RunResult): NonNullable<PathEnvelope["data"]> {
  const value = envelope(result).data;
  if (!value) throw new Error("expected path resolution data");
  return value;
}

function runResolve(args: string[], env?: Record<string, string | undefined>): RunResult {
  return runCli(["harness", "paths", ...args], env === undefined ? {} : { env });
}

function withRoot(fn: (root: string) => void): void {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mstar-path-resolve-")));
  try {
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function gitInit(root: string): void {
  execFileSync("git", ["init", "-q", "-b", "main", root], { stdio: "ignore" });
  execFileSync("git", ["-C", root, "-c", "user.email=f@f", "-c", "user.name=f", "commit", "-q", "--allow-empty", "-m", "init"], { stdio: "ignore" });
}

function gitRepo(root: string): void {
  execFileSync("git", ["init", "-q", root], { stdio: "ignore" });
  execFileSync("git", ["-C", root, "config", "user.email", "path-check-test@example.com"], { stdio: "ignore" });
  execFileSync("git", ["-C", root, "config", "user.name", "Path Check Test"], { stdio: "ignore" });
}

function commitIgnore(repo: string, content: string): void {
  writeFileSync(join(repo, ".gitignore"), content);
  execFileSync("git", ["-C", repo, "add", "-A"], { stdio: "ignore" });
  execFileSync("git", ["-C", repo, "commit", "-q", "-m", "ignore"], { stdio: "ignore" });
}

function addWorktree(root: string, repo: string): string {
  const worktree = join(root, "wt");
  execFileSync("git", ["-C", repo, "worktree", "add", "-q", "-b", "feat", worktree], { stdio: "ignore" });
  return worktree;
}

const TRACKED_RESULTS_IGNORE = [
  ".mstar/**",
  "!.mstar/specs/",
  "!.mstar/specs/**",
  "!.mstar/knowledge/",
  "!.mstar/knowledge/**",
  "!.mstar/adr/",
  "!.mstar/adr/**",
  "",
].join("\n");

function seedResultDirs(root: string, names: readonly string[]): void {
  for (const name of names) {
    const dir = join(root, ".mstar", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${name}.md`), `# ${name}\n`);
  }
}

describe("mstar harness paths — harness/specs dir resolution", () => {
  test("success returns structured harness, specs, workflow, notes, review, knowledge and adr dirs without creating .agents fallbacks", () => {
    withRoot((root) => {
      gitInit(root);
      seedResultDirs(root, ["specs"]);
      const result = runResolve([root]);
      expect(result.exitCode).toBe(0);
      expect(envelope(result)).toMatchObject({ command: "harness.paths", status: "ok" });
      expect(data(result)).toMatchObject({
        startDir: root,
        harnessDir: join(root, ".mstar"),
        specsDir: join(root, ".agents", "specs"),
        workflowDir: join(root, ".mstar", "workflows"),
        notesDir: join(root, ".mstar", "notes"),
        reviewDir: join(root, ".mstar", "reviews"),
        knowledgeDir: join(root, ".agents", "knowledge"),
        adrDir: join(root, ".agents", "adr"),
        controlRoot: root,
        controlHarnessDir: join(root, ".mstar"),
        linkedWorktree: false,
      });
      for (const fallback of ["specs", "knowledge", "adr"]) {
        expect(existsSync(join(root, ".agents", fallback))).toBe(false);
      }
    });
  });

  test("resolves upward from a nested start dir inside a git top-level (explicit [path] arg)", () => {
    withRoot((root) => {
      gitInit(root);
      mkdirSync(join(root, ".mstar"), { recursive: true });
      mkdirSync(join(root, "nested", "deep"), { recursive: true });
      const result = runResolve([join(root, "nested", "deep")]);
      expect(result.exitCode).toBe(0);
      expect(data(result).harnessDir).toBe(join(root, ".mstar"));
    });
  });

  test.each([
    { name: "harness only above the git top-level (global ~/.mstar collision) → exit 1", gitAt: "proj" as const },
    { name: "non-git start probes only itself — no walk-up to a parent harness", gitAt: null },
  ])("$name", ({ gitAt }) => {
    withRoot((root) => {
      if (gitAt !== null) gitInit(join(root, gitAt));
      mkdirSync(join(root, ".mstar"), { recursive: true });
      const target = gitAt !== null ? join(root, gitAt, "nested", "deep") : join(root, "nested", "deep");
      mkdirSync(target, { recursive: true });
      const result = runResolve([target]);
      expect(result.exitCode).toBe(1);
      expect(envelope(result).status).toBe("refused");
      expect(envelope(result).message).toContain("no harness dir");
    });
  });

  test("legacy .agents/ candidate is never adopted as the harness root", () => {
    withRoot((root) => {
      gitInit(root);
      mkdirSync(join(root, ".agents", "specs"), { recursive: true });
      writeFileSync(join(root, ".agents", "specs", "adr.md"), "# ADR\n");
      writeFileSync(join(root, ".agents", "status.json"), "{}");
      const result = runResolve([root]);
      expect(result.exitCode).toBe(1);
      expect(envelope(result).code).toBe("path.harness-not-found");
      expect(envelope(result).message).not.toContain("retired");
    });
  });

  test("specs falls through to docs/specs when {HARNESS_DIR}/specs is empty (empty-dir-as-absent)", () => {
    withRoot((root) => {
      gitInit(root);
      mkdirSync(join(root, ".mstar", "specs"), { recursive: true });
      mkdirSync(join(root, "docs", "specs"), { recursive: true });
      writeFileSync(join(root, "docs", "specs", "adr.md"), "# ADR\n");
      const result = runResolve([root]);
      expect(result.exitCode).toBe(0);
      expect(data(result).harnessDir).toBe(join(root, ".mstar"));
      expect(data(result).specsDir).toBe(join(root, "docs", "specs"));
    });
  });

  test("no harness anywhere → exit 1 with refusal envelope and bootstrap guidance", () => {
    withRoot((root) => {
      const result = runResolve([root]);
      expect(result.exitCode).toBe(1);
      expect(envelope(result).status).toBe("refused");
      expect(envelope(result).message).toContain("no harness dir");
    });
  });
});

describe("mstar harness paths — collaboration diagnostic", () => {
  test("path resolve discloses collaboration selection (main and linked) without creating a database", () => {
    const home = mkdtempSync(join(tmpdir(), "mstar-collab-home-"));
    try {
      withRoot((root) => {
        gitInit(root);
        execFileSync("git", ["-C", root, "remote", "add", "origin", "https://github.com/Acme/Repo.git"], { stdio: "ignore" });
        const emptyOrigin = join(root, "empty-origin.git");
        execFileSync("git", ["init", "-q", "--bare", emptyOrigin], { stdio: "ignore" });
        execFileSync("git", ["-C", root, "config", `url.${emptyOrigin}.insteadOf`, "https://github.com/Acme/Repo.git"], { stdio: "ignore" });
        mkdirSync(join(root, ".mstar"), { recursive: true });
        writeFileSync(join(root, ".mstarc"), "[collaboration]\nmode=mirror\n");
        const expected = {
          repoKey: "github.com/acme/repo",
          mode: "mirror",
          dbPath: join(home, ".mstar", "repos", "github.com", "acme", "repo", "collaboration.db"),
        };

        const fromMain = runResolve([root], { HOME: home });
        expect(fromMain.exitCode).toBe(0);
        expect(data(fromMain).collaboration).toEqual(expected);
        expect(existsSync(join(home, ".mstar"))).toBe(false);

        const worktree = addWorktree(root, root);
        const fromLinked = runResolve([worktree], { HOME: home });
        expect(fromLinked.exitCode).toBe(0);
        expect(data(fromLinked).linkedWorktree).toBe(true);
        expect(data(fromLinked).collaboration).toEqual(expected);
        expect(existsSync(join(home, ".mstar"))).toBe(false);

        writeFileSync(join(root, ".mstarc"), "[config]\nreview_dir=process/reviews\n");
        const withoutMode = runResolve([root], { HOME: home });
        expect(withoutMode.exitCode).toBe(0);
        expect(data(withoutMode).collaboration).toEqual({ ...expected, mode: "local" });
      });
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});

describe("mstar path check — verdict from Git state", () => {
  test("tracked results stay in the linked checkout, never the main worktree's root", () => {
    withRoot((root) => {
      gitRepo(root);
      commitIgnore(root, TRACKED_RESULTS_IGNORE);
      mkdirSync(join(root, ".mstar"), { recursive: true });
      const worktree = addWorktree(root, root);
      const result = runCli(["harness", "paths", "--check"], { cwd: worktree });
      expect(result.exitCode).toBe(0);
      expect(data(result).trackedHarness).toBe(join(realpathSync(worktree), ".mstar"));
      expect(data(result).specsDir).toBe(join(realpathSync(worktree), ".agents", "specs"));
      expect(data(result).knowledgeDir).toBe(join(realpathSync(worktree), ".agents", "knowledge"));
    });
  });

  test("an ignored .mstar/ layout and named probes exit 0 without legacy result warnings", () => {
    withRoot((root) => {
      gitRepo(root);
      writeFileSync(join(root, ".gitignore"), ".mstar/\n");
      seedResultDirs(root, ["specs", "plans"]);
      mkdirSync(join(root, "docs", "adr"), { recursive: true });
      writeFileSync(join(root, "docs", "adr", "0001.md"), "# adr\n");

      const rootCheck = runCli(["harness", "paths", "--check"], { cwd: root });
      expect(rootCheck.exitCode).toBe(0);
      expect(envelope(rootCheck)).toMatchObject({ command: "harness.paths", status: "ok", code: "harness.paths.ok" });
      expect(data(rootCheck)).toMatchObject({ ok: true, findings: [], warnings: [] });

      for (const target of [".mstar/plans", "docs/adr", ".mstar/specs/specs.md"]) {
        const probe = runCli(["harness", "paths", "--check", target], { cwd: root });
        expect(probe.exitCode).toBe(0);
        expect(envelope(probe).status).toBe("ok");
        expect(data(probe)).toMatchObject({ ok: true, warnings: [] });
      }
    });
  }, 30_000);

  test("a re-included result dir is clean with no warning (exit 0)", () => {
    withRoot((root) => {
      gitRepo(root);
      writeFileSync(join(root, ".gitignore"), TRACKED_RESULTS_IGNORE);
      seedResultDirs(root, ["specs", "knowledge", "adr"]);
      const result = runCli(["harness", "paths", "--check"], { cwd: root });
      expect(result.exitCode).toBe(0);
      expect(data(result)).toMatchObject({ ok: true, findings: [], warnings: [] });
      expect(data(result).checked?.some((target) => target.result === true)).toBe(true);
      expect(data(result).checked?.some((target) => target.result !== true)).toBe(true);
    });
  });

  test("outside any Git checkout the named probe refuses as path.unverifiable", () => {
    withRoot((root) => {
      mkdirSync(join(root, "docs", "adr"), { recursive: true });
      const result = runCli(["harness", "paths", "--check", "docs/adr"], { cwd: root });
      expect(result.exitCode).toBe(1);
      expect(envelope(result).code).toBe("path.unverifiable");
    });
  });

  test("linked checkout checks ignored state in control root, results in caller checkout, and refuses misplaced named paths", () => {
    withRoot((root) => {
      const control = join(root, "control");
      mkdirSync(control);
      gitRepo(control);
      commitIgnore(control, TRACKED_RESULTS_IGNORE);
      const worktree = addWorktree(root, control);
      seedResultDirs(control, ["specs"]);
      seedResultDirs(worktree, ["specs"]);
      mkdirSync(join(worktree, ".mstar", "plans"), { recursive: true });

      const clean = runCli(["harness", "paths", "--check"], { cwd: worktree });
      expect(clean.exitCode).toBe(0);
      expect(realpathSync(data(clean).trackedHarness!)).toBe(realpathSync(join(worktree, ".mstar")));
      expect(realpathSync(data(clean).processHarness!)).toBe(realpathSync(join(control, ".mstar")));
      expect(data(clean).checked?.find((entry) => basename(entry.path) === "store.db")?.kind).toBe("file");
      expect(data(clean).ok).toBe(true);

      const misplacedProcess = runCli(["harness", "paths", "--check", join(worktree, ".mstar", "plans")], { cwd: worktree });
      expect(misplacedProcess.exitCode).toBe(1);
      expect(envelope(misplacedProcess).code).toBe("path.process-outside-control");

      const misplacedResult = runCli(["harness", "paths", "--check", join(control, ".mstar", "specs")], { cwd: worktree });
      expect(misplacedResult.exitCode).toBe(1);
      expect(envelope(misplacedResult).code).toBe("path.result-outside-worktree");
    });
  }, 30_000);
});
