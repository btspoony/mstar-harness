/**
 * Engine role capability packs — canonical declaration schema, closure
 * validation, and the direct loader operations.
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
  PRESET_INDEPENDENT_CAPABILITIES,
  ROLE_CAPABILITY_DECLARATIONS,
  ROLE_OWNED_PREFIX,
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
import { COORDINATOR_SEAT, LAYER0_IDENTITIES, ROLE_MAPPING, SHARED_FAMILIES } from "../src/domains/lint/role-inventory.js";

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
const MALFORMED_TRIGGERS = [5, { token: "cli" }, "cli", [1], [null]];

function canonicalReference(roleId: string): string {
  const row = ROLE_MAPPING.find((entry) => entry.agentId === roleId);
  if (row === undefined) throw new Error(`inventory has no reference for ${roleId}`);
  return row.reference;
}

function withRoot(prefix: string, fn: (root: string) => void): void {
  const root = mkdtempSync(join(tmpdir(), prefix));
  try {
    fn(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function withFixture(fn: (paths: { rolesDir: string; skillsRoot: string }) => void): void {
  withRoot("mstar-role-packs-", (root) => {
    const rolesDir = join(root, "mstar-roles");
    const skillsRoot = join(root, "skills");
    mkdirSync(join(rolesDir, "references"), { recursive: true });
    writeFileSync(join(rolesDir, "references", "fixture.md"), "# Fixture role\n\n## Scope\n");
    writeFileSync(join(rolesDir, "references", "other.md"), "# Other role\n");
    writeFileSync(join(rolesDir, canonicalReference("code-reviewer")), "# Code reviewer\n");
    mkdirSync(join(skillsRoot, "fixture-skill"), { recursive: true });
    writeFileSync(join(skillsRoot, "fixture-skill", "SKILL.md"), "# Fixture skill\n\n## Evidence keep/delete rule\n\nBody.\n\n## Other chapter\n\nBody.\n");
    mkdirSync(join(skillsRoot, COORDINATOR_SEAT), { recursive: true });
    writeFileSync(join(skillsRoot, COORDINATOR_SEAT, "SKILL.md"), "# Coordinator\n");
    fn({ rolesDir, skillsRoot });
  });
}

const refusalCodes = (result: { violations: readonly { code: string }[] }): string[] => result.violations.map((v) => v.code);

function selectedClosure(roleId: string, triggers: string[], presetDecision: "direct" | "none" | "standard" = "standard"): SelectedCapability[] {
  const selection = selectCapabilityClosure(roleId, { triggers }, presetDecision);
  if (!selection.ok) throw new Error(`${roleId}: ${selection.refusal.message}`);
  return selection.closure;
}

const targetsOf = (roleId: string, triggers: string[], presetDecision: "direct" | "none" | "standard" = "standard"): string[] =>
  selectedClosure(roleId, triggers, presetDecision).map((row) => row.target);

function expectRefusal(
  result: { ok: true } | { ok: false; refusal: { code: string; message: string; fix: string } },
  code: string,
  fixToken?: string,
): void {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error(`expected refusal ${code}`);
  expect(result.refusal.code).toBe(code);
  if (fixToken !== undefined) expect(result.refusal.fix).toContain(fixToken);
}

const CODE_REVIEWER_REFERENCE = canonicalReference("code-reviewer");
const identityEntry: SelectedCapability = { role_id: "code-reviewer", load_class: "identity-owned", target: CODE_REVIEWER_REFERENCE };
const fullSkillEntry: SelectedCapability = { role_id: "code-reviewer", load_class: "task-selected", target: "fixture-skill" };
const chapterEntry: SelectedCapability = { ...fullSkillEntry, chapter: "Evidence keep/delete rule" };

const declaredFixture = (): CapabilityDeclaration[] => [
  { role_id: "code-reviewer", load_class: "identity-owned", target: CODE_REVIEWER_REFERENCE, delegation: "forbidden" },
  { role_id: "code-reviewer", load_class: "task-selected", target: "fixture-skill", trigger: "cli", delegation: "forbidden" },
  { role_id: "code-reviewer", load_class: "task-selected", target: "fixture-skill", chapter: "Evidence keep/delete rule", trigger: "sdd", delegation: "forbidden" },
  { role_id: "frontend-dev", load_class: "identity-owned", target: "references/other.md", delegation: "forbidden" },
  { role_id: "code-reviewer", load_class: "escalation-only", target: COORDINATOR_SEAT, delegation: "forbidden" },
];

describe("canonical inventory and declarations", () => {
  test.skipIf(CORPUS === null)("every canonical role selects and validates its identity closure and declarations", () => {
    for (const roleId of ROLE_IDS) {
      const selection = selectCapabilityClosure(roleId);
      if (!selection.ok) throw new Error(`${roleId}: ${selection.refusal.message}`);
      expect(selection.closure.map((row) => row.target)).toEqual(expect.arrayContaining([canonicalReference(roleId), SHARED_LEAF]));
      expect(selection.escalations.map((row) => row.target)).toContain(COORDINATOR_SEAT);
      expect(refusalCodes(validateClosure(roleId, selection.closure, { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT }))).toEqual([]);
    }
    expect(refusalCodes(validateCapabilityDeclarations(ROLE_CAPABILITY_DECLARATIONS, { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT }))).toEqual([]);
  });

  test("shipped capability asset matches engine SSOT; key order ignored, array order preserved", () => {
    const asset = JSON.parse(readFileSync(join(ROLES_DIR, "references", "capability-declarations.json"), "utf8")) as Record<string, unknown> & {
      declarations: CapabilityDeclaration[];
      triggerImplications: Record<string, unknown>;
    };
    expect(asset.declarations).toEqual(ROLE_CAPABILITY_DECLARATIONS);
    expect(asset.declarations.every((row) => row.role_id !== "project-manager")).toBe(true);
    expect(asset.coordinatorSeat).toBe(COORDINATOR_SEAT);
    expect(asset.layer0Identities).toEqual([...LAYER0_IDENTITIES]);
    expect(asset.triggers).toEqual(CAPABILITY_TRIGGER_FACTS);
    expect(asset.requestKinds).toEqual(DIRECT_REQUEST_KINDS);
    expect(asset.directExclusions).toEqual(Object.keys(DIRECT_STARTUP_EXCLUSIONS));
    expect(asset.presetRules).toEqual(CAPABILITY_PRESET_RULES);
    expect(asset.roleOwnedPrefix).toBe(ROLE_OWNED_PREFIX);
    expect(asset.triggerImplications).toEqual(TRIGGER_IMPLICATIONS);
    expect(asset.presetIndependent).toEqual(PRESET_INDEPENDENT_CAPABILITIES);

    const reordered = { ...asset, triggerImplications: Object.fromEntries(Object.entries(asset.triggerImplications).reverse()) };
    expect(refusalCodes(validateCapabilityAsset(reordered, { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT }))).toEqual([]);
    expect(refusalCodes(validateCapabilityAsset({ ...asset, declarations: [...asset.declarations].reverse() }, { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT }))).toContain("roles.capability.asset.stale");
  });

  test("inherited names are refused and every task-selected declaration names a documented trigger", () => {
    expectRefusal(resolveDirectRequest("code-reviewer", [], ["toString"]), "roles.direct.trigger.unknown");
    expectRefusal(resolveDirectRequest(undefined, ["constructor"]), "roles.direct.requestKind.unknown");
    const triggers = new Set(Object.keys(CAPABILITY_TRIGGER_FACTS));
    const taskRows = ROLE_CAPABILITY_DECLARATIONS.filter((row) => row.load_class === "task-selected");
    expect(taskRows.length).toBeGreaterThan(0);
    for (const row of taskRows) expect(typeof row.trigger === "string" && triggers.has(row.trigger)).toBe(true);
  });

  test.each<[string, string[], "direct" | "none" | "standard", string[], string[]]>([
    ["code-reviewer", ["standard", "sdd"], "standard", ["references/code-reviewer.md", SHARED_LEAF, "mstar-sdd", "mstar-coding-behavior"], ["mstar-audit", "mstar-branch-worktree"]],
    ["code-reviewer", ["standard", "review-audit"], "standard", ["mstar-audit"], ["mstar-sdd", "mstar-branch-worktree"]],
    ["code-reviewer", ["pr-review"], "standard", ["mstar-audit", "mstar-branch-worktree"], ["mstar-sdd"]],
    ["code-reviewer", ["review-audit", "prose"], "standard", ["mstar-audit", "mstar-prose"], []],
    ["fullstack-dev", ["standard"], "standard", ["references/fullstack-dev-shared.md", SHARED_LEAF, "mstar-coding-behavior"], ["mstar-branch-worktree", "mstar-design-md", "mstar-phase-gates", "mstar-use-cli", "mstar-verification"]],
    ["fullstack-dev", ["standard", "repo-write", "ui", "phase-gate", "cli"], "standard", ["mstar-branch-worktree", "mstar-design-md", "mstar-phase-gates", "mstar-use-cli"], []],
    ["qc-specialist", ["standard"], "standard", ["references/qc-specialist/reviewer-workflow.md", "references/qc-specialist/reviewer-checklist.md", "references/qc-specialist/report-template.md", "mstar-artifacts"], ["references/qc-specialist/deep-review-lenses.md", "mstar-design-md"]],
    ["qc-specialist", ["standard", "deep-lens", "ui"], "standard", ["references/qc-specialist/deep-review-lenses.md", "mstar-design-md"], []],
    ["ops-engineer", [], "standard", ["mstar-coding-behavior"], ["mstar-e2e"]],
    ["ops-engineer", ["e2e"], "standard", ["mstar-e2e", "mstar-verification"], []],
    ["ops-engineer", ["e2e"], "none", [], ["mstar-verification"]],
    ["writing-specialist", [], "standard", [], ["mstar-prose", "mstar-doc-corpus", "mstar-use-cli"]],
    ["writing-specialist", ["doc-corpus", "cli"], "standard", ["mstar-doc-corpus", "mstar-use-cli"], []],
    ["writing-specialist", ["prose"], "standard", ["mstar-prose"], ["mstar-doc-corpus"]],
    ["architect", [], "standard", ["mstar-harness-core", "mstar-dispatch-gates", "mstar-host", "mstar-doc-corpus"], ["mstar-phase-gates", "mstar-branch-worktree"]],
    ["architect", [], "none", ["references/architect.md"], ["mstar-harness-core", "mstar-doc-corpus"]],
    ["architect", ["ui"], "standard", ["mstar-design-md"], []],
    ["prompt-engineer", ["skill-authoring"], "standard", ["mstar-skill-authoring"], []],
    ["prompt-engineer", ["paths"], "standard", ["mstar-conventions"], ["mstar-phase-gates"]],
    ["prompt-engineer", ["harness-text"], "standard", ["mstar-phase-gates"], ["mstar-conventions"]],
    ["prompt-engineer", ["harness-text"], "direct", ["mstar-artifacts"], ["mstar-phase-gates"]],
    ["prompt-engineer", ["harness-text"], "none", [], ["mstar-phase-gates"]],
  ])("role %s with %j (%s) includes/excludes expected targets", (roleId, triggers, preset, includes, excludes) => {
    const loaded = targetsOf(roleId, triggers, preset);
    for (const target of includes) expect(loaded).toContain(target);
    for (const target of excludes) expect(loaded).not.toContain(target);
  });

  test("prose request kind, high-risk ops, assigned contracts, none preset, and shared leaf optional contracts", () => {
    const prose = resolveDirectRequest(undefined, ["prose"]);
    expect(prose.ok && [prose.roleId, prose.triggers.includes("prose")]).toEqual(["writing-specialist", true]);

    const checklist = { role_id: "ops-engineer", load_class: "task-selected" as const, target: "references/qc-specialist/reviewer-checklist.md", chapter: "High-risk ops" };
    expect(selectedClosure("ops-engineer", ["high-risk"])).toContainEqual(checklist);
    expect(selectedClosure("ops-engineer", [])).not.toContainEqual(checklist);
    expect(selectedClosure("ops-engineer", ["high-risk"], "none")).toContainEqual(checklist);
    expect(targetsOf("ops-engineer", ["high-risk"], "none")).not.toContain("mstar-coding-behavior");

    const auditNone = selectedClosure("fullstack-dev", ["audit-mode", "repo-write"], "none");
    expect(auditNone).toContainEqual({ role_id: "fullstack-dev", load_class: "task-selected", target: "references/_shared/leaf-optional-contracts.md", chapter: "Audit mode" });
    expect(auditNone.map((r) => r.target)).not.toContain("mstar-branch-worktree");
    expect(auditNone.map((r) => r.target)).toContain("references/fullstack-dev-shared.md");
    expect(selectedClosure("writing-specialist", ["plan-documentation"], "none")).toContainEqual({ role_id: "writing-specialist", load_class: "task-selected", target: "references/_shared/leaf-optional-contracts.md", chapter: "Plan and documentation" });
    expect(targetsOf("qc-specialist", ["deep-lens"], "none")).toContain("references/qc-specialist/deep-review-lenses.md");

    const revNone = selectedClosure("code-reviewer", ["standard", "review-audit", "pr-review"], "none");
    expect(revNone.every((r) => r.load_class === "identity-owned")).toBe(true);
    expect(revNone.map((r) => r.target)).toContain("references/code-reviewer.md");
    expect(revNone.map((r) => r.target)).not.toContain("mstar-audit");

    const base = targetsOf("fullstack-dev", [], "standard");
    expect(base).toContain(SHARED_LEAF);
    expect(base).not.toContain("references/_shared/leaf-optional-contracts.md");
    const plan = selectedClosure("fullstack-dev", ["plan-documentation"], "standard");
    expect(plan).toContainEqual({ role_id: "fullstack-dev", load_class: "task-selected", target: "references/_shared/leaf-optional-contracts.md", chapter: "Plan and documentation" });
    expect(plan.some((r) => r.chapter === "Audit mode")).toBe(false);
    const both = selectedClosure("fullstack-dev", ["plan-documentation", "audit-mode"], "none");
    expect(both.map((r) => r.chapter)).toEqual(expect.arrayContaining(["Plan and documentation", "Audit mode"]));
    expect(both.map((r) => r.target)).not.toContain("mstar-coding-behavior");
  });

  test.skipIf(CORPUS === null)("owner-choice advice, feedback-export, and declared cross-role chapter rules", () => {
    const corpus = { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT };
    expect(refusalCodes(validateClosure("code-reviewer", selectedClosure("code-reviewer", ["pr-review"]), corpus))).toEqual([]);

    for (const roleId of ["prototyper", "architect", "fullstack-dev", "fullstack-dev-2", "frontend-dev", "ops-engineer"] as const) {
      expect(targetsOf(roleId, [])).not.toContain("mstar-solution-options");
      const advice = selectedClosure(roleId, ["owner-choice"]);
      expect(advice.map((r) => r.target)).toContain("mstar-solution-options");
      expect(advice.map((r) => r.target)).not.toContain("mstar-phase-gates");
      expect(refusalCodes(validateClosure(roleId, advice, corpus))).toEqual([]);
      expect(targetsOf(roleId, ["owner-choice"], "none")).toContain("mstar-solution-options");
    }
    const reviewerAdvice = selectedClosure("code-reviewer", ["owner-choice"]);
    expect(reviewerAdvice.map((r) => r.target)).not.toContain("mstar-solution-options");
    expect(refusalCodes(validateClosure("code-reviewer", [...reviewerAdvice, { role_id: "code-reviewer", load_class: "task-selected", target: "mstar-solution-options" }], corpus))).toContain("roles.closure.target.undeclared");

    const requiredPath = readFileSync(join(SKILLS_ROOT, "mstar-solution-options", "SKILL.md"), "utf8").split("## References")[0];
    expect(requiredPath).toContain("agent-oriented size");
    expect(requiredPath).not.toContain("mstar-conventions");
    expect(requiredPath).not.toContain("mstar-harness-core");

    expect(targetsOf("fullstack-dev", [])).not.toContain("mstar-feedback");
    expect(targetsOf("fullstack-dev", ["standard"])).not.toContain("mstar-feedback");
    const exported = selectedClosure("fullstack-dev", ["feedback-export"], "direct");
    expect(exported.map((r) => r.target)).toContain("mstar-feedback");
    expect(refusalCodes(validateClosure("fullstack-dev", exported, corpus))).toEqual([]);
    expect(targetsOf("fullstack-dev", ["feedback-export"], "none")).not.toContain("mstar-feedback");
    const qcFamily = SHARED_FAMILIES.find((family) => family.family === "qc-specialist")?.memberIds ?? [];
    for (const roleId of ["code-reviewer", "verifier", ...qcFamily]) expect(targetsOf(roleId, ["feedback-export"])).not.toContain("mstar-feedback");
    expect(refusalCodes(validateClosure("code-reviewer", [...selectedClosure("code-reviewer", []), { role_id: "code-reviewer", load_class: "task-selected", target: "mstar-feedback" }], corpus))).toContain("roles.closure.target.undeclared");
    const bare = resolveDirectRequest(undefined, ["feedback-export"]);
    expect(bare.ok && [bare.roleId, bare.triggers.includes("feedback-export")]).toEqual(["writing-specialist", true]);
    if (bare.ok) expect(targetsOf(bare.roleId, bare.triggers, "direct")).toContain("mstar-feedback");

    const highRisk = { role_id: "ops-engineer", load_class: "task-selected" as const, target: "references/qc-specialist/reviewer-checklist.md", chapter: "High-risk ops" };
    const opsSelection = selectedClosure("ops-engineer", ["high-risk"], "standard");
    expect(opsSelection).toContainEqual(highRisk);
    expect(refusalCodes(validateClosure("ops-engineer", opsSelection, corpus))).toEqual([]);
    expect(refusalCodes(validateClosure("ops-engineer", [highRisk], { declarations: ROLE_CAPABILITY_DECLARATIONS.filter((r) => r.role_id === "qc-specialist") }))).toContain("roles.closure.target.undeclared");
  });
});

describe("declaration schema", () => {
  const base: CapabilityDeclaration = { role_id: "code-reviewer", load_class: "identity-owned", target: CODE_REVIEWER_REFERENCE, delegation: "forbidden" };

  test.each<[CapabilityDeclaration[], string, string | undefined]>([
    [[{ ...base, note: "x" } as CapabilityDeclaration], "roles.capability.field.unknown", undefined],
    [[{ ...base, authority: "writable" } as unknown as CapabilityDeclaration], "roles.capability.authority.widen", "roles.capability.field.unknown"],
    [[{ ...base, target: `role:${COORDINATOR_SEAT}` }], "roles.capability.target.unknown", undefined],
    [[{ role_id: "code-reviewer", load_class: "task-selected", target: `role:${COORDINATOR_SEAT}`, trigger: "cli" }], "roles.capability.target.unknown", undefined],
    [[{ ...base, load_class: "escalation-only", target: `role:${COORDINATOR_SEAT}` }], "roles.capability.target.unknown", undefined],
    [[{ ...base, role_id: "architect-2" }], "roles.capability.role.unknown", undefined],
    [[{ ...base, load_class: "always" as CapabilityDeclaration["load_class"] }], "roles.capability.loadClass", undefined],
    [[{ ...base, target: "" }], "roles.capability.target.missing", undefined],
    [[{ ...base, load_class: "task-selected", target: "mstar-fixture" }], "roles.capability.trigger.missing", undefined],
    [[base, { ...base }], "roles.capability.duplicate", undefined],
    [[{ ...base, delegation: "allowed" as CapabilityDeclaration["delegation"] }], "roles.capability.delegation", undefined],
    [[{ role_id: "code-reviewer", load_class: "identity-owned" } as CapabilityDeclaration], "roles.capability.target.missing", undefined],
    [[{ role_id: "code-reviewer", load_class: "identity-owned", target: 42 } as unknown as CapabilityDeclaration], "roles.capability.target.missing", undefined],
    [[{ role_id: "fullstack-dev", load_class: "identity-owned", target: "role:frontend-dev" }, { role_id: "frontend-dev", load_class: "identity-owned", target: 7 } as unknown as CapabilityDeclaration], "roles.capability.target.missing", undefined],
    [[{ ...base, load_class: "task-selected", target: "mstar-fixture", trigger: "repo-writ" }], "roles.capability.trigger.unknown", undefined],
    [[{ ...base, role_id: "fullstack-dev", target: "role:frontend-dev" }, { ...base, role_id: "frontend-dev", target: "role:fullstack-dev" }, { ...base, target: CODE_REVIEWER_REFERENCE }], "roles.capability.cycle", undefined],
  ])("rejects invalid declaration with %s", (decls, expectedCode, absentCode) => {
    const codes = refusalCodes(validateCapabilityDeclarations(decls));
    expect(codes).toContain(expectedCode);
    if (absentCode) expect(codes).not.toContain(absentCode);
  });

  test("corpus-backed schema checks: escalation skill, duplicate load classes, chapters, rootless, and non-string chapters", () => {
    withFixture((opts) => {
      expect(refusalCodes(validateCapabilityDeclarations([{ ...base, load_class: "escalation-only", target: COORDINATOR_SEAT }], opts))).toEqual([]);
      expectRefusal(selectCapabilityClosure("code-reviewer", {}, "standard", [{ role_id: "code-reviewer", load_class: "task-selected", target: `role:${COORDINATOR_SEAT}`, trigger: "cli" }]), "roles.capability.target.unknown");

      const chapter = "Evidence keep/delete rule";
      const dupClass: CapabilityDeclaration[] = [
        base,
        { role_id: "code-reviewer", load_class: "identity-owned", target: "fixture-skill", chapter, delegation: "forbidden" },
        { role_id: "code-reviewer", load_class: "task-selected", target: "fixture-skill", chapter, trigger: "cli" },
      ];
      expect(refusalCodes(validateCapabilityDeclarations(dupClass, opts))).toContain("roles.capability.duplicate");
      const dupClosure = refusalCodes(validateClosure("code-reviewer", [identityEntry, { role_id: "code-reviewer", load_class: "identity-owned", target: "fixture-skill", chapter }, { role_id: "code-reviewer", load_class: "task-selected", target: "fixture-skill", chapter }], { ...opts, declarations: dupClass }));
      expect(dupClosure).toContain("roles.capability.duplicate");
      expect(dupClosure).not.toContain("roles.closure.loadClass.mismatch");

      expect(refusalCodes(validateCapabilityDeclarations([{ ...base, load_class: "task-selected", target: "missing-skill", trigger: "cli" }], opts))).toContain("roles.capability.target.unknown");
      expect(refusalCodes(validateCapabilityDeclarations([{ ...base, load_class: "task-selected", target: "fixture-skill", chapter, trigger: "cli" }], opts))).toEqual([]);
      expect(refusalCodes(validateCapabilityDeclarations([{ ...base, load_class: "task-selected", target: "fixture-skill", chapter: "Retired chapter", trigger: "cli" }], opts))).toContain("roles.capability.chapter.missing");

      const unverifiable: CapabilityDeclaration = { ...base, load_class: "task-selected", target: "nonexistent-skill", chapter: "missing", trigger: "cli" };
      const rootless = validateCapabilityDeclarations([unverifiable]);
      expect(refusalCodes(rootless)).toContain("roles.corpus.incomplete");
      expect(refusalCodes(rootless)).not.toContain("roles.capability.target.unknown");
      expect(refusalCodes(validateCapabilityDeclarations([unverifiable], opts))).toContain("roles.capability.target.unknown");
      expect(refusalCodes(validateCapabilityDeclarations([{ ...base, target: "references/fixture.md" }], { rolesDir: opts.rolesDir }))).not.toContain("roles.corpus.incomplete");
      expect(refusalCodes(validateCapabilityDeclarations([{ ...base, target: "fixture-skill" }], { rolesDir: opts.rolesDir }))).toContain("roles.corpus.incomplete");

      const chaptered: CapabilityDeclaration = { ...base, chapter: "Code reviewer" };
      expect(refusalCodes(validateCapabilityDeclarations([chaptered], opts))).toContain("roles.capability.identity.chaptered");
      expectRefusal(selectCapabilityClosure("code-reviewer", {}, "none", [chaptered]), "roles.capability.identity.chaptered");

      for (const badChapter of [42, null, { toString: null }]) {
        const decl = { ...base, load_class: "task-selected", target: "fixture-skill", chapter: badChapter, trigger: "cli" } as unknown as CapabilityDeclaration;
        expect(refusalCodes(validateCapabilityDeclarations([decl]))).toContain("roles.capability.chapter.type");
        expect(refusalCodes(validateCapabilityDeclarations([decl], opts))).toContain("roles.capability.chapter.type");
      }

      const asset = JSON.parse(readFileSync(join(ROLES_DIR, "references", "capability-declarations.json"), "utf8")) as { declarations: Array<Record<string, unknown>> };
      const checklist = asset.declarations.find((row) => row["target"] === "references/qc-specialist/reviewer-checklist.md");
      if (checklist !== undefined) checklist["chapter"] = { toString: null };
      const assetCodes = refusalCodes(validateCapabilityAsset(asset, { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT }));
      expect(assetCodes).toContain("roles.capability.chapter.type");
      expect(assetCodes).not.toContain("roles.capability.asset.invalid");
    });
  });
});

describe("resolveRoleBinding & selectCapabilityClosure", () => {
  test("binding precedence, inference, malformed/unknown refusals, and Layer 0 refusal", () => {
    expect(resolveRoleBinding("qc-specialist", { namedRoleIds: ["fullstack-dev"] })).toEqual({ ok: true, roleId: "qc-specialist", source: "explicit" });
    expect(resolveRoleBinding("qc-specialist", { namedRoleIds: ["code-reviewer", "architect-2"] })).toEqual({ ok: true, roleId: "qc-specialist", source: "explicit" });
    expect(resolveRoleBinding(undefined, { namedRoleIds: ["frontend-dev"] })).toEqual({ ok: true, roleId: "frontend-dev", source: "inferred" });
    expectRefusal(resolveRoleBinding("architect-2"), "roles.binding.explicit.unknown", "architect");
    expectRefusal(resolveRoleBinding("Full Stack Dev"), "roles.binding.malformed");
    expectRefusal(resolveRoleBinding("", { namedRoleIds: ["frontend-dev"] }), "roles.binding.malformed");
    expectRefusal(resolveRoleBinding(undefined, {}), "roles.binding.inferred.missing", ROLE_IDS[0]);
    for (const value of [42, { role: "architect" }] as unknown as string[]) expectRefusal(resolveRoleBinding(value), "roles.binding.malformed", ROLE_IDS[0]);
    for (const namedRoleIds of [7, "code-reviewer", [1]]) {
      const result = resolveRoleBinding(undefined, { namedRoleIds } as unknown as RoleBindingFacts);
      expectRefusal(result, "roles.binding.malformed");
      if (!result.ok) expect(result.refusal.message).toContain("namedRoleIds");
    }
    expectRefusal(resolveRoleBinding(undefined, { namedRoleIds: ["code-reviewer", "frontend-dev"] }), "roles.binding.inferred.ambiguous", "role=");
    expectRefusal(resolveRoleBinding(undefined, { namedRoleIds: ["code-reviewer", "architect-2"] }), "roles.binding.inferred.unknown");
    for (const identity of LAYER0_IDENTITIES) expectRefusal(resolveDirectRequest(identity), "roles.binding.layer0-identity", identity);
    expect(resolveRoleBinding("pm").ok).toBe(false);
    expect(resolveRoleBinding("drt").ok).toBe(false);
    expectRefusal(selectCapabilityClosure("architect-2"), "roles.capability.role.unknown", ROLE_IDS[0]);
  });

  test("verification collection vs judgment separation, presets, escalations, and invalid declarations", () => {
    const collector = selectedClosure("frontend-dev", ["evidence-collection"], "direct");
    expect(collector.find((r) => r.target === "mstar-verification")?.chapter).toBe("Execution");
    expect(collector.map((r) => r.target)).not.toContain("references/verifier-methods.md");
    expect(collector.map((r) => r.target)).not.toContain("mstar-e2e");
    expect(targetsOf("frontend-dev", ["repo-write"], "direct")).not.toContain("mstar-verification");

    for (const preset of ["direct", "none"] as const) {
      const judge = selectedClosure("verifier", [], preset);
      expect(judge.map((r) => r.target)).toContain("references/verifier-methods.md");
      expect(judge.some((r) => r.target === "mstar-verification" && r.chapter === "Execution")).toBe(false);
      if (preset === "none") expect(judge.map((r) => r.target)).not.toContain("mstar-verification");
      expect(refusalCodes(validateClosure("verifier", judge, { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT }))).toEqual([]);
    }
    const e2e = selectedClosure("ops-engineer", ["e2e"], "direct");
    expect(e2e.map((r) => r.target)).toContain("mstar-e2e");
    expect(e2e.find((r) => r.target === "mstar-verification")?.chapter).toBe("Execution");
    expect(e2e.map((r) => r.target)).not.toContain("references/verifier-methods.md");
    const forbiddenJudge = selectedClosure("verifier", ["evidence-collection"], "direct");
    expect(forbiddenJudge.map((r) => r.target)).not.toContain("references/evidence-collection.md");
    expect(forbiddenJudge.some((r) => r.target === "mstar-verification" && r.chapter === "Execution")).toBe(false);
    const noneCollector = selectedClosure("frontend-dev", ["evidence-collection"], "none");
    expect(noneCollector.map((r) => r.target)).not.toContain("mstar-verification");
    expect(noneCollector).toContainEqual({ role_id: "frontend-dev", load_class: "task-selected", target: "references/evidence-collection.md", chapter: "Producer observation" });
    const visualJudge = selectedClosure("verifier", ["design-system", "evidence-collection"], "direct");
    expect(visualJudge.some((r) => r.target === "mstar-verification" && r.chapter === "Evaluation")).toBe(true);
    expect(visualJudge.map((r) => r.target)).not.toContain("mstar-design-system");
    expect(visualJudge.some((r) => r.target === "mstar-verification" && r.chapter === "Execution")).toBe(false);

    const decls: CapabilityDeclaration[] = [
      { role_id: "code-reviewer", load_class: "identity-owned", target: CODE_REVIEWER_REFERENCE },
      { role_id: "code-reviewer", load_class: "task-selected", target: "fixture-skill", trigger: "cli" },
    ];
    const std = selectCapabilityClosure("code-reviewer", { triggers: ["cli"] }, "standard", decls);
    const none = selectCapabilityClosure("code-reviewer", { triggers: ["cli"] }, "none", decls);
    expect(std.ok && none.ok && none.closure.length < std.closure.length && none.closure.every((r) => r.load_class === "identity-owned")).toBe(true);
    expectRefusal(selectCapabilityClosure("code-reviewer", { triggers: ["unrelated"] }, "standard", decls), "roles.direct.trigger.unknown");
    expectRefusal(selectCapabilityClosure("code-reviewer", {}, "none", [{ role_id: "code-reviewer", load_class: "always" as CapabilityDeclaration["load_class"], target: CODE_REVIEWER_REFERENCE }]), "roles.capability.loadClass");
    expectRefusal(selectCapabilityClosure("code-reviewer", {}, "none", [{ role_id: "code-reviewer", load_class: "identity-owned", target: CODE_REVIEWER_REFERENCE, authority: "writable" } as unknown as CapabilityDeclaration]), "roles.capability.authority.widen");
    expectRefusal(selectCapabilityClosure("code-reviewer", {}, "none", []), "roles.capability.identity.missing", CODE_REVIEWER_REFERENCE);
    expectRefusal(selectCapabilityClosure("code-reviewer", {}, "standard", [{ role_id: "code-reviewer", load_class: "task-selected", target: "fixture-skill", trigger: "cli" }]), "roles.capability.identity.missing");
    const esc = selectCapabilityClosure("code-reviewer", {}, "standard");
    expect(esc.ok && esc.closure.every((r) => r.load_class !== "escalation-only") && esc.escalations.map((r) => r.target).includes(COORDINATOR_SEAT)).toBe(true);
  });
});

describe("validateClosure", () => {
  test("accepts declared chapter, rejects undeclared/cross-role/escalation/widening/mismatch/missing-identity/rootless", () => {
    expect(refusalCodes(validateClosure("code-reviewer", [identityEntry, chapterEntry], { declarations: declaredFixture() }))).toContain("roles.corpus.incomplete");
    expect(refusalCodes(validateClosure("architect-2", []))).toContain("roles.capability.role.unknown");

    withFixture(({ rolesDir, skillsRoot }) => {
      const options = { rolesDir, skillsRoot, declarations: declaredFixture() };
      expect(refusalCodes(validateClosure("code-reviewer", [identityEntry, fullSkillEntry, chapterEntry], options))).toEqual([]);
      expect(refusalCodes(validateClosure("code-reviewer", [identityEntry, { role_id: "code-reviewer", load_class: "identity-owned", target: "mstar-unrelated" }], options))).toContain("roles.closure.target.undeclared");
      const cross = validateClosure("code-reviewer", [identityEntry, { role_id: "code-reviewer", load_class: "identity-owned", target: "references/other.md" }], options);
      expect(cross.violations.find((v) => v.code === "roles.closure.target.undeclared")?.message).toContain("undeclared cross-role load");
      expect(refusalCodes(validateClosure("code-reviewer", [identityEntry, { ...chapterEntry, chapter: "Retired chapter" }], options))).toContain("roles.closure.chapter.undeclared");
      expect(refusalCodes(validateClosure("code-reviewer", [identityEntry, { role_id: "code-reviewer", load_class: "escalation-only", target: COORDINATOR_SEAT }], options))).toContain("roles.closure.escalation.loaded");
      expect(refusalCodes(validateClosure("code-reviewer", [identityEntry, { ...chapterEntry, authority: "writable" } as unknown as SelectedCapability], options))).toContain("roles.capability.authority.widen");
      expect(refusalCodes(validateClosure("code-reviewer", [identityEntry, { ...chapterEntry, load_class: "identity-owned" }], options))).toContain("roles.closure.loadClass.mismatch");
      expect(refusalCodes(validateClosure("code-reviewer", [chapterEntry], options))).toContain("roles.closure.identity.missing");
      expect(refusalCodes(validateClosure("code-reviewer", [], { rolesDir, skillsRoot, declarations: declaredFixture().filter((r) => !(r.role_id === "code-reviewer" && r.load_class === "identity-owned")) }))).toContain("roles.capability.identity.missing");
      expect(refusalCodes(validateClosure("code-reviewer", [{ ...identityEntry, chapter: "Code reviewer" }], options))).toContain("roles.closure.identity.missing");
      const chapteredDecls = declaredFixture().map((r) => (r.role_id === "code-reviewer" && r.load_class === "identity-owned" ? { ...r, chapter: "Code reviewer" } : r));
      expect(refusalCodes(validateClosure("code-reviewer", [{ ...identityEntry, chapter: "Code reviewer" }], { rolesDir, skillsRoot, declarations: chapteredDecls }))).toContain("roles.capability.identity.chaptered");

      rmSync(join(rolesDir, "references", "other.md"));
      expect(refusalCodes(validateClosure("code-reviewer", [identityEntry, fullSkillEntry], options))).toEqual([]);
      expect(refusalCodes(validateCapabilityDeclarations(declaredFixture(), { rolesDir, skillsRoot }))).toContain("roles.capability.target.unknown");

      const idFile = join(rolesDir, CODE_REVIEWER_REFERENCE);
      rmSync(idFile);
      mkdirSync(idFile);
      expect(refusalCodes(validateClosure("code-reviewer", [identityEntry], options))).toContain("roles.closure.target.unreadable");
    });
  });

  test("rejects fenced, nested-fence, and malformed-qualifier headings", () => {
    withFixture(({ rolesDir, skillsRoot }) => {
      const skill = join(skillsRoot, "fixture-skill", "SKILL.md");
      const check = (text: string): string[] => {
        writeFileSync(skill, text);
        return refusalCodes(validateClosure("code-reviewer", [identityEntry, chapterEntry], { rolesDir, skillsRoot, declarations: declaredFixture() }));
      };
      for (const bad of [
        "# Fixture\n\n```md\n## Evidence keep/delete rule\n```\n\n## Evidence keep/delete rule extension\n",
        "# Fixture\n\n````md\n```md\n## Evidence keep/delete rule\n```\n````\n",
        "# Fixture\n\n~~~md\n```md\n## Evidence keep/delete rule\n```\n~~~\n",
        "# Fixture\n\n````md\n```md\nbody\n```\n## Evidence keep/delete rule\n````\n",
        "# Fixture\n\n## Evidence keep/delete rule (archived) alternatives\n",
        "# Fixture\n\n## Evidence keep/delete rule: archived\n",
      ]) expect(check(bad)).toContain("roles.closure.chapter.missing");
      expect(check("# Fixture\n\n````md\nbody\n````\n\n## Evidence keep/delete rule\n")).toEqual([]);
      expect(check("# Fixture\n\n## Evidence keep/delete rule (archived)\n")).toEqual([]);
    });
  });
});

describe("runBoundedUnit", () => {
  test("bounded exit, escalation boundaries, mode, unvalidated closures, rootless, bypasses, and canonical order", () => {
    expectRefusal(runBoundedUnit("code-reviewer", [identityEntry], { mode: "admin" as "writable", taskFacts: {}, presetDecision: "direct" }), "roles.direct.mode");
    expectRefusal(runBoundedUnit("code-reviewer", [identityEntry, chapterEntry], { mode: "verification", taskFacts: { triggers: ["sdd"] }, presetDecision: "direct" }, { declarations: declaredFixture() }), "roles.corpus.incomplete");
    expectRefusal(runBoundedUnit("code-reviewer", [], { mode: "writable", presetDecision: "direct" } as unknown as BoundedUnitRequest), "roles.direct.taskFacts.malformed", "taskFacts");
    expectRefusal(runBoundedUnit("code-reviewer", [], null as unknown as BoundedUnitRequest), "roles.direct.request.malformed");

    withFixture(({ rolesDir, skillsRoot }) => {
      const options = { rolesDir, skillsRoot, declarations: declaredFixture() };
      const ok = runBoundedUnit("code-reviewer", [identityEntry, fullSkillEntry, chapterEntry], { mode: "verification", taskFacts: { triggers: ["cli", "sdd"] }, presetDecision: "direct" }, options);
      expect(ok.ok && [ok.exit.mode, ok.exit.closure.filter((r) => r.target === "fixture-skill").length]).toEqual(["verification", 2]);

      for (const intent of ["plan", "done", "delivery"] as const) expectRefusal(runBoundedUnit("code-reviewer", [identityEntry], { mode: "writable", intent, taskFacts: {}, presetDecision: "direct" }, options), "roles.direct.escalate", COORDINATOR_SEAT);
      expectRefusal(runBoundedUnit("code-reviewer", [identityEntry], { mode: "writable", intent: "iteration", taskFacts: {}, presetDecision: "direct" }, options), "roles.direct.escalate", "pm-iteration");

      for (const [closure, code] of [
        [[identityEntry, { role_id: "code-reviewer", load_class: "identity-owned", target: "references/other.md" }], "roles.closure.target.undeclared"],
        [[identityEntry, { role_id: "code-reviewer", load_class: "escalation-only", target: COORDINATOR_SEAT }], "roles.closure.escalation.loaded"],
        [[identityEntry, { ...chapterEntry, authority: "writable" } as unknown as SelectedCapability], "roles.capability.authority.widen"],
        [[identityEntry, { ...chapterEntry, load_class: "identity-owned" }], "roles.closure.loadClass.mismatch"],
        [[chapterEntry], "roles.closure.identity.missing"],
      ] as Array<[SelectedCapability[], string]>) {
        expectRefusal(runBoundedUnit("code-reviewer", closure, { mode: "writable", taskFacts: {}, presetDecision: "direct" }, options), code);
      }

      for (const [request, closure, code] of [
        [{ mode: "writable", taskFacts: {}, presetDecision: "standard" }, [identityEntry, fullSkillEntry], "roles.direct.preset.lead-only"],
        [{ mode: "writable", taskFacts: {}, presetDecision: "none" }, [identityEntry, fullSkillEntry], "roles.direct.closure.unselected"],
        [{ mode: "writable", taskFacts: { triggers: ["cli"] }, presetDecision: "none" }, [identityEntry, fullSkillEntry], "roles.direct.closure.unselected"],
        [{ mode: "writable", taskFacts: { triggers: ["ui"] }, presetDecision: "direct" }, [identityEntry, fullSkillEntry], "roles.direct.closure.unselected"],
        [{ mode: "writable", taskFacts: { triggers: ["cli"] }, presetDecision: "direct" }, [identityEntry], "roles.direct.closure.incomplete"],
      ] as Array<[BoundedUnitRequest, SelectedCapability[], string]>) {
        expectRefusal(runBoundedUnit("code-reviewer", closure, request, options), code);
      }
      expect(runBoundedUnit("code-reviewer", [identityEntry, fullSkillEntry], { mode: "writable", taskFacts: { triggers: ["cli"] }, presetDecision: "direct" }, options).ok).toBe(true);

      const req = { mode: "verification" as const, taskFacts: { triggers: ["cli", "sdd"] }, presetDecision: "direct" as const };
      const sel = selectCapabilityClosure("code-reviewer", req.taskFacts, req.presetDecision, declaredFixture());
      if (!sel.ok) throw new Error(sel.refusal.message);
      expectRefusal(runBoundedUnit("code-reviewer", [...sel.closure].reverse(), req, options), "roles.direct.closure.order");
      expectRefusal(runBoundedUnit("code-reviewer", [...sel.closure, sel.closure[0]!], req, options), "roles.direct.closure.order");
      const canonical = runBoundedUnit("code-reviewer", sel.closure, req, options);
      expect(canonical.ok && canonical.exit.closure).toEqual(sel.closure);

      for (const identity of LAYER0_IDENTITIES) expectRefusal(runBoundedUnit(identity, [], { mode: "read-only", taskFacts: {}, presetDecision: "direct" }, { rolesDir, skillsRoot }), "roles.direct.layer0-identity", identity);
    });
  });

  test("unknown/malformed presets and triggers refuse without throwing", () => {
    for (const preset of ["toString", "constructor", "standerd", ""]) {
      expectRefusal(selectCapabilityClosure("code-reviewer", {}, preset as "direct"), "roles.direct.preset.unknown");
      expectRefusal(runBoundedUnit("code-reviewer", [identityEntry], { mode: "read-only", taskFacts: {}, presetDecision: preset as "direct" }, { declarations: declaredFixture() }), "roles.direct.preset.unknown");
    }
    for (const trigger of ["typo", "toString", "constructor"]) expectRefusal(selectCapabilityClosure("code-reviewer", { triggers: [trigger] }, "direct"), "roles.direct.trigger.unknown");
    for (const triggers of MALFORMED_TRIGGERS) {
      const sel = selectCapabilityClosure("code-reviewer", { triggers } as unknown as TaskFacts);
      expectRefusal(sel, "roles.direct.taskFacts.malformed");
      if (!sel.ok) expect(sel.refusal.message).toContain("triggers");
      const run = runBoundedUnit("code-reviewer", [], { mode: "read-only", taskFacts: { triggers }, presetDecision: "direct" } as unknown as BoundedUnitRequest);
      expectRefusal(run, "roles.direct.taskFacts.malformed");
      if (!run.ok) expect(run.refusal.message).toContain("triggers");
    }

    const complete = selectedClosure("code-reviewer", [], "direct");
    const opts = { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT };
    for (const request of [
      { mode: "writable", taskFacts: {} },
      { mode: "writable", taskFacts: {}, presetDecision: undefined },
      { mode: "writable", taskFacts: {}, presetDecision: { toString: null } },
    ] as unknown as BoundedUnitRequest[]) {
      let result: BoundedUnitResult | undefined;
      expect(() => { result = runBoundedUnit("code-reviewer", complete, request, opts); }).not.toThrow();
      if (result) expectRefusal(result, "roles.direct.preset.unknown", "preset");
    }
    const standalone = selectCapabilityClosure("code-reviewer", {}, undefined);
    const implicitStandard = selectCapabilityClosure("code-reviewer", {}, "standard");
    expect(standalone.ok && implicitStandard.ok && standalone.closure).toEqual(implicitStandard.ok ? implicitStandard.closure : null);
  });

  test.skipIf(CORPUS === null)("writable unit derives repo-write and unknown trigger refuses through runner", () => {
    const opts = { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT };
    const withoutWrite = selectedClosure("fullstack-dev", [], "direct");
    expect(withoutWrite.map((r) => r.target)).not.toContain("mstar-branch-worktree");
    const omitted = runBoundedUnit("fullstack-dev", withoutWrite, { mode: "writable", taskFacts: {}, presetDecision: "direct" }, opts);
    expectRefusal(omitted, "roles.direct.closure.incomplete");
    if (!omitted.ok) expect(omitted.refusal.message).toContain("mstar-branch-worktree");

    const req: BoundedUnitRequest = { mode: "writable", taskFacts: {}, presetDecision: "direct" };
    const withWrite = selectedClosure("fullstack-dev", ["repo-write"], "direct");
    const ok = runBoundedUnit("fullstack-dev", withWrite, req, opts);
    expect(ok.ok && ok.exit.closure.map((r) => r.target).includes("mstar-branch-worktree")).toBe(true);
    expect(req.taskFacts).toEqual({});

    expectRefusal(runBoundedUnit("code-reviewer", selectedClosure("code-reviewer", [], "direct"), { mode: "read-only", taskFacts: { triggers: ["typo"] }, presetDecision: "direct" }, opts), "roles.direct.trigger.unknown");
  });
});

describe("Assignment dispatch hardening, chapter types, and prototyper notes writes", () => {
  test("existing report paths aliasing the diff refuse by filesystem identity", () => {
    withRoot("mstar-alias-", (dir) => {
      const diff = join(dir, "branch.diff");
      writeFileSync(diff, "diff");
      const link = join(dir, "report.md");
      symlinkSync(diff, link);
      expectRefusal(resolveAssignmentDispatch({ executeAs: "code-reviewer", executionMode: "sdd", reviewPackagePath: diff, reviewReportPath: link }), "roles.assignment.review.report.alias");
      const privatePath = `/private${diff}`;
      if (existsSync(privatePath)) {
        expectRefusal(resolveAssignmentDispatch({ executeAs: "code-reviewer", executionMode: "sdd", reviewPackagePath: diff, reviewReportPath: privatePath }), "roles.assignment.review.report.alias");
      }
    });
  });

  test("named lists, owner-choice independence, evidence-collection, and audit Task categories", () => {
    const e2eAbsent = targetsOf("ops-engineer", ["high-risk"], "direct");
    expect(e2eAbsent).not.toContain("mstar-e2e");
    const filtered = selectCapabilityClosure("ops-engineer", { triggers: ["high-risk"], skills: ["mstar-e2e"] }, "direct");
    expect(filtered.ok && filtered.closure.map((r) => r.target)).toContain("references/qc-specialist/reviewer-checklist.md");
    const present = selectCapabilityClosure("ops-engineer", { triggers: ["e2e"], skills: ["mstar-e2e"] }, "direct");
    expect(present.ok && present.closure.map((r) => r.target)).toContain("mstar-e2e");

    for (const preset of ["direct", "none"] as const) {
      const advice = selectCapabilityClosure("fullstack-dev", { triggers: ["owner-choice"], skills: ["mstar-use-cli"] }, preset);
      expect(advice.ok && advice.closure.map((r) => r.target)).toContain("mstar-solution-options");
    }
    const noAdvice = selectCapabilityClosure("fullstack-dev", { skills: ["mstar-use-cli"] }, "direct");
    expect(noAdvice.ok && noAdvice.closure.map((r) => r.target).includes("mstar-solution-options")).toBe(false);

    const collected = resolveAssignmentDispatch({ executeAs: "frontend-dev", taskCategory: "evidence-collection", executionMode: "inline" });
    expect(collected.ok && collected.dispatch.triggers).toEqual(["evidence-collection"]);
    if (collected.ok) {
      const c = selectCapabilityClosure(collected.dispatch.roleId, { triggers: collected.dispatch.triggers, skills: collected.dispatch.skills }, collected.dispatch.preset);
      expect(c.ok && c.closure.find((r) => r.target === "mstar-verification")?.chapter).toBe("Execution");
      expect(c.ok && c.closure.map((r) => r.target).includes("mstar-e2e")).toBe(false);
    }
    const judged = resolveAssignmentDispatch({ executeAs: "verifier", taskCategory: "evidence-collection" });
    if (judged.ok) {
      const jc = selectCapabilityClosure(judged.dispatch.roleId, { triggers: judged.dispatch.triggers }, judged.dispatch.preset);
      expect(jc.ok && jc.closure.map((r) => r.target).includes("references/evidence-collection.md")).toBe(false);
      expect(jc.ok && jc.closure.some((r) => r.target === "mstar-verification" && r.chapter === "Execution")).toBe(false);
    }
    expect(resolveAssignmentDispatch({ executeAs: "ops-engineer", taskCategory: "evidence-collection" })).toMatchObject({ ok: true, dispatch: { triggers: ["evidence-collection"] } });
    expect(resolveAssignmentDispatch({ executeAs: "frontend-dev", taskCategory: "logic" })).toMatchObject({ ok: true });

    for (const taskCategory of ["audit", "audit (secondary)"]) {
      const audit = resolveAssignmentDispatch({ executeAs: "code-reviewer", taskCategory });
      expect(audit).toMatchObject({ ok: true, dispatch: { triggers: ["review-audit", "audit-mode"], method: "bounded-unit", writable: false } });
    }
    const docs = resolveAssignmentDispatch({ executeAs: "fullstack-dev", taskCategory: "docs" });
    expect(docs.ok && docs.dispatch.triggers).toBeUndefined();
  });

  test("malformed declaration and closure chapter types refuse before interpolation", () => {
    const badDeclared = declaredFixture().map((row) =>
      row.role_id === "code-reviewer" && row.load_class === "identity-owned" ? ({ ...row, chapter: { toString: null } } as unknown as CapabilityDeclaration) : row,
    );
    expect(refusalCodes(validateClosure("code-reviewer", [identityEntry], { declarations: badDeclared }))).toContain("roles.capability.chapter.type");
    expectRefusal(runBoundedUnit("code-reviewer", [identityEntry], { mode: "read-only", taskFacts: {}, presetDecision: "direct" }, { declarations: badDeclared }), "roles.capability.chapter.type");

    for (const chapter of [null, 42, { toString: null }]) {
      const malformed = { ...identityEntry, chapter } as unknown as SelectedCapability;
      expect(refusalCodes(validateClosure("code-reviewer", [malformed], { declarations: declaredFixture() }))).toContain("roles.capability.chapter.type");
      expectRefusal(runBoundedUnit("code-reviewer", [malformed], { mode: "read-only", taskFacts: {}, presetDecision: "direct" }, { declarations: declaredFixture() }), "roles.capability.chapter.type");
    }

    let result: GateResult | undefined;
    expect(() => {
      result = validateCapabilityDeclarations([{ role_id: "code-reviewer", load_class: "task-selected", target: "fixture-skill", chapter: { toString: null }, trigger: "review", delegation: "forbidden" } as unknown as CapabilityDeclaration]);
    }).not.toThrow();
    expect(result && refusalCodes(result)).toContain("roles.capability.chapter.type");
  });

  test("prototyper writable drafts omit repo-write unless explicitly supplied while tracked writers still imply it", () => {
    expect(effectiveDirectTriggers("prototyper", "writable", ["design-system"])).toEqual(["design-system"]);
    expect(effectiveDirectTriggers("prototyper", "writable", ["design-system", "repo-write"])).toEqual(["design-system", "repo-write"]);
    expect(effectiveDirectTriggers("frontend-dev", "writable", ["ui"])).toEqual(["ui", "repo-write"]);
    expect(effectiveDirectTriggers("fullstack-dev", "writable", [])).toEqual(["repo-write"]);
    expect(effectiveDirectTriggers("frontend-dev", "read-only", ["ui"])).toEqual(["ui"]);

    const opts = { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT };
    const draft = selectedClosure("prototyper", effectiveDirectTriggers("prototyper", "writable", ["design-system"]), "direct");
    expect(draft.map((r) => r.target)).not.toContain("mstar-branch-worktree");
    expect(runBoundedUnit("prototyper", draft, { mode: "writable", presetDecision: "direct", taskFacts: { triggers: ["design-system"] } }, opts).ok).toBe(true);

    const tracked = selectedClosure("prototyper", effectiveDirectTriggers("prototyper", "writable", ["design-system", "repo-write"]), "direct");
    expect(tracked.map((r) => r.target)).toContain("mstar-branch-worktree");
    expect(runBoundedUnit("prototyper", tracked, { mode: "writable", presetDecision: "direct", taskFacts: { triggers: ["design-system", "repo-write"] } }, opts).ok).toBe(true);
  });
});
