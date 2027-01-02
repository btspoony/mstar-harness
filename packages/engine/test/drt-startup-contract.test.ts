/**
 * Thin direct startup contract — role binding, direct preset, capability
 * closure, bounded unit and escalation for the `drt` entry.
 *
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  CAPABILITY_TRIGGER_FACTS,
  DIRECT_REQUEST_KINDS,
  DIRECT_STARTUP_EXCLUSIONS,
  ROLE_CAPABILITY_DECLARATIONS,
  resolveAssignmentDispatch,
  resolveAssignmentPreset,
  resolveDirectRequest,
  resolveRoleBinding,
  runBoundedUnit,
  selectCapabilityClosure,
  validateCapabilityDeclarations,
  validateClosure,
  type LoadClass,
  type PresetDecision,
  type SelectedCapability,
} from "../src/domains/lint/role-capability-packs.js";
import { COORDINATOR_SEAT, LAYER0_IDENTITIES, ROLE_MAPPING } from "../src/domains/lint/role-inventory.js";
import { extractFrontmatterAndBody, parseSimpleFrontmatter } from "../src/kernel/document-frontmatter.js";

const ROOT = resolve(import.meta.dir, "../../..");
const SKILLS_ROOT = join(ROOT, "skills");
const ROLES_DIR = join(SKILLS_ROOT, "mstar-roles");
const CORPUS_OPTS = { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT };

function closure(roleId: string, triggers: string[], presetDecision: PresetDecision = "direct"): SelectedCapability[] {
  const selection = selectCapabilityClosure(roleId, { triggers }, presetDecision);
  if (!selection.ok) throw new Error(`${roleId}: ${selection.refusal.message}`);
  return selection.closure;
}

const targets = (rows: readonly SelectedCapability[]): Set<string> => new Set(rows.map((row) => row.target));

function checked(roleId: string, rows: readonly SelectedCapability[]): void {
  expect(validateClosure(roleId, rows, CORPUS_OPTS).violations).toEqual([]);
}

type ExpectedEntry = [target: string, loadClass?: LoadClass, chapter?: string];
const entryKey = (entry: SelectedCapability): string => [entry.role_id, entry.load_class, entry.target, entry.chapter ?? ""].join("\u0000");
const sortRows = (rows: readonly SelectedCapability[]): SelectedCapability[] =>
  rows.map(({ role_id, load_class, target, chapter }) => ({
    role_id,
    load_class,
    target,
    ...(chapter === undefined ? {} : { chapter }),
  })).sort((left, right) => (entryKey(left) < entryKey(right) ? -1 : 1));
const expectedRows = (roleId: string, entries: readonly ExpectedEntry[]): SelectedCapability[] =>
  sortRows(entries.map(([target, load_class = "task-selected", chapter]) => ({ role_id: roleId, load_class, target, ...(chapter === undefined ? {} : { chapter }) })));

describe("skill-only capability asset", () => {
  type Asset = {
    declarations: Array<{ role_id: string; load_class: string; target: string; chapter?: string; trigger?: string }>;
    requestKinds: Record<string, { roleId: string; triggers: string[] }>;
    presetRules: Record<"direct" | "none" | "standard", { leadOnly: boolean; excludes: string[]; standardTag: "implicit" | "excluded"; roleOwnedOnly: boolean }>;
    roleOwnedPrefix: string;
    triggerImplications: Record<string, string[]>;
    directExclusions: string[];
    presetIndependent: Array<{ target: string; trigger: string }>;
    coordinatorSeat: string;
    layer0Identities: string[];
    sharedFamilies: Array<{ family: string; memberIds: string[] }>;
    devTrackParams: Array<{ roleId: string; track: string }>;
  };
  const asset = JSON.parse(readFileSync(join(ROLES_DIR, "references", "capability-declarations.json"), "utf8")) as Asset;

  const select = (roleId: string, explicitTriggers: string[], preset: "direct" | "none"): SelectedCapability[] => {
    if (asset.layer0Identities.includes(roleId)) throw new Error("Layer 0 identity is refused for direct work");
    const rules = asset.presetRules[preset];
    const triggerSet = new Set(explicitTriggers);
    for (const token of [...triggerSet]) for (const implied of asset.triggerImplications[token] ?? []) triggerSet.add(implied);
    const independent = asset.declarations.filter((row) =>
      row.role_id === roleId &&
      row.load_class === "task-selected" &&
      asset.presetIndependent.some((e) => e.target === row.target && e.trigger === row.trigger && triggerSet.has(e.trigger)),
    );
    return [...independent, ...asset.declarations
      .filter((row) => row.role_id === roleId && row.load_class !== "escalation-only")
      .filter((row) => !independent.some((e) => e.target === row.target))
      .filter((row) => !rules.excludes.includes(row.target))
      .filter((row) => {
        if (row.load_class !== "task-selected") return true;
        const triggered = row.trigger === "standard" ? rules.standardTag === "implicit" : row.trigger !== undefined && triggerSet.has(row.trigger);
        return triggered && (!rules.roleOwnedOnly || row.target.startsWith(asset.roleOwnedPrefix));
      })
      .map((row) => ({ role_id: row.role_id, load_class: row.load_class as LoadClass, target: row.target, ...(row.chapter === undefined ? {} : { chapter: row.chapter }) }))];
  };
  const key = (row: SelectedCapability): string => `${row.target}\u0000${row.chapter ?? ""}`;

  test("shipped asset reproduces engine closure under direct and none across all roles", () => {
    for (const { agentId } of ROLE_MAPPING) {
      for (const triggers of [[], ["cli"], ["sdd", "repo-write"], ["high-risk"], ["ui"], ["owner-choice"]]) {
        for (const preset of ["direct", "none"] as const) {
          const expected = selectCapabilityClosure(agentId, { triggers }, preset);
          expect(expected.ok).toBe(true);
          if (expected.ok) expect(select(agentId, triggers, preset).map(key).sort()).toEqual(expected.closure.map(key).sort());
        }
      }
    }
  });

  test("asset declares Layer 0 seats, lead preset boundary, shared family params, and high-risk ops", () => {
    expect(asset.coordinatorSeat).toBe(COORDINATOR_SEAT);
    expect(asset.layer0Identities).toEqual([...LAYER0_IDENTITIES]);
    expect([asset.presetRules.standard.leadOnly, asset.presetRules.direct.leadOnly, asset.presetRules.none.leadOnly]).toEqual([true, false, false]);
    expect(asset.devTrackParams.map((row) => row.track).sort()).toEqual(["parallel_secondary", "primary"]);
    for (const family of asset.sharedFamilies) {
      const refs = family.memberIds.map((member) => {
        const identity = asset.declarations.find((row) => row.role_id === member && row.load_class === "identity-owned" && row.chapter === undefined);
        expect(identity?.target).toStartWith("references/");
        return identity?.target;
      });
      expect(new Set(refs).size).toBe(1);
    }
    const request = asset.requestKinds["no-tested-rollback"]!;
    const highRisk = select(request.roleId, request.triggers, "direct");
    expect(highRisk).toContainEqual(expect.objectContaining({ load_class: "identity-owned", target: "references/ops-engineer.md" }));
    expect(highRisk).toContainEqual(expect.objectContaining({ target: "references/ops-engineer.md", chapter: "High-Risk Gate" }));
  });
});

describe("Assignment preset mapping, role binding, and request kinds", () => {
  test("preset mapping resolves direct/none/standard and matches loader closure", () => {
    expect(resolveAssignmentPreset("code-reviewer", undefined)).toEqual({ ok: true, preset: "direct" });
    expect(resolveAssignmentPreset("code-reviewer", "standard")).toEqual({ ok: true, preset: "direct" });
    expect(resolveAssignmentPreset("code-reviewer", "none")).toEqual({ ok: true, preset: "none" });
    expect(resolveAssignmentPreset(COORDINATOR_SEAT, undefined)).toEqual({ ok: true, preset: "standard" });
    expect(resolveAssignmentPreset("drt", undefined)).toEqual({ ok: true, preset: "direct" });
    const unknown = resolveAssignmentPreset("code-reviewer", "everything");
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.refusal.code).toBe("roles.direct.preset.unknown");

    for (const preset of ["none", "direct"] as const) {
      const rows = closure("code-reviewer", [], preset);
      const t = rows.map((row) => row.target);
      expect(t).toContain("references/_shared/leaf-executor-core.md");
      if (preset === "none") expect(t).not.toContain("mstar-coding-behavior");
      else expect(t).toContain("mstar-coding-behavior");
      expect(runBoundedUnit("code-reviewer", rows, { mode: "read-only", taskFacts: { triggers: [] }, presetDecision: preset }, CORPUS_OPTS).ok).toBe(true);
    }

    const pm = resolveAssignmentPreset(COORDINATOR_SEAT, "standard");
    expect(pm).toEqual({ ok: true, preset: "standard" });
    expect(runBoundedUnit(COORDINATOR_SEAT, [], { mode: "read-only", taskFacts: {}, presetDecision: "standard" }).ok).toBe(false);
  });

  test("explicit binding, generic review, high-risk ops, and every request kind infer expected role/facts", () => {
    const explicit = resolveDirectRequest("architect", ["ui"]);
    expect(explicit.ok && [explicit.roleId, explicit.source, explicit.triggers.includes("ui")]).toEqual(["architect", "explicit", true]);

    const review = resolveDirectRequest(undefined, ["review"]);
    expect(review.ok).toBe(true);
    if (review.ok) {
      expect([review.roleId, review.triggers.includes("review-audit"), review.triggers.includes("sdd")]).toEqual(["code-reviewer", true, false]);
      const loaded = closure("code-reviewer", review.triggers).map((row) => row.target);
      expect(loaded).toContain("mstar-audit");
      expect(loaded).not.toContain("mstar-sdd");
    }

    for (const kind of ["production-deploy", "destructive-production-change", "no-tested-rollback"]) {
      const resolved = resolveDirectRequest(undefined, [kind]);
      expect(resolved.ok).toBe(true);
      if (!resolved.ok) continue;
      expect([resolved.roleId, resolved.triggers.includes("high-risk")]).toEqual(["ops-engineer", true]);
      expect(closure("ops-engineer", resolved.triggers)).toContainEqual({
        role_id: "ops-engineer",
        load_class: "task-selected",
        target: "references/ops-engineer.md",
        chapter: "High-Risk Gate",
      });
    }

    for (const [kind, expected] of Object.entries(DIRECT_REQUEST_KINDS)) {
      const resolved = resolveDirectRequest(undefined, [kind]);
      expect(resolved.ok).toBe(true);
      if (!resolved.ok) continue;
      expect([resolved.roleId, resolved.source]).toEqual([expected.roleId, "inferred"]);
      for (const trigger of expected.triggers) expect(resolved.triggers).toContain(trigger);
    }

    expect(resolveRoleBinding("code-reviewer", { namedRoleIds: ["fullstack-dev"] })).toEqual({ ok: true, roleId: "code-reviewer", source: "explicit" });
    expect(resolveRoleBinding(undefined, { namedRoleIds: ["architect"] })).toEqual({ ok: true, roleId: "architect", source: "inferred" });
    const badBinding = resolveRoleBinding("architect-2");
    expect(!badBinding.ok && badBinding.refusal.code).toBe("roles.binding.explicit.unknown");
  });

  test("direct-selected methods follow their declared layer at startup", () => {
    for (const skill of ["mstar-sdd", "mstar-branch-worktree", "mstar-artifacts"]) {
      const text = readFileSync(join(SKILLS_ROOT, skill, "SKILL.md"), "utf8");
      expect(text).toContain("`lead` startup or a `standard`-preset load");
      expect(text).toContain("`drt` § Direct protocol");
    }
    for (const skill of ["mstar-audit", "mstar-conventions", "mstar-use-cli", "mstar-verification", "mstar-e2e", "mstar-skill-authoring", "mstar-prose", "mstar-doc-corpus", "mstar-design-md", "mstar-design-system"]) {
      const text = readFileSync(join(SKILLS_ROOT, skill, "SKILL.md"), "utf8");
      expect(text).toContain("Lifecycle-independent (Layer 3 pure domain method)");
      expect(text).not.toContain("`lead` startup or a `standard`-preset load");
    }
    const phaseGates = readFileSync(join(SKILLS_ROOT, "mstar-phase-gates", "SKILL.md"), "utf8");
    expect(phaseGates).toContain("`lead` startup or a `standard`-preset load");
    expect(phaseGates).not.toContain("`drt` § Direct protocol");
  });

  test("conflicting request kinds, unknown kinds/triggers, Layer 0 identities, and missing binding refuse", () => {
    const ambiguous = resolveDirectRequest(undefined, ["ui", "documentation"]);
    expect(!ambiguous.ok && [ambiguous.refusal.code, ambiguous.refusal.fix.includes("--role")]).toEqual(["roles.direct.binding.ambiguous", true]);
    const unknownKind = resolveDirectRequest(undefined, ["marketing"]);
    expect(!unknownKind.ok && [unknownKind.refusal.code, unknownKind.refusal.fix.includes("documentation")]).toEqual(["roles.direct.requestKind.unknown", true]);
    const unknownTrigger = resolveDirectRequest("architect", [], ["invented"]);
    expect(!unknownTrigger.ok && unknownTrigger.refusal.code).toBe("roles.direct.trigger.unknown");
    for (const identity of LAYER0_IDENTITIES) {
      const lead = resolveDirectRequest(identity);
      expect(!lead.ok && [lead.refusal.code, lead.refusal.fix.includes(identity)]).toEqual(["roles.binding.layer0-identity", true]);
    }
    expect(resolveDirectRequest(COORDINATOR_SEAT).ok).toBe(false);
    const missing = resolveDirectRequest(undefined, []);
    expect(!missing.ok && missing.refusal.code).toBe("roles.direct.binding.missing");
  });
});

describe("dispatched review context & structured Assignment dispatch", () => {
  test("L2 reviewer and QC seats select direct methods without lifecycle targets and escalate lifecycle intents", () => {
    const bound = resolveDirectRequest("code-reviewer", [], ["sdd"]);
    expect(bound.ok).toBe(true);
    if (!bound.ok) return;
    const rows = closure("code-reviewer", bound.triggers);
    const loaded = targets(rows);
    expect(loaded).toContain("mstar-sdd");
    expect(loaded).not.toContain("mstar-audit");
    for (const excluded of Object.keys(DIRECT_STARTUP_EXCLUSIONS)) expect(loaded).not.toContain(excluded);
    checked("code-reviewer", rows);

    for (const intent of ["plan", "iteration", "done", "delivery"] as const) {
      const result = runBoundedUnit("code-reviewer", rows, { mode: "read-only", intent, taskFacts: { triggers: ["sdd"] }, presetDecision: "direct" }, CORPUS_OPTS);
      expect(!result.ok && result.refusal.code).toBe("roles.direct.escalate");
    }
  });

  test("dispatches review, sdd, inline, bounded-unit, and audit Assignments", () => {
    expect(resolveAssignmentDispatch({ executeAs: "code-reviewer", executionMode: "sdd", reviewPackagePath: "/tmp/branch.diff", reviewReportPath: "/tmp/review/l2.md", skillPresets: "standard" }))
      .toEqual({ ok: true, dispatch: { roleId: "code-reviewer", preset: "direct", executionMode: "sdd", method: "sdd-review", writable: false, reportPath: "/tmp/review/l2.md" } });
    expect(resolveAssignmentDispatch({ executeAs: "fullstack-dev", executionMode: "sdd", taskCategory: "logic", skillPresets: "none" }))
      .toEqual({ ok: true, dispatch: { roleId: "fullstack-dev", preset: "none", executionMode: "sdd", method: "repo-write", writable: true } });
    expect(resolveAssignmentDispatch({ executeAs: "fullstack-dev", executionMode: "inline" }))
      .toEqual({ ok: true, dispatch: { roleId: "fullstack-dev", preset: "direct", executionMode: "inline", method: "inline", writable: true } });
    expect(resolveAssignmentDispatch({ executeAs: "prompt-engineer" }))
      .toEqual({ ok: true, dispatch: { roleId: "prompt-engineer", preset: "direct", executionMode: "none", method: "bounded-unit", writable: false } });

    expect(resolveAssignmentDispatch({ executeAs: "code-reviewer", taskCategory: "audit" })).toEqual({
      ok: true,
      dispatch: { roleId: "code-reviewer", preset: "direct", executionMode: "none", method: "bounded-unit", writable: false, triggers: ["review-audit", "audit-mode"] },
    });
    for (const executionMode of ["inline", "sdd"] as const) {
      const refused = resolveAssignmentDispatch({ executeAs: "fullstack-dev", executionMode, taskCategory: "audit" });
      expect(!refused.ok && [refused.refusal.code, refused.refusal.message.includes(executionMode), refused.refusal.fix.length > 0]).toEqual(["roles.assignment.audit.write", true, true]);
    }
    const auditDev = resolveAssignmentDispatch({ executeAs: "fullstack-dev", taskCategory: "audit" });
    if (!auditDev.ok) throw new Error(auditDev.refusal.code);
    const auditRows = closure(auditDev.dispatch.roleId, auditDev.dispatch.triggers ?? [], auditDev.dispatch.preset);
    expect(auditRows).toContainEqual({ role_id: "fullstack-dev", load_class: "task-selected", target: "references/_shared/leaf-optional-contracts.md", chapter: "Audit mode" });
    expect(runBoundedUnit("fullstack-dev", auditRows, { mode: "read-only", intent: "bounded-unit", taskFacts: { triggers: auditDev.dispatch.triggers ?? [] }, presetDecision: auditDev.dispatch.preset }, CORPUS_OPTS).ok).toBe(true);
  });

  test.each([
    [{}, "roles.assignment.execute.missing"],
    [{ executeAs: COORDINATOR_SEAT, executionMode: "sdd" }, "roles.binding.layer0-identity"],
    [{ executeAs: "fullstack-dev", executionMode: "turbo" }, "roles.assignment.executionMode.unknown"],
    [{ executeAs: "code-reviewer", executionMode: "sdd" }, "roles.assignment.review.package.missing"],
    [{ executeAs: "code-reviewer", executionMode: "inline" }, "roles.assignment.review.mode"],
    [{ executeAs: "code-reviewer", reviewPackagePath: "/tmp/d.diff" }, "roles.assignment.review.report.missing"],
    [{ executeAs: "code-reviewer", reviewReportPath: "/tmp/review/l2.md" }, "roles.assignment.review.report.orphan"],
    [{ executeAs: "code-reviewer", executionMode: "sdd", reviewPackagePath: "/tmp/d.diff", reviewReportPath: "relative/l2.md" }, "roles.assignment.review.report.absolute"],
    [{ executeAs: "code-reviewer", executionMode: "sdd", reviewPackagePath: "/tmp/d.diff", reviewReportPath: "/tmp/d.diff" }, "roles.assignment.review.report.alias"],
    [{ executeAs: "fullstack-dev", executionMode: "inline", reviewPackagePath: "/tmp/d.diff" }, "roles.assignment.report.mode"],
  ] as const)("refuses contradictory Assignment fields with %s", (fields, code) => {
    const result = resolveAssignmentDispatch(fields);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.refusal.code).toBe(code);
      expect(result.refusal.fix.length).toBeGreaterThan(0);
    }
  });

  test("parsed Assignment -> resolver -> selector -> exit pipeline", () => {
    const exitOf = (raw: string, triggers: string[]) => {
      const parsed = parseSimpleFrontmatter(extractFrontmatterAndBody(raw).frontmatter);
      const field = (key: string): string | undefined => (typeof parsed[key] === "string" ? (parsed[key] as string) : undefined);
      const resolved = resolveAssignmentDispatch({
        executeAs: field("execute_as"),
        executionMode: field("execution_mode"),
        taskCategory: field("task_category"),
        qcMode: field("qc_mode"),
        reviewPackagePath: field("review_package_path"),
        reviewReportPath: field("review_report_path"),
        qcReportPath: field("qc_report_path"),
        skillPresets: field("skill_presets"),
      });
      if (!resolved.ok) throw new Error(`dispatch refused: ${resolved.refusal.code}`);
      const mode = resolved.dispatch.writable ? "writable" : "read-only";
      const rows = closure(resolved.dispatch.roleId, triggers, resolved.dispatch.preset);
      const unit = runBoundedUnit(resolved.dispatch.roleId, rows, { mode, taskFacts: { triggers }, presetDecision: resolved.dispatch.preset }, CORPUS_OPTS);
      if (!unit.ok) throw new Error(`unit refused: ${unit.refusal.code}`);
      return { dispatch: resolved.dispatch, targets: targets(rows), exit: unit.exit };
    };

    const impl = exitOf("---\nexecute_as: fullstack-dev\nexecution_mode: sdd\nskill_presets: none\nqc_mode: full dual-review\nreview_package_path: N/A\nqc_report_path: N/A\n---\n", ["sdd", "repo-write"]);
    expect(impl.dispatch).toMatchObject({ method: "repo-write", writable: true, preset: "none" });
    expect(impl.exit.mode).toBe("writable");
    expect([...impl.targets].sort()).toEqual(["references/_shared/leaf-executor-core.md", "references/fullstack-dev-shared.md"]);

    const review = exitOf("---\nexecute_as: code-reviewer\nexecution_mode: sdd\nreview_package_path: /tmp/sdd/branch-review.diff\nreview_report_path: /tmp/sdd/task-1-review.md\nqc_report_path: N/A\n---\n", ["sdd"]);
    expect(review.dispatch).toMatchObject({ method: "sdd-review", writable: false, reportPath: "/tmp/sdd/task-1-review.md" });
    expect(review.dispatch.reportPath).not.toBe("/tmp/sdd/branch-review.diff");
    expect(review.exit.mode).toBe("read-only");
    expect(review.targets).toContain("mstar-sdd");
    expect(review.targets).not.toContain("references/_shared/leaf-optional-contracts.md");

  });
});

describe("direct preset boundary & exact closures per role", () => {
  const leaf = "references/_shared/leaf-executor-core.md";
  const sharedOptional = "references/_shared/leaf-optional-contracts.md";

  const cases: Array<{ role: string; triggers: string[]; preset?: PresetDecision; expected: ExpectedEntry[] }> = [
    { role: "architect", triggers: ["phase-gate", "ui"], preset: "standard", expected: [["references/architect.md", "identity-owned"], [leaf, "identity-owned"], ["mstar-harness-core"], ["mstar-dispatch-gates"], ["mstar-host"], ["mstar-phase-gates"], ["mstar-conventions"], ["mstar-doc-corpus"], ["mstar-artifacts"], ["mstar-design-md"]] },
    { role: "code-reviewer", triggers: ["sdd"], expected: [["references/code-reviewer.md", "identity-owned"], [leaf, "identity-owned"], ["mstar-coding-behavior"], ["mstar-conventions"], ["mstar-sdd"]] },
    { role: "code-reviewer", triggers: ["pr-review"], expected: [["references/code-reviewer.md", "identity-owned"], [leaf, "identity-owned"], ["mstar-coding-behavior"], ["mstar-conventions"], ["mstar-audit"], ["mstar-branch-worktree"]] },
    { role: "fullstack-dev", triggers: ["repo-write", "phase-gate"], expected: [["references/fullstack-dev-shared.md", "identity-owned"], [leaf, "identity-owned"], ["mstar-coding-behavior"], ["mstar-conventions"], ["mstar-branch-worktree"]] },
    { role: "prototyper", triggers: ["repo-write", "ui", "design-system"], expected: [["references/prototyper.md", "identity-owned"], [leaf, "identity-owned"], ["mstar-branch-worktree"], ["mstar-design-md"], ["mstar-design-system"]] },
    { role: "verifier", triggers: ["design-system", "repo-write", "plan-documentation", "audit-mode"], expected: [["references/verifier.md", "identity-owned"], [leaf, "identity-owned"], ["references/verifier-methods.md", "identity-owned"], ["mstar-verification", "task-selected", "Evaluation"], [sharedOptional, "task-selected", "Plan and documentation"], [sharedOptional, "task-selected", "Audit mode"]] },
    { role: "fullstack-dev-2", triggers: ["ui", "design-system", "cli", "owner-choice"], expected: [["references/fullstack-dev-shared.md", "identity-owned"], [leaf, "identity-owned"], ["mstar-coding-behavior"], ["mstar-conventions"], ["mstar-design-md"], ["mstar-design-system"], ["mstar-use-cli"], ["mstar-solution-options"]] },
    { role: "frontend-dev", triggers: ["repo-write"], expected: [["references/frontend-dev.md", "identity-owned"], [leaf, "identity-owned"], ["mstar-coding-behavior"], ["mstar-conventions"], ["mstar-branch-worktree"]] },
    { role: "frontend-dev", triggers: ["evidence-collection"], expected: [["references/frontend-dev.md", "identity-owned"], [leaf, "identity-owned"], ["mstar-coding-behavior"], ["mstar-conventions"], ["mstar-verification", "task-selected", "Execution"], ["references/evidence-collection.md", "task-selected", "Producer observation"]] },
    { role: "ops-engineer", triggers: ["high-risk"], expected: [["references/ops-engineer.md", "identity-owned"], [leaf, "identity-owned"], ["mstar-coding-behavior"], ["mstar-conventions"], ["references/ops-engineer.md", "task-selected", "High-Risk Gate"]] },
    { role: "writing-specialist", triggers: ["doc-corpus", "cli"], expected: [["references/writing-specialist.md", "identity-owned"], [leaf, "identity-owned"], ["mstar-conventions"], ["mstar-doc-corpus"], ["mstar-knowledge"], ["mstar-use-cli"]] },
    { role: "prompt-engineer", triggers: ["skill-authoring", "paths"], expected: [["references/prompt-engineer.md", "identity-owned"], [leaf, "identity-owned"], ["mstar-conventions"], ["mstar-skill-authoring"]] },
  ];

  test("direct excludes lifecycle targets; standard keeps them for lead use", () => {
    const allTriggers = Object.keys(CAPABILITY_TRIGGER_FACTS);
    for (const { agentId } of ROLE_MAPPING) {
      const rows = closure(agentId, allTriggers, "direct");
      for (const excluded of Object.keys(DIRECT_STARTUP_EXCLUSIONS)) expect(rows.map((r) => r.target)).not.toContain(excluded);
      checked(agentId, rows);
    }
    const stdRows = closure("code-reviewer", ["sdd"], "standard");
    expect(stdRows.map((r) => r.target)).toEqual(expect.arrayContaining(["mstar-harness-core", "mstar-dispatch-gates", "mstar-host"]));
    checked("code-reviewer", stdRows);
  });

  test("every role loads exact declared entries/chapters; shared chapters, none, and undeclared injection", () => {
    expect([...new Set(cases.map((entry) => entry.role))].sort()).toEqual(ROLE_MAPPING.map((row) => row.agentId).sort());
    for (const { role, triggers, preset, expected } of cases) {
      const rows = closure(role, triggers, preset ?? "direct");
      expect(sortRows(rows)).toEqual(expectedRows(role, expected));
      expect(rows.every((row) => row.load_class !== "escalation-only")).toBe(true);
      checked(role, rows);
    }

    const plan = closure("fullstack-dev", ["plan-documentation"]);
    expect(plan).toContainEqual({ role_id: "fullstack-dev", load_class: "task-selected", target: sharedOptional, chapter: "Plan and documentation" });
    expect(targets(plan)).not.toContain("mstar-design-md");
    expect(targets(closure("fullstack-dev", []))).not.toContain(sharedOptional);

    expect(sortRows(closure("fullstack-dev", ["audit-mode"], "none"))).toEqual(expectedRows("fullstack-dev", [
      ["references/fullstack-dev-shared.md", "identity-owned"],
      [leaf, "identity-owned"],
      [sharedOptional, "task-selected", "Audit mode"],
    ]));
    expect(targets(closure("code-reviewer", ["pr-review"], "none"))).toEqual(new Set(["references/code-reviewer.md", leaf]));

    const injected = validateClosure("code-reviewer", [...closure("code-reviewer", ["sdd"]), { role_id: "code-reviewer", load_class: "task-selected", target: "mstar-doc-corpus" }], CORPUS_OPTS);
    expect(injected.violations.map((v) => v.code)).toContain("roles.closure.target.undeclared");
  });

  describe("mstar-coding-behavior seat boundary", () => {
    const allRoles = ROLE_MAPPING.map((row) => row.agentId);
    const rolePresetTable = (() => {
      const lines = readFileSync(join(ROLES_DIR, "SKILL.md"), "utf8").split("\n");
      const heading = "### Role \u2192 skill presets (PM-activated)";
      const start = lines.findIndex((line) => line.trim() === heading);
      if (start < 0) throw new Error(`missing "${heading}" section in mstar-roles/SKILL.md`);
      const rows: string[] = [];
      let started = false;
      for (let index = start + 1; index < lines.length; index += 1) {
        const line = lines[index]!.trim();
        if (line.startsWith("#")) break;
        if (line.startsWith("|")) {
          started = true;
          rows.push(line);
        } else if (started) {
          break;
        }
      }
      return rows;
    })();
    const allowedRoles = new Set<string>();
    for (const row of rolePresetTable) {
      const cells = row.split("|").map((cell) => cell.trim());
      if (cells.length !== 4) throw new Error(`malformed role preset row (expected 2 cells): ${row}`);
      const roleCell = cells[1]!;
      const presetCell = cells[2]!;
      if (roleCell === "Role" && presetCell === "Preset menu") continue;
      if (/^:?-{3,}:?$/.test(roleCell) && /^:?-{3,}:?$/.test(presetCell)) continue;
      const roleTokens = [...roleCell.matchAll(/`([^`]+)`/g)].map((match) => match[1]!);
      if (roleTokens.length === 0) throw new Error(`role preset row has no backticked roles: ${row}`);
      const presetTokens = [...presetCell.replace(/\([^)]*\)/g, "").matchAll(/`([^`]+)`/g)].map((match) => match[1]!);
      if (presetTokens.length === 0) throw new Error(`role preset row has no backticked presets: ${row}`);
      if (!presetTokens.includes("mstar-coding-behavior")) continue;
      for (const token of roleTokens) {
        if (token.endsWith("*")) {
          const prefix = token.slice(0, -1);
          const matches = allRoles.filter((role) => role.startsWith(prefix));
          expect(matches.length).toBeGreaterThan(0);
          for (const role of matches) allowedRoles.add(role);
        } else {
          expect(allRoles).toContain(token);
          allowedRoles.add(token);
        }
      }
    }
    const roleParity = (rows: readonly { role_id: string; target: string }[]) => {
      const declared = new Set(rows.filter((row) => row.target === "mstar-coding-behavior").map((row) => row.role_id));
      return {
        missing: [...allowedRoles].filter((role) => !declared.has(role)).sort(),
        extra: [...declared].filter((role) => !allowedRoles.has(role)).sort(),
      };
    };
    const nonImplementers = allRoles.filter((role) => !allowedRoles.has(role));
    const allTriggers = Object.keys(CAPABILITY_TRIGGER_FACTS);

    test("Role preset table and capability declarations agree on mstar-coding-behavior roles", () => {
      expect(allowedRoles.size).toBeGreaterThan(0);
      expect(allowedRoles.size).toBeLessThan(allRoles.length);
      expect(nonImplementers.length).toBeGreaterThan(0);
      expect(roleParity(ROLE_CAPABILITY_DECLARATIONS)).toEqual({ missing: [], extra: [] });
    });

    test("non-implementer roles never receive mstar-coding-behavior under default or none presets", () => {
      for (const role of nonImplementers) {
        expect(resolveAssignmentPreset(role, undefined)).toEqual({ ok: true, preset: "direct" });
        expect(resolveAssignmentPreset(role, "none")).toEqual({ ok: true, preset: "none" });
        for (const triggers of [[], allTriggers]) {
          for (const presetDecision of ["direct", "none"] as const) {
            const rows = closure(role, triggers, presetDecision);
            expect(targets(rows)).not.toContain("mstar-coding-behavior");
            checked(role, rows);
          }
        }
      }
    });

    test("roles allowed mstar-coding-behavior exclude it when preset is none", () => {
      for (const role of [...allowedRoles].sort()) {
        expect(resolveAssignmentPreset(role, "none")).toEqual({ ok: true, preset: "none" });
        for (const triggers of [[], allTriggers]) {
          const rows = closure(role, triggers, "none");
          expect(targets(rows)).not.toContain("mstar-coding-behavior");
          checked(role, rows);
        }
      }
    });

    test("a non-implementer granted by declarations fails the set parity check", () => {
      const intruder = nonImplementers[0]!;
      const seed = ROLE_CAPABILITY_DECLARATIONS.find((row) => row.target === "mstar-coding-behavior");
      expect(seed).toBeDefined();
      if (seed === undefined) return;
      const synthetic = [...ROLE_CAPABILITY_DECLARATIONS, { ...seed, role_id: intruder }];
      expect(roleParity(synthetic)).toEqual({ missing: [], extra: [intruder] });
    });
  });

  test("canonical declarations keep delegation forbidden and validated closure exits cleanly", () => {
    expect(ROLE_CAPABILITY_DECLARATIONS.every((row) => row.delegation === "forbidden")).toBe(true);
    expect(validateCapabilityDeclarations([{ role_id: "code-reviewer", load_class: "task-selected", target: "mstar-audit", trigger: "review-audit", authority: "writable" } as never]).violations.map((v) => v.code))
      .toContain("roles.capability.authority.widen");

    const rows = closure("code-reviewer", ["sdd"]);
    const result = runBoundedUnit("code-reviewer", rows, { mode: "read-only", taskFacts: { triggers: ["sdd"] }, presetDecision: "direct" }, CORPUS_OPTS);
    expect(result.ok && [result.exit.mode, result.exit.closure]).toEqual(["read-only", rows]);
  });
});
