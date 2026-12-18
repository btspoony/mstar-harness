/**
 * Thin direct startup contract — role binding, direct preset, capability
 * closure, bounded unit and escalation for the `drt` entry.
 *
 * The declaration table is the canonical requirement source; the shipped
 * capability asset is checked against it and against engine-selected closures.
 *
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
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

describe("skill-only capability asset", () => {
  type Asset = {
    declarations: Array<{ role_id: string; load_class: string; target: string; chapter?: string; trigger?: string }>;
    requestKinds: Record<string, { roleId: string; triggers: string[] }>;
    presetRules: Record<"direct" | "none" | "standard", {
      leadOnly: boolean;
      excludes: string[];
      standardTag: "implicit" | "excluded";
      roleOwnedOnly: boolean;
    }>;
    roleOwnedPrefix: string;
    triggerImplications: Record<string, string[]>;
    directExclusions: string[];
    presetIndependent: Array<{ target: string; trigger: string }>;
    leadRoleId: string;
    sharedFamilies: Array<{ family: string; memberIds: string[] }>;
    devTrackParams: Array<{ roleId: string; track: string }>;
    qcReviewerParams: Array<{ roleId: string; reviewerIndex: number; focus: string; reportSuffix: string }>;
  };
  const asset = JSON.parse(
    readFileSync(join(ROLES_DIR, "references", "capability-declarations.json"), "utf8"),
  ) as Asset;

  /** A model-only selector: every rule comes from the published asset.
   * see scripts/export-role-capabilities.ts */
  const select = (roleId: string, explicitTriggers: string[], preset: "direct" | "none"): SelectedCapability[] => {
    if (roleId === asset.leadRoleId) throw new Error("lead identity is refused for direct work");
    const rules = asset.presetRules[preset];
    const triggers = new Set(explicitTriggers);
    for (const token of [...triggers]) for (const implied of asset.triggerImplications[token] ?? []) triggers.add(implied);
    const independent = asset.declarations.filter(
      (row) =>
        row.role_id === roleId &&
        row.load_class === "task-selected" &&
        asset.presetIndependent.some((entry) => entry.target === row.target && entry.trigger === row.trigger && triggers.has(entry.trigger)),
    );
    return [...independent, ...asset.declarations
      .filter((row) => row.role_id === roleId && row.load_class !== "escalation-only")
      .filter((row) => !independent.some((entry) => entry.target === row.target))
      .filter((row) => !rules.excludes.includes(row.target))
      .filter((row) => {
        if (row.load_class !== "task-selected") return true;
        const triggered =
          row.trigger === "standard"
            ? rules.standardTag === "implicit"
            : row.trigger !== undefined && triggers.has(row.trigger);
        if (!triggered) return false;
        return !rules.roleOwnedOnly || row.target.startsWith(asset.roleOwnedPrefix);
      })
      .map((row) => ({
        role_id: row.role_id,
        load_class: row.load_class as LoadClass,
        target: row.target,
        ...(row.chapter === undefined ? {} : { chapter: row.chapter }),
      }))];
  };

  const key = (row: SelectedCapability): string => `${row.target}\u0000${row.chapter ?? ""}`;

  test("the shipped asset alone reproduces the engine closure under direct and none", () => {
    for (const { agentId } of ROLE_MAPPING) {
      if (agentId === LEAD_ROLE_ID) continue;
      for (const triggers of [[], ["cli"], ["sdd", "repo-write"], ["high-risk"], ["ui"], ["owner-choice"]]) {
        for (const preset of ["direct", "none"] as const) {
          const expected = selectCapabilityClosure(agentId, { triggers }, preset);
          expect(expected.ok).toBe(true);
          if (!expected.ok) continue;
          expect(select(agentId, triggers, preset).map(key).sort()).toEqual(expected.closure.map(key).sort());
        }
      }
    }
  });

  test("the asset declares the lead preset boundary", () => {
    expect(asset.leadRoleId).toBe(LEAD_ROLE_ID);
    expect(asset.presetRules.standard.leadOnly).toBe(true);
    expect(asset.presetRules.direct.leadOnly).toBe(false);
    expect(asset.presetRules.none.leadOnly).toBe(false);
  });

  test("the asset resolves the shared family parameters without the role hub", () => {
    expect(asset.qcReviewerParams.map((row) => row.reviewerIndex).sort()).toEqual([1, 2, 3]);
    for (const row of asset.qcReviewerParams) {
      expect(row.reportSuffix).toBe(`qc${row.reviewerIndex}`);
      expect(row.focus.trim()).not.toBe("");
    }
    expect(asset.devTrackParams.map((row) => row.track).sort()).toEqual(["parallel_secondary", "primary"]);
    for (const family of asset.sharedFamilies) {
      const refs = family.memberIds.map((member) => {
        const identity = asset.declarations.find(
          (row) => row.role_id === member && row.load_class === "identity-owned" && row.chapter === undefined,
        );
        expect(identity).toBeDefined();
        expect(identity?.target).toStartWith("references/");
        return identity?.target;
      });
      expect(new Set(refs).size).toBe(1);
    }
  });

  test("the high-risk request selects ops identity and its checklist chapter", () => {
    const request = asset.requestKinds["no-tested-rollback"];
    expect(request).toBeDefined();
    if (request === undefined) return;
    const closure = select(request.roleId, request.triggers, "direct");
    expect(closure).toContainEqual(
      expect.objectContaining({ load_class: "identity-owned", target: "references/ops-engineer.md" }),
    );
    expect(closure).toContainEqual(
      expect.objectContaining({
        target: "references/qc-specialist/reviewer-checklist.md",
        chapter: "High-risk ops",
      }),
    );
  });
});

describe("Assignment preset mapping", () => {
  test("none selects none, the leaf baseline selects direct, and PM standard stays refusable", () => {
    const baseline = resolveAssignmentPreset("code-reviewer", undefined);
    expect(baseline).toEqual({ ok: true, preset: "direct" });
    const standardLeaf = resolveAssignmentPreset("code-reviewer", "standard");
    expect(standardLeaf).toEqual({ ok: true, preset: "direct" });
    const none = resolveAssignmentPreset("code-reviewer", "none");
    expect(none).toEqual({ ok: true, preset: "none" });
    expect(resolveAssignmentPreset(LEAD_ROLE_ID, undefined)).toEqual({ ok: true, preset: "standard" });
    const unknown = resolveAssignmentPreset("code-reviewer", "everything");
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.refusal.code).toBe("roles.direct.preset.unknown");
  });

  test("the mapped preset produces the matching loader closure", () => {
    const nonePreset = resolveAssignmentPreset("code-reviewer", "none");
    const directPreset = resolveAssignmentPreset("code-reviewer", undefined);
    expect(nonePreset.ok && directPreset.ok).toBe(true);
    if (!nonePreset.ok || !directPreset.ok) return;
    for (const preset of [nonePreset.preset, directPreset.preset]) {
      const selection = selectCapabilityClosure("code-reviewer", { triggers: [] }, preset);
      expect(selection.ok).toBe(true);
      if (!selection.ok) continue;
      const targets = selection.closure.map((row) => row.target);
      expect(targets).toContain("references/_shared/leaf-executor-core.md");
      if (preset === "none") expect(targets).not.toContain("mstar-coding-behavior");
      else expect(targets).toContain("mstar-coding-behavior");
      const unit = runBoundedUnit("code-reviewer", selection.closure, {
        mode: "read-only",
        taskFacts: { triggers: [] },
        presetDecision: preset,
      }, { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT });
      expect(unit.ok).toBe(true);
    }

    const pm = resolveAssignmentPreset(LEAD_ROLE_ID, "standard");
    expect(pm.ok).toBe(true);
    if (!pm.ok) return;
    const refused = runBoundedUnit(LEAD_ROLE_ID, [], {
      mode: "read-only",
      taskFacts: {},
      presetDecision: pm.preset,
    });
    expect(refused.ok).toBe(false);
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

  test("every direct-selected method follows its declared layer at startup", () => {
    const lifecycleMethods = [
      "mstar-sdd",
      "mstar-conventions",
      "mstar-branch-worktree",
      "mstar-use-cli",
      "mstar-artifacts",
      "mstar-review-qc",
    ];
    for (const skill of lifecycleMethods) {
      const text = readFileSync(join(SKILLS_ROOT, skill, "SKILL.md"), "utf8");
      expect(text).toContain("`lead` startup or a `standard`-preset load");
      expect(text).toContain("`drt` § Direct protocol");
    }
    const domainMethods = [
      "mstar-audit",
      "mstar-verification",
      "mstar-e2e",
      "mstar-skill-authoring",
      "mstar-prose",
      "mstar-doc-corpus",
      "mstar-design-md",
      "mstar-design-system",
    ];
    for (const skill of domainMethods) {
      const text = readFileSync(join(SKILLS_ROOT, skill, "SKILL.md"), "utf8");
      expect(text).toContain("Lifecycle-independent (Layer 3 pure domain method)");
      expect(text).not.toContain("`lead` startup or a `standard`-preset load");
    }
    // see skills/mstar-phase-gates/SKILL.md § 适用范围 — the gates are lead-only, so its
    // Load order names the lead/standard startup and never admits a direct unit.
    const phaseGates = readFileSync(join(SKILLS_ROOT, "mstar-phase-gates", "SKILL.md"), "utf8");
    expect(phaseGates).toContain("`lead` startup or a `standard`-preset load");
    expect(phaseGates).not.toContain("`drt` § Direct protocol");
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

});

describe("structured Assignment dispatch", () => {
  test("a review package or QC report selects a read-only method at the supplied path", () => {
    expect(
      resolveAssignmentDispatch({
        executeAs: "code-reviewer",
        executionMode: "sdd",
        reviewPackagePath: "/tmp/branch.diff",
        reviewReportPath: "/tmp/review/l2.md",
        qcReportPath: "N/A",
        qcMode: "full tri-review",
        skillPresets: "standard",
      }),
    ).toEqual({
      ok: true,
      dispatch: {
        roleId: "code-reviewer",
        preset: "direct",
        executionMode: "sdd",
        method: "sdd-review",
        writable: false,
        reportPath: "/tmp/review/l2.md",
      },
    });
    expect(
      resolveAssignmentDispatch({
        executeAs: "qc-specialist",
        executionMode: "sdd",
        reviewPackagePath: "/tmp/branch.diff",
        qcReportPath: "/tmp/review/qc1.md",
        qcMode: "full tri-review",
      }),
    ).toEqual({
      ok: true,
      dispatch: {
        roleId: "qc-specialist",
        preset: "direct",
        executionMode: "qc",
        method: "qc-report",
        writable: false,
        reportPath: "/tmp/review/qc1.md",
      },
    });
  });

  test("an explicit no-plan conversation-only QC has no report path", () => {
    expect(resolveAssignmentDispatch({ executeAs: "qc-specialist", qcMode: "single", qcReportPath: "N/A" })).toEqual({
      ok: true,
      dispatch: { roleId: "qc-specialist", preset: "direct", executionMode: "qc", method: "qc-report", writable: false },
    });
  });

  test("an SDD implementation is writable, inline keeps its method, no mode is a bounded unit", () => {
    expect(
      resolveAssignmentDispatch({
        executeAs: "fullstack-dev",
        executionMode: "sdd",
        taskCategory: "logic",
        qcMode: "full tri-review",
        reviewPackagePath: "N/A",
        qcReportPath: "N/A",
        skillPresets: "none",
      }),
    ).toEqual({
      ok: true,
      dispatch: { roleId: "fullstack-dev", preset: "none", executionMode: "sdd", method: "repo-write", writable: true },
    });
    expect(resolveAssignmentDispatch({ executeAs: "fullstack-dev", executionMode: "inline" })).toEqual({
      ok: true,
      dispatch: { roleId: "fullstack-dev", preset: "direct", executionMode: "inline", method: "inline", writable: true },
    });
    expect(resolveAssignmentDispatch({ executeAs: "prompt-engineer" })).toEqual({
      ok: true,
      dispatch: { roleId: "prompt-engineer", preset: "direct", executionMode: "none", method: "bounded-unit", writable: false },
    });
  });

  test("an audit round stays read-only and a writable audit mode refuses", () => {
    expect(resolveAssignmentDispatch({ executeAs: "code-reviewer", taskCategory: "audit" })).toEqual({
      ok: true,
      dispatch: {
        roleId: "code-reviewer",
        preset: "direct",
        executionMode: "none",
        method: "bounded-unit",
        writable: false,
        triggers: ["review-audit", "audit-mode"],
      },
    });
    for (const executionMode of ["inline", "sdd"] as const) {
      const refused = resolveAssignmentDispatch({ executeAs: "fullstack-dev", executionMode, taskCategory: "audit" });
      expect(refused.ok).toBe(false);
      if (refused.ok) continue;
      expect(refused.refusal.code).toBe("roles.assignment.audit.write");
      expect(refused.refusal.message).toContain(executionMode);
      expect(refused.refusal.fix.length).toBeGreaterThan(0);
    }
  });

  test("an audit Assignment selects the read-only Audit mode chapter", () => {
    const resolved = resolveAssignmentDispatch({ executeAs: "fullstack-dev", taskCategory: "audit" });
    if (!resolved.ok) throw new Error(`dispatch refused: ${resolved.refusal.code}`);
    expect(resolved.dispatch.writable).toBe(false);
    const rows = closure(resolved.dispatch.roleId, resolved.dispatch.triggers ?? [], resolved.dispatch.preset);
    expect(rows).toContainEqual({
      role_id: "fullstack-dev",
      load_class: "task-selected",
      target: "references/_shared/leaf-optional-contracts.md",
      chapter: "Audit mode",
    });
    const unit = runBoundedUnit(
      "fullstack-dev",
      rows,
      {
        mode: "read-only",
        intent: "bounded-unit",
        taskFacts: { triggers: resolved.dispatch.triggers ?? [] },
        presetDecision: resolved.dispatch.preset,
      },
      { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT },
    );
    if (!unit.ok) throw new Error(`bounded unit refused: ${unit.refusal.code}`);
  });

  test("unknown and contradictory fields refuse with named recoveries", () => {
    const cases = [
      [{}, "roles.assignment.execute.missing"],
      [{ executeAs: LEAD_ROLE_ID, executionMode: "sdd" }, "roles.assignment.lead"],
      [{ executeAs: "fullstack-dev", executionMode: "turbo" }, "roles.assignment.executionMode.unknown"],
      [{ executeAs: "fullstack-dev", qcMode: "everything" }, "roles.assignment.qcMode.unknown"],
      [{ executeAs: "fullstack-dev", qcReportPath: "/tmp/qc.md" }, "roles.assignment.qcReport.role"],
      [{ executeAs: "qc-specialist", executionMode: "sdd", qcMode: "full tri-review" }, "roles.assignment.qcReport.missing"],
      [{ executeAs: "qc-specialist", executionMode: "sdd", qcReportPath: "/tmp/qc.md" }, "roles.assignment.qc.reviewPackage.missing"],
      [{ executeAs: "qc-specialist", qcReportPath: "N/A", planId: "plan-1" }, "roles.assignment.qcReport.planRow"],
      [{ executeAs: "qc-specialist", reviewPackagePath: "/tmp/d.diff", reviewReportPath: "/tmp/l2.md", qcReportPath: "/tmp/qc.md" }, "roles.assignment.qc.reviewReport"],
      [{ executeAs: "code-reviewer", executionMode: "sdd" }, "roles.assignment.review.package.missing"],
      [{ executeAs: "code-reviewer", executionMode: "inline" }, "roles.assignment.review.mode"],
      [{ executeAs: "code-reviewer", qcReportPath: "/tmp/qc.md" }, "roles.assignment.qcReport.role"],
      [{ executeAs: "code-reviewer", reviewPackagePath: "/tmp/d.diff" }, "roles.assignment.review.report.missing"],
      [{ executeAs: "code-reviewer", reviewReportPath: "/tmp/review/l2.md" }, "roles.assignment.review.report.orphan"],
      [{ executeAs: "code-reviewer", executionMode: "sdd", reviewPackagePath: "/tmp/d.diff", reviewReportPath: "relative/l2.md" }, "roles.assignment.review.report.absolute"],
      [{ executeAs: "code-reviewer", executionMode: "sdd", reviewPackagePath: "/tmp/d.diff", reviewReportPath: "/tmp/d.diff" }, "roles.assignment.review.report.alias"],
      [{ executeAs: "fullstack-dev", executionMode: "inline", reviewPackagePath: "/tmp/d.diff" }, "roles.assignment.report.mode"],
    ] as const;
    for (const [fields, code] of cases) {
      const result = resolveAssignmentDispatch(fields);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.refusal.code).toBe(code);
      expect(result.refusal.fix.length).toBeGreaterThan(0);
    }
  });

  test("a standard L2 reviewer Assignment resolves the canonical report path", () => {
    const dir = mkdtempSync(join(tmpdir(), "mstar-l2-assignment-"));
    try {
      const file = join(dir, "task-1-assignment.md");
      writeFileSync(
        file,
        "---\nexecute_as: code-reviewer\nexecution_mode: sdd\nreview_package_path: /tmp/sdd/branch-review.diff\nreview_report_path: /tmp/sdd/task-1-review.md\nqc_report_path: N/A\n---\n",
      );
      const parsed = parseSimpleFrontmatter(extractFrontmatterAndBody(readFileSync(file, "utf8")).frontmatter);
      const field = (key: string): string | undefined => (typeof parsed[key] === "string" ? (parsed[key] as string) : undefined);
      const resolved = resolveAssignmentDispatch({
        executeAs: field("execute_as"),
        executionMode: field("execution_mode"),
        reviewPackagePath: field("review_package_path"),
        reviewReportPath: field("review_report_path"),
        qcReportPath: field("qc_report_path"),
      });
      if (!resolved.ok) throw new Error(`dispatch refused: ${resolved.refusal.code}`);
      expect(resolved.dispatch).toMatchObject({ method: "sdd-review", writable: false, reportPath: "/tmp/sdd/task-1-review.md" });
      expect(resolved.dispatch.reportPath).not.toBe(field("review_package_path"));
      expect(resolved.dispatch.reportPath?.endsWith("/task-1-review.md")).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("parsed Assignment -> resolver -> selector -> exit", () => {
    const parse = (raw: string) => {
      const parsed = parseSimpleFrontmatter(extractFrontmatterAndBody(raw).frontmatter);
      const field = (key: string): string | undefined => (typeof parsed[key] === "string" ? (parsed[key] as string) : undefined);
      return resolveAssignmentDispatch({
        executeAs: field("execute_as"),
        executionMode: field("execution_mode"),
        taskCategory: field("task_category"),
        qcMode: field("qc_mode"),
        reviewPackagePath: field("review_package_path"),
        reviewReportPath: field("review_report_path"),
        qcReportPath: field("qc_report_path"),
        skillPresets: field("skill_presets"),
      });
    };
    const exitOf = (raw: string, triggers: string[]) => {
      const resolved = parse(raw);
      if (!resolved.ok) throw new Error(`dispatch refused: ${resolved.refusal.code}`);
      const mode = resolved.dispatch.writable ? "writable" : "read-only";
      const rows = closure(resolved.dispatch.roleId, triggers, resolved.dispatch.preset);
      const unit = runBoundedUnit(
        resolved.dispatch.roleId,
        rows,
        { mode, taskFacts: { triggers }, presetDecision: resolved.dispatch.preset },
        { rolesDir: ROLES_DIR, skillsRoot: SKILLS_ROOT },
      );
      if (!unit.ok) throw new Error(`unit refused: ${unit.refusal.code}`);
      return { dispatch: resolved.dispatch, targets: targets(rows), exit: unit.exit };
    };

    const implementation = exitOf(
      "---\nexecute_as: fullstack-dev\nexecution_mode: sdd\nskill_presets: none\nqc_mode: full tri-review\nreview_package_path: N/A\nqc_report_path: N/A\n---\n",
      ["sdd", "repo-write"],
    );
    expect(implementation.dispatch).toMatchObject({ method: "repo-write", writable: true, preset: "none" });
    expect(implementation.exit.mode).toBe("writable");
    expect([...implementation.targets].sort()).toEqual([
      "references/_shared/leaf-executor-core.md",
      "references/fullstack-dev-shared.md",
    ]);

    const review = exitOf(
      "---\nexecute_as: code-reviewer\nexecution_mode: sdd\nreview_package_path: /tmp/branch.diff\nreview_report_path: /tmp/review/l2.md\nqc_report_path: N/A\n---\n",
      ["sdd"],
    );
    expect(review.dispatch).toMatchObject({ method: "sdd-review", writable: false, reportPath: "/tmp/review/l2.md" });
    expect(review.exit.mode).toBe("read-only");
    expect(review.targets).toContain("mstar-sdd");
    expect(review.targets).not.toContain("references/_shared/leaf-optional-contracts.md");

    const qc = exitOf(
      "---\nexecute_as: qc-specialist\nexecution_mode: sdd\nreview_package_path: /tmp/branch.diff\nqc_report_path: /tmp/review/qc1.md\nqc_mode: full tri-review\n---\n",
      [],
    );
    expect(qc.dispatch).toMatchObject({ method: "qc-report", writable: false, reportPath: "/tmp/review/qc1.md" });
    expect(qc.exit.mode).toBe("read-only");
    expect(qc.targets).toContain("references/qc-specialist/reviewer-workflow.md");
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
      // see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md — a direct unit cannot select the lead-only phase gates, whatever the trigger.
      expected: [
        ["references/fullstack-dev-shared.md", "identity-owned"],
        [leaf, "identity-owned"],
        ["mstar-coding-behavior"],
        ["mstar-conventions"],
        ["mstar-branch-worktree"],
      ],
    },
    {
      role: "prototyper",
      triggers: ["repo-write", "ui", "design-system"],
      expected: [
        ["references/prototyper.md", "identity-owned"],
        [leaf, "identity-owned"],
        ["mstar-branch-worktree"],
        ["mstar-design-md"],
        ["mstar-design-system"],
      ],
    },
    {
      role: "verifier",
      triggers: ["design-system", "qc", "repo-write", "plan-documentation", "audit-mode"],
      expected: [
        ["references/verifier.md", "identity-owned"],
        [leaf, "identity-owned"],
        ["references/verifier-methods.md", "identity-owned"],
        ["mstar-verification", "task-selected", "Evaluation"],
        [sharedOptional, "task-selected", "Plan and documentation"],
        [sharedOptional, "task-selected", "Audit mode"],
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
      role: "frontend-dev",
      triggers: ["evidence-collection"],
      expected: [
        ["references/frontend-dev.md", "identity-owned"],
        [leaf, "identity-owned"],
        ["mstar-coding-behavior"],
        ["mstar-conventions"],
        ["mstar-verification", "task-selected", "Execution"],
        ["references/evidence-collection.md", "task-selected", "Producer observation"],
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
    expect(iteration.refusal.fix).toContain("pm-iteration");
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
