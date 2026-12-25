/**
 * CLI `mstar sdd workspace|task-brief|review-package|check-context|exec` —
 * engine-backed wrappers with ported exit codes.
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

const CLI_ENTRY = process.env.MSTAR_CLI_ENTRY ?? SRC_ENTRY;
const LEAD_RUN_ORIGIN = { runId: "run-sdd-cli-lead", startedAt: "2026-12-10T00:00:00.000Z" };
const runExec = (args: string[], opts: { cwd?: string; env?: Record<string, string | undefined> } = {}) =>
  runCli(args, { ...opts, env: { MSTAR_RUN_ORIGIN: JSON.stringify(LEAD_RUN_ORIGIN), ...opts.env } });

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

function envelopeOf(result: RunResult) {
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

const expectEnvelopeMessage = (result: RunResult, message: string) => expect(envelopeOf(result).message).toContain(message);
const helpText = (help: string) => help.replaceAll(/\s+/g, " ");
function requiredInputs(help: string): string {
  const line = help.split("\n").find((entry) => entry.startsWith("Required inputs:"));
  if (line === undefined) throw new Error(help);
  return line;
}

function withTmpRoot<T>(prefix: string, fn: (root: string) => T | Promise<T>): T | Promise<T> {
  const root = mkdtempSync(join(tmpdir(), prefix));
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

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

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
  return { base, head: git(["rev-parse", "HEAD"], root) };
}

function linkedWorktreeFixture(root: string): string {
  git(["init", "-q"], root);
  git(["config", "user.email", "sdd-cli-test@example.com"], root);
  git(["config", "user.name", "SDD CLI Test"], root);
  writeFileSync(join(root, "base.txt"), "base\n");
  git(["add", "-A"], root);
  git(["commit", "-q", "-m", "base commit"], root);
  const linked = join(root, "linked");
  git(["worktree", "add", "-q", linked, "-b", "feature/linked"], root);
  return linked;
}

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
  writeFileSync(join(primary, ".gitignore"), ".mstar/\n");
  git(["add", "-A"], primary);
  git(["commit", "-q", "-m", "primary base"], primary);

  const control = join(root, "control");
  git(["worktree", "add", "-q", "-b", "codex/iter-integration", control], primary);
  const workingBranch = `feature/${PLAN_ID}`;
  const feature = opts.nested ? join(control, "nested-checkouts", `wt-${PLAN_ID}`) : join(root, "feature");
  git(["worktree", "add", "-q", "-b", workingBranch, feature], primary);

  const harnessDir = join(control, ".mstar");
  const planFile = join(harnessDir, "plans", `${PLAN_ID}.md`);
  mkdirSync(dirname(planFile), { recursive: true });
  writeFileSync(planFile, `---\nplan_id: ${PLAN_ID}\ngoal_contract_revision: r1\n---\n\n# Plan\n\n## Task 1\n\nSatisfies: GC-1\n\n- implement\n`);
  const sddDir = join(harnessDir, "sdd", PLAN_ID);
  mkdirSync(sddDir, { recursive: true });
  const ctxFile = join(sddDir, "context.json");
  writeFileSync(ctxFile, JSON.stringify({ planId: PLAN_ID, controlHarnessRoot: harnessDir, featureCwd: feature, workingBranch, planFile, sddDir }, null, 2));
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

async function withExecFixture<T>(
  prefix: string,
  fn: (f: ExecFixture) => Promise<T>,
  opts: { nested?: boolean } = {},
): Promise<T> {
  return withTmpRoot(prefix, async (root) => fn(await executionFixture(root, opts)));
}

function childWriterFixture(root: string): string {
  const writer = join(root, "child-writer.mjs");
  writeFileSync(
    writer,
    "import { writeFileSync } from 'node:fs';\nconst [out, ...rest] = process.argv.slice(2);\nwriteFileSync(out, JSON.stringify({ cwd: process.cwd(), argv: rest }));\n",
  );
  return writer;
}

function commitFeatureChange(f: ExecFixture): { base: string; head: string } {
  writeFileSync(join(f.feature, "feature-file.txt"), "feature change\n");
  git(["add", "-A"], f.feature);
  git(["commit", "-q", "-m", "feature commit"], f.feature);
  return { base: git(["rev-parse", "main"], f.primary), head: git(["rev-parse", "HEAD"], f.feature) };
}

function runOriginChildScript(root: string, filename: string, record: string): string {
  const accessor = resolve(import.meta.dir, "../../engine/src/domains/workflow/run-outcome.ts");
  const childScript = join(root, filename);
  writeFileSync(
    childScript,
    `import { createRunResourceContext, readRunOrigin } from ${JSON.stringify(accessor)};\n` +
      "import { writeFileSync } from 'node:fs';\n" +
      "const origin = readRunOrigin(process.env);\n" +
      `writeFileSync(${JSON.stringify(record)}, JSON.stringify(createRunResourceContext({ ...origin, now: Date.now() })));\n`,
  );
  return childScript;
}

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

function expectSourcesUntouched(f: ExecFixture): void {
  expect(git(["status", "--porcelain"], f.primary)).toBe("");
  expect(git(["status", "--porcelain"], f.control)).toBe("");
  expect(readFileSync(join(f.primary, "src-sentinel.txt"), "utf8")).toBe("primary source sentinel\n");
  expect(readFileSync(join(f.control, "src-sentinel.txt"), "utf8")).toBe("primary source sentinel\n");
}

describe("mstar sdd workspace — resolve/ensure {SDD_DIR}", () => {
  test("plain non-Git dir fails closed; bad CONTROL_ROOT and missing planId refuse", () => {
    withTmpRoot("mstar-sdd-ws-", (root) => {
      const noGit = runCli(["sdd", "workspace", "plan-1"], { cwd: root });
      expect(noGit.exitCode).toBe(1);
      expectEnvelopeMessage(noGit, "cannot verify the main worktree");
      expectEnvelopeMessage(noGit, "MSTAR_CONTROL_ROOT");
      expect(existsSync(join(root, ".mstar"))).toBe(false);

      const badCtrl = runCli(["sdd", "workspace", "plan-1", join(root, "nope")], { cwd: root });
      expect(badCtrl.exitCode).toBe(1);
      expectEnvelopeMessage(badCtrl, "CONTROL_ROOT");
      expectEnvelopeMessage(badCtrl, "not a directory");

      const usage = runCli(["sdd", "workspace"], { cwd: root });
      expect(usage.exitCode).toBe(2);
      expectUsageDiagnostic(usage, "planId");
    });
  });

  test("linked worktree resolves main worktree automatically and with explicit CONTROL_ROOT", () => {
    withTmpRoot("mstar-sdd-ws-main-", (root) => {
      const linked = linkedWorktreeFixture(root);
      const auto = runCli(["sdd", "workspace", "plan-1"], { cwd: linked });
      expect(auto.exitCode).toBe(0);
      const expected = realpathSync(join(root, ".mstar", "sdd", "plan-1"));
      expect(envelopeOf(auto)).toMatchObject({ status: "ok", data: { sddDir: expected } });
      expect(existsSync(join(linked, ".mstar"))).toBe(false);

      const explicit = runCli(["sdd", "workspace", "plan-1", root], { cwd: linked });
      expect(explicit.exitCode).toBe(0);
      expect(envelopeOf(explicit)).toMatchObject({ status: "ok", data: { sddDir: expected } });
    });
  });
});

describe("mstar sdd task-brief — extract `## Task N` sections", () => {
  test("extracts existing task (outfile and SDD_DIR) ignoring fenced headings", () => {
    withTmpRoot("mstar-sdd-brief-", (root) => {
      const planFile = join(root, "plan.md");
      writeFileSync(planFile, SAMPLE_PLAN);
      const outfile = join(root, "task-2-brief.md");
      const result = runCli(["sdd", "task-brief", planFile, "2", outfile]);
      expect(result.exitCode).toBe(0);
      expect(envelopeOf(result)).toMatchObject({ status: "ok", data: { outfile } });
      const content = readFileSync(outfile, "utf8");
      expect(content).toContain("### Task 2: second task");
      expect(content).toContain("goal_contract_revision: r1");
      expect(content).toContain("- GC-1");
      expect(content).not.toContain("### Task 3");
      expect(content).not.toContain("hidden behind a fence");

      const sddDir = join(root, "sdd");
      const viaEnv = runCli(["sdd", "task-brief", planFile, "3"], { env: { SDD_DIR: sddDir } });
      expect(viaEnv.exitCode).toBe(0);
      expect(envelopeOf(viaEnv)).toMatchObject({ status: "ok", data: { outfile: join(sddDir, "task-3-brief.md") } });
      expect(readFileSync(join(sddDir, "task-3-brief.md"), "utf8")).toContain("### Task 3: third task");
    });
  });

  test("refuses missing task (exit 3), invalid taskNumber, missing plan, missing SDD_DIR, and missing args", () => {
    withTmpRoot("mstar-sdd-brief-err-", (root) => {
      const planFile = join(root, "plan.md");
      writeFileSync(planFile, SAMPLE_PLAN);
      const outfile = join(root, "task-9-brief.md");
      const missingTask = runCli(["sdd", "task-brief", planFile, "9", outfile]);
      expect(missingTask.exitCode).toBe(3);
      expectEnvelopeMessage(missingTask, "task 9 not found");
      expect(existsSync(outfile)).toBe(false);

      const badInt = runCli(["sdd", "task-brief", planFile, "abc", join(root, "out.md")]);
      expect(badInt.exitCode).toBe(2);
      expect(expectUsageDiagnostic(badInt, "taskNumber").details?.diagnostics?.find((e) => e.path === "taskNumber")?.message).toContain("positive integer");

      const noPlan = runCli(["sdd", "task-brief", join(root, "nope.md"), "1", join(root, "out.md")]);
      expect(noPlan.exitCode).toBe(2);
      expectEnvelopeMessage(noPlan, "no such plan file");

      const noDest = runCli(["sdd", "task-brief", planFile, "2"]);
      expect(noDest.exitCode).toBe(2);
      expectEnvelopeMessage(noDest, "set SDD_DIR or pass OUTFILE");

      const missingArgs = runCli(["sdd", "task-brief"], { cwd: root });
      expect(missingArgs.exitCode).toBe(2);
      expect(expectUsageDiagnostic(missingArgs, "planFile").details?.diagnostics?.map((e) => e.path).sort()).toEqual(["planFile", "taskNumber"]);
    });
  });
});

describe("mstar sdd review-package — commits + stat + diff -U10 for BASE..HEAD", () => {
  test("valid SHAs succeed; bad BASE, missing SDD_DIR, and missing args exit 2", () => {
    withTmpRoot("mstar-sdd-rp-", (root) => {
      const { base, head } = gitFixture(root);
      const outfile = join(root, "review.diff");
      const ok = runCli(["sdd", "review-package", base, head, outfile], { cwd: root });
      expect(ok.exitCode).toBe(0);
      expect(envelopeOf(ok)).toMatchObject({ status: "ok", data: { outfile } });
      const content = readFileSync(outfile, "utf8");
      expect(content).toContain(`# Review package: ${base}..${head}`);
      expect(content).toContain("CHANGED line four");

      const badBase = runCli(["sdd", "review-package", "deadbeef", head, join(root, "bad.diff")], { cwd: root });
      expect(badBase.exitCode).toBe(2);
      expectEnvelopeMessage(badBase, "bad BASE: deadbeef");

      const noDest = runCli(["sdd", "review-package", base, head], { cwd: root });
      expect(noDest.exitCode).toBe(2);
      expectEnvelopeMessage(noDest, "set SDD_DIR or pass OUTFILE");

      const missingArgs = runCli(["sdd", "review-package"], { cwd: root });
      expect(missingArgs.exitCode).toBe(2);
      expect(expectUsageDiagnostic(missingArgs, "base").details?.diagnostics?.map((e) => e.path).sort()).toEqual(["base", "head"]);
    });
  });
});

describe("mstar sdd check-context — gate one action seam (spec A3)", () => {
  test("help advertises --context/--kind/--target and the inputs the gate requires", () => {
    const result = runCli(["sdd", "check-context", "--help"]);
    expect(result.exitCode).toBe(0);
    for (const token of ["--context", "--kind", "--target"]) expect(result.stdout).toContain(token);
    expect(requiredInputs(result.stdout)).toBe("Required inputs: context, kind");
    const text = helpText(result.stdout);
    for (const token of ["planId (non-empty string)", "sddDir (absolute path)", "contextDocument"]) expect(text).toContain(token);
  });

  test("launch kind passes from the control checkout (destination is gated, not the parent cwd)", async () => {
    await withExecFixture("mstar-sdd-cc-ok-", async (f) => {
      const result = runCli(["sdd", "check-context", "--context", f.ctxFile, "--kind", "launch"], { cwd: f.control });
      expect(result.exitCode).toBe(0);
      expect(envelopeOf(result)).toMatchObject({ status: "ok", code: "sdd.check-context.ok", data: { kind: "launch", planId: PLAN_ID } });
    });
  });

  test("source kind from the control checkout fails the gate (exit 1, no write)", async () => {
    await withExecFixture("mstar-sdd-cc-src-", async (f) => {
      const result = runCli(["sdd", "check-context", "--context", f.ctxFile, "--kind", "source", "--target", "src/probe.txt"], { cwd: f.control });
      expect(result.exitCode).toBe(1);
      expect(envelopeOf(result)).toMatchObject({ status: "refused", code: "sdd.check-context.refused", exitCode: 1 });
    });
  });

  test("artifact escape is blocked before write (exit 1)", async () => {
    await withExecFixture("mstar-sdd-cc-esc-", async (f) => {
      symlinkSync(f.primary, join(realpathSync(f.sddDir), "escape"));
      const result = runCli(
        ["sdd", "check-context", "--context", f.ctxFile, "--kind", "artifact", "--target", join(realpathSync(f.sddDir), "escape", "x.md")],
        { cwd: f.control },
      );
      expect(result.exitCode).toBe(1);
      expect(envelopeOf(result)).toMatchObject({ status: "refused", code: "sdd.check-context.refused", exitCode: 1 });
      expect(existsSync(join(f.primary, "x.md"))).toBe(false);
    });
  });

  test("usage and context-file load errors refuse cleanly", async () => {
    await withExecFixture("mstar-sdd-cc-usage-", async (f) => {
      expectUsageDiagnostic(runCli(["sdd", "check-context", "--kind", "launch"], { cwd: f.root }), "context");
      const both = expectUsageDiagnostic(runCli(["sdd", "check-context"], { cwd: f.root }), "context");
      expect(both.details?.diagnostics?.map((e) => e.path).sort()).toEqual(["context", "kind"]);
      expectUsageDiagnostic(runCli(["sdd", "check-context", "--context", f.ctxFile], { cwd: f.control }), "kind");
      expectEnvelopeMessage(
        runCli(["sdd", "check-context", "--context", f.ctxFile, "--kind", "rename"], { cwd: f.control }),
        "Rejected --kind: expected source | artifact | launch; received rename",
      );
      const rel = expectUsageDiagnostic(runCli(["sdd", "check-context", "--context", "relative/context.json", "--kind", "launch"], { cwd: f.control }), "context");
      expect(rel.details?.diagnostics?.find((e) => e.path === "context")?.message).toContain("absolute");

      const noFile = runCli(["sdd", "check-context", "--context", join(f.root, "no-such.json"), "--kind", "launch"], { cwd: f.root });
      expect(noFile.exitCode).toBe(1);
      expectEnvelopeMessage(noFile, "no such file or directory");

      const badJson = join(f.root, "bad.json");
      writeFileSync(badJson, "{ not json");
      const unparseable = runCli(["sdd", "check-context", "--context", badJson, "--kind", "launch"], { cwd: f.root });
      expect(unparseable.exitCode).toBe(1);
      expectEnvelopeMessage(unparseable, "JSON Parse error");
    });
  });
});

describe("mstar sdd checkpoint — foreign flag aggregation", () => {
  test.each([
    ["single sibling flag", ["sdd", "checkpoint", "--reset"], "reset", ["reset", "context", "phase"]],
    ["multiple foreign flags", ["sdd", "checkpoint", "--reset", "--reconciled"], "reset", ["reset", "reconciled", "context", "phase"]],
    ["short foreign flag", ["sdd", "checkpoint", "-n"], "-n", ["-n"]],
    ["sibling operand not positional", ["sdd", "task-brief", "--kind", "artifact"], "kind", ["kind", "planFile", "taskNumber"]],
  ] as const)("%s shares one usage envelope", (_label, args, primaryPath, expectedPaths) => {
    const result = runCli([...args]);
    expect(result.exitCode).toBe(2);
    const envelope = expectUsageDiagnostic(result, primaryPath);
    const paths = (envelope.details?.diagnostics ?? []).map((d) => d.path);
    expect(paths).toEqual(expect.arrayContaining([...expectedPaths]));
    if (primaryPath === "-n") {
      expect((envelope.details?.diagnostics ?? []).find((e) => e.path === "-n")).toMatchObject({ code: "commander.unknownOption", received: "-n" });
    }
  });

  test("an inline sibling value does not consume the following positionals", () => {
    const result = runCli(["sdd", "task-brief", "--kind=artifact", join(tmpdir(), "plan.md"), "1"]);
    expect(result.exitCode).toBe(2);
    const envelope = JSON.parse(result.stdout) as { details?: { diagnostics?: Array<{ code: string }> } };
    expect(envelope.details?.diagnostics).toHaveLength(1);
    expect(envelope.details?.diagnostics?.[0]?.code).toBe("commander.unknownOption");
  });
});

describe("mstar sdd exec — bound argv launcher (spec A3)", () => {
  test("help advertises --context and literal argv placement; child runs in feature without shell", async () => {
    const help = runExec(["sdd", "exec", "--help"]);
    expect(help.exitCode).toBe(0);
    expect(help.stdout).toContain("--context");
    expect(help.stdout).toContain("--");

    await withExecFixture("mstar-sdd-exec-literal-", async (f) => {
      const writer = childWriterFixture(f.root);
      const record = join(f.root, "record.json");
      const result = runExec(
        ["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, writer, record, "a b", "$(touch pwn.txt)", "`touch pwn.txt`", "*"],
        { cwd: f.control },
      );
      expect(result.exitCode).toBe(0);
      expect(JSON.parse(readFileSync(record, "utf8"))).toEqual({
        cwd: realpathSync(f.feature),
        argv: ["a b", "$(touch pwn.txt)", "`touch pwn.txt`", "*"],
      });
      expect(existsSync(join(f.feature, "pwn.txt"))).toBe(false);
    });
  });

  test("parent, inherited, and nested sdd exec launches share one run origin", async () => {
    await withExecFixture("mstar-sdd-exec-run-origin-", async (f) => {
      const record = join(f.root, "run-origin.json");
      const childScript = runOriginChildScript(f.root, "run-origin-child.mjs", record);
      const inherited = { runId: "run-lead-7", startedAt: "2026-12-10T00:00:00.000Z" };
      const result = runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, childScript], {
        cwd: f.control,
        env: { MSTAR_RUN_ORIGIN: JSON.stringify(inherited) },
      });
      expect(result.exitCode).toBe(0);
      const run = envelopeOf(result).data?.run as { context: { runId: string; startedAt: string }; outcome: { status: string }; supervision: { supported: boolean; reason: string } };
      const child = JSON.parse(readFileSync(record, "utf8")) as { runId: string; startedAt: string; elapsedMs: number };
      expect([child.runId, child.startedAt]).toEqual([inherited.runId, inherited.startedAt]);
      expect(child.elapsedMs).toBeGreaterThanOrEqual(0);
      expect(run).toMatchObject({
        context: inherited,
        outcome: { status: "completed" },
        supervision: { supported: false, reason: expect.stringContaining("no cap or wall-clock timeout") },
      });

      const nestedRecord = join(f.root, "nested-run-origin.json");
      const nestedScript = join(f.root, "nested-run-origin-child.mjs");
      writeFileSync(
        nestedScript,
        "import { execFileSync } from 'node:child_process';\nimport { writeFileSync } from 'node:fs';\n" +
          `const nested = execFileSync(process.execPath, ["run", ${JSON.stringify(CLI_ENTRY)}, "sdd", "exec", "--context", ${JSON.stringify(f.ctxFile)}, "--", process.execPath, "-e", "process.exit(0)"], { cwd: ${JSON.stringify(f.control)}, env: process.env, encoding: "utf8" });\n` +
          `writeFileSync(${JSON.stringify(nestedRecord)}, JSON.stringify({ own: JSON.parse(process.env.MSTAR_RUN_ORIGIN), nested: JSON.parse(nested).data.run.context }));\n`,
      );
      const nestedRes = runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, nestedScript], { cwd: f.control });
      expect(nestedRes.exitCode).toBe(0);
      const nested = JSON.parse(readFileSync(nestedRecord, "utf8")) as { own: { runId: string; startedAt: string }; nested: { runId: string; startedAt: string } };
      expect(nested.nested).toMatchObject(nested.own);
      expect(envelopeOf(nestedRes).data).toMatchObject({ run: { context: nested.own } });
    });
  });

  test("a launch with no inherited origin refuses before the child starts and names its recovery", async () => {
    await withExecFixture("mstar-sdd-exec-missing-origin-", async (f) => {
      const writer = childWriterFixture(f.root);
      const probe = join(f.feature, "probe-missing-origin.json");
      const refused = runCli(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, writer, probe], { cwd: f.control });
      expect(refused.exitCode).toBe(1);
      const envelope = envelopeOf(refused);
      expect(envelope).toMatchObject({ status: "refused", code: "sdd.exec.run-origin-missing", exitCode: 1 });
      expect(envelope.message).toContain("MSTAR_RUN_ORIGIN");
      expect(envelope.message).toContain("no operation can add the origin to an already-running lead");
      expect(envelope.details?.recovery).toContain("Publish a run origin in the launcher environment");
      expect(envelope.details?.recovery).toContain("mstar session origin --shell");
      expect(envelope.details?.recovery).toContain("rerun the SDD launch");
      expect(existsSync(probe)).toBe(false);

      expect(runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, writer, probe], { cwd: f.control }).exitCode).toBe(0);
      expect(existsSync(probe)).toBe(true);
    });
  });

  test("a corrupted inherited origin refuses and the standalone new-run route recovers", async () => {
    await withExecFixture("mstar-sdd-exec-invalid-origin-", async (f) => {
      const writer = childWriterFixture(f.root);
      const probe = join(f.feature, "probe-invalid-origin.json");
      const refused = runCli(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, writer, probe], {
        cwd: f.control,
        env: { MSTAR_RUN_ORIGIN: "{ not json" },
      });
      expect(refused.exitCode).toBe(1);
      const envelope = envelopeOf(refused);
      expect(envelope).toMatchObject({ status: "refused", code: "sdd.exec.run-origin-invalid", exitCode: 1 });
      const recovery = String(envelope.details?.recovery);
      for (const token of ["mstar session origin --shell", "restart the standalone launcher", "new run", "elapsed time", "mstar session run"]) {
        expect(recovery).toContain(token);
      }
      expect(existsSync(probe)).toBe(false);

      const line = runCli(["session", "origin", "--shell"]).stdout.trimEnd();
      const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
      const script = `${line}\n${quote(process.execPath)} run ${quote(CLI_ENTRY)} sdd exec --context ${quote(f.ctxFile)} -- ${quote(process.execPath)} ${quote(writer)} ${quote(probe)}`;
      expect((JSON.parse(execFileSync("/bin/sh", ["-c", script], { cwd: f.control, env: cliEnv(), encoding: "utf8" })) as { status: string }).status).toBe("ok");
      expect(existsSync(probe)).toBe(true);
    });
  });

  test("child SIGTERM, exit 7, spawn-not-found 127, context gate failure, and usage errors", async () => {
    await withExecFixture("mstar-sdd-exec-outcomes-", async (f) => {
      const sig = runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, "-e", "process.kill(process.pid, 'SIGTERM')"], { cwd: f.control });
      expect(sig.exitCode).toBe(128 + 15);
      expect(JSON.parse(sig.stdout)).toMatchObject({
        status: "error",
        details: { signal: "SIGTERM", run: { outcome: { status: "interrupted", limits: [] }, supervision: { supported: false } } },
      });
      expect(runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, "-e", "process.exit(7)"], { cwd: f.control }).exitCode).toBe(7);
      expect(runExec(["sdd", "exec", "--context", f.ctxFile, "--", "definitely-not-a-real-binary-xyz"], { cwd: f.control }).exitCode).toBe(127);

      expectUsageDiagnostic(runExec(["sdd", "exec"], { cwd: f.root }), "argv");
      expectUsageDiagnostic(runExec(["sdd", "exec", "--context", f.ctxFile], { cwd: f.control }), "argv");
      expect(JSON.parse(runExec(["sdd", "exec", "--context", "ctx.json", "--", "true"], { cwd: f.control }).stdout)).toMatchObject({
        status: "usage", code: "command.invalid-input", exitCode: 2, details: { helpRoute: expect.any(String), recovery: expect.any(String) },
      });

      const writer = childWriterFixture(f.root);
      git(["checkout", "-q", "-b", "feature/detour"], f.feature);
      const probe = join(f.feature, "probe-should-not-exist.json");
      const gated = runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, writer, probe], { cwd: f.control });
      expect(gated.exitCode).toBe(1);
      expect(envelopeOf(gated)).toMatchObject({ status: "error", code: "sdd.exec.refused", exitCode: 1 });
      expect(existsSync(probe)).toBe(false);
    });
  }, 30000);

  test("SIGTERM is forwarded and the launcher settles at 128+15", async () => {
    await withExecFixture("mstar-sdd-exec-term-", async (f) => {
      const marker = join(f.root, "child-started.txt");
      const childScript = join(f.root, "sleepy-child.mjs");
      writeFileSync(childScript, `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(marker)}, "started\\n");\nsetInterval(() => {}, 1000);\n`);
      const proc = Bun.spawn(
        [process.execPath, "run", CLI_ENTRY, "sdd", "exec", "--context", f.ctxFile, "--", process.execPath, childScript],
        { cwd: f.control, env: cliEnv({ MSTAR_RUN_ORIGIN: JSON.stringify(LEAD_RUN_ORIGIN) }), stdin: "ignore", stdout: "ignore", stderr: "ignore" },
      );
      const deadline = Date.now() + 10_000;
      while (!existsSync(marker) && Date.now() < deadline) await Bun.sleep(50);
      expect(existsSync(marker)).toBe(true);
      proc.kill("SIGTERM");
      expect(await proc.exited).toBe(128 + 15);
    });
  });
});

describe("mstar run origin — a new run's origin for a standalone launcher", () => {
  test("prints unique JSON origins and --shell emits one executable export line", async () => {
    const first = envelopeOf(runCli(["session", "origin"]));
    expect(first).toMatchObject({ status: "ok", code: "session.origin.ok" });
    const data = first.data as { origin: { runId: string; startedAt: string }; export: string };
    expect(data.origin.runId.length).toBeGreaterThan(0);
    expect(new Date(data.origin.startedAt).toISOString()).toBe(data.origin.startedAt);
    expect(JSON.parse(/^export MSTAR_RUN_ORIGIN='(.*)'$/.exec(data.export)?.[1] ?? "")).toEqual(data.origin);
    expect((envelopeOf(runCli(["session", "origin"])).data as { origin: { runId: string } }).origin.runId).not.toBe(data.origin.runId);

    await withExecFixture("mstar-run-origin-shell-", async (f) => {
      const record = join(f.root, "shell-origin-child.json");
      const originFile = join(f.root, "shell-origin.json");
      const childScript = runOriginChildScript(f.root, "shell-origin-child.mjs", record);
      const raw = runCli(["session", "origin", "--shell"]);
      expect(raw.exitCode).toBe(0);
      const line = raw.stdout.trimEnd();
      expect(line.split("\n")).toHaveLength(1);
      expect(line).toMatch(/^export MSTAR_RUN_ORIGIN='.*'$/);
      const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
      const script = `${line}\nprintf '%s' "$MSTAR_RUN_ORIGIN" > ${quote(originFile)}\n${quote(process.execPath)} run ${quote(CLI_ENTRY)} sdd exec --context ${quote(f.ctxFile)} -- ${quote(process.execPath)} ${quote(childScript)}`;
      const launched = JSON.parse(execFileSync("/bin/sh", ["-c", script], { cwd: f.control, env: cliEnv(), encoding: "utf8" })) as { status: string; data: { run: { context: unknown } } };
      expect(launched.status).toBe("ok");
      const origin = JSON.parse(readFileSync(originFile, "utf8")) as { runId: string; startedAt: string };
      expect(JSON.parse(readFileSync(record, "utf8"))).toMatchObject(origin);
      expect(launched.data.run.context).toMatchObject(origin);
    });
  });
});

describe("mstar sdd checkpoint/resume — resumable boundary state", () => {
  test("restarted shell settles attempt with origin; paired/live/unpaired sdd exec; invalid clock preserves child result", async () => {
    await withExecFixture("mstar-sdd-resume-origin-", async (f) => {
      const sddDir = realpathSync(f.sddDir);
      const checkpointFile = join(sddDir, "resume-checkpoint.json");
      const origin = { runId: "run-cli-lead", startedAt: "2026-12-10T00:00:00.000Z" };
      expect(runExec(["sdd", "checkpoint", "--context", f.ctxFile, "--phase", "started", "--task", "1", "--operation", "op-1"], { cwd: f.control, env: { MSTAR_RUN_ORIGIN: JSON.stringify(origin) } }).exitCode).toBe(0);
      expect(runCli(["sdd", "checkpoint", "--context", f.ctxFile, "--phase", "settled", "--task", "1", "--operation", "op-1", "--outcome", "capped"], { cwd: f.control }).exitCode).toBe(0);
      expect(JSON.parse(readFileSync(checkpointFile, "utf8"))).toMatchObject({ runId: origin.runId, startedAt: origin.startedAt, operation: { id: "op-1", task: 1, phase: "settled", outcome: "capped" } });
      expect(envelopeOf(runCli(["sdd", "resume", "--context", f.ctxFile], { cwd: f.control })).data).toMatchObject({ status: "resume", next: 1, origin });

      const writer = childWriterFixture(f.root);
      const first = runExec(["sdd", "exec", "--context", f.ctxFile, "--task", "1", "--operation", "op-cli-1", "--", process.execPath, writer, join(f.feature, "probe-paired.json")], { cwd: f.control });
      expect(first.exitCode).toBe(0);
      expect(envelopeOf(first).data?.run).toMatchObject({ context: { resume: { supported: true, handle: "op-cli-1" } } });
      expect(JSON.parse(readFileSync(checkpointFile, "utf8"))).toMatchObject({ runId: LEAD_RUN_ORIGIN.runId, operation: { id: "op-cli-1", task: 1, phase: "settled", outcome: "completed" } });

      const live = JSON.parse(readFileSync(checkpointFile, "utf8")) as Record<string, unknown>;
      writeFileSync(checkpointFile, JSON.stringify({ ...live, operation: { id: "op-live", task: 1, phase: "started" } }));
      const probeLive = join(f.feature, "probe-live.json");
      const refused = runExec(["sdd", "exec", "--context", f.ctxFile, "--task", "1", "--operation", "op-cli-2", "--", process.execPath, writer, probeLive], { cwd: f.control });
      expect(refused.exitCode).toBe(1);
      expect(envelopeOf(refused)).toMatchObject({ status: "refused", code: "resume.ambiguous-operation" });
      expect(existsSync(probeLive)).toBe(false);

      const unpaired = runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, writer, join(f.feature, "probe-unpaired.json")], { cwd: f.control });
      expect(unpaired.exitCode).toBe(0);
      expect(envelopeOf(unpaired).data?.run).toMatchObject({ context: { resume: { supported: false } } });
    });

    await withExecFixture("mstar-sdd-exec-clock-", async (f) => {
      const refused = runCli(
        ["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, "-e", "console.log('child-out'); process.exit(3)"],
        { cwd: f.control, env: { MSTAR_RUN_ORIGIN: JSON.stringify({ runId: "run-future", startedAt: "2099-01-01T00:00:00.000Z" }) } },
      );
      expect(refused.exitCode).toBe(1);
      const envelope = envelopeOf(refused);
      expect(envelope).toMatchObject({ status: "refused", code: "sdd.exec.run-clock-invalid", exitCode: 1 });
      expect(envelope.details).toMatchObject({ stdout: expect.stringContaining("child-out"), exitCode: 3 });
      expect(envelope.message).toContain("behind the shared run origin");
    });
  });
});

describe("mstar sdd task-brief/review-package --context — bound artifact producers (spec A3)", () => {
  test("help advertises required positionals, optional outfile, and the context document", () => {
    const briefHelp = runCli(["sdd", "task-brief", "--help"]);
    expect(briefHelp.exitCode).toBe(0);
    for (const token of ["--context", "[planFile]", "[outfile]"]) expect(briefHelp.stdout).toContain(token);
    expect(requiredInputs(briefHelp.stdout)).toBe("Required inputs: planFile, taskNumber");
    for (const token of ["planId (non-empty string)", "sddDir (absolute path)", "contextDocument"]) expect(helpText(briefHelp.stdout)).toContain(token);
    const rpHelp = runCli(["sdd", "review-package", "--help"]);
    expect(rpHelp.exitCode).toBe(0);
    for (const token of ["--context", "[base]", "[outfile]"]) expect(rpHelp.stdout).toContain(token);
    expect(requiredInputs(rpHelp.stdout)).toBe("Required inputs: base, head");
    const wsHelp = runCli(["sdd", "workspace", "--help"]);
    expect(wsHelp.exitCode).toBe(0);
    expect(wsHelp.stdout).toContain("[controlRoot]");
    expect(requiredInputs(wsHelp.stdout)).toBe("Required inputs: planId");
  });

  test("bound task-brief and review-package write into control sddDir and refuse escape outside plan", async () => {
    await withExecFixture("mstar-sdd-bound-producers-", async (f) => {
      const brief = runCli(["sdd", "task-brief", f.planFile, "1", "--context", f.ctxFile], { cwd: f.control });
      expect(brief.exitCode).toBe(0);
      const briefPath = realpathSync(join(f.sddDir, "task-1-brief.md"));
      expect(envelopeOf(brief)).toMatchObject({ status: "ok", data: { outfile: briefPath } });
      expect(readFileSync(briefPath, "utf8")).toContain("- implement");

      const { base, head } = commitFeatureChange(f);
      const rp = runCli(["sdd", "review-package", base, head, "--context", f.ctxFile], { cwd: f.control });
      expect(rp.exitCode).toBe(0);
      const diffPath = realpathSync(join(f.sddDir, `review-${base.slice(0, 7)}..${head.slice(0, 7)}.diff`));
      expect(envelopeOf(rp)).toMatchObject({ status: "ok", data: { outfile: diffPath } });
      expect(readFileSync(diffPath, "utf8")).toContain("feature-file.txt");

      const destination = join(f.control, "elsewhere.diff");
      const esc = runCli(["sdd", "review-package", base, head, destination, "--context", f.ctxFile], { cwd: f.control });
      expect(esc.exitCode).toBe(1);
      expect(envelopeOf(esc)).toMatchObject({ status: "refused", exitCode: 1 });
      expect(existsSync(destination)).toBe(false);
    });
  });
});

describe("mstar sdd bound surface with a nested feature worktree", () => {
  test("source action from the control cwd is still refused for the nested feature (exit 1)", async () => {
    await withExecFixture("mstar-sdd-nested-source-", async (f) => {
      const result = runCli(["sdd", "check-context", "--context", f.ctxFile, "--kind", "source", "--target", "src/probe.txt"], { cwd: f.control });
      expect(result.exitCode).toBe(1);
      expect(envelopeOf(result)).toMatchObject({ status: "refused", code: "sdd.check-context.refused", exitCode: 1 });
      expect(existsSync(join(f.feature, "src", "probe.txt"))).toBe(false);
    }, { nested: true });
  });

  test("nested feature allows check-context launch, bound producers, and bound exec", async () => {
    await withExecFixture("mstar-sdd-nested-ok-", async (f) => {
      const launch = runCli(["sdd", "check-context", "--context", f.ctxFile, "--kind", "launch"], { cwd: f.control });
      expect(launch.exitCode).toBe(0);
      expect(envelopeOf(launch)).toMatchObject({ status: "ok", code: "sdd.check-context.ok", data: { kind: "launch", planId: PLAN_ID } });

      const brief = runCli(["sdd", "task-brief", f.planFile, "1", "--context", f.ctxFile], { cwd: f.control });
      expect(brief.exitCode).toBe(0);
      expect(readFileSync(realpathSync(join(f.sddDir, "task-1-brief.md")), "utf8")).toContain("- implement");

      const { base, head } = commitFeatureChange(f);
      const rp = runCli(["sdd", "review-package", base, head, "--context", f.ctxFile], { cwd: f.control });
      expect(rp.exitCode).toBe(0);
      expect(readFileSync(realpathSync(join(f.sddDir, `review-${base.slice(0, 7)}..${head.slice(0, 7)}.diff`)), "utf8")).toContain("feature-file.txt");

      const record = join(f.sddDir, "child-record.json");
      const exec = runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, childWriterFixture(f.root), record], { cwd: f.control });
      expect(exec.exitCode).toBe(0);
      expect((JSON.parse(readFileSync(record, "utf8")) as { cwd: string }).cwd).toBe(realpathSync(f.feature));
      expect(existsSync(join(f.primary, "child-record.json"))).toBe(false);
      expect(existsSync(join(f.control, "child-record.json"))).toBe(false);
    }, { nested: true });
  });
});

describe("sdd exec causal replay — same relative source writer, raw vs bound (spec A3, AC4)", () => {
  test("raw primary launch reproduces wrong-primary write; bound arm + resume + artifact writes isolate feature", async () => {
    await withExecFixture("mstar-sdd-replay-raw-", async (f) => {
      const proc = Bun.spawnSync([process.execPath, relativeSourceWriterFixture(f.root)], { cwd: f.primary, stdout: "pipe", stderr: "pipe" });
      expect(proc.exitCode).toBe(0);
      expect(existsSync(join(f.primary, "src", "probe.txt"))).toBe(true);
      expect(git(["status", "--porcelain", "--untracked-files=all"], f.primary)).toContain("?? src/probe.txt");
    });

    await withExecFixture("mstar-sdd-replay-bound-", async (f) => {
      const writer = relativeSourceWriterFixture(f.root);
      const preCheck = runCli(["sdd", "check-context", "--context", f.ctxFile, "--kind", "source", "--target", "src/probe.txt"], { cwd: f.primary });
      expect(preCheck.exitCode).toBe(1);
      expect(envelopeOf(preCheck)).toMatchObject({ status: "refused", exitCode: 1 });
      expect(existsSync(join(f.feature, "src", "probe.txt"))).toBe(false);

      expect(runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, writer], { cwd: f.primary }).exitCode).toBe(0);
      expect(runExec(["sdd", "exec", "--context", f.ctxFile, "--", process.execPath, writer, "src/probe-resume.txt"], { cwd: f.primary }).exitCode).toBe(0);
      expect(existsSync(join(f.feature, "src", "probe.txt"))).toBe(true);
      expect(existsSync(join(f.feature, "src", "probe-resume.txt"))).toBe(true);
      expect(existsSync(join(f.primary, "src", "probe.txt"))).toBe(false);
      expect(existsSync(join(f.primary, "src", "probe-resume.txt"))).toBe(false);
      expectSourcesUntouched(f);

      const brief = runCli(["sdd", "task-brief", f.planFile, "1", "--context", f.ctxFile], { cwd: f.primary });
      expect(brief.exitCode).toBe(0);
      expect(realpathSync(join(f.sddDir, "task-1-brief.md")).startsWith(realpathSync(f.sddDir))).toBe(true);
      const { base, head } = commitFeatureChange(f);
      const rp = runCli(["sdd", "review-package", base, head, "--context", f.ctxFile], { cwd: f.primary });
      expect(rp.exitCode).toBe(0);
      expect(readFileSync(realpathSync(join(f.sddDir, `review-${base.slice(0, 7)}..${head.slice(0, 7)}.diff`)), "utf8")).toContain("feature-file.txt");
      expect(git(["status", "--porcelain"], f.feature)).toBe("");
      expectSourcesUntouched(f);
    });
  });
});
