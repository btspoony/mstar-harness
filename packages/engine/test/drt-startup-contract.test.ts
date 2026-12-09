/**
 * Thin direct startup contract — role binding, direct preset, capability
 * closure, bounded unit and escalation for the `drt` entry.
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
  CAPABILITY_TRIGGER_FACTS,
  DIRECT_REQUEST_KINDS,
  DIRECT_STARTUP_EXCLUSIONS,
  ROLE_CAPABILITY_DECLARATIONS,
  resolveDirectRequest,
  resolveAssignmentPreset,
  resolveRoleBinding,
  runBoundedUnit,
  selectCapabilityClosure,
  validateCapabilityDeclarations,
  validateClosure,
  type BoundedUnitRequest,
  type LoadClass,
  type PresetDecision,
  type SelectedCapability,
} from "../src/domains/lint/role-capability-packs.js";
import { LEAD_ROLE_ID, ROLE_MAPPING, SHARED_FAMILIES } from "../src/domains/lint/role-inventory.js";
import { extractFrontmatterAndBody, parseSimpleFrontmatter } from "../src/kernel/document-frontmatter.js";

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
  presetDecision: PresetDecision = "direct",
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

type ExpectedEntry = [target: string, loadClass?: LoadClass, chapter?: string];

function entryKey(entry: SelectedCapability): string {
  return [entry.role_id, entry.load_class, entry.target, entry.chapter ?? ""].join("\u0000");
}

function expectedRows(roleId: string, entries: readonly ExpectedEntry[]): SelectedCapability[] {
  return entries
    .map(([target, loadClass = "task-selected", chapter]) => ({
      role_id: roleId,
      load_class: loadClass,
      target,
      ...(chapter === undefined ? {} : { chapter }),
    }))
    .sort((left, right) => (entryKey(left) < entryKey(right) ? -1 : 1));
}

function actualRows(rows: readonly SelectedCapability[]): SelectedCapability[] {
  return rows
    .map(({ role_id, load_class, target, chapter }) => ({
      role_id,
      load_class,
      target,
      ...(chapter === undefined ? {} : { chapter }),
    }))
    .sort((left, right) => (entryKey(left) < entryKey(right) ? -1 : 1));
}

describe("thin direct protocol", () => {
  test("the direct protocol selects capabilities instead of the lifecycle boot chain", () => {
    const protocol = section(DR_T, "## Direct protocol");
    expect(protocol).toContain("capability declarations");
    expect(protocol).toContain("validate");
    expect(protocol).toContain("drops `mstar-harness-core`");
    for (const excluded of Object.keys(DIRECT_STARTUP_EXCLUSIONS)) {
      expect(protocol).not.toContain(`→ ${excluded}`);
    }
    expect(DR_T).not.toContain("Boot: `mstar-harness-core`");
  });

  test("drt exposes the selector command, its inputs, roots and output", () => {
    expect(DR_T).toContain("mstar roles direct --role <id>|--request-kind <kind>");
    expect(DR_T).toContain("--preset direct|none");
    expect(DR_T).toContain("--facts");
    expect(DR_T).toContain("--host omp|opencode|dsh|cursor|agy|codex");
    expect(DR_T).toContain("--roles-dir`/`--skills-dir` recovery");
    expect(DR_T).toContain("--roles-dir <dir>");
    expect(DR_T).toContain("--skills-dir <dir>");
    expect(DR_T).toContain("loaded entries with chapters, escalation hints and the exit artifact");
    expect(DR_T).toContain("refuses with recovery");
    for (const kind of Object.keys(DIRECT_REQUEST_KINDS)) expect(DR_T).toContain(kind);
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

  test("every direct command entry uses the thin protocol; the standalone pack does not", () => {
    const directCommands = [
      "amazing-audit.md",
      "amazing-test-audit.md",
      "amazing-pr-review.md",
      "amazing-e2e-check.md",
      "codebase-comment-cleanup.md",
      "codebase-arch-governance.md",
      "codebase-skills-improve.md",
    ];
    for (const name of directCommands) {
      const text = readFileSync(join(ROOT, "commands", name), "utf8");
      expect(text).toContain("- Boot: `drt` direct protocol (preset `direct`)");
      expect(text).not.toContain("mstar-harness-core");
      expect(text).not.toContain("`mstar-roles`");
    }
    const standalone = readFileSync(join(ROOT, "commands", "amazing-wish.md"), "utf8");
    expect(standalone).toContain("Closure: `skill=mstar-wish");
    expect(standalone).not.toContain("drt` direct protocol");
  });
});

describe("role binding and request kinds", () => {
  test("an explicit binding wins over conflicting request kinds", () => {
    const resolved = resolveDirectRequest("architect", ["ui"]);
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.roleId).toBe("architect");
    expect(resolved.source).toBe("explicit");
    expect(resolved.triggers).toContain("ui");
  });

  test("generic review selects the direct audit mode and high-risk conditions select ops", () => {
    const review = resolveDirectRequest(undefined, ["review"]);
    expect(review.ok).toBe(true);
    if (!review.ok) return;
    expect(review.roleId).toBe("code-reviewer");
    expect(review.triggers).toContain("review-audit");
    expect(review.triggers).not.toContain("sdd");
    const reviewRows = closure("code-reviewer", review.triggers);
    expect(reviewRows.map((row) => row.target)).toContain("mstar-audit");
    expect(reviewRows.map((row) => row.target)).not.toContain("mstar-sdd");

    for (const kind of ["production-deploy", "destructive-production-change", "no-tested-rollback"]) {
      const resolved = resolveDirectRequest(undefined, [kind]);
      expect(resolved.ok).toBe(true);
      if (!resolved.ok) continue;
      expect(resolved.roleId).toBe("ops-engineer");
      expect(resolved.triggers).toContain("high-risk");
      expect(closure("ops-engineer", resolved.triggers)).toContainEqual({
        role_id: "ops-engineer",
        load_class: "task-selected",
        target: "references/qc-specialist/reviewer-checklist.md",
        chapter: "High-risk ops",
      });
    }
  });

  test("every direct-selected method qualifies core-first startup for direct units", () => {
    const methods = [
      "mstar-audit",
      "mstar-sdd",
      "mstar-conventions",
      "mstar-branch-worktree",
      "mstar-phase-gates",
      "mstar-design-md",
      "mstar-design-system",
      "mstar-use-cli",
      "mstar-artifacts",
      "mstar-review-qc",
      "mstar-e2e",
      "mstar-skill-authoring",
      "mstar-prose",
      "mstar-doc-corpus",
    ];
    for (const skill of methods) {
      const text = readFileSync(join(SKILLS_ROOT, skill, "SKILL.md"), "utf8");
      expect(text).toContain("lead`/`standard` startup");
      expect(text).toContain("`drt` § Direct protocol");
    }
  });

  test("one request kind infers its role and facts", () => {
    for (const [kind, expected] of Object.entries(DIRECT_REQUEST_KINDS)) {
      const resolved = resolveDirectRequest(undefined, [kind]);
      expect(resolved.ok).toBe(true);
      if (!resolved.ok) continue;
      expect(resolved.roleId).toBe(expected.roleId);
      expect(resolved.source).toBe("inferred");
      for (const trigger of expected.triggers) expect(resolved.triggers).toContain(trigger);
    }
  });

  test("conflicting request kinds, unknown kinds and the lead role refuse", () => {
    const ambiguous = resolveDirectRequest(undefined, ["ui", "documentation"]);
    expect(ambiguous.ok).toBe(false);
    if (ambiguous.ok) return;
    expect(ambiguous.refusal.code).toBe("roles.direct.binding.ambiguous");
    expect(ambiguous.refusal.fix).toContain("--role");

    const unknownKind = resolveDirectRequest(undefined, ["marketing"]);
    expect(unknownKind.ok).toBe(false);
    if (unknownKind.ok) return;
    expect(unknownKind.refusal.code).toBe("roles.direct.requestKind.unknown");
    expect(unknownKind.refusal.fix).toContain("documentation");

    const unknownTrigger = resolveDirectRequest("architect", [], ["invented"]);
    expect(unknownTrigger.ok).toBe(false);
    if (unknownTrigger.ok) return;
    expect(unknownTrigger.refusal.code).toBe("roles.direct.trigger.unknown");

    const lead = resolveDirectRequest(LEAD_ROLE_ID);
    expect(lead.ok).toBe(false);
    if (lead.ok) return;
    expect(lead.refusal.code).toBe("roles.direct.lead-role");
    expect(lead.refusal.fix).toContain("pm");

    const missing = resolveDirectRequest(undefined, []);
    expect(missing.ok).toBe(false);
    if (missing.ok) return;
    expect(missing.refusal.code).toBe("roles.direct.binding.missing");
  });

  test("the engine binding still resolves explicit, inferred and unknown names", () => {
    expect(resolveRoleBinding("qc-specialist", { namedRoleIds: ["fullstack-dev"] })).toEqual({
      ok: true,
      roleId: "qc-specialist",
      source: "explicit",
    });
    expect(resolveRoleBinding(undefined, { namedRoleIds: ["architect"] })).toEqual({
      ok: true,
      roleId: "architect",
      source: "inferred",
    });
    const unknown = resolveRoleBinding("architect-2");
    expect(unknown.ok).toBe(false);
    if (unknown.ok) return;
    expect(unknown.refusal.code).toBe("roles.binding.explicit.unknown");
  });
});

describe("dispatched review context", () => {
  test("an Assignment-bound L2 reviewer selects the SDD method under the direct preset", () => {
    const bound = resolveDirectRequest("code-reviewer", [], ["sdd"]);
    expect(bound.ok).toBe(true);
    if (!bound.ok) return;
    expect(bound.source).toBe("explicit");
    const rows = closure("code-reviewer", bound.triggers);
    const loaded = targets(rows);
    expect(loaded).toContain("mstar-sdd");
    expect(loaded).not.toContain("mstar-audit");
    for (const excluded of Object.keys(DIRECT_STARTUP_EXCLUSIONS)) expect(loaded).not.toContain(excluded);
    checked("code-reviewer", rows);
  });

  test("an Assignment-bound QC seat selects its reviewer-owned method", () => {
    const qc = SHARED_FAMILIES.find((family) => family.family === "qc-specialist");
    expect(qc).toBeDefined();
    for (const roleId of qc?.memberIds ?? []) {
      const rows = closure(roleId, ["sdd"]);
      const loaded = targets(rows);
      expect(loaded).toContain("references/qc-specialist/reviewer-workflow.md");
      for (const excluded of Object.keys(DIRECT_STARTUP_EXCLUSIONS)) expect(loaded).not.toContain(excluded);
      checked(roleId, rows);
    }
  });

  test("a dispatched review or QC unit keeps the direct authority boundary", () => {
    const rows = closure("code-reviewer", ["sdd"]);
    for (const intent of ["plan", "iteration", "done", "delivery"] as const) {
      const result = runBoundedUnit(
        "code-reviewer",
        rows,
        { mode: "read-only", intent, taskFacts: { triggers: ["sdd"] }, presetDecision: "direct" },
        { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT },
      );
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.refusal.code).toBe("roles.direct.escalate");
    }
  });

  function assignmentFacts(roleId: string, skillPresets?: string): { roleId: string; skillPresets?: string } {
    const presetLine = skillPresets === undefined ? "" : `skill_presets: ${skillPresets}\n`;
    const raw = `---\nexecute_as: ${roleId}\ndelegation: forbidden\ntask_category: logic\n${presetLine}---\n\nAssignment body\n`;
    const parsed = parseSimpleFrontmatter(extractFrontmatterAndBody(raw).frontmatter);
    const executeAs = parsed.execute_as;
    if (typeof executeAs !== "string") throw new Error("Assignment fixture lost execute_as");
    return typeof parsed.skill_presets === "string"
      ? { roleId: executeAs, skillPresets: parsed.skill_presets }
      : { roleId: executeAs };
  }

  test("an Assignment's Skill presets maps to the selector decision", () => {
    for (const [field, expected] of [["none", "none"], ["standard", "direct"], [undefined, "direct"]] as const) {
      const facts = assignmentFacts("fullstack-dev", field);
      const mapped = resolveAssignmentPreset(facts.roleId, facts.skillPresets);
      expect(mapped).toEqual({ ok: true, preset: expected });
      const loaded = targets(closure(facts.roleId, [], expected));
      expect(loaded).toContain("references/fullstack-dev-shared.md");
      expect(loaded).toContain("references/_shared/leaf-executor-core.md");
      for (const excluded of Object.keys(DIRECT_STARTUP_EXCLUSIONS)) expect(loaded).not.toContain(excluded);
      if (expected === "none") {
        expect(loaded).not.toContain("mstar-coding-behavior");
        expect(loaded).not.toContain("mstar-conventions");
      } else {
        expect(loaded).toContain("mstar-coding-behavior");
        expect(loaded).toContain("mstar-conventions");
      }
    }
  });

  test("the PM baseline stays lead-only and an unknown Assignment token refuses", () => {
    const lead = assignmentFacts(LEAD_ROLE_ID, "standard");
    expect(resolveAssignmentPreset(lead.roleId, lead.skillPresets)).toEqual({ ok: true, preset: "standard" });
    const leaf = assignmentFacts("fullstack-dev", "none");
    const unknown = resolveAssignmentPreset(leaf.roleId, "everything");
    expect(unknown.ok).toBe(false);
    if (unknown.ok) return;
    expect(unknown.refusal.code).toBe("roles.direct.preset.unknown");
    expect(unknown.refusal.fix).toContain("none");
  });
});

describe("direct preset boundary", () => {
  test("the direct preset excludes every lifecycle startup target", () => {
    const allTriggers = Object.keys(CAPABILITY_TRIGGER_FACTS);
    for (const { agentId } of ROLE_MAPPING) {
      if (agentId === LEAD_ROLE_ID) continue;
      const rows = closure(agentId, allTriggers, "direct");
      for (const excluded of Object.keys(DIRECT_STARTUP_EXCLUSIONS)) {
        expect(rows.map((row) => row.target)).not.toContain(excluded);
      }
      checked(agentId, rows);
    }
  });

  test("standard keeps the lifecycle startup targets for lead use", () => {
    const rows = closure("code-reviewer", ["sdd"], "standard");
    const loaded = rows.map((row) => row.target);
    expect(loaded).toContain("mstar-harness-core");
    expect(loaded).toContain("mstar-dispatch-gates");
    expect(loaded).toContain("mstar-host");
    checked("code-reviewer", rows);
  });
});

describe("exact closures per role and task class", () => {
  const leaf = "references/_shared/leaf-executor-core.md";
  const sharedOptional = "references/_shared/leaf-optional-contracts.md";
  const operatingContract = "references/project-manager/operating-contract.md";
  const qcWorkflow = "references/qc-specialist/reviewer-workflow.md";
  const qcChecklist = "references/qc-specialist/reviewer-checklist.md";
  const qcTemplate = "references/qc-specialist/report-template.md";
  const qcLens = "references/qc-specialist/deep-review-lenses.md";

  const cases: Array<{ role: string; triggers: string[]; preset?: PresetDecision; expected: ExpectedEntry[] }> = [
    {
      role: "project-manager",
      triggers: ["route"],
      preset: "standard",
      expected: [
        ["references/project-manager.md", "identity-owned"],
        ["mstar-harness-core", "identity-owned"],
        ["mstar-dispatch-gates"],
        ["mstar-conventions"],
        ["mstar-host"],
        [operatingContract, "task-selected", "Host Dispatch Rule"],
        [operatingContract, "task-selected", "PM Task Board Contract"],
        [operatingContract, "task-selected", "Dispatch preconditions"],
      ],
    },
    {
      role: "project-manager",
      triggers: ["dispatch"],
      preset: "standard",
      expected: [
        ["references/project-manager.md", "identity-owned"],
        ["mstar-harness-core", "identity-owned"],
        ["mstar-dispatch-gates"],
        ["mstar-conventions"],
        ["mstar-host"],
        ["mstar-artifacts"],
        ["references/project-manager/plan-management.md"],
        [operatingContract, "task-selected", "Host Dispatch Rule"],
        [operatingContract, "task-selected", "PM Task Board Contract"],
        [operatingContract, "task-selected", "Dispatch preconditions"],
      ],
    },
    {
      role: "product-manager",
      triggers: [],
      preset: "standard",
      expected: [
        ["references/product-manager.md", "identity-owned"],
        [leaf, "identity-owned"],
        ["mstar-harness-core"],
        ["mstar-dispatch-gates"],
        ["mstar-host"],
        ["mstar-conventions"],
        ["mstar-doc-corpus"],
        ["mstar-artifacts"],
      ],
    },
    {
      role: "architect",
      triggers: ["phase-gate", "ui"],
      preset: "standard",
      expected: [
        ["references/architect.md", "identity-owned"],
        [leaf, "identity-owned"],
        ["mstar-harness-core"],
        ["mstar-dispatch-gates"],
        ["mstar-host"],
        ["mstar-phase-gates"],
        ["mstar-conventions"],
        ["mstar-doc-corpus"],
        ["mstar-artifacts"],
        ["mstar-design-md"],
      ],
    },
    {
      role: "code-reviewer",
      triggers: ["sdd"],
      expected: [
        ["references/code-reviewer.md", "identity-owned"],
        [leaf, "identity-owned"],
        ["mstar-coding-behavior"],
        ["mstar-conventions"],
        ["mstar-sdd"],
      ],
    },
    {
      role: "code-reviewer",
      triggers: ["pr-review"],
      expected: [
        ["references/code-reviewer.md", "identity-owned"],
        [leaf, "identity-owned"],
        ["mstar-coding-behavior"],
        ["mstar-conventions"],
        ["mstar-audit"],
        ["mstar-branch-worktree"],
      ],
    },
    {
      role: "fullstack-dev",
      triggers: ["repo-write", "phase-gate"],
      expected: [
        ["references/fullstack-dev-shared.md", "identity-owned"],
        [leaf, "identity-owned"],
        ["mstar-coding-behavior"],
        ["mstar-conventions"],
        ["mstar-branch-worktree"],
        ["mstar-phase-gates"],
      ],
    },
    {
      role: "fullstack-dev-2",
      triggers: ["ui", "design-system", "cli", "owner-choice"],
      expected: [
        ["references/fullstack-dev-shared.md", "identity-owned"],
        [leaf, "identity-owned"],
        ["mstar-coding-behavior"],
        ["mstar-conventions"],
        ["mstar-design-md"],
        ["mstar-design-system"],
        ["mstar-use-cli"],
        ["mstar-solution-options"],
      ],
    },
    {
      role: "frontend-dev",
      triggers: ["repo-write"],
      expected: [
        ["references/frontend-dev.md", "identity-owned"],
        [leaf, "identity-owned"],
        ["mstar-coding-behavior"],
        ["mstar-conventions"],
        ["mstar-branch-worktree"],
      ],
    },
    {
      role: "qc-specialist",
      triggers: [],
      expected: [
        ["references/qc-specialist-shared.md", "identity-owned"],
        [leaf, "identity-owned"],
        [qcWorkflow, "identity-owned"],
        [qcChecklist, "identity-owned"],
        [qcTemplate, "identity-owned"],
        ["mstar-branch-worktree"],
        ["mstar-artifacts"],
        ["mstar-coding-behavior"],
      ],
    },
    {
      role: "qc-specialist-2",
      triggers: ["deep-lens"],
      expected: [
        ["references/qc-specialist-shared.md", "identity-owned"],
        [leaf, "identity-owned"],
        [qcWorkflow, "identity-owned"],
        [qcChecklist, "identity-owned"],
        [qcTemplate, "identity-owned"],
        ["mstar-branch-worktree"],
        ["mstar-artifacts"],
        ["mstar-coding-behavior"],
        [qcLens],
      ],
    },
    {
      role: "qc-specialist-3",
      triggers: ["paths", "ui"],
      expected: [
        ["references/qc-specialist-shared.md", "identity-owned"],
        [leaf, "identity-owned"],
        [qcWorkflow, "identity-owned"],
        [qcChecklist, "identity-owned"],
        [qcTemplate, "identity-owned"],
        ["mstar-branch-worktree"],
        ["mstar-artifacts"],
        ["mstar-coding-behavior"],
        ["mstar-conventions"],
        ["mstar-design-md"],
      ],
    },
    {
      role: "ops-engineer",
      triggers: ["high-risk"],
      expected: [
        ["references/ops-engineer.md", "identity-owned"],
        [leaf, "identity-owned"],
        ["mstar-coding-behavior"],
        ["mstar-conventions"],
        [qcChecklist, "task-selected", "High-risk ops"],
      ],
    },
    {
      role: "writing-specialist",
      triggers: ["doc-corpus", "cli"],
      expected: [
        ["references/writing-specialist.md", "identity-owned"],
        [leaf, "identity-owned"],
        ["mstar-conventions"],
        ["mstar-doc-corpus"],
        ["mstar-use-cli"],
      ],
    },
    {
      role: "prompt-engineer",
      triggers: ["skill-authoring", "paths"],
      expected: [
        ["references/prompt-engineer.md", "identity-owned"],
        [leaf, "identity-owned"],
        ["mstar-conventions"],
        ["mstar-skill-authoring"],
      ],
    },
  ];

  test("every role's representative task class loads exactly its declared entries and chapters", () => {
    const covered = new Set(cases.map((entry) => entry.role));
    expect([...covered].sort()).toEqual(ROLE_MAPPING.map((row) => row.agentId).sort());
    for (const { role, triggers, preset, expected } of cases) {
      const rows = closure(role, triggers, preset ?? "direct");
      expect(actualRows(rows)).toEqual(expectedRows(role, expected));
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
    expect(actualRows(audit)).toEqual(
      expectedRows("fullstack-dev", [
        ["references/fullstack-dev-shared.md", "identity-owned"],
        [leaf, "identity-owned"],
        [sharedOptional, "task-selected", "Audit mode"],
      ]),
    );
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
      { mode: "read-only", taskFacts: { triggers: ["sdd"] }, presetDecision: "direct" },
      { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT },
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.exit.mode).toBe("read-only");
    expect(result.exit.closure).toEqual(rows);
  });

  test("lifecycle, Done, delivery and iteration work stop and name the lead route", () => {
    const rows = closure("architect", ["phase-gate"], "standard");
    for (const intent of ["plan", "done", "delivery"] as const) {
      const request: BoundedUnitRequest = {
        mode: "writable",
        intent,
        taskFacts: { triggers: ["phase-gate"] },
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
      { mode: "writable", intent: "iteration", taskFacts: { triggers: ["phase-gate"] }, presetDecision: "standard" },
      { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT },
    );
    expect(iteration.ok).toBe(false);
    if (iteration.ok) return;
    expect(iteration.refusal.fix).toContain("/iteration-start");
  });

  test("an unknown mode never grants authority", () => {
    const result = runBoundedUnit(
      "architect",
      closure("architect", ["phase-gate"], "standard"),
      { mode: "admin" as "writable", taskFacts: { triggers: ["phase-gate"] }, presetDecision: "standard" },
      { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.code).toBe("roles.direct.mode");
  });
});
