/**
 * CLI `mstar sdd workspace|task-brief|review-package|check-context|exec` —
 * engine-backed wrappers with ported exit codes.
 *
 * Each case runs the real CLI as a subprocess against temp fixtures
 * (sample plan file; temp git repos incl. a linked worktree for the
 * fail-closed guard, plus disposable primary/control/feature checkouts for
 * the spec-A3 bound surface). Exit codes follow the ported engine contracts
 * via `SddScriptError`:
 * - `workspace`: 1 = resolution failure (unverifiable main worktree, bad
 *   CONTROL_ROOT, linked-checkout redirect), 2 = usage.
 * - `task-brief`: 1 = untraced task or missing plan contract revision, 2 =
 *   usage / missing plan file / missing SDD_DIR, 3 = task
 *   N not found in the plan (brief trace header: see
 *   skills/mstar-sdd/references/file-handoffs.md).
 * - `review-package`: 2 = bad BASE/HEAD ref / missing SDD_DIR.
 * - `check-context` (spec A3): 0 = pass, 1 = gate fail, 2 = usage.
 * - `exec` (spec A3): 1 = gate failure (no child), 2 = usage,
 *   127 = spawn-not-found, child exit preserved, signals 128+n.
 */
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createExecutionWorkflow, readExecutionState } from "@mstar-harness/engine/workflow";
import { ensureCollaborationAuthority } from "@mstar-harness/engine/application";
import { initializeStore } from "@mstar-harness/engine/kernel";
import { cliEnv, runCli, SRC_ENTRY, writeFixtureRepoId, type RunResult } from "./harness";
import { expectUsageDiagnostic } from "./support/cli-assertions";

/** Built entry when the suite runs against a built CLI (CI); else the source entry. */
const CLI_ENTRY = process.env.MSTAR_CLI_ENTRY ?? SRC_ENTRY;

/** The origin a lead publishes before launching children.
 * see packages/commands/src/families/process.ts (sdd.exec) */
const LEAD_RUN_ORIGIN = { runId: "run-sdd-cli-lead", startedAt: "2026-12-10T00:00:00.000Z" };
/** Positive cases publish the lead's origin; the missing-origin case calls
 * `runCli` directly.
 * see packages/commands/src/families/process.ts (inheritedRunOrigin) */
const runExec = (args: string[], opts: { cwd?: string; env?: Record<string, string | undefined> } = {}) =>
  runCli(args, { ...opts, env: { MSTAR_RUN_ORIGIN: JSON.stringify(LEAD_RUN_ORIGIN), ...opts.env } });

/** Sample plan mirroring the engine fixture: fenced fake headings + real ones.
 * A `plan_id` front matter fence is required — a brief without one is refused.
 * see docs/knowledge/conventions/plan-frontmatter-declarations.md
 */
const SAMPLE_PLAN = `---
plan_id: 20260907-sdd-brief-fixture
goal_contract_revision: r1
---

# Fixture Plan

## Goal

Extract per-task briefs (engine taskBrief).

### Task 1: first task

Satisfies: GC-1

- [ ] step one

\`\`\`text
## Task 2: hidden behind a fence

This block must not be treated as the Task 2 heading.
\`\`\`

### Task 2: second task

Satisfies: GC-1, GC-2

- [ ] step three
- [ ] step four

### Task 3: third task

Satisfies: GC-2

- [ ] step five
`;

function envelopeOf(result: RunResult): {
  status: string;
  code: string;
  exitCode: number;
  message?: string;
  data?: Record<string, unknown>;
  details?: Record<string, unknown>;
} {
  const value = JSON.parse(result.stdout) as {
    status: string;
    code: string;
    exitCode: number;
    message?: string;
    data?: Record<string, unknown>;
    details?: Record<string, unknown>;
  };
  expect(value.exitCode).toBe(result.exitCode);
  return value;
}

function expectEnvelopeMessage(result: RunResult, message: string): void {
  expect(envelopeOf(result).message).toContain(message);
}

function requiredInputs(help: string): string {
  const line = help.split("\n").find((entry) => entry.startsWith("Required inputs:"));
  if (line === undefined) throw new Error(help);
  return line;
}

function helpText(help: string): string {
  return help.replaceAll(/\s+/g, " ");
}

function tmpRoot(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

/** Create a git repo at `root` with commits A (base) and B (head). */
function gitFixture(root: string): { base: string; head: string } {
  git(["init", "-q"], root);
  git(["config", "user.email", "sdd-cli-test@example.com"], root);
  git(["config", "user.name", "SDD CLI Test"], root);
  writeFileSync(join(root, "file1.txt"), "line one\nline two\nline three\nline four\nline five\nline six\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base commit"], root);
  const base = git(["rev-parse", "HEAD"], root);
  writeFileSync(join(root, "file2.txt"), "new file\n");
  writeFileSync(join(root, "file1.txt"), "line one\nline two\nline three\nCHANGED line four\nline five\nline six\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "head commit"], root);
  const head = git(["rev-parse", "HEAD"], root);
  return { base, head };
}

/** Create a git repo at `root` + a linked worktree at `root/linked` (branch `feature/linked`). */
function linkedWorktreeFixture(root: string): string {
  git(["init", "-q"], root);
  git(["config", "user.email", "sdd-cli-test@example.com"], root);
  git(["config", "user.name", "SDD CLI Test"], root);
  writeFileSync(join(root, "base.txt"), "base\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base commit"], root);
  // Inside the tmp root so the caller's single rmSync(root) cleans it up
  //(a sibling dir outside the tmp root leaked on every run).
  const linked = join(root, "linked");
  git(["worktree", "add", "-q", linked, "-b", "feature/linked"], root);
  return linked;
}

describe("mstar sdd workspace — resolve/ensure {SDD_DIR}", () => {
  test("plain non-Git dir fails closed (exit 1, nothing created)", async () => {
    const root = tmpRoot("mstar-sdd-ws-");
    try {
      const harnessDir = join(root, ".mstar");
      const result = runCli(["sdd", "workspace", "plan-1"], {
        cwd: root,
      });
      // why: Verified-discovery invariant: without a verified main worktree the
      // engine resolves and creates NO SDD tree — an explicit standalone
      // root must come via CONTROL_ROOT.
      expect(result.exitCode).toBe(1);
      expectEnvelopeMessage(result, "cannot verify the main worktree");
      expectEnvelopeMessage(result, "MSTAR_CONTROL_ROOT");
      expect(existsSync(harnessDir)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("linked worktree discovers the main worktree — SDD tree created at main, none under the linked checkout", async () => {
    const root = tmpRoot("mstar-sdd-ws-main-");
    try {
      const linked = linkedWorktreeFixture(root);
      const result = runCli(["sdd", "workspace", "plan-1"], { cwd: linked });
      // Git-derived main discovery (first worktree record) reaches main from
      // a linked checkout: the SDD tree lands THERE — never a second
      // process-SSOT tree under the feature checkout.
      expect(result.exitCode).toBe(0);
      const expected = realpathSync(join(root, ".mstar", "sdd", "plan-1"));
      expect(envelopeOf(result)).toMatchObject({ status: "ok", data: { sddDir: expected } });
      expect(existsSync(join(root, ".mstar", "sdd", "plan-1"))).toBe(true);
      expect(existsSync(join(linked, ".mstar"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("linked worktree + CONTROL_ROOT → exit 0, SDD dir under <control root>/.mstar", async () => {
    const root = tmpRoot("mstar-sdd-ws-ctrl-");
    try {
      const linked = linkedWorktreeFixture(root);
      const harnessDir = join(root, ".mstar");
      const result = runCli(["sdd", "workspace", "plan-1", root], {
        cwd: linked,
      });
      expect(result.exitCode).toBe(0);
      expect(envelopeOf(result)).toMatchObject({
        status: "ok",
        data: { sddDir: realpathSync(join(harnessDir, "sdd", "plan-1")) },
      });
      expect(existsSync(join(harnessDir, "sdd", "plan-1"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("CONTROL_ROOT that is not a directory → exit 1 with engine message", async () => {
    const root = tmpRoot("mstar-sdd-ws-bad-");
    try {
      const result = runCli(["sdd", "workspace", "plan-1", join(root, "nope")], { cwd: root });
      expect(result.exitCode).toBe(1);
      expectEnvelopeMessage(result, "CONTROL_ROOT");
      expectEnvelopeMessage(result, "not a directory");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("missing <plan-id> → exit 2 usage error(commander must not bypass the ported exit-2 usage contract)", async () => {
    const root = tmpRoot("mstar-sdd-ws-usage-");
    try {
      const result = runCli(["sdd", "workspace"], { cwd: root });
      expect(result.exitCode).toBe(2);
      expectUsageDiagnostic(result, "planId");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("mstar sdd task-brief — extract `## Task N` sections", () => {
  test("existing task → exit 0, outfile holds the section (fenced fake headings ignored)", async () => {
    const root = tmpRoot("mstar-sdd-brief-");
    try {
      const planFile = join(root, "plan.md");
      writeFileSync(planFile, SAMPLE_PLAN);
      const outfile = join(root, "task-2-brief.md");
      const result = runCli(["sdd", "task-brief", planFile, "2", outfile]);
      expect(result.exitCode).toBe(0);
      expect(envelopeOf(result)).toMatchObject({ status: "ok", data: { outfile } });
      const content = readFileSync(outfile, "utf8");
      expect(content).toContain("### Task 2: second task");
      expect(content).toContain("- [ ] step three");
      expect(content).toContain("- [ ] step four");
      expect(content).toContain("goal_contract_revision: r1");
      expect(content).toContain("- GC-1");
      expect(content).not.toContain("### Task 3");
      expect(content).not.toContain("hidden behind a fence");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("missing task N → exit 3, outfile not created (zero-write; default-dir case covered by engine suite)", async () => {
    const root = tmpRoot("mstar-sdd-brief-");
    try {
      const planFile = join(root, "plan.md");
      writeFileSync(planFile, SAMPLE_PLAN);
      const outfile = join(root, "task-9-brief.md");
      const result = runCli(["sdd", "task-brief", planFile, "9", outfile]);
      expect(result.exitCode).toBe(3);
      expectEnvelopeMessage(result, "task 9 not found");
      expect(existsSync(outfile)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("non-integer task number → exit 2 usage error", async () => {
    const root = tmpRoot("mstar-sdd-brief-");
    try {
      const planFile = join(root, "plan.md");
      writeFileSync(planFile, SAMPLE_PLAN);
      const result = runCli(["sdd", "task-brief", planFile, "abc", join(root, "out.md")]);
      expect(result.exitCode).toBe(2);
      const envelope = expectUsageDiagnostic(result, "taskNumber");
      expect(envelope.details?.diagnostics?.find((entry) => entry.path === "taskNumber")?.message).toContain("positive integer");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("missing plan file → exit 2 usage error", async () => {
    const root = tmpRoot("mstar-sdd-brief-");
    try {
      const result = runCli(["sdd", "task-brief", join(root, "nope.md"), "1", join(root, "out.md")]);
      expect(result.exitCode).toBe(2);
      expectEnvelopeMessage(result, "no such plan file");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("no outfile + no SDD_DIR → exit 2 with guidance", async () => {
    const root = tmpRoot("mstar-sdd-brief-");
    try {
      const planFile = join(root, "plan.md");
      writeFileSync(planFile, SAMPLE_PLAN);
      const result = runCli(["sdd", "task-brief", planFile, "2"]);
      expect(result.exitCode).toBe(2);
      expectEnvelopeMessage(result, "set SDD_DIR or pass OUTFILE");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("no outfile + SDD_DIR env → writes {SDD_DIR}/task-N-brief.md", async () => {
    const root = tmpRoot("mstar-sdd-brief-");
    try {
      const planFile = join(root, "plan.md");
      writeFileSync(planFile, SAMPLE_PLAN);
      const sddDir = join(root, "sdd");
      const result = runCli(["sdd", "task-brief", planFile, "3"], { env: { SDD_DIR: sddDir } });
      expect(result.exitCode).toBe(0);
      expect(envelopeOf(result)).toMatchObject({
        status: "ok",
        data: { outfile: join(sddDir, "task-3-brief.md") },
      });
      expect(readFileSync(join(sddDir, "task-3-brief.md"), "utf8")).toContain("### Task 3: third task");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("missing required args → exit 2 usage error", async () => {
    const root = tmpRoot("mstar-sdd-brief-usage-");
    try {
      const result = runCli(["sdd", "task-brief"], { cwd: root });
      expect(result.exitCode).toBe(2);
      const envelope = expectUsageDiagnostic(result, "planFile");
      expect(envelope.details?.diagnostics?.map((entry) => entry.path).sort()).toEqual(["planFile", "taskNumber"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("mstar sdd review-package — commits + stat + diff -U10 for BASE..HEAD", () => {
  test("valid SHAs → exit 0, package file has header/commits/stat/diff", async () => {
    const root = tmpRoot("mstar-sdd-rp-");
    try {
      const { base, head } = gitFixture(root);
      const outfile = join(root, "review.diff");
      const result = runCli(["sdd", "review-package", base, head, outfile], { cwd: root });
      expect(result.exitCode).toBe(0);
      expect(envelopeOf(result)).toMatchObject({ status: "ok", data: { outfile } });
      const content = readFileSync(outfile, "utf8");
      expect(content).toContain(`# Review package: ${base}..${head}`);
      expect(content).toContain("## Commits");
      expect(content).toContain("head commit");
      expect(content).toContain("## Files changed");
      expect(content).toContain("## Diff");
      expect(content).toContain("CHANGED line four");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("bad BASE SHA → exit 2 with engine validation message", async () => {
    const root = tmpRoot("mstar-sdd-rp-");
    try {
      const { head } = gitFixture(root);
      const result = runCli(["sdd", "review-package", "deadbeef", head, join(root, "review.diff")], {
        cwd: root,
      });
      expect(result.exitCode).toBe(2);
      expectEnvelopeMessage(result, "bad BASE: deadbeef");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("no outfile + no SDD_DIR → exit 2 with guidance", async () => {
    const root = tmpRoot("mstar-sdd-rp-");
    try {
      const { base, head } = gitFixture(root);
      const result = runCli(["sdd", "review-package", base, head], { cwd: root });
      expect(result.exitCode).toBe(2);
      expectEnvelopeMessage(result, "set SDD_DIR or pass OUTFILE");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("missing BASE/HEAD → exit 2 usage error", async () => {
    const root = tmpRoot("mstar-sdd-rp-usage-");
    try {
      const result = runCli(["sdd", "review-package"], { cwd: root });
      expect(result.exitCode).toBe(2);
      const envelope = expectUsageDiagnostic(result, "base");
      expect(envelope.details?.diagnostics?.map((entry) => entry.path).sort()).toEqual(["base", "head"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// Spec-A3 bound execution surface: `sdd check-context`, `sdd exec` and `--context` on
// task-brief/review-package. Fixtures build disposable primary/control/
// feature checkouts with real `git worktree add` — never the real main
// checkout; the context JSON lives in the control sdd dir.
// ---------------------------------------------------------------------------

const PLAN_ID = "20260907-sdd-execution-paths";

interface ExecFixture {
  root: string;
  primary: string;
  control: string;
  feature: string;
  harnessDir: string;
  planFile: string;
  sddDir: string;
  ctxFile: string;
  workingBranch: string;
}

async function executionFixture(root: string, opts: { nested?: boolean } = {}): Promise<ExecFixture> {
  const primary = join(root, "primary");
  mkdirSync(primary);
  git(["init", "-q"], primary);
  git(["checkout", "-q", "-b", "main"], primary);
  git(["config", "user.email", "sdd-cli-test@example.com"], primary);
  git(["config", "user.name", "SDD CLI Test"], primary);
  writeFixtureRepoId(primary);
  writeFileSync(join(primary, "src-sentinel.txt"), "primary source sentinel\n");
  // Mirror the real default: control artifacts (.mstar/) are gitignored, so
  // the causal-replay suite can assert "sources clean" via git status while
  // bound producers legitimately write into the control sddDir.
  writeFileSync(join(primary, ".gitignore"), ".mstar/\n");
  git(["add", "-A"], primary);
  git(["commit", "-q", "-m", "primary base"], primary);

  const control = join(root, "control");
  git(["worktree", "add", "-q", "-b", "codex/iter-integration", control], primary);
  const workingBranch = `feature/${PLAN_ID}`;
  // Nested variant: the feature worktree lives INSIDE the control checkout
  // under an arbitrary folder name (the documented .worktrees layout) — the
  // checkout-identity gate must accept it without a name special-case.
  const feature = opts.nested ? join(control, "nested-checkouts", `wt-${PLAN_ID}`) : join(root, "feature");
  git(["worktree", "add", "-q", "-b", workingBranch, feature], primary);

  const harnessDir = join(control, ".mstar");
  const planFile = join(harnessDir, "plans", `${PLAN_ID}.md`);
  mkdirSync(dirname(planFile), { recursive: true });
  // A declared plan_id is required: taskBrief refuses a plan without one.
  // see docs/knowledge/conventions/plan-frontmatter-declarations.md
  writeFileSync(planFile, `---\nplan_id: ${PLAN_ID}\ngoal_contract_revision: r1\n---\n\n# Plan\n\n## Task 1\n\nSatisfies: GC-1\n\n- implement\n`);
  const sddDir = join(harnessDir, "sdd", PLAN_ID);
  mkdirSync(sddDir, { recursive: true });
  const ctxFile = join(sddDir, "context.json");
  writeFileSync(
    ctxFile,
    JSON.stringify({ planId: PLAN_ID, controlHarnessRoot: harnessDir, featureCwd: feature, workingBranch, planFile, sddDir }, null, 2),
  );
  // The SDD context resolver reads workflow facts from the ACTIVE execution
  // authority (issue #428): seed the store with one registered workflow whose
  // plan row is Todo/no-scope, so resolution runs through the same
  // branch-alignment arm production uses.
  const storeContext = { harnessDir };
  (await initializeStore(storeContext)).close();
  await ensureCollaborationAuthority(storeContext);
  await createExecutionWorkflow(
    { harnessDir, caller: { sessionId: "creator-plan", role: "coordinator", workflowId: "wf-plan" } },
    {
      entry: { id: "wf-plan", type: "plan", started_at: "2026-01-01T00:00:00.000Z", dir: "workflows/wf-plan" },
      snapshot: {
        schema_version: 1,
        id: "wf-plan",
        type: "plan",
        status: "running",
        started_at: "2026-01-01T00:00:00.000Z",
        updated_at: "2026-01-01T00:00:00.000Z",
        delivery_kind: "development",
        plans: [{ id: PLAN_ID, title: PLAN_ID, file: `plans/${PLAN_ID}.md`, status: "Todo" }],
      },
      expected: (await readExecutionState(storeContext)).token,
      operationId: "seed-wf-plan",
    },
  );
  return { root, primary, control, feature, harnessDir, planFile, sddDir, ctxFile, workingBranch };
}

/** Child fixture: records {cwd, argv} as JSON into its first argument. */
function childWriterFixture(root: string): string {
  const writer = join(root, "child-writer.mjs");
  writeFileSync(
    writer,
    "import { writeFileSync } from 'node:fs';\n" +
      "const [out, ...rest] = process.argv.slice(2);\n" +
      "writeFileSync(out, JSON.stringify({ cwd: process.cwd(), argv: rest }));\n",
  );
  return writer;
}

describe("mstar sdd check-context — gate one action seam (spec A3)", () => {
  test("help advertises --context/--kind/--target and the inputs the gate requires", () => {
    const result = runCli(["sdd", "check-context", "--help"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("--context");
    expect(result.stdout).toContain("--kind");
    expect(result.stdout).toContain("--target");
    expect(requiredInputs(result.stdout)).toBe("Required inputs: context, kind");
    const text = helpText(result.stdout);
    expect(text).toContain("planId (non-empty string)");
    expect(text).toContain("sddDir (absolute path)");
    expect(text).toContain("contextDocument");
  });

  test("launch kind passes from the control checkout (destination is gated, not the parent cwd)", async () => {
    const root = tmpRoot("mstar-sdd-cc-ok-");
    try {
      const f = await executionFixture(root);
      const result = runCli(["sdd", "check-context", "--context", f.ctxFile, "--kind", "launch"], { cwd: f.control });
      expect(result.exitCode).toBe(0);
      expect(envelopeOf(result)).toMatchObject({
        status: "ok",
        code: "sdd.check-context.ok",
        data: { kind: "launch", planId: PLAN_ID },
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("source kind from the control checkout fails the gate (exit 1, no write)", async () => {
    const root = tmpRoot("mstar-sdd-cc-src-");
    try {
      const f = await executionFixture(root);
      const result = runCli(
        ["sdd", "check-context", "--context", f.ctxFile, "--kind", "source", "--target", "src/probe.txt"],
        { cwd: f.control },
      );
      expect(result.exitCode).toBe(1);
      expect(envelopeOf(result)).toMatchObject({ status: "refused", code: "sdd.check-context.refused", exitCode: 1 });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("artifact escape is blocked before write (exit 1)", async () => {
    const root = tmpRoot("mstar-sdd-cc-esc-");
    try {
      const f = await executionFixture(root);
      symlinkSync(f.primary, join(realpathSync(f.sddDir), "escape"));
      const result = runCli(
        ["sdd", "check-context", "--context", f.ctxFile, "--kind", "artifact", "--target", join(realpathSync(f.sddDir), "escape", "x.md")],
        { cwd: f.control },
      );
      expect(result.exitCode).toBe(1);
      expect(envelopeOf(result)).toMatchObject({ status: "refused", code: "sdd.check-context.refused", exitCode: 1 });
      expect(existsSync(join(f.primary, "x.md"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("usage errors exit 2: missing --context, missing --kind, bad kind, relative/missing/unparseable context file", async () => {
    const root = tmpRoot("mstar-sdd-cc-usage-");
    try {
      const f = await executionFixture(root);
      const missingContext = runCli(["sdd", "check-context", "--kind", "launch"], { cwd: root });
      expect(missingContext.exitCode).toBe(2);
      expectUsageDiagnostic(missingContext, "context");

      const missingBoth = runCli(["sdd", "check-context"], { cwd: root });
      expect(missingBoth.exitCode).toBe(2);
      const both = expectUsageDiagnostic(missingBoth, "context");
      expect(both.details?.diagnostics?.map((entry) => entry.path).sort()).toEqual(["context", "kind"]);

      const missingKind = runCli(["sdd", "check-context", "--context", f.ctxFile], { cwd: f.control });
      expect(missingKind.exitCode).toBe(2);
      expectUsageDiagnostic(missingKind, "kind");

      const badKind = runCli(["sdd", "check-context", "--context", f.ctxFile, "--kind", "rename"], { cwd: f.control });
      expect(badKind.exitCode).toBe(2);
      expectEnvelopeMessage(badKind, 'Rejected --kind: expected source | artifact | launch; received rename');

      const relativeCtx = runCli(["sdd", "check-context", "--context", "relative/context.json", "--kind", "launch"], { cwd: f.control });
      expect(relativeCtx.exitCode).toBe(2);
      const relative = expectUsageDiagnostic(relativeCtx, "context");
      expect(relative.details?.diagnostics?.find((entry) => entry.path === "context")?.message).toContain("absolute");

      const noFile = runCli(["sdd", "check-context", "--context", join(root, "no-such.json"), "--kind", "launch"], { cwd: root });
      expect(noFile.exitCode).toBe(1);
      expectEnvelopeMessage(noFile, "no such file or directory");

      const badJson = join(root, "bad.json");
      writeFileSync(badJson, "{ not json");
      const unparseable = runCli(["sdd", "check-context", "--context", badJson, "--kind", "launch"], { cwd: root });
      expect(unparseable.exitCode).toBe(1);
      expectEnvelopeMessage(unparseable, "JSON Parse error");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("mstar sdd checkpoint — foreign flag aggregation", () => {
  test("a sibling flag and the missing fields share one usage envelope", () => {
    const result = runCli(["sdd", "checkpoint", "--reset"]);
    expect(result.exitCode).toBe(2);
    const envelope = expectUsageDiagnostic(result, "reset");
    const paths = (envelope.details?.diagnostics ?? []).map((diagnostic) => diagnostic.path);
    expect(paths).toEqual(expect.arrayContaining(["context", "phase"]));
  });

  test("every foreign flag and the missing fields share one usage envelope", () => {
    const result = runCli(["sdd", "checkpoint", "--reset", "--reconciled"]);
    expect(result.exitCode).toBe(2);
    const envelope = expectUsageDiagnostic(result, "reset");
    const paths = (envelope.details?.diagnostics ?? []).map((diagnostic) => diagnostic.path);
    expect(paths).toEqual(expect.arrayContaining(["reset", "reconciled", "context", "phase"]));
  });

  test("a short foreign flag keeps its spelling", () => {
    const result = runCli(["sdd", "checkpoint", "-n"]);
    expect(result.exitCode).toBe(2);
    const envelope = expectUsageDiagnostic(result, "-n");
    const diagnostic = (envelope.details?.diagnostics ?? []).find((entry) => entry.path === "-n");
    expect(diagnostic).toMatchObject({ code: "commander.unknownOption", received: "-n" });
  });

  test("a sibling option's operand is not the selected action's positional", () => {
    const result = runCli(["sdd", "task-brief", "--kind", "artifact"]);
    expect(result.exitCode).toBe(2);
    const envelope = expectUsageDiagnostic(result, "kind");
    const paths = (envelope.details?.diagnostics ?? []).map((diagnostic) => diagnostic.path);
    expect(paths).toEqual(expect.arrayContaining(["kind", "planFile", "taskNumber"]));
  });

  test("an inline sibling value does not consume the following positionals", () => {
    const result = runCli(["sdd", "task-brief", "--kind=artifact", join(tmpdir(), "plan.md"), "1"]);
    expect(result.exitCode).toBe(2);
    const envelope = JSON.parse(result.stdout) as {
      details?: { diagnostics?: Array<{ code: string; path?: string }> };
    };
    expect(envelope.details?.diagnostics).toHaveLength(1);
    expect(envelope.details?.diagnostics?.[0]?.code).toBe("commander.unknownOption");
  });
});

describe("mstar sdd exec — bound argv launcher (spec A3)", () => {
  test("help advertises --context and the literal argv placement after --", () => {
    const result = runExec(["sdd", "exec", "--help"]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("--context");
    expect(result.stdout).toContain("--");
  });

  test("child runs in the feature worktree; argv literal with spaces/$()/backticks arrives unchanged (no shell)", async () => {
    const root = tmpRoot("mstar-sdd-exec-literal-");
    try {
      const f = await executionFixture(root);
      const writer = childWriterFixture(root);
      const record = join(root, "record.json");
      const result = runExec(
        ["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, writer, record, "a b", "$(touch pwn.txt)", "`touch pwn.txt`", "*"],
        { cwd: f.control },
      );
      expect(result.exitCode).toBe(0);
      const doc = JSON.parse(readFileSync(record, "utf8")) as { cwd: string; argv: string[] };
      expect(doc.cwd).toBe(realpathSync(f.feature));
      expect(doc.argv).toEqual(["a b", "$(touch pwn.txt)", "`touch pwn.txt`", "*"]);
      // No shell ever ran: the command substitutions left nothing behind.
      expect(existsSync(join(f.feature, "pwn.txt"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("parent and child derive elapsed time from ONE run origin; completion is not a verified pass", async () => {
    const root = tmpRoot("mstar-sdd-exec-run-origin-");
    try {
      const f = await executionFixture(root);
      // see packages/engine/src/domains/workflow/run-outcome.ts (readRunOrigin) — the child imports the real accessor, so this proves a consumer of the published origin, not a second origin minted for the test.
      const accessor = resolve(import.meta.dir, "../../engine/src/domains/workflow/run-outcome.ts");
      const childScript = join(root, "run-origin-child.mjs");
      const record = join(root, "run-origin.json");
      writeFileSync(
        childScript,
        `import { createRunResourceContext, readRunOrigin } from ${JSON.stringify(accessor)};\n` +
          "import { writeFileSync } from 'node:fs';\n" +
          "const context = createRunResourceContext({ ...readRunOrigin(process.env), now: Date.now() });\n" +
          `writeFileSync(${JSON.stringify(record)}, JSON.stringify(context));\n`,
      );
      const result = runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, childScript], { cwd: f.control });
      expect(result.exitCode).toBe(0);
      const run = envelopeOf(result).data?.run as { context: { runId: string; startedAt: string }; outcome: { status: string } };
      const child = JSON.parse(readFileSync(record, "utf8")) as { runId: string; startedAt: string; elapsedMs: number };
      expect([child.runId, child.startedAt]).toEqual([run.context.runId, run.context.startedAt]);
      expect(child.elapsedMs).toBeGreaterThanOrEqual(0);
      expect(run.outcome.status).toBe("completed");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an inherited run origin is reused, and the supervisor's unsupported stop facts are disclosed", async () => {
    const root = tmpRoot("mstar-sdd-exec-inherited-origin-");
    try {
      const f = await executionFixture(root);
      const accessor = resolve(import.meta.dir, "../../engine/src/domains/workflow/run-outcome.ts");
      const record = join(root, "inherited-run-origin.json");
      const childScript = join(root, "inherited-run-origin-child.mjs");
      writeFileSync(
        childScript,
        `import { readRunOrigin } from ${JSON.stringify(accessor)};\n` +
          "import { writeFileSync } from 'node:fs';\n" +
          `writeFileSync(${JSON.stringify(record)}, JSON.stringify(readRunOrigin(process.env)));\n`,
      );
      const inherited = { runId: "run-lead-7", startedAt: "2026-12-10T00:00:00.000Z" };
      const result = runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, childScript], {
        cwd: f.control,
        env: { MSTAR_RUN_ORIGIN: JSON.stringify(inherited) },
      });
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(readFileSync(record, "utf8"))).toEqual(inherited);
      expect(envelopeOf(result).data).toMatchObject({
        run: {
          context: inherited,
          outcome: { status: "completed" },
          supervision: { supported: false, reason: expect.stringContaining("no cap or wall-clock timeout") },
        },
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a nested sdd exec launch derives from the same origin as its launcher", async () => {
    const root = tmpRoot("mstar-sdd-exec-nested-origin-");
    try {
      const f = await executionFixture(root);
      const record = join(root, "nested-run-origin.json");
      const childScript = join(root, "nested-run-origin-child.mjs");
      writeFileSync(
        childScript,
        "import { execFileSync } from 'node:child_process';\n" +
          "import { writeFileSync } from 'node:fs';\n" +
          `const nested = execFileSync(process.execPath, ["run", ${JSON.stringify(CLI_ENTRY)}, "sdd", "exec", "--context", ${JSON.stringify(f.ctxFile)}, "--", process.execPath, "-e", "process.exit(0)"], { cwd: ${JSON.stringify(f.control)}, env: process.env, encoding: "utf8" });\n` +
          `writeFileSync(${JSON.stringify(record)}, JSON.stringify({ own: JSON.parse(process.env.MSTAR_RUN_ORIGIN), nested: JSON.parse(nested).data.run.context }));\n`,
      );
      const result = runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, childScript], { cwd: f.control });
      expect(result.exitCode).toBe(0);
      const nested = JSON.parse(readFileSync(record, "utf8")) as { own: { runId: string; startedAt: string }; nested: { runId: string; startedAt: string } };
      expect(nested.nested).toMatchObject(nested.own);
      expect(envelopeOf(result).data).toMatchObject({ run: { context: nested.own } });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a launch with no inherited origin refuses before the child starts and names its recovery", async () => {
    const root = tmpRoot("mstar-sdd-exec-missing-origin-");
    try {
      const f = await executionFixture(root);
      const writer = childWriterFixture(root);
      const probe = join(f.feature, "probe-missing-origin.json");
      const refused = runCli(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, writer, probe], { cwd: f.control });
      expect(refused.exitCode).toBe(1);
      const envelope = envelopeOf(refused);
      expect(envelope).toMatchObject({ status: "refused", code: "sdd.exec.run-origin-missing", exitCode: 1 });
      expect(envelope.message).toContain("MSTAR_RUN_ORIGIN");
      expect(envelope.message).toContain("no operation can add the origin to an already-running lead");
      // see packages/commands/src/families/process.ts (failure) - the recovery states the true boundary and both executable routes.
      // The recovery now comes from the live registry (env action).
      expect(envelope.details?.recovery).toContain("Publish a run origin in the launcher environment");
      expect(envelope.details?.recovery).toContain("mstar session origin --shell");
      expect(envelope.details?.recovery).toContain("rerun the SDD launch");
      expect(existsSync(probe)).toBe(false);

      // see packages/commands/src/families/process.ts (inheritedRunOrigin) — the named recovery republishes the lead's origin.
      const recovered = runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, writer, probe], { cwd: f.control });
      expect(recovered.exitCode).toBe(0);
      expect(existsSync(probe)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a corrupted inherited origin refuses and the same standalone new-run route recovers", async () => {
    const root = tmpRoot("mstar-sdd-exec-invalid-origin-");
    try {
      const f = await executionFixture(root);
      const writer = childWriterFixture(root);
      const probe = join(f.feature, "probe-invalid-origin.json");
      const refused = runCli(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, writer, probe], {
        cwd: f.control,
        env: { MSTAR_RUN_ORIGIN: "{ not json" },
      });
      expect(refused.exitCode).toBe(1);
      const envelope = envelopeOf(refused);
      expect(envelope).toMatchObject({ status: "refused", code: "sdd.exec.run-origin-invalid", exitCode: 1 });
      // see packages/commands/src/families/process.ts (failure) — both the standalone new-run route and the managed restart are named, with the elapsed-time loss stated.
      const recovery = envelope.details?.recovery;
      expect(recovery).toContain("mstar session origin --shell");
      expect(recovery).toContain("restart the standalone launcher");
      expect(recovery).toContain("new run");
      expect(recovery).toContain("elapsed time");
      expect(recovery).toContain("mstar session run");
      expect(existsSync(probe)).toBe(false);

      const line = runCli(["session", "origin", "--shell"]).stdout.trimEnd();
      const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
      const script = `${line}\n${quote(process.execPath)} run ${quote(CLI_ENTRY)} sdd exec --context ${quote(f.ctxFile)} -- ${quote(process.execPath)} ${quote(writer)} ${quote(probe)}`;
      const recovered = JSON.parse(execFileSync("/bin/sh", ["-c", script], { cwd: f.control, env: cliEnv(), encoding: "utf8" })) as { status: string };
      expect(recovered.status).toBe("ok");
      expect(existsSync(probe)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  // see packages/commands/test/process.test.ts (SIGSEGV supervisor fixture) — real SIGSEGV children make CI collect core dumps and stall cleanup.
  test("a child's own SIGTERM is an interrupted run, never a timeout", async () => {
    const root = tmpRoot("mstar-sdd-exec-signal-");
    try {
      const f = await executionFixture(root);
      const result = runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, "-e", "process.kill(process.pid, 'SIGTERM')"], { cwd: f.control });
      expect(result.exitCode).toBe(128 + 15);
      const envelope = JSON.parse(result.stdout) as { status: string; details?: Record<string, unknown> };
      expect(envelope.status).toBe("error");
      expect(envelope.details).toMatchObject({
        signal: "SIGTERM",
        run: {
          outcome: { status: "interrupted", limits: [] },
          supervision: { supported: false },
        },
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 30000);

  test("context failure exits 1 and launches no child", async () => {
    const root = tmpRoot("mstar-sdd-exec-gate-");
    try {
      const f = await executionFixture(root);
      const writer = childWriterFixture(root);
      // Branch swap after the context file was written: the child itself is
      // the probe (it would write the probe file as its first action).
      git(["checkout", "-q", "-b", "feature/detour"], f.feature);
      const probe = join(f.feature, "probe-should-not-exist.json");
      const result = runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, writer, probe], { cwd: f.control });
      expect(result.exitCode).toBe(1);
      expect(envelopeOf(result)).toMatchObject({ status: "error", code: "sdd.exec.refused", exitCode: 1 });
      expect(existsSync(probe)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("child exit 7 returns 7; spawn-not-found returns 127", async () => {
    const root = tmpRoot("mstar-sdd-exec-exit-");
    try {
      const f = await executionFixture(root);
      const exit7 = runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, "-e", "process.exit(7)"], { cwd: f.control });
      expect(exit7.exitCode).toBe(7);
      const notFound = runExec(["sdd", "exec", "--context", f.ctxFile, "--", "definitely-not-a-real-binary-xyz"], { cwd: f.control });
      expect(notFound.exitCode).toBe(127);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("SIGTERM is forwarded and the launcher settles at 128+15 (fixture child cleaned)", async () => {
    const root = tmpRoot("mstar-sdd-exec-term-");
    try {
      const f = await executionFixture(root);
      // The child announces startup (handlers are installed before the child
      // can possibly run), so the kill below can only take the forwarding
      // path — never a vacuous default-disposition death.
      const marker = join(root, "child-started.txt");
      const childScript = join(root, "sleepy-child.mjs");
      writeFileSync(
        childScript,
        "import { writeFileSync } from 'node:fs';\n" +
          `writeFileSync(${JSON.stringify(marker)}, "started\\n");\n` +
          "setInterval(() => {}, 1000);\n",
      );
      const proc = Bun.spawn(
        [process.execPath, "run", CLI_ENTRY, "sdd", "exec", "--context", f.ctxFile, "--", process.execPath, childScript],
        { cwd: f.control, env: cliEnv({ MSTAR_RUN_ORIGIN: JSON.stringify(LEAD_RUN_ORIGIN) }), stdin: "ignore", stdout: "ignore", stderr: "ignore" },
      );
      const deadline = Date.now() + 10_000;
      while (!existsSync(marker) && Date.now() < deadline) await Bun.sleep(50);
      expect(existsSync(marker)).toBe(true);
      proc.kill("SIGTERM");
      expect(await proc.exited).toBe(128 + 15);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("usage errors exit 2: no --context, no argv after --, relative --context", async () => {
    const root = tmpRoot("mstar-sdd-exec-usage-");
    try {
      const f = await executionFixture(root);
      const noContext = runExec(["sdd", "exec"], { cwd: root });
      expect(noContext.exitCode).toBe(2);
      expectUsageDiagnostic(noContext, "argv");

      const noArgv = runExec(["sdd", "exec", "--context", f.ctxFile], { cwd: f.control });
      expect(noArgv.exitCode).toBe(2);
      expectUsageDiagnostic(noArgv, "argv");

      const relativeCtx = runExec(["sdd", "exec", "--context", "ctx.json", "--", "true"], { cwd: f.control });
      expect(relativeCtx.exitCode).toBe(2);
      expect(JSON.parse(relativeCtx.stdout)).toMatchObject({
        status: "usage",
        code: "command.invalid-input",
        exitCode: 2,
        details: {
          helpRoute: expect.any(String),
          recovery: expect.any(String),
        },
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("mstar run origin — a new run's origin for a standalone launcher", () => {
  test("prints a new origin as JSON with an executable export line, and every invocation is a new run", () => {
    const first = runCli(["session", "origin"]);
    expect(first.exitCode).toBe(0);
    const envelope = envelopeOf(first);
    expect(envelope).toMatchObject({ status: "ok", code: "session.origin.ok" });
    const data = envelope.data as { origin: { runId: string; startedAt: string }; export: string };
    expect(data.origin.runId.length).toBeGreaterThan(0);
    expect(new Date(data.origin.startedAt).toISOString()).toBe(data.origin.startedAt);
    const exported = /^export MSTAR_RUN_ORIGIN='(.*)'$/.exec(data.export)?.[1];
    expect(exported).toBeDefined();
    expect(JSON.parse(exported!)).toEqual(data.origin);

    const second = runCli(["session", "origin"]);
    const other = envelopeOf(second).data as { origin: { runId: string } };
    expect(other.origin.runId).not.toBe(data.origin.runId);
  });

  test("--shell prints exactly one raw export line, and /bin/sh runs it as the launcher's origin", async () => {
    const root = tmpRoot("mstar-run-origin-shell-");
    try {
      const f = await executionFixture(root);
      const accessor = resolve(import.meta.dir, "../../engine/src/domains/workflow/run-outcome.ts");
      const record = join(root, "shell-origin-child.json");
      const originFile = join(root, "shell-origin.json");
      const childScript = join(root, "shell-origin-child.mjs");
      writeFileSync(
        childScript,
        `import { readRunOrigin } from ${JSON.stringify(accessor)};\n` +
          "import { writeFileSync } from 'node:fs';\n" +
          `writeFileSync(${JSON.stringify(record)}, JSON.stringify(readRunOrigin(process.env)));\n`,
      );
      const raw = runCli(["session", "origin", "--shell"]);
      expect(raw.exitCode).toBe(0);
      const line = raw.stdout.trimEnd();
      expect(line.split("\n")).toHaveLength(1);
      expect(line).toMatch(/^export MSTAR_RUN_ORIGIN='.*'$/);
      const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
      const script = `${line}\nprintf '%s' "$MSTAR_RUN_ORIGIN" > ${quote(originFile)}\n${quote(process.execPath)} run ${quote(CLI_ENTRY)} sdd exec --context ${quote(f.ctxFile)} -- ${quote(process.execPath)} ${quote(childScript)}`;
      const launched = JSON.parse(execFileSync("/bin/sh", ["-c", script], { cwd: f.control, env: cliEnv(), encoding: "utf8" })) as {
        status: string;
        data: { run: { context: unknown } };
      };
      expect(launched.status).toBe("ok");
      const origin = JSON.parse(readFileSync(originFile, "utf8")) as { runId: string; startedAt: string };
      expect(origin.runId.length).toBeGreaterThan(0);
      expect(new Date(origin.startedAt).toISOString()).toBe(origin.startedAt);
      expect(JSON.parse(readFileSync(record, "utf8"))).toEqual(origin);
      expect(launched.data.run.context).toMatchObject(origin);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("mstar sdd checkpoint/resume — resumable boundary state", () => {
  test("a restarted shell settles the recorded attempt and resume returns its origin", async () => {
    const root = tmpRoot("mstar-sdd-resume-origin-");
    try {
      const f = await executionFixture(root);
      const sddDir = realpathSync(f.sddDir);
      const origin = { runId: "run-cli-lead", startedAt: "2026-12-10T00:00:00.000Z" };
      const started = runExec(["sdd", "checkpoint", "--context", f.ctxFile, "--phase", "started", "--task", "1", "--operation", "op-1"], {
        cwd: f.control,
        env: { MSTAR_RUN_ORIGIN: JSON.stringify(origin) },
      });
      expect(started.exitCode).toBe(0);
      // see packages/cli/test/harness.ts (cliEnv) — a restarted shell inherits no origin unless the case re-pins it.
      const settled = runCli(["sdd", "checkpoint", "--context", f.ctxFile, "--phase", "settled", "--task", "1", "--operation", "op-1", "--outcome", "capped"], { cwd: f.control });
      expect(settled.exitCode).toBe(0);
      expect(JSON.parse(readFileSync(join(sddDir, "resume-checkpoint.json"), "utf8"))).toMatchObject({
        runId: origin.runId,
        startedAt: origin.startedAt,
        operation: { id: "op-1", task: 1, phase: "settled", outcome: "capped" },
      });
      const resumed = runCli(["sdd", "resume", "--context", f.ctxFile], { cwd: f.control });
      expect(resumed.exitCode).toBe(0);
      expect(envelopeOf(resumed).data).toMatchObject({ status: "resume", next: 1, origin });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("sdd exec records and settles a paired attempt, refuses a live one before spawning, and reports an unpaired launch unresumable", async () => {
    const root = tmpRoot("mstar-sdd-exec-attempt-");
    try {
      const f = await executionFixture(root);
      const sddDir = realpathSync(f.sddDir);
      const checkpointFile = join(sddDir, "resume-checkpoint.json");
      const writer = childWriterFixture(root);
      const paired = join(f.feature, "probe-paired.json");
      const first = runExec(["sdd", "exec", "--context", f.ctxFile, "--task", "1", "--operation", "op-cli-1", "--", process.execPath, writer, paired], { cwd: f.control });
      expect(first.exitCode).toBe(0);
      expect(envelopeOf(first).data?.run).toMatchObject({ context: { resume: { supported: true, handle: "op-cli-1" } } });
      expect(JSON.parse(readFileSync(checkpointFile, "utf8"))).toMatchObject({
        runId: LEAD_RUN_ORIGIN.runId,
        operation: { id: "op-cli-1", task: 1, phase: "settled", outcome: "completed" },
      });

      // see skills/mstar-sdd/references/file-handoffs.md (Bound child launch) - a live attempt blocks the next launch before the child can start.
      const live = JSON.parse(readFileSync(checkpointFile, "utf8")) as Record<string, unknown>;
      writeFileSync(checkpointFile, JSON.stringify({ ...live, operation: { id: "op-live", task: 1, phase: "started" } }));
      const probeLive = join(f.feature, "probe-live.json");
      const refused = runExec(["sdd", "exec", "--context", f.ctxFile, "--task", "1", "--operation", "op-cli-2", "--", process.execPath, writer, probeLive], { cwd: f.control });
      expect(refused.exitCode).toBe(1);
      expect(envelopeOf(refused)).toMatchObject({ status: "refused", code: "resume.ambiguous-operation" });
      expect(existsSync(probeLive)).toBe(false);

      const unpaired = join(f.feature, "probe-unpaired.json");
      const unpairedLaunch = runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, writer, unpaired], { cwd: f.control });
      expect(unpairedLaunch.exitCode).toBe(0);
      expect(envelopeOf(unpairedLaunch).data?.run).toMatchObject({ context: { resume: { supported: false } } });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a run clock behind the shared origin keeps the child's own result", async () => {
    const root = tmpRoot("mstar-sdd-exec-clock-");
    try {
      const f = await executionFixture(root);
      const refused = runCli(
        ["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, "-e", "console.log('child-out'); process.exit(3)"],
        { cwd: f.control, env: { MSTAR_RUN_ORIGIN: JSON.stringify({ runId: "run-future", startedAt: "2099-01-01T00:00:00.000Z" }) } },
      );
      expect(refused.exitCode).toBe(1);
      const envelope = envelopeOf(refused);
      expect(envelope).toMatchObject({ status: "refused", code: "sdd.exec.run-clock-invalid", exitCode: 1 });
      // see packages/commands/src/families/process.ts (sdd.exec) - the child already ran, so its output and status survive the unmeasurable clock.
      expect(envelope.details).toMatchObject({ stdout: expect.stringContaining("child-out"), exitCode: 3 });
      expect(envelope.message).toContain("behind the shared run origin");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("mstar sdd task-brief/review-package --context — bound artifact producers (spec A3)", () => {
  test("help advertises required positionals, optional outfile, and the context document", () => {
    const briefHelp = runCli(["sdd", "task-brief", "--help"]);
    expect(briefHelp.exitCode).toBe(0);
    expect(briefHelp.stdout).toContain("--context");
    expect(briefHelp.stdout).toContain("[planFile]");
    expect(briefHelp.stdout).toContain("[outfile]");
    expect(requiredInputs(briefHelp.stdout)).toBe("Required inputs: planFile, taskNumber");
    const briefText = helpText(briefHelp.stdout);
    expect(briefText).toContain("planId (non-empty string)");
    expect(briefText).toContain("sddDir (absolute path)");
    expect(briefText).toContain("contextDocument");
    const rpHelp = runCli(["sdd", "review-package", "--help"]);
    expect(rpHelp.exitCode).toBe(0);
    expect(rpHelp.stdout).toContain("--context");
    expect(rpHelp.stdout).toContain("[base]");
    expect(rpHelp.stdout).toContain("[outfile]");
    expect(requiredInputs(rpHelp.stdout)).toBe("Required inputs: base, head");
    const workspaceHelp = runCli(["sdd", "workspace", "--help"]);
    expect(workspaceHelp.exitCode).toBe(0);
    expect(workspaceHelp.stdout).toContain("[controlRoot]");
    expect(requiredInputs(workspaceHelp.stdout)).toBe("Required inputs: planId");
  });

  test("bound task-brief writes into the control sddDir without SDD_DIR and prints an absolute path", async () => {
    const root = tmpRoot("mstar-sdd-brief-ctx-");
    try {
      const f = await executionFixture(root);
      const result = runCli(["sdd", "task-brief", f.planFile, "1", "--context", f.ctxFile], { cwd: f.control });
      expect(result.exitCode).toBe(0);
      const expected = realpathSync(join(f.sddDir, "task-1-brief.md"));
      expect(envelopeOf(result)).toMatchObject({ status: "ok", data: { outfile: expected } });
      expect(readFileSync(expected, "utf8")).toContain("- implement");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("bound review-package probes the feature worktree and lands in the control sddDir", async () => {
    const root = tmpRoot("mstar-sdd-rp-ctx-");
    try {
      const f = await executionFixture(root);
      writeFileSync(join(f.feature, "feature-file.txt"), "feature change\n");
      git(["add", "-A"], f.feature);
      git(["commit", "-q", "-m", "feature commit"], f.feature);
      const base = git(["rev-parse", "main"], f.primary);
      const head = git(["rev-parse", "HEAD"], f.feature);
      const result = runCli(["sdd", "review-package", base, head, "--context", f.ctxFile], { cwd: f.control });
      expect(result.exitCode).toBe(0);
      const expected = realpathSync(join(f.sddDir, `review-${base.slice(0, 7)}..${head.slice(0, 7)}.diff`));
      expect(envelopeOf(result)).toMatchObject({ status: "ok", data: { outfile: expected } });
      expect(readFileSync(expected, "utf8")).toContain("feature-file.txt");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("bound review-package refuses an artifact outside the plan (exit 1, nothing written)", async () => {
    const root = tmpRoot("mstar-sdd-rp-ctx-esc-");
    try {
      const f = await executionFixture(root);
      writeFileSync(join(f.feature, "feature-file.txt"), "feature change\n");
      git(["add", "-A"], f.feature);
      git(["commit", "-q", "-m", "feature commit"], f.feature);
      const base = git(["rev-parse", "main"], f.primary);
      const head = git(["rev-parse", "HEAD"], f.feature);
      const destination = join(f.control, "elsewhere.diff");
      const result = runCli(["sdd", "review-package", base, head, destination, "--context", f.ctxFile], { cwd: f.control });
      expect(result.exitCode).toBe(1);
      expect(envelopeOf(result)).toMatchObject({ status: "refused", exitCode: 1 });
      expect(existsSync(destination)).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// Nested layout: the feature worktree is a real
// linked worktree created INSIDE the control checkout under an arbitrary
// folder name (the documented .worktrees layout). The bound surface must
// accept it as a distinct checkout — no .worktrees name special-case — and
// keep every containment behavior: child writes land in the nested feature
// only, artifacts stay under the control sddDir, and a source action from
// the control cwd is still refused.
// ---------------------------------------------------------------------------

describe("mstar sdd bound surface with a nested feature worktree", () => {
  test("check-context launch passes for the nested feature (exit 0)", async () => {
    const root = tmpRoot("mstar-sdd-nested-launch-");
    try {
      const f = await executionFixture(root, { nested: true });
      const result = runCli(["sdd", "check-context", "--context", f.ctxFile, "--kind", "launch"], { cwd: f.control });
      expect(result.exitCode).toBe(0);
      expect(envelopeOf(result)).toMatchObject({
        status: "ok",
        code: "sdd.check-context.ok",
        data: { kind: "launch", planId: PLAN_ID },
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("source action from the control cwd is still refused for the nested feature (exit 1)", async () => {
    const root = tmpRoot("mstar-sdd-nested-source-");
    try {
      const f = await executionFixture(root, { nested: true });
      const result = runCli(
        ["sdd", "check-context", "--context", f.ctxFile, "--kind", "source", "--target", "src/probe.txt"],
        { cwd: f.control },
      );
      expect(result.exitCode).toBe(1);
      expect(envelopeOf(result)).toMatchObject({ status: "refused", code: "sdd.check-context.refused", exitCode: 1 });
      expect(existsSync(join(f.feature, "src", "probe.txt"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("bound task-brief --context lands in the control sddDir for the nested feature (exit 0)", async () => {
    const root = tmpRoot("mstar-sdd-nested-brief-");
    try {
      const f = await executionFixture(root, { nested: true });
      const result = runCli(["sdd", "task-brief", f.planFile, "1", "--context", f.ctxFile], { cwd: f.control });
      expect(result.exitCode).toBe(0);
      const expected = realpathSync(join(f.sddDir, "task-1-brief.md"));
      expect(envelopeOf(result)).toMatchObject({ status: "ok", data: { outfile: expected } });
      expect(readFileSync(expected, "utf8")).toContain("- implement");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("bound review-package probes the nested feature and lands in the control sddDir (exit 0)", async () => {
    const root = tmpRoot("mstar-sdd-nested-rp-");
    try {
      const f = await executionFixture(root, { nested: true });
      writeFileSync(join(f.feature, "feature-file.txt"), "feature change\n");
      git(["add", "-A"], f.feature);
      git(["commit", "-q", "-m", "feature commit"], f.feature);
      const base = git(["rev-parse", "main"], f.primary);
      const head = git(["rev-parse", "HEAD"], f.feature);
      const result = runCli(["sdd", "review-package", base, head, "--context", f.ctxFile], { cwd: f.control });
      expect(result.exitCode).toBe(0);
      const expected = realpathSync(join(f.sddDir, `review-${base.slice(0, 7)}..${head.slice(0, 7)}.diff`));
      expect(envelopeOf(result)).toMatchObject({ status: "ok", data: { outfile: expected } });
      expect(readFileSync(expected, "utf8")).toContain("feature-file.txt");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("bound exec child runs in the nested feature; the sentinel lands there and nowhere else", async () => {
    const root = tmpRoot("mstar-sdd-nested-exec-");
    try {
      const f = await executionFixture(root, { nested: true });
      const writer = childWriterFixture(root);
      const record = join(f.sddDir, "child-record.json");
      const result = runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, writer, record], { cwd: f.control });
      expect(result.exitCode).toBe(0);
      const doc = JSON.parse(readFileSync(record, "utf8")) as { cwd: string; argv: string[] };
      expect(doc.cwd).toBe(realpathSync(f.feature));
      expect(existsSync(join(f.primary, "child-record.json"))).toBe(false);
      expect(existsSync(join(f.control, "child-record.json"))).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
// Causal replay (spec A3 / AC4): the historical incident was an implementer
// writing a RELATIVE path that resolved against the wrong checkout. The SAME
// relative source writer runs in both arms against disposable fixtures only
// (never the real main checkout): raw launch from a disposable primary must
// reproduce the wrong-primary write; the bound `sdd exec` launch must send
// the identical writer to the feature worktree and leave primary/control
// source sentinels untouched. Explicit blind spots stay untested on purpose
// (no total-sandbox claim): a deliberate chdir, an overriding cwd flag, an
// absolute-path write outside feature, and host-native edit tooling
// (apply_patch/native sessions) are NOT blocked by the launcher.
// ---------------------------------------------------------------------------

/** The one writer both replay arms run — relative paths only, like the incident. */
const RELATIVE_SOURCE_WRITER =
  "import { mkdirSync, writeFileSync } from 'node:fs';\n" +
  "const rel = process.argv[2] ?? 'src/probe.txt';\n" +
  "mkdirSync('src', { recursive: true });\n" +
  "writeFileSync(rel, 'relative source write\\n');\n";

function relativeSourceWriterFixture(root: string): string {
  const writer = join(root, "relative-source-writer.mjs");
  writeFileSync(writer, RELATIVE_SOURCE_WRITER);
  return writer;
}

/** Raw launch (no launcher): child cwd = wherever the parent invokes from. */
function runRaw(argv: string[], cwd: string): RunResult {
  const proc = Bun.spawnSync(argv, { cwd, stdout: "pipe", stderr: "pipe" });
  return { exitCode: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
}

function expectSourcesUntouched(f: ExecFixture): void {
  expect(git(["status", "--porcelain"], f.primary)).toBe("");
  expect(git(["status", "--porcelain"], f.control)).toBe("");
  expect(readFileSync(join(f.primary, "src-sentinel.txt"), "utf8")).toBe("primary source sentinel\n");
  expect(readFileSync(join(f.control, "src-sentinel.txt"), "utf8")).toBe("primary source sentinel\n");
}

describe("sdd exec causal replay — same relative source writer, raw vs bound (spec A3, AC4)", () => {
  test("relative source writer launched raw from a disposable primary reproduces the wrong-primary write", async () => {
    const root = tmpRoot("mstar-sdd-replay-raw-");
    try {
      const f = await executionFixture(root);
      const writer = relativeSourceWriterFixture(root);
      const raw = runRaw([process.execPath, writer], f.primary);
      expect(raw.exitCode).toBe(0);
      // The historical mistake, reproduced: the relative write resolved
      // against the primary checkout, dirtying it.
      expect(existsSync(join(f.primary, "src", "probe.txt"))).toBe(true);
      expect(git(["status", "--porcelain", "--untracked-files=all"], f.primary)).toContain("?? src/probe.txt");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("relative source writer via bound sdd exec lands in the feature only; primary/control sentinels unchanged", async () => {
    const root = tmpRoot("mstar-sdd-replay-bound-");
    try {
      const f = await executionFixture(root);
      const writer = relativeSourceWriterFixture(root);
      // A declared-correct context plus explicit source check with the actual
      // primary cwd fails BEFORE any writer invocation (rejection precedes
      // mutation where a blocking seam exists).
      const preCheck = runCli(
        ["sdd", "check-context", "--context", f.ctxFile, "--kind", "source", "--target", "src/probe.txt"],
        { cwd: f.primary },
      );
      expect(preCheck.exitCode).toBe(1);
      expect(envelopeOf(preCheck)).toMatchObject({ status: "refused", exitCode: 1 });
      expect(existsSync(join(f.feature, "src", "probe.txt"))).toBe(false);

      // The same writer, bound: launched from the primary checkout (launch
      // gates the resolved destination, not the parent cwd), child starts in
      // the feature worktree.
      const bound = runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, writer], { cwd: f.primary });
      expect(bound.exitCode).toBe(0);
      expect(existsSync(join(f.feature, "src", "probe.txt"))).toBe(true);
      expect(existsSync(join(f.primary, "src", "probe.txt"))).toBe(false);
      expect(git(["status", "--porcelain", "--untracked-files=all"], f.feature)).toContain("?? src/probe.txt");
      expectSourcesUntouched(f);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("relative source writer resume repeat: a second bound launch (fresh then resume) still changes the feature only", async () => {
    const root = tmpRoot("mstar-sdd-replay-resume-");
    try {
      const f = await executionFixture(root);
      const writer = relativeSourceWriterFixture(root);
      const fresh = runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, writer], { cwd: f.primary });
      expect(fresh.exitCode).toBe(0);
      const resume = runExec(
        ["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, writer, "src/probe-resume.txt"],
        { cwd: f.primary },
      );
      expect(resume.exitCode).toBe(0);
      expect(existsSync(join(f.feature, "src", "probe.txt"))).toBe(true);
      expect(existsSync(join(f.feature, "src", "probe-resume.txt"))).toBe(true);
      expect(existsSync(join(f.primary, "src", "probe.txt"))).toBe(false);
      expect(existsSync(join(f.primary, "src", "probe-resume.txt"))).toBe(false);
      expectSourcesUntouched(f);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("relative source writer bound arm plus ignored control-artifact writes: artifacts stay control-local, sources stay clean", async () => {
    const root = tmpRoot("mstar-sdd-replay-artifact-");
    try {
      const f = await executionFixture(root);
      const writer = relativeSourceWriterFixture(root);
      const bound = runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, writer], { cwd: f.primary });
      expect(bound.exitCode).toBe(0);

      // Bound control-artifact producers: the sddDir is gitignored in the
      // fixture, so legitimate control writes must not dirty any git status.
      const brief = runCli(["sdd", "task-brief", f.planFile, "1", "--context", f.ctxFile], { cwd: f.primary });
      expect(brief.exitCode).toBe(0);
      const briefPath = realpathSync(join(f.sddDir, "task-1-brief.md"));
      expect(existsSync(briefPath)).toBe(true);

      writeFileSync(join(f.feature, "feature-file.txt"), "feature change\n");
      git(["add", "-A"], f.feature);
      git(["commit", "-q", "-m", "feature commit"], f.feature);
      const base = git(["rev-parse", "main"], f.primary);
      const head = git(["rev-parse", "HEAD"], f.feature);
      const rp = runCli(["sdd", "review-package", base, head, "--context", f.ctxFile], { cwd: f.primary });
      expect(rp.exitCode).toBe(0);
      const diffPath = realpathSync(join(f.sddDir, `review-${base.slice(0, 7)}..${head.slice(0, 7)}.diff`));
      expect(existsSync(diffPath)).toBe(true);
      expect(readFileSync(diffPath, "utf8")).toContain("feature-file.txt");

      // Feature shows exactly the committed change; primary/control sources
      // are untouched; the control artifacts are invisible to git (ignored).
      expect(git(["status", "--porcelain"], f.feature)).toBe("");
      expectSourcesUntouched(f);
      expect(briefPath.startsWith(realpathSync(f.sddDir))).toBe(true);
      expect(diffPath.startsWith(realpathSync(f.sddDir))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
