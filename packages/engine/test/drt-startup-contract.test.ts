/**
 * Thin direct startup contract — role binding, capability closure, bounded
 * unit and escalation for the `drt` entry.
 *
 * Expectations are the canonical role requirements in
 * `skills/mstar-roles/references/`, not a projection of the declaration
 * table; the shipped corpus supplies the targets and chapters.
 *
 * see docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  ROLE_CAPABILITY_DECLARATIONS,
  resolveRoleBinding,
  runBoundedUnit,
  selectCapabilityClosure,
  validateCapabilityDeclarations,
  validateClosure,
  type BoundedUnitRequest,
  type PresetDecision,
  type SelectedCapability,
} from "../src/domains/lint/role-capability-packs.js";
import { LEAD_ROLE_ID, ROLE_MAPPING } from "../src/domains/lint/role-inventory.js";

const ROOT = resolve(import.meta.dir, "../../..");
const SKILLS_ROOT = join(ROOT, "skills");
const ROLES_DIR = join(SKILLS_ROOT, "mstar-roles");

const DR_T = readFileSync(join(SKILLS_ROOT, "drt", "SKILL.md"), "utf8");
const ENTRY = readFileSync(join(SKILLS_ROOT, "mstar-harness-core", "references", "entry-contract.md"), "utf8");

function section(text: string, heading: string): string {
  const start = text.indexOf(heading);
  if (start === -1) return "";
  const rest = text.slice(start + heading.length);
  const end = rest.search(/\n## /);
  return end === -1 ? rest : rest.slice(0, end);
}

function closure(
  roleId: string,
  triggers: string[],
  presetDecision: PresetDecision = "standard",
): SelectedCapability[] {
  const selection = selectCapabilityClosure(roleId, { triggers }, presetDecision);
  if (!selection.ok) throw new Error(`${roleId}: ${selection.refusal.message}`);
  return selection.closure;
}

function targets(rows: readonly SelectedCapability[]): Set<string> {
  return new Set(rows.map((row) => row.target));
}

function checked(roleId: string, rows: readonly SelectedCapability[]): void {
  const result = validateClosure(roleId, rows, { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT });
  expect(result.violations).toEqual([]);
}

describe("thin direct protocol", () => {
  test("the direct protocol selects capabilities instead of the lifecycle boot chain", () => {
    const protocol = section(DR_T, "## Direct protocol");
    expect(protocol).toContain("capability declarations");
    expect(protocol).toContain("validate");
    for (const forbidden of ["mstar-harness-core", "mstar-roles", "mstar-host", "mstar-dispatch-gates"]) {
      expect(protocol).not.toContain(forbidden);
    }
    expect(DR_T).not.toContain("Boot: `mstar-harness-core`");
  });

  test("the entry contract replaces the direct boot chain with the protocol", () => {
    expect(ENTRY).toContain("direct: entry → role binding (an explicit binding wins, otherwise request inference) → capability selection and validation → one bounded unit");
    expect(ENTRY).toContain("A direct startup never loads this reference, `mstar-harness-core`, `mstar-roles` or the host reference");
  });

  test("the coordination entry stays standalone and never routes through a leaf", () => {
    expect(ENTRY).toContain("**`direct · coordination`**");
    expect(ENTRY).toContain("`none` for `direct · coordination`");
    expect(ENTRY).toContain("| `orche` skill, `/orche` (standalone task pack) | `direct · coordination` | `none` |");
    expect(ENTRY).toContain("`orche`, the only registered coordination pack");

    const packs = section(DR_T, "## Standalone packs");
    expect(packs).toContain("orche");
    expect(packs).toContain("never this role loader");
    expect(section(DR_T, "## Direct protocol")).not.toContain("orche");
  });
});

describe("role binding", () => {
  test("an explicit binding wins over conflicting request names", () => {
    expect(resolveRoleBinding("qc-specialist", { namedRoleIds: ["fullstack-dev"] })).toEqual({
      ok: true,
      roleId: "qc-specialist",
      source: "explicit",
    });
  });

  test("an unbound request infers one named role", () => {
    expect(resolveRoleBinding(undefined, { namedRoleIds: ["architect"] })).toEqual({
      ok: true,
      roleId: "architect",
      source: "inferred",
    });
  });

  test("unknown, malformed and ambiguous identities stop with recovery", () => {
    const unknown = resolveRoleBinding("architect-2");
    expect(unknown.ok).toBe(false);
    if (unknown.ok) return;
    expect(unknown.refusal.code).toBe("roles.binding.explicit.unknown");
    expect(unknown.refusal.fix).toContain("architect");

    const ambiguous = resolveRoleBinding(undefined, { namedRoleIds: ["code-reviewer", "frontend-dev"] });
    expect(ambiguous.ok).toBe(false);
    if (ambiguous.ok) return;
    expect(ambiguous.refusal.code).toBe("roles.binding.inferred.ambiguous");
  });
});

describe("complete closures per role and task class", () => {
  const leaf = "references/_shared/leaf-executor-core.md";
  const sharedOptional = "references/_shared/leaf-optional-contracts.md";
  const operatingContract = "references/project-manager/operating-contract.md";
  const qcWorkflow = "references/qc-specialist/reviewer-workflow.md";
  const qcChecklist = "references/qc-specialist/reviewer-checklist.md";
  const qcTemplate = "references/qc-specialist/report-template.md";
  const qcLens = "references/qc-specialist/deep-review-lenses.md";

  const cases: Array<{ role: string; triggers: string[]; preset?: PresetDecision; expected: string[] }> = [
    {
      role: "project-manager",
      triggers: ["route"],
      expected: [
        "references/project-manager.md",
        "mstar-harness-core",
        "mstar-dispatch-gates",
        "mstar-conventions",
        "mstar-host",
        operatingContract,
      ],
    },
    {
      role: "project-manager",
      triggers: ["dispatch"],
      expected: [
        "references/project-manager.md",
        "mstar-harness-core",
        "mstar-dispatch-gates",
        "mstar-conventions",
        "mstar-host",
        "mstar-artifacts",
        "references/project-manager/plan-management.md",
        operatingContract,
      ],
    },
    {
      role: "product-manager",
      triggers: [],
      expected: [
        "references/product-manager.md",
        leaf,
        "mstar-harness-core",
        "mstar-dispatch-gates",
        "mstar-host",
        "mstar-phase-gates",
        "mstar-conventions",
        "mstar-doc-corpus",
        "mstar-artifacts",
      ],
    },
    {
      role: "architect",
      triggers: ["ui"],
      expected: [
        "references/architect.md",
        leaf,
        "mstar-harness-core",
        "mstar-dispatch-gates",
        "mstar-host",
        "mstar-phase-gates",
        "mstar-conventions",
        "mstar-doc-corpus",
        "mstar-artifacts",
        "mstar-design-md",
      ],
    },
    {
      role: "code-reviewer",
      triggers: ["sdd"],
      expected: [
        "references/code-reviewer.md",
        leaf,
        "mstar-harness-core",
        "mstar-dispatch-gates",
        "mstar-host",
        "mstar-coding-behavior",
        "mstar-conventions",
        "mstar-sdd",
      ],
    },
    {
      role: "code-reviewer",
      triggers: ["pr-review"],
      expected: [
        "references/code-reviewer.md",
        leaf,
        "mstar-harness-core",
        "mstar-dispatch-gates",
        "mstar-host",
        "mstar-coding-behavior",
        "mstar-conventions",
        "mstar-audit",
        "mstar-branch-worktree",
      ],
    },
    {
      role: "fullstack-dev",
      triggers: ["repo-write", "phase-gate"],
      expected: [
        "references/fullstack-dev-shared.md",
        leaf,
        "mstar-harness-core",
        "mstar-dispatch-gates",
        "mstar-host",
        "mstar-coding-behavior",
        "mstar-conventions",
        "mstar-branch-worktree",
        "mstar-phase-gates",
      ],
    },
    {
      role: "fullstack-dev-2",
      triggers: ["ui", "design-system", "cli", "owner-choice"],
      expected: [
        "references/fullstack-dev-shared.md",
        leaf,
        "mstar-harness-core",
        "mstar-dispatch-gates",
        "mstar-host",
        "mstar-coding-behavior",
        "mstar-conventions",
        "mstar-design-md",
        "mstar-design-system",
        "mstar-use-cli",
        "mstar-solution-options",
      ],
    },
    {
      role: "frontend-dev",
      triggers: ["repo-write"],
      expected: [
        "references/frontend-dev.md",
        leaf,
        "mstar-harness-core",
        "mstar-dispatch-gates",
        "mstar-host",
        "mstar-coding-behavior",
        "mstar-conventions",
        "mstar-branch-worktree",
      ],
    },
    {
      role: "qc-specialist",
      triggers: [],
      expected: [
        "references/qc-specialist-shared.md",
        leaf,
        qcWorkflow,
        qcChecklist,
        qcTemplate,
        "mstar-harness-core",
        "mstar-dispatch-gates",
        "mstar-host",
        "mstar-branch-worktree",
        "mstar-artifacts",
        "mstar-coding-behavior",
      ],
    },
    {
      role: "qc-specialist-2",
      triggers: ["deep-lens"],
      expected: [
        "references/qc-specialist-shared.md",
        leaf,
        qcWorkflow,
        qcChecklist,
        qcTemplate,
        "mstar-harness-core",
        "mstar-dispatch-gates",
        "mstar-host",
        "mstar-branch-worktree",
        "mstar-artifacts",
        "mstar-coding-behavior",
        qcLens,
      ],
    },
    {
      role: "qc-specialist-3",
      triggers: ["paths", "ui"],
      expected: [
        "references/qc-specialist-shared.md",
        leaf,
        qcWorkflow,
        qcChecklist,
        qcTemplate,
        "mstar-harness-core",
        "mstar-dispatch-gates",
        "mstar-host",
        "mstar-branch-worktree",
        "mstar-artifacts",
        "mstar-coding-behavior",
        "mstar-conventions",
        "mstar-design-md",
      ],
    },
    {
      role: "ops-engineer",
      triggers: ["high-risk"],
      expected: [
        "references/ops-engineer.md",
        leaf,
        "mstar-harness-core",
        "mstar-dispatch-gates",
        "mstar-host",
        "mstar-coding-behavior",
        "mstar-conventions",
        "references/qc-specialist/reviewer-checklist.md",
      ],
    },
    {
      role: "writing-specialist",
      triggers: ["doc-corpus", "cli"],
      expected: [
        "references/writing-specialist.md",
        leaf,
        "mstar-harness-core",
        "mstar-dispatch-gates",
        "mstar-host",
        "mstar-conventions",
        "mstar-doc-corpus",
        "mstar-use-cli",
      ],
    },
    {
      role: "prompt-engineer",
      triggers: ["skill-authoring", "paths"],
      expected: [
        "references/prompt-engineer.md",
        leaf,
        "mstar-harness-core",
        "mstar-dispatch-gates",
        "mstar-host",
        "mstar-conventions",
        "mstar-skill-authoring",
      ],
    },
  ];

  test("every role's representative task class loads exactly its declared closure", () => {
    const covered = new Set(cases.map((entry) => entry.role));
    expect([...covered].sort()).toEqual(ROLE_MAPPING.map((row) => row.agentId).sort());
    for (const { role, triggers, preset, expected } of cases) {
      const rows = closure(role, triggers, preset ?? "standard");
      expect(targets(rows)).toEqual(new Set(expected));
      expect(rows.every((row) => row.load_class !== "escalation-only")).toBe(true);
      checked(role, rows);
    }
  });

  test("a shared chapter is included only for its own action fact", () => {
    const plan = closure("fullstack-dev", ["plan-documentation"]);
    expect(plan).toContainEqual({
      role_id: "fullstack-dev",
      load_class: "task-selected",
      target: sharedOptional,
      chapter: "Plan and documentation",
    });
    expect(targets(plan)).not.toContain(qcLens);
    expect(targets(closure("fullstack-dev", []))).not.toContain(sharedOptional);
  });

  test("none keeps identity and triggered role-owned methods only", () => {
    const audit = closure("fullstack-dev", ["audit-mode"], "none");
    expect(targets(audit)).toEqual(new Set(["references/fullstack-dev-shared.md", leaf, sharedOptional]));
    expect(audit).toContainEqual({
      role_id: "fullstack-dev",
      load_class: "task-selected",
      target: sharedOptional,
      chapter: "Audit mode",
    });
    expect(targets(closure("code-reviewer", ["pr-review"], "none"))).toEqual(
      new Set(["references/code-reviewer.md", leaf]),
    );
  });

  test("an undeclared capability cannot be injected into a closure", () => {
    const rows = closure("code-reviewer", ["sdd"]);
    const injected = validateClosure(
      "code-reviewer",
      [...rows, { role_id: "code-reviewer", load_class: "task-selected", target: "mstar-doc-corpus" }],
      { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT },
    );
    expect(injected.violations.map((v) => v.code)).toContain("roles.closure.target.undeclared");
  });
});

describe("authority, delegation and lifecycle boundary", () => {
  test("declarations cannot widen authority or grant delegation", () => {
    const widened = validateCapabilityDeclarations([
      {
        role_id: "code-reviewer",
        load_class: "task-selected",
        target: "mstar-audit",
        trigger: "review-audit",
        authority: "writable",
      } as never,
    ]);
    expect(widened.violations.map((v) => v.code)).toContain("roles.capability.authority.widen");
    expect(ROLE_CAPABILITY_DECLARATIONS.every((row) => row.delegation === "forbidden")).toBe(true);
  });

  test("a validated closure exits one bounded unit", () => {
    const rows = closure("code-reviewer", ["sdd"]);
    const result = runBoundedUnit(
      "code-reviewer",
      rows,
      { mode: "read-only", taskFacts: { triggers: ["sdd"] }, presetDecision: "standard" },
      { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.exit.mode).toBe("read-only");
    expect(result.exit.closure).toEqual(rows);
  });

  test("lifecycle, Done, delivery and iteration work stop and name the lead route", () => {
    const rows = closure("architect", []);
    for (const intent of ["plan", "done", "delivery"] as const) {
      const request: BoundedUnitRequest = {
        mode: "writable",
        intent,
        taskFacts: {},
        presetDecision: "standard",
      };
      const result = runBoundedUnit("architect", rows, request, {
        rolesDir: ROLES_DIR,
        skillsRoot: SKILLS_ROOT,
      });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.refusal.code).toBe("roles.direct.escalate");
      expect(result.refusal.fix).toContain(LEAD_ROLE_ID);
    }

    const iteration = runBoundedUnit(
      "architect",
      rows,
      { mode: "writable", intent: "iteration", taskFacts: {}, presetDecision: "standard" },
      { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT },
    );
    expect(iteration.ok).toBe(false);
    if (iteration.ok) return;
    expect(iteration.refusal.fix).toContain("/iteration-start");
  });

  test("an unknown mode never grants authority", () => {
    const result = runBoundedUnit(
      "architect",
      closure("architect", []),
      { mode: "admin" as "writable", taskFacts: {}, presetDecision: "standard" },
      { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.code).toBe("roles.direct.mode");
  });
});
