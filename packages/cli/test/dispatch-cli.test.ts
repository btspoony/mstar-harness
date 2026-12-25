/**
 * CLI `mstar roles dispatch <assignment-file>` — thin engine-backed wrapper
 * over `readAssignmentSource`, `validateAssignmentFields`, and
 * `assertDefaultBranchProtected`. Engine edge matrices live in
 * `packages/engine/test/dispatch.test.ts` and
 * `packages/engine/src/domains/workflow/review-selection.test.ts`.
 *
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runCli, withTempDir, type RunResult } from "./harness";
import { expectUsageDiagnostic } from "./support/cli-assertions";

function expectEnvelope(result: RunResult, status: string, code?: string): Record<string, unknown> {
  const envelope = JSON.parse(result.stdout) as Record<string, unknown>;
  expect(envelope.status).toBe(status);
  expect(envelope.exitCode).toBe(result.exitCode);
  if (code !== undefined) expect(envelope.code).toBe(code);
  if (status === "ok") {
    const data = envelope.data as {
      ok?: unknown;
      violations?: unknown;
      runLimits?: { id: string; owner: string; purpose: string; measurementSource: string; recovery: string; declaration: { field: string } }[];
    };
    expect([data.ok, data.violations]).toEqual([true, []]);
    expect(Array.isArray(data.runLimits)).toBe(true);
    for (const limit of data.runLimits ?? []) {
      expect([limit.id, limit.owner, limit.purpose, limit.measurementSource, limit.recovery, limit.declaration.field]
        .every((fact) => typeof fact === "string" && fact.trim() !== "")).toBe(true);
    }
  }
  return envelope;
}

function violationCodes(result: RunResult): string[] {
  const envelope = JSON.parse(result.stdout) as Record<string, unknown>;
  expect(envelope.status).toBe(result.exitCode === 0 ? "ok" : "refused");
  const resultData = (envelope.details ?? envelope.data) as { violations?: { code: string }[] } | undefined;
  return resultData?.violations?.map(({ code }) => code) ?? [];
}

function withAssignment(assignmentText: string, fn: (file: string) => void): void {
  withTempDir("mstar-dispatch-cli-", (dir) => {
    const file = join(dir, "assignment.md");
    writeFileSync(file, assignmentText);
    fn(file);
  });
}

type FixtureValue = string | string[] | undefined;

const VALID_ASSIGNMENT = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: feature/foo
task_budget: S — one implementer round closing the declared Files and gates
---

## Assignment
`;

function assignment(overrides: Record<string, FixtureValue> = {}): string {
  const merged: Record<string, FixtureValue> = {
    execute_as: "fullstack-dev",
    delegation: "forbidden",
    task_category: "logic",
    working_branch: "feature/foo",
    task_budget: "S — one focused implementer round",
    ...overrides,
  };
  const lines = ["---"];
  for (const [field, value] of Object.entries(merged)) {
    if (value === undefined) continue;
    const items = Array.isArray(value)
      ? value
      : field === "control_write_paths"
        ? value.split(",").map((item) => item.trim()).filter(Boolean)
        : value;
    if (Array.isArray(items)) {
      if (items.length === 0) lines.push(`${field}: []`);
      else {
        lines.push(`${field}:`);
        for (const item of items) lines.push(`- ${item}`);
      }
    } else {
      lines.push(`${field}: ${items}`);
    }
  }
  lines.push("---", "", "## Assignment", "");
  return lines.join("\n");
}

function fixture(fn: (control: string, linked: string, file: string) => void, canonical = false): void {
  withTempDir("mstar-control-dispatch-", (rawRoot) => {
    const root = realpathSync(rawRoot);
    const control = join(root, "control");
    const linked = join(root, "linked");
    mkdirSync(control);
    const git = (...args: string[]) => execFileSync("git", ["-C", control, ...args], {
      stdio: "pipe",
      env: { ...process.env, GIT_AUTHOR_NAME: "Fixture", GIT_AUTHOR_EMAIL: "fixture@example.test", GIT_COMMITTER_NAME: "Fixture", GIT_COMMITTER_EMAIL: "fixture@example.test" },
    });
    git("init", "-b", "main");
    mkdirSync(join(control, ".mstar", "specs"), { recursive: true });
    writeFileSync(join(control, ".gitignore"), canonical
      ? ".mstar/**\n!.mstar/AGENTS.md\n!.mstar/knowledge/\n!.mstar/knowledge/**\n!.mstar/specs/\n!.mstar/specs/**\n!.mstar/adr/\n!.mstar/adr/**\n"
      : ".mstar/plans/\n");
    if (canonical) writeFileSync(join(control, ".mstar", "specs", "spec.md"), "fixture\n");
    git("add", ".");
    git("commit", "-m", "fixture");
    git("worktree", "add", "-b", "feature/fixture", linked);
    fn(control, linked, join(control, "assignment.md"));
  });
}

describe("mstar roles dispatch — CLI envelope, argv, and precedence", () => {
  test("the shared runner spawns MSTAR_CLI_ENTRY when set, else the source entry", () => {
    const prior = process.env.MSTAR_CLI_ENTRY;
    process.env.MSTAR_CLI_ENTRY = join(tmpdir(), "no-such-built-entry.js");
    try {
      withAssignment(VALID_ASSIGNMENT, (file) => {
        const result = runCli(["roles", "dispatch", file]);
        expect(result.exitCode).not.toBe(0);
        expect(`${result.stdout}${result.stderr}`).toContain("no-such-built-entry.js");
      });
    } finally {
      if (prior === undefined) delete process.env.MSTAR_CLI_ENTRY;
      else process.env.MSTAR_CLI_ENTRY = prior;
    }
  });

  test("valid front matter assignment → OK, exit 0, empty stderr", () => {
    withAssignment(VALID_ASSIGNMENT, (file) => {
      const result = runCli(["roles", "dispatch", file]);
      expect(result.exitCode).toBe(0);
      expectEnvelope(result, "ok", "roles.dispatch.ok");
      expect(result.stderr).toBe("");
    });
  });

  test.each([
    ["missing execute_as", { execute_as: undefined }, "assignment.field.execute-as"],
    ["missing task_budget", { task_budget: undefined }, "assignment.field.task-budget-missing"],
    ["missing working_branch", { working_branch: undefined }, "assignment.field.branch-missing"],
    ["create form without base", { working_branch: "create feature/new" }, "assignment.field.branch-missing-base"],
  ])("surfaces %s as exit 1 refusal", (_label, overrides, code) => {
    withAssignment(assignment(overrides), (file) => {
      const result = runCli(["roles", "dispatch", file]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain(code);
    });
  });

  test("legacy body-label format refuses with front matter recovery while single prose label reports absent fence", () => {
    const legacyVariants = [
      "## Assignment\n\n**Execute as**: fullstack-dev\n**Delegation**: forbidden\n**Task category**: logic\n**Working branch**: feature/foo\n**Task budget (implement / ops rounds)**: S — one implementer round\n",
      "Execute as: fullstack-dev\nDelegation: forbidden\nTask category: logic\nWorking branch: feature/foo\nTask budget (implement / ops rounds): S — one implementer round\n",
      "- **Execute as**: fullstack-dev\n- **Delegation**: forbidden\n- **Task category**: logic\n- **Working branch**: feature/foo\n",
    ];
    for (const bodyLabel of legacyVariants) {
      withAssignment(bodyLabel, (file) => {
        const result = runCli(["roles", "dispatch", file]);
        expect(result.exitCode).toBe(1);
        const envelope = expectEnvelope(result, "refused", "dispatch.assignment.legacy-format");
        expect(violationCodes(result)).toContain("dispatch.assignment.legacy-format");
        expect(`${envelope.message} ${envelope.recovery}`).toContain("front matter");
      });
    }

    const prose = "Some notes on upcoming work.\n\n**Working branch**: feature/foo might work.\n";
    withAssignment(prose, (file) => {
      const result = runCli(["roles", "dispatch", file]);
      expect(result.exitCode).toBe(1);
      const codes = violationCodes(result);
      expect(codes).toContain("document.frontmatter.absent");
      expect(codes).not.toContain("dispatch.assignment.legacy-format");
    });
  }, { timeout: 30_000 });

  test.each<{
    label: string;
    overrides: Record<string, FixtureValue>;
    args?: string[];
    env?: Record<string, string>;
    exitCode: number;
    expectedCodes?: string[];
    absentCodes?: string[];
  }>([
    { label: "working_branch main (derived)", overrides: { working_branch: "main" }, exitCode: 1, expectedCodes: ["dispatch.default-branch.protected"] },
    { label: "create feature/x from main (no --branch)", overrides: { working_branch: "create feature/x from main" }, exitCode: 0 },
    { label: "create feature/x from main + --branch main", overrides: { working_branch: "create feature/x from main" }, args: ["--branch", "main"], exitCode: 1, expectedCodes: ["dispatch.branch.conflict"] },
    { label: "--branch agrees with working_branch", overrides: {}, args: ["--branch", "feature/foo"], exitCode: 0 },
    { label: "feature/foo + --branch main conflicts", overrides: {}, args: ["--branch", "main"], exitCode: 1, expectedCodes: ["dispatch.branch.conflict"], absentCodes: ["dispatch.default-branch.protected"] },
    { label: "Assignment wins over MSTAR_WORKING_BRANCH", overrides: {}, env: { MSTAR_WORKING_BRANCH: "main" }, exitCode: 0 },
    { label: "direct on main without --branch", overrides: { working_branch: undefined, branch_policy: "direct on main -- team hotfix convention" }, exitCode: 0 },
    { label: "direct on main + --branch main", overrides: { working_branch: undefined, branch_policy: "direct on main -- team hotfix convention" }, args: ["--branch", "main"], exitCode: 0 },
    { label: "branch_policy without reason", overrides: { working_branch: undefined, branch_policy: "direct on main" }, exitCode: 1, expectedCodes: ["assignment.field.branch-policy-missing-reason", "dispatch.default-branch.protected"] },
    { label: "exception branch mismatch", overrides: { working_branch: "main", branch_policy: "direct on main-tmp -- other work" }, exitCode: 1, expectedCodes: ["dispatch.default-branch.protected"] },
    { label: "--branch main fallback without branch form", overrides: { working_branch: undefined }, args: ["--branch", "main"], exitCode: 1, expectedCodes: ["assignment.field.branch-missing", "dispatch.default-branch.protected"] },
    { label: "env main fallback without branch form", overrides: { working_branch: undefined }, env: { MSTAR_WORKING_BRANCH: "main" }, exitCode: 1, expectedCodes: ["assignment.field.branch-missing", "dispatch.default-branch.protected"] },
    { label: "--branch feature/x fallback leaves only branch-missing", overrides: { working_branch: undefined }, args: ["--branch", "feature/x"], exitCode: 1, expectedCodes: ["assignment.field.branch-missing"], absentCodes: ["dispatch.default-branch.protected"] },
  ])("branch precedence: $label", ({ overrides, args = [], env, exitCode, expectedCodes, absentCodes }) => {
    withAssignment(assignment(overrides), (file) => {
      const result = runCli(["roles", "dispatch", file, ...args], env ? { env } : undefined);
      expect(result.exitCode).toBe(exitCode);
      if (exitCode === 0) {
        expectEnvelope(result, "ok", "roles.dispatch.ok");
      } else if (expectedCodes) {
        const codes = violationCodes(result);
        expect(codes).toEqual(expect.arrayContaining(expectedCodes));
        for (const absent of absentCodes ?? []) expect(codes).not.toContain(absent);
      }
    });
  });

  test("read-only roles skip branch gates while body-only fields do not affect writable checks", () => {
    for (const [role, args] of [["verifier", []], ["verifier", ["--branch", "main"]], ["Verifier", []]] as const) {
      withAssignment(assignment({ execute_as: role, task_category: "deep", working_branch: undefined, task_budget: "XS — one round" }), (file) => {
        const result = runCli(["roles", "dispatch", file, ...args]);
        expect(result.exitCode).toBe(0);
        expectEnvelope(result, "ok", "roles.dispatch.ok");
      });
    }
    const bodyOnly = `${assignment({ working_branch: undefined })}\n**Working branch**: feature/foo\n**Execute as**: scout\n`;
    withAssignment(bodyOnly, (file) => {
      const result = runCli(["roles", "dispatch", file]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain("assignment.field.branch-missing");
    });
  }, { timeout: 30_000 });

  test("missing arg, nonexistent file, and foreign option diagnostics", () => {
    const missing = runCli(["roles", "dispatch"]);
    expect(missing.exitCode).toBe(2);
    expectUsageDiagnostic(missing, "assignmentFile");

    const nonexistent = runCli(["roles", "dispatch", "/no/such/assignment.md"]);
    expect(nonexistent.exitCode).toBe(1);
    expectEnvelope(nonexistent, "refused", "roles.dispatch.refused");

    withTempDir("mstar-dispatch-foreign-", (root) => {
      const foreign = runCli(["roles", "dispatch", "--bogus", join(root, "assignment.md")], { cwd: root });
      expect(foreign.exitCode).toBe(2);
      const envelope = JSON.parse(foreign.stdout) as { details?: { diagnostics?: Array<{ code: string }> } };
      expect(envelope.details?.diagnostics).toEqual([expect.objectContaining({ code: "commander.unknownOption" })]);
      expect(JSON.stringify(envelope.details)).not.toContain("assignmentFile");
    });
  }, { timeout: 30_000 });
});

describe("mstar roles dispatch — control writes", () => {
  test("validates control checkout, branch forms, work-domain fallback, read-only bypass, and direct-on policy", () => {
    fixture((_control, linked, file) => {
      const run = (overrides: Record<string, FixtureValue>) => {
        writeFileSync(file, assignment({ write_domain: "control", worktree_path: ".", working_branch: "main", control_write_paths: ".mstar/plans/run.md", ...overrides }));
        return runCli(["roles", "dispatch", file], { cwd: linked });
      };
      const clean = run({});
      expect(clean.exitCode).toBe(0);
      expectEnvelope(clean, "ok", "roles.dispatch.ok");
      expect(violationCodes(run({ worktree_path: linked }))).toContain("dispatch.control-write.worktree-not-control");
      expect(violationCodes(run({ working_branch: "feature/fixture" }))).toContain("dispatch.control-write.branch-mismatch");
      expect(violationCodes(run({ write_domain: "work" }))).toContain("dispatch.default-branch.protected");
      expect(run({ execute_as: "verifier", worktree_path: linked }).exitCode).toBe(0);
      expect(run({ working_branch: undefined, branch_policy: "direct on main \u2014 maintenance" }).exitCode).toBe(0);
      expect(violationCodes(run({ working_branch: undefined, branch_policy: "direct on feature/fixture \u2014 maintenance" }))).toContain("dispatch.control-write.branch-mismatch");
    });
  }, { timeout: 30_000 });

  test("probes declared absent files, slash-less targets, directories, and canonical ignore layout", () => {
    fixture((control, linked, file) => {
      const run = (target: FixtureValue, cwd = linked) => {
        writeFileSync(file, assignment({ write_domain: "control", worktree_path: control, working_branch: "main", control_write_paths: target }));
        return runCli(["roles", "dispatch", file], { cwd });
      };
      writeFileSync(join(control, ".gitignore"), "*.md\n");
      expect(() => execFileSync("git", ["-C", control, "check-ignore", "-q", "--", "notes/run.md/"])).not.toThrow();
      expect(run("notes/run.md").exitCode).toBe(0);
      expect(violationCodes(run("notes/run.txt"))).toContain("dispatch.control-write.target-committable");

      writeFileSync(join(control, ".gitignore"), ".mstar/**\n");
      expect(run(".mstar/notes", control).exitCode).toBe(0);

      writeFileSync(join(control, ".gitignore"), ".mstar/**\n!.mstar/notes/\n!.mstar/notes/**\n");
      expect(violationCodes(run(".mstar/notes"))).toContain("dispatch.control-write.target-committable");
      expect(violationCodes(run(".mstar/notes/"))).toContain("dispatch.control-write.target-committable");
      expect(run(".mstar/plans/run.md").exitCode).toBe(0);
    });

    fixture((control, linked, file) => {
      const run = (targets: FixtureValue) => {
        writeFileSync(file, assignment({ write_domain: "control", worktree_path: control, working_branch: "main", control_write_paths: targets }));
        return runCli(["roles", "dispatch", file], { cwd: linked });
      };
      expect(run(".mstar/sdd/plan-x/report.md").exitCode).toBe(0);
      expect(violationCodes(run(".mstar/specs/spec.md"))).toContain("dispatch.control-write.target-committable");
      expect(violationCodes(run(join(linked, ".mstar", "sdd", "report.md")))).toContain("dispatch.control-write.target-outside-control");
      expect(violationCodes(run(""))).toContain("assignment.field.control-write-paths-missing");
      expect(violationCodes(run(".mstar/sdd/plan-x/report.md, .mstar/specs/spec.md"))).toContain("dispatch.control-write.target-committable");
    }, true);
  }, { timeout: 30_000 });
});

describe("mstar roles dispatch — pointer resolution (compass D14)", () => {
  test("resolves accepted home pointer, refuses out-of-home, missing root, and ambiguous inputs", () => {
    fixture((control, linked) => {
      const assignmentsDir = join(control, ".mstar", "sdd", "plan-x", "assignments");
      mkdirSync(assignmentsDir, { recursive: true });
      const pointed = join(assignmentsDir, "pointed.md");
      writeFileSync(pointed, VALID_ASSIGNMENT);
      withAssignment(`Assignment file: ${pointed}\n`, (file) => {
        const result = runCli(["roles", "dispatch", file], { cwd: linked });
        expect(result.exitCode).toBe(0);
        expectEnvelope(result, "ok", "roles.dispatch.ok");
      });

      const outside = join(control, ".mstar", "scratch");
      mkdirSync(outside, { recursive: true });
      const stray = join(outside, "stray.md");
      writeFileSync(stray, VALID_ASSIGNMENT);
      withAssignment(`Assignment file: ${stray}\n`, (file) => {
        const result = runCli(["roles", "dispatch", file], { cwd: linked });
        expect(result.exitCode).toBe(1);
        expectEnvelope(result, "refused", "dispatch.assignment.path");
        expect(violationCodes(result)).toEqual(["dispatch.assignment.path"]);
      });
    });

    withAssignment(`Assignment file: ${join(tmpdir(), "anywhere.md")}\n`, (file) => {
      withTempDir("mstar-no-root-", (bare) => {
        const result = runCli(["roles", "dispatch", file], { cwd: bare });
        expect(result.exitCode).toBe(1);
        expectEnvelope(result, "refused", "dispatch.assignment.path");
        expect(violationCodes(result)).toEqual(["dispatch.assignment.path"]);
      });
    });

    withAssignment(`Assignment file: ${join(tmpdir(), "anywhere.md")}\n\nsome inline body\n`, (file) => {
      withTempDir("mstar-ambiguous-", (bare) => {
        const result = runCli(["roles", "dispatch", file], { cwd: bare });
        expect(result.exitCode).toBe(1);
        expectEnvelope(result, "refused", "dispatch.assignment.ambiguous");
        expect(violationCodes(result)).toEqual(["dispatch.assignment.ambiguous"]);
      });
    });
  }, { timeout: 30_000 });

  test("pointed control-write resolves worktree_path relative to the POINTED file", () => {
    fixture((control, linked) => {
      const assignmentsDir = join(control, ".mstar", "sdd", "plan-x", "assignments");
      mkdirSync(assignmentsDir, { recursive: true });
      const pointed = join(assignmentsDir, "pointed.md");
      const text = assignment({ write_domain: "control", worktree_path: "../../../..", working_branch: "main", control_write_paths: ".mstar/plans/run.md" });
      writeFileSync(pointed, text);
      const inputFile = join(control, "dispatch-input.md");
      writeFileSync(inputFile, `Assignment file: ${pointed}\n`);
      const viaPointer = runCli(["roles", "dispatch", inputFile], { cwd: linked });
      expect(viaPointer.exitCode).toBe(0);
      expectEnvelope(viaPointer, "ok", "roles.dispatch.ok");

      writeFileSync(inputFile, text);
      const inline = runCli(["roles", "dispatch", inputFile], { cwd: linked });
      expect(inline.exitCode).toBe(1);
      expect(violationCodes(inline)).toContain("dispatch.control-write.worktree-not-control");
    });
  }, { timeout: 30_000 });
});

describe("mstar roles dispatch — delegation & review-selection envelope wiring", () => {
  test("omits delegation and review when absent, carries them when declared", () => {
    withAssignment(assignment(), (file) => {
      const envelope = expectEnvelope(runCli(["roles", "dispatch", file]), "ok", "roles.dispatch.ok");
      expect(envelope.data).not.toHaveProperty("delegation");
      expect(envelope.data).not.toHaveProperty("review");
    });

    withAssignment(assignment({
      write_domain: "work",
      working_branch: ["feature/a", "feature/b"],
      delegation_reasons: ["parallel-work"],
      delegation_reason: "two tracks write one package",
      delegation_isolated: "true",
      delegation_unit: "Task 4",
      execution_mode: "sdd",
      review_risks: ["security"],
      review_handoffs: ["interface-handoff"],
    }), (file) => {
      const envelope = expectEnvelope(runCli(["roles", "dispatch", file]), "ok", "roles.dispatch.ok");
      expect(envelope.data).toMatchObject({
        delegation: {
          unit: "Task 4",
          execution: "child",
          reasons: ["parallel-work"],
          reason: "two tracks write one package",
        },
        review: { taskReview: "selected", seats: expect.arrayContaining(["qc-specialist-2"]) },
      });
    });

    withAssignment(assignment({
      write_domain: "work",
      working_branch: ["feature/a", "feature/b"],
      delegation_reasons: ["parallel-work"],
      delegation_reason: "two tracks write one package",
      delegation_isolated: "true",
    }), (file) => {
      const envelope = expectEnvelope(runCli(["roles", "dispatch", file]), "ok", "roles.dispatch.ok");
      expect(envelope.data).toMatchObject({
        delegation: {
          unit: "assignment.md",
          execution: "child",
          reasons: ["parallel-work"],
          reason: "two tracks write one package",
        },
      });
    });

    withAssignment(assignment({ execution_mode: "sdd", review_risks: "none" }), (file) => {
      const envelope = expectEnvelope(runCli(["roles", "dispatch", file]), "ok", "roles.dispatch.ok");
      expect(envelope.data).toMatchObject({ review: { taskReview: "none", seats: ["qc-specialist"] } });
    });
  }, { timeout: 30_000 });

  test.each<[Record<string, FixtureValue>, string]>([
    [{ write_domain: "work", delegation_reason: '"  "' }, "delegation.reason.missing"],
    [{ execute_as: "verifier", write_domain: "work", delegation_reasons: ["facts-in-context"], delegation_reason: "in context" }, "delegation.direct.not-allowed"],
    [{ write_domain: "work", working_branch: ["feature/a", "feature/b"], delegation_reasons: ["parallel-work"], delegation_reason: "two tracks" }, "delegation.isolation.missing"],
    [{ delegation_reasons: ["facts-in-context", "parallel-work"], delegation_reason: "contradictory" }, "assignment.field.delegation-reasons-conflict"],
    [{ delegation_reasons: ["made-up"], delegation_reason: "reason" }, "assignment.field.delegation-reason-unknown"],
    [{ delegation_isolated: "yes", delegation_reason: "reason" }, "assignment.field.delegation-isolated-invalid"],
    [{ execution_mode: "sdd" }, "review-selection.risks.missing"],
    [{ execution_mode: "sdd", review_risks: ["nonexistent"] }, "review-selection.risk.unknown"],
    [{ execution_mode: "inline", review_risks: ["security"] }, "review-selection.mode.not-sdd"],
    [{ execution_mode: "sdd", review_risks: "security" }, "document.frontmatter.invalid"],
  ])("surfaces %s refusal through the CLI envelope", (overrides, code) => {
    withAssignment(assignment(overrides), (file) => {
      const result = runCli(["roles", "dispatch", file]);
      expect(result.exitCode).toBe(1);
      expect(violationCodes(result)).toContain(code);
    });
  });

  test("empty delegation_reasons refusal preserves recovery keys and canonical reasons on stdout", () => {
    withAssignment(assignment({
      delegation_reasons: [],
      delegation_reason: "child owns this unit",
      delegation_isolated: "true",
      delegation_unit: "Task 4",
    }), (file) => {
      const result = runCli(["roles", "dispatch", file]);
      expect(result.exitCode).toBe(1);
      const envelope = JSON.parse(result.stdout) as { details?: { violations?: { code: string; message: string; fix?: string }[] } };
      const refusal = envelope.details?.violations?.find((entry) => entry.code === "assignment.field.delegation-reasons-empty");
      for (const key of ["delegation_reasons", "delegation_reason", "delegation_isolated", "delegation_unit"]) {
        expect(refusal?.message).toContain(key);
        expect(refusal?.fix).toContain(key);
      }
      expect(refusal?.fix).toContain("remove");
      expect(refusal?.fix).toContain("omit");
      for (const reason of ["facts-in-context", "separate-context", "parallel-work", "fresh-inspection", "narrower-permissions", "independent-control"]) {
        expect(refusal?.fix).toContain(reason);
      }
    });
  });
});
