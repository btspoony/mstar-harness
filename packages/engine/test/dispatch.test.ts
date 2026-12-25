/**
 * Engine dispatch module — Assignment field validation, default-branch gate,
 * execution-mode → QC seat count, dual identity, anti-recursion precheck,
 * control writes, front matter parsing, and Assignment source resolution.
 *
 * see skills/mstar-dispatch-gates/SKILL.md
 */
import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DISPATCH_CALLER_IDENTITIES,
  DISPATCH_MATRIX,
  ROOT_CALLER_ALIASES,
  antiRecursionPrecheck,
  assertDefaultBranchProtected,
  assertDualIdentity,
  assignmentFrontmatterParse,
  assignmentHeaderRegion,
  assignmentRunLimits,
  composeDispatchGate,
  executionModeToN,
  isReadOnlyAssignmentRole,
  legacyAssignmentShape,
  legacyFormatViolation,
  normalizeAssignmentRole,
  parseAssignmentBranchForms,
  parseAssignmentFields,
  parseAssignmentFieldsFromFrontmatter,
  parseBranchPolicyDirectOnBranch,
  parseDispatchIdentity,
  parseEnforcementFlag,
  parseEnforcementFlagFromFrontmatter,
  readAssignmentSource,
  resolveDispatchCaller,
  validateAssignmentFields,
  validateControlWriteAssignment,
} from "../src/domains/workflow/dispatch.js";
import { CANONICAL_ROLE_IDS, QC_SEAT_IDS, REVIEW_SEAT_ROLES } from "../src/kernel/contracts.js";
import { DocumentFrontmatterError, parseDocumentFrontmatterEntries } from "../src/kernel/document-frontmatter.js";
import { validateDocumentFrontmatter } from "../src/kernel/document-schema.js";
import { resolveAssignmentDir } from "../src/kernel/path.js";

type FixtureValue = string | string[] | undefined;

const VALID_ASSIGNMENT = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: feature/foo
execution_mode: sdd
task_budget: S — one implementer round closing the declared Files and gates
---

## Assignment
`;

function assignment(overrides: Record<string, FixtureValue>): string {
  const merged: Record<string, FixtureValue> = {
    execute_as: "fullstack-dev",
    delegation: "forbidden",
    task_category: "logic",
    working_branch: "feature/foo",
    ...overrides,
  };
  const lines = ["---"];
  for (const [field, value] of Object.entries(merged)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      if (value.length === 0) lines.push(`${field}: []`);
      else {
        lines.push(`${field}:`);
        for (const item of value) lines.push(`- ${item}`);
      }
    } else lines.push(`${field}: ${value}`);
  }
  lines.push("---", "", "## Assignment", "");
  return lines.join("\n");
}

const codesOf = (result: { violations: readonly { code: string }[] }): string[] => result.violations.map((v) => v.code);

function withTempRoot(prefix: string, fn: (root: string) => void): void {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  try {
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function withGateFixture(
  opts: { prefix?: string; harness?: boolean; dirty?: boolean },
  fn: (root: string) => void,
): void {
  withTempRoot(opts.prefix ?? "dispatch-gate-", (root) => {
    const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { stdio: "ignore" });
    git("init", "-q", "-b", "main");
    git("config", "user.name", "Fixture");
    git("config", "user.email", "fixture@example.invalid");
    writeFileSync(join(root, ".gitignore"), ".mstar/\n");
    writeFileSync(join(root, "README.md"), "fixture\n");
    git("add", "-A");
    git("commit", "-qm", "fixture");
    if (opts.harness === true) mkdirSync(join(root, ".mstar"), { recursive: true });
    if (opts.dirty === true) writeFileSync(join(root, "README.md"), "fixture edited\n");
    fn(root);
  });
}

describe("validateAssignmentFields — required fields, delegation, ceremony", () => {
  test("accepts complete and minimal-intent assignments; missing core fields report once", () => {
    expect(validateAssignmentFields(VALID_ASSIGNMENT)).toMatchObject({ ok: true, violations: [] });
    expect(validateAssignmentFields(assignment({ delegation: undefined, task_budget: "S — one round" }))).toMatchObject({ ok: true, violations: [] });
    expect(validateAssignmentFields("---\nexecute_as: fullstack-dev\ntask_category: logic\nworking_branch: feature/minimal\ntask_budget: S — one round\n---\n\n## Assignment\n")).toMatchObject({ ok: true, violations: [] });

    const missingExec = validateAssignmentFields(assignment({ execute_as: undefined }));
    expect(codesOf(missingExec)).toContain("assignment.field.execute-as");
    expect(codesOf(missingExec)).not.toContain("assignment.field.delegation");
    expect(codesOf(missingExec)).not.toContain("assignment.field.task-category");
    expect(missingExec.violations.filter((v) => v.message.includes("execute_as"))).toHaveLength(1);

    expect(codesOf(validateAssignmentFields(assignment({ task_category: undefined })))).toContain("assignment.field.task-category");

    const empty = validateAssignmentFields("---\nexecute_as:\ndelegation: \"\"\ntask_category: logic\nworking_branch: feature/foo\n---\n\n## Assignment\n");
    expect(empty.violations.filter((v) => v.code === "assignment.field.execute-as" && v.message.includes("non-empty"))).toHaveLength(1);
    expect(empty.violations.filter((v) => v.code === "assignment.field.delegation" && v.message.includes("non-empty"))).toHaveLength(1);
    expect(codesOf(empty)).not.toContain("assignment.field.task-category");

    const shell = codesOf(validateAssignmentFields("---\n---\n\n## Assignment\n\n(empty)\n"));
    expect(shell).toEqual(expect.arrayContaining(["assignment.field.execute-as", "assignment.field.task-category", "assignment.field.branch-missing"]));
    expect(shell).not.toContain("assignment.field.delegation");

    const body = "---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\nworking_branch: feature/foo\n---\n\n## Assignment\n\n**Execute as**: scout\n**Enforcement**: hard\n";
    expect(parseAssignmentFields(body).executeAs).toBe("fullstack-dev");
    expect(parseEnforcementFlag(body).hard).toBe(false);
  });

  test("explicit empty delegation or leaf grant refuses with recovery while negated phrasings pass", () => {
    for (const value of [
      '""', "allowed", "allowed (parallel)", "none \u2014 allowed", '"forbidden: permitted to spawn"',
      '"n/a (can delegate)"', '"none — granted"', '"forbidden (allows parallel agents)"', '"none — permits spawning"',
      '"forbidden (grants subagents)"', '"n/a (authorization to spawn)"', '"forbidden (not forbidden but allowed)"',
      '"forbidden (no cap on allowed subagents)"', '"forbidden (permits not more than two agents)"',
      '"forbidden (allows not only parallel agents but also reviewers)"',
    ]) {
      const r = validateAssignmentFields(assignment({ delegation: value, task_budget: "S \u2014 one round" }));
      expect(r.ok).toBe(false);
      expect(r.violations.find((v) => v.code === "assignment.field.delegation")?.fix).toBe("omit delegation (defaults to forbidden for leaf roles)");
    }
    for (const value of [
      "forbidden", "forbidden (strict zero delegation)", "forbidden (delegation not allowed)",
      "forbidden (no subagents allowed)", "none \u2014 not permitted", "forbidden \u2014 no delegation allowed",
      "none (not authorized)", "forbidden (grants no subagents)", "forbidden (permits nothing)",
      "forbidden (permits not even one agent)", "forbidden (permits no more than zero agents)",
      "none \u2014 enables no agents", "none \u2014 leaf executor", "n/a",
    ]) {
      expect(codesOf(validateAssignmentFields(assignment({ delegation: value, task_budget: "S \u2014 one round" })))).not.toContain("assignment.field.delegation");
    }
  });

  test.each([
    ["non-empty list", "[allowed]"],
    ["empty list", "[]"],
    ["nested map", "\n  grant: true"],
    ["block scalar", "|\n  forbidden"],
  ])("non-scalar delegation (%s) refuses instead of deriving forbidden", (_kind, value) => {
    const r = validateAssignmentFields(assignment({ delegation: value, task_budget: "S — one round" }));
    expect(r.violations.some((v) => v.code === "document.frontmatter.invalid" && v.message.includes("delegation"))).toBe(true);
    expect(r.violations.find((v) => v.code === "assignment.field.delegation")?.fix).toBe("omit delegation (defaults to forbidden for leaf roles)");
  });

  test("retired ceremony keys fail with document.frontmatter.unknown", () => {
    const unknowns = validateAssignmentFields(assignment({
      delegation: undefined,
      task_budget: "S — one round",
      who_runs_this_turn: "fullstack-dev",
      acceptance_gate: "pm-acceptance",
      phase_gate_checklist: "go",
    })).violations.filter((v) => v.code === "document.frontmatter.unknown").map((v) => v.message);
    for (const key of ["who_runs_this_turn", "acceptance_gate", "phase_gate_checklist"]) {
      expect(unknowns.some((m) => m.includes(key))).toBe(true);
    }
  });
});

describe("control write gates and tracked-change leg", () => {
  test("validates control checkout, branch forms, target ownership, and unresolved control root", () => {
    withGateFixture({ prefix: "dispatch-control-" }, (root) => {
      const linked = join(root, "linked");
      execFileSync("git", ["-C", root, "worktree", "add", "-q", "-b", "feature/test", linked], { stdio: "ignore" });
      const base: Record<string, FixtureValue> = { write_domain: "control", worktree_path: root, working_branch: "main", control_write_paths: [".mstar/plans/run.md"], task_budget: "one round", enforcement: "hard" };
      expect(composeDispatchGate(assignment(base), { cwd: root }).ok).toBe(true);
      expect(codesOf(composeDispatchGate(assignment({ ...base, worktree_path: linked }), { cwd: root }))).toContain("dispatch.control-write.worktree-not-control");
      expect(codesOf(composeDispatchGate(assignment({ ...base, control_write_paths: ["tracked.txt"] }), { cwd: root }))).toContain("dispatch.control-write.target-committable");
      const direct = { ...base, working_branch: undefined, branch_policy: "direct on main — maintenance" };
      expect(validateAssignmentFields(assignment(direct)).ok).toBe(true);
      expect(composeDispatchGate(assignment(direct), { cwd: root }).ok).toBe(true);
      expect(codesOf(composeDispatchGate(assignment({ ...direct, branch_policy: "direct on other — maintenance" }), { cwd: root }))).toContain("dispatch.control-write.branch-mismatch");
      expect(codesOf(composeDispatchGate(assignment(base), { cwd: join(root, "missing") }))).toContain("dispatch.control-write.control-root-unresolved");

      const relText = assignment({ write_domain: "control", worktree_path: "../..", working_branch: "feature/ctl" });
      expect(validateControlWriteAssignment(relText, { cwd: root, assignmentDir: join(root, ".mstar", "assignments") }).some((v) => v.code === "dispatch.control-write.worktree-not-control")).toBe(false);
      expect(validateControlWriteAssignment(relText, { cwd: root }).some((v) => v.code === "dispatch.control-write.worktree-not-control")).toBe(true);
    });
  });

  test("dirty control root refuses writable work/control dispatches; clean root, ignored files, and read-only pass", () => {
    withGateFixture({ prefix: "dispatch-dirty-", harness: true, dirty: true }, (root) => {
      expect(codesOf(composeDispatchGate(assignment({ write_domain: "work", task_budget: "one round" }), { cwd: root }))).toContain("worktree.main.tracked-changes");
      expect(codesOf(composeDispatchGate(assignment({ write_domain: "control", worktree_path: root, working_branch: "main", control_write_paths: [".mstar/plans/run.md"], task_budget: "one round" }), { cwd: root }))).toContain("worktree.main.tracked-changes");
      expect(composeDispatchGate(assignment({ write_domain: "work", task_budget: "one round" }), { cwd: root, writable: false }).ok).toBe(true);
    });
    withGateFixture({ prefix: "dispatch-clean-", harness: true }, (root) => {
      expect(composeDispatchGate(assignment({ write_domain: "work", task_budget: "one round" }), { cwd: root }).ok).toBe(true);
      writeFileSync(join(root, ".mstar", "status.json"), "{}\n");
      expect(composeDispatchGate(assignment({ write_domain: "work", task_budget: "one round" }), { cwd: root }).ok).toBe(true);
    });
  });

  test("control write assignment fields parse block lists, validate domains, paths, and branch combinations", () => {
    const parsed = parseAssignmentFieldsFromFrontmatter("worktree_path: /control\nwrite_domain: control\ncontrol_write_paths:\n- a\n- b\n- c\n");
    expect([parsed.worktreePath, parsed.writeDomain, parsed.controlWritePaths]).toEqual(["/control", "control", ["a", "b", "c"]]);
    const base: Record<string, FixtureValue> = { write_domain: "control", worktree_path: "/control", working_branch: "main", control_write_paths: [".mstar/plans/run.md"], task_budget: "one round" };
    expect(validateAssignmentFields(assignment(base)).ok).toBe(true);
    expect(validateAssignmentFields(assignment({ ...base, write_domain: "work" })).ok).toBe(true);
    expect(validateAssignmentFields(assignment({ ...base, write_domain: "other" })).violations.some((v) => v.code === "assignment.field.write-domain-unknown" && v.severity === "high" && v.fix)).toBe(true);
    expect(codesOf(validateAssignmentFields(assignment({ ...base, worktree_path: undefined, working_branch: undefined })))).toEqual(expect.arrayContaining(["assignment.field.control-write-missing-worktree", "assignment.field.control-write-missing-branch", "assignment.field.branch-missing"]));
    expect(codesOf(validateAssignmentFields(assignment({ ...base, control_write_paths: [] })))).toContain("assignment.field.control-write-paths-missing");
    expect(codesOf(validateAssignmentFields(assignment({ ...base, control_write_paths: [".mstar/plans/*.md"] })))).toContain("assignment.field.control-write-path-invalid");
    expect(codesOf(validateAssignmentFields(assignment({ ...base, branch_policy: "direct on main - reason" })))).toContain("assignment.field.branch-multiple");
  });

  test("gitignored control-domain prototyper notes writes omit branch forms while tracked/work/dev writes stay gated", () => {
    withGateFixture({ prefix: "dispatch-proto-notes-" }, (root) => {
      const notesDraft = assignment({ execute_as: "prototyper", working_branch: undefined, write_domain: "control", worktree_path: root, control_write_paths: [".mstar/notes/2026-12-21/demo/prototypes/"], task_budget: "one round", enforcement: "hard" });
      expect(validateAssignmentFields(notesDraft).ok).toBe(true);
      expect(composeDispatchGate(notesDraft, { cwd: root }).ok).toBe(true);
      expect(codesOf(composeDispatchGate(assignment({ execute_as: "prototyper", working_branch: undefined, write_domain: "control", worktree_path: root, control_write_paths: ["tracked.txt"], task_budget: "one round", enforcement: "hard" }), { cwd: root }))).toContain("dispatch.control-write.target-committable");
      expect(codesOf(validateAssignmentFields(assignment({ execute_as: "prototyper", working_branch: undefined, write_domain: "work", task_budget: "one round" })))).toContain("assignment.field.branch-missing");
      expect(codesOf(validateAssignmentFields(assignment({ execute_as: "fullstack-dev", working_branch: undefined, write_domain: "control", worktree_path: root, control_write_paths: [".mstar/notes/2026-12-21/demo/prototypes/"], task_budget: "one round" })))).toEqual(expect.arrayContaining(["assignment.field.control-write-missing-branch", "assignment.field.branch-missing"]));
    });
  });
});

describe("validateAssignmentFields — branch-form, round-bounding, and task_budget gates", () => {
  const TASK_BUDGET = { task_budget: "S — one focused implementer round" };
  const COMPLETE_ROUND = { budget: "<= 12 file opens / <= 10 minutes", return_shape: "verdict + findings; findings: [] when clean" };

  test.each<[Record<string, FixtureValue>, boolean, string | undefined]>([
    [{ working_branch: "feature/foo", ...TASK_BUDGET }, true, undefined],
    [{ working_branch: "create feature/part2 from feature/foo", ...TASK_BUDGET }, true, undefined],
    [{ working_branch: "create feature/bar from current", ...TASK_BUDGET }, true, undefined],
    [{ working_branch: undefined, branch_policy: "direct on main — team hotfix convention", ...TASK_BUDGET }, true, undefined],
    [{ working_branch: undefined, branch_policy: "direct on main - team hotfix", ...TASK_BUDGET }, true, undefined],
    [{ working_branch: undefined, branch_policy: "direct on main -- team hotfix", ...TASK_BUDGET }, true, undefined],
    [{ working_branch: undefined, branch_policy: "direct on main – team hotfix", ...TASK_BUDGET }, true, undefined],
    [{ working_branch: "", branch_policy: "direct on main — team hotfix convention", ...TASK_BUDGET }, true, undefined],
    [{ working_branch: "create foo from bar extra", ...TASK_BUDGET }, true, undefined],
    [{ working_branch: "created", ...TASK_BUDGET }, true, undefined],
    [{ working_branch: "create/foo", ...TASK_BUDGET }, true, undefined],
    [{ working_branch: "create-user-flow", ...TASK_BUDGET }, true, undefined],
    [{ working_branch: "Create new-branch from main", ...TASK_BUDGET }, true, undefined],
    [{ working_branch: undefined }, false, "assignment.field.branch-missing"],
    [{ branch_policy: "direct on main — hotfix" }, false, "assignment.field.branch-multiple"],
    [{ working_branch: "create feature/part2" }, false, "assignment.field.branch-missing-base"],
    [{ working_branch: "create feature/x from" }, false, "assignment.field.branch-missing-base"],
    [{ working_branch: "create from main" }, false, "assignment.field.branch-missing-base"],
    [{ working_branch: "CREATE new-branch" }, false, "assignment.field.branch-missing-base"],
    [{ working_branch: "create foo" }, false, "assignment.field.branch-missing-base"],
    [{ working_branch: undefined, branch_policy: "direct on main" }, false, "assignment.field.branch-policy-missing-reason"],
    [{ working_branch: undefined, branch_policy: "direct on" }, false, "assignment.field.branch-policy-missing-branch"],
    [{ working_branch: undefined, branch_policy: "merge to main" }, false, "assignment.field.branch-policy-missing-branch"],
  ])("branch-form matrix %j", (overrides, ok, expectedCode) => {
    const r = validateAssignmentFields(assignment(overrides));
    expect(r.ok).toBe(ok);
    if (expectedCode) expect(codesOf(r)).toContain(expectedCode);
    if (expectedCode === "assignment.field.branch-policy-missing-reason") expect(codesOf(r)).not.toContain("assignment.field.branch-policy-missing-branch");
  });

  test("read-only skips branch-form gate; body-quoted keys never satisfy gates", () => {
    expect(validateAssignmentFields(assignment({ execute_as: "scout", task_category: "deep", working_branch: undefined, task_budget: "XS — one round" }), { writable: false }).ok).toBe(true);
    const bodyRound = "---\nexecute_as: qc-specialist\ndelegation: forbidden\ntask_category: review\nworking_branch: feature/x\n---\n\n## Assignment\n\nbudget: <= 12 file opens\nreturn_shape: verdict + findings\n";
    expect(codesOf(validateAssignmentFields(bodyRound, { writable: false }))).toEqual(["assignment.field.budget-missing", "assignment.field.return-shape-missing"]);
    const bodyBranch = "---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\ntask_budget: S\n---\n\n## Assignment\n\nworking_branch: feature/foo\n";
    expect(codesOf(validateAssignmentFields(bodyBranch))).toEqual(["assignment.field.branch-missing"]);
  });

  test("review-seat / audit round bounding gate and N/A rejection", () => {
    const noBudget = validateAssignmentFields(assignment({ execute_as: "qc-specialist", ...COMPLETE_ROUND, budget: undefined }));
    const bV = noBudget.violations.find((v) => v.code === "assignment.field.budget-missing");
    expect([bV?.severity, bV?.message.includes("qc-specialist"), bV?.message.includes("the field is absent"), bV?.fix.includes("budget:"), bV?.fix.includes("never loosen it")]).toEqual(["high", true, true, true, true]);

    const noShape = validateAssignmentFields(assignment({ execute_as: "code-reviewer", ...COMPLETE_ROUND, return_shape: undefined }), { writable: false });
    expect(codesOf(noShape)).toEqual(["assignment.field.return-shape-missing"]);
    expect([noShape.violations[0]!.severity, noShape.violations[0]!.fix.includes("return_shape:")]).toEqual(["high", true]);

    const audit = validateAssignmentFields(assignment({ execute_as: "architect", task_category: "audit" }), { writable: false });
    expect(codesOf(audit)).toEqual(["assignment.field.budget-missing", "assignment.field.return-shape-missing"]);
    expect(audit.violations[0]!.message).toContain("audit round");
    expect(validateAssignmentFields(assignment({ execute_as: "code-reviewer", task_category: "audit", ...COMPLETE_ROUND })).ok).toBe(true);
    expect(validateAssignmentFields(assignment({ execute_as: "qc-specialist-2", ...COMPLETE_ROUND })).ok).toBe(true);
    for (const cat of ["audit (secondary)", "audit_secondary"]) {
      expect(codesOf(validateAssignmentFields(assignment({ execute_as: "architect", task_category: cat }), { writable: false }))).toEqual(["assignment.field.budget-missing", "assignment.field.return-shape-missing"]);
    }
    for (const cat of ["deep", "auditing"]) {
      expect(codesOf(validateAssignmentFields(assignment({ execute_as: "architect", task_category: cat }), { writable: false })).filter((c) => c === "assignment.field.budget-missing" || c === "assignment.field.return-shape-missing")).toEqual([]);
    }
    for (const value of ["N/A", "n/a", "N/a", ""]) {
      expect(codesOf(validateAssignmentFields(assignment({ execute_as: "code-reviewer", ...COMPLETE_ROUND, budget: value }), { writable: false }))).toContain("assignment.field.budget-missing");
    }
    expect(validateAssignmentFields(assignment({ execute_as: "code-reviewer", ...COMPLETE_ROUND, return_shape: "n/a" }), { writable: false }).violations[0]!.message).toContain("N/A");
    expect(codesOf(validateAssignmentFields(assignment({ execute_as: "@QC-Specialist" }), { writable: false }))).toContain("assignment.field.budget-missing");
    expect(validateAssignmentFields(assignment({ execute_as: "qc-specialist-2 (security lens)", ...COMPLETE_ROUND }), { writable: false }).ok).toBe(true);
    for (const seat of ["qc-specialist", "qc-specialist-2", "code-reviewer"]) {
      expect(codesOf(validateAssignmentFields(assignment({ execute_as: seat }), { writable: false }))).toEqual(["assignment.field.budget-missing", "assignment.field.return-shape-missing"]);
    }
    for (const role of ["fullstack-dev", "architect", "ops-engineer", "scout"]) {
      expect(codesOf(validateAssignmentFields(assignment({ execute_as: role, task_category: "logic" }), { writable: false })).filter((c) => c.includes("return-shape"))).toEqual([]);
    }
  });

  test("task_budget gate, exemptions, review budget cap, and assignmentRunLimits", () => {
    const absent = validateAssignmentFields(assignment({}));
    expect(codesOf(absent)).toEqual(["assignment.field.task-budget-missing"]);
    expect([absent.violations[0]!.severity, absent.violations[0]!.fix.includes("task_budget:"), absent.violations[0]!.fix.includes("A1")]).toEqual(["high", true, true]);
    expect(validateAssignmentFields(assignment({ task_budget: "" })).violations[0]!.message).toContain("the field is empty");
    for (const na of ["N/A", "n/a", "N/a"]) expect(validateAssignmentFields(assignment({ task_budget: na })).violations[0]!.message).toContain('the value is "N/A"');
    expect(validateAssignmentFields(assignment({ task_budget: "when it is done" })).ok).toBe(true);
    expect(validateAssignmentFields(assignment({ task_budget: "40 file opens / 90 minutes" })).ok).toBe(true);

    for (const overrides of [
      { execute_as: "@QC-Specialist (security lens)" },
      { execute_as: "architect", task_category: "audit" },
      { execute_as: "architect", task_category: "audit_secondary" },
    ]) expect(codesOf(validateAssignmentFields(assignment(overrides)))).not.toContain("assignment.field.task-budget-missing");

    for (const [overrides, opts] of [
      [{ execute_as: "fullstack-dev", task_category: "auditing" }, {}],
      [{ execute_as: "architect", task_category: "docs" }, {}],
      [{ execute_as: "scout", task_category: "deep", working_branch: undefined }, { writable: false }],
    ] as const) expect(codesOf(validateAssignmentFields(assignment(overrides), opts))).toEqual(["assignment.field.task-budget-missing"]);
    expect(validateAssignmentFields(assignment({ execute_as: "scout", task_category: "deep", task_budget: "XS — one round" }), { writable: false }).ok).toBe(true);

    for (const budget of ["12 file opens / 10 minutes", "<= 8 file opens or <= 5 minutes", "6 file opens / 6 minutes", "one narrow pass"]) {
      expect(validateAssignmentFields(assignment({ execute_as: "qc-specialist", budget, return_shape: "verdict" })).ok).toBe(true);
    }
    for (const budget of ["20 file opens or 20 minutes", "13 file opens / 2 minutes", "12 file opens / 11 minutes", "2 file opens / 1 hour"]) {
      const v = validateAssignmentFields(assignment({ execute_as: "qc-specialist", budget, return_shape: "verdict" })).violations.find(({ code }) => code === "assignment.field.budget-widens");
      expect(v?.message).toContain("widens the core cap");
      expect(v?.fix).toContain("12 file opens or 10 minutes");
    }

    const [declaredReview] = assignmentRunLimits(parseAssignmentFields(assignment({ execute_as: "qc-specialist", ...COMPLETE_ROUND })));
    expect(declaredReview).toMatchObject({ id: "review-seat-expansion", declared: true, declaration: { field: "budget" }, enforcement: "engine" });
    expect(declaredReview!.observableOutcome.trim()).not.toBe("");
    const [undeclaredReview] = assignmentRunLimits(parseAssignmentFields(assignment({ execute_as: "qc-specialist" })));
    expect([undeclaredReview!.id, undeclaredReview!.declared, undeclaredReview!.recovery.includes("fresh or tightened reviewer assignment")]).toEqual(["review-seat-expansion", false, true]);
    const [widenedReview] = assignmentRunLimits(parseAssignmentFields(assignment({ execute_as: "qc-specialist", budget: "20 file opens or 20 minutes", return_shape: "verdict" })));
    expect([widenedReview!.id, widenedReview!.declared]).toEqual(["review-seat-expansion", false]);
    const [declaredImpl] = assignmentRunLimits(parseAssignmentFields(assignment(TASK_BUDGET)));
    expect(declaredImpl).toMatchObject({ id: "implement-round-capacity", declared: true, declaration: { field: "task_budget" }, enforcement: "engine" });
    const [naImpl] = assignmentRunLimits(parseAssignmentFields(assignment({ task_budget: "N/A" })));
    expect([naImpl!.id, naImpl!.declared, naImpl!.measurementSource.includes("never a measured token")]).toEqual(["implement-round-capacity", false, true]);
  });
});

describe("default branch, executionModeToN, and dual identity", () => {
  test.each<[string, { directOnException?: boolean; defaultBranches?: string[] } | undefined, boolean, string | undefined]>([
    ["main", undefined, false, "dispatch.default-branch.protected"],
    ["master", undefined, false, undefined],
    ["feature/foo", undefined, true, undefined],
    ["main", { directOnException: true }, true, undefined],
    ["trunk", undefined, true, undefined],
    ["trunk", { defaultBranches: ["main", "trunk"] }, false, undefined],
    ["", undefined, true, undefined],
  ])("assertDefaultBranchProtected(%s, %j)", (branch, opts, ok, code) => {
    const r = assertDefaultBranchProtected(branch, opts);
    expect(r.ok).toBe(ok);
    if (code) expect(codesOf(r)).toContain(code);
  });

  test.each<[string, Parameters<typeof executionModeToN>[1], boolean, number | undefined, string | undefined]>([
    ["sdd", { risks: [] }, true, 1, undefined],
    ["sdd (Task 1/6)", { risks: [] }, true, 1, undefined],
    ["sdd", undefined, false, undefined, "review-selection.risks.missing"],
    ["sdd", { risks: ["concurrency"] }, true, 2, undefined],
    ["sdd", { risks: [], prBotPresent: true }, true, 0, undefined],
    ["sdd", { risks: ["concurrency"], prBotPresent: true }, true, 1, undefined],
    ["sdd", { risks: ["security"] }, true, 2, undefined],
    ["sdd", { risks: [], policyOverride: { owner: "operator", reason: "release gate" } }, true, 2, undefined],
    ["inline", undefined, true, 1, undefined],
    ["targeted", { seats: ["qc-specialist", "qc-specialist-2"] }, true, 2, undefined],
    ["targeted", { seats: ["qc-specialist-2"] }, true, 1, undefined],
    ["targeted", { seats: ["qc-specialist", "qc-specialist", "qc-specialist-2"] }, true, 2, undefined],
    ["targeted", { seats: ["qc-specialist", "qc-specialist", "qc-specialist"] }, true, 1, undefined],
    ["targeted", { seats: ["qc-specialist", "qc-specialist", "qc-specialist-2", "qc-specialist-2"] }, true, 2, undefined],
    ["targeted", { seats: ["qc-specialist", "qc-specialist-2", "qc-specialist-3"] }, false, undefined, "dispatch.execution-mode.too-many-seats"],
    ["targeted", undefined, false, undefined, "dispatch.execution-mode.missing-seats"],
    ["parallel", undefined, false, undefined, "dispatch.execution-mode.unknown"],
    ["", undefined, false, undefined, "dispatch.execution-mode.missing"],
  ])("executionModeToN(%s, %j)", (mode, opts, ok, n, code) => {
    const r = executionModeToN(mode, opts);
    expect([r.ok, r.n]).toEqual([ok, n]);
    if (code) expect(codesOf(r)).toContain(code);
  });

  test.each<[string[], boolean]>([
    [["qc-specialist", "qc-specialist-2"], true],
    [["qc-specialist-2", "qc-specialist"], true],
    [["qc-specialist"], false],
    [["qc-specialist", "qc-specialist"], false],
    [["qc-specialist", "reviewer"], false],
    [["qc-specialist", "qc-specialist-2", "qc-specialist-3"], false],
    [[], false],
  ])("assertDualIdentity(%j) -> %s", (roles, ok) => {
    const r = assertDualIdentity(roles);
    expect(r.ok).toBe(ok);
    if (!ok) expect(codesOf(r)).toContain("dispatch.dual-identity.invalid");
  });
});

describe("dispatch matrix, identity parsing, and anti-recursion", () => {
  test("matrix invariants, normalization, and caller resolution", () => {
    expect(REVIEW_SEAT_ROLES).toEqual([...QC_SEAT_IDS, "code-reviewer"]);
    expect(Object.isFrozen(DISPATCH_MATRIX)).toBe(true);
    expect(Object.isFrozen(ROOT_CALLER_ALIASES)).toBe(true);
    expect(DISPATCH_CALLER_IDENTITIES).toEqual(["orche", "pm+orche", "mgr", "pm", "drt"]);
    expect(DISPATCH_MATRIX.orche).toEqual([...CANONICAL_ROLE_IDS, "mgr"]);
    expect(DISPATCH_MATRIX["pm+orche"]).toEqual([...CANONICAL_ROLE_IDS, "mgr"]);
    expect(DISPATCH_MATRIX.pm).toEqual([...CANONICAL_ROLE_IDS]);
    expect(DISPATCH_MATRIX.mgr).toEqual([...CANONICAL_ROLE_IDS]);
    expect(DISPATCH_MATRIX.drt).toEqual([]);
    for (const roleId of CANONICAL_ROLE_IDS) expect([DISPATCH_MATRIX[roleId], Object.isFrozen(DISPATCH_MATRIX[roleId])]).toEqual([[], true]);

    expect(parseDispatchIdentity("  ORCHE  ")).toBe("orche");
    expect(parseDispatchIdentity(" PM + ORCHE ")).toBe("pm+orche");
    expect(parseDispatchIdentity("@ pm + orche")).toBe("pm+orche");
    expect(normalizeAssignmentRole("@ fullstack-dev")).toBe("fullstack-dev");
    expect(normalizeAssignmentRole("@@  PM (lead)")).toBe("pm");
    expect(parseDispatchIdentity(" Drt ")).toBe("drt");
    for (const bad of [" PM + ORCH ", "unknown", "", "   ", undefined]) expect(parseDispatchIdentity(bad)).toBeUndefined();

    expect(resolveDispatchCaller("   ")).toEqual({ known: false, identity: "" });
    expect(resolveDispatchCaller("orchestrator")).toMatchObject({ known: true, identity: "orche", isLeaf: false });
    expect(resolveDispatchCaller("build")).toEqual({ known: true, identity: "pm", allowedTargets: [...CANONICAL_ROLE_IDS], isLeaf: false });
    expect(resolveDispatchCaller("build", "pm+orche")).toMatchObject({ known: true, identity: "pm+orche", isLeaf: false });
    expect(resolveDispatchCaller("main", "invalid")).toMatchObject({ known: true, identity: "pm", isLeaf: false });
    expect(resolveDispatchCaller("plan", "drt")).toEqual({ known: true, identity: "drt", allowedTargets: [], isLeaf: true });
    expect(resolveDispatchCaller("qc-specialist (architecture lens)")).toEqual({ known: true, identity: "qc-specialist", allowedTargets: [], isLeaf: true });
    expect(resolveDispatchCaller("unknown-agent")).toEqual({ known: false, identity: "unknown-agent" });
    expect(resolveDispatchCaller("toString")).toEqual({ known: false, identity: "tostring" });
  });

  test("antiRecursionPrecheck enforces zero-delegation, self-type, invalid targets, mgr auth, unknown, and empty", () => {
    for (const [caller, target] of [
      ["fullstack-dev", "fullstack-dev"], ["qc-specialist", "qc-specialist"], ["fullstack-dev", "code-reviewer"],
      ["fullstack-dev", "explore"], ["code-reviewer", "scout"], ["  Fullstack-Dev ", "fullstack-dev"],
      ["@fullstack-dev", "explore"], ["qc-specialist (architecture lens)", "scout"], ["qc-specialist(security)", "fullstack-dev"],
      ["@@drt", "explore"], ["@drt", "fullstack-dev"], ["drt", "explore"], ["fullstack-dev", ""], ["drt", "   "],
    ] as const) {
      const r = antiRecursionPrecheck(caller, target);
      expect(r.violations[0]).toMatchObject({ code: "dispatch.anti-recursion.zero-delegation", severity: "critical", terminal: true });
      expect(r.violations[0]!.fix).toContain("dispatcher");
    }

    expect(antiRecursionPrecheck("orche", "mgr").ok).toBe(true);
    expect(antiRecursionPrecheck("pm+orche", "mgr").ok).toBe(true);
    expect(antiRecursionPrecheck("orchestrator", "mgr").ok).toBe(true);
    expect(antiRecursionPrecheck("build", "mgr", { envIdentity: "pm+orche" }).ok).toBe(true);
    expect(antiRecursionPrecheck("build", "fullstack-dev").ok).toBe(true);
    expect(antiRecursionPrecheck("main", "fullstack-dev").ok).toBe(true);

    for (const lead of ["orche", "pm+orche", "mgr", "pm"] as const) {
      expect(antiRecursionPrecheck(lead, "fullstack-dev").ok).toBe(true);
      expect(antiRecursionPrecheck(lead, "").ok).toBe(true);
      const self = antiRecursionPrecheck(lead, `@${lead.toUpperCase()}`);
      expect(self.violations[0]).toMatchObject({ code: "dispatch.anti-recursion.self-type", severity: "critical", terminal: true });
      expect(self.violations[0]!.message).toContain("callers must not re-invoke their own identity");
      expect(self.violations[0]!.message).not.toContain("leaf executors");
      for (const bad of ["explore", "scout", "pm-iteration", "drt", "unknown-role"]) {
        expect(antiRecursionPrecheck(lead, bad).violations[0]).toMatchObject({ code: "dispatch.target.invalid", severity: "critical", terminal: true });
      }
    }

    const pmToMgr = antiRecursionPrecheck("pm", "mgr");
    expect(pmToMgr.violations[0]).toMatchObject({ code: "dispatch.target.mgr-unauthorized", severity: "critical", terminal: true });
    expect(pmToMgr.violations[0]!.fix).toContain("pm+orche");
    expect(antiRecursionPrecheck("orche", "pm").violations[0]).toMatchObject({ code: "dispatch.target.invalid", terminal: true });

    const unknown = antiRecursionPrecheck("reviewer", "fullstack-dev");
    expect(unknown.violations[0]).toMatchObject({ code: "dispatch.caller.unknown", severity: "high" });
    expect(unknown.violations[0]!.terminal).toBeUndefined();
    expect(unknown.violations[0]!.fix).toContain("MSTAR_SESSION_IDENTITY");

    for (const empty of ["", "   "]) {
      const r = antiRecursionPrecheck(empty, "fullstack-dev");
      expect(r.violations[0]).toMatchObject({ code: "dispatch.anti-recursion.empty-binding", severity: "critical", terminal: true });
      expect(r.violations[0]!.fix).toContain("dispatchBinding");
    }
  });

  test("Layer 0 delegation grants and composeDispatchGate terminal/soft semantics", () => {
    for (const caller of ["orche", "pm+orche", "orchestrator"]) {
      expect(codesOf(validateAssignmentFields(assignment({ execute_as: "mgr", delegation: "allowed" }), { caller }))).not.toContain("assignment.field.delegation");
    }
    expect(codesOf(validateAssignmentFields(assignment({ execute_as: "mgr", delegation: "allowed" }), { caller: "build", envIdentity: "pm+orche" }))).not.toContain("assignment.field.delegation");
    for (const [caller, target] of [
      [undefined, "mgr"], ["pm", "mgr"], ["mgr", "mgr"], ["orche", "pm"], ["orche", "orche"],
      ["pm", "pm"], ["orche", "drt"], ["orche", "fullstack-dev"], ["orche", "code-reviewer"],
    ] as const) {
      const v = validateAssignmentFields(assignment({ execute_as: target, delegation: "allowed" }), { caller }).violations.find((x) => x.code === "assignment.field.delegation");
      expect(v).toBeDefined();
      if (target === "mgr") {
        expect(v!.fix).toContain("MSTAR_SESSION_IDENTITY=orche");
        expect(v!.fix).not.toContain("leaf roles");
      }
    }

    withGateFixture({ prefix: "dispatch-l0-matrix-", harness: true }, (cwd) => {
      const base = { task_budget: "S — one round" };
      for (const identity of ["orche", "pm+orche", "mgr", "pm"]) {
        const self = composeDispatchGate(assignment({ ...base, execute_as: identity }), { caller: identity, callerRequired: true, cwd });
        expect([self.ok, self.hardBlocked, codesOf(self).includes("dispatch.anti-recursion.self-type")]).toEqual([false, true, true]);
        expect(composeDispatchGate(assignment({ ...base, execute_as: "fullstack-dev" }), { caller: identity, callerRequired: true, cwd }).ok).toBe(true);
      }
      expect(composeDispatchGate(assignment({ ...base, execute_as: "mgr", delegation: "allowed" }), { caller: "pm+orche", callerRequired: true, cwd }).ok).toBe(true);
      expect(composeDispatchGate(assignment({ ...base, execute_as: "mgr" }), { caller: "pm", callerRequired: true, cwd })).toMatchObject({ ok: false, hardBlocked: true });
      for (const [caller, code] of [["fullstack-dev", "dispatch.anti-recursion.zero-delegation"], ["drt", "dispatch.anti-recursion.zero-delegation"], ["", "dispatch.anti-recursion.empty-binding"]] as const) {
        const r = composeDispatchGate("Just a plain prompt.", { caller, callerRequired: caller === "", cwd });
        expect([r.ok, r.hardBlocked, r.shaped, r.violations[0]?.code]).toEqual([false, true, false, code]);
      }
      expect(composeDispatchGate(assignment({ ...base, execute_as: "fullstack-dev", enforcement: "soft" }), { caller: "mystery-agent", cwd }).hardBlocked).toBe(false);
      expect(composeDispatchGate(assignment({ ...base, execute_as: "fullstack-dev", enforcement: "hard" }), { caller: "mystery-agent", cwd }).hardBlocked).toBe(true);
      expect(composeDispatchGate("Plain prompt.", { caller: "pm", target: "mgr", cwd })).toMatchObject({ ok: false, hardBlocked: true, shaped: false });
      expect(composeDispatchGate("Plain prompt.", { caller: "unknown-agent", cwd })).toMatchObject({ ok: false, hardBlocked: false, shaped: false });
      expect(composeDispatchGate(assignment({ ...base, execute_as: undefined, enforcement: "soft" }), { caller: "pm", target: "mgr", cwd })).toMatchObject({ ok: false, hardBlocked: true });
    });
  });
});

describe("branch parsing, read-only roles, front matter, and enforcement", () => {
  test.each<[Record<string, FixtureValue>, ReturnType<typeof parseAssignmentBranchForms>]>([
    [{ working_branch: "feature/foo" }, { workingBranch: "feature/foo" }],
    [{ working_branch: "feature/foo extra words" }, { workingBranch: "feature/foo" }],
    [{ working_branch: "create feature/part2 from main" }, { createForm: { name: "feature/part2", base: "main" } }],
    [{ working_branch: "create feature/x" }, { createForm: { name: "feature/x", base: undefined } }],
    [{ working_branch: "Create New-Branch from main" }, { createForm: { name: "New-Branch", base: "main" } }],
    [{ working_branch: "create feature/x from" }, { createForm: { name: "feature/x", base: "" } }],
    [{ working_branch: "create from main" }, { createForm: { name: "", base: "main" } }],
    [{ working_branch: "created" }, { workingBranch: "created" }],
    [{ working_branch: "create/foo" }, { workingBranch: "create/foo" }],
    [{ working_branch: "create-user-flow" }, { workingBranch: "create-user-flow" }],
    [{ working_branch: "create foo from bar extra" }, { workingBranch: "create" }],
    [{ working_branch: "", branch_policy: "direct on main — team hotfix convention" }, { directOn: { branch: "main", reason: "team hotfix convention" } }],
    [{ working_branch: "", branch_policy: "direct on main -- team hotfix" }, { directOn: { branch: "main", reason: "team hotfix" } }],
    [{ working_branch: "", branch_policy: "direct on main - team hotfix" }, { directOn: { branch: "main", reason: "team hotfix" } }],
    [{ working_branch: "", branch_policy: "direct on main – team hotfix" }, { directOn: { branch: "main", reason: "team hotfix" } }],
    [{ working_branch: "", branch_policy: "direct on main" }, { directOn: { branch: "main", reason: "" } }],
    [{ working_branch: "", branch_policy: "direct on main -" }, { directOn: { branch: "main", reason: "" } }],
    [{ working_branch: "", branch_policy: "merge to main" }, {}],
    [{ working_branch: undefined }, {}],
  ])("parseAssignmentBranchForms(%j)", (overrides, expected) => {
    expect(parseAssignmentBranchForms(assignment(overrides))).toEqual(expected);
  });

  test("parseBranchPolicyDirectOnBranch and isReadOnlyAssignmentRole", () => {
    for (const sep of ["—", "–", "--", "-"]) {
      expect(parseBranchPolicyDirectOnBranch(assignment({ working_branch: "", branch_policy: `direct on main ${sep} reason` }))).toBe("main");
    }
    for (const overrides of [
      { working_branch: "", branch_policy: "direct on main" },
      { working_branch: "", branch_policy: "direct on main -" },
      { working_branch: "", branch_policy: "merge to main" },
      { working_branch: "feature/foo" },
    ]) expect(parseBranchPolicyDirectOnBranch(assignment(overrides))).toBeUndefined();
    const bodyQuoted = "---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\nworking_branch: main\n---\n\nbranch_policy: direct on main — hotfix\n";
    expect(parseAssignmentBranchForms(bodyQuoted)).toEqual({ workingBranch: "main" });
    expect(parseBranchPolicyDirectOnBranch(bodyQuoted)).toBeUndefined();

    expect(isReadOnlyAssignmentRole("  @Verifier (goal check) ")).toBe(true);
    for (const role of ["scout", "explore", "  Scout ", "EXPLORE", "prototyper", "fullstack-dev", "qc-specialist", ""]) {
      expect(isReadOnlyAssignmentRole(role)).toBe(false);
    }
    for (const execution_mode of ["inline", "sdd"]) {
      expect(codesOf(composeDispatchGate(assignment({ execute_as: "verifier", working_branch: undefined, task_budget: "S", execution_mode }), { writable: false }))).toContain("assignment.field.verifier-execution");
    }
  });

  test("front matter parsing, schema unknown/invalid keys, carried parseError, and header region", () => {
    const full = "---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\nexecution_mode: sdd\nworking_branch: feature/foo\nbranch_policy: direct on main — hotfix\nworktree_path: /control\nwrite_domain: work\ncontrol_write_paths:\n- .mstar/plans/run.md\n- .mstar/notes/x.jsonl\nbudget: \"<= 12 file opens\"\nreturn_shape: verdict + findings\ntask_budget: S — one implementer round\nenforcement: hard\n---\n\n## Assignment\n";
    expect(parseAssignmentFields(full)).toEqual({
      executeAs: "fullstack-dev", delegation: "forbidden", taskCategory: "logic", executionMode: "sdd",
      workingBranch: "feature/foo", branchPolicy: "direct on main — hotfix", worktreePath: "/control",
      writeDomain: "work", controlWritePaths: [".mstar/plans/run.md", ".mstar/notes/x.jsonl"],
      budget: "<= 12 file opens", returnShape: "verdict + findings", taskBudget: "S — one implementer round",
    });
    expect(parseAssignmentFieldsFromFrontmatter("execution_mode: targeted\n").executionMode).toBe("targeted");
    expect(parseAssignmentFields("---\nworking_branch: 5.0\nworktree_path: 2.50\ntask_budget: true\n---\n")).toEqual({ workingBranch: "5.0", worktreePath: "2.50", taskBudget: "true" });
    expect(parseAssignmentFields("This is not an assignment.")).toEqual({});
    expect(parseAssignmentFields("")).toEqual({});
    const unfenced = "execute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\nworking_branch: feature/foo";
    expect([parseAssignmentFields(unfenced), assignmentHeaderRegion(unfenced), parseEnforcementFlag(`${unfenced}\nenforcement: hard\n`)]).toEqual([{}, "", { hard: false, source: "none" }]);
    const block = full.slice(4, full.indexOf("\n---"));
    expect(parseAssignmentFieldsFromFrontmatter(block)).toEqual(parseAssignmentFields(full));
    expect(parseEnforcementFlagFromFrontmatter(block)).toEqual({ hard: true, source: "assignment" });
    expect(parseAssignmentFields(assignmentHeaderRegion(full))).toEqual(parseAssignmentFields(full));
    expect(assignmentHeaderRegion(assignmentHeaderRegion(VALID_ASSIGNMENT))).toBe(assignmentHeaderRegion(VALID_ASSIGNMENT));
    expect(assignmentHeaderRegion("---\nexecute_as: fullstack-dev\nenforcement: hard\n")).toBe("---\nexecute_as: fullstack-dev\nenforcement: hard\n");
    expect(parseAssignmentFields("---\nexecute_as: fullstack-dev\nenforcement: hard\n")).toEqual({});

    const dup = "---\nexecute_as: fullstack-dev\nexecute_as: architect\ndelegation: forbidden\ntask_category: logic\nworking_branch: feature/foo\n---\n";
    expect(parseAssignmentFields(dup).executeAs).toBeUndefined();
    expect(codesOf(validateDocumentFrontmatter("assignment", dup, "assignment"))).toContain("document.frontmatter.invalid");

    const active = "---\nexecute_as: fullstack-dev\ntask_category: logic\nworking_branch: feature/x\ntask_budget: S\nplan_id: 20261201-synthetic-plan\nexecution_mode: sdd\nwrite_domain: work\ncontrol_write_paths:\n- .mstar/notes/x.jsonl\nskill_presets: standard\nenforcement: hard\n---\n";
    expect(validateDocumentFrontmatter("assignment", active, "assignment")).toMatchObject({ ok: true, violations: [] });
    const unknownKey = "---\nexecute_as: fullstack-dev\ntask_category: logic\nworking_branch: feature/x\ntask_budget: S\ninvented_key: 1\n---\n";
    expect(codesOf(validateDocumentFrontmatter("assignment", unknownKey, "assignment"))).toContain("document.frontmatter.unknown");
    expect(codesOf(validateAssignmentFields(unknownKey))).toContain("document.frontmatter.unknown");

    const malformed = "---\nexecute_as: fullstack-dev\ndelegation: forbidden\n  broken: [unclosed\n---\n\n## Assignment\n";
    expect(() => parseAssignmentFields(malformed)).not.toThrow();
    const parsed = assignmentFrontmatterParse(malformed);
    expect(parsed.entries).toBe(null);
    expect(parsed.parseError).toBeInstanceOf(DocumentFrontmatterError);
    expect(parsed.parseError!.line).toBe(4);
    const carried = composeDispatchGate(malformed, { entries: null, parseError: parsed.parseError });
    const reparsed = composeDispatchGate(malformed);
    const inv = (g: { violations: { code: string; message: string; fix?: string }[] }) => g.violations.filter((v) => v.code === "document.frontmatter.invalid");
    expect(inv(carried).map((v) => v.message)).toEqual(inv(reparsed).map((v) => v.message));
    expect(inv(carried)[0]!.fix).toBe(parsed.parseError!.fix);

    const noBranch = "---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\ntask_budget: S\n---\n";
    const entries = parseDocumentFrontmatterEntries("execute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\ntask_budget: S\nworking_branch: feature/from-entries\n", "test");
    expect(codesOf(validateAssignmentFields(noBranch))).toContain("assignment.field.branch-missing");
    expect(codesOf(validateAssignmentFields(noBranch, { entries }))).not.toContain("assignment.field.branch-missing");
  });

  test("parseEnforcementFlag handles assignment, compass, flat profile, quotes, body isolation, and hostile input", () => {
    expect(parseEnforcementFlagFromFrontmatter("execute_as: dev\nenforcement: hard\n")).toEqual({ hard: true, source: "assignment" });
    for (const v of ["Hard", "HARD", "hArD"]) expect(parseEnforcementFlagFromFrontmatter(`execute_as: dev\nenforcement: ${v}\n`)).toEqual({ hard: true, source: "assignment" });
    for (const v of ["soft", "hard mode", ""]) expect(parseEnforcementFlagFromFrontmatter(`execute_as: dev\nenforcement: ${v}\n`)).toEqual({ hard: false, source: "assignment" });
    for (const v of ["hard", '"hard"', "'HARD'"]) expect(parseEnforcementFlagFromFrontmatter(`enforcement: ${v}\n`, "flat")).toEqual({ hard: true, source: "compass" });
    expect(parseEnforcementFlagFromFrontmatter("enforcement: hard\n")).toEqual({ hard: true, source: "compass" });
    expect(parseEnforcementFlagFromFrontmatter('enforcement: "soft"\n', "flat")).toEqual({ hard: false, source: "compass" });
    for (const v of ["hard'", "'hard", `"hard'`, `'hard"`]) {
      for (const profile of ["flat", "document"] as const) expect(parseEnforcementFlagFromFrontmatter(`enforcement: ${v}\n`, profile)).toEqual({ hard: false, source: "compass" });
    }
    const flatOnly = "iteration_id: 20260808-demo\nstatus: active\nreview_targets: [a,]\nenforcement: hard\n";
    expect(parseEnforcementFlagFromFrontmatter(flatOnly)).toEqual({ hard: false, source: "none" });
    expect(parseEnforcementFlagFromFrontmatter(flatOnly, "flat")).toEqual({ hard: true, source: "compass" });
    expect(parseEnforcementFlag("---\niteration_id: 20260808-demo\nenforcement: hard\n---\n")).toEqual({ hard: true, source: "compass" });
    expect(parseEnforcementFlag("---\nexecute_as: fullstack-dev\n---\n\nenforcement: hard\n")).toEqual({ hard: false, source: "none" });
    expect(parseEnforcementFlag("---\nexecute_as: fullstack-dev\nenforcement: hard\n---\n\nenforcement: soft\n")).toEqual({ hard: true, source: "assignment" });
    for (const input of ["", "*".repeat(10000), "{{{{[[[[)))) ---- \n<<<<", "enforcement"]) expect(() => parseEnforcementFlag(input)).not.toThrow();
  });
});

describe("composeDispatchGate, legacy format, parallel tracks, and readAssignmentSource", () => {
  test("shared host gate composition: caller modes, quoted keys, unterminated fence, env fallback, enforcement", () => {
    withGateFixture({ prefix: "dispatch-shared-gate-", harness: true }, (cwd) => {
      const noBranch = "---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\ntask_budget: S\n---\n\n## Assignment\n";
      expect(composeDispatchGate(VALID_ASSIGNMENT, { cwd })).toMatchObject({ shaped: true, ok: true, violations: [], hardBlocked: false, enforcement: { hard: false, source: "none" } });
      expect(codesOf(composeDispatchGate(assignment({ execution_mode: "sdd", task_budget: "one round" }), { cwd })).some((c) => c.startsWith("review-selection."))).toBe(false);
      expect(codesOf(composeDispatchGate(VALID_ASSIGNMENT, { caller: "fullstack-dev", cwd }))).toContain("dispatch.anti-recursion.zero-delegation");
      expect(composeDispatchGate(VALID_ASSIGNMENT, { caller: "pm", callerRequired: true, cwd }).ok).toBe(true);
      for (const opts of [{ callerRequired: true }, { caller: "   ", callerRequired: true }]) {
        expect(codesOf(composeDispatchGate(VALID_ASSIGNMENT, { ...opts, cwd }))).toContain("dispatch.anti-recursion.empty-binding");
      }
      expect(composeDispatchGate("Just a plain task prompt.")).toEqual({ ok: true, violations: [], shaped: false, enforcement: { hard: false, source: "none" } });
      for (const q of ['"', "'"]) {
        const quoted = `---\n${q}execute_as${q}: fullstack-dev\n${q}delegation${q}: forbidden\n${q}task_category${q}: logic\ntask_budget: S\nworking_branch: feature/foo\n---\n`;
        expect(composeDispatchGate(quoted, { cwd })).toMatchObject({ shaped: true, violations: [] });
      }
      expect(codesOf(composeDispatchGate("---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\nenforcement: hard\n", { cwd }))).toContain("document.frontmatter.absent");
      expect(composeDispatchGate("---\n\n# Notes\n", { cwd }).shaped).toBe(false);
      expect(composeDispatchGate("---\niteration_id: iter-x\nstatus: active\n---\n", { cwd }).shaped).toBe(false);
      expect(codesOf(composeDispatchGate(noBranch, { cwd }))).toContain("assignment.field.branch-missing");
      expect(composeDispatchGate(noBranch, { writable: false })).toMatchObject({ shaped: true, ok: true, violations: [] });
      expect(codesOf(composeDispatchGate(noBranch, { writable: false, callerRequired: true }))).toContain("dispatch.anti-recursion.empty-binding");

      const prev = process.env.MSTAR_WORKING_BRANCH;
      try {
        process.env.MSTAR_WORKING_BRANCH = "main";
        expect(codesOf(composeDispatchGate(noBranch, { cwd }))).toEqual(expect.arrayContaining(["dispatch.default-branch.protected", "assignment.field.branch-missing"]));
        delete process.env.MSTAR_WORKING_BRANCH;
        expect(codesOf(composeDispatchGate(noBranch, { cwd }))).not.toContain("dispatch.default-branch.protected");
      } finally {
        if (prev === undefined) delete process.env.MSTAR_WORKING_BRANCH;
        else process.env.MSTAR_WORKING_BRANCH = prev;
      }

      expect(composeDispatchGate("---\ndelegation: forbidden\ntask_category: logic\nworking_branch: main\nenforcement: hard\n---\n", { cwd })).toMatchObject({ enforcement: { hard: true, source: "assignment" }, hardBlocked: true, ok: false });
      expect(composeDispatchGate("---\ndelegation: forbidden\ntask_category: docs\n---\n\nenforcement: hard\n", { cwd })).toMatchObject({ enforcement: { hard: false }, hardBlocked: false, ok: false });
      expect(composeDispatchGate(`${VALID_ASSIGNMENT.replace("---\n\n", "enforcement: hard\n---\n\n")}`, { caller: "pm", cwd })).toMatchObject({ enforcement: { hard: true, source: "assignment" }, ok: true, hardBlocked: false });
      expect(codesOf(composeDispatchGate("---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\nworking_branch: main\n---\n\nworking_branch: feature/body-only\n", { caller: "pm", cwd }))).toContain("dispatch.default-branch.protected");
      expect(codesOf(composeDispatchGate("---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\nworking_branch: feature/foo\n---\n\nexecute_as: scout\n", { caller: "fullstack-dev", cwd }))).toContain("dispatch.anti-recursion.zero-delegation");
    });
  });

  test("pointer provenance, legacyAssignmentShape, and parallel tracks", () => {
    withGateFixture({ prefix: "dispatch-carrier-parallel-", harness: true }, (cwd) => {
      const empty = composeDispatchGate("", { cwd, fileCarrier: true });
      expect(codesOf(empty)).toEqual(["dispatch.assignment.shape"]);
      expect([empty.violations[0]!.severity, empty.violations[0]!.fix.includes("front-matter"), empty.violations[0]!.fix.includes("pointer")]).toEqual(["high", true, true]);
      expect(codesOf(composeDispatchGate("please refactor\n", { cwd, fileCarrier: true }))).toEqual(["dispatch.assignment.shape"]);
      expect(composeDispatchGate("please refactor\n", { cwd })).toMatchObject({ ok: true, shaped: false, violations: [] });
      expect(composeDispatchGate(VALID_ASSIGNMENT, { cwd, fileCarrier: true })).toMatchObject({ shaped: true, ok: true, violations: [] });
      expect(codesOf(composeDispatchGate("**Execute as**: fullstack-dev\n**Delegation**: forbidden\n", { cwd, fileCarrier: true }))).toContain("dispatch.assignment.shape");

      expect(legacyAssignmentShape("**Execute as**: fullstack-dev\n**Delegation**: forbidden\n")).toBe(true);
      expect(legacyAssignmentShape("please note the Execute as: field\n")).toBe(false);
      expect(legacyAssignmentShape(`${VALID_ASSIGNMENT}\n**Execute as**: fullstack-dev\n**Delegation**: forbidden\n`)).toBe(false);
      const backtick = "## Assignment\n\n```markdown\n**Execute as**: fullstack-dev\n**Delegation**: forbidden\n```\n";
      expect(legacyAssignmentShape(backtick)).toBe(false);
      expect(legacyAssignmentShape(backtick.replaceAll("```", "~~~"))).toBe(false);
      expect(legacyAssignmentShape(`${backtick}\n**Execute as**: fullstack-dev\n**Delegation**: forbidden\n`)).toBe(true);
      expect(legacyFormatViolation()).toMatchObject({ code: "dispatch.assignment.legacy-format", severity: "high", terminal: true });
      const legacyGate = composeDispatchGate("## Assignment\n\n**Execute as**: fullstack-dev\n**Delegation**: forbidden\n", { cwd });
      expect(codesOf(legacyGate)).toContain("dispatch.assignment.legacy-format");
      expect(codesOf(legacyGate)).not.toContain("document.frontmatter.absent");
      expect(legacyGate.violations.find((v) => v.code === "dispatch.assignment.legacy-format")?.terminal).toBe(true);

      const twoBranches = assignment({ working_branch: ["feature/a", "feature/b"], worktree_path: ["/srv/a", "/srv/b"], enforcement: "hard", task_budget: "S" });
      expect(parseAssignmentFields(twoBranches).workingBranches).toEqual(["feature/a", "feature/b"]);
      expect(parseAssignmentFields(twoBranches).worktreePaths).toEqual(["/srv/a", "/srv/b"]);
      expect(composeDispatchGate(twoBranches, { cwd }).violations.filter((v) => v.code.startsWith("assignment.field.branch"))).toEqual([]);
      expect(composeDispatchGate(twoBranches, { cwd }).hardBlocked).toBe(false);
      expect(codesOf(composeDispatchGate(assignment({ working_branch: ["feature/a", "main"], task_budget: "S" }), { cwd })).filter((c) => c === "dispatch.default-branch.protected")).toHaveLength(1);
      expect(validateDocumentFrontmatter("assignment", "---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\nworking_branch:\n- feature/a\n- \"\"\ntask_budget: S\n---\n", "assignment").violations.some((v) => v.message.includes("invalid working_branch"))).toBe(true);
      expect(codesOf(validateDocumentFrontmatter("assignment", assignment({ dispatch_mode: "parallel" } as never), "assignment"))).toContain("document.frontmatter.unknown");
      expect(validateAssignmentFields(assignment({ write_domain: "control", worktree_path: ["/a", "/b"], working_branch: ["feature/a", "feature/b"], control_write_paths: [".mstar/status.json"] })).violations.find((v) => v.code === "assignment.field.control-write-parallel-tracks")?.terminal).toBe(true);
      expect(validateAssignmentFields(assignment({ write_domain: "control", worktree_path: [], working_branch: "feature/a", control_write_paths: [".mstar/status.json"] })).violations.find((v) => v.code === "assignment.field.control-write-parallel-tracks")?.terminal).toBe(true);
      expect(codesOf(validateAssignmentFields(assignment({ write_domain: "control", worktree_path: "/srv/ctl", working_branch: "feature/ctl", control_write_paths: [".mstar/status.json"] })))).not.toContain("assignment.field.control-write-parallel-tracks");
    });
  });

  test("readAssignmentSource enforces homes, containment, symlinks, CRLF, file types, and ambiguity", () => {
    withTempRoot("dispatch-source-", (root) => {
      const harnessDir = join(root, ".mstar");
      const homeFile = (segments: string[], name = "assignment.md"): string => {
        const dir = join(root, ...segments);
        mkdirSync(dir, { recursive: true });
        const file = join(dir, name);
        writeFileSync(file, VALID_ASSIGNMENT);
        return file;
      };

      for (const segments of [
        [".mstar", "sdd", "plan-1", "assignments"],
        [".mstar", "iterations", "iter-1", "assignments"],
        [".mstar", "workflows", "wf-1", "assignments"],
        [".mstar", "assignments"],
      ]) {
        const file = homeFile(segments);
        const res = readAssignmentSource(`Assignment file: ${file}\n`, { harnessDir });
        expect(res).toMatchObject({ ok: true, text: VALID_ASSIGNMENT, path: file });
      }

      const outside = join(root, "outside.md");
      writeFileSync(outside, VALID_ASSIGNMENT);
      const outRes = readAssignmentSource(`Assignment file: ${outside}\n`, { harnessDir });
      expect(outRes).toMatchObject({ ok: false, code: "dispatch.assignment.path", severity: "critical", terminal: true });
      if (!outRes.ok) {
        expect(outRes.fix).toContain("accepted assignment home");
        expect(outRes.fix).toContain("inline");
      }

      expect(readAssignmentSource(`Assignment file: ${join(root, ".mstar", "sdd", "plan-2", "assignments", "missing.md")}\n`, { harnessDir })).toMatchObject({ ok: false, code: "dispatch.assignment.path" });
      const inlinePass = readAssignmentSource(VALID_ASSIGNMENT, { harnessDir: join(root, "no-such") });
      expect(inlinePass).toMatchObject({ ok: true, text: VALID_ASSIGNMENT });
      if (inlinePass.ok) expect(inlinePass.path).toBeUndefined();
      expect(readAssignmentSource("Assignment file: sdd/plan-1/assignments/x.md\n", { harnessDir })).toMatchObject({ ok: false, code: "dispatch.assignment.path" });

      const inHome = homeFile([".mstar", "assignments"]);
      expect(readAssignmentSource(`Assignment file: ${inHome}\n\n${VALID_ASSIGNMENT}\n`, { harnessDir })).toMatchObject({ ok: false, code: "dispatch.assignment.ambiguous" });
      expect(readAssignmentSource(`\n\n  Assignment file: ${inHome}\n\nsome body\n`, { harnessDir })).toMatchObject({ ok: false, code: "dispatch.assignment.ambiguous" });
      expect(readAssignmentSource(`Assignment file: ${inHome}\r\n`, { harnessDir })).toMatchObject({ ok: true, path: inHome, text: VALID_ASSIGNMENT });
      const prosePass = readAssignmentSource(`please review\n\nAssignment file: ${inHome}\n`, { harnessDir });
      expect(prosePass.ok).toBe(true);
      if (prosePass.ok) expect(prosePass.path).toBeUndefined();
      const quotedPass = readAssignmentSource(`${VALID_ASSIGNMENT}\n> Assignment file: ${inHome}\n`, { harnessDir });
      expect(quotedPass.ok).toBe(true);
      if (quotedPass.ok) expect(quotedPass.path).toBeUndefined();

      const escapeDir = join(root, ".mstar", "sdd", "plan-3", "assignments");
      mkdirSync(escapeDir, { recursive: true });
      const escapeLink = join(escapeDir, "link.md");
      symlinkSync(outside, escapeLink);
      expect(readAssignmentSource(`Assignment file: ${escapeLink}\n`, { harnessDir })).toMatchObject({ ok: false, code: "dispatch.assignment.path" });

      const inHomeLink = join(escapeDir, "in-home.md");
      symlinkSync(inHome, inHomeLink);
      expect(readAssignmentSource(`Assignment file: ${inHomeLink}\n`, { harnessDir })).toMatchObject({ ok: true, text: VALID_ASSIGNMENT });

      expect(readAssignmentSource(`Assignment file: ${inHome}\n`, { harnessDir: null })).toMatchObject({ ok: false, code: "dispatch.assignment.path" });
      const loose = join(root, ".mstar", "sdd", "loose.md");
      writeFileSync(loose, VALID_ASSIGNMENT);
      expect(readAssignmentSource(`Assignment file: ${loose}\n`, { harnessDir })).toMatchObject({ ok: false, code: "dispatch.assignment.path" });
      expect(readAssignmentSource(`Assignment file: ${join(escapeDir, "..", "..", "loose.md")}\n`, { harnessDir })).toMatchObject({ ok: false, code: "dispatch.assignment.path" });

      const draftDir = resolveAssignmentDir({ harnessDir, planId: "..draft" })!;
      mkdirSync(draftDir, { recursive: true });
      const draftFile = join(draftDir, "assignment.md");
      writeFileSync(draftFile, VALID_ASSIGNMENT);
      expect(readAssignmentSource(`Assignment file: ${draftFile}\n`, { harnessDir })).toMatchObject({ ok: true, text: VALID_ASSIGNMENT });

      const dirTarget = join(escapeDir, "leaf.md");
      mkdirSync(dirTarget, { recursive: true });
      const dirRes = readAssignmentSource(`Assignment file: ${dirTarget}\n`, { harnessDir });
      expect(!dirRes.ok && dirRes.message.includes("regular file")).toBe(true);

      const fsRootHarness = join(root, "rooted");
      mkdirSync(fsRootHarness, { recursive: true });
      writeFileSync(join(fsRootHarness, ".mstarc"), "[config]\nsdd_dir = /\n");
      const rootRes = readAssignmentSource("Assignment file: /root-plan-x/assignments/assignment.md\n", { harnessDir: fsRootHarness });
      expect(!rootRes.ok && rootRes.message.includes("cannot be read") && !rootRes.message.includes("outside every accepted assignment home")).toBe(true);
      const looseRoot = readAssignmentSource("Assignment file: /loose-root-x.md\n", { harnessDir: fsRootHarness });
      expect(!looseRoot.ok && looseRoot.message.includes("outside every accepted assignment home")).toBe(true);

      if (process.platform !== "win32") {
        const fifo = join(escapeDir, "pipe.md");
        try {
          execFileSync("mkfifo", [fifo]);
          const fifoRes = readAssignmentSource(`Assignment file: ${fifo}\n`, { harnessDir });
          expect(!fifoRes.ok && fifoRes.message.includes("regular file")).toBe(true);
        } catch {
          // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
        }
      }
    });
  });
});
