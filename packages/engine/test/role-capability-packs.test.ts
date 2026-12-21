/**
 * Engine role capability packs — canonical declaration schema, closure
 * validation and the direct loader operations.
 *
 * Spec sources:
 * - `docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md`
 *   (load classes, declarations, fail-closed closure, delegation default).
 * - `skills/mstar-roles/SKILL.md` (canonical role ids and family parameters —
 *   every fixture derives its ids from the inventory, never a literal list).
 * - `skills/mstar-harness-core/references/entry-contract.md` (direct Mode /
 *   escalation boundary).
 *
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md
 */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  CAPABILITY_PRESET_RULES,
  CAPABILITY_TRIGGER_FACTS,
  DIRECT_REQUEST_KINDS,
  DIRECT_STARTUP_EXCLUSIONS,
  ROLE_CAPABILITY_DECLARATIONS,
  ROLE_OWNED_PREFIX,
  PRESET_INDEPENDENT_CAPABILITIES,
  TRIGGER_IMPLICATIONS,
  effectiveDirectTriggers,
  resolveAssignmentDispatch,
  resolveDirectRequest,
  resolveRoleBinding,
  runBoundedUnit,
  selectCapabilityClosure,
  validateCapabilityAsset,
  validateCapabilityDeclarations,
  validateClosure,
  type BoundedUnitRequest,
  type BoundedUnitResult,
  type CapabilityDeclaration,
  type RoleBindingFacts,
  type SelectedCapability,
  type TaskFacts,
} from "../src/domains/lint/role-capability-packs.js";
import type { GateResult } from "../src/kernel/core.js";
import { LEAD_ROLE_ID, ROLE_MAPPING, SHARED_FAMILIES } from "../src/domains/lint/role-inventory.js";

/**
 * Locate the read-only skill corpus: `MSTAR_CONTROL_SKILLS` env override →
 * THIS checkout's own `skills/` (upward walk) → `null` when no corpus is
 * available, so corpus tests skip instead of failing on machines without the
 * harness checkout.
 *
 * see packages/engine/test/roles.test.ts resolveCorpusRoot
 */
function resolveCorpusRoot(): string | null {
  const fromEnv = process.env.MSTAR_CONTROL_SKILLS;
  if (fromEnv !== undefined && fromEnv !== "") return fromEnv;
  let dir = import.meta.dir;
  for (;;) {
    const candidate = join(dir, "skills");
    if (existsSync(join(candidate, "mstar-roles", "SKILL.md"))) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

const CORPUS = resolveCorpusRoot();
const SKILLS_ROOT = CORPUS ?? "";
const ROLES_DIR = CORPUS === null ? "" : join(CORPUS, "mstar-roles");
const SHARED_LEAF = "references/_shared/leaf-executor-core.md";

const ROLE_IDS = ROLE_MAPPING.map((row) => row.agentId);

function canonicalReference(roleId: string): string {
  const row = ROLE_MAPPING.find((entry) => entry.agentId === roleId);
  if (row === undefined) throw new Error(`inventory has no reference for ${roleId}`);
  return row.reference;
}

/** Fixture corpus: one role reference plus one skill carrying a shared
 * chapter, enough to exercise path/chapter resolution without touching the
 * shipped corpus.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
function withFixture(dir: (paths: { rolesDir: string; skillsRoot: string }) => void): void {
  const root = mkdtempSync(join(tmpdir(), "mstar-role-packs-"));
  try {
    const rolesDir = join(root, "mstar-roles");
    const skillsRoot = join(root, "skills");
    mkdirSync(join(rolesDir, "references"), { recursive: true });
    writeFileSync(join(rolesDir, "references", "fixture.md"), "# Fixture role\n\n## Scope\n");
    writeFileSync(join(rolesDir, "references", "other.md"), "# Other role\n");
    writeFileSync(join(rolesDir, canonicalReference("code-reviewer")), "# Code reviewer\n");
    mkdirSync(join(skillsRoot, "fixture-skill"), { recursive: true });
    writeFileSync(
      join(skillsRoot, "fixture-skill", "SKILL.md"),
      "# Fixture skill\n\n## Evidence keep/delete rule\n\nBody.\n\n## Other chapter\n\nBody.\n",
    );
    dir({ rolesDir, skillsRoot });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function refusalCodes(result: { violations: readonly { code: string }[] }): string[] {
  return result.violations.map((v) => v.code);
}

function selectedClosure(
  roleId: string,
  triggers: string[],
  presetDecision: "direct" | "none" | "standard" = "standard",
): SelectedCapability[] {
  const selection = selectCapabilityClosure(roleId, { triggers }, presetDecision);
  if (!selection.ok) throw new Error(`${roleId}: ${selection.refusal.message}`);
  return selection.closure;
}

const CODE_REVIEWER_REFERENCE = canonicalReference("code-reviewer");
const identityEntry: SelectedCapability = {
  role_id: "code-reviewer",
  load_class: "identity-owned",
  target: CODE_REVIEWER_REFERENCE,
};
const fullSkillEntry: SelectedCapability = {
  role_id: "code-reviewer",
  load_class: "task-selected",
  target: "fixture-skill",
};
const chapterEntry: SelectedCapability = {
  ...fullSkillEntry,
  chapter: "Evidence keep/delete rule",
};

function declaredFixture(): CapabilityDeclaration[] {
  return [
    { role_id: "code-reviewer", load_class: "identity-owned", target: CODE_REVIEWER_REFERENCE, delegation: "forbidden" },
    {
      role_id: "code-reviewer",
      load_class: "task-selected",
      target: "fixture-skill",
      trigger: "cli",
      delegation: "forbidden",
    },
    {
      role_id: "code-reviewer",
      load_class: "task-selected",
      target: "fixture-skill",
      chapter: "Evidence keep/delete rule",
      trigger: "sdd",
      delegation: "forbidden",
    },
    { role_id: "frontend-dev", load_class: "identity-owned", target: "references/other.md", delegation: "forbidden" },
    { role_id: "code-reviewer", load_class: "escalation-only", target: `role:${LEAD_ROLE_ID}`, delegation: "forbidden" },
  ];
}

describe("canonical inventory and declarations", () => {
  test.skipIf(CORPUS === null)("every canonical role selects and validates its identity closure", () => {
    for (const roleId of ROLE_IDS) {
      const selection = selectCapabilityClosure(roleId);
      if (!selection.ok) throw new Error(`${roleId}: ${selection.refusal.message}`);
      const targets = selection.closure.map((row) => row.target);
      expect(targets).toContain(canonicalReference(roleId));
      if (roleId !== LEAD_ROLE_ID) {
        expect(targets).toContain(SHARED_LEAF);
        expect(selection.escalations.map((row) => row.target)).toContain(`role:${LEAD_ROLE_ID}`);
      }
      const checked = validateClosure(roleId, selection.closure, {
        rolesDir: ROLES_DIR,
        skillsRoot: SKILLS_ROOT,
      });
      expect(refusalCodes(checked)).toEqual([]);
    }
  });

  test.skipIf(CORPUS === null)("canonical declarations resolve against the shipped corpus", () => {
    const result = validateCapabilityDeclarations(ROLE_CAPABILITY_DECLARATIONS, {
      rolesDir: ROLES_DIR,
      skillsRoot: SKILLS_ROOT,
    });
    expect(refusalCodes(result)).toEqual([]);
  });

  test("the shipped capability asset matches the engine source of truth", () => {
    const asset = JSON.parse(
      readFileSync(join(ROLES_DIR, "references", "capability-declarations.json"), "utf8"),
    ) as {
      declarations: CapabilityDeclaration[];
      triggers: Record<string, string>;
      requestKinds: Record<string, unknown>;
      directExclusions: string[];
      presetRules: unknown;
      roleOwnedPrefix: string;
      triggerImplications: unknown;
      presetIndependent: unknown;
    };
    expect(asset.declarations).toEqual(ROLE_CAPABILITY_DECLARATIONS);
    expect(asset.triggers).toEqual(CAPABILITY_TRIGGER_FACTS);
    expect(asset.requestKinds).toEqual(DIRECT_REQUEST_KINDS);
    expect(asset.directExclusions).toEqual(Object.keys(DIRECT_STARTUP_EXCLUSIONS));
    expect(asset.presetRules).toEqual(CAPABILITY_PRESET_RULES);
    expect(asset.roleOwnedPrefix).toBe(ROLE_OWNED_PREFIX);
    expect(asset.triggerImplications).toEqual(TRIGGER_IMPLICATIONS);
    expect(asset.presetIndependent).toEqual(PRESET_INDEPENDENT_CAPABILITIES);
  });

  test("asset comparison ignores object key order but keeps array order", () => {
    const asset = JSON.parse(
      readFileSync(join(ROLES_DIR, "references", "capability-declarations.json"), "utf8"),
    ) as Record<string, unknown> & {
      declarations: unknown[];
      triggerImplications: Record<string, unknown>;
    };
    const reordered = {
      ...asset,
      triggerImplications: Object.fromEntries(Object.entries(asset.triggerImplications).reverse()),
    };
    expect(refusalCodes(validateCapabilityAsset(reordered, { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT }))).toEqual([]);

    const reorderedArray = { ...asset, declarations: [...asset.declarations].reverse() };
    expect(
      refusalCodes(validateCapabilityAsset(reorderedArray, { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT })),
    ).toContain("roles.capability.asset.stale");
  });

  test("inherited names are not accepted as trigger or request-kind facts", () => {
    const trigger = resolveDirectRequest("code-reviewer", [], ["toString"]);
    expect(trigger.ok).toBe(false);
    if (!trigger.ok) expect(trigger.refusal.code).toBe("roles.direct.trigger.unknown");

    const kind = resolveDirectRequest(undefined, ["constructor"]);
    expect(kind.ok).toBe(false);
    if (!kind.ok) expect(kind.refusal.code).toBe("roles.direct.requestKind.unknown");
  });

  test("every task-selected declaration names a documented observable trigger", () => {
    const triggers = new Set(Object.keys(CAPABILITY_TRIGGER_FACTS));
    const taskRows = ROLE_CAPABILITY_DECLARATIONS.filter((row) => row.load_class === "task-selected");
    expect(taskRows.length).toBeGreaterThan(0);
    for (const row of taskRows) {
      expect(typeof row.trigger).toBe("string");
      expect(triggers.has(row.trigger as string)).toBe(true);
    }
  });

  test("code-reviewer Mode A loads the SDD review method and never the audit method", () => {
    const targets = selectedClosure("code-reviewer", ["standard", "sdd"]).map((row) => row.target);
    expect(targets).toContain("references/code-reviewer.md");
    expect(targets).toContain("references/_shared/leaf-executor-core.md");
    expect(targets).toContain("mstar-sdd");
    expect(targets).toContain("mstar-coding-behavior");
    expect(targets).not.toContain("mstar-audit");
    expect(targets).not.toContain("mstar-branch-worktree");
  });

  test("code-reviewer Mode B loads the audit method without the PR-review branch contract", () => {
    const targets = selectedClosure("code-reviewer", ["standard", "review-audit"]).map((row) => row.target);
    expect(targets).toContain("mstar-audit");
    expect(targets).not.toContain("mstar-sdd");
    expect(targets).not.toContain("mstar-branch-worktree");
  });

  test.skipIf(CORPUS === null)("code-reviewer Mode C loads the audit skill and its PR-review branch contract", () => {
    const closure = selectedClosure("code-reviewer", ["pr-review"]);
    const targets = closure.map((row) => row.target);
    expect(targets).toContain("mstar-audit");
    expect(targets).toContain("mstar-branch-worktree");
    expect(targets).not.toContain("mstar-sdd");
    expect(
      refusalCodes(validateClosure("code-reviewer", closure, { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT })),
    ).toEqual([]);
  });

  test("PM route selection already loads the dispatch preconditions chapter", () => {
    const closure = selectedClosure("project-manager", ["route"]);
    const targets = closure.map((row) => row.target);
    expect(targets).toContain("mstar-dispatch-gates");
    expect(closure).toContainEqual({
      role_id: "project-manager",
      load_class: "task-selected",
      target: "references/project-manager/operating-contract.md",
      chapter: "Dispatch preconditions",
    });
    expect(targets).not.toContain("references/project-manager/plan-management.md");
    expect(targets).not.toContain("mstar-artifacts");
    expect(targets).not.toContain("mstar-sdd");
  });

  test("preparing a standalone outcome loads verification framing without starting an iteration", () => {
    const standalone = selectedClosure("project-manager", ["prepare"]);
    const targets = standalone.map((row) => row.target);
    expect(targets).toContain("mstar-phase-gates");
    expect(targets).toContain("mstar-prepare");
    expect(standalone.map((row) => row.chapter)).toContain("Verification framing");
    expect(targets).not.toContain("mstar-iteration");
    expect(selectedClosure("project-manager", ["iteration", "prepare"]).map((row) => row.target)).toContain("mstar-prepare");
    for (const trigger of ["iteration", "phase-gate", "dispatch", "acceptance"]) {
      expect(selectedClosure("project-manager", [trigger]).map((row) => row.target)).not.toContain("mstar-prepare");
    }
  });

  test("PM first dispatch implies the route boundary and its dispatch contracts", () => {
    const closure = selectedClosure("project-manager", ["dispatch"]);
    const targets = closure.map((row) => row.target);
    expect(targets).toContain("references/project-manager/plan-management.md");
    expect(targets).toContain("mstar-artifacts");
    expect(closure).toContainEqual({
      role_id: "project-manager",
      load_class: "task-selected",
      target: "references/project-manager/operating-contract.md",
      chapter: "Dispatch preconditions",
    });
    expect(closure).toContainEqual({
      role_id: "project-manager",
      load_class: "task-selected",
      target: "references/project-manager/operating-contract.md",
      chapter: "Host Dispatch Rule",
    });
    expect(targets).not.toContain("mstar-sdd");
  });

  test("dev capabilities follow their trigger facts and stay absent otherwise", () => {
    const base = selectedClosure("fullstack-dev", ["standard"]).map((row) => row.target);
    expect(base).toContain("references/fullstack-dev-shared.md");
    expect(base).toContain("references/_shared/leaf-executor-core.md");
    expect(base).toContain("mstar-coding-behavior");
    expect(base).not.toContain("mstar-branch-worktree");
    expect(base).not.toContain("mstar-design-md");
    expect(base).not.toContain("mstar-phase-gates");
    expect(base).not.toContain("mstar-use-cli");
    expect(base).not.toContain("mstar-verification");

    const writable = selectedClosure("fullstack-dev", ["standard", "repo-write", "ui", "phase-gate", "cli"]).map(
      (row) => row.target,
    );
    expect(writable).toContain("mstar-branch-worktree");
    expect(writable).toContain("mstar-design-md");
    expect(writable).toContain("mstar-phase-gates");
    expect(writable).toContain("mstar-use-cli");
  });

  test("QC identity reads load with the role while optional lenses need their trigger", () => {
    const base = selectedClosure("qc-specialist", ["standard"]).map((row) => row.target);
    expect(base).toContain("references/qc-specialist/reviewer-workflow.md");
    expect(base).toContain("references/qc-specialist/reviewer-checklist.md");
    expect(base).toContain("references/qc-specialist/report-template.md");
    expect(base).toContain("mstar-artifacts");
    expect(base).not.toContain("references/qc-specialist/deep-review-lenses.md");
    expect(base).not.toContain("mstar-design-md");

    const deep = selectedClosure("qc-specialist", ["standard", "deep-lens", "ui"]).map((row) => row.target);
    expect(deep).toContain("references/qc-specialist/deep-review-lenses.md");
    expect(deep).toContain("mstar-design-md");
  });

  test("ops E2E and writing prose stay unselected without their own facts", () => {
    const ops = selectedClosure("ops-engineer", []).map((row) => row.target);
    expect(ops).not.toContain("mstar-e2e");
    expect(ops).toContain("mstar-coding-behavior");

    const opsE2e = selectedClosure("ops-engineer", ["e2e"]).map((row) => row.target);
    expect(opsE2e).toContain("mstar-e2e");
    expect(opsE2e).toContain("mstar-verification");
    expect(selectedClosure("ops-engineer", ["e2e"], "none").map((row) => row.target)).not.toContain("mstar-verification");

    const writing = selectedClosure("writing-specialist", []).map((row) => row.target);
    expect(writing).not.toContain("mstar-prose");
    expect(writing).not.toContain("mstar-doc-corpus");
    expect(writing).not.toContain("mstar-use-cli");

    const documentation = selectedClosure("writing-specialist", ["doc-corpus", "cli"]).map((row) => row.target);
    expect(documentation).toContain("mstar-doc-corpus");
    expect(documentation).toContain("mstar-use-cli");
  });

  test("prose request kind selects writing-specialist and its prose capability", () => {
    const resolved = resolveDirectRequest(undefined, ["prose"]);
    expect(resolved.ok).toBe(true);
    if (!resolved.ok) return;
    expect(resolved.roleId).toBe("writing-specialist");
    expect(resolved.triggers).toContain("prose");

    const closure = selectedClosure("writing-specialist", ["prose"]).map((row) => row.target);
    expect(closure).toContain("mstar-prose");
    expect(closure).not.toContain("mstar-doc-corpus");
  });

  test("code-reviewer loads prose only when the prose fact is present", () => {
    const audit = selectedClosure("code-reviewer", ["review-audit"]).map((row) => row.target);
    expect(audit).toContain("mstar-audit");
    expect(audit).not.toContain("mstar-prose");

    const prose = selectedClosure("code-reviewer", ["review-audit", "prose"]).map((row) => row.target);
    expect(prose).toContain("mstar-prose");
  });

  test("the standard preset is selected without a standard trigger token", () => {
    const implicit = selectedClosure("architect", []).map((row) => row.target);
    expect(implicit).toContain("mstar-harness-core");
    expect(implicit).toContain("mstar-dispatch-gates");
    expect(implicit).toContain("mstar-host");
    expect(implicit).not.toContain("mstar-phase-gates");
    expect(implicit).toContain("mstar-doc-corpus");
    expect(implicit).not.toContain("mstar-branch-worktree");

    const none = selectedClosure("architect", [], "none").map((row) => row.target);
    expect(none).not.toContain("mstar-harness-core");
    expect(none).not.toContain("mstar-doc-corpus");
    expect(none).toContain("references/architect.md");
  });

  test("UI planning selects design guidance without an implementation fact", () => {
    for (const roleId of ["architect"] as const) {
      const targets = selectedClosure(roleId, ["ui"]).map((row) => row.target);
      expect(targets).toContain("mstar-design-md");
    }
  });

  test("ops high-risk controls load for unmarked high-risk work and under none", () => {
    const checklist = {
      role_id: "ops-engineer",
      load_class: "task-selected" as const,
      target: "references/qc-specialist/reviewer-checklist.md",
      chapter: "High-risk ops",
    };
    const unmarked = selectedClosure("ops-engineer", ["high-risk"]);
    expect(unmarked).toContainEqual(checklist);
    expect(selectedClosure("ops-engineer", [])).not.toContainEqual(checklist);

    const identityOnly = selectedClosure("ops-engineer", ["high-risk"], "none");
    expect(identityOnly).toContainEqual(checklist);
    expect(identityOnly.map((row) => row.target)).not.toContain("mstar-coding-behavior");
  });

  test("assigned review contracts stay selected under none while topic presets drop", () => {
    const audit = selectedClosure("fullstack-dev", ["audit-mode", "repo-write"], "none");
    expect(audit).toContainEqual({
      role_id: "fullstack-dev",
      load_class: "task-selected",
      target: "references/_shared/leaf-optional-contracts.md",
      chapter: "Audit mode",
    });
    const auditTargets = audit.map((row) => row.target);
    expect(auditTargets).not.toContain("mstar-branch-worktree");
    expect(auditTargets).toContain("references/fullstack-dev-shared.md");

    const plan = selectedClosure("writing-specialist", ["plan-documentation"], "none");
    expect(plan).toContainEqual({
      role_id: "writing-specialist",
      load_class: "task-selected",
      target: "references/_shared/leaf-optional-contracts.md",
      chapter: "Plan and documentation",
    });

    const lens = selectedClosure("qc-specialist", ["deep-lens"], "none");
    expect(lens.map((row) => row.target)).toContain("references/qc-specialist/deep-review-lenses.md");
  });

  test("prompt-engineer selects authoring and conventions on their own facts", () => {
    const authoring = selectedClosure("prompt-engineer", ["skill-authoring"]).map((row) => row.target);
    expect(authoring).toContain("mstar-skill-authoring");

    const paths = selectedClosure("prompt-engineer", ["paths"]).map((row) => row.target);
    expect(paths).toContain("mstar-conventions");
    expect(paths).not.toContain("mstar-phase-gates");

    const harnessText = selectedClosure("prompt-engineer", ["harness-text"]).map((row) => row.target);
    expect(harnessText).toContain("mstar-phase-gates");
    expect(harnessText).not.toContain("mstar-conventions");

    // see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md — the phase gates are lead-only: a direct unit keeps the harness-text methods but never the lifecycle gate, and `none` drops it as an optional topic as well.
    const direct = selectedClosure("prompt-engineer", ["harness-text"], "direct").map((row) => row.target);
    expect(direct).toContain("mstar-artifacts");
    expect(direct).not.toContain("mstar-phase-gates");
    expect(selectedClosure("prompt-engineer", ["harness-text"], "none").map((row) => row.target)).not.toContain(
      "mstar-phase-gates",
    );
  });

  test.skipIf(CORPUS === null)("the advice contract is task-selected by the owner-choice action, never identity", () => {
    const proposing = [
      "project-manager",
      "prototyper",
      "architect",
      "fullstack-dev",
      "fullstack-dev-2",
      "frontend-dev",
      "ops-engineer",
    ] as const;
    for (const roleId of proposing) {
      expect(selectedClosure(roleId, []).map((row) => row.target)).not.toContain("mstar-solution-options");

      const advice = selectedClosure(roleId, ["owner-choice"]);
      expect(advice.map((row) => row.target)).toContain("mstar-solution-options");
      expect(advice.map((row) => row.target)).not.toContain("mstar-phase-gates");
      expect(
        refusalCodes(validateClosure(roleId, advice, { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT })),
      ).toEqual([]);

      expect(selectedClosure(roleId, ["owner-choice"], "none").map((row) => row.target)).toContain(
        "mstar-solution-options",
      );
    }

    const reviewer = selectedClosure("code-reviewer", ["owner-choice"]);
    expect(reviewer.map((row) => row.target)).not.toContain("mstar-solution-options");
    const undeclared = validateClosure(
      "code-reviewer",
      [
        ...reviewer,
        { role_id: "code-reviewer", load_class: "task-selected", target: "mstar-solution-options" },
      ],
      { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT },
    );
    expect(refusalCodes(undeclared)).toContain("roles.closure.target.undeclared");
  });

  test.skipIf(CORPUS === null)("the feedback export is selected by its request fact and refused to read-only seats", () => {
    expect(selectedClosure("fullstack-dev", []).map((row) => row.target)).not.toContain("mstar-feedback");
    expect(selectedClosure("fullstack-dev", ["standard"]).map((row) => row.target)).not.toContain("mstar-feedback");

    const exported = selectedClosure("fullstack-dev", ["feedback-export"], "direct");
    expect(exported.map((row) => row.target)).toContain("mstar-feedback");
    expect(
      refusalCodes(validateClosure("fullstack-dev", exported, { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT })),
    ).toEqual([]);
    expect(selectedClosure("fullstack-dev", ["feedback-export"], "none").map((row) => row.target)).not.toContain(
      "mstar-feedback",
    );

    const lead = selectedClosure("project-manager", ["feedback-export"], "standard");
    expect(lead.map((row) => row.target)).toContain("mstar-feedback");
    expect(refusalCodes(validateClosure("project-manager", lead, { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT }))).toEqual(
      [],
    );

    const qcFamily = SHARED_FAMILIES.find((family) => family.family === "qc-specialist")?.memberIds ?? [];
    for (const roleId of ["code-reviewer", "verifier", ...qcFamily]) {
      expect(selectedClosure(roleId, ["feedback-export"]).map((row) => row.target)).not.toContain("mstar-feedback");
    }
    const injected = validateClosure(
      "code-reviewer",
      [
        ...selectedClosure("code-reviewer", []),
        { role_id: "code-reviewer", load_class: "task-selected", target: "mstar-feedback" },
      ],
      { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT },
    );
    expect(refusalCodes(injected)).toContain("roles.closure.target.undeclared");

    const bare = resolveDirectRequest(undefined, ["feedback-export"]);
    expect(bare.ok).toBe(true);
    if (!bare.ok) return;
    expect(bare.roleId).toBe("writing-specialist");
    expect(bare.triggers).toContain("feedback-export");
    expect(selectedClosure(bare.roleId, bare.triggers, "direct").map((row) => row.target)).toContain("mstar-feedback");
  });

  test.skipIf(CORPUS === null)("the advice contract's required path directs no lifecycle or conventions load", () => {
    const body = readFileSync(join(SKILLS_ROOT, "mstar-solution-options", "SKILL.md"), "utf8");
    const requiredPath = body.split("## References")[0];
    expect(requiredPath).toContain("agent-oriented size");
    expect(requiredPath).not.toContain("mstar-conventions");
    expect(requiredPath).not.toContain("mstar-harness-core");
  });

  test.skipIf(CORPUS === null)("ops implementation choices select the advice contract", () => {
    expect(selectedClosure("ops-engineer", []).map((row) => row.target)).not.toContain("mstar-solution-options");

    const advice = selectedClosure("ops-engineer", ["owner-choice"]);
    expect(advice.map((row) => row.target)).toContain("mstar-solution-options");
    expect(
      refusalCodes(validateClosure("ops-engineer", advice, { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT })),
    ).toEqual([]);

    expect(selectedClosure("ops-engineer", ["owner-choice"], "none").map((row) => row.target)).toContain(
      "mstar-solution-options",
    );
  });

  test("the none preset drops review topic presets while identity stays", () => {
    const closure = selectedClosure("code-reviewer", ["standard", "review-audit", "pr-review"], "none");
    expect(closure.every((row) => row.load_class === "identity-owned")).toBe(true);
    const targets = closure.map((row) => row.target);
    expect(targets).toContain("references/code-reviewer.md");
    expect(targets).not.toContain("mstar-audit");
    expect(targets).not.toContain("references/_shared/leaf-optional-contracts.md");
  });

  test("shared leaf invariants always load while optional contracts need their trigger", () => {
    const roleId = "fullstack-dev";
    const base = selectCapabilityClosure(roleId, {}, "standard");
    if (!base.ok) throw new Error(base.refusal.message);
    const targets = base.closure.map((row) => row.target);
    expect(targets).toContain("references/_shared/leaf-executor-core.md");
    expect(targets).not.toContain("references/_shared/leaf-optional-contracts.md");

    const plan = selectCapabilityClosure(roleId, { triggers: ["plan-documentation"] }, "standard");
    if (!plan.ok) throw new Error(plan.refusal.message);
    expect(plan.closure).toContainEqual({
      role_id: roleId,
      load_class: "task-selected",
      target: "references/_shared/leaf-optional-contracts.md",
      chapter: "Plan and documentation",
    });
    expect(plan.closure.some((row) => row.chapter === "Audit mode")).toBe(false);

    const none = selectCapabilityClosure(roleId, { triggers: ["plan-documentation", "audit-mode"] }, "none");
    if (!none.ok) throw new Error(none.refusal.message);
    expect(none.closure).toContainEqual({
      role_id: roleId,
      load_class: "task-selected",
      target: "references/_shared/leaf-optional-contracts.md",
      chapter: "Plan and documentation",
    });
    expect(none.closure).toContainEqual({
      role_id: roleId,
      load_class: "task-selected",
      target: "references/_shared/leaf-optional-contracts.md",
      chapter: "Audit mode",
    });
    expect(none.closure.map((row) => row.target)).not.toContain("mstar-harness-core");
    expect(none.closure.map((row) => row.target)).not.toContain("mstar-coding-behavior");
  });

  test.skipIf(CORPUS === null)("a declared cross-role chapter is the only legal way to load another role's reference", () => {
    const highRisk = {
      role_id: "ops-engineer",
      load_class: "task-selected" as const,
      target: "references/qc-specialist/reviewer-checklist.md",
      chapter: "High-risk ops",
    };
    const selection = selectCapabilityClosure("ops-engineer", { triggers: ["high-risk"] }, "standard");
    if (!selection.ok) throw new Error(selection.refusal.message);
    expect(selection.closure).toContainEqual(highRisk);
    const checked = validateClosure("ops-engineer", selection.closure, {
      rolesDir: ROLES_DIR,
      skillsRoot: SKILLS_ROOT,
    });
    expect(refusalCodes(checked)).toEqual([]);

    const qcDeclarations = ROLE_CAPABILITY_DECLARATIONS.filter((row) => row.role_id === "qc-specialist");
    const reviewerLoad = validateClosure("ops-engineer", [highRisk], { declarations: qcDeclarations });
    expect(refusalCodes(reviewerLoad)).toContain("roles.closure.target.undeclared");
  });
});

describe("declaration schema", () => {
  const base: CapabilityDeclaration = {
    role_id: "code-reviewer",
    load_class: "identity-owned",
    target: canonicalReference("code-reviewer"),
    delegation: "forbidden",
  };

  test("unknown fields and authority-widening fields fail closed", () => {
    const unknownField = validateCapabilityDeclarations([{ ...base, note: "x" } as CapabilityDeclaration]);
    expect(refusalCodes(unknownField)).toContain("roles.capability.field.unknown");

    const widening = validateCapabilityDeclarations([{ ...base, authority: "writable" } as unknown as CapabilityDeclaration]);
    expect(refusalCodes(widening)).toContain("roles.capability.authority.widen");
    expect(refusalCodes(widening)).not.toContain("roles.capability.field.unknown");
  });

  test("unknown role ids, unknown load classes and missing targets fail closed", () => {
    const unknownRole = validateCapabilityDeclarations([{ ...base, role_id: "architect-2" }]);
    expect(refusalCodes(unknownRole)).toContain("roles.capability.role.unknown");

    const badClass = validateCapabilityDeclarations([
      { ...base, load_class: "always" as CapabilityDeclaration["load_class"] },
    ]);
    expect(refusalCodes(badClass)).toContain("roles.capability.loadClass");

    const missingTarget = validateCapabilityDeclarations([{ ...base, target: "" }]);
    expect(refusalCodes(missingTarget)).toContain("roles.capability.target.missing");
  });

  test("task-selected declarations need an observable trigger; duplicate targets fail", () => {
    const noTrigger = validateCapabilityDeclarations([
      { ...base, load_class: "task-selected", target: "mstar-fixture" },
    ]);
    expect(refusalCodes(noTrigger)).toContain("roles.capability.trigger.missing");

    const duplicated = validateCapabilityDeclarations([base, { ...base }]);
    expect(refusalCodes(duplicated)).toContain("roles.capability.duplicate");
  });

  test("one target declared under two load classes is a duplicate, not a load-class mismatch", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const chapter = "Evidence keep/delete rule";
      const declarations: CapabilityDeclaration[] = [
        base,
        { role_id: "code-reviewer", load_class: "identity-owned", target: "fixture-skill", chapter, delegation: "forbidden" },
        { role_id: "code-reviewer", load_class: "task-selected", target: "fixture-skill", chapter, trigger: "cli" },
      ];
      expect(refusalCodes(validateCapabilityDeclarations(declarations, { rolesDir, skillsRoot }))).toContain(
        "roles.capability.duplicate",
      );

      const result = validateClosure(
        "code-reviewer",
        [
          { role_id: "code-reviewer", load_class: "identity-owned", target: canonicalReference("code-reviewer") },
          { role_id: "code-reviewer", load_class: "identity-owned", target: "fixture-skill", chapter },
          { role_id: "code-reviewer", load_class: "task-selected", target: "fixture-skill", chapter },
        ],
        { rolesDir, skillsRoot, declarations },
      );
      const codes = refusalCodes(result);
      expect(codes).toContain("roles.capability.duplicate");
      expect(codes).not.toContain("roles.closure.loadClass.mismatch");
    });
  });

  test("an invalid delegation policy fails closed", () => {
    const result = validateCapabilityDeclarations([
      { ...base, delegation: "allowed" as CapabilityDeclaration["delegation"] },
    ]);
    expect(refusalCodes(result)).toContain("roles.capability.delegation");
  });

  test("unknown targets and chapters resolve against disk when a corpus is supplied", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const options = { rolesDir, skillsRoot };
      const unknownTarget = validateCapabilityDeclarations(
        [{ ...base, load_class: "task-selected", target: "missing-skill", trigger: "cli" }],
        options,
      );
      expect(refusalCodes(unknownTarget)).toContain("roles.capability.target.unknown");

      const accepted = validateCapabilityDeclarations(
        [
          {
            ...base,
            load_class: "task-selected",
            target: "fixture-skill",
            chapter: "Evidence keep/delete rule",
            trigger: "cli",
          },
        ],
        options,
      );
      expect(refusalCodes(accepted)).toEqual([]);

      const unknownChapter = validateCapabilityDeclarations(
        [
          {
            ...base,
            load_class: "task-selected",
            target: "fixture-skill",
            chapter: "Retired chapter",
            trigger: "cli",
          },
        ],
        options,
      );
      expect(refusalCodes(unknownChapter)).toContain("roles.capability.chapter.missing");
    });
  });

  test("a file target or chapter never passes as verified without its root", () => {
    const unverifiable: CapabilityDeclaration = {
      ...base,
      load_class: "task-selected",
      target: "nonexistent-skill",
      chapter: "missing",
      trigger: "cli",
    };
    const rootless = validateCapabilityDeclarations([unverifiable]);
    expect(rootless.ok).toBe(false);
    expect(refusalCodes(rootless)).toContain("roles.corpus.incomplete");
    expect(refusalCodes(rootless)).not.toContain("roles.capability.target.unknown");

    withFixture(({ rolesDir, skillsRoot }) => {
      expect(refusalCodes(validateCapabilityDeclarations([unverifiable], { rolesDir, skillsRoot }))).toContain(
        "roles.capability.target.unknown",
      );
      expect(refusalCodes(validateCapabilityDeclarations([{ ...base, target: "references/fixture.md" }], { rolesDir })))
        .not.toContain("roles.corpus.incomplete");
      expect(refusalCodes(validateCapabilityDeclarations([{ ...base, target: "fixture-skill" }], { rolesDir })))
        .toContain("roles.corpus.incomplete");
    });
  });

  test("a chaptered canonical identity declaration is rejected", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const chaptered: CapabilityDeclaration = {
        role_id: "code-reviewer",
        load_class: "identity-owned",
        target: CODE_REVIEWER_REFERENCE,
        chapter: "Code reviewer",
        delegation: "forbidden",
      };
      const result = validateCapabilityDeclarations([chaptered], { rolesDir, skillsRoot });
      expect(refusalCodes(result)).toContain("roles.capability.identity.chaptered");

      const selection = selectCapabilityClosure("code-reviewer", {}, "none", [chaptered]);
      expect(selection.ok).toBe(false);
      if (selection.ok) return;
      expect(selection.refusal.code).toBe("roles.capability.identity.chaptered");
    });
  });

  test("a malformed target produces a refusal, never a throw", () => {
    const omitted = validateCapabilityDeclarations([
      { role_id: "code-reviewer", load_class: "identity-owned" } as CapabilityDeclaration,
    ]);
    expect(refusalCodes(omitted)).toContain("roles.capability.target.missing");

    const nonString = validateCapabilityDeclarations([
      { role_id: "code-reviewer", load_class: "identity-owned", target: 42 } as unknown as CapabilityDeclaration,
    ]);
    expect(refusalCodes(nonString)).toContain("roles.capability.target.missing");

    const cyclicInput = validateCapabilityDeclarations([
      { role_id: "fullstack-dev", load_class: "identity-owned", target: "role:frontend-dev" },
      { role_id: "frontend-dev", load_class: "identity-owned", target: 7 } as unknown as CapabilityDeclaration,
    ]);
    expect(refusalCodes(cyclicInput)).toContain("roles.capability.target.missing");
  });

  test("a non-string chapter refuses structurally and never throws under corpus roots", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      for (const chapter of [42, null, { toString: null }]) {
        const declaration = {
          ...base,
          load_class: "task-selected",
          target: "fixture-skill",
          chapter,
          trigger: "cli",
        } as unknown as CapabilityDeclaration;

        const rootless = validateCapabilityDeclarations([declaration]);
        expect(refusalCodes(rootless)).toContain("roles.capability.chapter.type");

        const rooted = validateCapabilityDeclarations([declaration], { rolesDir, skillsRoot });
        expect(refusalCodes(rooted)).toContain("roles.capability.chapter.type");
        expect(rooted.ok).toBe(false);
      }

      const asset = JSON.parse(
        readFileSync(join(ROLES_DIR, "references", "capability-declarations.json"), "utf8"),
      ) as { declarations: Array<Record<string, unknown>> };
      const checklist = asset.declarations.find((row) => row["target"] === "references/qc-specialist/reviewer-checklist.md");
      expect(checklist).toBeDefined();
      if (checklist !== undefined) checklist["chapter"] = { toString: null };
      const assetResult = validateCapabilityAsset(asset, { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT });
      expect(refusalCodes(assetResult)).toContain("roles.capability.chapter.type");
      expect(refusalCodes(assetResult)).not.toContain("roles.capability.asset.invalid");

      const valid = validateCapabilityDeclarations(
        [
          {
            ...base,
            load_class: "task-selected",
            target: "fixture-skill",
            chapter: "Evidence keep/delete rule",
            trigger: "cli",
          },
        ],
        { rolesDir, skillsRoot },
      );
      expect(refusalCodes(valid)).toEqual([]);
    });
  });

  test.skipIf(CORPUS === null)("an undocumented task-selected trigger refuses while the canonical table stays clean", () => {
    const typo = validateCapabilityDeclarations([
      { ...base, load_class: "task-selected", target: "mstar-fixture", trigger: "repo-writ" },
    ]);
    expect(refusalCodes(typo)).toContain("roles.capability.trigger.unknown");

    const canonical = validateCapabilityDeclarations(ROLE_CAPABILITY_DECLARATIONS, {
      rolesDir: ROLES_DIR,
      skillsRoot: SKILLS_ROOT,
    });
    expect(refusalCodes(canonical)).toEqual([]);
  });

  test("cyclic cross-role loads fail closed", () => {
    const declarations: CapabilityDeclaration[] = [
      { ...base, role_id: "fullstack-dev", target: "role:frontend-dev" },
      { ...base, role_id: "frontend-dev", target: "role:fullstack-dev" },
      { ...base, role_id: "code-reviewer", target: canonicalReference("code-reviewer") },
    ];
    const result = validateCapabilityDeclarations(declarations);
    expect(refusalCodes(result)).toContain("roles.capability.cycle");
  });
});

describe("resolveRoleBinding", () => {
  test("an explicit binding wins over a conflicting request shape", () => {
    const result = resolveRoleBinding("qc-specialist", { namedRoleIds: ["fullstack-dev"] });
    expect(result).toEqual({ ok: true, roleId: "qc-specialist", source: "explicit" });
  });

  test("an unbound request infers a valid named role", () => {
    const result = resolveRoleBinding(undefined, { namedRoleIds: ["frontend-dev"] });
    expect(result).toEqual({ ok: true, roleId: "frontend-dev", source: "inferred" });
  });

  test("unknown and malformed identities refuse with the accepted correction", () => {
    const unknown = resolveRoleBinding("architect-2");
    expect(unknown.ok).toBe(false);
    if (unknown.ok) return;
    expect(unknown.refusal.code).toBe("roles.binding.explicit.unknown");
    expect(unknown.refusal.fix).toContain("architect");

    const malformed = resolveRoleBinding("Full Stack Dev");
    expect(malformed.ok).toBe(false);
    if (malformed.ok) return;
    expect(malformed.refusal.code).toBe("roles.binding.malformed");

    const unresolved = resolveRoleBinding(undefined, {});
    expect(unresolved.ok).toBe(false);
    if (unresolved.ok) return;
    expect(unresolved.refusal.code).toBe("roles.binding.inferred.missing");
    expect(unresolved.refusal.fix).toContain(ROLE_IDS[0]);
  });

  test("an explicit empty binding is malformed instead of silently inferred", () => {
    const result = resolveRoleBinding("", { namedRoleIds: ["frontend-dev"] });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.code).toBe("roles.binding.malformed");
  });

  test("a non-string explicit binding refuses instead of throwing", () => {
    for (const value of [42, { role: "architect" }] as unknown as string[]) {
      const result = resolveRoleBinding(value);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.refusal.code).toBe("roles.binding.malformed");
      expect(result.refusal.fix).toContain(ROLE_IDS[0]);
    }
  });

  test("a malformed named role list refuses instead of coercing its elements", () => {
    for (const namedRoleIds of [7, "code-reviewer", [1]]) {
      const result = resolveRoleBinding(undefined, { namedRoleIds } as unknown as RoleBindingFacts);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.refusal.code).toBe("roles.binding.malformed");
      expect(result.refusal.message).toContain("namedRoleIds");
    }
  });

  test("multiple or unknown named identities refuse instead of choosing the first", () => {
    const ambiguous = resolveRoleBinding(undefined, { namedRoleIds: ["code-reviewer", "frontend-dev"] });
    expect(ambiguous.ok).toBe(false);
    if (ambiguous.ok) return;
    expect(ambiguous.refusal.code).toBe("roles.binding.inferred.ambiguous");
    expect(ambiguous.refusal.fix).toContain("role=");

    const unknown = resolveRoleBinding(undefined, { namedRoleIds: ["code-reviewer", "architect-2"] });
    expect(unknown.ok).toBe(false);
    if (unknown.ok) return;
    expect(unknown.refusal.code).toBe("roles.binding.inferred.unknown");

    const bound = resolveRoleBinding("qc-specialist", { namedRoleIds: ["code-reviewer", "architect-2"] });
    expect(bound).toEqual({ ok: true, roleId: "qc-specialist", source: "explicit" });
  });
});

describe("selectCapabilityClosure", () => {
  test("verification collection and judgment load separate methods without changing roles", () => {
    const collector = selectedClosure("frontend-dev", ["evidence-collection"], "direct");
    expect(collector.map((row) => row.target)).toContain("mstar-verification");
    expect(collector.find((row) => row.target === "mstar-verification")?.chapter).toBe("Execution");
    expect(collector.map((row) => row.target)).not.toContain("references/verifier-methods.md");

    const unrelated = selectedClosure("frontend-dev", ["repo-write"], "direct");
    expect(unrelated.map((row) => row.target)).not.toContain("mstar-verification");

    for (const preset of ["direct", "none"] as const) {
      const judge = selectedClosure("verifier", [], preset);
      expect(judge.map((row) => row.target)).toContain("references/verifier-methods.md");
      expect(judge.some((row) => row.target === "mstar-verification" && row.chapter === "Execution")).toBe(false);
      if (preset === "none") expect(judge.map((row) => row.target)).not.toContain("mstar-verification");
      expect(refusalCodes(validateClosure("verifier", judge, { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT }))).toEqual([]);
    }

    const e2e = selectedClosure("ops-engineer", ["e2e"], "direct");
    expect(e2e.map((row) => row.target)).toContain("mstar-e2e");
    expect(e2e.find((row) => row.target === "mstar-verification")?.chapter).toBe("Execution");
    expect(e2e.map((row) => row.target)).not.toContain("references/verifier-methods.md");
    expect(collector.map((row) => row.target)).not.toContain("mstar-e2e");

    const forbiddenJudge = selectedClosure("verifier", ["evidence-collection"], "direct");
    expect(forbiddenJudge.map((row) => row.target)).not.toContain("references/evidence-collection.md");
    expect(forbiddenJudge.some((row) => row.target === "mstar-verification" && row.chapter === "Execution")).toBe(false);

    const noneCollector = selectedClosure("frontend-dev", ["evidence-collection"], "none");
    expect(noneCollector.map((row) => row.target)).not.toContain("mstar-verification");
    expect(noneCollector).toContainEqual({
      role_id: "frontend-dev",
      load_class: "task-selected",
      target: "references/evidence-collection.md",
      chapter: "Producer observation",
    });

    const visualJudge = selectedClosure("verifier", ["design-system", "evidence-collection"], "direct");
    expect(visualJudge.some((row) => row.target === "mstar-verification" && row.chapter === "Evaluation")).toBe(true);
    expect(visualJudge.map((row) => row.target)).not.toContain("mstar-design-system");
    expect(visualJudge.some((row) => row.target === "mstar-verification" && row.chapter === "Execution")).toBe(false);

    const blindPm = selectedClosure("project-manager", ["acceptance"], "standard");
    expect(blindPm).toContainEqual({
      role_id: "project-manager",
      load_class: "task-selected",
      target: "references/verifier-methods.md",
      chapter: "Blind packet",
    });
    expect(refusalCodes(validateClosure("project-manager", blindPm, { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT }))).toEqual([]);

    const opsCollection = selectedClosure("ops-engineer", ["e2e"], "direct");
    expect(opsCollection.map((row) => row.target)).toContain("mstar-e2e");
    expect(opsCollection.some((row) => row.target === "mstar-verification" && row.chapter === "Execution")).toBe(true);
  });

  test("identity-owned targets always load and triggered task capabilities load under standard", () => {
    const result = selectCapabilityClosure("code-reviewer", { triggers: ["cli"] }, "standard");
    if (!result.ok) throw new Error(result.refusal.message);
    const targets = result.closure.map((row) => row.target);
    expect(targets).toContain("references/code-reviewer.md");
    expect(targets).toContain("references/_shared/leaf-executor-core.md");
    expect(targets).toContain("mstar-use-cli");

    const untriggered = selectCapabilityClosure("code-reviewer", {}, "standard");
    if (!untriggered.ok) throw new Error(untriggered.refusal.message);
    expect(untriggered.closure.map((row) => row.target)).not.toContain("mstar-use-cli");
  });

  test("preset none keeps identity-owned targets and drops task-selected ones", () => {
    const declarations: CapabilityDeclaration[] = [
      { role_id: "code-reviewer", load_class: "identity-owned", target: CODE_REVIEWER_REFERENCE },
      {
        role_id: "code-reviewer",
        load_class: "task-selected",
        target: "fixture-skill",
        trigger: "cli",
      },
    ];
    const standard = selectCapabilityClosure("code-reviewer", { triggers: ["cli"] }, "standard", declarations);
    const none = selectCapabilityClosure("code-reviewer", { triggers: ["cli"] }, "none", declarations);
    if (!standard.ok || !none.ok) throw new Error("selection refused");
    expect(none.closure.length).toBeLessThan(standard.closure.length);
    expect(none.closure.every((row) => row.load_class === "identity-owned")).toBe(true);

    const unrelated = selectCapabilityClosure("code-reviewer", { triggers: ["unrelated"] }, "standard", declarations);
    expect(unrelated.ok).toBe(false);
    if (!unrelated.ok) expect(unrelated.refusal.code).toBe("roles.direct.trigger.unknown");
  });

  test("escalation-only targets are handoff hints, never loaded", () => {
    const result = selectCapabilityClosure("code-reviewer", {}, "standard");
    if (!result.ok) throw new Error(result.refusal.message);
    expect(result.closure.every((row) => row.load_class !== "escalation-only")).toBe(true);
    expect(result.escalations.map((row) => row.target)).toContain("role:project-manager");
  });

  test("invalid declaration classes and authority fields block selection", () => {
    const badClass = selectCapabilityClosure("code-reviewer", {}, "none", [
      { role_id: "code-reviewer", load_class: "always" as CapabilityDeclaration["load_class"], target: CODE_REVIEWER_REFERENCE },
    ]);
    expect(badClass.ok).toBe(false);
    if (badClass.ok) return;
    expect(badClass.refusal.code).toBe("roles.capability.loadClass");

    const widening = selectCapabilityClosure("code-reviewer", {}, "none", [
      { role_id: "code-reviewer", load_class: "identity-owned", target: CODE_REVIEWER_REFERENCE, authority: "writable" } as unknown as CapabilityDeclaration,
    ]);
    expect(widening.ok).toBe(false);
    if (widening.ok) return;
    expect(widening.refusal.code).toBe("roles.capability.authority.widen");
  });

  test("a role package without its canonical identity declaration refuses", () => {
    const empty = selectCapabilityClosure("code-reviewer", {}, "none", []);
    expect(empty.ok).toBe(false);
    if (empty.ok) return;
    expect(empty.refusal.code).toBe("roles.capability.identity.missing");
    expect(empty.refusal.fix).toContain(CODE_REVIEWER_REFERENCE);

    const taskOnly = selectCapabilityClosure("code-reviewer", {}, "standard", [
      { role_id: "code-reviewer", load_class: "task-selected", target: "fixture-skill", trigger: "cli" },
    ]);
    expect(taskOnly.ok).toBe(false);
    if (taskOnly.ok) return;
    expect(taskOnly.refusal.code).toBe("roles.capability.identity.missing");
  });

  test("the lead role's direct selection keeps its identity and validates as emitted", () => {
    // see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md — the
    // lead identity owns `mstar-harness-core`, a direct startup exclusion: the
    // preset narrows task selection only, so the closure keeps every
    // identity-owned row and survives `validateClosure` unchanged.
    const selection = selectCapabilityClosure(LEAD_ROLE_ID, { triggers: ["route"] }, "direct");
    if (!selection.ok) throw new Error(selection.refusal.message);
    const identityTargets = selection.closure.filter((row) => row.load_class === "identity-owned").map((row) => row.target);
    expect(identityTargets).toEqual([`references/${LEAD_ROLE_ID}.md`, "mstar-harness-core"]);
    expect(selection.closure.map((row) => row.target)).not.toContain("mstar-dispatch-gates");
    expect(
      refusalCodes(validateClosure(LEAD_ROLE_ID, selection.closure, { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT })),
    ).toEqual([]);

    for (const preset of ["standard", "none"] as const) {
      const lead = selectCapabilityClosure(LEAD_ROLE_ID, { triggers: ["route"] }, preset);
      if (!lead.ok) throw new Error(`${preset}: ${lead.refusal.message}`);
      expect(lead.closure.filter((row) => row.load_class === "identity-owned")).toEqual(selection.closure.filter((row) => row.load_class === "identity-owned"));
    }
  });

  test("an unknown role refuses and names the canonical inventory", () => {
    const result = selectCapabilityClosure("architect-2");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.code).toBe("roles.capability.role.unknown");
    expect(result.refusal.fix).toContain(ROLE_IDS[0]);
  });
});

describe("validateClosure", () => {
  test("an explicitly declared shared chapter is accepted with its identity", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const result = validateClosure("code-reviewer", [identityEntry, fullSkillEntry, chapterEntry], {
        rolesDir,
        skillsRoot,
        declarations: declaredFixture(),
      });
      expect(refusalCodes(result)).toEqual([]);
    });
  });

  test("an unrelated capability and an undeclared chapter are rejected", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const options = { rolesDir, skillsRoot, declarations: declaredFixture() };
      const unrelated = validateClosure(
        "code-reviewer",
        [identityEntry, { role_id: "code-reviewer", load_class: "identity-owned", target: "mstar-unrelated" }],
        options,
      );
      expect(refusalCodes(unrelated)).toContain("roles.closure.target.undeclared");

      const crossRole = validateClosure(
        "code-reviewer",
        [identityEntry, { role_id: "code-reviewer", load_class: "identity-owned", target: "references/other.md" }],
        options,
      );
      expect(refusalCodes(crossRole)).toContain("roles.closure.target.undeclared");
      expect(crossRole.violations.find((v) => v.code === "roles.closure.target.undeclared")?.message).toContain(
        "undeclared cross-role load",
      );

      const wrongChapter = validateClosure(
        "code-reviewer",
        [identityEntry, { ...chapterEntry, chapter: "Retired chapter" }],
        options,
      );
      expect(refusalCodes(wrongChapter)).toContain("roles.closure.chapter.undeclared");
    });
  });

  test("loading an escalation-only target and widening authority are rejected", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const options = { rolesDir, skillsRoot, declarations: declaredFixture() };
      const escalated = validateClosure(
        "code-reviewer",
        [identityEntry, { role_id: "code-reviewer", load_class: "escalation-only", target: `role:${LEAD_ROLE_ID}` }],
        options,
      );
      expect(refusalCodes(escalated)).toContain("roles.closure.escalation.loaded");

      const widened = validateClosure(
        "code-reviewer",
        [identityEntry, { ...chapterEntry, authority: "writable" } as unknown as SelectedCapability],
        options,
      );
      expect(refusalCodes(widened)).toContain("roles.capability.authority.widen");
    });
  });

  test("a task-selected capability cannot be relabeled identity-owned", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const relabeled = validateClosure(
        "code-reviewer",
        [identityEntry, { ...chapterEntry, load_class: "identity-owned" }],
        { rolesDir, skillsRoot, declarations: declaredFixture() },
      );
      expect(refusalCodes(relabeled)).toContain("roles.closure.loadClass.mismatch");
    });
  });

  test("a closure must load every identity-owned declaration", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const missingIdentity = validateClosure("code-reviewer", [chapterEntry], {
        rolesDir,
        skillsRoot,
        declarations: declaredFixture(),
      });
      expect(refusalCodes(missingIdentity)).toContain("roles.closure.identity.missing");
    });
  });

  test("a role package without its canonical identity declaration is rejected", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const withoutIdentity = declaredFixture().filter(
        (row) => !(row.role_id === "code-reviewer" && row.load_class === "identity-owned"),
      );
      const result = validateClosure("code-reviewer", [], {
        rolesDir,
        skillsRoot,
        declarations: withoutIdentity,
      });
      expect(refusalCodes(result)).toContain("roles.capability.identity.missing");
    });
  });

  test("without corpus roots a closure is incomplete, not verified", () => {
    const result = validateClosure("code-reviewer", [identityEntry, chapterEntry], {
      declarations: declaredFixture(),
    });
    expect(result.ok).toBe(false);
    expect(refusalCodes(result)).toContain("roles.corpus.incomplete");
  });

  test("a chapter-only canonical identity closure is rejected", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const chapteredIdentity: SelectedCapability = { ...identityEntry, chapter: "Code reviewer" };
      const result = validateClosure("code-reviewer", [chapteredIdentity], {
        rolesDir,
        skillsRoot,
        declarations: declaredFixture(),
      });
      expect(refusalCodes(result)).toContain("roles.closure.identity.missing");

      const chapteredDeclarations = declaredFixture().map((row) =>
        row.role_id === "code-reviewer" && row.load_class === "identity-owned"
          ? { ...row, chapter: "Code reviewer" }
          : row,
      );
      const declarationResult = validateClosure("code-reviewer", [chapteredIdentity], {
        rolesDir,
        skillsRoot,
        declarations: chapteredDeclarations,
      });
      expect(refusalCodes(declarationResult)).toContain("roles.capability.identity.chaptered");
    });
  });

  test("a closure for an unknown role is rejected", () => {
    const result = validateClosure("architect-2", []);
    expect(refusalCodes(result)).toContain("roles.capability.role.unknown");
  });

  test("a selected unchaptered identity must be a readable regular document", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const identityFile = join(rolesDir, CODE_REVIEWER_REFERENCE);
      rmSync(identityFile);
      mkdirSync(identityFile);
      const result = validateClosure("code-reviewer", [identityEntry], {
        rolesDir,
        skillsRoot,
        declarations: declaredFixture(),
      });
      expect(refusalCodes(result)).toContain("roles.closure.target.unreadable");
    });
  });

  test("a chapter heading inside a fence or another heading does not match", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      writeFileSync(
        join(skillsRoot, "fixture-skill", "SKILL.md"),
        "# Fixture skill\n\n```md\n## Evidence keep/delete rule\n```\n\n## Evidence keep/delete rule extension\n",
      );
      const result = validateClosure("code-reviewer", [identityEntry, chapterEntry], {
        rolesDir,
        skillsRoot,
        declarations: declaredFixture(),
      });
      expect(refusalCodes(result)).toContain("roles.closure.chapter.missing");
    });
  });

  test("nested and mixed fence markers never expose an inner heading", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const skill = join(skillsRoot, "fixture-skill", "SKILL.md");
      const check = (text: string): string[] => {
        writeFileSync(skill, text);
        return refusalCodes(
          validateClosure("code-reviewer", [identityEntry, chapterEntry], {
            rolesDir,
            skillsRoot,
            declarations: declaredFixture(),
          }),
        );
      };
      expect(
        check("# Fixture\n\n````md\n```md\n## Evidence keep/delete rule\n```\n````\n"),
      ).toContain("roles.closure.chapter.missing");
      expect(
        check("# Fixture\n\n~~~md\n```md\n## Evidence keep/delete rule\n```\n~~~\n"),
      ).toContain("roles.closure.chapter.missing");
      expect(
        check("# Fixture\n\n````md\n```md\nbody\n```\n## Evidence keep/delete rule\n````\n"),
      ).toContain("roles.closure.chapter.missing");
      expect(check("# Fixture\n\n````md\nbody\n````\n\n## Evidence keep/delete rule\n")).toEqual([]);
    });
  });

  test("only one trailing parenthesized qualifier is accepted", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const skill = join(skillsRoot, "fixture-skill", "SKILL.md");
      const check = (heading: string): string[] => {
        writeFileSync(skill, `# Fixture\n\n## ${heading}\n`);
        return refusalCodes(
          validateClosure("code-reviewer", [identityEntry, chapterEntry], {
            rolesDir,
            skillsRoot,
            declarations: declaredFixture(),
          }),
        );
      };
      expect(check("Evidence keep/delete rule (archived)")).toEqual([]);
      expect(check("Evidence keep/delete rule (archived) alternatives")).toContain("roles.closure.chapter.missing");
      expect(check("Evidence keep/delete rule: archived")).toContain("roles.closure.chapter.missing");
    });
  });

  test("an unselected missing declaration does not fail a selected closure", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      rmSync(join(rolesDir, "references", "other.md"));
      const result = validateClosure("code-reviewer", [identityEntry, fullSkillEntry], {
        rolesDir,
        skillsRoot,
        declarations: declaredFixture(),
      });
      expect(refusalCodes(result)).toEqual([]);

      const corpus = validateCapabilityDeclarations(declaredFixture(), { rolesDir, skillsRoot });
      expect(refusalCodes(corpus)).toContain("roles.capability.target.unknown");
    });
  });
});

describe("runBoundedUnit", () => {
  test("a bounded request returns its validated closure with chapter selectors preserved", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const result = runBoundedUnit(
        "code-reviewer",
        [identityEntry, fullSkillEntry, chapterEntry],
        { mode: "verification", taskFacts: { triggers: ["cli", "sdd"] }, presetDecision: "direct" },
        { rolesDir, skillsRoot, declarations: declaredFixture() },
      );
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.exit.mode).toBe("verification");
      expect(result.exit.closure).toEqual([identityEntry, fullSkillEntry, chapterEntry]);
      expect(result.exit.closure.filter((row) => row.target === "fixture-skill")).toHaveLength(2);
    });
  });

  test("plan, Done, delivery and iteration work stop at the direct boundary", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const options = { rolesDir, skillsRoot, declarations: declaredFixture() };
      for (const intent of ["plan", "done", "delivery"] as const) {
        const result = runBoundedUnit(
          "code-reviewer",
          [identityEntry],
          { mode: "writable", intent, taskFacts: {}, presetDecision: "direct" },
          options,
        );
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.refusal.code).toBe("roles.direct.escalate");
        expect(result.refusal.fix).toContain(LEAD_ROLE_ID);
      }

      const iteration = runBoundedUnit(
        "code-reviewer",
        [identityEntry],
        { mode: "writable", intent: "iteration", taskFacts: {}, presetDecision: "direct" },
        options,
      );
      expect(iteration.ok).toBe(false);
      if (iteration.ok) return;
      expect(iteration.refusal.fix).toContain("pm-iteration");
    });
  });

  test("an unknown mode refuses instead of granting authority", () => {
    const result = runBoundedUnit("code-reviewer", [identityEntry], {
      mode: "admin" as "writable",
      taskFacts: {},
      presetDecision: "direct",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.code).toBe("roles.direct.mode");
  });

  test("an unvalidated closure cannot reach a successful exit", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const options = { rolesDir, skillsRoot, declarations: declaredFixture() };
      const cases: Array<{ closure: SelectedCapability[]; code: string }> = [
        {
          closure: [identityEntry, { role_id: "code-reviewer", load_class: "identity-owned", target: "references/other.md" }],
          code: "roles.closure.target.undeclared",
        },
        {
          closure: [
            identityEntry,
            { role_id: "code-reviewer", load_class: "escalation-only", target: `role:${LEAD_ROLE_ID}` },
          ],
          code: "roles.closure.escalation.loaded",
        },
        {
          closure: [identityEntry, { ...chapterEntry, authority: "writable" } as unknown as SelectedCapability],
          code: "roles.capability.authority.widen",
        },
        {
          closure: [identityEntry, { ...chapterEntry, load_class: "identity-owned" }],
          code: "roles.closure.loadClass.mismatch",
        },
        {
          closure: [chapterEntry],
          code: "roles.closure.identity.missing",
        },
      ];
      for (const { closure, code } of cases) {
        const result = runBoundedUnit(
          "code-reviewer",
          closure,
          { mode: "writable", taskFacts: {}, presetDecision: "direct" },
          options,
        );
        expect(result.ok).toBe(false);
        if (result.ok) continue;
        expect(result.refusal.code).toBe(code);
      }
    });
  });

  test("without corpus roots a successful exit is refused", () => {
    const result = runBoundedUnit(
      "code-reviewer",
      [identityEntry, chapterEntry],
      { mode: "verification", taskFacts: { triggers: ["sdd"] }, presetDecision: "direct" },
      { declarations: declaredFixture() },
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.code).toBe("roles.corpus.incomplete");
  });

  test("task-selected entries cannot bypass trigger and preset selection", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const options = { rolesDir, skillsRoot, declarations: declaredFixture() };
      const bypasses: Array<{ request: BoundedUnitRequest; closure: SelectedCapability[]; code: string }> = [
        {
          request: { mode: "writable", taskFacts: {}, presetDecision: "standard" },
          closure: [identityEntry, fullSkillEntry],
          code: "roles.direct.preset.lead-only",
        },
        {
          request: { mode: "writable", taskFacts: {}, presetDecision: "none" },
          closure: [identityEntry, fullSkillEntry],
          code: "roles.direct.closure.unselected",
        },
        {
          request: { mode: "writable", taskFacts: { triggers: ["cli"] }, presetDecision: "none" },
          closure: [identityEntry, fullSkillEntry],
          code: "roles.direct.closure.unselected",
        },
        {
          request: { mode: "writable", taskFacts: { triggers: ["ui"] }, presetDecision: "direct" },
          closure: [identityEntry, fullSkillEntry],
          code: "roles.direct.closure.unselected",
        },
      ];
      for (const { request, closure, code } of bypasses) {
        const result = runBoundedUnit("code-reviewer", closure, request, options);
        expect(result.ok).toBe(false);
        if (result.ok) continue;
        expect(result.refusal.code).toBe(code);
      }

      const omitted = runBoundedUnit(
        "code-reviewer",
        [identityEntry],
        { mode: "writable", taskFacts: { triggers: ["cli"] }, presetDecision: "direct" },
        options,
      );
      expect(omitted.ok).toBe(false);
      if (omitted.ok) return;
      expect(omitted.refusal.code).toBe("roles.direct.closure.incomplete");

      const permitted = runBoundedUnit(
        "code-reviewer",
        [identityEntry, fullSkillEntry],
        { mode: "writable", taskFacts: { triggers: ["cli"] }, presetDecision: "direct" },
        options,
      );
      expect(permitted.ok).toBe(true);
    });
  });

  test("unknown, misspelled and inherited presets refuse before any rule lookup", () => {
    for (const preset of ["toString", "constructor", "standerd", ""]) {
      let selected: ReturnType<typeof selectCapabilityClosure> | undefined;
      expect(() => {
        selected = selectCapabilityClosure("code-reviewer", {}, preset as "direct");
      }).not.toThrow();
      expect(selected?.ok).toBe(false);
      if (selected !== undefined && !selected.ok) {
        expect(selected.refusal.code).toBe("roles.direct.preset.unknown");
      }

      let bounded: ReturnType<typeof runBoundedUnit> | undefined;
      expect(() => {
        bounded = runBoundedUnit(
          "code-reviewer",
          [identityEntry],
          { mode: "read-only", taskFacts: {}, presetDecision: preset as "direct" },
          { declarations: declaredFixture() },
        );
      }).not.toThrow();
      expect(bounded?.ok).toBe(false);
      if (bounded !== undefined && !bounded.ok) {
        expect(bounded.refusal.code).toBe("roles.direct.preset.unknown");
      }
    }
  });

  test("unknown, typo and inherited triggers refuse before selection", () => {
    for (const trigger of ["typo", "toString", "constructor"]) {
      const result = selectCapabilityClosure("code-reviewer", { triggers: [trigger] }, "direct");
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.refusal.code).toBe("roles.direct.trigger.unknown");
    }
  });

  test("a malformed triggers value refuses instead of splitting or coercing it", () => {
    for (const triggers of [5, { token: "cli" }, "cli", [1], [null]]) {
      const result = selectCapabilityClosure("code-reviewer", { triggers } as unknown as TaskFacts);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.refusal.code).toBe("roles.direct.taskFacts.malformed");
      expect(result.refusal.message).toContain("triggers");
    }
  });

  test.skipIf(CORPUS === null)("a writable unit derives the repo-write fact its mode proves", () => {
    const role = "fullstack-dev";
    const options = { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT };
    const withoutWrite = selectCapabilityClosure(role, {}, "direct");
    expect(withoutWrite.ok).toBe(true);
    if (!withoutWrite.ok) return;
    expect(withoutWrite.closure.map((row) => row.target)).not.toContain("mstar-branch-worktree");

    const omitted = runBoundedUnit(
      role,
      withoutWrite.closure,
      { mode: "writable", taskFacts: {}, presetDecision: "direct" },
      options,
    );
    expect(omitted.ok).toBe(false);
    if (omitted.ok) return;
    expect(omitted.refusal.code).toBe("roles.direct.closure.incomplete");
    expect(omitted.refusal.message).toContain("mstar-branch-worktree");

    const request: BoundedUnitRequest = { mode: "writable", taskFacts: {}, presetDecision: "direct" };
    const withWrite = selectCapabilityClosure(role, { triggers: ["repo-write"] }, "direct");
    expect(withWrite.ok).toBe(true);
    if (!withWrite.ok) return;
    const result = runBoundedUnit(role, withWrite.closure, request, options);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.exit.mode).toBe("writable");
    expect(result.exit.closure.map((row) => row.target)).toContain("mstar-branch-worktree");
    expect(request.taskFacts).toEqual({});
  });

  test("a request without task facts refuses instead of throwing", () => {
    const request = { mode: "writable", presetDecision: "direct" } as unknown as BoundedUnitRequest;
    const result = runBoundedUnit("code-reviewer", [], request);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.refusal.code).toBe("roles.direct.taskFacts.malformed");
    expect(result.refusal.fix).toContain("taskFacts");
  });

  test("a malformed request or trigger list refuses without throwing", () => {
    const nullRequest = runBoundedUnit("code-reviewer", [], null as unknown as BoundedUnitRequest);
    expect(nullRequest.ok).toBe(false);
    if (!nullRequest.ok) expect(nullRequest.refusal.code).toBe("roles.direct.request.malformed");

    for (const triggers of [5, { token: "cli" }, "cli", [1], [null]]) {
      const malformed = runBoundedUnit("code-reviewer", [], {
        mode: "read-only",
        taskFacts: { triggers },
        presetDecision: "direct",
      } as unknown as BoundedUnitRequest);
      expect(malformed.ok).toBe(false);
      if (malformed.ok) continue;
      expect(malformed.refusal.code).toBe("roles.direct.taskFacts.malformed");
      expect(malformed.refusal.message).toContain("triggers");
    }
  });

  test.skipIf(CORPUS === null)("an unknown trigger token still refuses through the runner", () => {
    const selection = selectCapabilityClosure("code-reviewer", {}, "direct");
    if (!selection.ok) throw new Error(selection.refusal.message);
    const unknown = runBoundedUnit(
      "code-reviewer",
      selection.closure,
      {
        mode: "read-only",
        taskFacts: { triggers: ["typo"] },
        presetDecision: "direct",
      },
      { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT },
    );
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.refusal.code).toBe("roles.direct.trigger.unknown");
  });

  test("a request without a preset decision refuses instead of defaulting to standard", () => {
    const role = "code-reviewer";
    const complete = selectCapabilityClosure(role, {}, "direct");
    expect(complete.ok).toBe(true);
    if (!complete.ok) return;
    const options = { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT };
    const accepted = runBoundedUnit(
      role,
      complete.closure,
      { mode: "writable", taskFacts: {}, presetDecision: "direct" },
      options,
    );
    expect(accepted.ok).toBe(true);

    const omitted = { mode: "writable", taskFacts: {} } as unknown as BoundedUnitRequest;
    const explicitUndefined = {
      mode: "writable",
      taskFacts: {},
      presetDecision: undefined,
    } as unknown as BoundedUnitRequest;
    const malformed = {
      mode: "writable",
      taskFacts: {},
      presetDecision: { toString: null },
    } as unknown as BoundedUnitRequest;
    for (const request of [omitted, explicitUndefined, malformed]) {
      let result: BoundedUnitResult | undefined;
      expect(() => {
        result = runBoundedUnit(role, complete.closure, request, options);
      }).not.toThrow();
      expect(result?.ok).toBe(false);
      if (result !== undefined && !result.ok) {
        expect(result.refusal.code).toBe("roles.direct.preset.unknown");
        expect(result.refusal.fix).toContain("preset");
      }
    }

    const standalone = selectCapabilityClosure(role, {}, undefined);
    const implicitStandard = selectCapabilityClosure(role, {}, "standard");
    expect(standalone.ok).toBe(true);
    if (standalone.ok && implicitStandard.ok) expect(standalone.closure).toEqual(implicitStandard.closure);
  });

  test("reordered or duplicated closures refuse and the exit keeps canonical order", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const options = { rolesDir, skillsRoot, declarations: declaredFixture() };
      const request = {
        mode: "verification" as const,
        taskFacts: { triggers: ["cli", "sdd"] },
        presetDecision: "direct" as const,
      };
      const selected = selectCapabilityClosure("code-reviewer", request.taskFacts, request.presetDecision, declaredFixture());
      expect(selected.ok).toBe(true);
      if (!selected.ok) return;

      const reordered = [...selected.closure].reverse();
      const order = runBoundedUnit("code-reviewer", reordered, request, options);
      expect(order.ok).toBe(false);
      if (!order.ok) expect(order.refusal.code).toBe("roles.direct.closure.order");

      const duplicated = [...selected.closure, selected.closure[0]!];
      const duplicate = runBoundedUnit("code-reviewer", duplicated, request, options);
      expect(duplicate.ok).toBe(false);
      if (!duplicate.ok) expect(duplicate.refusal.code).toBe("roles.direct.closure.order");

      const canonical = runBoundedUnit("code-reviewer", selected.closure, request, options);
      expect(canonical.ok).toBe(true);
      if (canonical.ok) expect(canonical.exit.closure).toEqual(selected.closure);
    });
  });

  test("the lead role and the standard preset are refused at the direct runner", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const lead = runBoundedUnit(
        LEAD_ROLE_ID,
        [{ role_id: LEAD_ROLE_ID, load_class: "identity-owned", target: `references/${LEAD_ROLE_ID}.md` }],
        { mode: "read-only", taskFacts: {}, presetDecision: "direct" },
        { rolesDir, skillsRoot },
      );
      expect(lead.ok).toBe(false);
      if (!lead.ok) expect(lead.refusal.code).toBe("roles.direct.lead-role");

      const standard = runBoundedUnit(
        "code-reviewer",
        [identityEntry],
        { mode: "read-only", taskFacts: {}, presetDecision: "standard" },
        { rolesDir, skillsRoot, declarations: declaredFixture() },
      );
      expect(standard.ok).toBe(false);
      if (!standard.ok) expect(standard.refusal.code).toBe("roles.direct.preset.lead-only");
    });
  });
});


describe("Assignment dispatch hardening", () => {
  test("existing report paths aliasing the diff refuse by filesystem identity", () => {
    const dir = mkdtempSync(join(tmpdir(), "mstar-alias-"));
    try {
      const diff = join(dir, "branch.diff");
      writeFileSync(diff, "diff");
      const link = join(dir, "report.md");
      symlinkSync(diff, link);
      const linked = resolveAssignmentDispatch({
        executeAs: "code-reviewer",
        executionMode: "sdd",
        reviewPackagePath: diff,
        reviewReportPath: link,
      });
      expect(linked.ok).toBe(false);
      if (!linked.ok) expect(linked.refusal.code).toBe("roles.assignment.review.report.alias");

      const privatePath = `/private${diff}`;
      if (existsSync(privatePath)) {
        const aliased = resolveAssignmentDispatch({
          executeAs: "code-reviewer",
          executionMode: "sdd",
          reviewPackagePath: diff,
          reviewReportPath: privatePath,
        });
        expect(aliased.ok).toBe(false);
        if (!aliased.ok) expect(aliased.refusal.code).toBe("roles.assignment.review.report.alias");
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("named lists filter optional topics but keep triggered role-owned methods", () => {
    const e2eAbsent = selectCapabilityClosure("ops-engineer", { triggers: ["high-risk"], skills: ["mstar-e2e"] }, "direct");
    expect(e2eAbsent.ok).toBe(true);
    if (!e2eAbsent.ok) return;
    const absentTargets = e2eAbsent.closure.map((row) => row.target);
    expect(absentTargets).not.toContain("mstar-e2e");
    expect(absentTargets).toContain("references/qc-specialist/reviewer-checklist.md");

    const e2ePresent = selectCapabilityClosure("ops-engineer", { triggers: ["e2e"], skills: ["mstar-e2e"] }, "direct");
    expect(e2ePresent.ok).toBe(true);
    if (e2ePresent.ok) expect(e2ePresent.closure.map((row) => row.target)).toContain("mstar-e2e");
  });

  test("owner-choice advice is preset-independent and survives an omitting named list", () => {
    for (const preset of ["direct", "none"] as const) {
      const triggered = selectCapabilityClosure(
        "fullstack-dev",
        { triggers: ["owner-choice"], skills: ["mstar-use-cli"] },
        preset,
      );
      expect(triggered.ok).toBe(true);
      if (triggered.ok) expect(triggered.closure.map((row) => row.target)).toContain("mstar-solution-options");
    }
    const absent = selectCapabilityClosure("fullstack-dev", { skills: ["mstar-use-cli"] }, "direct");
    expect(absent.ok).toBe(true);
    if (absent.ok) expect(absent.closure.map((row) => row.target)).not.toContain("mstar-solution-options");
  });

  test("an evidence-collection Task category supplies collection without granting E2E or verifier execution", () => {
    const collected = resolveAssignmentDispatch({
      executeAs: "frontend-dev",
      taskCategory: "evidence-collection",
      executionMode: "inline",
    });
    expect(collected.ok).toBe(true);
    if (!collected.ok) return;
    expect(collected.dispatch.triggers).toEqual(["evidence-collection"]);
    const closure = selectCapabilityClosure(
      collected.dispatch.roleId,
      { triggers: collected.dispatch.triggers, skills: collected.dispatch.skills },
      collected.dispatch.preset,
    );
    expect(closure.ok).toBe(true);
    if (!closure.ok) return;
    expect(closure.closure.find((row) => row.target === "mstar-verification")?.chapter).toBe("Execution");
    expect(closure.closure.map((row) => row.target)).not.toContain("mstar-e2e");

    const judged = resolveAssignmentDispatch({ executeAs: "verifier", taskCategory: "evidence-collection" });
    expect(judged.ok).toBe(true);
    if (!judged.ok) return;
    expect(judged.dispatch.triggers).toEqual(["evidence-collection"]);
    const judgeClosure = selectCapabilityClosure(judged.dispatch.roleId, { triggers: judged.dispatch.triggers }, judged.dispatch.preset);
    expect(judgeClosure.ok).toBe(true);
    if (!judgeClosure.ok) return;
    expect(judgeClosure.closure.map((row) => row.target)).not.toContain("references/evidence-collection.md");
    expect(judgeClosure.closure.some((row) => row.target === "mstar-verification" && row.chapter === "Execution")).toBe(false);

    const dispatchedE2e = resolveAssignmentDispatch({ executeAs: "ops-engineer", taskCategory: "evidence-collection" });
    expect(dispatchedE2e.ok).toBe(true);
    if (dispatchedE2e.ok) expect(dispatchedE2e.dispatch.triggers).toEqual(["evidence-collection"]);

    const ordinary = resolveAssignmentDispatch({ executeAs: "frontend-dev", taskCategory: "logic" });
    expect(ordinary.ok).toBe(true);
    if (ordinary.ok) expect(ordinary.dispatch.triggers).toBeUndefined();
  });

  test("an audit Task category supplies the audit facts to the dispatch", () => {
    const audit = resolveAssignmentDispatch({ executeAs: "code-reviewer", taskCategory: "audit" });
    expect(audit.ok).toBe(true);
    if (!audit.ok) return;
    expect(audit.dispatch.triggers).toEqual(["review-audit", "audit-mode"]);
    expect(audit.dispatch.method).toBe("bounded-unit");
    expect(audit.dispatch.writable).toBe(false);

    const suffixed = resolveAssignmentDispatch({ executeAs: "code-reviewer", taskCategory: "audit (secondary)" });
    expect(suffixed.ok).toBe(true);
    if (suffixed.ok) expect(suffixed.dispatch.triggers).toEqual(["review-audit", "audit-mode"]);

    const ordinary = resolveAssignmentDispatch({ executeAs: "fullstack-dev", taskCategory: "docs" });
    expect(ordinary.ok).toBe(true);
    if (ordinary.ok) expect(ordinary.dispatch.triggers).toBeUndefined();
  });
});


describe("closure chapter type", () => {
  test("a malformed identity-owned declaration refuses before closure interpolation", () => {
    const declared = declaredFixture().map((row) =>
      row.role_id === "code-reviewer" && row.load_class === "identity-owned"
        ? ({ ...row, chapter: { toString: null } } as unknown as CapabilityDeclaration)
        : row,
    );
    let checked: ReturnType<typeof validateClosure> | undefined;
    expect(() => {
      checked = validateClosure("code-reviewer", [identityEntry], { declarations: declared });
    }).not.toThrow();
    expect(checked?.ok).toBe(false);
    if (checked !== undefined) expect(refusalCodes(checked)).toContain("roles.capability.chapter.type");

    let unit: ReturnType<typeof runBoundedUnit> | undefined;
    expect(() => {
      unit = runBoundedUnit(
        "code-reviewer",
        [identityEntry],
        { mode: "read-only", taskFacts: {}, presetDecision: "direct" },
        { declarations: declared },
      );
    }).not.toThrow();
    expect(unit?.ok).toBe(false);
    if (unit !== undefined && !unit.ok) expect(unit.refusal.code).toBe("roles.capability.chapter.type");
  });

  test("selected closure chapters must be strings before any lookup", () => {
    for (const chapter of [null, 42, { toString: null }]) {
      const malformed = { ...identityEntry, chapter } as unknown as SelectedCapability;
      const declared = declaredFixture();
      const checked = validateClosure("code-reviewer", [malformed], { declarations: declared });
      expect(checked.ok).toBe(false);
      expect(refusalCodes(checked)).toContain("roles.capability.chapter.type");

      const unit = runBoundedUnit(
        "code-reviewer",
        [malformed],
        { mode: "read-only", taskFacts: {}, presetDecision: "direct" },
        { declarations: declared },
      );
      expect(unit.ok).toBe(false);
      if (!unit.ok) expect(unit.refusal.code).toBe("roles.capability.chapter.type");
    }
  });

  test("an object declaration chapter refuses without interpolating it", () => {
    const declaration = {
      role_id: "code-reviewer",
      load_class: "task-selected",
      target: "fixture-skill",
      chapter: { toString: null },
      trigger: "review",
      delegation: "forbidden",
    } as unknown as CapabilityDeclaration;
    let result: GateResult | undefined;
    expect(() => {
      result = validateCapabilityDeclarations([declaration]);
    }).not.toThrow();
    expect(result?.ok).toBe(false);
    if (result !== undefined) expect(refusalCodes(result)).toContain("roles.capability.chapter.type");
  });
});

describe("effectiveDirectTriggers — non-branch prototyper notes writes", () => {
  test("prototyper writable drafts omit repo-write unless explicitly supplied while tracked writers still imply it", () => {
    expect(effectiveDirectTriggers("prototyper", "writable", ["design-system"])).toEqual(["design-system"]);
    expect(effectiveDirectTriggers("prototyper", "writable", ["design-system", "repo-write"])).toEqual(["design-system", "repo-write"]);
    expect(effectiveDirectTriggers("frontend-dev", "writable", ["ui"])).toEqual(["ui", "repo-write"]);
    expect(effectiveDirectTriggers("fullstack-dev", "writable", [])).toEqual(["repo-write"]);
    expect(effectiveDirectTriggers("frontend-dev", "read-only", ["ui"])).toEqual(["ui"]);

    const skillsRoot = join(import.meta.dir, "..", "..", "..", "skills");
    const rolesDir = join(skillsRoot, "mstar-roles");
    const draft = selectCapabilityClosure("prototyper", { triggers: effectiveDirectTriggers("prototyper", "writable", ["design-system"]) }, "direct");
    expect(draft.ok).toBe(true);
    if (!draft.ok) return;
    expect(draft.closure.map((row) => row.target)).not.toContain("mstar-branch-worktree");
    const run = runBoundedUnit("prototyper", draft.closure, { mode: "writable", presetDecision: "direct", taskFacts: { triggers: ["design-system"] } }, { rolesDir, skillsRoot });
    expect(run.ok).toBe(true);

    const tracked = selectCapabilityClosure("prototyper", { triggers: effectiveDirectTriggers("prototyper", "writable", ["design-system", "repo-write"]) }, "direct");
    expect(tracked.ok).toBe(true);
    if (!tracked.ok) return;
    expect(tracked.closure.map((row) => row.target)).toContain("mstar-branch-worktree");
    const trackedRun = runBoundedUnit("prototyper", tracked.closure, { mode: "writable", presetDecision: "direct", taskFacts: { triggers: ["design-system", "repo-write"] } }, { rolesDir, skillsRoot });
    expect(trackedRun.ok).toBe(true);
  });
});
