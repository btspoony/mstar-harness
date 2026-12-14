/**
 * Engine role capability inventory — the canonical declaration schema and
 * data: the declaration types, trigger facts, the shared-leaf split,
 * role-owned references and the per-role capability tables.
 * `role-capability-packs.ts` owns validation and the closure/selection loader
 * operations; this module imports nothing from it, so a consumer that needs
 * the inventory reads it without the corpus validators.
 *
 * Contract sources (the declarations implement their rules):
 * - `docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md`
 *   (three load classes, declaration fields, fail-closed closure).
 * - `skills/mstar-harness-core/references/entry-contract.md` (direct Mode /
 *   Authority / Exit; lifecycle, Done and delivery work escalate).
 * - `skills/mstar-roles/SKILL.md` (canonical role ids and family parameters —
 *   every role id here derives from `role-inventory.ts`).
 *
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md
 */
import { LEAD_ROLE_ID, ROLE_MAPPING } from "./role-inventory.js";

export type LoadClass = "identity-owned" | "task-selected" | "escalation-only";

export type DelegationPolicy = "forbidden" | "caller-granted";

/** One allowed target of a role package. `role_id` owns the target;
 * `target` is a skill-relative reference path, a skill id, or `role:<id>`
 * for a cross-role edge. */
export type CapabilityDeclaration = {
  role_id: string;
  load_class: LoadClass;
  target: string;
  chapter?: string;
  trigger?: string;
  delegation?: DelegationPolicy;
};

/** Observable request or Assignment fact behind each capability trigger, and
 * the token a caller passes in `TaskFacts.triggers`. Under `none` optional
 * topic-skill rows drop while a triggered role-owned method stays selected.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
export const CAPABILITY_TRIGGER_FACTS: Readonly<Record<string, string>> = {
  standard: "Assignment `Skill presets` is `standard` (implied by the standard preset decision; no token is required)",
  "repo-write": "the unit writes tracked repository files",
  "phase-gate": "the Assignment carries Prepare or Execute gate fields",
  ui: "the task involves UI work: planning, implementation, design tokens or UI review",
  "design-system": "the round derives prototype test inputs or compares an implementation to a design baseline",
  "evidence-collection": "the assigned action collects a new product observation rather than running an ordinary unit test",
  cli: "the round runs or interprets CLI commands",
  sdd: "`Execution mode: sdd`",
  "review-audit": "the assignment runs the audit-executor or PR-review variant (`Task category: audit`, or the `pr` review variant)",
  "pr-review": "the `pr` review variant",
  "high-risk": "the request is high-risk: marked, or a production deploy, destructive production config/data change, or no tested rollback",
  e2e: "a separately requested E2E, browser or device verification",
  "plan-documentation": "the unit performs a plan or documentation action",
  "audit-mode": "the Assignment is a read-only audit or review seat",
  "doc-corpus": "the deliverable is a knowledge, specs or ADR document",
  artifacts: "the round writes plan or review artifacts",
  prose: "the deliverable's prose is judged against HEAD",
  "skill-authoring": "a new skill, major rewrite, trigger-description change or behavior-shaping skill-text edit",
  "harness-text": "the round edits harness topic skills",
  "deep-lens": "QC deep-review lenses are requested",
  paths: "path symbols are needed for the assignment",
  route: "PM route selection or first dispatch",
  prepare: "PM prepares or materially revises a standalone or iteration development outcome, excluding compressed hotfixes",
  dispatch: "PM first implement dispatch",
  qc: "PM QC dispatch or findings work",
  acceptance: "PM Acceptance",
  parallel: "parallel implement or checkout alignment",
  iteration: "iteration lifecycle work",
  "owner-choice": "the agent is about to ask the owner to choose an implementation direction, approve one of several scopes, or reopen a settled direction",
  "feedback-export": "the operator requests an export of one completed, failed or interrupted task's feedback",
};

type TaskCapability = { target: string; trigger: string; chapter?: string };

const OPTIONAL_LEAF = "references/_shared/leaf-optional-contracts.md";

const LEAF_OPTIONAL_CAPABILITIES: readonly TaskCapability[] = [
  { target: OPTIONAL_LEAF, chapter: "Plan and documentation", trigger: "plan-documentation" },
  { target: OPTIONAL_LEAF, chapter: "Audit mode", trigger: "audit-mode" },
];

const QC_OWNED = [
  "references/qc-specialist/reviewer-workflow.md",
  "references/qc-specialist/reviewer-checklist.md",
  "references/qc-specialist/report-template.md",
] as const;

/** Role-owned references that load with the identity under every preset.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
const ROLE_OWNED_IDENTITY: Record<string, readonly string[]> = {
  "project-manager": ["mstar-harness-core"],
  "qc-specialist": [...QC_OWNED],
  "qc-specialist-2": [...QC_OWNED],
  "qc-specialist-3": [...QC_OWNED],
  verifier: ["references/verifier-methods.md"],
};

const CORE_STANDARD: readonly TaskCapability[] = [
  { target: "mstar-harness-core", trigger: "standard" },
  { target: "mstar-dispatch-gates", trigger: "standard" },
  { target: "mstar-host", trigger: "standard" },
];

const DEV_CAPABILITIES: readonly TaskCapability[] = [
  ...CORE_STANDARD,
  { target: "mstar-coding-behavior", trigger: "standard" },
  { target: "mstar-conventions", trigger: "standard" },
  { target: "mstar-branch-worktree", trigger: "repo-write" },
  { target: "mstar-phase-gates", trigger: "phase-gate" },
  { target: "mstar-design-md", trigger: "ui" },
  { target: "mstar-design-system", trigger: "design-system" },
  { target: "mstar-verification", chapter: "Execution", trigger: "evidence-collection" },
  { target: "references/evidence-collection.md", chapter: "Producer observation", trigger: "evidence-collection" },
  { target: "mstar-use-cli", trigger: "cli" },
  { target: "mstar-solution-options", trigger: "owner-choice" },
  { target: "mstar-feedback", trigger: "feedback-export" },
];

const QC_CAPABILITIES: readonly TaskCapability[] = [
  ...CORE_STANDARD,
  { target: "mstar-branch-worktree", trigger: "standard" },
  { target: "mstar-artifacts", trigger: "standard" },
  { target: "mstar-coding-behavior", trigger: "standard" },
  { target: "mstar-conventions", trigger: "paths" },
  { target: "mstar-design-md", trigger: "ui" },
  { target: "mstar-design-system", trigger: "design-system" },
  { target: "mstar-use-cli", trigger: "cli" },
  { target: "references/qc-specialist/deep-review-lenses.md", trigger: "deep-lens" },
];

/** Per-role task-selected capabilities. Under `none` the rows targeting
 * optional topic skills drop; role-owned methods still require their trigger.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
const TASK_CAPABILITIES: Record<string, readonly TaskCapability[]> = {
  "project-manager": [
    { target: "mstar-dispatch-gates", trigger: "route" },
    { target: "mstar-conventions", trigger: "route" },
    { target: "mstar-host", trigger: "route" },
    { target: "references/project-manager/operating-contract.md", chapter: "Host Dispatch Rule", trigger: "route" },
    { target: "references/project-manager/operating-contract.md", chapter: "PM Task Board Contract", trigger: "route" },
    { target: "mstar-phase-gates", trigger: "phase-gate" },
    { target: "mstar-prepare", trigger: "prepare" },
    { target: "references/project-manager/routing-and-dev-allocation.md", chapter: "Goal checkpoints", trigger: "prepare" },
    { target: "references/project-manager/operating-contract.md", chapter: "Phase Gates", trigger: "phase-gate" },
    {
      target: "references/project-manager/operating-contract.md",
      chapter: "Phase Routing Pre-Flight",
      trigger: "phase-gate",
    },
    { target: "mstar-artifacts", trigger: "dispatch" },
    { target: "references/project-manager/plan-management.md", trigger: "dispatch" },
    { target: "references/project-manager/operating-contract.md", chapter: "Dispatch preconditions", trigger: "route" },
    { target: "mstar-sdd", trigger: "sdd" },
    { target: "mstar-review-qc", trigger: "qc" },
    {
      target: "references/project-manager/operating-contract.md",
      chapter: "Non-Bypass Constraints",
      trigger: "qc",
    },
    {
      target: "references/project-manager/operating-contract.md",
      chapter: "PM-Specific NEVER Rules",
      trigger: "qc",
    },
    {
      target: "references/project-manager/operating-contract.md",
      chapter: "QC / Findings / Plan Lifecycle",
      trigger: "qc",
    },
    { target: "references/project-manager/acceptance.md", trigger: "acceptance" },
    { target: "references/verifier-methods.md", chapter: "Blind packet", trigger: "acceptance" },
    { target: "mstar-branch-worktree", trigger: "parallel" },
    { target: "mstar-iteration", trigger: "iteration" },
    { target: "mstar-use-cli", trigger: "cli" },
    { target: "mstar-solution-options", trigger: "owner-choice" },
    { target: "mstar-feedback", trigger: "feedback-export" },
  ],
  "product-manager": [
    ...CORE_STANDARD,
    { target: "mstar-phase-gates", trigger: "phase-gate" },
    { target: "mstar-conventions", trigger: "standard" },
    { target: "mstar-doc-corpus", trigger: "standard" },
    { target: "mstar-artifacts", trigger: "standard" },
    { target: "mstar-branch-worktree", trigger: "repo-write" },
    { target: "mstar-design-md", trigger: "ui" },
    { target: "mstar-solution-options", trigger: "owner-choice" },
    { target: "mstar-feedback", trigger: "feedback-export" },
  ],
  prototyper: [
    ...CORE_STANDARD,
    { target: "mstar-branch-worktree", trigger: "repo-write" },
    { target: "mstar-conventions", trigger: "paths" },
    { target: "mstar-design-md", trigger: "ui" },
    { target: "mstar-design-system", trigger: "design-system" },
    { target: "mstar-solution-options", trigger: "owner-choice" },
    { target: "mstar-use-cli", trigger: "cli" },
    { target: "mstar-feedback", trigger: "feedback-export" },
  ],
  verifier: [
    ...CORE_STANDARD,
    { target: "mstar-verification", chapter: "Evaluation", trigger: "standard" },
    { target: "mstar-design-md", trigger: "ui" },
    { target: "mstar-use-cli", trigger: "cli" },
  ],
  architect: [
    ...CORE_STANDARD,
    { target: "mstar-phase-gates", trigger: "phase-gate" },
    { target: "mstar-conventions", trigger: "standard" },
    { target: "mstar-doc-corpus", trigger: "standard" },
    { target: "mstar-artifacts", trigger: "standard" },
    { target: "mstar-branch-worktree", trigger: "repo-write" },
    { target: "mstar-design-md", trigger: "ui" },
    { target: "mstar-use-cli", trigger: "cli" },
    { target: "mstar-solution-options", trigger: "owner-choice" },
    { target: "mstar-feedback", trigger: "feedback-export" },
  ],
  "code-reviewer": [
    ...CORE_STANDARD,
    { target: "mstar-coding-behavior", trigger: "standard" },
    { target: "mstar-conventions", trigger: "standard" },
    { target: "mstar-sdd", trigger: "sdd" },
    { target: "mstar-audit", trigger: "review-audit" },
    { target: "mstar-branch-worktree", trigger: "pr-review" },
    { target: "mstar-use-cli", trigger: "cli" },
  ],
  "fullstack-dev": DEV_CAPABILITIES,
  "fullstack-dev-2": DEV_CAPABILITIES,
  "frontend-dev": DEV_CAPABILITIES,
  "qc-specialist": QC_CAPABILITIES,
  "qc-specialist-2": QC_CAPABILITIES,
  "qc-specialist-3": QC_CAPABILITIES,
  "ops-engineer": [
    ...CORE_STANDARD,
    { target: "mstar-coding-behavior", trigger: "standard" },
    { target: "mstar-conventions", trigger: "standard" },
    { target: "mstar-branch-worktree", trigger: "repo-write" },
    { target: "mstar-phase-gates", trigger: "phase-gate" },
    { target: "mstar-use-cli", trigger: "cli" },
    { target: "references/qc-specialist/reviewer-checklist.md", chapter: "High-risk ops", trigger: "high-risk" },
    { target: "mstar-e2e", trigger: "e2e" },
    { target: "mstar-verification", chapter: "Execution", trigger: "evidence-collection" },
    { target: "references/evidence-collection.md", chapter: "Producer observation", trigger: "evidence-collection" },
    { target: "mstar-solution-options", trigger: "owner-choice" },
    { target: "mstar-feedback", trigger: "feedback-export" },
  ],
  "writing-specialist": [
    ...CORE_STANDARD,
    { target: "mstar-conventions", trigger: "standard" },
    { target: "mstar-doc-corpus", trigger: "doc-corpus" },
    { target: "mstar-artifacts", trigger: "artifacts" },
    { target: "mstar-prose", trigger: "prose" },
    { target: "mstar-skill-authoring", trigger: "skill-authoring" },
    { target: "mstar-use-cli", trigger: "cli" },
    { target: "mstar-feedback", trigger: "feedback-export" },
  ],
  "prompt-engineer": [
    ...CORE_STANDARD,
    { target: "mstar-phase-gates", trigger: "harness-text" },
    { target: "mstar-conventions", trigger: "paths" },
    { target: "mstar-artifacts", trigger: "harness-text" },
    { target: "mstar-branch-worktree", trigger: "harness-text" },
    { target: "mstar-review-qc", trigger: "harness-text" },
    { target: "mstar-skill-authoring", trigger: "skill-authoring" },
    { target: "mstar-use-cli", trigger: "cli" },
    { target: "mstar-feedback", trigger: "feedback-export" },
  ],
};

const SHARED_LEAF = "references/_shared/leaf-executor-core.md";

/** Canonical declarations for every shipped role: identity and escalation
 * rows, the shared-leaf split, role-owned references and task-selected
 * capabilities with observable triggers.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
export const ROLE_CAPABILITY_DECLARATIONS: readonly CapabilityDeclaration[] = [
  ...ROLE_MAPPING.map(
    ({ agentId, reference }): CapabilityDeclaration => ({
      role_id: agentId,
      load_class: "identity-owned",
      target: reference,
      delegation: "forbidden",
    }),
  ),
  ...ROLE_MAPPING.filter(({ agentId }) => agentId !== LEAD_ROLE_ID).map(
    ({ agentId }): CapabilityDeclaration => ({
      role_id: agentId,
      load_class: "identity-owned",
      target: SHARED_LEAF,
      delegation: "forbidden",
    }),
  ),
  ...Object.entries(ROLE_OWNED_IDENTITY).flatMap(([roleId, targets]) =>
    targets.map(
      (target): CapabilityDeclaration => ({
        role_id: roleId,
        load_class: "identity-owned",
        target,
        delegation: "forbidden",
      }),
    ),
  ),
  ...ROLE_MAPPING.filter(({ agentId }) => agentId !== LEAD_ROLE_ID).flatMap(({ agentId }) =>
    LEAF_OPTIONAL_CAPABILITIES.map(
      (row): CapabilityDeclaration => ({
        role_id: agentId,
        load_class: "task-selected",
        target: row.target,
        chapter: row.chapter,
        trigger: row.trigger,
        delegation: "forbidden",
      }),
    ),
  ),
  ...Object.entries(TASK_CAPABILITIES).flatMap(([roleId, rows]) =>
    rows.map(
      (row): CapabilityDeclaration => ({
        role_id: roleId,
        load_class: "task-selected",
        target: row.target,
        ...(row.chapter === undefined ? {} : { chapter: row.chapter }),
        trigger: row.trigger,
        delegation: "forbidden",
      }),
    ),
  ),
  ...ROLE_MAPPING.filter(({ agentId }) => agentId !== LEAD_ROLE_ID).map(
    ({ agentId }): CapabilityDeclaration => ({
      role_id: agentId,
      load_class: "escalation-only",
      target: `role:${LEAD_ROLE_ID}`,
      delegation: "forbidden",
    }),
  ),
];
