/**
 * Engine role inventory — the canonical role ids, role-to-reference mapping
 * and family parameter tables shared by role-mapping validation and role
 * capability declarations.
 *
 * Source skills (semantic SSOT — this module holds the machine data only):
 * see skills/mstar-roles/SKILL.md
 */
/** The lead role: direct units escalate lifecycle, Done and delivery work to
 * it; it never appears as an escalation target of itself. */
export const LEAD_ROLE_ID = "project-manager";

/** One row of the role reference mapping (mstar-roles § Role Reference
 * Mapping): `agentId` → skill-relative reference file. */
export type RoleMappingEntry = { agentId: string; reference: string };

export const ROLE_MAPPING: readonly RoleMappingEntry[] = [
  { agentId: LEAD_ROLE_ID, reference: "references/project-manager.md" },
  { agentId: "product-manager", reference: "references/product-manager.md" },
  { agentId: "prototyper", reference: "references/prototyper.md" },
  { agentId: "verifier", reference: "references/verifier.md" },
  { agentId: "architect", reference: "references/architect.md" },
  { agentId: "code-reviewer", reference: "references/code-reviewer.md" },
  { agentId: "fullstack-dev", reference: "references/fullstack-dev-shared.md" },
  { agentId: "fullstack-dev-2", reference: "references/fullstack-dev-shared.md" },
  { agentId: "frontend-dev", reference: "references/frontend-dev.md" },
  { agentId: "qc-specialist", reference: "references/qc-specialist-shared.md" },
  { agentId: "qc-specialist-2", reference: "references/qc-specialist-shared.md" },
  { agentId: "qc-specialist-3", reference: "references/qc-specialist-shared.md" },
  { agentId: "ops-engineer", reference: "references/ops-engineer.md" },
  { agentId: "writing-specialist", reference: "references/writing-specialist.md" },
  { agentId: "prompt-engineer", reference: "references/prompt-engineer.md" },
];

/** Canonical role ids for binding, closure and shell checks — derived from
 * the mapping so no consumer keeps a second role list. */
export const CANONICAL_ROLE_IDS: readonly string[] = ROLE_MAPPING.map((row) => row.agentId);

/** A role family that MUST resolve to one shared reference file
 * (mstar-roles § Maintenance Rules). */
export type RoleFamily = { family: string; memberIds: readonly string[] };

export const SHARED_FAMILIES: readonly RoleFamily[] = [
  { family: "fullstack-dev", memberIds: ["fullstack-dev", "fullstack-dev-2"] },
  { family: "qc-specialist", memberIds: ["qc-specialist", "qc-specialist-2", "qc-specialist-3"] },
];

/** Dev-track parameter row (mstar-roles § Parameter Table (SSOT) — dev
 * track). */
export type DevTrackParam = { roleId: string; track: "primary" | "parallel_secondary" };

export const DEV_TRACK_PARAMS: readonly DevTrackParam[] = [
  { roleId: "fullstack-dev", track: "primary" },
  { roleId: "fullstack-dev-2", track: "parallel_secondary" },
];

/** QC reviewer parameter row (mstar-roles § Parameter Table (SSOT) — QC
 * reviewer). */
export type QcReviewerParam = { roleId: string; reviewerIndex: number; focus: string; reportSuffix: string };

export const QC_REVIEWER_PARAMS: readonly QcReviewerParam[] = [
  {
    roleId: "qc-specialist",
    reviewerIndex: 1,
    focus: "Architecture coherence and maintainability risk",
    reportSuffix: "qc1",
  },
  {
    roleId: "qc-specialist-2",
    reviewerIndex: 2,
    focus: "Security and correctness risk",
    reportSuffix: "qc2",
  },
  {
    roleId: "qc-specialist-3",
    reviewerIndex: 3,
    focus: "Performance and reliability risk",
    reportSuffix: "qc3",
  },
];
