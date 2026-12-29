/**
 * Engine sdd module — SDD loop state machine and workspace/task-brief/
 * review-package/execution-context helpers.
 *
 * Spec sources: skills/mstar-sdd/SKILL.md and references/file-handoffs.md,
 * sticky-implementer-session.md; ADR fixed-harness-root.
 */
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";
import { dirname, isAbsolute, join, relative } from "node:path";
import { ensureCollaborationAuthority } from "../src/domains/collaboration/collaboration-authority.js";
import { createExecutionWorkflow, readExecutionState } from "../src/domains/run/execution-store.js";
import { initializeStore, type StoreContext } from "../src/kernel/sqlite-runtime.js";
import type { WorkflowSnapshot } from "../src/domains/run/workflow.js";
import {
  SddScriptError,
  assertBaseSha,
  checkSddAction,
  implementerSessionStickyRules,
  readProgressLedger,
  resolveSddExecutionContext,
  reviewPackage,
  runInSddContext,
  sddWorkspace,
  taskBrief,
  taskReportExists,
  type ImplementerSessionLedger,
  type SddExecutionContext,
} from "../src/domains/run/sdd.js";
import { DocumentFrontmatterError, extractFrontmatterAndBody, parseDocumentFrontmatterEntries } from "../src/kernel/document-frontmatter.js";
import { validateDocumentFrontmatter } from "../src/kernel/document-schema.js";
import { planQualityBar } from "../src/kernel/plan-quality.js";
import { planFrontMatter } from "../src/plan-frontmatter.test-support.js";

const MSTAR_CONTROL_ROOT = "MSTAR_CONTROL_ROOT";
const MSTAR_HARNESS_DIR = "MSTAR_HARNESS_DIR";
const SDD_DIR = "SDD_DIR";
const AMBIENT_ENV_KEYS = [MSTAR_CONTROL_ROOT, MSTAR_HARNESS_DIR, SDD_DIR] as const;
const ambientEnvValues = new Map<string, string | undefined>(AMBIENT_ENV_KEYS.map((key) => [key, process.env[key]]));

beforeEach(() => {
  for (const key of AMBIENT_ENV_KEYS) delete process.env[key];
});
afterAll(() => {
  for (const [key, value] of ambientEnvValues) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

const SAMPLE_PLAN = join(import.meta.dir, "fixtures", "sample-plan.md");
const PLAN_ID = "20260907-sdd-execution-paths";
const ACTIVE_STARTED_AT = "2026-09-07T00:00:00.000Z";

const tmpRoot = (prefix: string): string => mkdtempSync(join(tmpdir(), prefix));
const git = (args: string[], cwd: string): string => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function withTmp<T>(prefix: string, fn: (root: string) => T | Promise<T>): T | Promise<T> {
  const root = tmpRoot(prefix);
  const cleanup = () => rmSync(root, { recursive: true, force: true });
  try {
    const out = fn(root);
    if (out instanceof Promise) return out.finally(cleanup);
    cleanup();
    return out;
  } catch (error) {
    cleanup();
    throw error;
  }
}

function withEnv(key: string, value: string | undefined, fn: () => void): void {
  const previous = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  try {
    fn();
  } finally {
    if (previous === undefined) delete process.env[key];
    else process.env[key] = previous;
  }
}

function gitFixture(root: string): { base: string; head: string } {
  git(["init", "-q"], root);
  git(["config", "user.email", "sdd-test@example.com"], root);
  git(["config", "user.name", "SDD Test"], root);
  writeFileSync(join(root, "file1.txt"), "line one\nline two\nline three\nline four\nline five\nline six\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base commit"], root);
  const base = git(["rev-parse", "HEAD"], root);
  writeFileSync(join(root, "file2.txt"), "new file\n");
  writeFileSync(join(root, "file1.txt"), "line one\nline two\nline three\nCHANGED line four\nline five\nline six\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "head commit"], root);
  return { base, head: git(["rev-parse", "HEAD"], root) };
}

function splitBrief(content: string): { header: Map<string, unknown>; body: string } {
  const { frontmatter, body } = extractFrontmatterAndBody(content);
  const header = new Map<string, unknown>();
  for (const [key, entry] of parseDocumentFrontmatterEntries(frontmatter, "brief")) header.set(key, entry.value);
  return { header, body };
}

function errOf(fn: () => unknown): SddScriptError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(SddScriptError);
    return e as SddScriptError;
  }
  throw new Error("expected SddScriptError, got no throw");
}

async function errOfAsync(fn: () => Promise<unknown>): Promise<SddScriptError> {
  try {
    await fn();
  } catch (e) {
    expect(e).toBeInstanceOf(SddScriptError);
    return e as SddScriptError;
  }
  throw new Error("expected SddScriptError, got no throw");
}

async function rejectionOf(fn: () => Promise<unknown>): Promise<Error & { code?: string; exitCode?: number }> {
  try {
    await fn();
  } catch (e) {
    expect(e).toBeInstanceOf(Error);
    return e as Error & { code?: string; exitCode?: number };
  }
  throw new Error("expected a refusal, got no throw");
}

describe("assertBaseSha", () => {
  test("rejects HEAD~1 and non-SHA refs", () => {
    const err = errOf(() => assertBaseSha("HEAD~1"));
    expect(err.exitCode).toBe(2);
    expect(err.message).toContain("HEAD~1");
    expect(err.message).toMatch(/Never use HEAD~1 as review BASE/i);
    for (const ref of ["HEAD", "HEAD^", "HEAD@{1}", "main", "feature/x", "v1.0", ""]) {
      expect(() => assertBaseSha(ref)).toThrow(SddScriptError);
    }
  });

  test("rejects nonexistent SHA and accepts existing full or prefix SHA", () => {
    withTmp("sdd-assert-", (root) => {
      const { base } = gitFixture(root);
      const err = errOf(() => assertBaseSha("0123456789abcdef0123456789abcdef01234567", { cwd: root }));
      expect(err.exitCode).toBe(2);
      expect(err.message).toMatch(/commit not found/);
      expect(() => assertBaseSha(base, { cwd: root })).not.toThrow();
      expect(() => assertBaseSha(base.slice(0, 8), { cwd: root })).not.toThrow();
    });
  });
});

describe("taskReportExists / readProgressLedger / implementerSessionStickyRules", () => {
  test("taskReportExists handles missing, empty, and non-empty report files", () => {
    withTmp("sdd-report-", (dir) => {
      expect(taskReportExists(dir, 1)).toBe(false);
      writeFileSync(join(dir, "task-1-report.md"), "");
      expect(taskReportExists(dir, 1)).toBe(false);
      writeFileSync(join(dir, "task-3-report.md"), "Status: DONE\n");
      expect(taskReportExists(dir, 3)).toBe(true);
      expect(taskReportExists(dir, 2)).toBe(false);
    });
  });

  test("readProgressLedger returns [] when missing and trimmed non-empty lines otherwise", () => {
    withTmp("sdd-ledger-", (dir) => {
      expect(readProgressLedger(dir)).toEqual([]);
      writeFileSync(join(dir, "progress.md"), "Task 1: complete (abc..def, review clean)\n\n## Minor (for plan QC)\n- nit\n");
      const ledger = readProgressLedger(dir);
      expect(ledger).toEqual(["Task 1: complete (abc..def, review clean)", "## Minor (for plan QC)", "- nit"]);
      expect(ledger.some((line) => line.startsWith("Task 1: complete"))).toBe(true);
    });
  });

  const stickyLedger = (overrides: Partial<ImplementerSessionLedger> = {}): ImplementerSessionLedger => ({
    plan_id: "test-plan",
    execute_as: "fullstack-dev",
    session_mode: "sticky",
    host: "omp",
    host_agent_id: "agent-123",
    working_branch: "feature/x",
    started_task: 1,
    last_task: 1,
    started_at: "2026-08-08T00:00:00Z",
    ...overrides,
  });

  test.each([
    ["fresh session", { session_mode: "fresh" as const }, 2, undefined, false, /fresh/],
    ["missing host_agent_id", { host_agent_id: undefined }, 2, undefined, false, /host_agent_id/],
    ["sticky with new task", {}, 2, undefined, true, /agent-123/],
    ["completed last_task", { last_task: 3 }, 3, undefined, false, /last_task/],
    ["micro-batch 4", {}, 2, 4, false, undefined],
    ["micro-batch 3", {}, 2, 3, true, undefined],
    ["micro-batch 1", {}, 2, 1, true, undefined],
  ] as const)("sticky rule: %s", (_label, overrides, nextTask, microBatchTasks, expectedResume, pattern) => {
    const result = implementerSessionStickyRules({ session: stickyLedger(overrides), nextTask, microBatchTasks });
    expect(result.resume).toBe(expectedResume);
    if (pattern !== undefined) expect(result.reason).toMatch(pattern);
  });
});

describe("sddWorkspace — SDD dir resolution", () => {
  test("creates {HARNESS_DIR}/sdd/<plan-id> without requiring status.json and ignores MSTAR_HARNESS_DIR/.mstarc harness_dir", () => {
    withTmp("sdd-ws-mstar-", (root) => {
      git(["init", "-q"], root);
      mkdirSync(join(root, ".mstar", "workflows", "wf-1"), { recursive: true });
      mkdirSync(join(root, ".custom-root"), { recursive: true });
      writeFileSync(join(root, ".mstarc"), "[config]\nharness_dir=.custom-root\n");
      withEnv(MSTAR_HARNESS_DIR, ".custom-root", () => {
        const dir = sddWorkspace("plan-1", { cwd: root });
        expect(dir).toBe(realpathSync(join(root, ".mstar", "sdd", "plan-1")));
        expect(statSync(dir).isDirectory()).toBe(true);
      });
    });
    withTmp("sdd-ws-legacy-", (control) => {
      git(["init", "-q"], control);
      mkdirSync(join(control, ".agents"));
      writeFileSync(join(control, ".agents", "status.json"), "{}");
      expect(sddWorkspace("plan-1", { cwd: control, controlRoot: control })).toBe(realpathSync(join(control, ".mstar", "sdd", "plan-1")));
    });
  });

  test("honors CONTROL_ROOT option / MSTAR_CONTROL_ROOT env and refuses non-directory CONTROL_ROOT", () => {
    withTmp("sdd-ws-control-", (control) => {
      withTmp("sdd-ws-elsewhere-", (elsewhere) => {
        mkdirSync(join(control, ".mstar"), { recursive: true });
        writeFileSync(join(control, ".mstar", "status.json"), "{}\n");
        const fromArg = sddWorkspace("plan-1", { cwd: elsewhere, controlRoot: control });
        expect(fromArg).toBe(realpathSync(join(control, ".mstar", "sdd", "plan-1")));
        withEnv(MSTAR_CONTROL_ROOT, control, () => {
          expect(sddWorkspace("plan-1", { cwd: elsewhere })).toBe(fromArg);
        });
      });
    });
    const err = errOf(() => sddWorkspace("plan-1", { controlRoot: "/definitely/not/a/dir-xyz" }));
    expect(err.exitCode).toBe(1);
    expect(err.message).toContain("is not a directory");
  });

  test("linked checkout resolves only main; stray/redirected/foreign linked assertions refuse", () => {
    withTmp("sdd-ws-main-", (main) => {
      withTmp("sdd-ws-parent-", (parent) => {
        gitFixture(main);
        const linked = join(parent, "linked");
        mkdirSync(dirname(linked), { recursive: true });
        git(["worktree", "add", "-q", linked, "-b", "feature/linked"], main);
        mkdirSync(join(linked, ".mstar"), { recursive: true });
        writeFileSync(join(linked, ".mstar", "status.json"), "{}\n");
        const auto = sddWorkspace("plan-1", { cwd: linked });
        const expected = realpathSync(join(main, ".mstar", "sdd", "plan-1"));
        expect(auto).toBe(expected);
        expect(sddWorkspace("plan-1", { cwd: linked, harnessDir: join(main, ".mstar") })).toBe(expected);
        expect(sddWorkspace("plan-1", { cwd: linked, controlRoot: main })).toBe(expected);
        expect(existsSync(join(linked, ".mstar", "sdd"))).toBe(false);

        const redirect = errOf(() => sddWorkspace("plan-1", { cwd: main, harnessDir: join(linked, "harness-redirect") }));
        expect(redirect.exitCode).toBe(1);
        expect(redirect.message).toContain(".mstar");
        expect(existsSync(join(linked, "harness-redirect"))).toBe(false);

        const foreign = errOf(() => sddWorkspace("plan-1", { cwd: linked, controlRoot: linked }));
        expect(foreign.exitCode).toBe(1);
        expect(foreign.message).toContain("main worktree");
      });
    });
  });

  test("opts.harnessDir mismatch refuses; hung git main discovery fails closed; non-Git cwd refuses", () => {
    withTmp("sdd-ws-override-", (control) => {
      git(["init", "-q"], control);
      expect(sddWorkspace("plan-1", { cwd: control, controlRoot: control, harnessDir: join(control, ".mstar") }))
        .toBe(realpathSync(join(control, ".mstar", "sdd", "plan-1")));
      const err = errOf(() => sddWorkspace("plan-2", { cwd: control, controlRoot: control, harnessDir: join(control, ".custom-root") }));
      expect(err.exitCode).toBe(1);
      expect(err.message).toContain(".mstar");
    });

    withTmp("sdd-ws-faildisc-", (root) => {
      gitFixture(root);
      const shim = join(root, "shim");
      mkdirSync(shim, { recursive: true });
      const fakeGit = join(shim, "git");
      writeFileSync(fakeGit, "#!/bin/sh\nsleep 30\nexit 0\n", { mode: 0o755 });
      chmodSync(fakeGit, 0o755);
      const previousPath = process.env.PATH;
      const previousTimeout = process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
      process.env.PATH = `${shim}:${previousPath ?? ""}`;
      process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = "300";
      try {
        const err = errOf(() => sddWorkspace("plan-1", { cwd: root }));
        expect(err.exitCode).toBe(1);
        expect(err.message).toContain("main worktree");
        expect(existsSync(join(root, ".mstar"))).toBe(false);
      } finally {
        if (previousPath === undefined) delete process.env.PATH;
        else process.env.PATH = previousPath;
        if (previousTimeout === undefined) delete process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
        else process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = previousTimeout;
      }
    });

    withTmp("sdd-fc-nongit-", (root) => {
      const err = errOf(() => sddWorkspace("parity-plan", { cwd: root }));
      expect(err.exitCode).toBe(1);
      expect(err.message).toContain("cannot verify the main worktree");
      expect(err.message).toContain("or: mstar sdd workspace parity-plan <main-repo-root>");
      expect(existsSync(join(root, ".mstar"))).toBe(false);
    });
  });

  test("a main checkout under a directory named 'worktrees' verifies as its own main", () => {
    withTmp("sdd-wt-", (parent) => {
      const root = join(parent, "worktrees", "proj");
      mkdirSync(root, { recursive: true });
      gitFixture(root);
      expect(sddWorkspace("parity-plan", { cwd: root })).toBe(realpathSync(join(root, ".mstar", "sdd", "parity-plan")));
    });
  });
});

describe("taskBrief — extraction and front matter", () => {
  const samplePlan = (dir: string): string => {
    const plan = join(dir, "sample-plan.md");
    writeFileSync(plan, planFrontMatter("sample-plan", readFileSync(SAMPLE_PLAN, "utf8")));
    return plan;
  };
  const writePlan = (dir: string, content: string): string => {
    const plan = join(dir, "plan.md");
    writeFileSync(plan, content);
    return plan;
  };

  test("extracts Task 2 and Task 10 ignoring fenced headings; handles default SDD_DIR", () => {
    withTmp("sdd-brief-", (out) => {
      const plan = samplePlan(out);
      const file = join(out, "task-2-brief.md");
      expect(taskBrief(plan, 2, file)).toBe(file);
      const { header, body } = splitBrief(readFileSync(file, "utf8"));
      expect(header.get("plan_id")).toBe("sample-plan");
      expect(header.get("task")).toBe(2);
      expect(body.slice(0, body.indexOf("\n"))).toBe("### Task 2: second task");
      expect(body).not.toContain("Task 1: first task");
      expect(body).not.toContain("hidden behind a fence");

      const task10 = join(out, "task-10-brief.md");
      taskBrief(plan, 10, task10);
      expect(splitBrief(readFileSync(task10, "utf8")).body).toContain("### Task 10: tenth task");

      const sddDir = join(out, "sdd", "sub");
      withEnv(SDD_DIR, sddDir, () => {
        const defaultOut = taskBrief(plan, 1);
        expect(defaultOut).toBe(join(sddDir, "task-1-brief.md"));
        expect(existsSync(defaultOut)).toBe(true);
      });
      withEnv(SDD_DIR, undefined, () => {
        const err = errOf(() => taskBrief(plan, 1));
        expect(err.exitCode).toBe(2);
        expect(err.message).toMatch(/set SDD_DIR or pass OUTFILE/);
      });
    });
  });

  test("refuses missing plan (exit 2), missing task (exit 3, no write/mkdir), and duplicate task number (exit 1)", () => {
    const missingPlan = errOf(() => taskBrief("/no/such/plan.md", 1, "/tmp/out.md"));
    expect(missingPlan.exitCode).toBe(2);
    expect(missingPlan.message).toContain("no such plan file");

    withTmp("sdd-brief-err-", (out) => {
      const file = join(out, "task-5-brief.md");
      const missingTask = errOf(() => taskBrief(SAMPLE_PLAN, 5, file));
      expect(missingTask.exitCode).toBe(3);
      expect(missingTask.message).toContain("task 5 not found");
      expect(existsSync(file)).toBe(false);

      const sddDir = join(out, "missing", "sdd");
      withEnv(SDD_DIR, sddDir, () => {
        expect(errOf(() => taskBrief(SAMPLE_PLAN, 5)).exitCode).toBe(3);
        expect(existsSync(sddDir)).toBe(false);
      });

      const dup = writePlan(out, planFrontMatter("duplicate-plan", "### Task 1: first\n\nSatisfies: AC-1\n\n### Task 1: second\n\nSatisfies: AC-2\n"));
      const dupOut = join(out, "task-1-brief.md");
      const dupErr = errOf(() => taskBrief(dup, 1, dupOut));
      expect(dupErr.exitCode).toBe(1);
      expect(dupErr.message).toContain('"Task 1: first"');
      expect(dupErr.message).toContain('"Task 1: second"');
      expect(dupErr.message).toContain("renumber");
      expect(existsSync(dupOut)).toBe(false);
    });
  });

  const BODY = [
    "### Task 1: first", "", "**Files:**", "- Create: `src/one.ts`", "", "Satisfies: GC-1", "",
    "### Task 2: second", "", "**Files:**", "- Create: `src/b.ts`", "- Modify: `src/a.ts` (only `taskBrief`)",
    "- Create: `src/b.ts`", "- Check: `not-a-file.md`", "", "Satisfies: GC-1, GC-2", "",
    "```text", "- Create: `other-task.ts`", "- Modify: `src/b.ts`", "```", "", "Body of task two.", "",
    "### Task 3: third", "", "Satisfies: GC-2", "", "No file entries in this task.", "",
  ].join("\n");

  test("extracts plan_id, task, files (deduped in order), goal_contract_revision, and satisfies; stops at next heading", () => {
    withTmp("sdd-brief-fm-", (dir) => {
      const plan = writePlan(dir, planFrontMatter("plan-brief-fixture", BODY));
      const file = join(dir, "task-2-brief.md");
      taskBrief(plan, 2, file);
      const content = readFileSync(file, "utf8");
      const { header, body } = splitBrief(content);
      expect(header.get("plan_id")).toBe("plan-brief-fixture");
      expect(header.get("task")).toBe(2);
      expect(header.get("files")).toEqual(["src/b.ts", "src/a.ts"]);
      expect(header.get("goal_contract_revision")).toBe("r1");
      expect(header.get("satisfies")).toEqual(["GC-1", "GC-2"]);
      expect(validateDocumentFrontmatter("sdd-brief", content, "task-2-brief").ok).toBe(true);
      expect(body.startsWith("### Task 2: second\n")).toBe(true);
      expect(body).toContain("Body of task two.");
      expect(body).not.toContain("### Task 3: third");

      const file3 = join(dir, "task-3-brief.md");
      taskBrief(plan, 3, file3);
      expect(splitBrief(readFileSync(file3, "utf8")).header.has("files")).toBe(false);
    });
  });

  test.each([
    ["tilde fence", planFrontMatter("tilde-fence-plan", "### Task 1: only\n\n**Files:**\n- Create: `src/real.ts`\n\nSatisfies: GC-1\n\n~~~text\n- Modify: `src/quoted.ts`\n### Task 2: quoted heading\n~~~\n\nBody.\n"), 1, ["src/real.ts"], "### Task 2: quoted heading"],
    ["indented backtick fence", planFrontMatter("indented-fence-plan", "### Task 1: only\n\nSatisfies: GC-1\n\n    ```text\n    - Create: `src/sample.ts`\n\nBody of task one.\n\n### Task 2: real\n\n**Files:**\n- Create: `src/two.ts`\n\nSatisfies: GC-1\n\nBody of task two.\n"), 2, ["src/two.ts"], "Body of task two."],
    ["indented tilde fence", planFrontMatter("indented-tilde-plan", "### Task 1: only\n\nSatisfies: GC-1\n\n    ~~~text\n    ### Task 2: quoted heading\n\nBody of task one.\n\n### Task 2: real\n\nSatisfies: GC-1\n\nBody of task two.\n"), 2, undefined, "Body of task two."],
    ["flow-array-like path", planFrontMatter("plan-brief-fixture", "### Task 1: only\n\nSatisfies: GC-1\n\n- Modify: `[draft].md`\n"), 1, ["[draft].md"], "### Task 1: only"],
  ] as const)("fence/scalar handling: %s", (_label, planContent, taskNum, expectedFiles, bodyContains) => {
    withTmp("sdd-brief-fence-", (dir) => {
      const plan = writePlan(dir, planContent);
      const file = join(dir, `task-${taskNum}-brief.md`);
      taskBrief(plan, taskNum, file);
      const content = readFileSync(file, "utf8");
      const { header, body } = splitBrief(content);
      if (expectedFiles !== undefined) expect(header.get("files")).toEqual([...expectedFiles]);
      expect(body).toContain(bodyContains);
      expect(validateDocumentFrontmatter("sdd-brief", content, `task-${taskNum}-brief`).ok).toBe(true);
    });
  });

  test.each([
    ["missing plan_id", "# Plan\n\n### Task 1: only\n\n- [ ] step\n", 1, "plan_id"],
    ["empty plan_id", '---\nplan_id: ""\n---\n\n### Task 1: only\n\n- [ ] step\n', 1, "plan_id"],
    ["whitespace plan_id", '---\nplan_id: "   "\n---\n\n### Task 1: only\n\n- [ ] step\n', 1, "plan_id"],
    ["missing Satisfies", planFrontMatter("plan-brief-fixture", "### Task 1: untraced\n\n- [ ] step\n"), 1, "Satisfies:"],
    ["fenced Satisfies", planFrontMatter("plan-brief-fixture", "### Task 1: quoted\n\n```text\nSatisfies: GC-1\n```\n\n- [ ] step\n"), 1, "Satisfies:"],
    ["missing goal_contract_revision", "---\nplan_id: plan-brief-fixture\n---\n\n### Task 1: only\n\nSatisfies: GC-1\n\n- [ ] step\n", 1, "goal_contract_revision"],
  ] as const)("refuses invalid plan declaration before write/mkdir: %s", (_label, content, expectedExit, msgFragment) => {
    withTmp("sdd-brief-bad-", (dir) => {
      const plan = writePlan(dir, content);
      const file = join(dir, "task-1-brief.md");
      const err = errOf(() => taskBrief(plan, 1, file));
      expect(err.exitCode).toBe(expectedExit);
      expect(err.message).toContain(msgFragment);
      expect(existsSync(file)).toBe(false);
      const sddDir = join(dir, "missing", "sdd");
      withEnv(SDD_DIR, sddDir, () => {
        expect(errOf(() => taskBrief(plan, 1)).exitCode).toBe(expectedExit);
        expect(existsSync(sddDir)).toBe(false);
      });
    });
  });

  test("preserves scalar plan_id='null', ignores frontmatter task comment, and parses Satisfies variants", () => {
    withTmp("sdd-brief-scalar-", (dir) => {
      const nullPlan = writePlan(dir, '---\nplan_id: "null"\ngoal_contract_revision: r1\n---\n\n### Task 1: only\n\nSatisfies: GC-1\n\n- [ ] step\n');
      const nullOut = join(dir, "null-brief.md");
      taskBrief(nullPlan, 1, nullOut);
      const nullContent = readFileSync(nullOut, "utf8");
      expect(splitBrief(nullContent).header.get("plan_id")).toBe("null");
      expect(validateDocumentFrontmatter("sdd-brief", nullContent, "null-brief").ok).toBe(true);

      const commentPlan = writePlan(dir, "---\nplan_id: plan-brief-fixture\n# Task 1: draft\n---\n\n# Plan\n\n### Task 2: second\n\n- [ ] step\n");
      expect(errOf(() => taskBrief(commentPlan, 1, join(dir, "none.md"))).exitCode).toBe(3);

      for (const [label, body, expected] of [
        ["indented", "### Task 1: indented\n\n  Satisfies: GC-1, GC-2\n\n- [ ] step\n", ["GC-1", "GC-2"]],
        ["inline HTML comment", "### Task 1: annotated\n\nSatisfies: GC-1 <!-- note -->\n\n- [ ] step\n", ["GC-1"]],
        ["commented earlier line", "### Task 1: c\n\n<!--\nSatisfies: GC-9\n-->\nSatisfies: GC-1\n\n- [ ] step\n", ["GC-1"]],
      ] as const) {
        const p = writePlan(dir, planFrontMatter("plan-brief-fixture", body));
        const out = join(dir, `${label.replace(/\s+/g, "-")}.md`);
        taskBrief(p, 1, out);
        expect(splitBrief(readFileSync(out, "utf8")).header.get("satisfies")).toEqual([...expected]);
      }

      const admitted = planFrontMatter(
        "plan-brief-fixture",
        "## Goal Contract\n\n### Goal\n\nOne brief trace.\n\n### Target users\n\nPlan authors.\n\n### Expected behavior change\n\n- G1: ok.\n\n### Non-goals\n\nNone.\n\n### Success signals\n\n- G1: ok.\n\n### Assumptions\n\nShared parser.\n\n## Acceptance Criteria\n\n| ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition |\n|---|---|---|---|---|---|\n| AC-1 | r1 | G1 | contract-integration | N/A | Match. |\n\n### Task 1: annotated\n\nSatisfies: AC-1 <!-- note -->\n\n- [ ] step\n",
        { goal_contract: "" },
      );
      expect(planQualityBar(admitted).violations).toEqual([]);
      const admPlan = writePlan(dir, admitted);
      const admOut = join(dir, "adm.md");
      taskBrief(admPlan, 1, admOut);
      expect(splitBrief(readFileSync(admOut, "utf8")).header.get("satisfies")).toEqual(["AC-1"]);
    });
  });
});

describe("reviewPackage — review diff packaging", () => {
  test("writes commit list, stat, -U10 diff, and default out path in sddDir", () => {
    withTmp("sdd-rp-", (root) => {
      withTmp("sdd-rp-out-", (out) => {
        const { base, head } = gitFixture(root);
        const file = join(out, "package.diff");
        expect(reviewPackage(base, head, file, { cwd: root })).toBe(file);
        const content = readFileSync(file, "utf8");
        expect(content.startsWith(`# Review package: ${base}..${head}\n`)).toBe(true);
        expect(content).toContain("## Commits\n");
        expect(content).toContain(`${head.slice(0, 7)} head commit\n`);
        expect(content).toContain("## Files changed\n");
        expect(content).toContain("file1.txt");
        expect(content).toContain("file2.txt");
        expect(content).toContain("## Diff\n");
        expect(content).toContain("@@");
        expect(content).toContain("CHANGED line four");

        const sddDir = join(out, "sdd");
        expect(reviewPackage(base, head, undefined, { cwd: root, sddDir }))
          .toBe(join(sddDir, `review-${base.slice(0, 7)}..${head.slice(0, 7)}.diff`));
      });
    });
  });

  test("bad BASE/HEAD exit 2; empty range exits 1 without writing; >1MiB diff succeeds", () => {
    withTmp("sdd-rp-err-", (root) => {
      const { base, head } = gitFixture(root);
      expect(errOf(() => reviewPackage("does-not-exist", head, undefined, { cwd: root })).exitCode).toBe(2);
      expect(errOf(() => reviewPackage(base, "nope", undefined, { cwd: root })).exitCode).toBe(2);
      const emptyFile = join(root, "empty.diff");
      const empty = errOf(() => reviewPackage(head, head, emptyFile, { cwd: root }));
      expect(empty.exitCode).toBe(1);
      expect(empty.message).toContain("is empty in");
      expect(empty.message).toContain("refusing to write an empty package");
      expect(existsSync(emptyFile)).toBe(false);
    });

    withTmp("sdd-rp-large-", (root) => {
      git(["init", "-q"], root);
      git(["config", "user.email", "sdd-test@example.com"], root);
      git(["config", "user.name", "SDD Test"], root);
      const bigLine = "x".repeat(2 * 1024 * 1024);
      writeFileSync(join(root, "big.txt"), `before\n${bigLine}\nafter\n`);
      git(["add", "-A"], root);
      git(["commit", "-q", "-m", "base commit"], root);
      const base = git(["rev-parse", "HEAD"], root);
      writeFileSync(join(root, "big.txt"), `before\n${bigLine}!\nafter\n`);
      git(["add", "-A"], root);
      git(["commit", "-q", "-m", "head commit"], root);
      const head = git(["rev-parse", "HEAD"], root);
      const out = join(root, "ts-large.diff");
      expect(() => reviewPackage(base, head, out, { cwd: root })).not.toThrow();
      expect(statSync(out).size).toBeGreaterThan(1024 * 1024);
    });
  });
});

// see skills/mstar-sdd/SKILL.md — SDD execution context + action checks (spec A3).

type ExecutionFixture = {
  root: string;
  primary: string;
  control: string;
  feature: string;
  harnessDir: string;
  planId: string;
  planFile: string;
  sddDir: string;
  workingBranch: string;
};

function executionFixture(root: string, opts: { nested?: boolean; nestedHarness?: boolean; primaryHarness?: boolean } = {}): ExecutionFixture {
  const primary = join(root, "primary");
  mkdirSync(primary);
  git(["init", "-q"], primary);
  git(["checkout", "-q", "-b", "main"], primary);
  git(["config", "user.email", "sdd-test@example.com"], primary);
  git(["config", "user.name", "SDD Test"], primary);
  writeFileSync(join(primary, "src-sentinel.txt"), "primary source sentinel\n");
  mkdirSync(join(primary, "src"));
  writeFileSync(join(primary, "src", "module.ts"), "export const primary = true;\n");
  git(["add", "-A"], primary);
  git(["commit", "-q", "-m", "primary base"], primary);
  writeFileSync(join(primary, ".mstarc"), `[collaboration]\nmode=local\nrepo_id=fixture-${primary.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").slice(-110)}\n`);

  const control = join(root, "control");
  git(["worktree", "add", "-q", "-b", "codex/iter-integration", control], primary);
  const workingBranch = `feature/${PLAN_ID}`;
  const feature = opts.nested ? join(control, "nested-checkouts", `wt-${PLAN_ID}`) : join(root, "feature");
  git(["worktree", "add", "-q", "-b", workingBranch, feature], primary);

  const harnessCheckout = opts.primaryHarness ? primary : control;
  const harnessDir = opts.nestedHarness ? join(harnessCheckout, "state", ".mstar") : join(harnessCheckout, ".mstar");
  const planFile = join(harnessDir, "plans", `${PLAN_ID}.md`);
  mkdirSync(dirname(planFile), { recursive: true });
  writeFileSync(planFile, planFrontMatter(PLAN_ID, "# Plan\n\n## Task 1\n\nSatisfies: GC-1\n\n- implement\n"));
  const sddDir = join(harnessDir, "sdd", PLAN_ID);
  mkdirSync(sddDir, { recursive: true });
  return { root, primary, control, feature, harnessDir, planId: PLAN_ID, planFile, sddDir, workingBranch };
}

async function withExecutionFixture<T>(
  prefix: string,
  fn: (f: ExecutionFixture) => Promise<T>,
  opts: { nested?: boolean; nestedHarness?: boolean; primaryHarness?: boolean } = {},
): Promise<T> {
  return withTmp(prefix, async (root) => fn(executionFixture(root, opts)));
}

const contextOf = (f: ExecutionFixture): SddExecutionContext => ({
  planId: f.planId,
  controlHarnessRoot: f.harnessDir,
  featureCwd: f.feature,
  workingBranch: f.workingBranch,
  planFile: f.planFile,
  sddDir: f.sddDir,
});
const rowMetadata = (f: ExecutionFixture, overrides: Record<string, string> = {}): Record<string, string> => ({
  worktree_path: f.feature,
  working_branch: f.workingBranch,
  ...overrides,
});
const todoRow = (): Record<string, unknown> => ({ id: PLAN_ID, title: PLAN_ID, file: `plans/${PLAN_ID}.md`, status: "Todo" });
const scopedRow = (f: ExecutionFixture, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: PLAN_ID, title: PLAN_ID, file: `plans/${PLAN_ID}.md`, status: "InProgress", metadata: rowMetadata(f), ...overrides,
});
const codesOf = (result: { ok: boolean; violations: { code: string }[] }): string[] => result.violations.map((v) => v.code);

async function ensureAuthority(f: ExecutionFixture): Promise<StoreContext> {
  const context: StoreContext = { harnessDir: f.harnessDir };
  if (!existsSync(join(f.harnessDir, "store.db"))) (await initializeStore(context)).close();
  await ensureCollaborationAuthority(context);
  return context;
}

async function seedWorkflow(f: ExecutionFixture, workflowId: string, plans: Array<Record<string, unknown>>, extra: Record<string, unknown> = {}): Promise<void> {
  const context = await ensureAuthority(f);
  const type = extra.type === "iteration" ? "iteration" : "plan";
  const snapshot = {
    schema_version: 1, id: workflowId, type, status: "running", started_at: ACTIVE_STARTED_AT, updated_at: ACTIVE_STARTED_AT,
    delivery_kind: "development", ...extra,
    plans: plans.map((row) => ({ title: String(row.id ?? row.plan_id), file: `plans/${String(row.id ?? row.plan_id)}.md`, ...row })),
  } as unknown as WorkflowSnapshot;
  await createExecutionWorkflow(
    { harnessDir: context.harnessDir, caller: { sessionId: `creator-${workflowId}`, role: "coordinator", workflowId } },
    { entry: { id: workflowId, type, started_at: ACTIVE_STARTED_AT, dir: `workflows/${workflowId}` }, snapshot, expected: (await readExecutionState(context)).token, operationId: `seed-${workflowId}` },
  );
}

function listTree(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      out.push(relative(root, join(dir, entry.name)));
      if (entry.isDirectory()) walk(join(dir, entry.name));
    }
  };
  walk(root);
  return out;
}

describe("resolveSddExecutionContext — A3 declared-context resolution", () => {
  test("resolves canonical paths, rejects branch mismatch, missing feature cwd, and usage errors", async () => {
    await withExecutionFixture("sdd-ctx-ok-", async (f) => {
      await seedWorkflow(f, "wf-1", [todoRow()]);
      const resolved = await resolveSddExecutionContext(contextOf(f));
      expect(resolved).toEqual({
        planId: PLAN_ID,
        workingBranch: f.workingBranch,
        controlHarnessRoot: realpathSync(f.harnessDir),
        featureCwd: realpathSync(f.feature),
        planFile: realpathSync(f.planFile),
        sddDir: realpathSync(f.sddDir),
      });

      const branchErr = await errOfAsync(() => resolveSddExecutionContext({ ...contextOf(f), workingBranch: "feature/other" }));
      expect(branchErr.exitCode).toBe(1);
      expect(branchErr.message).toContain("worktree.branch-mismatch");
      expect((await errOfAsync(() => resolveSddExecutionContext({ ...contextOf(f), featureCwd: join(f.root, "no-such-feature") }))).message)
        .toContain("sdd.context.feature-cwd-missing");

      for (const bad of [
        { controlHarnessRoot: "relative/.mstar" },
        { planId: "../escape" },
        { sddDir: join(f.harnessDir, "sdd", "other-plan") },
        { planFile: join(f.harnessDir, "plans", "other-plan.md") },
        { planFile: join(f.harnessDir, "plans", "no-such-plan.md") },
      ]) {
        expect((await errOfAsync(() => resolveSddExecutionContext({ ...contextOf(f), ...bad }))).exitCode).toBe(2);
      }
    });
  });

  test("distinct-checkout nesting gates refuse subdirectories, control cwd, symlink aliases, and nested harness inside feature", async () => {
    await withExecutionFixture("sdd-ctx-nest-", async (f) => {
      const sub = join(f.control, "accidental-feature");
      mkdirSync(sub);
      const controlBranch = git(["branch", "--show-current"], f.control);
      expect((await errOfAsync(() => resolveSddExecutionContext({ ...contextOf(f), featureCwd: sub }))).message).toContain("sdd.context.feature-in-control");
      expect((await errOfAsync(() => resolveSddExecutionContext({ ...contextOf(f), featureCwd: sub, workingBranch: controlBranch }))).message).toContain("sdd.context.feature-in-control");
      expect((await errOfAsync(() => resolveSddExecutionContext({ ...contextOf(f), featureCwd: f.control }))).message).toContain("sdd.context.control-inside-feature");

      const alias = join(f.root, "control-alias");
      symlinkSync(f.control, alias);
      expect((await errOfAsync(() => resolveSddExecutionContext({ ...contextOf(f), featureCwd: alias }))).message).toContain("sdd.context.control-inside-feature");

      const strayHarness = join(f.feature, ".mstar", "nested-harness");
      const strayPlan = join(strayHarness, "plans", `${PLAN_ID}.md`);
      mkdirSync(dirname(strayPlan), { recursive: true });
      writeFileSync(strayPlan, "# stray\n");
      expect((await errOfAsync(() => resolveSddExecutionContext({ ...contextOf(f), controlHarnessRoot: strayHarness, planFile: strayPlan, sddDir: join(strayHarness, "sdd", PLAN_ID) }))).message)
        .toContain("sdd.context.control-inside-feature");
    });
  });

  test("nested real linked worktree, row scope, coherent symlink alias, and nested harness pass; plain subdir refused", async () => {
    await withExecutionFixture("sdd-ctx-nested-ok-", async (f) => {
      await seedWorkflow(f, "wf-1", [todoRow()]);
      expect((await resolveSddExecutionContext(contextOf(f))).featureCwd).toBe(realpathSync(f.feature));

      const alias = join(f.root, "control-alias");
      symlinkSync(f.control, alias);
      const aliasHarness = join(alias, ".mstar");
      const aliased = await resolveSddExecutionContext({
        ...contextOf(f), controlHarnessRoot: aliasHarness, planFile: join(aliasHarness, "plans", `${PLAN_ID}.md`), sddDir: join(aliasHarness, "sdd", PLAN_ID),
      });
      expect(aliased.controlHarnessRoot).toBe(realpathSync(f.harnessDir));
    }, { nested: true });

    await withExecutionFixture("sdd-ctx-nested-harness-", async (f) => {
      await seedWorkflow(f, "wf-1", [scopedRow(f)]);
      expect((await resolveSddExecutionContext(contextOf(f))).featureCwd).toBe(realpathSync(f.feature));
      const subdir = join(f.control, "plain-feature");
      mkdirSync(subdir);
      const controlBranch = git(["branch", "--show-current"], f.control);
      expect((await errOfAsync(() => resolveSddExecutionContext({ ...contextOf(f), featureCwd: subdir, workingBranch: controlBranch }))).message)
        .toContain("sdd.context.feature-in-control");
      const alias = join(f.root, "control-alias");
      symlinkSync(f.control, alias);
      expect((await errOfAsync(() => resolveSddExecutionContext({ ...contextOf(f), featureCwd: alias, workingBranch: controlBranch }))).message)
        .toContain("sdd.context.control-inside-feature");
    }, { nested: true, nestedHarness: true });

    await withExecutionFixture("sdd-ctx-nested-harness-standalone-", async (f) => {
      await seedWorkflow(f, "wf-1", [todoRow()]);
      expect((await resolveSddExecutionContext(contextOf(f))).controlHarnessRoot).toBe(realpathSync(f.harnessDir));
    }, { nested: true, nestedHarness: true });
  });

  test("row metadata scope checks: main subdir, branch mismatch, missing scope, and standalone Done row", async () => {
    await withExecutionFixture("sdd-ctx-row-mainsub-", async (f) => {
      const subdir = join(f.primary, "plain-subdir");
      mkdirSync(subdir);
      await seedWorkflow(f, "wf-1", [scopedRow(f, { metadata: rowMetadata(f, { worktree_path: subdir, working_branch: "feature/sub" }) })]);
      expect((await errOfAsync(() => resolveSddExecutionContext(contextOf(f)))).message).toContain("worktree.l1.feature-equals-main");
    });

    await withExecutionFixture("sdd-ctx-row-scope-", async (f) => {
      await seedWorkflow(f, "wf-1", [scopedRow(f)]);
      expect((await resolveSddExecutionContext(contextOf(f))).featureCwd).toBe(realpathSync(f.feature));
      const branchErr = await errOfAsync(() => resolveSddExecutionContext({ ...contextOf(f), workingBranch: "feature/other" }));
      expect(branchErr.message).toContain("sdd.context.row-branch-mismatch");
      expect(branchErr.message).toContain("plan prepare --workflow wf-1 --plan");
    });

    await withExecutionFixture("sdd-ctx-row-scope2-", async (f) => {
      await seedWorkflow(f, "wf-1", [scopedRow(f, { metadata: rowMetadata(f, { worktree_path: f.primary, working_branch: "main" }) })]);
      expect((await errOfAsync(() => resolveSddExecutionContext(contextOf(f)))).message).toContain("worktree.l1.feature-equals-main");
    });

    await withExecutionFixture("sdd-ctx-row-missing-", async (f) => {
      await seedWorkflow(f, "wf-1", [{ id: PLAN_ID, title: PLAN_ID, file: `plans/${PLAN_ID}.md`, status: "InProgress" }]);
      const err = await errOfAsync(() => resolveSddExecutionContext(contextOf(f)));
      expect(err.message).toContain("worktree.l1.feature-scope-missing");
      expect(err.message).toContain(`plan prepare --workflow wf-1 --plan ${PLAN_ID}`);
    });

    await withExecutionFixture("sdd-ctx-standalone-", async (f) => {
      await seedWorkflow(f, "wf-done", [{ id: PLAN_ID, title: PLAN_ID, file: `plans/${PLAN_ID}.md`, status: "Done" }]);
      expect((await resolveSddExecutionContext(contextOf(f))).planId).toBe(PLAN_ID);
      expect((await errOfAsync(() => resolveSddExecutionContext({ ...contextOf(f), workingBranch: "feature/other" }))).message).toContain("worktree.branch-mismatch");
    });
  });

  test("iteration workflows enforce L1 delivery path, head ref, main-distinct, and feature-distinct rules", async () => {
    await withExecutionFixture("sdd-ctx-iter-unprep-", async (f) => {
      await seedWorkflow(f, "wf-iter", [todoRow()], { type: "iteration", branch: { base: "main", target: "main" } });
      const err = await errOfAsync(() => resolveSddExecutionContext(contextOf(f)));
      expect(err.message).toContain("worktree.l1.delivery-path-missing");
      expect(err.message).toContain("worktree.l1.feature-scope-missing");
    });

    await withExecutionFixture("sdd-ctx-iter-head-", async (f) => {
      const delivery = join(f.root, "delivery");
      git(["worktree", "add", "-q", "--detach", delivery], f.primary);
      await seedWorkflow(f, "wf-iter", [scopedRow(f)], { type: "iteration", branch: { base: "main", target: "main" }, delivery_worktree_path: delivery });
      writeFileSync(join(f.primary, "layer.txt"), "layer\n");
      git(["add", "-A"], f.primary);
      git(["-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "-m", "layer"], f.primary);
      git(["branch", "iteration-stack/wf-iter/s01"], f.primary);
      const db = new DatabaseSync(join(f.harnessDir, "store.db"));
      try {
        const row = db.prepare("select state_json from execution_workflows where workflow_id = ?").get("wf-iter") as { state_json?: unknown };
        db.prepare("update execution_workflows set state_json = ? where workflow_id = ?")
          .run(JSON.stringify({ ...JSON.parse(String(row.state_json)), delivery: { head_ref: "iteration-stack/wf-iter/s01" } }), "wf-iter");
      } finally {
        db.close();
      }
      expect((await errOfAsync(() => resolveSddExecutionContext(contextOf(f)))).message).toContain("worktree.l1.delivery-head-mismatch");
      git(["-C", delivery, "checkout", "-q", "--detach", "iteration-stack/wf-iter/s01"], f.primary);
      expect((await resolveSddExecutionContext(contextOf(f))).planId).toBe(PLAN_ID);
    });

    await withExecutionFixture("sdd-ctx-iter-ok-", async (f) => {
      await seedWorkflow(f, "wf-iter", [scopedRow(f)], { type: "iteration", delivery_worktree_path: f.control, branch: { base: "main", target: "main" } });
      execFileSync("git", ["-C", f.control, "checkout", "-q", "--detach"], { cwd: f.primary });
      expect((await resolveSddExecutionContext(contextOf(f))).planId).toBe(PLAN_ID);
    });

    await withExecutionFixture("sdd-ctx-iter-main-", async (f) => {
      await seedWorkflow(f, "wf-iter", [scopedRow(f)], { type: "iteration", delivery_worktree_path: f.primary, branch: { base: "main", target: "main" } });
      expect((await errOfAsync(() => resolveSddExecutionContext(contextOf(f)))).message).toContain("worktree.l1.delivery-equals-main");
    });

    await withExecutionFixture("sdd-ctx-iter-lease-", async (f) => {
      await seedWorkflow(f, "wf-iter", [scopedRow(f)], { type: "iteration", delivery_worktree_path: f.feature, branch: { base: "main", target: "main" } });
      execFileSync("git", ["-C", f.feature, "checkout", "-q", "--detach"], { cwd: f.primary });
      expect((await errOfAsync(() => resolveSddExecutionContext(contextOf(f)))).message).toContain("worktree.l1.feature-equals-delivery");
    });
  });

  test("store authority, registration, ambiguity, corruption, and staged-store fail closed", async () => {
    await withExecutionFixture("sdd-ctx-nostore-", async (f) => {
      const rejection = await rejectionOf(() => resolveSddExecutionContext(contextOf(f)));
      expect(rejection.code).toBe("store.not-initialized");
      for (const token of ["mstar harness init", "mstar store init", "docs/migration-6.0.md"]) expect(rejection.message).toContain(token);
      expect(rejection.message).not.toContain("mstar store upgrade");
    });

    await withExecutionFixture("sdd-ctx-terminal-shadow-", async (f) => {
      await seedWorkflow(f, "wf-live", [scopedRow(f)]);
      expect((await resolveSddExecutionContext(contextOf(f))).planId).toBe(PLAN_ID);
      const db = new DatabaseSync(join(f.harnessDir, "store.db"));
      try { db.exec("delete from execution_registry"); } finally { db.close(); }
      const err = await errOfAsync(() => resolveSddExecutionContext(contextOf(f)));
      expect(err.exitCode).toBe(1);
      expect(err.message).toContain("sdd.context.plan-not-registered");
      expect(err.message).toContain("mstar plan run");
      expect(err.message).toContain("--delivery-kind");
      expect(err.message).toContain("retry");
    });

    await withExecutionFixture("sdd-ctx-ambiguous-", async (f) => {
      const row = scopedRow(f, { title: "claimed twice" });
      await seedWorkflow(f, "wf-a", [row]);
      await seedWorkflow(f, "wf-b", [row]);
      const err = await errOfAsync(() => resolveSddExecutionContext(contextOf(f)));
      expect(err.exitCode).toBe(1);
      expect(err.message).toContain("sdd.context.workflow-plan-ambiguous");
      expect(err.message).toContain("wf-a");
      expect(err.message).toContain("wf-b");
    });

    await withExecutionFixture("sdd-ctx-corrupt-", async (f) => {
      writeFileSync(join(f.harnessDir, "store.db"), "{ corrupted", "utf8");
      expect((await rejectionOf(() => resolveSddExecutionContext(contextOf(f)))).code).toBe("store.corrupt");
    });

    await withExecutionFixture("sdd-ctx-staged-", async (f) => {
      await ensureAuthority(f);
      const db = new DatabaseSync(join(f.harnessDir, "store.db"));
      try { db.exec("update execution_meta set authority_state = 'staged' where id = 1"); } finally { db.close(); }
      const rejection = await rejectionOf(() => resolveSddExecutionContext(contextOf(f)));
      expect(rejection.code).toBe("execution.not-active");
      expect(rejection.message).toContain("staged store");
    });
  });

  test("main_worktree_branch residency: header wins, raw numeric spelling kept, missing/invalid/malformed refuse", async () => {
    await withExecutionFixture("sdd-ctx-mainbranch-", async (f) => {
      await seedWorkflow(f, "wf-1", [scopedRow(f)]);
      expect((await resolveSddExecutionContext(contextOf(f))).planId).toBe(PLAN_ID);
    });

    await withExecutionFixture("sdd-ctx-mainbranch-headerless-", async (f) => {
      writeFileSync(f.planFile, "# Plan\n\n## Task 1\n\n- implement\n");
      await seedWorkflow(f, "wf-1", [scopedRow(f)], { branch: { base: "main" } });
      expect((await errOfAsync(() => resolveSddExecutionContext(contextOf(f)))).message).toContain("worktree.main.expected-branch-missing");
    });

    await withExecutionFixture("sdd-ctx-mainbranch-malformed-", async (f) => {
      writeFileSync(f.planFile, ["---", `plan_id: ${PLAN_ID}`, `plan_id: ${PLAN_ID}`, "---", "", "# Plan", ""].join("\n"));
      await seedWorkflow(f, "wf-1", [scopedRow(f)], { branch: { base: "main" } });
      const rejection = await rejectionOf(() => resolveSddExecutionContext(contextOf(f)));
      expect(rejection).toBeInstanceOf(DocumentFrontmatterError);
      expect(rejection.message).toContain(`${f.planFile}:`);
      expect(rejection.message).not.toContain("worktree.branch-mismatch");
    });

    for (const lines of [
      ["---", `plan_id: ${PLAN_ID}`, "main_worktree_branch: [other]", "---", "", "# Plan", ""],
      ["---", `plan_id: ${PLAN_ID}`, "main_worktree_branch: other", "# no closing fence"],
    ]) {
      await withExecutionFixture("sdd-ctx-mainbranch-invalid-", async (f) => {
        writeFileSync(f.planFile, lines.join("\n"));
        await seedWorkflow(f, "wf-1", [scopedRow(f)], { branch: { base: "main" } });
        const rejection = await rejectionOf(() => resolveSddExecutionContext(contextOf(f)));
        expect(rejection.code).toBe("plan-path.identity-mismatch");
        expect(rejection.message).not.toContain("worktree.branch-mismatch");
      });
    }

    await withExecutionFixture("sdd-ctx-mainbranch-numeric-", async (f) => {
      git(["branch", "-m", "main", "5.0"], f.primary);
      writeFileSync(f.planFile, planFrontMatter(PLAN_ID, "# Plan\n\n## Task 1\n\n- implement\n", { main_worktree_branch: "5.0" }));
      await seedWorkflow(f, "wf-1", [scopedRow(f)], { branch: { base: "5" } });
      expect((await resolveSddExecutionContext(contextOf(f))).planId).toBe(PLAN_ID);
    });
  });

  test("stray feature-local harness never redirects resolution and artifact gate refuses it", async () => {
    await withExecutionFixture("sdd-ctx-stray-", async (f) => {
      await seedWorkflow(f, "wf-1", [todoRow()]);
      const straySdd = join(f.feature, ".mstar", "sdd", PLAN_ID);
      mkdirSync(straySdd, { recursive: true });
      writeFileSync(join(f.feature, ".mstar", "status.json"), "{}\n");
      const resolved = await resolveSddExecutionContext(contextOf(f));
      expect(resolved.controlHarnessRoot).toBe(realpathSync(f.harnessDir));
      const stray = checkSddAction(resolved, { kind: "artifact", cwd: f.feature, target: join(straySdd, "task-1-brief.md") });
      expect(stray.ok).toBe(false);
      expect(codesOf(stray)).toContain("sdd.context.artifact-outside-plan");
    });
  });
});

describe("checkSddAction — A3 source/artifact/launch seams", () => {
  test("gates source cwd, traversal, absolute escape, symlink escape, artifact destinations, usage refusals, and stays read-only", async () => {
    await withExecutionFixture("sdd-act-", async (f) => {
      await seedWorkflow(f, "wf-1", [todoRow()]);
      const nested = join(f.feature, "src", "nested");
      mkdirSync(nested, { recursive: true });
      writeFileSync(join(nested, "writer.ts"), "export const w = 1;\n");
      symlinkSync(join(f.primary, "src"), join(f.feature, "src", "escape"));
      symlinkSync(f.primary, join(f.sddDir, "escape"));
      const resolved = await resolveSddExecutionContext(contextOf(f));
      const before = listTree(f.root);

      expect(codesOf(checkSddAction(resolved, { kind: "source", cwd: f.primary, target: "src/probe.txt" }))).toContain("sdd.context.source-cwd-outside-feature");
      expect(codesOf(checkSddAction(resolved, { kind: "source", cwd: f.root, target: "probe.txt" }))).toContain("sdd.context.source-cwd-outside-feature");
      expect(checkSddAction(resolved, { kind: "source", cwd: nested, target: "../../src/deep/new.txt" }).ok).toBe(true);
      expect(codesOf(checkSddAction(resolved, { kind: "source", cwd: nested, target: "../../../outside.txt" }))).toContain("sdd.context.source-target-outside-feature");
      expect(codesOf(checkSddAction(resolved, { kind: "source", cwd: f.feature, target: join(f.primary, "src", "probe.txt") }))).toContain("sdd.context.source-target-outside-feature");
      expect(codesOf(checkSddAction(resolved, { kind: "source", cwd: f.feature, target: "src/escape/probe.txt" }))).toContain("sdd.context.target-symlink-escape");
      expect(existsSync(join(f.primary, "src", "probe.txt"))).toBe(false);

      expect(checkSddAction(resolved, { kind: "artifact", cwd: f.feature, target: join(f.sddDir, "task-1-report.md") }).ok).toBe(true);
      expect(checkSddAction(resolved, { kind: "artifact", cwd: f.control, target: join(f.sddDir, "review", "qc1.md") }).ok).toBe(true);
      expect(checkSddAction(resolved, { kind: "artifact", cwd: f.control, target: f.planFile }).ok).toBe(true);
      expect(codesOf(checkSddAction(resolved, { kind: "artifact", cwd: f.control, target: join(f.control, "packages", "engine.ts") }))).toContain("sdd.context.artifact-outside-plan");
      expect(codesOf(checkSddAction(resolved, { kind: "artifact", cwd: f.control, target: join(resolved.sddDir, "escape", "x.md") }))).toContain("sdd.context.artifact-symlink-escape");
      expect(existsSync(join(f.primary, "x.md"))).toBe(false);

      expect(checkSddAction(resolved, { kind: "launch", cwd: f.primary }).ok).toBe(true);
      expect(checkSddAction(resolved, { kind: "launch", cwd: f.control }).ok).toBe(true);
      expect(checkSddAction(resolved, { kind: "launch", cwd: f.primary, target: "src/probe.txt" }).ok).toBe(true);
      expect(codesOf(checkSddAction(resolved, { kind: "launch", cwd: f.primary, target: "../../../outside.txt" }))).toContain("sdd.context.launch-target-outside-feature");

      expect(codesOf(checkSddAction(resolved, { kind: "rename" as never, cwd: f.feature }))).toContain("sdd.context.kind-unknown");
      expect(codesOf(checkSddAction(resolved, { kind: "source", cwd: "" }))).toContain("sdd.context.cwd-missing");
      expect(codesOf(checkSddAction(resolved, { kind: "artifact", cwd: f.control }))).toContain("sdd.context.target-missing");
      expect(listTree(f.root)).toEqual(before);

      git(["checkout", "-q", "-b", "feature/detour"], f.feature);
      expect(codesOf(checkSddAction(resolved, { kind: "launch", cwd: f.control }))).toContain("worktree.branch-mismatch");
    });
  });
});

describe("resolveSddExecutionContext sddDir escape classification", () => {
  test("escaping symlink is exit 1; inside-harness divergent symlink is exit 2", async () => {
    await withExecutionFixture("sdd-esc-", async (f) => {
      const outside = join(f.root, "outside-sdd", PLAN_ID);
      mkdirSync(outside, { recursive: true });
      const escAlias = join(f.harnessDir, "sdd", "escape-plan");
      symlinkSync(outside, escAlias);
      const escErr = await errOfAsync(() => resolveSddExecutionContext({ ...contextOf(f), sddDir: escAlias }));
      expect(escErr.exitCode).toBe(1);
      expect(escErr.message).toContain("sdd.context.sdd-dir-escape");

      const other = join(f.harnessDir, "sdd", "other-plan");
      mkdirSync(other, { recursive: true });
      const inAlias = join(f.harnessDir, "sdd", "alias-plan");
      symlinkSync(other, inAlias);
      const inErr = await errOfAsync(() => resolveSddExecutionContext({ ...contextOf(f), sddDir: inAlias }));
      expect(inErr.exitCode).toBe(2);
      expect(inErr.message).toMatch(/does not match plan/);
    });
  });

  test.each(["inside", "outside"] as const)("canonical equality for %s `.mstarc` symlinked sdd base", async (where) => {
    await withExecutionFixture("sdd-esc-canonical-", async (f) => {
      await seedWorkflow(f, "wf-1", [todoRow()]);
      const base = where === "inside" ? join(f.harnessDir, "real-sdd") : join(f.root, "outside-sdd");
      mkdirSync(join(base, PLAN_ID), { recursive: true });
      const linkName = where === "inside" ? "sdd-link" : "outside-link";
      symlinkSync(base, join(f.harnessDir, linkName));
      writeFileSync(join(f.control, ".mstarc"), `[config]\nsdd_dir=${join(".mstar", linkName)}\n`);
      const resolved = await resolveSddExecutionContext({ ...contextOf(f), sddDir: join(base, PLAN_ID) });
      expect(resolved.sddDir).toBe(realpathSync(join(base, PLAN_ID)));
    });
  });
});

function childWriterFixture(root: string): string {
  const writer = join(root, "child-writer.mjs");
  writeFileSync(writer, "import { writeFileSync } from 'node:fs';\nconst [out, ...rest] = process.argv.slice(2);\nwriteFileSync(out, JSON.stringify({ cwd: process.cwd(), argv: rest }));\n");
  return writer;
}

describe("runInSddContext — A3 bound argv launcher", () => {
  test("runs child in feature with literal argv (no shell), preserves exit 7 / 127, and blocks branch swap", async () => {
    await withExecutionFixture("sdd-exec-", async (f) => {
      await seedWorkflow(f, "wf-1", [todoRow()]);
      const writer = childWriterFixture(f.root);
      const resolved = await resolveSddExecutionContext(contextOf(f));
      const record = join(f.root, "record.json");
      expect(await runInSddContext(resolved, [process.execPath, writer, record, "a b", "$(touch pwn.txt)", "`touch pwn.txt`", "*"])).toBe(0);
      expect(JSON.parse(readFileSync(record, "utf8"))).toEqual({ cwd: realpathSync(f.feature), argv: ["a b", "$(touch pwn.txt)", "`touch pwn.txt`", "*"] });
      expect(existsSync(join(f.feature, "pwn.txt"))).toBe(false);
      expect(await runInSddContext(resolved, [process.execPath, "-e", "process.exit(7)"])).toBe(7);
      expect(await runInSddContext(resolved, ["definitely-not-a-real-binary-xyz"])).toBe(127);

      git(["checkout", "-q", "-b", "feature/detour"], f.feature);
      const probe = join(f.feature, "probe-should-not-exist.json");
      const err = await errOfAsync(() => runInSddContext(resolved, [process.execPath, writer, probe]));
      expect(err.exitCode).toBe(1);
      expect(err.message).toContain("worktree.branch-mismatch");
      expect(existsSync(probe)).toBe(false);
    });
  });

  test.each([
    ["SIGTERM", 128 + 15],
    ["SIGINT", 128 + 2],
  ] as const)("%s is forwarded and listeners are cleaned", async (sig, expectedExit) => {
    await withExecutionFixture("sdd-exec-sig-", async (f) => {
      await seedWorkflow(f, "wf-1", [todoRow()]);
      const resolved = await resolveSddExecutionContext(contextOf(f));
      const before = process.listenerCount(sig);
      const pending = runInSddContext(resolved, [process.execPath, "-e", "setInterval(() => {}, 1000)"]);
      const deadline = Date.now() + 2000;
      while (process.listenerCount(sig) !== before + 1 && Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 10));
      }
      expect(process.listenerCount(sig)).toBe(before + 1);
      process.kill(process.pid, sig);
      expect(await pending).toBe(expectedExit);
      expect(process.listenerCount(sig)).toBe(before);
    });
  });
});

describe("bound task-brief / review-package — A3 artifact producers", () => {
  test("bound task-brief writes into control sddDir, refuses symlink escape and foreign plan file", async () => {
    await withExecutionFixture("sdd-bound-brief-", async (f) => {
      await seedWorkflow(f, "wf-1", [todoRow()]);
      const resolved = await resolveSddExecutionContext(contextOf(f));
      symlinkSync(f.primary, join(resolved.sddDir, "escape"));
      const esc = errOf(() => taskBrief(f.planFile, 1, join(resolved.sddDir, "escape", "brief.md"), { context: resolved, cwd: f.primary }));
      expect(esc.exitCode).toBe(1);
      expect(esc.message).toContain("sdd.context.artifact-symlink-escape");
      expect(existsSync(join(f.primary, "brief.md"))).toBe(false);

      const foreignPlan = join(f.harnessDir, "plans", "other-plan.md");
      writeFileSync(foreignPlan, "# Other plan\n\n## Task 1\n\n- foreign step\n");
      const foreign = errOf(() => taskBrief(foreignPlan, 1, undefined, { context: resolved, cwd: f.primary }));
      expect(foreign.exitCode).toBe(1);
      expect(foreign.message).toContain("sdd.context.plan-file-mismatch");
      expect(existsSync(join(resolved.sddDir, "task-1-brief.md"))).toBe(false);

      const out = taskBrief(f.planFile, 1, undefined, { context: resolved, cwd: f.primary });
      expect(out).toBe(join(resolved.sddDir, "task-1-brief.md"));
      expect(isAbsolute(out)).toBe(true);
      expect(readFileSync(out, "utf8")).toContain("- implement");
    });
  });

  test("bound review-package probes feature worktree, lands in control sddDir, and refuses escape", async () => {
    await withExecutionFixture("sdd-bound-rp-", async (f) => {
      await seedWorkflow(f, "wf-1", [todoRow()]);
      const resolved = await resolveSddExecutionContext(contextOf(f));
      writeFileSync(join(f.feature, "feature-file.txt"), "feature change\n");
      git(["add", "-A"], f.feature);
      git(["commit", "-q", "-m", "feature commit"], f.feature);
      const base = git(["rev-parse", "main"], f.primary);
      const head = git(["rev-parse", "HEAD"], f.feature);

      const dest = join(f.control, "elsewhere.diff");
      const esc = errOf(() => reviewPackage(base, head, dest, { context: resolved, cwd: f.control }));
      expect(esc.exitCode).toBe(1);
      expect(esc.message).toContain("sdd.context.artifact-outside-plan");
      expect(existsSync(dest)).toBe(false);

      const out = reviewPackage(base, head, undefined, { context: resolved, cwd: f.control });
      expect(out).toBe(join(resolved.sddDir, `review-${base.slice(0, 7)}..${head.slice(0, 7)}.diff`));
      const content = readFileSync(out, "utf8");
      expect(content).toContain("feature commit");
      expect(content).toContain("feature-file.txt");
    });
  });

  test("context-less helpers stay explicitly unbound", async () => {
    await withExecutionFixture("sdd-unbound-", async (f) => {
      const arbitrary = join(f.root, "arbitrary-destination");
      withEnv(SDD_DIR, arbitrary, () => {
        const out = taskBrief(f.planFile, 1);
        expect(out).toBe(join(arbitrary, "task-1-brief.md"));
        expect(existsSync(out)).toBe(true);
      });
    });
  });
});

test("explicit linked marker refuses unavailable Git without creating process state", () => {
  withTmp("sdd-linked-marker-", (root) => {
    const previousPath = process.env.PATH;
    try {
      writeFileSync(join(root, ".git"), "gitdir: /unavailable/common/worktrees/linked\n");
      process.env.PATH = root;
      expect(() => sddWorkspace("plan-a", { controlRoot: root })).toThrow("cannot verify");
      expect(existsSync(join(root, ".mstar"))).toBe(false);
    } finally {
      process.env.PATH = previousPath;
    }
  });
});

test("review and base verification bound hung Git before artifact writes", () => {
  withTmp("sdd-bounded-git-", (root) => {
    const previousPath = process.env.PATH;
    const previousTimeout = process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
    try {
      writeFileSync(join(root, "git"), "#!/bin/sh\nexec /bin/sleep 30\n", { mode: 0o755 });
      process.env.PATH = root;
      process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = "50";
      const started = Date.now();
      expect(() => reviewPackage("abcd", "efab", join(root, "review.diff"), { cwd: root })).toThrow("bad BASE");
      expect(() => assertBaseSha("abcd", { cwd: root })).toThrow("commit not found");
      expect(Date.now() - started).toBeLessThan(2000);
      expect(existsSync(join(root, "review.diff"))).toBe(false);
    } finally {
      process.env.PATH = previousPath;
      if (previousTimeout === undefined) delete process.env.MSTAR_GIT_PROBE_TIMEOUT_MS;
      else process.env.MSTAR_GIT_PROBE_TIMEOUT_MS = previousTimeout;
    }
  });
});
