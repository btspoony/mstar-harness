/**
 * Engine dispatch module — Assignment field validation, default-branch gate,
 * execution-mode → QC seat count, dual identity, anti-recursion precheck.
 *
 * Spec sources (each test cites the skill/reference section it enforces):
 * - Assignment fields live in the document FRONT MATTER (compass D15) —
 *   `parseAssignmentFields` reads snake_case front matter keys only; a
 *   body-quoted template label can neither satisfy nor disable a gate.
 * - Assignment field contract — `execute_as` / `delegation` / `task_category`
 * present with non-empty values; paste-only assignments missing fields are
 * flagged: `mstar-dispatch-gates` SKILL.md § "调度防串扰（强制）" +
 * § "Assignment 顶部反模式块" + § 反模式（派发）("Assignment 已写、invoke
 * 为零（paste-only）").
 * - Branch-field forms — writable Assignment must contain EXACTLY ONE of
 * `working_branch: <existing>` | `working_branch: create <new> from <base>`
 * | `branch_policy: direct on <branch> — <reason>`; `create` without
 * `<base>` is flagged (never assume `main`): `mstar-branch-worktree`
 * SKILL.md § "Assignment 要求（PM）" + § "`<base>` 与叠分支（stacked
 * branches）".
 * - Review/audit round-bounding fields — an Assignment whose `execute_as`
 * names a review seat, or whose `task_category` starts with `audit`, must
 * carry non-empty `budget` and `return_shape` values that are not `N/A`;
 * the cap may only tighten the default: `mstar-harness-core` SKILL.md
 * § "定向执行与验证边界" + `mstar-review-qc` SKILL.md § "席位预算与截断（PM）".
 * - Task budget (implement / ops rounds) — the exact complement of the
 * review/audit rounds (implement/ops, including non-audit docs Prepare and
 * orientation roles) must carry a non-empty `task_budget` value that is not
 * `N/A` (presence-only; adequacy stays in PM's Prepare check): capacity
 * contract spec § A1–A3.
 * - Default-protected-branch gate — no writable work on `main`/`master`
 * unless the Assignment carries an explicit `branch_policy: direct on
 * <branch> — <reason>` exception: `mstar-branch-worktree` SKILL.md
 * § "Git 功能分支门禁（业务仓库）" § 默认规则.
 * - N→seat mapping — sdd → 1–2 (pr-bot-aware: 0 with active PR bot and no
 *   declared risks; default qc1; dual override qc1 + qc2), inline → 1
 *   (qc.md), targeted re-review → listed seats (1–2): `mstar-dispatch-gates`
 *   SKILL.md + `mstar-roles` SKILL.md "QC reviewer" 参数表.
 * - Dual identity — initial dual wave exactly `qc-specialist` /
 *   `qc-specialist-2`: `mstar-dispatch-gates` SKILL.md + `mstar-roles` SKILL.md
 *   QC reviewer 参数表.
 * - Anti-recursion — leaf executor MUST NOT invoke a Task/subagent whose
 * role binding (`subagent_type` / `agent` / `subagent`) equals its own
 * `execute_as` (NEVER red line): `mstar-dispatch-gates` SKILL.md
 * § "承接方反递归红线（NEVER / DO NOT；leaf executor 必读）".
 *
 * see skills/mstar-dispatch-gates/SKILL.md
 */
import { afterAll, describe, expect, test } from "bun:test";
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
  assignmentHeaderRegion,
  assignmentRunLimits,
  composeDispatchGate,
  executionModeToN,
  isReadOnlyAssignmentRole,
  normalizeAssignmentRole,
  parseAssignmentBranchForms,
  parseAssignmentFields,
  parseAssignmentFieldsFromFrontmatter,
  parseBranchPolicyDirectOnBranch,
  parseDispatchIdentity,
  parseEnforcementFlag,
  parseEnforcementFlagFromFrontmatter,
  legacyAssignmentShape,
  assignmentFrontmatterParse,
  legacyFormatViolation,
  resolveDispatchCaller,
  validateAssignmentFields,
  validateControlWriteAssignment,
  readAssignmentSource,
} from "../src/domains/workflow/dispatch.js";
import { CANONICAL_ROLE_IDS, QC_SEAT_IDS, REVIEW_SEAT_ROLES } from "../src/kernel/contracts.js";
import { validateDocumentFrontmatter } from "../src/kernel/document-schema.js";
import { parseDocumentFrontmatterEntries, DocumentFrontmatterError } from "../src/kernel/document-frontmatter.js";
import { resolveAssignmentDir } from "../src/kernel/path.js";

/**
 * snake_case keys the fixture builder emits; arrays become YAML block lists.
 * see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
 */
type FixtureValue = string | string[] | undefined;

/** Minimal well-formed writable assignment (all required fields + one branch form). */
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

/**
 * Override keys may use the snake_case front matter spelling directly.
 * see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
 */
function assignment(overrides: Record<string, FixtureValue>): string {
  const base: Record<string, FixtureValue> = {
    execute_as: "fullstack-dev",
    delegation: "forbidden",
    task_category: "logic",
    working_branch: "feature/foo",
  };
  const merged: Record<string, FixtureValue> = { ...base, ...overrides };
  const lines = ["---"];
  for (const [field, value] of Object.entries(merged)) {
    // `undefined` overrides DROP the field — the missing-field probes rely on it.
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      if (value.length === 0) {
        lines.push(`${field}: []`);
      } else {
        lines.push(`${field}:`);
        for (const item of value) lines.push(`- ${item}`);
      }
    } else {
      lines.push(`${field}: ${value}`);
    }
  }
  lines.push("---", "", "## Assignment", "");
  return lines.join("\n");
}

/**
 * why: the dispatch gate resolves its control root from `cwd`, so a case that
 * omits one reads whatever checkout is running the suite and flips on that
 * checkout's Git state; a fixture keeps the verdict the case asserts. `harness`
 * adds the `.mstar/` marker the control-root leg requires; `dirty` edits a
 * tracked file so the leg refuses.
 */
function gateFixture(opts: { prefix?: string; harness?: boolean; dirty?: boolean } = {}): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), opts.prefix ?? "dispatch-gate-")));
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
  return root;
}
describe("validateAssignmentFields — required field matrix", () => {
  test("accepts a complete writable assignment", () => {
    const result = validateAssignmentFields(VALID_ASSIGNMENT);
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test("missing execute_as → assignment.field.execute-as", () => {
    const r = validateAssignmentFields(assignment({ execute_as: undefined }));
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "assignment.field.execute-as")).toBe(true);
    expect(r.violations.some((v) => v.code === "assignment.field.delegation")).toBe(false);
    expect(r.violations.some((v) => v.code === "assignment.field.task-category")).toBe(false);
  });

  test("missing core fields report exactly one assignment.field violation", () => {
    const r = validateAssignmentFields(assignment({ execute_as: undefined }));
    const executeAs = r.violations.find((v) => v.code === "assignment.field.execute-as");
    expect(executeAs).toBeDefined();
    expect(r.violations.filter((v) => v.message.includes("execute_as"))).toHaveLength(1);
  });

  test("omitted delegation on a leaf role derives forbidden with no refusal", () => {
    const r = validateAssignmentFields(assignment({ delegation: undefined, task_budget: "S — one round" }));
    expect(r.ok).toBe(true);
    expect(r.violations).toEqual([]);
  });

  test("explicit empty delegation or leaf delegation grant refuses with recovery", () => {
    for (const value of [
      '""',
      "allowed",
      "allowed (parallel)",
      "none \u2014 allowed",
      '"forbidden: permitted to spawn"',
      '"n/a (can delegate)"',
      '"none — granted"',
      '"forbidden (allows parallel agents)"',
      '"none — permits spawning"',
      '"forbidden (grants subagents)"',
      '"n/a (authorization to spawn)"',
      '"forbidden (not forbidden but allowed)"',
      '"forbidden (no cap on allowed subagents)"',
      '"forbidden (permits not more than two agents)"',
      '"forbidden (allows not only parallel agents but also reviewers)"',
    ]) {
      const r = validateAssignmentFields(assignment({ delegation: value, task_budget: "S \u2014 one round" }));
      expect(r.ok).toBe(false);
      const delegation = r.violations.find((v) => v.code === "assignment.field.delegation");
      expect(delegation).toBeDefined();
      expect(delegation?.fix).toBe("omit delegation (defaults to forbidden for leaf roles)");
    }
    for (const value of [
      "forbidden",
      "forbidden (strict zero delegation)",
      "forbidden (delegation not allowed)",
      "forbidden (no subagents allowed)",
      "none \u2014 not permitted",
      "forbidden \u2014 no delegation allowed",
      "none (not authorized)",
      "forbidden (grants no subagents)",
      "forbidden (permits nothing)",
      "forbidden (permits not even one agent)",
      "forbidden (permits no more than zero agents)",
      "none \u2014 enables no agents",
      "none \u2014 leaf executor",
      "n/a",
    ]) {
      const r = validateAssignmentFields(assignment({ delegation: value, task_budget: "S \u2014 one round" }));
      expect(r.violations.some((v) => v.code === "assignment.field.delegation")).toBe(false);
    }
  });

  test.each([
    ["non-empty list", "[allowed]"],
    ["empty list", "[]"],
    ["nested map", "\n  grant: true"],
    ["block scalar", "|\n  forbidden"],
  ])("non-scalar delegation (%s) refuses instead of deriving forbidden", (_kind, value) => {
    const r = validateAssignmentFields(assignment({ delegation: value, task_budget: "S — one round" }));
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "document.frontmatter.invalid" && v.message.includes("delegation"))).toBe(true);
    const delegation = r.violations.find((v) => v.code === "assignment.field.delegation");
    expect(delegation).toBeDefined();
    expect(delegation?.fix).toBe("omit delegation (defaults to forbidden for leaf roles)");
  });

  test("minimal-intent assignment without delegation or ceremony keys passes", () => {
    const minimal = `---
execute_as: fullstack-dev
task_category: logic
working_branch: feature/minimal
task_budget: S — one implementer round
---

## Assignment
`;
    const r = validateAssignmentFields(minimal);
    expect(r.ok).toBe(true);
    expect(r.violations).toEqual([]);
  });

  test("retired ceremony keys fail with document.frontmatter.unknown", () => {
    const r = validateAssignmentFields(assignment({
      delegation: undefined,
      task_budget: "S — one round",
      who_runs_this_turn: "fullstack-dev",
      acceptance_gate: "pm-acceptance",
      phase_gate_checklist: "go",
    }));
    expect(r.ok).toBe(false);
    const unknowns = r.violations.filter((v) => v.code === "document.frontmatter.unknown").map((v) => v.message);
    expect(unknowns.some((m) => m.includes("who_runs_this_turn"))).toBe(true);
    expect(unknowns.some((m) => m.includes("acceptance_gate"))).toBe(true);
    expect(unknowns.some((m) => m.includes("phase_gate_checklist"))).toBe(true);
  });

  test("missing task_category → assignment.field.task-category", () => {
    const r = validateAssignmentFields(assignment({ task_category: undefined }));
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "assignment.field.task-category")).toBe(true);
  });

  test("empty required values → assignment.field.* (one code per field, missing or empty)", () => {
    const text = `---
execute_as:
delegation: ""
task_category: logic
working_branch: feature/foo
---

## Assignment
`;
    const r = validateAssignmentFields(text);
    expect(r.ok).toBe(false);
    const executeAs = r.violations.filter((v) => v.code === "assignment.field.execute-as");
    expect(executeAs).toHaveLength(1);
    expect(executeAs[0]!.message).toContain("non-empty");
    const delegation = r.violations.filter((v) => v.code === "assignment.field.delegation");
    expect(delegation).toHaveLength(1);
    expect(delegation[0]!.message).toContain("non-empty");
    expect(r.violations.some((v) => v.code === "assignment.field.task-category")).toBe(false);
  });

  test("paste-only shell (fenced but no fields at all) flags required fields + branch form", () => {
    const r = validateAssignmentFields("---\n---\n\n## Assignment\n\n(empty)\n");
    expect(r.ok).toBe(false);
    const codes = r.violations.map((v) => v.code);
    expect(codes).toContain("assignment.field.execute-as");
    expect(codes).not.toContain("assignment.field.delegation");
    expect(codes).toContain("assignment.field.task-category");
    expect(codes).toContain("assignment.field.branch-missing");
  });

  test("a body `**Execute as**: x` line is ignored — the front matter is the only field source", () => {
    const text = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: feature/foo
---

## Assignment

**Execute as**: scout
**Enforcement**: hard
`;
    expect(parseAssignmentFields(text).executeAs).toBe("fullstack-dev");
    expect(parseEnforcementFlag(text).hard).toBe(false);
  });
});

describe("control write host gate", () => {
  test("validates the control checkout, branch forms and target ownership", () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "dispatch-control-")));
    try {
      const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { stdio: "ignore" });
      git("init", "-q", "-b", "main");
      git("config", "user.name", "Fixture");
      git("config", "user.email", "fixture@example.invalid");
      writeFileSync(join(root, ".gitignore"), ".mstar/\n");
      git("add", ".gitignore");
      git("commit", "-qm", "fixture");
      const linked = join(root, "linked");
      git("worktree", "add", "-q", "-b", "feature/test", linked);
      const base: Record<string, FixtureValue> = { write_domain: "control", worktree_path: root, working_branch: "main", control_write_paths: [".mstar/plans/run.md"], task_budget: "one round", enforcement: "hard" };
      expect(composeDispatchGate(assignment(base), { cwd: root }).ok).toBe(true);
      expect(composeDispatchGate(assignment({ ...base, worktree_path: linked }), { cwd: root }).violations.map((v) => v.code)).toContain("dispatch.control-write.worktree-not-control");
      expect(composeDispatchGate(assignment({ ...base, control_write_paths: ["tracked.txt"] }), { cwd: root }).violations.map((v) => v.code)).toContain("dispatch.control-write.target-committable");
      const direct = { ...base, working_branch: undefined, branch_policy: "direct on main — maintenance" };
      expect(validateAssignmentFields(assignment(direct)).ok).toBe(true);
      expect(composeDispatchGate(assignment(direct), { cwd: root }).ok).toBe(true);
      expect(composeDispatchGate(assignment({ ...direct, branch_policy: "direct on other — maintenance" }), { cwd: root }).violations.map((v) => v.code)).toContain("dispatch.control-write.branch-mismatch");
      expect(composeDispatchGate(assignment(base), { cwd: join(root, "missing") }).violations.map((v) => v.code)).toContain("dispatch.control-write.control-root-unresolved");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("composeDispatchGate — control root tracked-change leg (writable)", () => {
  test("a writable dispatch on a dirty harness control root is refused", () => {
    const root = gateFixture({ prefix: "dispatch-dirty-control-", harness: true, dirty: true });
    try {
      const refused = composeDispatchGate(assignment({ write_domain: "work", task_budget: "one round" }), { cwd: root });
      expect(refused.violations.map((v) => v.code)).toContain("worktree.main.tracked-changes");
      expect(refused.ok).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("a writable control-domain dispatch is gated too — the question is domain-independent", () => {
    const root = gateFixture({ prefix: "dispatch-dirty-control-domain-", harness: true, dirty: true });
    try {
      const text = assignment({ write_domain: "control", worktree_path: root, working_branch: "main", control_write_paths: [".mstar/plans/run.md"], task_budget: "one round" });
      const refused = composeDispatchGate(text, { cwd: root });
      expect(refused.violations.map((v) => v.code)).toContain("worktree.main.tracked-changes");
      expect(refused.ok).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  test("a clean harness control root passes and read-only roles are unaffected", () => {
    const root = gateFixture({ prefix: "dispatch-clean-control-", harness: true });
    try {
      expect(composeDispatchGate(assignment({ write_domain: "work", task_budget: "one round" }), { cwd: root }).ok).toBe(true);
      // invariant: ignored process state never dirties the gate.
      writeFileSync(join(root, ".mstar", "status.json"), "{}\n");
      expect(composeDispatchGate(assignment({ write_domain: "work", task_budget: "one round" }), { cwd: root }).ok).toBe(true);
      // invariant: the read-only leg skips the tracked-change gate even on a dirty root.
      writeFileSync(join(root, "README.md"), "fixture edited\n");
      expect(composeDispatchGate(assignment({ write_domain: "work", task_budget: "one round" }), { cwd: root, writable: false }).ok).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("control write assignment fields", () => {
  const base: Record<string, FixtureValue> = {
    write_domain: "control",
    worktree_path: "/control",
    working_branch: "main",
    control_write_paths: [".mstar/plans/run.md"],
    task_budget: "one round",
  };

  test("parses fields and block-list paths from the front matter", () => {
    const fields = parseAssignmentFieldsFromFrontmatter("worktree_path: /control\nwrite_domain: control\ncontrol_write_paths:\n- a\n- b\n- c\n");
    expect(fields.worktreePath).toBe("/control");
    expect(fields.writeDomain).toBe("control");
    expect(fields.controlWritePaths).toEqual(["a", "b", "c"]);
  });

  test("accepts control and work, rejects unknown domains", () => {
    expect(validateAssignmentFields(assignment(base)).ok).toBe(true);
    expect(validateAssignmentFields(assignment({ ...base, write_domain: "work" })).ok).toBe(true);
    const result = validateAssignmentFields(assignment({ ...base, write_domain: "other" }));
    expect(result.violations.some((v) => v.code === "assignment.field.write-domain-unknown" && v.severity === "high" && v.fix)).toBe(true);
  });

  test("requires both control fields and preserves the branch-form gate", () => {
    const missing = validateAssignmentFields(assignment({ ...base, worktree_path: undefined, working_branch: undefined }));
    const codes = missing.violations.map((v) => v.code);
    expect(codes).toContain("assignment.field.control-write-missing-worktree");
    expect(codes).toContain("assignment.field.control-write-missing-branch");
    expect(codes).toContain("assignment.field.branch-missing");
    const missingPaths = validateAssignmentFields(assignment({ ...base, control_write_paths: [] }));
    expect(missingPaths.violations.map((v) => v.code)).toContain("assignment.field.control-write-paths-missing");
    const glob = validateAssignmentFields(assignment({ ...base, control_write_paths: [".mstar/plans/*.md"] }));
    expect(glob.violations.map((v) => v.code)).toContain("assignment.field.control-write-path-invalid");
    const multiple = validateAssignmentFields(assignment({ ...base, branch_policy: "direct on main - reason" }));
    expect(multiple.violations.map((v) => v.code)).toContain("assignment.field.branch-multiple");
  });
});
describe("validateAssignmentFields — branch-form matrix (writable)", () => {
 // Implement/ops rounds must carry the task_budget capacity field (spec § A1)
 // — every otherwise-valid fixture here gains it so the branch-form cases
 // stay the only thing under test.
 // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
  const TASK_BUDGET = { task_budget: "S — one focused implementer round" };

  test("working_branch: <existing> is a valid single form", () => {
    const r = validateAssignmentFields(assignment({ working_branch: "feature/foo", ...TASK_BUDGET }));
    expect(r.ok).toBe(true);
  });

  test("working_branch: create <new> from <base> is valid (branch base)", () => {
    const r = validateAssignmentFields(
      assignment({ working_branch: "create feature/part2 from feature/foo", ...TASK_BUDGET }),
    );
    expect(r.ok).toBe(true);
  });

  test("working_branch: create <new> from current is valid (current HEAD base)", () => {
    const r = validateAssignmentFields(
      assignment({ working_branch: "create feature/bar from current", ...TASK_BUDGET }),
    );
    expect(r.ok).toBe(true);
  });

  test("branch_policy: direct on <branch> — <reason> is a valid single form", () => {
    const r = validateAssignmentFields(
      assignment({ working_branch: undefined, branch_policy: "direct on main — team hotfix convention", ...TASK_BUDGET }),
    );
    expect(r.ok).toBe(true);
  });

  test("branch_policy separators (- -- –) are valid single forms", () => {
    for (const sep of ["-", "--", "–"]) {
      const r = validateAssignmentFields(
        assignment({ working_branch: undefined, branch_policy: `direct on main ${sep} team hotfix convention`, ...TASK_BUDGET }),
      );
      expect(r.ok).toBe(true);
    }
  });

  test("empty working_branch does not count as a form (treated as absent)", () => {
    const r = validateAssignmentFields(
      assignment({ working_branch: "", branch_policy: "direct on main — team hotfix convention", ...TASK_BUDGET }),
    );
    expect(r.ok).toBe(true);
  });

  test("no branch form → assignment.field.branch-missing", () => {
    const r = validateAssignmentFields(assignment({ working_branch: undefined }));
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "assignment.field.branch-missing")).toBe(true);
  });

  test("working_branch + branch_policy together → assignment.field.branch-multiple", () => {
    const r = validateAssignmentFields(assignment({ branch_policy: "direct on main — hotfix" }));
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "assignment.field.branch-multiple")).toBe(true);
  });

  test("create form without <base> → assignment.field.branch-missing-base", () => {
    const r = validateAssignmentFields(assignment({ working_branch: "create feature/part2" }));
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "assignment.field.branch-missing-base")).toBe(true);
  });

  test("create form with dangling 'from' ('create feature/x from') → assignment.field.branch-missing-base", () => {
    const r = validateAssignmentFields(assignment({ working_branch: "create feature/x from" }));
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "assignment.field.branch-missing-base")).toBe(true);
  });

  test("create form with 'from' but no name ('create from main') → assignment.field.branch-missing-base", () => {
    const r = validateAssignmentFields(assignment({ working_branch: "create from main" }));
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "assignment.field.branch-missing-base")).toBe(true);
  });

  test("create form with dangling words is not a create-form match (treated as existing branch)", () => {
    const r = validateAssignmentFields(
      assignment({ working_branch: "create foo from bar extra", task_budget: "S" }),
    );
    expect(r.ok).toBe(true);
    expect(r.violations.some((v) => v.code === "assignment.field.branch-missing-base")).toBe(false);
  });

  test("existing branch names that merely start with 'create' pass as existing-branch forms", () => {
    for (const name of ["created", "create/foo", "create-user-flow"]) {
      const r = validateAssignmentFields(
        assignment({ working_branch: name, task_budget: "S" }),
      );
      expect(r.ok).toBe(true);
      expect(r.violations.some((v) => v.code === "assignment.field.branch-missing-base")).toBe(false);
    }
  });

  test("capitalized create form 'Create new-branch from main' is a valid create form", () => {
    const r = validateAssignmentFields(
      assignment({ working_branch: "Create new-branch from main", task_budget: "S" }),
    );
    expect(r.ok).toBe(true);
    expect(r.violations.some((v) => v.code === "assignment.field.branch-missing-base")).toBe(false);
  });

  test("uppercase create form without <base> ('CREATE new-branch') → assignment.field.branch-missing-base", () => {
    const r = validateAssignmentFields(assignment({ working_branch: "CREATE new-branch" }));
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "assignment.field.branch-missing-base")).toBe(true);
  });

  test("create form 'create foo' without <base> → assignment.field.branch-missing-base", () => {
    const r = validateAssignmentFields(assignment({ working_branch: "create foo" }));
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "assignment.field.branch-missing-base")).toBe(true);
  });

  test("branch_policy without reason → assignment.field.branch-policy-missing-reason", () => {
    const r = validateAssignmentFields(assignment({ working_branch: undefined, branch_policy: "direct on main" }));
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "assignment.field.branch-policy-missing-reason")).toBe(true);
    expect(r.violations.some((v) => v.code === "assignment.field.branch-policy-missing-branch")).toBe(false);
  });

  test("branch_policy without branch → assignment.field.branch-policy-missing-branch", () => {
    const r = validateAssignmentFields(assignment({ working_branch: undefined, branch_policy: "direct on" }));
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "assignment.field.branch-policy-missing-branch")).toBe(true);
  });

  test("unparseable branch_policy → assignment.field.branch-policy-missing-branch", () => {
    const r = validateAssignmentFields(assignment({ working_branch: undefined, branch_policy: "merge to main" }));
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "assignment.field.branch-policy-missing-branch")).toBe(true);
  });

  test("writable:false skips the branch-form gate (read-only assignment)", () => {
    const r = validateAssignmentFields(
      assignment({ execute_as: "scout", task_category: "deep", working_branch: undefined, task_budget: "XS — one orientation round" }),
      { writable: false },
    );
    expect(r.ok).toBe(true);
  });
});

describe("validateAssignmentFields — review-seat / audit round bounding gate", () => {
 // The gate is independent of `writable` — review seats are read-only
 // assignments, so every probe here runs with `writable: false` unless it
 // exercises the writable path explicitly.
  const ROUND_FIELD_CODES = ["assignment.field.budget-missing", "assignment.field.return-shape-missing"];
  const roundFieldViolations = (text: string) =>
    validateAssignmentFields(text, { writable: false }).violations.filter((v) =>
      ROUND_FIELD_CODES.includes(v.code),
    );
  const budgetViolations = (text: string) =>
    roundFieldViolations(text).filter((v) => v.code === "assignment.field.budget-missing");
  const returnShapeViolations = (text: string) =>
    roundFieldViolations(text).filter((v) => v.code === "assignment.field.return-shape-missing");
  const COMPLETE_ROUND = {
    budget: "<= 12 file opens / <= 10 minutes",
    return_shape: "verdict + findings; findings: [] when clean",
  };

  test("review seat without budget → assignment.field.budget-missing (high, actionable fix)", () => {
    const r = validateAssignmentFields(assignment({ execute_as: "qc-specialist", ...COMPLETE_ROUND, budget: undefined }));
    expect(r.ok).toBe(false);
    const violation = r.violations.find((v) => v.code === "assignment.field.budget-missing");
    expect(violation).toBeDefined();
    expect(violation!.severity).toBe("high");
    expect(violation!.message).toContain("qc-specialist");
    expect(violation!.message).toContain("the field is absent");
 // The fix must name the front matter key and the tighten-only rule — a PM
 // reading only the violation can repair the Assignment.
 // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
    expect(violation!.fix).toContain("budget:");
    expect(violation!.fix).toContain("never loosen it");
  });

  test("review seat missing only return_shape → exactly assignment.field.return-shape-missing", () => {
    const r = validateAssignmentFields(
      assignment({ execute_as: "code-reviewer", ...COMPLETE_ROUND, return_shape: undefined }),
      { writable: false },
    );
    expect(r.ok).toBe(false);
    expect(r.violations.map((v) => v.code)).toEqual(["assignment.field.return-shape-missing"]);
    const violation = r.violations[0]!;
    expect(violation.severity).toBe("high");
    expect(violation.message).toContain("code-reviewer");
    expect(violation.message).toContain("the field is absent");
    expect(violation.fix).toContain("return_shape:");
  });

  test("audit task_category gates a non-QC executor, one code per missing field", () => {
    const r = validateAssignmentFields(
      assignment({ execute_as: "architect", task_category: "audit" }),
      { writable: false },
    );
    expect(r.ok).toBe(false);
    expect(r.violations.map((v) => v.code)).toEqual([
      "assignment.field.budget-missing",
      "assignment.field.return-shape-missing",
    ]);
    expect(r.violations[0]!.message).toContain("audit round");
    expect(r.violations[0]!.message).toContain("Task category: audit");
  });

  test("audit round passes with both fields; a `secondary` suffix still gates", () => {
    expect(
      validateAssignmentFields(
        assignment({ execute_as: "code-reviewer", task_category: "audit", ...COMPLETE_ROUND }),
      ).ok,
    ).toBe(true);
    expect(
      roundFieldViolations(assignment({ execute_as: "architect", task_category: "audit (secondary)" })),
    ).toHaveLength(2);
 // `audit_secondary` is the same suffix written with an underscore — still a
 // leading `audit` token, because only an ALPHANUMERIC next char excludes it.
    expect(
      roundFieldViolations(assignment({ execute_as: "architect", task_category: "audit_secondary" })),
    ).toHaveLength(2);
 // Only a LEADING `audit` triggers the gate — other categories stay untouched.
    expect(roundFieldViolations(assignment({ execute_as: "architect", task_category: "deep" }))).toHaveLength(0);
    expect(roundFieldViolations(assignment({ execute_as: "architect", task_category: "auditing" }))).toHaveLength(0);
  });

  test("implement round is unaffected by the round-bounding fields", () => {
    expect(validateAssignmentFields(assignment({ working_branch: "feature/impl", task_budget: "S — one focused implementer round" })).ok).toBe(true);
  });

  test("budget satisfies the gate", () => {
    expect(
      validateAssignmentFields(
        assignment({ execute_as: "qc-specialist-2", ...COMPLETE_ROUND }),
      ).ok,
    ).toBe(true);
  });

  test("N/A never satisfies the gate (case-insensitive) — it is an implement / ops value", () => {
    for (const value of ["N/A", "n/a", "N/a"]) {
      const violations = budgetViolations(assignment({ execute_as: "code-reviewer", ...COMPLETE_ROUND, budget: value }));
      expect(violations).toHaveLength(1);
      expect(violations[0]!.message).toContain("N/A");
    }
    const returnShape = assignment({ execute_as: "code-reviewer", ...COMPLETE_ROUND, return_shape: "n/a" });
    expect(returnShapeViolations(returnShape)).toHaveLength(1);
    expect(returnShapeViolations(returnShape)[0]!.message).toContain("N/A");
  });

  test("empty budget value does not satisfy the gate", () => {
    const violations = budgetViolations(assignment({ execute_as: "qc-specialist-2", ...COMPLETE_ROUND, budget: "" }));
    expect(violations).toHaveLength(1);
  });

  test("@mention, case and trailing annotation still resolve to the seat", () => {
    expect(budgetViolations(assignment({ execute_as: "@QC-Specialist" }))).toHaveLength(1);
    expect(
      roundFieldViolations(
        assignment({ execute_as: "qc-specialist-2 (security lens)", ...COMPLETE_ROUND }),
      ),
    ).toHaveLength(0);
  });

  test("every review seat is gated; other roles are unaffected", () => {
    for (const seat of ["qc-specialist", "qc-specialist-2", "code-reviewer"]) {
      expect(roundFieldViolations(assignment({ execute_as: seat }))).toHaveLength(2);
    }
    for (const role of ["fullstack-dev", "architect", "ops-engineer", "scout"]) {
      expect(roundFieldViolations(assignment({ execute_as: role, task_category: "logic" }))).toHaveLength(0);
    }
  });

  test("read-only review seat is gated (writable:false skips only the branch-form gate)", () => {
    const r = validateAssignmentFields(
      assignment({ execute_as: "qc-specialist", task_category: "review", working_branch: undefined }),
      { writable: false },
    );
    expect(r.violations.map((v) => v.code)).toEqual([
      "assignment.field.budget-missing",
      "assignment.field.return-shape-missing",
    ]);
  });

  test("body-quoted round-bounding keys do not satisfy the gate", () => {
    const text = `---
execute_as: qc-specialist
delegation: forbidden
task_category: review
working_branch: feature/review-seat-machine-gates
---

## Assignment

## Task 1: Review the diff

Reproduce this shape in your own front matter:
budget: <= 12 file opens
return_shape: verdict + findings
`;
    const r = validateAssignmentFields(text, { writable: false });
    expect(r.ok).toBe(false);
    expect(r.violations.map((v) => v.code)).toEqual([
      "assignment.field.budget-missing",
      "assignment.field.return-shape-missing",
    ]);
  });

  test("body-quoted working_branch does not satisfy the branch-form gate", () => {
    const text = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
task_budget: S — one focused implementer round
---

## Assignment

## Task 1: Implement

working_branch: feature/foo
`;
    expect(validateAssignmentFields(text).violations.map((v) => v.code)).toEqual([
      "assignment.field.branch-missing",
    ]);
  });
});
describe("Task budget assignment gate", () => {
 // Capacity contract spec § A1–A3: the exact complement of the review/audit
 // branch — implement/ops rounds (including non-audit docs Prepare and
 // orientation roles) must declare `task_budget`, presence-only. Same
 // normalized `role` / `auditRound` values; `writable: false` is NOT a
 // capacity exemption; adequacy stays in PM's Prepare check.
 // see skills/mstar-dispatch-gates/SKILL.md
  const BUDGET = "S — one implementer round closing the declared Files and gates";
  const taskBudgetViolations = (text: string, opts: Parameters<typeof validateAssignmentFields>[1] = {}) =>
    validateAssignmentFields(text, opts).violations.filter((v) => v.code === "assignment.field.task-budget-missing");

  test("absent task_budget → assignment.field.task-budget-missing (high, actionable fix)", () => {
    const r = validateAssignmentFields(assignment({}));
    expect(r.ok).toBe(false);
    expect(r.violations.map((v) => v.code)).toEqual(["assignment.field.task-budget-missing"]);
    const v = r.violations[0]!;
    expect(v.severity).toBe("high");
    expect(v.message).toContain("Task budget");
    expect(v.message).toContain("the field is absent");
    expect(v.fix).toContain("task_budget:");
    expect(v.fix).toContain("A1");
  });

  test("empty task_budget value fails (the field is empty)", () => {
    const violations = taskBudgetViolations(assignment({ task_budget: "" }));
    expect(violations).toHaveLength(1);
    expect(violations[0]!.message).toContain("the field is empty");
  });

  test("N/A never satisfies the gate (case-insensitive)", () => {
    for (const value of ["N/A", "n/a", "N/a"]) {
      const violations = taskBudgetViolations(assignment({ task_budget: value }));
      expect(violations).toHaveLength(1);
      expect(violations[0]!.message).toContain('the value is "N/A"');
    }
  });

  test("a non-empty task_budget satisfies the gate", () => {
    expect(validateAssignmentFields(assignment({ task_budget: BUDGET })).ok).toBe(true);
  });

  test("presence-only: any non-empty non-N/A value passes — adequacy stays in PM's Prepare check", () => {
    expect(validateAssignmentFields(assignment({ task_budget: "when it is done" })).ok).toBe(true);
  });

  test("normalized review role is exempt from the task_budget gate (round-bounding fields still required)", () => {
    const r = validateAssignmentFields(assignment({ execute_as: "@QC-Specialist (security lens)" }));
    expect(r.violations.some((v) => v.code === "assignment.field.task-budget-missing")).toBe(false);
    expect(r.violations.map((v) => v.code)).toEqual([
      "assignment.field.budget-missing",
      "assignment.field.return-shape-missing",
    ]);
  });

  test("audit task_category is exempt from the task_budget gate", () => {
    const r = validateAssignmentFields(assignment({ execute_as: "architect", task_category: "audit" }));
    expect(r.violations.some((v) => v.code === "assignment.field.task-budget-missing")).toBe(false);
    expect(r.violations.map((v) => v.code)).toEqual([
      "assignment.field.budget-missing",
      "assignment.field.return-shape-missing",
    ]);
  });

  test("audit_secondary stays an audit round — exempt", () => {
    const r = validateAssignmentFields(assignment({ execute_as: "architect", task_category: "audit_secondary" }));
    expect(r.violations.some((v) => v.code === "assignment.field.task-budget-missing")).toBe(false);
  });

  test("`auditing` is NOT an audit round — the task_budget gate applies", () => {
    const r = validateAssignmentFields(assignment({ execute_as: "fullstack-dev", task_category: "auditing" }));
    expect(r.violations.map((v) => v.code)).toEqual(["assignment.field.task-budget-missing"]);
  });

  test("non-audit docs round (Prepare/docs specialist) receives the field requirement", () => {
    const r = validateAssignmentFields(assignment({ execute_as: "architect", task_category: "docs" }));
    expect(r.violations.map((v) => v.code)).toEqual(["assignment.field.task-budget-missing"]);
  });

  test("read-only orientation role is not exempt; writable:false is not a capacity exemption (A3)", () => {
    const text = assignment({ execute_as: "scout", task_category: "deep", working_branch: undefined });
    expect(validateAssignmentFields(text, { writable: false }).violations.map((v) => v.code)).toEqual([
      "assignment.field.task-budget-missing",
    ]);
    expect(
      validateAssignmentFields(assignment({ execute_as: "scout", task_category: "deep", task_budget: "XS — one orientation round" }), {
        writable: false,
      }).ok,
    ).toBe(true);
  });
});

describe("assignmentRunLimits — enforced run limits projected from the Assignment", () => {
  test("a review round projects the review-seat limit with its declaration state and full facts", () => {
    const [limit] = assignmentRunLimits(parseAssignmentFields(assignment({
      execute_as: "qc-specialist",
      budget: "<= 12 file opens / <= 10 minutes",
      return_shape: "verdict + findings; findings: [] when clean",
    })));
    expect(limit).toMatchObject({ id: "review-seat-expansion", declared: true, declaration: { field: "budget" } });
    expect([limit!.owner, limit!.purpose, limit!.measurementSource, limit!.recovery].every((fact) => fact.trim() !== "")).toBe(true);
  });

  test("a missing or `N/A` declaration reports the limit as undeclared instead of measuring it", () => {
    const [review] = assignmentRunLimits(parseAssignmentFields(assignment({ execute_as: "qc-specialist" })));
    expect([review!.id, review!.declared]).toEqual(["review-seat-expansion", false]);
    // see packages/engine/src/domains/workflow/run-outcome.ts (review-seat-expansion) — the PM reads this recovery verbatim, so an undeclared review budget still routes the remainder.
    expect(review!.recovery).toContain("fresh or tightened reviewer assignment");
    const [implement] = assignmentRunLimits(parseAssignmentFields(assignment({ task_budget: "N/A" })));
    expect([implement!.id, implement!.declared]).toEqual(["implement-round-capacity", false]);
    expect(implement!.measurementSource).toContain("never a measured token");
  });

  test("an implement round projects the task-budget limit and the field that declares it", () => {
    const [limit] = assignmentRunLimits(parseAssignmentFields(assignment({ task_budget: "S — one implementer round" })));
    expect(limit).toMatchObject({ id: "implement-round-capacity", declared: true, declaration: { field: "task_budget" } });
  });

  test("each projected limit carries its observable outcome and enforcement", () => {
    const rows = [
      ...assignmentRunLimits(parseAssignmentFields(assignment({ execute_as: "qc-specialist", budget: "<= 12 file opens / <= 10 minutes", return_shape: "verdict + findings; findings: [] when clean" }))),
      ...assignmentRunLimits(parseAssignmentFields(assignment({ task_budget: "S — one implementer round" }))),
    ];
    for (const row of rows) {
      expect(row.observableOutcome.trim()).not.toBe("");
      expect(row.enforcement).toBe("engine");
    }
  });
});

describe("review Budget cap — a declaration may only tighten the core default", () => {
  const reviewWith = (budget: string) =>
    validateAssignmentFields(assignment({ execute_as: "qc-specialist", budget, return_shape: "verdict + findings; findings: [] when clean" }));

  test("accepts the exact core cap and any tighter value", () => {
    for (const budget of ["12 file opens / 10 minutes", "<= 8 file opens or <= 5 minutes", "6 file opens / 6 minutes", "one narrow pass"]) {
      expect(reviewWith(budget).ok).toBe(true);
    }
  });

  test("refuses a widened file-open or wall-clock cap with the tightening fix", () => {
    for (const budget of ["20 file opens or 20 minutes", "13 file opens / 2 minutes", "12 file opens / 11 minutes", "2 file opens / 1 hour"]) {
      const result = reviewWith(budget);
      expect(result.ok).toBe(false);
      const violation = result.violations.find(({ code }) => code === "assignment.field.budget-widens");
      expect(violation).toBeDefined();
      expect(violation!.message).toContain("widens the core cap");
      expect(violation!.fix).toContain("12 file opens or 10 minutes");
    }
  });

  test("projects a widened budget as an unusable declaration", () => {
    // see packages/engine/src/domains/workflow/dispatch.ts (assignmentRunLimits) - the refusal and the projection share one cap decision.
    const [review] = assignmentRunLimits(parseAssignmentFields(assignment({ execute_as: "qc-specialist", budget: "20 file opens or 20 minutes", return_shape: "verdict + findings" })));
    expect([review!.id, review!.declared]).toEqual(["review-seat-expansion", false]);
  });

  test("keeps task_budget presence-only, so a large numeric capacity is not a widening", () => {
    expect(validateAssignmentFields(assignment({ task_budget: "40 file opens / 90 minutes" })).ok).toBe(true);
  });
});

describe("assertDefaultBranchProtected — default-branch gate", () => {
  test("main is protected without an exception", () => {
    const r = assertDefaultBranchProtected("main");
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "dispatch.default-branch.protected")).toBe(true);
  });

  test("master is protected without an exception", () => {
    const r = assertDefaultBranchProtected("master");
    expect(r.ok).toBe(false);
  });

  test("feature branch is not protected", () => {
    expect(assertDefaultBranchProtected("feature/foo").ok).toBe(true);
  });

  test("direct-on exception lifts the gate", () => {
    const r = assertDefaultBranchProtected("main", { directOnException: true });
    expect(r.ok).toBe(true);
  });

  test("custom default-branch list is honored", () => {
    expect(assertDefaultBranchProtected("trunk").ok).toBe(true);
    const r = assertDefaultBranchProtected("trunk", { defaultBranches: ["main", "trunk"] });
    expect(r.ok).toBe(false);
  });

  test("empty branch string does not trip the gate", () => {
    expect(assertDefaultBranchProtected("").ok).toBe(true);
  });
});

describe("executionModeToN — N→seat mapping", () => {
  test("sdd with no declared risk → 1 seat (the integrated-deliverable single seat)", () => {
    const r = executionModeToN("sdd", { risks: [] });
    expect(r.ok).toBe(true);
    expect(r.n).toBe(1);
    expect(r.selection?.seats).toEqual(["qc-specialist"]);
    expect(r.selection?.taskReview).toBe("none");
  });

  test("sdd without a risk list → review-selection.risks.missing", () => {
    const r = executionModeToN("sdd");
    expect(r.ok).toBe(false);
    expect(r.n).toBeUndefined();
    expect(r.violations.some((v) => v.code === "review-selection.risks.missing")).toBe(true);
  });

  test("sdd with a declared risk adds the seat whose lens owns it", () => {
    const r = executionModeToN("sdd", { risks: ["concurrency"] });
    expect(r.ok).toBe(true);
    expect(r.n).toBe(2);
    expect(r.selection?.seats).toEqual(["qc-specialist", "qc-specialist-2"]);
    expect(r.selection?.lenses).toEqual([{ seat: 2, risk: "concurrency" }]);
  });

  test("sdd with prBotPresent selects 0 seats for empty risks and only lens seats for declared risks", () => {
    const none = executionModeToN("sdd", { risks: [], prBotPresent: true });
    expect(none.ok).toBe(true);
    expect(none.n).toBe(0);
    expect(none.selection?.seats).toEqual([]);
    const risk = executionModeToN("sdd", { risks: ["concurrency"], prBotPresent: true });
    expect(risk.ok).toBe(true);
    expect(risk.n).toBe(1);
    expect(risk.selection?.seats).toEqual(["qc-specialist-2"]);
  });

  test("sdd with a protected control selects a task review", () => {
    const r = executionModeToN("sdd", { risks: ["security"] });
    expect(r.ok).toBe(true);
    expect(r.selection?.seats).toEqual(["qc-specialist", "qc-specialist-2"]);
    expect(r.selection?.taskReview).toBe("selected");
    expect(r.selection?.taskReviewReasons).toEqual(["security"]);
  });

  test("sdd with a policy override keeps the dual wave and echoes the override", () => {
    const r = executionModeToN("sdd", { risks: [], policyOverride: { owner: "operator", reason: "release gate" } });
    expect(r.ok).toBe(true);
    expect(r.n).toBe(2);
    expect(r.selection?.policyOverride).toEqual({ owner: "operator", reason: "release gate" });
  });

  test("inline with no selection fields → 1 (single seat)", () => {
    const r = executionModeToN("inline");
    expect(r.ok).toBe(true);
    expect(r.n).toBe(1);
  });

  test("sdd with trailing context (e.g. 'sdd (Task 1/6)') → the sdd selection", () => {
    const r = executionModeToN("sdd (Task 1/6)", { risks: [] });
    expect(r.ok).toBe(true);
    expect(r.n).toBe(1);
  });

  test("targeted → listed seat count", () => {
    const seats = ["qc-specialist", "qc-specialist-2"];
    const r = executionModeToN("targeted", { seats });
    expect(r.ok).toBe(true);
    expect(r.n).toBe(2);
  });

  test("targeted with a single seat → 1", () => {
    const r = executionModeToN("targeted", { seats: ["qc-specialist-2"] });
    expect(r.ok).toBe(true);
    expect(r.n).toBe(1);
  });

  test("targeted duplicate seats are deduped before counting : [a,a,b] → 2", () => {
    const r = executionModeToN("targeted", { seats: ["qc-specialist", "qc-specialist", "qc-specialist-2"] });
    expect(r.ok).toBe(true);
    expect(r.n).toBe(2);
  });

  test("targeted all-duplicate seats → 1 distinct seat", () => {
    const r = executionModeToN("targeted", { seats: ["qc-specialist", "qc-specialist", "qc-specialist"] });
    expect(r.ok).toBe(true);
    expect(r.n).toBe(1);
  });

  test("targeted duplicate-heavy list within the 2-seat band → ok (unique ≤ 2)", () => {
    const r = executionModeToN("targeted", {
      seats: ["qc-specialist", "qc-specialist", "qc-specialist-2", "qc-specialist-2"],
    });
    expect(r.ok).toBe(true);
    expect(r.n).toBe(2);
  });

  test("targeted 3+ DISTINCT seats → dispatch.execution-mode.too-many-seats", () => {
    const seats = ["qc-specialist", "qc-specialist-2", "qc-specialist-3"];
    const r = executionModeToN("targeted", { seats });
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "dispatch.execution-mode.too-many-seats")).toBe(true);
  });

  test("targeted without seats → dispatch.execution-mode.missing-seats", () => {
    const r = executionModeToN("targeted");
    expect(r.ok).toBe(false);
    expect(r.n).toBeUndefined();
    expect(r.violations.some((v) => v.code === "dispatch.execution-mode.missing-seats")).toBe(true);
  });

  test("targeted with exactly 2 seats → 2 (upper band, full dual)", () => {
    const seats = ["qc-specialist", "qc-specialist-2"];
    const r = executionModeToN("targeted", { seats });
    expect(r.ok).toBe(true);
    expect(r.n).toBe(2);
  });

  test("targeted with 3+ seats → dispatch.execution-mode.too-many-seats", () => {
    const seats = ["qc-specialist", "qc-specialist-2", "extra-seat"];
    const r = executionModeToN("targeted", { seats });
    expect(r.ok).toBe(false);
    expect(r.n).toBeUndefined();
    expect(r.violations.some((v) => v.code === "dispatch.execution-mode.too-many-seats")).toBe(true);
  });

  test("unknown mode → dispatch.execution-mode.unknown", () => {
    const r = executionModeToN("parallel");
    expect(r.ok).toBe(false);
    expect(r.n).toBeUndefined();
    expect(r.violations.some((v) => v.code === "dispatch.execution-mode.unknown")).toBe(true);
  });

  test("empty mode → dispatch.execution-mode.missing", () => {
    const r = executionModeToN("");
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "dispatch.execution-mode.missing")).toBe(true);
  });

  test("the completion-scoped review scenarios project their review calls", () => {
    const scenarios = [
      { scenario: "integrated review", risks: [] as string[], n: 1, taskReview: "none" },
      { scenario: "extra lens", risks: ["data-migration"], n: 2, taskReview: "none" },
      { scenario: "protected risk", risks: ["permission"], n: 2, taskReview: "selected" },
    ];
    for (const { scenario, risks, n, taskReview } of scenarios) {
      const r = executionModeToN("sdd", { risks });
      expect({ scenario, ok: r.ok, n: r.n, taskReview: r.selection?.taskReview }).toEqual({
        scenario,
        ok: true,
        n,
        taskReview,
      });
    }
  });
});

describe("assertDualIdentity — dual identity gate", () => {
  const DUAL = ["qc-specialist", "qc-specialist-2"];

  test("exact initial-wave roles pass (any order)", () => {
    expect(assertDualIdentity([...DUAL]).ok).toBe(true);
    expect(assertDualIdentity([...DUAL].reverse()).ok).toBe(true);
  });

  test("missing seat → dispatch.dual-identity.invalid", () => {
    const r = assertDualIdentity(["qc-specialist"]);
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "dispatch.dual-identity.invalid")).toBe(true);
  });

  test("duplicate seat → dispatch.dual-identity.invalid", () => {
    const r = assertDualIdentity(["qc-specialist", "qc-specialist"]);
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "dispatch.dual-identity.invalid")).toBe(true);
  });

  test("wrong role (e.g. general-purpose reviewer) → dispatch.dual-identity.invalid", () => {
    const r = assertDualIdentity(["qc-specialist", "reviewer"]);
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "dispatch.dual-identity.invalid")).toBe(true);
  });

  test("retired third seat → dispatch.dual-identity.invalid", () => {
    const r = assertDualIdentity(["qc-specialist", "qc-specialist-2", "qc-specialist-3"]);
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "dispatch.dual-identity.invalid")).toBe(true);
  });

  test("empty roles → dispatch.dual-identity.invalid", () => {
    const r = assertDualIdentity([]);
    expect(r.ok).toBe(false);
    expect(r.violations.some((v) => v.code === "dispatch.dual-identity.invalid")).toBe(true);
  });
});

describe("DISPATCH_MATRIX, ROOT_CALLER_ALIASES, parseDispatchIdentity, resolveDispatchCaller", () => {
  test("REVIEW_SEAT_ROLES derives from QC_SEAT_IDS plus code-reviewer", () => {
    expect(REVIEW_SEAT_ROLES).toEqual([...QC_SEAT_IDS, "code-reviewer"]);
  });

  test("DISPATCH_MATRIX covers all caller identities and canonical leaf roles (frozen)", () => {
    expect(Object.isFrozen(DISPATCH_MATRIX)).toBe(true);
    expect(Object.isFrozen(ROOT_CALLER_ALIASES)).toBe(true);
    expect(DISPATCH_CALLER_IDENTITIES).toEqual(["orche", "pm+orche", "mgr", "pm", "drt"]);
    expect(DISPATCH_MATRIX.orche).toEqual([...CANONICAL_ROLE_IDS, "mgr"]);
    expect(DISPATCH_MATRIX["pm+orche"]).toEqual([...CANONICAL_ROLE_IDS, "mgr"]);
    expect(DISPATCH_MATRIX.pm).toEqual([...CANONICAL_ROLE_IDS]);
    expect(DISPATCH_MATRIX.mgr).toEqual([...CANONICAL_ROLE_IDS]);
    expect(DISPATCH_MATRIX.drt).toEqual([]);
    for (const roleId of CANONICAL_ROLE_IDS) {
      expect(DISPATCH_MATRIX[roleId]).toEqual([]);
      expect(Object.isFrozen(DISPATCH_MATRIX[roleId])).toBe(true);
    }
  });

  test("parseDispatchIdentity normalizes case, whitespace, and + spacing", () => {
    expect(parseDispatchIdentity("orche")).toBe("orche");
    expect(parseDispatchIdentity("  ORCHE  ")).toBe("orche");
    expect(parseDispatchIdentity(" PM + ORCHE ")).toBe("pm+orche");
    expect(parseDispatchIdentity("@pm+orche")).toBe("pm+orche");
    expect(parseDispatchIdentity("@ pm + orche")).toBe("pm+orche");
    expect(normalizeAssignmentRole("@ fullstack-dev")).toBe("fullstack-dev");
    expect(normalizeAssignmentRole("@@  PM (lead)")).toBe("pm");
    expect(parseDispatchIdentity("mgr")).toBe("mgr");
    expect(parseDispatchIdentity("PM")).toBe("pm");
    expect(parseDispatchIdentity(" Drt ")).toBe("drt");
    expect(parseDispatchIdentity(" PM + ORCH ")).toBeUndefined();
    expect(parseDispatchIdentity("unknown")).toBeUndefined();
    expect(parseDispatchIdentity("")).toBeUndefined();
    expect(parseDispatchIdentity("   ")).toBeUndefined();
    expect(parseDispatchIdentity(undefined)).toBeUndefined();
  });

  test("resolveDispatchCaller handles direct identities, root aliases, leaf roles, and unknown callers", () => {
    expect(resolveDispatchCaller("   ")).toEqual({ known: false, identity: "" });
    expect(resolveDispatchCaller("orchestrator")).toEqual({
      known: true,
      identity: "orche",
      allowedTargets: [...CANONICAL_ROLE_IDS, "mgr"],
      isLeaf: false,
    });
    expect(resolveDispatchCaller("build")).toEqual({
      known: true,
      identity: "pm",
      allowedTargets: [...CANONICAL_ROLE_IDS],
      isLeaf: false,
    });
    expect(resolveDispatchCaller("build", "pm+orche")).toEqual({
      known: true,
      identity: "pm+orche",
      allowedTargets: [...CANONICAL_ROLE_IDS, "mgr"],
      isLeaf: false,
    });
    expect(resolveDispatchCaller("main", "invalid")).toEqual({
      known: true,
      identity: "pm",
      allowedTargets: [...CANONICAL_ROLE_IDS],
      isLeaf: false,
    });
    expect(resolveDispatchCaller("plan", "drt")).toEqual({
      known: true,
      identity: "drt",
      allowedTargets: [],
      isLeaf: true,
    });
    expect(resolveDispatchCaller("qc-specialist (architecture lens)")).toEqual({
      known: true,
      identity: "qc-specialist",
      allowedTargets: [],
      isLeaf: true,
    });
    expect(resolveDispatchCaller("unknown-agent")).toEqual({ known: false, identity: "unknown-agent" });
    expect(resolveDispatchCaller("toString")).toEqual({ known: false, identity: "tostring" });
  });
});

describe("antiRecursionPrecheck — dispatch matrix and anti-recursion red line", () => {
  test("canonical leaf role or drt calling self, peer, explore, scout, or empty target → terminal critical dispatch.anti-recursion.zero-delegation", () => {
    for (const [caller, target] of [
      ["fullstack-dev", "fullstack-dev"],
      ["qc-specialist", "qc-specialist"],
      ["fullstack-dev", "code-reviewer"],
      ["fullstack-dev", "explore"],
      ["code-reviewer", "scout"],
      ["  Fullstack-Dev ", "fullstack-dev"],
      ["@fullstack-dev", "explore"],
      ["qc-specialist (architecture lens)", "scout"],
      ["qc-specialist(security)", "fullstack-dev"],
      ["@@drt", "explore"],
      ["@drt", "fullstack-dev"],
      ["drt", "explore"],
      ["fullstack-dev", ""],
      ["drt", "   "],
    ] as const) {
      const r = antiRecursionPrecheck(caller, target);
      expect(r.ok, `${caller} -> ${target}`).toBe(false);
      expect(r.violations).toHaveLength(1);
      expect(r.violations[0]!.code).toBe("dispatch.anti-recursion.zero-delegation");
      expect(r.violations[0]!.severity).toBe("critical");
      expect(r.violations[0]!.terminal).toBe(true);
      expect(r.violations[0]!.fix).toContain("dispatcher");
    }
  });

  test("delegating identities allow matrix targets and refuse self, non-canonical, and unauthorized mgr dispatch", () => {
    expect(antiRecursionPrecheck("orche", "mgr").ok).toBe(true);
    expect(antiRecursionPrecheck("pm+orche", "mgr").ok).toBe(true);
    expect(antiRecursionPrecheck("orchestrator", "mgr").ok).toBe(true);
    expect(antiRecursionPrecheck("build", "mgr", { envIdentity: "pm+orche" }).ok).toBe(true);
    expect(antiRecursionPrecheck("build", "fullstack-dev", { envIdentity: undefined }).ok).toBe(true);
    expect(antiRecursionPrecheck("main", "fullstack-dev", { envIdentity: undefined }).ok).toBe(true);

    for (const lead of ["orche", "pm+orche", "mgr", "pm"] as const) {
      expect(antiRecursionPrecheck(lead, "fullstack-dev", { envIdentity: undefined }).ok).toBe(true);
      expect(antiRecursionPrecheck(lead, "").ok).toBe(true);
      const self = antiRecursionPrecheck(lead, `@${lead.toUpperCase()}`);
      expect(self.ok).toBe(false);
      expect(self.violations).toHaveLength(1);
      expect(self.violations[0]!.code).toBe("dispatch.anti-recursion.self-type");
      expect(self.violations[0]!.message).toContain("callers must not re-invoke their own identity");
      expect(self.violations[0]!.message).not.toContain("leaf executors");
      expect(self.violations[0]!.severity).toBe("critical");
      expect(self.violations[0]!.terminal).toBe(true);
      expect(self.violations[0]!.fix).toContain("dispatcher");

      for (const badTarget of ["explore", "scout", "pm-iteration", "drt", "unknown-role"]) {
        const refused = antiRecursionPrecheck(lead, badTarget);
        expect(refused.ok, `${lead} -> ${badTarget}`).toBe(false);
        expect(refused.violations[0]!.code).toBe("dispatch.target.invalid");
        expect(refused.violations[0]!.severity).toBe("critical");
        expect(refused.violations[0]!.terminal).toBe(true);
      }
    }

    const pmToMgr = antiRecursionPrecheck("pm", "mgr");
    expect(pmToMgr.ok).toBe(false);
    expect(pmToMgr.violations[0]!.code).toBe("dispatch.target.mgr-unauthorized");
    expect(pmToMgr.violations[0]!.severity).toBe("critical");
    expect(pmToMgr.violations[0]!.terminal).toBe(true);
    expect(pmToMgr.violations[0]!.fix).toContain("pm+orche");
    expect(pmToMgr.violations[0]!.fix).toContain("orche session");

    const orchestratorToPm = antiRecursionPrecheck("orche", "pm");
    expect(orchestratorToPm.ok).toBe(false);
    expect(orchestratorToPm.violations[0]!.code).toBe("dispatch.target.invalid");
    expect(orchestratorToPm.violations[0]!.terminal).toBe(true);
  });

  test("unknown caller → non-terminal high dispatch.caller.unknown with recovery", () => {
    const r = antiRecursionPrecheck("reviewer", "fullstack-dev");
    expect(r.ok).toBe(false);
    expect(r.violations).toHaveLength(1);
    expect(r.violations[0]!.code).toBe("dispatch.caller.unknown");
    expect(r.violations[0]!.severity).toBe("high");
    expect(r.violations[0]!.terminal).toBeUndefined();
    expect(r.violations[0]!.fix).toContain("MSTAR_SESSION_IDENTITY");
    expect(r.violations[0]!.fix).toContain("dispatchBinding");
  });

  test("empty binding → terminal critical dispatch.anti-recursion.empty-binding (fail closed)", () => {
    for (const empty of ["", "   "]) {
      const r = antiRecursionPrecheck(empty, "fullstack-dev");
      expect(r.ok).toBe(false);
      expect(r.violations).toHaveLength(1);
      expect(r.violations[0]!.code).toBe("dispatch.anti-recursion.empty-binding");
      expect(r.violations[0]!.severity).toBe("critical");
      expect(r.violations[0]!.terminal).toBe(true);
      expect(r.violations[0]!.fix).toContain("MSTAR_SESSION_IDENTITY");
      expect(r.violations[0]!.fix).toContain("dispatchBinding");
    }
  });
});

describe("Layer 0 identity delegation and anti-recursion matrix", () => {
  const cwd = gateFixture({ prefix: "dispatch-l0-matrix-", harness: true });
  afterAll(() => rmSync(cwd, { recursive: true, force: true }));

  test("only execute_as: mgr with an orche-holding caller may grant delegation", () => {
    for (const caller of ["orche", "pm+orche", "orchestrator"]) {
      const r = validateAssignmentFields(assignment({ execute_as: "mgr", delegation: "allowed" }), { caller });
      expect(r.violations.some((v) => v.code === "assignment.field.delegation")).toBe(false);
    }
    const buildWithOrche = validateAssignmentFields(assignment({ execute_as: "mgr", delegation: "allowed" }), {
      caller: "build",
      envIdentity: "pm+orche",
    });
    expect(buildWithOrche.violations.some((v) => v.code === "assignment.field.delegation")).toBe(false);

    for (const [caller, target] of [
      [undefined, "mgr"],
      ["pm", "mgr"],
      ["mgr", "mgr"],
      ["orche", "pm"],
      ["orche", "orche"],
      ["pm", "pm"],
      ["orche", "drt"],
      ["orche", "fullstack-dev"],
      ["orche", "code-reviewer"],
    ] as const) {
      const r = validateAssignmentFields(assignment({ execute_as: target, delegation: "allowed" }), { caller });
      const violation = r.violations.find((v) => v.code === "assignment.field.delegation");
      expect(violation, `${String(caller)} -> ${target}`).toBeDefined();
      if (target === "mgr") {
        expect(violation!.fix).toContain("MSTAR_SESSION_IDENTITY=orche");
        expect(violation!.fix).toContain("MSTAR_SESSION_IDENTITY=pm+orche");
        expect(violation!.fix).not.toContain("leaf roles");
      }
    }
  });

  test("composeDispatchGate enforces terminal rules even in soft mode and handles plain prompts from leaf/empty callers", () => {
    const base = { task_budget: "S \u2014 one round closing the matrix check" };

    for (const identity of ["orche", "pm+orche", "mgr", "pm"]) {
      const self = composeDispatchGate(assignment({ ...base, execute_as: identity }), {
        caller: identity,
        callerRequired: true,
        cwd,
      });
      expect(self.ok).toBe(false);
      expect(self.hardBlocked).toBe(true);
      expect(self.violations.some((v) => v.code === "dispatch.anti-recursion.self-type")).toBe(true);

      const legal = composeDispatchGate(assignment({ ...base, execute_as: "fullstack-dev" }), {
        caller: identity,
        callerRequired: true,
        cwd,
      });
      expect(legal.ok).toBe(true);
    }

    const mgrAllowed = composeDispatchGate(assignment({ ...base, execute_as: "mgr", delegation: "allowed" }), {
      caller: "pm+orche",
      callerRequired: true,
      cwd,
    });
    expect(mgrAllowed.ok).toBe(true);

    const pmToMgr = composeDispatchGate(assignment({ ...base, execute_as: "mgr" }), {
      caller: "pm",
      callerRequired: true,
      cwd,
    });
    expect(pmToMgr.ok).toBe(false);
    expect(pmToMgr.hardBlocked).toBe(true);
    expect(pmToMgr.violations.some((v) => v.code === "dispatch.target.mgr-unauthorized")).toBe(true);

    const plainLeaf = composeDispatchGate("Just a plain non-Assignment prompt.", {
      caller: "fullstack-dev",
      cwd,
    });
    expect(plainLeaf.ok).toBe(false);
    expect(plainLeaf.hardBlocked).toBe(true);
    expect(plainLeaf.shaped).toBe(false);
    expect(plainLeaf.violations[0]?.code).toBe("dispatch.anti-recursion.zero-delegation");

    const plainDrt = composeDispatchGate("Just a plain non-Assignment prompt.", {
      caller: "drt",
      cwd,
    });
    expect(plainDrt.ok).toBe(false);
    expect(plainDrt.hardBlocked).toBe(true);
    expect(plainDrt.shaped).toBe(false);
    expect(plainDrt.violations[0]?.code).toBe("dispatch.anti-recursion.zero-delegation");

    const plainEmpty = composeDispatchGate("Just a plain non-Assignment prompt.", {
      caller: "",
      callerRequired: true,
      cwd,
    });
    expect(plainEmpty.ok).toBe(false);
    expect(plainEmpty.hardBlocked).toBe(true);
    expect(plainEmpty.shaped).toBe(false);
    expect(plainEmpty.violations[0]?.code).toBe("dispatch.anti-recursion.empty-binding");

    const unknownSoft = composeDispatchGate(assignment({ ...base, execute_as: "fullstack-dev", enforcement: "soft" }), {
      caller: "mystery-agent",
      cwd,
    });
    expect(unknownSoft.ok).toBe(false);
    expect(unknownSoft.hardBlocked).toBe(false);
    expect(unknownSoft.violations.some((v) => v.code === "dispatch.caller.unknown")).toBe(true);

    const unknownHard = composeDispatchGate(assignment({ ...base, execute_as: "fullstack-dev", enforcement: "hard" }), {
      caller: "mystery-agent",
      cwd,
    });
    expect(unknownHard.ok).toBe(false);
    expect(unknownHard.hardBlocked).toBe(true);
    expect(unknownHard.violations.some((v) => v.code === "dispatch.caller.unknown")).toBe(true);

    const plainPmToMgr = composeDispatchGate("Just a plain non-Assignment prompt.", {
      caller: "pm",
      target: "mgr",
      cwd,
    });
    expect(plainPmToMgr.ok).toBe(false);
    expect(plainPmToMgr.hardBlocked).toBe(true);
    expect(plainPmToMgr.shaped).toBe(false);
    expect(plainPmToMgr.violations.some((v) => v.code === "dispatch.target.mgr-unauthorized" && v.terminal === true)).toBe(true);

    const plainUnknown = composeDispatchGate("Just a plain non-Assignment prompt.", {
      caller: "unknown-agent",
      cwd,
    });
    expect(plainUnknown.ok).toBe(false);
    expect(plainUnknown.hardBlocked).toBe(false);
    expect(plainUnknown.shaped).toBe(false);
    expect(plainUnknown.violations.some((v) => v.code === "dispatch.caller.unknown" && v.terminal !== true)).toBe(true);

    const missingExecuteAsPmToMgr = composeDispatchGate(
      assignment({ ...base, execute_as: undefined, enforcement: "soft" }),
      {
        caller: "pm",
        target: "mgr",
        cwd,
      },
    );
    expect(missingExecuteAsPmToMgr.ok).toBe(false);
    expect(missingExecuteAsPmToMgr.hardBlocked).toBe(true);
    expect(missingExecuteAsPmToMgr.violations.some((v) => v.code === "dispatch.target.mgr-unauthorized" && v.terminal === true)).toBe(true);
  });
});
describe("parseAssignmentBranchForms — engine single branch-form grammar", () => {
  test("working_branch: <existing> → workingBranch (first token)", () => {
    expect(parseAssignmentBranchForms(assignment({ working_branch: "feature/foo" })).workingBranch).toBe("feature/foo");
  });

  test("existing-branch values with extra words keep the first token", () => {
    expect(parseAssignmentBranchForms(assignment({ working_branch: "feature/foo extra words" })).workingBranch).toBe("feature/foo");
  });

  test("create form → createForm { name, base }", () => {
    const forms = parseAssignmentBranchForms(assignment({ working_branch: "create feature/part2 from main" }));
    expect(forms.createForm).toEqual({ name: "feature/part2", base: "main" });
    expect(forms.workingBranch).toBeUndefined();
  });

  test("create form without base → createForm { name } (base undefined)", () => {
    expect(parseAssignmentBranchForms(assignment({ working_branch: "create feature/x" })).createForm).toEqual({
      name: "feature/x",
      base: undefined,
    });
  });

  test("create-form token match is case-insensitive", () => {
    expect(parseAssignmentBranchForms(assignment({ working_branch: "Create New-Branch from main" })).createForm?.name).toBe("New-Branch");
  });

  test("dangling 'create X from' is a create-form (base empty) — fail-open fixed", () => {
    expect(parseAssignmentBranchForms(assignment({ working_branch: "create feature/x from" })).createForm).toEqual({
      name: "feature/x",
      base: "",
    });
  });

  test("'create from main' is a create-form (name empty)", () => {
    expect(parseAssignmentBranchForms(assignment({ working_branch: "create from main" })).createForm).toEqual({
      name: "",
      base: "main",
    });
  });

  test("branch names merely starting with 'create' stay existing-branch values", () => {
    for (const name of ["created", "create/foo", "create-user-flow"]) {
      const forms = parseAssignmentBranchForms(assignment({ working_branch: name }));
      expect(forms.createForm).toBeUndefined();
      expect(forms.workingBranch).toBe(name);
    }
  });

  test("'create foo from bar extra' is not a create-form (treated as existing branch)", () => {
    const forms = parseAssignmentBranchForms(assignment({ working_branch: "create foo from bar extra" }));
    expect(forms.createForm).toBeUndefined();
    expect(forms.workingBranch).toBe("create");
  });

  test("branch_policy direct on <branch> — <reason> → directOn { branch, reason }", () => {
    const forms = parseAssignmentBranchForms(
      assignment({ working_branch: "", branch_policy: "direct on main — team hotfix convention" }),
    );
    expect(forms.directOn).toEqual({ branch: "main", reason: "team hotfix convention" });
  });

  test("branch_policy separators: -- and - and – all parse the reason", () => {
    for (const sep of ["--", "-", "–"]) {
      const forms = parseAssignmentBranchForms(
        assignment({ working_branch: "", branch_policy: `direct on main ${sep} team hotfix` }),
      );
      expect(forms.directOn).toEqual({ branch: "main", reason: "team hotfix" });
    }
  });

  test("branch_policy without reason → directOn { branch, reason: '' } (loose branch capture)", () => {
    const forms = parseAssignmentBranchForms(assignment({ working_branch: "", branch_policy: "direct on main" }));
    expect(forms.directOn).toEqual({ branch: "main", reason: "" });
  });

  test("branch_policy 'direct on main -' (separator, no reason) → reason empty", () => {
    const forms = parseAssignmentBranchForms(assignment({ working_branch: "", branch_policy: "direct on main -" }));
    expect(forms.directOn).toEqual({ branch: "main", reason: "" });
  });

  test("non-direct-on branch_policy → no directOn", () => {
    expect(parseAssignmentBranchForms(assignment({ working_branch: "", branch_policy: "merge to main" })).directOn).toBeUndefined();
  });

  test("no branch fields → empty forms", () => {
    expect(parseAssignmentBranchForms(assignment({ working_branch: undefined }))).toEqual({});
  });
});

describe("parseBranchPolicyDirectOnBranch — strict direct-on exception (CLI/plugin shared)", () => {
  test("well-formed direct-on with reason → exception branch", () => {
    const text = assignment({ working_branch: "", branch_policy: "direct on main — team hotfix convention" });
    expect(parseBranchPolicyDirectOnBranch(text)).toBe("main");
  });

  test("every separator ([—–]|--|-) yields the exception branch", () => {
    for (const sep of ["—", "–", "--", "-"]) {
      const text = assignment({ working_branch: "", branch_policy: `direct on main ${sep} reason` });
      expect(parseBranchPolicyDirectOnBranch(text)).toBe("main");
    }
  });

  test("no reason → undefined (no exception)", () => {
    expect(parseBranchPolicyDirectOnBranch(assignment({ working_branch: "", branch_policy: "direct on main" }))).toBeUndefined();
  });

  test("dangling separator without reason → undefined", () => {
    expect(parseBranchPolicyDirectOnBranch(assignment({ working_branch: "", branch_policy: "direct on main -" }))).toBeUndefined();
  });

  test("non-direct-on or absent policy → undefined", () => {
    expect(parseBranchPolicyDirectOnBranch(assignment({ working_branch: "", branch_policy: "merge to main" }))).toBeUndefined();
    expect(parseBranchPolicyDirectOnBranch(assignment({ working_branch: "feature/foo" }))).toBeUndefined();
  });

  test("front matter forms win over body-quoted ones (front matter only)", () => {
    const text = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: main
---

## Assignment

## Task 1: implement

Example: working_branch: feature/body-only
branch_policy: direct on main — hotfix
`;
    expect(parseAssignmentBranchForms(text)).toEqual({ workingBranch: "main" });
    expect(parseBranchPolicyDirectOnBranch(text)).toBeUndefined();
  });
});

describe("isReadOnlyAssignmentRole", () => {
  test("goal verification needs no branch or QC seat but cannot take an implementation round", () => {
    const fields = { execute_as: "verifier", working_branch: undefined, task_budget: "S — check one user journey" };
    const opts = { writable: !isReadOnlyAssignmentRole(fields.execute_as) };
    expect(composeDispatchGate(assignment(fields), opts).ok).toBe(true);
    for (const execution_mode of ["inline", "sdd"]) {
      const result = composeDispatchGate(assignment({ ...fields, execution_mode }), opts);
      expect(result.violations.map((v) => v.code)).toContain("assignment.field.verifier-execution");
    }
    expect(isReadOnlyAssignmentRole("prototyper")).toBe(false);
  });

  test("scout and explore are not read-only; verifier is read-only", () => {
    expect(isReadOnlyAssignmentRole("scout")).toBe(false);
    expect(isReadOnlyAssignmentRole("explore")).toBe(false);
    expect(isReadOnlyAssignmentRole("  Scout ")).toBe(false);
    expect(isReadOnlyAssignmentRole("EXPLORE")).toBe(false);
    expect(isReadOnlyAssignmentRole("  @Verifier (goal check) ")).toBe(true);
  });

  test("writable roles and empty values are not read-only", () => {
    expect(isReadOnlyAssignmentRole("fullstack-dev")).toBe(false);
    expect(isReadOnlyAssignmentRole("qc-specialist")).toBe(false);
    expect(isReadOnlyAssignmentRole("")).toBe(false);
  });
});

describe("parseAssignmentFields — front matter field parser (single grammar)", () => {
  test("a complete front matter yields every typed field", () => {
    const text = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
execution_mode: sdd
working_branch: feature/foo
branch_policy: direct on main — hotfix
worktree_path: /control
write_domain: work
control_write_paths:
- .mstar/plans/run.md
- .mstar/notes/x.jsonl
budget: "<= 12 file opens"
return_shape: verdict + findings
task_budget: S — one implementer round
enforcement: hard
---

## Assignment
`;
    const fields = parseAssignmentFields(text);
    expect(fields).toEqual({
      executeAs: "fullstack-dev",
      delegation: "forbidden",
      taskCategory: "logic",
      executionMode: "sdd",
      workingBranch: "feature/foo",
      branchPolicy: "direct on main — hotfix",
      worktreePath: "/control",
      writeDomain: "work",
      controlWritePaths: [".mstar/plans/run.md", ".mstar/notes/x.jsonl"],
      budget: "<= 12 file opens",
      returnShape: "verdict + findings",
      taskBudget: "S — one implementer round",
    });
  });

  test("execution_mode joins the parsed fields", () => {
    expect(parseAssignmentFieldsFromFrontmatter("execution_mode: targeted\n").executionMode).toBe("targeted");
  });

  test("a numeric-looking value keeps its written lexeme, never the typed number", () => {
    // The parser types `5.0` as the number `5`; the declaration is the text it
    // spells, so the branch reaching Git is `5.0`.
    // see docs/knowledge/conventions/plan-frontmatter-declarations.md
    const fields = parseAssignmentFields(`---\nworking_branch: 5.0\nworktree_path: 2.50\ntask_budget: true\n---\n`);
    expect(fields.workingBranch).toBe("5.0");
    expect(fields.worktreePath).toBe("2.50");
    expect(fields.taskBudget).toBe("true");
  });

  test("unrelated prose and unfenced body text produce no fields", () => {
    expect(parseAssignmentFields("This is not an assignment.\nNo fields here.")).toEqual({});
    expect(parseAssignmentFields("")).toEqual({});
  });

  test("an unfenced key-only body is NOT an Assignment — the public path requires a real fence", () => {
    const body = "execute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\nworking_branch: feature/foo";
    expect(parseAssignmentFields(body)).toEqual({});
    expect(assignmentHeaderRegion(body)).toBe("");
    expect(parseEnforcementFlag(`${body}\nenforcement: hard\n`)).toEqual({ hard: false, source: "none" });
  });

  test("the explicit extracted-block callers read a fence-stripped block", () => {
    const text = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: feature/foo
enforcement: hard
---

## Assignment
`;
    // A caller that split the fence itself (`extractFrontmatterAndBody`).
    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
    const block = text.slice(4, text.indexOf("\n---"));
    expect(parseAssignmentFieldsFromFrontmatter(block)).toEqual(parseAssignmentFields(text));
    expect(parseEnforcementFlagFromFrontmatter(block)).toEqual({ hard: true, source: "assignment" });
    // The header-region boundary re-feeds a fenced fragment, so the public
    // document path stays fence-scoped for its host consumers.
    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
    expect(parseAssignmentFields(assignmentHeaderRegion(text))).toEqual(parseAssignmentFields(text));
  });

  test("an unterminated fence declares no fields (the schema refuses the document)", () => {
    const text = "---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\n";
    expect(parseAssignmentFields(text)).toEqual({});
    expect(parseEnforcementFlag(text)).toEqual({ hard: false, source: "none" });
  });

  test("reads the front matter only — body-quoted keys are ignored", () => {
    const text = `---
execute_as: architect
delegation: forbidden
task_category: logic
working_branch: feature/foo
---

## Assignment

## Task 1: implement

Example Assignment snippet: execute_as: scout
budget: <= 12 file opens
`;
    expect(parseAssignmentFields(text)).toEqual({
      executeAs: "architect",
      delegation: "forbidden",
      taskCategory: "logic",
      workingBranch: "feature/foo",
    });
  });

  test("the header-region boundary re-feeds a fenced fragment (idempotent for host callers)", () => {
    expect(parseAssignmentFields(assignmentHeaderRegion(VALID_ASSIGNMENT))).toEqual(parseAssignmentFields(VALID_ASSIGNMENT));
    expect(assignmentHeaderRegion(assignmentHeaderRegion(VALID_ASSIGNMENT))).toBe(assignmentHeaderRegion(VALID_ASSIGNMENT));
    expect(parseAssignmentFields(VALID_ASSIGNMENT).executeAs).toBe("fullstack-dev");
  });

  test("duplicate keys are a schema refusal — the parser never silently picks one", () => {
    const text = `---
execute_as: fullstack-dev
execute_as: architect
delegation: forbidden
task_category: logic
working_branch: feature/foo
---

## Assignment
`;
    expect(parseAssignmentFields(text).executeAs).toBeUndefined();
    expect(validateDocumentFrontmatter("assignment", text, "assignment").violations.some((v) => v.code === "document.frontmatter.invalid")).toBe(true);
  });

  test("invalid front matter YAML yields no fields and never throws", () => {
    const text = `---
execute_as: fullstack-dev
  bad indentation: [unclosed
---

## Assignment
`;
    expect(() => parseAssignmentFields(text)).not.toThrow();
    expect(parseAssignmentFields(text).executeAs).toBeUndefined();
  });
});

describe("validateDocumentFrontmatter — unknown-field rule (compass D15)", () => {
  const BASE = "execute_as: fullstack-dev\ntask_category: logic\nworking_branch: feature/x\ntask_budget: S — one round";

  test("active minimal-intent assignment keys including plan_id are all known", () => {
    const text = `---
${BASE}
plan_id: 20261201-synthetic-plan
execution_mode: sdd
write_domain: work
control_write_paths:
- .mstar/notes/x.jsonl
skill_presets: standard
enforcement: hard
---

## Assignment
`;
    const gate = validateDocumentFrontmatter("assignment", text, "assignment");
    expect(gate.ok).toBe(true);
    expect(gate.violations).toEqual([]);
  });

  test("an invented key → document.frontmatter.unknown", () => {
    const text = `---
${BASE}
invented_key: 1
---

## Assignment
`;
    const gate = validateDocumentFrontmatter("assignment", text, "assignment");
    expect(gate.ok).toBe(false);
    expect(gate.violations.some((v) => v.code === "document.frontmatter.unknown")).toBe(true);
  });

  test("validateAssignmentFields surfaces the same unknown-key violation", () => {
    const text = `---
${BASE}
invented_key: 1
---

## Assignment
`;
    const gate = validateAssignmentFields(text);
    expect(gate.ok).toBe(false);
    expect(gate.violations.some((v) => v.code === "document.frontmatter.unknown")).toBe(true);
  });

  test("validateAssignmentFields surfaces invalid front matter YAML as document.frontmatter.invalid", () => {
    const text = `---
execute_as: fullstack-dev
delegation: forbidden
  broken: [unclosed
---

## Assignment
`;
    const gate = validateAssignmentFields(text);
    expect(gate.violations.some((v) => v.code === "document.frontmatter.invalid")).toBe(true);
  });

  test("assignmentFrontmatterParse keeps the structured refusal and the composition reports it without reparsing", () => {
    const malformed = `---
execute_as: fullstack-dev
delegation: forbidden
  broken: [unclosed
---

## Assignment
`;
    const parsed = assignmentFrontmatterParse(malformed);
    expect(parsed.entries).toBe(null);
    expect(parsed.parseError).toBeInstanceOf(DocumentFrontmatterError);
    expect(parsed.parseError!.line).toBe(4);
    expect(parsed.parseError!.fix).toContain("move the line out to its own key");

    // The composition reports the CARRIED diagnostic byte-identically to the
    // schema layer's own reparse of the same block: the document is parsed
    // ONCE per decision either way, and a host that keeps the diagnostic
    // (dsh dispatch gates) skips the schema layer's extra read entirely.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const carried = composeDispatchGate(malformed, { entries: null, parseError: parsed.parseError });
    const reparsed = composeDispatchGate(malformed);
    const invalidRows = (gate: { violations: { code: string; message: string; fix?: string }[] }) =>
      gate.violations.filter((v) => v.code === "document.frontmatter.invalid");
    expect(carried.ok).toBe(false);
    expect(reparsed.ok).toBe(false);
    expect(invalidRows(carried).map((v) => v.message)).toEqual(invalidRows(reparsed).map((v) => v.message));
    expect(invalidRows(carried).map((v) => v.fix)).toEqual(invalidRows(reparsed).map((v) => v.fix));
    expect(invalidRows(carried)[0]!.message).toContain("assignment:4:");
    expect(invalidRows(carried)[0]!.fix).toBe(parsed.parseError!.fix);
  });

  test("composeDispatchGate and validateControlWriteAssignment reach the same verdicts on a front matter Assignment", () => {
    const root = gateFixture({ prefix: "dispatch-shared-frontmatter-", harness: true });
    try {
      const composed = composeDispatchGate(VALID_ASSIGNMENT, { cwd: root });
      expect(composed.ok).toBe(true);
      expect(composed.shaped).toBe(true);
      expect(validateAssignmentFields(VALID_ASSIGNMENT).ok).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
describe("parseEnforcementFlag — enforcement: hard flag (Slice 5, roadmap §8.5 C4/D2)", () => {
 // Spec: roadmap §8.5 C4 + decision D2 — v2 hard gates are enabled per
 // Assignment/compass via the lowercase YAML key `enforcement: hard` in the
 // front matter; the flag is never global; rollback = unset flag; flag
 // inert when the engine is absent.
 // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
  test("Assignment front matter enforcement: hard → hard, source assignment", () => {
    expect(parseEnforcementFlag(`---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
enforcement: hard
---

## Assignment
`)).toEqual({
      hard: true,
      source: "assignment",
    });
  });

  test("Assignment-shaped block with a soft flag → source assignment, hard false", () => {
    expect(parseEnforcementFlagFromFrontmatter("execute_as: dev\ndelegation: forbidden\ntask_category: logic\nenforcement: soft\n")).toEqual({ hard: false, source: "assignment" });
    expect(parseEnforcementFlagFromFrontmatter("execute_as: dev\ndelegation: forbidden\ntask_category: logic\nenforcement: hard mode\n")).toEqual({ hard: false, source: "assignment" });
    expect(parseEnforcementFlagFromFrontmatter("execute_as: dev\ndelegation: forbidden\ntask_category: logic\nenforcement:\n")).toEqual({ hard: false, source: "assignment" });
  });

  test("Assignment value is case-insensitive (Hard / HARD → hard)", () => {
    for (const value of ["Hard", "HARD", "hArD"]) {
      expect(parseEnforcementFlagFromFrontmatter(`execute_as: dev\ndelegation: forbidden\ntask_category: logic\nenforcement: ${value}\n`)).toEqual({
        hard: true,
        source: "assignment",
      });
    }
  });

  test("compass frontmatter form: enforcement: hard → hard, source compass", () => {
    expect(parseEnforcementFlagFromFrontmatter("enforcement: hard\n")).toEqual({ hard: true, source: "compass" });
  });
  test("the flat compass profile accepts flat-only shapes the document profile refuses", () => {
    const block = "iteration_id: 20260808-demo\nstatus: active\nreview_targets: [a,]\nenforcement: hard\n";
    // The strict document profile refuses the trailing flow-list separator,
    // so the flag vanishes; the flat profile the compass was validated with
    // keeps it.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    expect(parseEnforcementFlagFromFrontmatter(block)).toEqual({ hard: false, source: "none" });
    expect(parseEnforcementFlagFromFrontmatter(block, "flat")).toEqual({ hard: true, source: "compass" });
  });

  test("compass value may be quoted and case-insensitive", () => {
    expect(parseEnforcementFlagFromFrontmatter('enforcement: "hard"\n')).toEqual({ hard: true, source: "compass" });
    expect(parseEnforcementFlagFromFrontmatter("enforcement: 'HARD'\n")).toEqual({ hard: true, source: "compass" });
  });

  test("the flat compass profile reads a quoted declaration as the value it spells", () => {
    // The flat profile the compass is validated with decodes the declaration,
    // so a quoted spelling reaches the flag exactly like an unquoted one.
    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
    for (const value of ["hard", '"hard"', "'hard'", '"HARD"']) {
      expect(parseEnforcementFlagFromFrontmatter(`enforcement: ${value}\n`, "flat")).toEqual({ hard: true, source: "compass" });
    }
    expect(parseEnforcementFlagFromFrontmatter('enforcement: "soft"\n', "flat")).toEqual({ hard: false, source: "compass" });
  });

  test("a one-sided or mismatched quote spelling never activates hard enforcement", () => {
    // `enforcement: hard'` is the literal text `hard'`, not `hard`: a typo
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    // must not harden a dispatch. The flat compass profile and the document
    // profile agree on the pair rule.
    for (const value of ["hard'", "'hard", `"hard'`, `'hard"`]) {
      for (const profile of ["flat", "document"] as const) {
        expect(parseEnforcementFlagFromFrontmatter(`enforcement: ${value}\n`, profile)).toEqual({ hard: false, source: "compass" });
      }
    }
  });

  test("compass present but not hard (soft / true / empty) → source compass, hard false", () => {
    expect(parseEnforcementFlagFromFrontmatter("enforcement: soft\n")).toEqual({ hard: false, source: "compass" });
    expect(parseEnforcementFlagFromFrontmatter("enforcement: true\n")).toEqual({ hard: false, source: "compass" });
    expect(parseEnforcementFlagFromFrontmatter("enforcement:\n")).toEqual({ hard: false, source: "compass" });
  });

  test("no flag anywhere → { hard: false, source: none }", () => {
    expect(parseEnforcementFlagFromFrontmatter("execute_as: dev\ndelegation: forbidden\ntask_category: logic\n")).toEqual({
      hard: false,
      source: "none",
    });
    expect(parseEnforcementFlagFromFrontmatter("iteration_id: 20260808-demo\nstatus: active\n")).toEqual({
      hard: false,
      source: "none",
    });
    expect(parseEnforcementFlag("")).toEqual({ hard: false, source: "none" });
  });

  test("body prose and markdown enforcement examples never set the flag", () => {
    expect(parseEnforcementFlag("## Assignment\n\n**Execute as**: fullstack-dev\n**Enforcement**: hard\n")).toEqual({
      hard: false,
      source: "none",
    });
    expect(parseEnforcementFlag("Enforcement: hard\n")).toEqual({ hard: false, source: "none" });
  });

  test("compass frontmatter block inside a full compass file is detected", () => {
    const compass = `---
iteration_id: 20260808-demo
status: active
enforcement: hard
---

# Delivery Compass
`;
    expect(parseEnforcementFlag(compass)).toEqual({ hard: true, source: "compass" });
  });

  test("a body-quoted `enforcement: hard` example does not harden (front matter only)", () => {
    const text = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: feature/example
---

## Assignment

# Change

Example Assignment front matter: enforcement: hard
`;
    expect(parseEnforcementFlag(text)).toEqual({ hard: false, source: "none" });
  });

  test("header enforcement: hard hardens even when a body example quotes a soft flag", () => {
    const text = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: feature/example
enforcement: hard
---

## Assignment

# Change

enforcement: soft (example only)
`;
    expect(parseEnforcementFlag(text)).toEqual({ hard: true, source: "assignment" });
  });

  test("never throws on hostile input", () => {
    for (const input of ["", "*".repeat(10000), "{{{{[[[[)))) ---- \n<<<<", "enforcement" ]) {
      expect(() => parseEnforcementFlag(input)).not.toThrow();
    }
  });
});

describe("assignmentHeaderRegion — fenced front matter fragment (task boundary)", () => {
 // The export is kept for the host packages Task 5 migrates: it returns the
 // document's front matter as a self-contained FENCED fragment (never any
 // body text), so a host that re-feeds it to the front matter parsers keeps
 // the same fence-scoped read the public document path enforces.
 // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
  test("fenced document → the front matter block with its fences, no body", () => {
    const text = `---
execute_as: fullstack-dev
enforcement: hard
---

## Assignment

**Enforcement**: soft (body must not count)
`;
    const region = assignmentHeaderRegion(text);
    expect(region.startsWith("---\n")).toBe(true);
    expect(region.endsWith("\n---")).toBe(true);
    expect(region).toContain("execute_as: fullstack-dev");
    expect(region).toContain("enforcement: hard");
    expect(region).not.toContain("## Assignment");
    expect(region).not.toContain("soft");
  });

  test("body-only text (no fence) → empty slice", () => {
    expect(assignmentHeaderRegion("## Assignment\n\n**Enforcement**: hard\n")).toBe("");
    expect(assignmentHeaderRegion("# Target\nplan body only\n")).toBe("");
  });

  test("unfenced key-only text is body prose → empty slice", () => {
    expect(assignmentHeaderRegion("execute_as: fullstack-dev\nenforcement: hard")).toBe("");
  });

  test("unterminated fence → fragment without a closing fence (declares nothing)", () => {
    const region = assignmentHeaderRegion("---\nexecute_as: fullstack-dev\nenforcement: hard\n");
    expect(region).toBe("---\nexecute_as: fullstack-dev\nenforcement: hard\n");
    expect(parseAssignmentFields(region)).toEqual({});
  });

  test("idempotent on its own output", () => {
    expect(assignmentHeaderRegion(assignmentHeaderRegion(VALID_ASSIGNMENT))).toBe(assignmentHeaderRegion(VALID_ASSIGNMENT));
  });
});

describe("composeDispatchGate — shared host dispatch-gate composition", () => {
  // why: every shaped writable case below names this clean harness checkout —
  // without one, the control-root leg reads the ambient repository instead.
  const cwd = gateFixture({ prefix: "dispatch-shared-gate-", harness: true });
  afterAll(() => rmSync(cwd, { recursive: true, force: true }));

 /** Writable assignment with NO branch form — branch-missing + env-fallback targets. */
  const noBranchText = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
task_budget: S — one focused implementer round
---

## Assignment
`;

  test("shaped writable assignment, no caller binding (target-only host) → shaped true, ok, no violations", () => {
    const result = composeDispatchGate(VALID_ASSIGNMENT, { cwd });
    expect(result.shaped).toBe(true);
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
    expect(result.hardBlocked).toBe(false);
    expect(result.enforcement).toEqual({ hard: false, source: "none" });
  });

  test("runtime dispatch gates keep the baseline review behavior: sdd without review_risks emits no review-selection refusal", () => {
    const result = composeDispatchGate(assignment({ execution_mode: "sdd", task_budget: "one focused round" }), { cwd });
    expect(result.ok).toBe(true);
    expect(result.violations.some((v) => v.code.startsWith("review-selection."))).toBe(false);
  });

  test("issue #156: no caller + no callerRequired → anti-recursion leg SKIPPED (omp/opencode compliant dispatch never self-flags)", () => {
 // The omp/opencode/cursor binding field carries the spawn TARGET, which
 // equals `execute_as` on every compliant dispatch (mstar-host omp.md C5).
 // Without a caller binding the precheck must not run at all.
 // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const result = composeDispatchGate(VALID_ASSIGNMENT, { cwd });
    expect(result.ok).toBe(true);
    expect(result.violations.some((v) => v.code.startsWith("dispatch.anti-recursion."))).toBe(false);
  });

  test("leaf caller with any non-empty execute_as → critical dispatch.anti-recursion.zero-delegation", () => {
    const result = composeDispatchGate(VALID_ASSIGNMENT, { caller: "fullstack-dev", cwd });
    expect(result.ok).toBe(false);
    const anti = result.violations.find((v) => v.code === "dispatch.anti-recursion.zero-delegation");
    expect(anti?.severity).toBe("critical");
  });

  test("caller != execute_as → no anti-recursion violation", () => {
    const result = composeDispatchGate(VALID_ASSIGNMENT, { caller: "pm", cwd });
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test("callerRequired + empty/missing caller → critical dispatch.anti-recursion.empty-binding (dsh fail-closed)", () => {
    for (const opts of [{ callerRequired: true } as const, { caller: "   ", callerRequired: true } as const]) {
      const result = composeDispatchGate(VALID_ASSIGNMENT, { ...opts, cwd });
      expect(result.ok).toBe(false);
      const anti = result.violations.find((v) => v.code === "dispatch.anti-recursion.empty-binding");
      expect(anti?.severity).toBe("critical");
    }
  });

  test("callerRequired + set caller → normal self-type semantics (no empty-binding)", () => {
    const result = composeDispatchGate(VALID_ASSIGNMENT, { caller: "pm", callerRequired: true, cwd });
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test("non-shaped text → silent shaped false result (no violations, ok)", () => {
    const result = composeDispatchGate("This is not an assignment at all.\n\nJust a plain task prompt.");
    expect(result).toEqual({
      ok: true,
      violations: [],
      shaped: false,
      enforcement: { hard: false, source: "none" },
    });
  });

  test("a fully quoted core key inside the fence is the same Assignment shape", () => {
    // A quoted key is valid front matter syntax and parses to the same field,
    // so it must enter the gate exactly as the bare spelling does — an inline
    // quoted-key document and a pointer to the same bytes cannot disagree.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    for (const quote of ['"', "'"]) {
      const document = [
        "---",
        `${quote}execute_as${quote}: fullstack-dev`,
        `${quote}delegation${quote}: forbidden`,
        `${quote}task_category${quote}: logic`,
        "task_budget: S — one implementer round",
        "working_branch: feature/foo",
        "---",
        "",
        "## Assignment",
      ].join("\n");
      const shaped = composeDispatchGate(document, { cwd });
      expect(shaped.shaped).toBe(true);
      expect(shaped.violations).toEqual([]);
    }
  });

  test("an unterminated Assignment fence is refused through schema validation, never silently non-Assignment", () => {
    const result = composeDispatchGate(
      "---\nexecute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\nenforcement: hard\n",
      { cwd },
    );
    expect(result.shaped).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toContain("document.frontmatter.absent");
  });

  test("ordinary prompts stay silent even when they open with a `---` rule", () => {
    for (const text of ["---\n\n# Notes\n\nprose\n", "## Assignment\n\n**Execute as**: fullstack-dev\n"]) {
      expect(composeDispatchGate(text, { cwd }).shaped).toBe(false);
    }
  });

  test("front matter without a core key is not shaped (compass-style front matter stays silent)", () => {
    const result = composeDispatchGate("---\niteration_id: iter-x\nstatus: active\n---\n\n# Compass\n", { cwd });
    expect(result.shaped).toBe(false);
  });

  test("writable text without a branch form → branch-missing violation", () => {
    const result = composeDispatchGate(noBranchText, { cwd });
    expect(result.shaped).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.violations.some((v) => v.code === "assignment.field.branch-missing")).toBe(true);
  });

  test("read-only (writable: false), no caller → no branch-form, default-branch, or anti-recursion violations", () => {
    const result = composeDispatchGate(noBranchText, { writable: false });
    expect(result.shaped).toBe(true);
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test("read-only (writable: false) + callerRequired + no caller → empty-binding fires (no read-only carve-out)", () => {
    const result = composeDispatchGate(noBranchText, { writable: false, callerRequired: true });
    expect(result.shaped).toBe(true);
    expect(result.ok).toBe(false);
    expect(result.violations.some((v) => v.code === "dispatch.anti-recursion.empty-binding")).toBe(true);
  });

  test("MSTAR_WORKING_BRANCH env fallback supplies the gate branch (set/unset, restored)", () => {
    const previous = process.env.MSTAR_WORKING_BRANCH;
    try {
      process.env.MSTAR_WORKING_BRANCH = "main";
      const result = composeDispatchGate(noBranchText, { cwd });
      expect(result.ok).toBe(false);
      expect(result.violations.some((v) => v.code === "dispatch.default-branch.protected")).toBe(true);
      expect(result.violations.some((v) => v.code === "assignment.field.branch-missing")).toBe(true);

      delete process.env.MSTAR_WORKING_BRANCH;
      const without = composeDispatchGate(noBranchText, { cwd });
      expect(without.violations.some((v) => v.code === "dispatch.default-branch.protected")).toBe(false);
    } finally {
      if (previous === undefined) delete process.env.MSTAR_WORKING_BRANCH;
      else process.env.MSTAR_WORKING_BRANCH = previous;
    }
  });

  test("front matter `enforcement: hard` with violations → enforcement.hard true + hardBlocked true", () => {
    const text = `---
delegation: forbidden
task_category: logic
working_branch: main
enforcement: hard
---

## Assignment
`;
    const result = composeDispatchGate(text, { cwd });
    expect(result.enforcement).toEqual({ hard: true, source: "assignment" });
    expect(result.hardBlocked).toBe(true);
    expect(result.ok).toBe(false);
  });

  test("body-only `enforcement: hard` example → hard false (front matter only)", () => {
    const text = `---
delegation: forbidden
task_category: docs
---

## Assignment

# Change

An example Assignment front matter line: enforcement: hard
`;
    const result = composeDispatchGate(text, { cwd });
    expect(result.enforcement.hard).toBe(false);
    expect(result.hardBlocked).toBe(false);
    // missing execute_as still a real violation
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    expect(result.ok).toBe(false);
  });

  test("valid assignment + enforcement: hard → ok, hardBlocked false", () => {
    const text = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: feature/foo
task_budget: S — one focused implementer round
enforcement: hard
---

## Assignment
`;
    const result = composeDispatchGate(text, { caller: "pm", cwd });
    expect(result.enforcement).toEqual({ hard: true, source: "assignment" });
    expect(result.ok).toBe(true);
    expect(result.hardBlocked).toBe(false);
  });

  test("body-quoted branch form neither satisfies the branch gate nor redirects the default-branch gate", () => {
    const text = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: main
---

## Assignment

## Task 1: implement

Example: working_branch: feature/body-only
`;
    const result = composeDispatchGate(text, { caller: "pm", cwd });
    expect(result.ok).toBe(false);
    // The FRONT MATTER form (`main`) is the branch the gate checks; had the
    // body example been read, the gate would have checked `feature/body-only`
    // and silently allowed work on the default branch.
    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
    expect(result.violations.some((v) => v.code === "dispatch.default-branch.protected")).toBe(true);
  });

  test("body-quoted `execute_as` cannot mask a leaf dispatch (front matter only)", () => {
    const text = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: feature/foo
---

## Assignment

## Task 1: implement

Example Assignment front matter: execute_as: scout
`;
    const result = composeDispatchGate(text, { caller: "fullstack-dev", cwd });
    expect(result.violations.some((v) => v.code === "dispatch.anti-recursion.zero-delegation")).toBe(true);
  });
});
describe("readAssignmentSource — one Assignment source resolver (compass D14)", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "dispatch-source-")));
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  /**
   * The control harness root of this fixture; the four homes resolve under it.
   * see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
   */
  const harnessDir = join(root, ".mstar");

  /**
   * The assignment front matter body every pointer target below carries.
   * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
   */
  const FILE_ASSIGNMENT = VALID_ASSIGNMENT.replace("feature/foo", "feature/from-file");

  function writeHomeFile(home: string[]): string {
    const dir = join(root, ...home);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "assignment.md");
    writeFileSync(file, FILE_ASSIGNMENT);
    return file;
  }

  // The three write homes (`<base>/<one segment>/assignments`) plus the
  // read-only flat harness home `{HARNESS_DIR}/assignments`.
  // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
  const homeCases: Array<{ name: string; segments: string[] }> = [
    { name: "sdd write home", segments: [".mstar", "sdd", "plan-1", "assignments"] },
    { name: "iteration write home", segments: [".mstar", "iterations", "iter-1", "assignments"] },
    { name: "workflow write home", segments: [".mstar", "workflows", "wf-1", "assignments"] },
    { name: "harness read-only flat home", segments: [".mstar", "assignments"] },
  ];

  for (const home of homeCases) {
    test(`pointer inside the ${home.name} reads the file`, () => {
      const file = writeHomeFile(home.segments);
      const result = readAssignmentSource(`Assignment file: ${file}\n`, { harnessDir });
      expect(result.ok).toBe(true);
      if (!result.ok) throw new Error("unreachable");
      expect(result.text).toBe(FILE_ASSIGNMENT);
      expect(result.path).toBe(file);
    });
  }

  test("pointer outside every home refuses dispatch.assignment.path with both recoveries", () => {
    const file = join(root, "outside.md");
    writeFileSync(file, FILE_ASSIGNMENT);
    const result = readAssignmentSource(`Assignment file: ${file}\n`, { harnessDir });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.code).toBe("dispatch.assignment.path");
    expect(result.message).toContain(file);
    expect(result.fix).toContain("accepted assignment home");
    expect(result.fix).toContain("inline");
  });

  test("missing file inside a home refuses naming the path", () => {
    const dir = join(root, ".mstar", "sdd", "plan-2", "assignments");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "does-not-exist.md");
    const result = readAssignmentSource(`Assignment file: ${file}\n`, { harnessDir });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.code).toBe("dispatch.assignment.path");
    expect(result.message).toContain(file);
  });

  test("inline front matter passes through without filesystem access", () => {
    const result = readAssignmentSource(VALID_ASSIGNMENT, { harnessDir: join(root, "no-such-harness-dir") });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.text).toBe(VALID_ASSIGNMENT);
    expect(result.path).toBeUndefined();
  });

  test("a pointer plus an inline body refuses as ambiguous", () => {
    const file = writeHomeFile([".mstar", "assignments"]);
    const text = `Assignment file: ${file}\n\n${VALID_ASSIGNMENT}\n`;
    const result = readAssignmentSource(text, { harnessDir });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.code).toBe("dispatch.assignment.ambiguous");
  });

  test("a relative pointer refuses dispatch.assignment.path", () => {
    const result = readAssignmentSource("Assignment file: sdd/plan-1/assignments/x.md\n", { harnessDir });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.code).toBe("dispatch.assignment.path");
  });

  test("a symlink inside the home landing outside refuses dispatch.assignment.path", () => {
    const outside = join(root, "symlink-target.md");
    writeFileSync(outside, FILE_ASSIGNMENT);
    const dir = join(root, ".mstar", "sdd", "plan-3", "assignments");
    mkdirSync(dir, { recursive: true });
    const link = join(dir, "link.md");
    symlinkSync(outside, link);
    const result = readAssignmentSource(`Assignment file: ${link}\n`, { harnessDir });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.code).toBe("dispatch.assignment.path");
  });

  test("a null harness root refuses the pointer with the inline recovery — containment never skips", () => {
    const file = writeHomeFile([".mstar", "sdd", "plan-4", "assignments"]);
    const result = readAssignmentSource(`Assignment file: ${file}\n`, { harnessDir: null });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.code).toBe("dispatch.assignment.path");
    expect(result.fix).toContain("inline");
  });

  test("a pointer at a write-home base but NOT under <base>/<segment>/assignments refuses", () => {
    const dir = join(root, ".mstar", "sdd");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "loose.md");
    writeFileSync(file, FILE_ASSIGNMENT);
    const result = readAssignmentSource(`Assignment file: ${file}\n`, { harnessDir });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.code).toBe("dispatch.assignment.path");
  });

  test("a filesystem-root sdd_dir base keeps <segment>/assignments containment", () => {
    // `.mstarc` sdd_dir = "/" — the canonical write-home root is the
    // filesystem root itself, where `root + sep` would be `//` and string
    // slicing would corrupt the identity segment. The filesystem root is
    // not writable on every host, so the pointer stays nonexistent: the
    // regression is proven by containment PASSING — the refusal must be
    // the read step ("cannot be read"), never "resolves outside every
    // accepted assignment home".
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const fsRootHarness = join(root, "rooted");
    mkdirSync(fsRootHarness, { recursive: true });
    writeFileSync(join(fsRootHarness, ".mstarc"), "[config]\nsdd_dir = /\n");
    const harnessDir = fsRootHarness;
    const file = join("/", "root-plan-x", "assignments", "assignment.md");
    const result = readAssignmentSource(`Assignment file: ${file}\n`, { harnessDir });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.code).toBe("dispatch.assignment.path");
    expect(result.message).toContain("cannot be read");
    expect(result.message).not.toContain("outside every accepted assignment home");
    // A file at the base root with no <segment>/assignments shape still refuses.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    const loose = readAssignmentSource("Assignment file: /loose-root-x.md\n", { harnessDir });
    expect(loose.ok).toBe(false);
    if (loose.ok) throw new Error("unreachable");
    expect(loose.message).toContain("outside every accepted assignment home");
  });
});

describe("composeDispatchGate — pointer provenance (resolved file carrier)", () => {
  const cwd = gateFixture({ prefix: "dispatch-file-carrier-", harness: true });
  afterAll(() => rmSync(cwd, { recursive: true, force: true }));

  test("an empty pointed file refuses as an invalid Assignment, never a silent non-Assignment", () => {
    const result = composeDispatchGate("", { cwd, fileCarrier: true });
    expect(result.ok).toBe(false);
    expect(result.shaped).toBe(false);
    expect(result.violations.map((v) => v.code)).toEqual(["dispatch.assignment.shape"]);
    const shape = result.violations[0]!;
    expect(shape.severity).toBe("high");
    expect(shape.fix).toContain("front-matter");
    expect(shape.fix).toContain("pointer");
  });

  test("a pointed file of unrelated prose refuses with the same front-matter recovery", () => {
    const prose = "please refactor the parser and send a summary\n";
    const result = composeDispatchGate(prose, { cwd, fileCarrier: true });
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toEqual(["dispatch.assignment.shape"]);
  });

  test("the same prose WITHOUT the carrier flag stays a silent inline non-Assignment", () => {
    const result = composeDispatchGate("please refactor the parser and send a summary\n", { cwd });
    expect(result).toMatchObject({ ok: true, shaped: false, violations: [] });
  });

  test("a pointed valid Assignment validates normally (no shape refusal, one parse)", () => {
    const result = composeDispatchGate(VALID_ASSIGNMENT, { cwd, fileCarrier: true });
    expect(result.shaped).toBe(true);
    expect(result.ok).toBe(true);
    expect(result.violations).toEqual([]);
  });

  test("a pointed legacy body-label file refuses legacy-format, not a silent pass", () => {
    const legacy = "**Execute as**: fullstack-dev\n**Delegation**: forbidden\n";
    const result = composeDispatchGate(legacy, { cwd, fileCarrier: true });
    expect(result.ok).toBe(false);
    expect(result.violations.map((v) => v.code)).toContain("dispatch.assignment.shape");
  });
});

describe("legacyAssignmentShape / legacyFormatViolation — the one D16 recognizer", () => {
  test("two distinct core labels are the retired shape", () => {
    expect(legacyAssignmentShape("**Execute as**: fullstack-dev\n**Delegation**: forbidden\n")).toBe(true);
  });

  test("one core label in prose is not the retired shape", () => {
    expect(legacyAssignmentShape("please note the Execute as: field below\n")).toBe(false);
  });

  test("a fenced front matter document is never legacy-shaped", () => {
    expect(legacyAssignmentShape(`${VALID_ASSIGNMENT}\n**Execute as**: fullstack-dev\n**Delegation**: forbidden\n`)).toBe(false);
  });

  test("retired labels quoted inside a fenced example are not the legacy shape", () => {
    // A prompt that quotes the old template in a fenced block declares
    // nothing: without fence awareness it was a terminal legacy refusal.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const backtick = ["## Assignment", "", "```markdown", "**Execute as**: fullstack-dev", "**Delegation**: forbidden", "```", ""].join("\n");
    expect(legacyAssignmentShape(backtick)).toBe(false);
    const tilde = ["## Assignment", "", "~~~markdown", "**Execute as**: fullstack-dev", "**Delegation**: forbidden", "~~~", ""].join("\n");
    expect(legacyAssignmentShape(tilde)).toBe(false);
    // Unfenced labels outside the example still shape the document.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    expect(legacyAssignmentShape(`${backtick}\n**Execute as**: fullstack-dev\n**Delegation**: forbidden\n`)).toBe(true);
  });

  test("the violation names both recoveries, the rewritten-target rule, and is terminal", () => {
    const v = legacyFormatViolation();
    expect(v.code).toBe("dispatch.assignment.legacy-format");
    expect(v.severity).toBe("high");
    expect(v.fix).toContain("front-matter");
    expect(v.fix).toContain("Assignment file:");
    expect(v.fix).toContain("rewritten");
    // No verified declaration exists in the retired format, so the refusal is
    // a veto independent of enforcement (soft never downgrades it).
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    expect(v.terminal).toBe(true);
  });

  test("composition emits the retired-format refusal itself — one owner, terminal, no absent-fence row", () => {
    const cwd = gateFixture({ prefix: "dispatch-legacy-", harness: true });
    try {
      const result = composeDispatchGate("## Assignment\n\n**Execute as**: fullstack-dev\n**Delegation**: forbidden\n", { cwd });
      const codes = result.violations.map((v) => v.code);
      expect(codes).toContain("dispatch.assignment.legacy-format");
      expect(codes).not.toContain("document.frontmatter.absent");
      expect(result.violations.find((v) => v.code === "dispatch.assignment.legacy-format")?.terminal).toBe(true);
      // Soft enforcement keeps the violations as the verdict; it never turns
      // the terminal refusal into an allow decision by itself.
      // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
      expect(result.enforcement).toEqual({ hard: false, source: "none" });
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe("parallel track declarations — schema-owned list shape", () => {
  test("a two-branch list passes the branch-form gate with neither missing nor multiple", () => {
    const text = assignment({ working_branch: ["feature/a", "feature/b"] });
    const fields = parseAssignmentFields(text);
    expect(fields.workingBranches).toEqual(["feature/a", "feature/b"]);
    expect(fields.workingBranch).toBeUndefined();
    const result = validateAssignmentFields(text);
    expect(result.violations.some((v) => v.code.startsWith("assignment.field.branch"))).toBe(false);
    expect(result.violations.some((v) => v.code.includes("document.frontmatter.invalid"))).toBe(false);
  });

  test("a worktree_path list is accepted by the schema and projects into worktreePaths", () => {
    const text = assignment({ worktree_path: ["/repo/wt-a", "/repo/wt-b"], task_budget: "S" });
    expect(parseAssignmentFields(text).worktreePaths).toEqual(["/repo/wt-a", "/repo/wt-b"]);
    expect(validateDocumentFrontmatter("assignment", text, "assignment").violations).toEqual([]);
  });

  test("a blank list item is refused as an invalid parallel declaration, not read as a branch", () => {
    const text = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch:
- feature/a
- ""
task_budget: S
---

## Assignment
`;
    const messages = validateDocumentFrontmatter("assignment", text, "assignment").violations.map((v) => v.message);
    expect(messages.some((m) => m.includes("invalid working_branch"))).toBe(true);
    // One defect, one row: the blank item must not also read as "no declaration".
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    expect(messages.some((m) => m.includes("carries one non-empty declaration"))).toBe(false);
  });

  test("dispatch_mode is not a schema key — the list shape is the only parallel representation", () => {
    const text = assignment({ dispatch_mode: "parallel independent tracks" } as never);
    const codes = validateDocumentFrontmatter("assignment", text, "assignment").violations.map((v) => v.code);
    expect(codes).toContain("document.frontmatter.unknown");
  });

  test("compose passes a list-branch assignment cleanly (no branch-field violations)", () => {
    const cwd = gateFixture({ prefix: "dispatch-parallel-", harness: true });
    try {
      const result = composeDispatchGate(assignment({ working_branch: ["feature/a", "feature/b"] }), { cwd });
      expect(result.violations.filter((v) => v.code.startsWith("assignment.field.branch"))).toEqual([]);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("a valid hard-mode two-track dispatch is not blocked (no branch-field violations)", () => {
    const cwd = gateFixture({ prefix: "dispatch-parallel-hard-", harness: true });
    try {
      // A GENUINE two-track declaration: a paired `worktree_path` list with one
      // `working_branch` per track, under the document's own hard enforcement.
      // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
      const text = assignment({
        working_branch: ["feature/a", "feature/b"],
        worktree_path: ["/srv/track-a", "/srv/track-b"],
        enforcement: "hard",
        task_budget: "S",
      });
      const result = composeDispatchGate(text, { cwd });
      expect(result.enforcement).toEqual({ hard: true, source: "assignment" });
      expect(result.violations.filter((v) => v.code.startsWith("assignment.field.branch"))).toEqual([]);
      expect(result.hardBlocked).toBe(false);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("every declared track is default-branch protected, not only the first", () => {
    // `branchFormsFromFields` folds the list to its FIRST entry; the gate must
    // still refuse a second track on `main`.
    // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
    const cwd = gateFixture({ prefix: "dispatch-parallel-main-", harness: true });
    try {
      const text = assignment({ working_branch: ["feature/a", "main"], task_budget: "S" });
      const result = composeDispatchGate(text, { cwd });
      const protectedBranch = result.violations.filter((v) => v.code === "dispatch.default-branch.protected");
      expect(protectedBranch).toHaveLength(1);
      expect(protectedBranch[0]!.message).toContain("main");

      const clean = composeDispatchGate(assignment({ working_branch: ["feature/a", "feature/b"], task_budget: "S" }), { cwd });
      expect(clean.violations.some((v) => v.code === "dispatch.default-branch.protected")).toBe(false);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });

  test("a control-domain Assignment cannot declare parallel tracks — the list is refused before any checkout check", () => {
    // `validateControlWriteAssignment` compares ONE declared checkout with the
    // Git-derived control root; a list leaves that checkout (and every
    // relative target) unverified, so the shape itself is refused, terminally.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const list = validateAssignmentFields(assignment({
      write_domain: "control",
      worktree_path: ["/srv/ctl-a", "/srv/ctl-b"],
      working_branch: ["feature/ctl-a", "feature/ctl-b"],
      control_write_paths: [".mstar/status.json"],
    }));
    const parallel = list.violations.find((v) => v.code === "assignment.field.control-write-parallel-tracks");
    expect(parallel).toBeDefined();
    expect(parallel?.terminal).toBe(true);

    // An EMPTY list is the same shape: it declares no checkout either, so its
    // contents cannot make the scalar requirement satisfiable.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    const emptyList = validateAssignmentFields(assignment({
      write_domain: "control",
      worktree_path: [],
      working_branch: "feature/ctl",
      control_write_paths: [".mstar/status.json"],
    }));
    const empty = emptyList.violations.find((v) => v.code === "assignment.field.control-write-parallel-tracks");
    expect(empty?.terminal).toBe(true);

    // The serial control norm stays untouched.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    const scalar = validateAssignmentFields(assignment({
      write_domain: "control",
      worktree_path: "/srv/ctl",
      working_branch: "feature/ctl",
      control_write_paths: [".mstar/status.json"],
    }));
    expect(scalar.violations.some((v) => v.code === "assignment.field.control-write-parallel-tracks")).toBe(false);
  });
});

describe("control-domain write checks — checkout anchor and relative base stay distinct", () => {
  test("a relative worktree_path resolves from the pointed file's directory while Git discovery stays on the checkout", () => {
    const cwd = gateFixture({ prefix: "dispatch-control-dir-", harness: true });
    try {
      // `<cwd>/.mstar/assignments/../..` IS the checkout: the file-relative
      // base proves the pointed file's own directory is carried into the check.
      // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
      const text = assignment({ write_domain: "control", worktree_path: "../..", working_branch: "feature/ctl" });
      const fromFile = validateControlWriteAssignment(text, { cwd, assignmentDir: join(cwd, ".mstar", "assignments") });
      expect(fromFile.some((v) => v.code === "dispatch.control-write.worktree-not-control")).toBe(false);
      // The same text read from the checkout base names the parent directory.
      // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
      const fromCheckout = validateControlWriteAssignment(text, { cwd });
      expect(fromCheckout.some((v) => v.code === "dispatch.control-write.worktree-not-control")).toBe(true);
    } finally {
      rmSync(cwd, { recursive: true, force: true });
    }
  });
});

describe("one parse per decision", () => {
  test("caller-supplied entries are the parse every stage reads", () => {
    // The document carries NO branch form; the supplied entries do. Reuse
    // wins (no branch-missing), proving the validator consumed the caller's
    // parse instead of reparsing the text.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    const text = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
task_budget: S
---

## Assignment
`;
    const entries = parseDocumentFrontmatterEntries(
      "execute_as: fullstack-dev\ndelegation: forbidden\ntask_category: logic\ntask_budget: S\nworking_branch: feature/from-entries\n",
      "test",
    );
    expect(validateAssignmentFields(text).violations.some((v) => v.code === "assignment.field.branch-missing")).toBe(true);
    expect(validateAssignmentFields(text, { entries }).violations.some((v) => v.code === "assignment.field.branch-missing")).toBe(false);
  });

  test("enforcement source attribution reads the same parsed entries", () => {
    const hard = parseEnforcementFlagFromFrontmatter("execute_as: fullstack-dev\nenforcement: hard\n");
    expect(hard).toEqual({ hard: true, source: "assignment" });
    const compass = parseEnforcementFlagFromFrontmatter("enforcement: hard\n");
    expect(compass).toEqual({ hard: true, source: "compass" });
  });
});

describe("readAssignmentSource — provenance, terminal refusals, file-type guard", () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "dispatch-source-guard-")));
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const harnessDir = join(root, ".mstar");
  const FILE_ASSIGNMENT = VALID_ASSIGNMENT;

  function homeFile(segments: string[], name = "assignment.md"): string {
    const dir = join(root, ...segments);
    mkdirSync(dir, { recursive: true });
    const file = join(dir, name);
    writeFileSync(file, FILE_ASSIGNMENT);
    return file;
  }

  test("a resolved pointer reports its path so callers can carry the provenance", () => {
    const file = homeFile([".mstar", "sdd", "plan-p", "assignments"]);
    const result = readAssignmentSource(`Assignment file: ${file}\n`, { harnessDir });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.path).toBe(file);
  });

  test("a source refusal is terminal — no enforcement step can soften it", () => {
    const result = readAssignmentSource("Assignment file: /etc/hostname\n", { harnessDir });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.severity).toBe("critical");
    expect(result.terminal).toBe(true);
  });

  test("a leading-dot identity written by the resolver stays readable (..draft round-trip)", () => {
    // `assertSafePathComponent` accepts `..draft` (not the exact `..`
    // segment), so the writer's own output must round-trip through the
    // reader: resolve the write home, place the file there, read the pointer.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const planned = resolveAssignmentDir({ harnessDir, planId: "..draft" })!;
    mkdirSync(planned, { recursive: true });
    const file = join(planned, "assignment.md");
    writeFileSync(file, FILE_ASSIGNMENT);
    const result = readAssignmentSource(`Assignment file: ${file}\n`, { harnessDir });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.text).toBe(FILE_ASSIGNMENT);
  });

  test("an in-home symlink to an in-home file still reads (O_NOFOLLOW guards the swap, not the link)", () => {
    const target = homeFile([".mstar", "sdd", "plan-s", "assignments"], "target.md");
    const link = join(root, ".mstar", "sdd", "plan-s", "assignments", "link.md");
    symlinkSync(target, link);
    const result = readAssignmentSource(`Assignment file: ${link}\n`, { harnessDir });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.text).toBe(FILE_ASSIGNMENT);
  });

  test("a CRLF pointer line is the pointer form, not inline text", () => {
    // The split keeps `\r` on the first line, where `.`/`$` never match past
    // it — without stripping it the pointer went unrecognized and the text
    // passed as an inline document.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const file = homeFile([".mstar", "assignments"], "crlf.md");
    const result = readAssignmentSource(`Assignment file: ${file}\r\n`, { harnessDir });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.path).toBe(file);
    expect(result.text).toBe(FILE_ASSIGNMENT);
  });

  test("an exact parent segment still refuses", () => {
    const dir = join(root, ".mstar", "sdd", "plan-q", "assignments");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "..", "..", "outside.md");
    writeFileSync(join(root, ".mstar", "sdd", "outside.md"), FILE_ASSIGNMENT);
    const result = readAssignmentSource(`Assignment file: ${file}\n`, { harnessDir });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.code).toBe("dispatch.assignment.path");
  });

  test("a directory target refuses as a non-regular file instead of being read", () => {
    // Three segments deep so containment passes; the leaf is a directory.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const dir = join(root, ".mstar", "sdd", "plan-dir", "assignments", "leaf.md");
    mkdirSync(dir, { recursive: true });
    const result = readAssignmentSource(`Assignment file: ${dir}\n`, { harnessDir });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.code).toBe("dispatch.assignment.path");
    expect(result.message).toContain("regular file");
  });

  test("a FIFO target refuses without blocking the hook", () => {
    if (process.platform === "win32") return;
    const dir = join(root, ".mstar", "sdd", "plan-fifo", "assignments");
    mkdirSync(dir, { recursive: true });
    const fifo = join(dir, "pipe.md");
    try {
      execFileSync("mkfifo", [fifo]);
    } catch {
      // no mkfifo on this host — the directory case above covers the guard
      // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
      return;
    }
    // A blocking open would hang here forever; the O_NONBLOCK guard refuses.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    const result = readAssignmentSource(`Assignment file: ${fifo}\n`, { harnessDir });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.message).toContain("regular file");
  });

  test("a pointer line quoted inside ordinary inline prose is inert, not ambiguous", () => {
    const file = homeFile([".mstar", "sdd", "plan-prose", "assignments"]);
    const prose = `please review this note before dispatching\n\nAssignment file: ${file}\n`;
    const result = readAssignmentSource(prose, { harnessDir });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.text).toBe(prose);
    expect(result.path).toBeUndefined();
  });

  test("an inline front-matter document quoting a pointer line in a blockquote is parsed inline", () => {
    const file = homeFile([".mstar", "sdd", "plan-quoted", "assignments"]);
    const quoted = `${FILE_ASSIGNMENT}\n> Assignment file: ${file}\n`;
    const result = readAssignmentSource(quoted, { harnessDir });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("unreachable");
    expect(result.text).toBe(quoted);
    expect(result.path).toBeUndefined();
  });

  test("a pointer as the FIRST non-blank line plus any body refuses as ambiguous", () => {
    const file = homeFile([".mstar", "sdd", "plan-first", "assignments"]);
    const result = readAssignmentSource(`\n\n  Assignment file: ${file}\n\nsome inline body\n`, { harnessDir });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.code).toBe("dispatch.assignment.ambiguous");
  });

  test("a pointer plus a real inline Assignment document refuses as ambiguous", () => {
    const file = homeFile([".mstar", "sdd", "plan-both", "assignments"]);
    const result = readAssignmentSource(`Assignment file: ${file}\n${VALID_ASSIGNMENT}\n`, { harnessDir });
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.code).toBe("dispatch.assignment.ambiguous");
    expect(result.fix).toContain("inert");
  });
});

describe("prototyper non-branch notes-write path", () => {
  test("gitignored control-domain prototyper notes writes omit branch forms while tracked writes stay gated", () => {
    const root = mkdtempSync(join(tmpdir(), "dispatch-proto-notes-"));
    const git = (...args: string[]) =>
      execFileSync("git", args, { cwd: root, stdio: ["ignore", "ignore", "ignore"] });
    try {
      git("init", "-q", "-b", "main");
      git("config", "user.name", "Fixture");
      git("config", "user.email", "fixture@example.invalid");
      writeFileSync(join(root, ".gitignore"), ".mstar/\n");
      git("add", ".gitignore");
      git("commit", "-qm", "fixture");
      const notesDraft = assignment({
        execute_as: "prototyper",
        working_branch: undefined,
        write_domain: "control",
        worktree_path: root,
        control_write_paths: [".mstar/notes/2026-12-21/demo/prototypes/"],
        task_budget: "one round",
        enforcement: "hard",
      });
      expect(validateAssignmentFields(notesDraft).ok).toBe(true);
      expect(composeDispatchGate(notesDraft, { cwd: root }).ok).toBe(true);

      const trackedProto = assignment({
        execute_as: "prototyper",
        working_branch: undefined,
        write_domain: "control",
        worktree_path: root,
        control_write_paths: ["tracked.txt"],
        task_budget: "one round",
        enforcement: "hard",
      });
      expect(composeDispatchGate(trackedProto, { cwd: root }).violations.map((v) => v.code)).toContain(
        "dispatch.control-write.target-committable",
      );

      const workProto = assignment({
        execute_as: "prototyper",
        working_branch: undefined,
        write_domain: "work",
        task_budget: "one round",
      });
      expect(validateAssignmentFields(workProto).violations.map((v) => v.code)).toContain(
        "assignment.field.branch-missing",
      );

      const devControl = assignment({
        execute_as: "fullstack-dev",
        working_branch: undefined,
        write_domain: "control",
        worktree_path: root,
        control_write_paths: [".mstar/notes/2026-12-21/demo/prototypes/"],
        task_budget: "one round",
      });
      const devCodes = validateAssignmentFields(devControl).violations.map((v) => v.code);
      expect(devCodes).toContain("assignment.field.control-write-missing-branch");
      expect(devCodes).toContain("assignment.field.branch-missing");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
