/**
 * Engine role capability packs \u2014 the declaration schema, the canonical
 * inventory and the closure/selection loader operations.
 *
 * Runtime path: the loader operations are consumed by the direct selector,
 * `runBoundedUnit`, the `roles direct` CLI, `roles validate` and the drift
 * corpus guard; these declarations are both the role inventory and the
 * enforced selection contract for shipped role packages.
 *
 * Contract sources (this module implements their deterministic rules):
 * - `docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md`
 *   (three load classes, declaration fields, fail-closed closure, delegation
 *   forbidden by default).
 * - `skills/mstar-harness-core/references/entry-contract.md` (direct Mode /
 *   Authority / Exit; lifecycle, Done and delivery work escalate).
 * - `skills/mstar-roles/SKILL.md` (canonical role ids and family parameters \u2014
 *   every role id here derives from `role-inventory.ts`).
 *
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md
 */
import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, join, normalize, resolve } from "node:path";
import type { GateResult, Severity, ValidationResult } from "../../kernel/core.js";
import { isAuditTaskCategory } from "../../kernel/contracts.js";
import { CANONICAL_ROLE_IDS, DEV_TRACK_PARAMS, LEAD_ROLE_ID, QC_REVIEWER_PARAMS, ROLE_MAPPING, SHARED_FAMILIES } from "./role-inventory.js";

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

export type SelectedCapability = {
  role_id: string;
  load_class: LoadClass;
  target: string;
  chapter?: string;
};

export type DirectMode = "read-only" | "writable" | "verification";

export type UnitIntent = "bounded-unit" | "plan" | "iteration" | "done" | "delivery";

export type BoundedUnitRequest = {
  mode: DirectMode;
  intent?: UnitIntent;
  taskFacts: TaskFacts;
  presetDecision: PresetDecision;
};

export type DeclarationValidationOptions = {
  rolesDir?: string;
  skillsRoot?: string;
  requireCanonicalIdentities?: boolean;
};

export type ClosureValidationOptions = DeclarationValidationOptions & {
  declarations?: readonly CapabilityDeclaration[];
};

export type Refusal = { ok: false; refusal: ValidationResult };

export type RoleBinding = { ok: true; roleId: string; source: "explicit" | "inferred" } | Refusal;

export type RoleBindingFacts = { namedRoleIds?: readonly string[] };

export type PresetDecision = "none" | "standard" | "direct";

export type TaskFacts = { triggers?: readonly string[]; skills?: readonly string[] };

export type CapabilitySelection =
  | { ok: true; closure: SelectedCapability[]; escalations: SelectedCapability[] }
  | Refusal;

export type BoundedUnitResult =
  | { ok: true; exit: { mode: DirectMode; closure: SelectedCapability[] } }
  | Refusal;

const LOAD_CLASSES: readonly string[] = ["identity-owned", "task-selected", "escalation-only"];
const DELEGATION_POLICIES: readonly string[] = ["forbidden", "caller-granted"];
const DIRECT_MODES: readonly string[] = ["read-only", "writable", "verification"];
const DECLARATION_FIELDS: Record<string, true> = {
  role_id: true,
  load_class: true,
  target: true,
  chapter: true,
  trigger: true,
  delegation: true,
};
const AUTHORITY_FIELDS: Record<string, true> = {
  authority: true,
  mode: true,
  permissions: true,
  scope: true,
  write: true,
  delegation_grant: true,
};
const ROLE_TARGET_PREFIX = "role:";
export const ROLE_OWNED_PREFIX = "references/";
const ROLE_ID_SHAPE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHARED_LEAF = "references/_shared/leaf-executor-core.md";
const INVENTORY_FIX = `use one of: ${CANONICAL_ROLE_IDS.join(", ")}`;

const ROLE_ID_SET = new Set(CANONICAL_ROLE_IDS);
/** Canonical reference file per role — the identity-owned target every role
 * package must declare and every closure must load.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
const ROLE_REFERENCE: Record<string, string> = Object.fromEntries(
  ROLE_MAPPING.map((row) => [row.agentId, row.reference]),
);
const QC_SEAT_IDS = new Set(SHARED_FAMILIES.find((family) => family.family === "qc-specialist")?.memberIds ?? []);

function violation(severity: Severity, code: string, message: string, fix: string): ValidationResult {
  return { ok: false, severity, code, message, fix };
}

/** A refusal quotes a supplied value only when it has a string form, so a
 * malformed runtime value refuses instead of throwing from coercion.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
function describeInput(value: unknown): string {
  if (typeof value === "string") return `"${value}"`;
  return value === null ? "null" : typeof value;
}

/** `Object.hasOwn` coerces its key, so a malformed non-string preset has to be
 * refused before the rule lookup could throw from that coercion.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
function isPresetDecision(value: unknown): value is PresetDecision {
  return typeof value === "string" && Object.hasOwn(CAPABILITY_PRESET_RULES, value);
}

function refuse(code: string, message: string, fix: string): Refusal {
  return { ok: false, refusal: violation("high", code, message, fix) };
}

/** One selected or supplied closure entry, compared by the fields selection
 * emits. A duplicate declaration cannot produce the same key twice
 * (`roles.capability.duplicate`), so a set comparison is exact.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
function selectionKey(row: SelectedCapability): string {
  return `${row.role_id}\u0000${row.load_class}\u0000${row.target}\u0000${typeof row.chapter === "string" ? row.chapter : ""}`;
}

/** Observable request or Assignment fact behind each capability trigger, and
 * the token a caller passes in `TaskFacts.triggers`. Under `none` optional
 * topic-skill rows drop while a triggered role-owned method stays selected.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
export const CAPABILITY_TRIGGER_FACTS: Readonly<Record<string, string>> = {
  standard: "Assignment `Skill presets` is `standard` (implied by the standard preset decision; no token is required)",
  "repo-write": "the unit writes tracked repository files",
  "phase-gate": "the Assignment carries Prepare or Execute gate fields",
  ui: "the task involves UI work: planning, implementation, design tokens or UI review",
  "design-system": "the round converges an implementation onto an existing baseline",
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
  dispatch: "PM first implement dispatch",
  qc: "PM QC dispatch or findings work",
  acceptance: "PM Acceptance",
  parallel: "parallel implement or checkout alignment",
  iteration: "iteration lifecycle work",
  "owner-choice": "the agent is about to ask the owner to choose an implementation direction, approve one of several scopes, or reopen a settled direction",
};

type TaskCapability = { target: string; trigger: string; chapter?: string };

/** Unconditional lifecycle and role-hub startup topics: a direct unit never
 * selects these as task-selected capabilities, whatever their trigger.
 * `standard` keeps them for lead use. An identity-owned declaration for the
 * same target is mandatory identity and no preset excludes it — the lead
 * package's identity owns `mstar-harness-core` that way, and its direct
 * refusal belongs to the request binding and the bounded-unit runner.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
export const DIRECT_STARTUP_EXCLUSIONS: Readonly<Record<string, true>> = {
  "mstar-harness-core": true,
  "mstar-roles": true,
  "mstar-host": true,
  "mstar-dispatch-gates": true,
};

/** Tokens that also satisfy another observable fact: a PR-review request
 * always needs the audit method, and a first dispatch is a route boundary.
 * Selection expands these before matching, so callers pass only the
 * directly applicable token.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
export const TRIGGER_IMPLICATIONS: Readonly<Record<string, readonly string[]>> = {
  "pr-review": ["review-audit"],
  dispatch: ["route"],
};

const OPTIONAL_LEAF = "references/_shared/leaf-optional-contracts.md";

/** Human-readable preset-selection semantics shared by the engine selector and
 * the skill-only capability asset: `standard` is lead/PM only, so a direct
 * consumer refuses it instead of selecting its closure.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
export const CAPABILITY_PRESET_DESCRIPTIONS = {
  direct: "every identity-owned target plus triggered task-selected targets; lifecycle startup topics are excluded from task selection",
  none: "mandatory identity, triggered role-owned methods, and the preset-independent owner-choice advice target",
  standard: "lead/PM engine use only; direct consumers must refuse it",
} as const;

/** Target-resolution contract published with the asset. */
export const CAPABILITY_ASSET_RESOLUTION = {
  skill: "<skillsRoot>/<target>/SKILL.md",
  reference: "<rolesDir>/<target>",
  role: "<rolesDir>/<id>.md",
  chapter: "exact section heading or one trailing parenthesized qualifier; text after the qualifier is rejected",
} as const;

/** Triggered advice that loads under every preset and is not narrowed by a
 * named skill list; the trigger, not the preset, owns it.
 * see skills/mstar-roles/references/_shared/leaf-executor-core.md */
export const PRESET_INDEPENDENT_CAPABILITIES = [
  { target: "mstar-solution-options", trigger: "owner-choice" },
] as const;

/** Machine-readable form of `CAPABILITY_PRESET_DESCRIPTIONS`, applied by
 * `selectCapabilityClosure`: the target set excluded from task selection,
 * whether a `standard`-tagged row loads implicitly, and whether only
 * role-owned targets survive the preset.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
export const CAPABILITY_PRESET_RULES = {
  direct: {
    leadOnly: false,
    excludes: Object.keys(DIRECT_STARTUP_EXCLUSIONS),
    standardTag: "implicit",
    roleOwnedOnly: false,
  },
  none: {
    leadOnly: false,
    excludes: [],
    standardTag: "excluded",
    roleOwnedOnly: true,
  },
  standard: {
    leadOnly: true,
    excludes: [],
    standardTag: "implicit",
    roleOwnedOnly: false,
  },
} as const;

/** Observable request-kind facts for an unbound direct request: one token names
 * the work kind, the role it binds and the capability facts it implies.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
export const DIRECT_REQUEST_KINDS: Readonly<
  Record<string, { roleId: string; triggers: readonly string[] }>
> = {
  ui: { roleId: "frontend-dev", triggers: ["ui"] },
  implementation: { roleId: "fullstack-dev", triggers: ["repo-write"] },
  architecture: { roleId: "architect", triggers: ["plan-documentation"] },
  "decision-record": { roleId: "architect", triggers: ["plan-documentation"] },
  audit: { roleId: "code-reviewer", triggers: ["review-audit"] },
  review: { roleId: "code-reviewer", triggers: ["review-audit"] },
  "pr-review": { roleId: "code-reviewer", triggers: ["pr-review"] },
  ops: { roleId: "ops-engineer", triggers: [] },
  "production-deploy": { roleId: "ops-engineer", triggers: ["high-risk"] },
  "destructive-production-change": { roleId: "ops-engineer", triggers: ["high-risk"] },
  "no-tested-rollback": { roleId: "ops-engineer", triggers: ["high-risk"] },
  e2e: { roleId: "ops-engineer", triggers: ["e2e"] },
  documentation: { roleId: "writing-specialist", triggers: ["doc-corpus"] },
  "harness-text": { roleId: "prompt-engineer", triggers: ["harness-text"] },
};

export type DirectRequestResolution =
  | { ok: true; roleId: string; source: "explicit" | "inferred"; triggers: string[] }
  | Refusal;

/** Resolve a direct request: an explicit binding wins; otherwise one request
 * kind selects one role. Request-kind and explicit trigger facts merge; a
 * multi-role request or the lead role refuses. */
export function resolveDirectRequest(
  explicitBinding: string | undefined | null,
  requestKinds: readonly string[] = [],
  explicitTriggers: readonly string[] = [],
): DirectRequestResolution {
  const acceptedKinds = Object.keys(DIRECT_REQUEST_KINDS);
  const triggers = new Set<string>(explicitTriggers);
  const kindRoles = new Set<string>();
  for (const kind of requestKinds) {
    if (!Object.hasOwn(DIRECT_REQUEST_KINDS, kind)) {
      return refuse(
        "roles.direct.requestKind.unknown",
        `request kind "${kind}" is not a direct request kind`,
        `use --request-kind with one of: ${acceptedKinds.join(", ")}`,
      );
    }
    const entry = DIRECT_REQUEST_KINDS[kind]!;
    kindRoles.add(entry.roleId);
    for (const trigger of entry.triggers) triggers.add(trigger);
  }
  const unknownTrigger = [...triggers].find((trigger) => !Object.hasOwn(CAPABILITY_TRIGGER_FACTS, trigger));
  if (unknownTrigger !== undefined) {
    return refuse(
      "roles.direct.trigger.unknown",
      `direct trigger "${unknownTrigger}" is not a documented capability fact`,
      `use --trigger with one of: ${Object.keys(CAPABILITY_TRIGGER_FACTS).join(", ")}`,
    );
  }

  const binding =
    explicitBinding === undefined || explicitBinding === null
      ? kindRoles.size === 0
        ? refuse(
            "roles.direct.binding.missing",
            "a direct request supplies neither an explicit role nor a request kind",
            `pass --role <role-id> or --request-kind with one of: ${acceptedKinds.join(", ")}`,
          )
        : kindRoles.size > 1
          ? refuse(
              "roles.direct.binding.ambiguous",
              `the request kinds select several roles (${[...kindRoles].join(", ")})`,
              `pass --role <role-id> to bind one of: ${[...kindRoles].join(", ")}`,
            )
          : resolveRoleBinding(undefined, { namedRoleIds: [...kindRoles] })
      : resolveRoleBinding(explicitBinding);
  if (!binding.ok) return binding;
  if (binding.roleId === LEAD_ROLE_ID) {
    return refuse(
      "roles.direct.lead-role",
      `direct work cannot bind the lead role "${LEAD_ROLE_ID}"`,
      `bind a leaf role, or use the "${LEAD_ROLE_ID === "project-manager" ? "pm" : LEAD_ROLE_ID}" entry for plan and delivery work`,
    );
  }
  return { ok: true, roleId: binding.roleId, source: binding.source, triggers: [...triggers] };
}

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
  { target: "mstar-use-cli", trigger: "cli" },
  { target: "mstar-solution-options", trigger: "owner-choice" },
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
    { target: "mstar-branch-worktree", trigger: "parallel" },
    { target: "mstar-iteration", trigger: "iteration" },
    { target: "mstar-use-cli", trigger: "cli" },
    { target: "mstar-solution-options", trigger: "owner-choice" },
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
    { target: "mstar-solution-options", trigger: "owner-choice" },
  ],
  "writing-specialist": [
    ...CORE_STANDARD,
    { target: "mstar-conventions", trigger: "standard" },
    { target: "mstar-doc-corpus", trigger: "doc-corpus" },
    { target: "mstar-artifacts", trigger: "artifacts" },
    { target: "mstar-prose", trigger: "prose" },
    { target: "mstar-skill-authoring", trigger: "skill-authoring" },
    { target: "mstar-use-cli", trigger: "cli" },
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
  ],
};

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

/** Target resolution is path-based on purpose: a validator may read the
 * corpus, while model startup only needs the inventory data. `missingRoot`
 * names the corpus root the target needs but the caller did not supply.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
function resolveTarget(
  target: string,
  options: DeclarationValidationOptions,
): { roleId?: string; file?: string; missingRoot?: "rolesDir" | "skillsRoot" } {
  if (target.startsWith(ROLE_TARGET_PREFIX)) {
    return { roleId: target.slice(ROLE_TARGET_PREFIX.length) };
  }
  if (target.includes("/")) {
    return options.rolesDir === undefined
      ? { missingRoot: "rolesDir" }
      : { file: join(options.rolesDir, target) };
  }
  return options.skillsRoot === undefined
    ? { missingRoot: "skillsRoot" }
    : { file: join(options.skillsRoot, target, "SKILL.md") };
}

type TargetRead = { ok: true; text: string } | { ok: false; reason: "missing" | "unreadable" };

/** A target is loadable only as a readable regular file; a symlink resolving
 * to one is fine, a directory or an unreadable file is not.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
function readTargetFile(file: string): TargetRead {
  try {
    if (!statSync(file).isFile()) return { ok: false, reason: "unreadable" };
    return { ok: true, text: readFileSync(file, "utf8") };
  } catch (error) {
    return { ok: false, reason: (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "unreadable" };
  }
}

function hasChapter(text: string, chapter: string): boolean {
  const wanted = chapter.replace(/\s+/g, " ").trim();
  if (wanted === "") return false;
  let fence: { marker: "`" | "~"; length: number } | null = null;
  for (const line of text.split(/\r?\n/)) {
    const run = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (fence !== null) {
      // Only the same marker, at least as long, with no info string closes it; see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md
      if (run !== null && run[1][0] === fence.marker && run[1].length >= fence.length && run[2].trim() === "") {
        fence = null;
      }
      continue;
    }
    if (run !== null) {
      fence = { marker: run[1][0] as "`" | "~", length: run[1].length };
      continue;
    }
    const heading = line.match(/^#{1,6}\s+(.*?)\s*#*\s*$/);
    if (heading === null) continue;
    const title = heading[1].replace(/\s+/g, " ").trim();
    if (title === wanted || (title.startsWith(wanted) && /^\s*\([^()]*\)$/.test(title.slice(wanted.length)))) return true;
  }
  return false;
}

function cycleViolation(declarations: readonly CapabilityDeclaration[]): ValidationResult | null {
  const edges = new Map<string, string[]>();
  for (const { role_id, load_class, target } of declarations) {
    if (load_class === "escalation-only" || typeof target !== "string" || !target.startsWith(ROLE_TARGET_PREFIX)) continue;
    const next = target.slice(ROLE_TARGET_PREFIX.length);
    edges.set(role_id, [...(edges.get(role_id) ?? []), next]);
  }
  const state = new Map<string, "visiting" | "done">();
  const path: string[] = [];
  const visit = (roleId: string): ValidationResult | null => {
    if (state.get(roleId) === "done") return null;
    if (state.get(roleId) === "visiting") {
      const loop = [...path.slice(path.indexOf(roleId)), roleId];
      return violation(
        "high",
        "roles.capability.cycle",
        `role capability declarations form a load cycle: ${loop.join(" -> ")}`,
        "remove the cross-role load or declare the target escalation-only so it is a handoff hint, never loaded",
      );
    }
    state.set(roleId, "visiting");
    path.push(roleId);
    for (const next of edges.get(roleId) ?? []) {
      const found = visit(next);
      if (found !== null) return found;
    }
    path.pop();
    state.set(roleId, "done");
    return null;
  };
  for (const roleId of edges.keys()) {
    const found = visit(roleId);
    if (found !== null) return found;
  }
  return null;
}

/** Structural rules — checkable from the declaration data and the canonical
 * inventory alone, with no corpus read.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
function structuralViolations(declarations: readonly CapabilityDeclaration[]): ValidationResult[] {
  const violations: ValidationResult[] = [];
  const seen = new Set<string>();
  const loadClasses = new Map<string, Set<string>>();

  for (const row of declarations) {
    const record = row as unknown as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (DECLARATION_FIELDS[key] === true) continue;
      violations.push(
        AUTHORITY_FIELDS[key] === true
          ? violation(
              "high",
              "roles.capability.authority.widen",
              `declaration for "${String(record.role_id)}" sets "${key}" \u2014 a role package cannot widen direct mode, authority, permissions or scope`,
              `remove "${key}"; direct authority comes only from the request mode (entry-contract.md)`,
            )
          : violation(
              "medium",
              "roles.capability.field.unknown",
              `declaration for "${String(record.role_id)}" has unknown field "${key}"`,
              `use only role_id, load_class, target, chapter, trigger and delegation`,
            ),
      );
    }

    if (typeof row.role_id !== "string" || !ROLE_ID_SET.has(row.role_id)) {
      violations.push(
        violation(
          "high",
          "roles.capability.role.unknown",
          `declaration names role "${String(row.role_id)}" which is not in the canonical inventory`,
          INVENTORY_FIX,
        ),
      );
      continue;
    }
    if (!LOAD_CLASSES.includes(row.load_class)) {
      violations.push(
        violation(
          "medium",
          "roles.capability.loadClass",
          `declaration for "${row.role_id}" has load_class "${String(row.load_class)}"`,
          `use identity-owned, task-selected or escalation-only`,
        ),
      );
    }
    if (typeof row.target !== "string" || row.target.trim() === "") {
      violations.push(
        violation(
          "medium",
          "roles.capability.target.missing",
          `declaration for "${row.role_id}" has no target`,
          "name the reference path, skill id or role:<id> the declaration selects",
        ),
      );
    }
    if (row.chapter !== undefined && typeof row.chapter !== "string") {
      violations.push(
        violation(
          "medium",
          "roles.capability.chapter.type",
          `declaration for "${row.role_id}" has a non-string chapter (${typeof row.chapter})`,
          "name the chapter heading as a string, or drop the chapter selector",
        ),
      );
    }
    if (row.trigger !== undefined && (typeof row.trigger !== "string" || row.trigger.trim() === "")) {
      violations.push(
        violation(
          "medium",
          "roles.capability.trigger.missing",
          `declaration for "${row.role_id}" has an empty trigger`,
          "name the observable request or Assignment fact that selects this target, or drop the trigger",
        ),
      );
    }
    if (row.load_class === "task-selected" && row.trigger === undefined) {
      violations.push(
        violation(
          "medium",
          "roles.capability.trigger.missing",
          `task-selected declaration "${row.target}" for "${row.role_id}" has no observable trigger`,
          "add the trigger fact that selects this target, or make the target identity-owned",
        ),
      );
    }
    if (typeof row.trigger === "string" && !Object.hasOwn(CAPABILITY_TRIGGER_FACTS, row.trigger)) {
      violations.push(
        violation(
          "medium",
          "roles.capability.trigger.unknown",
          `declaration for "${row.role_id}" uses trigger "${row.trigger}" which is not a documented capability fact`,
          `use one of: ${Object.keys(CAPABILITY_TRIGGER_FACTS).join(", ")}`,
        ),
      );
    }
    if (row.delegation !== undefined && !DELEGATION_POLICIES.includes(row.delegation)) {
      violations.push(
        violation(
          "high",
          "roles.capability.delegation",
          `declaration for "${row.role_id}" has delegation policy "${String(row.delegation)}"`,
          "use forbidden or caller-granted; delegation needs an explicit caller grant",
        ),
      );
    }
    const chapterIsString = typeof row.chapter === "string";
    if (row.load_class === "identity-owned" && row.target === ROLE_REFERENCE[row.role_id] && chapterIsString) {
      violations.push(
        violation(
          "high",
          "roles.capability.identity.chaptered",
          `declaration for "${row.role_id}" selects chapter "${row.chapter}" of its canonical identity "${row.target}"`,
          "declare the canonical role reference as one unchaptered identity-owned target; the complete identity is not chapter-selectable",
        ),
      );
    }

    if (row.chapter === undefined || chapterIsString) {
      const chapterKey = chapterIsString ? row.chapter : "";
      const identity = `${row.role_id}\u0000${row.target}\u0000${chapterKey}`;
      const loadClass = String(row.load_class);
      if (seen.has(`${identity}\u0000${loadClass}`)) {
        violations.push(
          violation(
            "medium",
            "roles.capability.duplicate",
            `declaration for "${row.role_id}" repeats target "${row.target}"${chapterIsString ? ` chapter "${row.chapter}"` : ""} as ${loadClass}`,
            "keep one declaration per role, target, chapter and load class",
          ),
        );
      }
      seen.add(`${identity}\u0000${loadClass}`);
      /** A target loads under exactly one class, so the same slot declared twice
       * under two classes is the same duplicate, not two declarations.
       * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
      const classes = loadClasses.get(identity) ?? new Set<string>();
      if (classes.size > 0 && !classes.has(loadClass)) {
        violations.push(
          violation(
            "medium",
            "roles.capability.duplicate",
            `declaration for "${row.role_id}" loads target "${row.target}"${chapterIsString ? ` chapter "${row.chapter}"` : ""} as both ${[...classes].join(" and ")} and ${loadClass}`,
            "keep one declaration per role, target and chapter; a target loads under exactly one load class",
          ),
        );
      }
      classes.add(loadClass);
      loadClasses.set(identity, classes);
    }

    if (typeof row.target !== "string" || row.target.trim() === "") continue;
    if (!row.target.startsWith(ROLE_TARGET_PREFIX)) continue;
    const roleTarget = row.target.slice(ROLE_TARGET_PREFIX.length);
    if (!ROLE_ID_SET.has(roleTarget)) {
      violations.push(
        violation(
          "medium",
          "roles.capability.target.unknown",
          `declaration for "${row.role_id}" loads role "${roleTarget}" which is not in the canonical inventory`,
          INVENTORY_FIX,
        ),
      );
    }
    if (chapterIsString) {
      violations.push(
        violation(
          "medium",
          "roles.capability.chapter.target",
          `declaration for "${row.role_id}" selects chapter "${row.chapter}" on a role target`,
          "select chapters only on skill or reference targets",
        ),
      );
    }
  }

  const cycle = cycleViolation(declarations);
  if (cycle !== null) violations.push(cycle);
  return violations;
}

/** Corpus rules — target existence and chapter headings. A root a target
 * needs but the caller did not supply yields an incomplete refusal, never a
 * silent pass.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
function corpusViolations(
  declarations: readonly CapabilityDeclaration[],
  options: DeclarationValidationOptions,
): ValidationResult[] {
  const violations: ValidationResult[] = [];
  const missingRoots = new Set<string>();
  const reads = new Map<string, TargetRead>();
  const read = (file: string): TargetRead => {
    let result = reads.get(file);
    if (result === undefined) {
      result = readTargetFile(file);
      reads.set(file, result);
    }
    return result;
  };
  for (const row of declarations) {
    if (typeof row.target !== "string" || row.target.trim() === "") continue;
    if (row.target.startsWith(ROLE_TARGET_PREFIX)) continue;
    const resolved = resolveTarget(row.target, options);
    if (resolved.missingRoot !== undefined) {
      missingRoots.add(resolved.missingRoot);
      continue;
    }
    const file = resolved.file;
    if (file === undefined) continue;
    const target = read(file);
    if (!target.ok) {
      violations.push(
        target.reason === "missing"
          ? violation(
              "medium",
              "roles.capability.target.unknown",
              `declaration for "${row.role_id}" targets "${row.target}" which does not resolve to ${file}`,
              "create the target or fix the declaration (mstar-roles Role Reference Mapping)",
            )
          : violation(
              "medium",
              "roles.capability.target.unreadable",
              `declaration for "${row.role_id}" targets "${row.target}" which is not a readable regular file at ${file}`,
              "replace the path with the target document, fix its permissions, or repair the declaration",
            ),
      );
      continue;
    }
    if (typeof row.chapter !== "string") continue;
    if (!hasChapter(target.text, row.chapter)) {
      violations.push(
        violation(
          "medium",
          "roles.capability.chapter.missing",
          `declaration for "${row.role_id}" selects chapter "${row.chapter}" which is not a section heading in ${file}`,
          "select an existing chapter heading or update the target",
        ),
      );
    }
  }
  if (missingRoots.size > 0) {
    const roots = [...missingRoots].join(" and ");
    violations.push(
      violation(
        "medium",
        "roles.corpus.incomplete",
        `target existence and chapter headings were not verified because ${roots} was not supplied`,
        `pass ${roots} to verify these declarations against the loaded corpus; only role:<id> targets are verifiable from the inventory alone`,
      ),
    );
  }
  return violations;
}

/** Selected-target checks for one closure: readable target documents and
 * declared chapters only, so an unrelated unselected declaration cannot fail
 * a direct lookup.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
function selectedTargetViolations(
  roleId: string,
  closure: readonly SelectedCapability[],
  options: ClosureValidationOptions,
): ValidationResult[] {
  const violations: ValidationResult[] = [];
  const missingRoots = new Set<string>();
  const reads = new Map<string, TargetRead>();
  const read = (file: string): TargetRead => {
    let result = reads.get(file);
    if (result === undefined) {
      result = readTargetFile(file);
      reads.set(file, result);
    }
    return result;
  };
  for (const item of closure) {
    if (item.role_id !== roleId || item.target.startsWith(ROLE_TARGET_PREFIX)) continue;
    const resolved = resolveTarget(item.target, options);
    if (resolved.missingRoot !== undefined) {
      missingRoots.add(resolved.missingRoot);
      continue;
    }
    const file = resolved.file;
    if (file === undefined) continue;
    const target = read(file);
    if (!target.ok) {
      violations.push(
        target.reason === "missing"
          ? violation(
              "medium",
              "roles.closure.target.unknown",
              `closure for "${roleId}" loads "${item.target}" which does not resolve to ${file}`,
              "create the target, fix the declaration, or pass the corpus root it needs",
            )
          : violation(
              "medium",
              "roles.closure.target.unreadable",
              `closure for "${roleId}" loads "${item.target}" which is not a readable regular file at ${file}`,
              "replace the path with the target document, fix its permissions, or repair the declaration",
            ),
      );
      continue;
    }
    if (item.chapter !== undefined && !hasChapter(target.text, item.chapter)) {
      violations.push(
        violation(
          "medium",
          "roles.closure.chapter.missing",
          `closure for "${roleId}" selects chapter "${item.chapter}" which is not a section heading in ${file}`,
          "select a declared section heading or repair the target",
        ),
      );
    }
  }
  if (missingRoots.size > 0) {
    const roots = [...missingRoots].join(" and ");
    violations.push(
      violation(
        "medium",
        "roles.corpus.incomplete",
        `selected target documents were not verified because ${roots} was not supplied`,
        `pass ${roots} to verify the selected closure against the loaded corpus`,
      ),
    );
  }
  return violations;
}

/** Does one candidate corpus serve the selected closure? Every selected target
 * must resolve to a readable regular file — a role-owned reference or a topic
 * skill's own `SKILL.md` — so a host can pick the corpus that can load the
 * request. Chapters and unselected declarations are outside this preflight.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
export function selectedTargetsResolve(
  roleId: string,
  closure: readonly SelectedCapability[],
  options: DeclarationValidationOptions,
): boolean {
  return closure.every((item) => {
    if (item.role_id !== roleId || item.target.startsWith(ROLE_TARGET_PREFIX)) return true;
    const resolved = resolveTarget(item.target, options);
    return resolved.missingRoot === undefined && resolved.file !== undefined && readTargetFile(resolved.file).ok;
  });
}

/** Validate declarations: structural rules always, corpus rules only when
 * the roots they need are supplied. Rootless validation of a file target or
 * chapter refuses as incomplete instead of claiming it exists. */
export function validateCapabilityDeclarations(
  declarations: readonly CapabilityDeclaration[],
  options: DeclarationValidationOptions = {},
): GateResult {
  const violations = [...structuralViolations(declarations), ...corpusViolations(declarations, options)];
  if (options.requireCanonicalIdentities === true) {
    if (declarations.length === 0) {
      violations.push(
        violation(
          "high",
          "roles.capability.declarations.empty",
          "the capability declaration asset declares no capabilities",
          "regenerate the asset from the engine SSOT with bun scripts/export-role-capabilities.ts --write",
        ),
      );
    }
    for (const roleId of CANONICAL_ROLE_IDS) {
      const present = declarations.some(
        (row) =>
          row.role_id === roleId &&
          row.load_class === "identity-owned" &&
          row.chapter === undefined &&
          row.target === ROLE_REFERENCE[roleId],
      );
      if (!present) {
        violations.push(
          violation(
            "high",
            "roles.capability.identity.missing",
            `capability declarations have no canonical identity-owned target for role "${roleId}"`,
            `declare { role_id: "${roleId}", load_class: "identity-owned", target: "${ROLE_REFERENCE[roleId]}" }`,
          ),
        );
      }
    }
  }
  return { ok: violations.length === 0, violations };
}

/** Resolve exactly one canonical role id: a valid explicit binding always
 * wins; inference reads only role ids the request itself names. */
export function resolveRoleBinding(
  explicitBinding: string | undefined | null,
  facts: RoleBindingFacts = {},
): RoleBinding {
  if (explicitBinding !== undefined && explicitBinding !== null) {
    const id = explicitBinding.trim();
    if (!ROLE_ID_SHAPE.test(id)) {
      return refuse(
        "roles.binding.malformed",
        `explicit role binding "${explicitBinding}" is not a role id (lowercase letters, digits and hyphens)`,
        INVENTORY_FIX,
      );
    }
    if (!ROLE_ID_SET.has(id)) {
      return refuse(
        "roles.binding.explicit.unknown",
        `explicit role binding "${id}" is not in the canonical role inventory`,
        INVENTORY_FIX,
      );
    }
    return { ok: true, roleId: id, source: "explicit" };
  }

  const namedRoleIds = (facts.namedRoleIds ?? []).map((id) => String(id).trim());
  if (namedRoleIds.length === 0) {
    return refuse(
      "roles.binding.inferred.missing",
      "no explicit role binding and the request names no role, so no identity can be resolved",
      `pass an explicit binding (role=<id>) or name the role in the request; ${INVENTORY_FIX}`,
    );
  }
  for (const named of namedRoleIds) {
    if (!ROLE_ID_SHAPE.test(named)) {
      return refuse(
        "roles.binding.malformed",
        `the request names "${named}" which is not a role id (lowercase letters, digits and hyphens)`,
        INVENTORY_FIX,
      );
    }
    if (!ROLE_ID_SET.has(named)) {
      return refuse(
        "roles.binding.inferred.unknown",
        `the request names role "${named}" which is not in the canonical role inventory`,
        INVENTORY_FIX,
      );
    }
  }
  const distinct = [...new Set(namedRoleIds)];
  if (distinct.length > 1) {
    return refuse(
      "roles.binding.inferred.ambiguous",
      `the request names several roles (${distinct.join(", ")}), so the identity and its authority boundary are ambiguous`,
      `pass an explicit binding (role=<id>) naming one of: ${distinct.join(", ")}`,
    );
  }
  return { ok: true, roleId: distinct[0], source: "inferred" };
}

/** Map an Assignment's `Skill presets:` decision to the direct selector's
 * preset: explicit none selects `none`; an ordinary leaf baseline (omitted or
 * `standard`) selects `direct`; the lead's standard baseline stays `standard`
 * and a direct unit refuses it. An unknown token refuses with the accepted
 * values.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
export function resolveAssignmentPreset(
  roleId: string,
  skillPresets: string | undefined,
): { ok: true; preset: PresetDecision } | Refusal {
  const token = skillPresets?.trim().toLowerCase() ?? "";
  if (token === "none") return { ok: true, preset: "none" };
  if (token === "standard" || token === "") {
    return { ok: true, preset: roleId === LEAD_ROLE_ID ? "standard" : "direct" };
  }
  return refuse(
    "roles.direct.preset.unknown",
    `Assignment Skill presets "${skillPresets}" is not a recognized direct preset decision`,
    'use Skill presets: none, standard, or omit it for the leaf direct baseline',
  );
}

export type AssignmentDispatchInput = {
  executeAs?: string;
  executionMode?: string;
  taskCategory?: string;
  qcMode?: string;
  reviewPackagePath?: string;
  reviewReportPath?: string;
  qcReportPath?: string;
  planId?: string;
  skillPresets?: string;
};

export type AssignmentMethod = "sdd-review" | "qc-report" | "repo-write" | "inline" | "bounded-unit";

export type AssignmentDispatch = {
  roleId: string;
  preset: PresetDecision;
  executionMode: "sdd" | "inline" | "qc" | "none";
  method: AssignmentMethod;
  writable: boolean;
  reportPath?: string;
  skills?: string[];
  /** Observable capability facts the Assignment itself supplies beyond method
   * and write authority — an audit round carries `review-audit`.
   * see skills/drt/SKILL.md § Direct protocol */
  triggers?: string[];
};

const KNOWN_SKILL_TARGETS: ReadonlySet<string> = new Set(
  ROLE_CAPABILITY_DECLARATIONS.filter(
    (row) => row.load_class === "task-selected" && !row.target.includes("/") && !row.target.startsWith("role:"),
  ).map((row) => row.target),
);

function roleTaskSkills(roleId: string): ReadonlySet<string> {
  return new Set(
    ROLE_CAPABILITY_DECLARATIONS.filter(
      (row) => row.role_id === roleId && row.load_class === "task-selected" && KNOWN_SKILL_TARGETS.has(row.target),
    ).map((row) => row.target),
  );
}

/** Existing paths are the same file when their real paths or dev/ino agree;
 * non-existing outputs fall back to the lexical checks at the call site.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
function filesystemIdentity(left: string, right: string): boolean {
  try {
    if (realpathSync(left) === realpathSync(right)) return true;
  } catch {
    // non-existing output falls back to lexical checks; see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md
  }
  try {
    const a = statSync(left);
    const b = statSync(right);
    if (a.dev === b.dev && a.ino === b.ino) return true;
  } catch {
    // non-existing output falls back to lexical checks; see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md
  }
  return false;
}

/** Resolve a parsed Assignment into the dispatch decision a seat consumes:
 * role, preset, method, writable authority and report paths. Request wording
 * is not an input. Reviewer and QC roles fail closed without their assigned
 * evidence and report paths; a named skill list intersects the role's
 * declared task capabilities. Unknown or contradictory fields refuse with a
 * named recovery.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
export function resolveAssignmentDispatch(
  fields: AssignmentDispatchInput,
): { ok: true; dispatch: AssignmentDispatch } | Refusal {
  const text = (value: string | undefined): string | undefined => {
    const trimmed = value?.trim();
    return trimmed === undefined || trimmed === "" || trimmed.toLowerCase() === "n/a" ? undefined : trimmed;
  };
  const executeAs = text(fields.executeAs);
  if (executeAs === undefined) {
    return refuse(
      "roles.assignment.execute.missing",
      "Assignment has no execute_as role binding",
      "set execute_as to one canonical leaf role id",
    );
  }
  const binding = resolveRoleBinding(executeAs);
  if (!binding.ok) return binding;
  if (binding.roleId === LEAD_ROLE_ID) {
    return refuse(
      "roles.assignment.lead",
      `Assignment execute_as "${LEAD_ROLE_ID}" is the lead role, not a dispatched seat`,
      'bind a leaf role; lead work runs through the "pm" entry',
    );
  }

  const presetText = text(fields.skillPresets);
  let preset: PresetDecision;
  let skills: string[] | undefined;
  if (
    presetText !== undefined &&
    presetText.toLowerCase() !== "none" &&
    presetText.toLowerCase() !== "standard"
  ) {
    const named = [...new Set(presetText.split(",").map((entry) => entry.trim()).filter(Boolean))];
    const roleSkills = roleTaskSkills(binding.roleId);
    for (const skill of named) {
      if (!KNOWN_SKILL_TARGETS.has(skill)) {
        return refuse(
          "roles.assignment.skill.unknown",
          `Assignment Skill presets names "${skill}" which is not a canonical declared skill`,
          "name only mstar-* skills from the canonical capability declarations",
        );
      }
      if (!roleSkills.has(skill)) {
        return refuse(
          "roles.assignment.skill.undeclared",
          `Assignment Skill presets names "${skill}" which role "${binding.roleId}" does not declare as a task capability`,
          `name one of: ${[...roleSkills].join(", ")}`,
        );
      }
    }
    skills = named;
    preset = "direct";
  } else {
    const resolvedPreset = resolveAssignmentPreset(binding.roleId, presetText);
    if (!resolvedPreset.ok) return resolvedPreset;
    preset = resolvedPreset.preset;
  }

  // `Task category` is dispatched context, not routing decoration: an audit
  // round supplies the same observable fact as the `audit` request kind, so
  // the assigned seat loads the audit method from the capability closure.
  // see skills/drt/SKILL.md § Direct protocol
  const auditRound = fields.taskCategory !== undefined && isAuditTaskCategory(fields.taskCategory);
  const assignmentTriggers: string[] = auditRound ? ["review-audit"] : [];

  const executionMode = text(fields.executionMode)?.toLowerCase();
  if (executionMode !== undefined && executionMode !== "sdd" && executionMode !== "inline") {
    return refuse(
      "roles.assignment.executionMode.unknown",
      `Assignment execution_mode "${executionMode}" is not an execution mode`,
      "use sdd, inline, or N/A",
    );
  }
  const qcMode = text(fields.qcMode)?.toLowerCase();
  if (qcMode !== undefined && qcMode !== "full tri-review" && qcMode !== "single") {
    return refuse(
      "roles.assignment.qcMode.unknown",
      `Assignment qc_mode "${qcMode}" is not a QC mode`,
      "use full tri-review, single, or N/A",
    );
  }

  const qcReportPath = text(fields.qcReportPath);
  const conversationOnlyQc = fields.qcReportPath?.trim().toLowerCase() === "n/a";
  const planId = text(fields.planId);
  const reviewPackagePath = text(fields.reviewPackagePath);
  const reviewReportPath = text(fields.reviewReportPath);
  const qcSeat = QC_SEAT_IDS.has(binding.roleId);

  if (qcSeat && reviewReportPath !== undefined) {
    return refuse(
      "roles.assignment.qc.reviewReport",
      `QC seat "${binding.roleId}" cannot carry review_report_path, which is the L2 reviewer output`,
      "use qc_report_path for the QC report and omit review_report_path",
    );
  }
  if (reviewReportPath !== undefined && reviewPackagePath === undefined) {
    return refuse(
      "roles.assignment.review.report.orphan",
      "Assignment supplies review_report_path without review_package_path",
      "set review_package_path to the SDD diff input alongside review_report_path",
    );
  }
  const alias = (report: string | undefined, code: string): Refusal | null => {
    if (report === undefined) return null;
    if (!isAbsolute(report)) {
      return refuse(
        `roles.assignment.${code}.absolute`,
        `Assignment report path "${report}" is not absolute`,
        "set an absolute report path",
      );
    }
    if (
      reviewPackagePath !== undefined &&
      (report === reviewPackagePath ||
        normalize(report) === normalize(reviewPackagePath) ||
        resolve(report) === resolve(reviewPackagePath) ||
        filesystemIdentity(report, reviewPackagePath))
    ) {
      return refuse(
        `roles.assignment.${code}.alias`,
        `Assignment report path "${report}" equals the review_package_path diff input`,
        "point the report at the file the seat writes, never the diff input",
      );
    }
    return null;
  };
  const invalidReport = alias(reviewReportPath, "review.report") ?? alias(qcReportPath, "qcReport");
  if (invalidReport !== null) return invalidReport;

  if (
    !qcSeat &&
    executionMode === "inline" &&
    (reviewPackagePath !== undefined || reviewReportPath !== undefined || qcReportPath !== undefined)
  ) {
    return refuse(
      "roles.assignment.report.mode",
      "Assignment execution_mode inline contradicts a supplied review/QC report path",
      "use sdd for the assigned review/QC method or remove the report fields for an implementation",
    );
  }

  if (qcSeat) {
    if (conversationOnlyQc && planId !== undefined) {
      return refuse(
        "roles.assignment.qcReport.planRow",
        `QC seat "${binding.roleId}" belongs to plan "${planId}" and cannot use qc_report_path N/A`,
        "set qc_report_path to the concrete QC report file for a plan row",
      );
    }
    if (executionMode === "sdd" && qcReportPath !== undefined && reviewPackagePath === undefined) {
      return refuse(
        "roles.assignment.qc.reviewPackage.missing",
        `SDD QC seat "${binding.roleId}" has qc_report_path but no review_package_path diff input`,
        "set review_package_path to the branch review diff, or use execution_mode inline for file-backed QC",
      );
    }
    if (qcReportPath === undefined && !conversationOnlyQc) {
      return refuse(
        "roles.assignment.qcReport.missing",
        `QC seat "${binding.roleId}" has no qc_report_path`,
        "set qc_report_path to the QC report file, or N/A for explicit conversation-only review with no plan row",
      );
    }
    return {
      ok: true,
      dispatch: {
        roleId: binding.roleId,
        preset,
        executionMode: "qc",
        method: "qc-report",
        writable: false,
        ...(qcReportPath === undefined ? {} : { reportPath: qcReportPath }),
        ...(skills === undefined ? {} : { skills }),
        ...(assignmentTriggers.length === 0 ? {} : { triggers: assignmentTriggers }),
      },
    };
  }

  if (binding.roleId === "code-reviewer") {
    if (qcReportPath !== undefined) {
      return refuse(
        "roles.assignment.qcReport.role",
        `Assignment qc_report_path is supplied to "${binding.roleId}" which is not a QC seat`,
        `bind one of: ${[...QC_SEAT_IDS].join(", ")}`,
      );
    }
    if (executionMode === "inline") {
      return refuse(
        "roles.assignment.review.mode",
        "the task reviewer is read-only; execution_mode inline is not a review method",
        "use sdd with review_package_path and review_report_path for an L2 review",
      );
    }
    if (reviewPackagePath === undefined) {
      if (executionMode === "sdd") {
        return refuse(
          "roles.assignment.review.package.missing",
          "the task reviewer has execution_mode sdd but no review_package_path",
          "set review_package_path to the diff input and review_report_path to the report output",
        );
      }
      return {
        ok: true,
        dispatch: {
          roleId: binding.roleId,
          preset,
          executionMode: "none",
          method: "bounded-unit",
          writable: false,
          ...(skills === undefined ? {} : { skills }),
          ...(assignmentTriggers.length === 0 ? {} : { triggers: assignmentTriggers }),
        },
      };
    }
    if (reviewReportPath === undefined) {
      return refuse(
        "roles.assignment.review.report.missing",
        "Assignment review_package_path is a diff input, not the reviewer output; the L2 report path is missing",
        "set review_report_path to the L2 review report path the seat writes",
      );
    }
    return {
      ok: true,
      dispatch: {
        roleId: binding.roleId,
        preset,
        executionMode: "sdd",
        method: "sdd-review",
        writable: false,
        reportPath: reviewReportPath,
        ...(skills === undefined ? {} : { skills }),
        ...(assignmentTriggers.length === 0 ? {} : { triggers: assignmentTriggers }),
      },
    };
  }

  if (qcReportPath !== undefined) {
    return refuse(
      "roles.assignment.qcReport.role",
      `Assignment qc_report_path is supplied to "${binding.roleId}" which is not a QC seat`,
      `bind one of: ${[...QC_SEAT_IDS].join(", ")}`,
    );
  }
  if (reviewPackagePath !== undefined) {
    return refuse(
      "roles.assignment.review.role",
      `Assignment review_package_path is supplied to "${binding.roleId}" which is not the task reviewer`,
      "bind code-reviewer for an SDD task review",
    );
  }

  // An audit seat's write permissions are suspended for the assignment
  // (leaf-optional-contracts § Audit mode), so a writable mode contradicts it.
  // see skills/mstar-roles/references/_shared/leaf-optional-contracts.md
  if (auditRound && (executionMode === "inline" || executionMode === "sdd")) {
    return refuse(
      "roles.assignment.audit.write",
      `Task category audit makes this seat read-only, so execution_mode "${executionMode}" contradicts the assigned audit method`,
      "run the audit with no execution_mode for a bounded read-only audit, or assign a non-audit task category for repo writes",
    );
  }

  if (executionMode === "inline") {
    return {
      ok: true,
      dispatch: {
        roleId: binding.roleId,
        preset,
        executionMode: "inline",
        method: "inline",
        writable: true,
        ...(skills === undefined ? {} : { skills }),
        ...(assignmentTriggers.length === 0 ? {} : { triggers: assignmentTriggers }),
      },
    };
  }
  if (executionMode === "sdd") {
    return {
      ok: true,
      dispatch: {
        roleId: binding.roleId,
        preset,
        executionMode: "sdd",
        method: "repo-write",
        writable: true,
        ...(skills === undefined ? {} : { skills }),
        ...(assignmentTriggers.length === 0 ? {} : { triggers: assignmentTriggers }),
      },
    };
  }
  return {
    ok: true,
    dispatch: {
      roleId: binding.roleId,
      preset,
      executionMode: "none",
      method: "bounded-unit",
      writable: false,
      ...(skills === undefined ? {} : { skills }),
      ...(assignmentTriggers.length === 0 ? {} : { triggers: assignmentTriggers }),
    },
  };
}

/** The model-readable asset contract: every field below is compared by the
 * full validation gate, so a stale nonempty asset cannot pass.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
export const CAPABILITY_ASSET_METADATA = {
  schemaVersion: 1,
  source: "packages/engine/src/domains/lint/role-capability-packs.ts",
  resolution: CAPABILITY_ASSET_RESOLUTION,
  presets: CAPABILITY_PRESET_DESCRIPTIONS,
  presetRules: CAPABILITY_PRESET_RULES,
  roleOwnedPrefix: ROLE_OWNED_PREFIX,
  triggerImplications: TRIGGER_IMPLICATIONS,
  directExclusions: Object.keys(DIRECT_STARTUP_EXCLUSIONS),
  leadRoleId: LEAD_ROLE_ID,
  sharedFamilies: SHARED_FAMILIES,
  devTrackParams: DEV_TRACK_PARAMS,
  qcReviewerParams: QC_REVIEWER_PARAMS,
  presetIndependent: PRESET_INDEPENDENT_CAPABILITIES,
  triggers: CAPABILITY_TRIGGER_FACTS,
  requestKinds: DIRECT_REQUEST_KINDS,
} as const;

const ASSET_FIELDS = Object.keys(CAPABILITY_ASSET_METADATA) as Array<keyof typeof CAPABILITY_ASSET_METADATA>;

/** Plain-object semantic equality: object key order is irrelevant, array
 * order and primitive types are significant.
 * see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md */
function semanticEqual(left: unknown, right: unknown): boolean {
  if (left === right) return true;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((value, index) => semanticEqual(value, right[index]));
  }
  if (typeof left !== "object" || left === null || typeof right !== "object" || right === null) return false;
  const leftKeys = Object.keys(left as Record<string, unknown>);
  const rightKeys = Object.keys(right as Record<string, unknown>);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every(
    (key) =>
      Object.hasOwn(right as Record<string, unknown>, key) &&
      semanticEqual(
        (left as Record<string, unknown>)[key],
        (right as Record<string, unknown>)[key],
      ),
  );
}

/** Validate a parsed capability asset: metadata and declarations must equal
 * the engine inventory, and the declarations must resolve against the corpus. */
export function validateCapabilityAsset(
  asset: unknown,
  options: DeclarationValidationOptions = {},
): GateResult {
  if (typeof asset !== "object" || asset === null || !Array.isArray((asset as { declarations?: unknown }).declarations)) {
    return {
      ok: false,
      violations: [
        violation(
          "high",
          "roles.capability.asset.invalid",
          "the capability declaration asset has no declarations array",
          "regenerate the asset with bun scripts/export-role-capabilities.ts --write",
        ),
      ],
    };
  }
  const record = asset as Record<string, unknown>;
  const violations: ValidationResult[] = [];
  const actual = {
    ...Object.fromEntries(ASSET_FIELDS.map((field) => [field, record[field]])),
    declarations: record["declarations"],
  };
  const expected = { ...CAPABILITY_ASSET_METADATA, declarations: ROLE_CAPABILITY_DECLARATIONS };
  if (!semanticEqual(actual, expected)) {
    violations.push(
      violation(
        "high",
        "roles.capability.asset.stale",
        "the capability declaration asset differs from the engine inventory (metadata, declarations or both)",
        "regenerate the asset with bun scripts/export-role-capabilities.ts --write",
      ),
    );
  }
  violations.push(
    ...validateCapabilityDeclarations(
      record["declarations"] as readonly CapabilityDeclaration[],
      { ...options, requireCanonicalIdentities: true },
    ).violations,
  );
  return { ok: violations.length === 0, violations };
}

/** Ordered closure: identity-owned targets, then task-selected targets whose
 * observable trigger holds. `standard` is the lead/PM preset; `direct` is the
 * drt default and drops the lifecycle/role-hub startup targets in
 * `DIRECT_STARTUP_EXCLUSIONS`; under `none` a triggered role-owned method (a
 * target under `references/`) stays selected while optional topic-skill
 * presets drop — except `PRESET_INDEPENDENT_CAPABILITIES`, whose
 * `owner-choice` advice target selects under every preset. Escalation-only
 * targets are handoff hints. Identity-owned rows are never excluded by a
 * preset, so the closure always carries the full identity the validator
 * requires; the lead role's direct refusal belongs to the request binding and
 * the bounded-unit runner, which refuse it before selection is used.
 * Selection validates declaration structure and the mandatory identity
 * declaration first; target existence and chapters are verified by
 * `validateClosure` / `runBoundedUnit` when the corpus roots are supplied. */
export function selectCapabilityClosure(
  roleId: string,
  taskFacts: TaskFacts = {},
  presetDecision: PresetDecision = "standard",
  declarations: readonly CapabilityDeclaration[] = ROLE_CAPABILITY_DECLARATIONS,
): CapabilitySelection {
  if (!isPresetDecision(presetDecision)) {
    return refuse(
      "roles.direct.preset.unknown",
      `preset ${describeInput(presetDecision)} is not a capability preset decision`,
      'use the direct or none preset for a direct unit; standard is lead/PM only',
    );
  }
  if (!ROLE_ID_SET.has(roleId)) {
    return refuse(
      "roles.capability.role.unknown",
      `cannot select capabilities for role "${roleId}" which is not in the canonical inventory`,
      INVENTORY_FIX,
    );
  }
  const [invalid] = structuralViolations(declarations);
  if (invalid !== undefined) return { ok: false, refusal: invalid };
  const reference = ROLE_REFERENCE[roleId];
  const identityTargets = declarations
    .filter(
      (row) =>
        row.role_id === roleId &&
        row.load_class === "identity-owned" &&
        row.chapter === undefined,
    )
    .map((row) => row.target);
  if (!identityTargets.includes(reference)) {
    return refuse(
      "roles.capability.identity.missing",
      `role package for "${roleId}" has no identity-owned declaration for its canonical reference "${reference}"`,
      `declare { role_id: "${roleId}", load_class: "identity-owned", target: "${reference}", delegation: "forbidden" }`,
    );
  }
  const suppliedTriggers = [...(taskFacts.triggers ?? [])];
  const unknownTrigger = suppliedTriggers.find((token) => !Object.hasOwn(CAPABILITY_TRIGGER_FACTS, token));
  if (unknownTrigger !== undefined) {
    return refuse(
      "roles.direct.trigger.unknown",
      `trigger "${unknownTrigger}" is not a documented capability fact`,
      `use one of: ${Object.keys(CAPABILITY_TRIGGER_FACTS).join(", ")}`,
    );
  }
  const triggers = new Set(suppliedTriggers);
  const skills = taskFacts.skills === undefined ? undefined : new Set(taskFacts.skills);
  for (const [token, implied] of Object.entries(TRIGGER_IMPLICATIONS)) {
    if (!triggers.has(token)) continue;
    for (const next of implied) triggers.add(next);
  }
  const closure: SelectedCapability[] = [];
  const escalations: SelectedCapability[] = [];
  for (const row of declarations) {
    if (row.role_id !== roleId) continue;
    if (row.load_class === "escalation-only") {
      escalations.push({
        role_id: row.role_id,
        load_class: row.load_class,
        target: row.target,
        ...(row.chapter === undefined ? {} : { chapter: row.chapter }),
      });
      continue;
    }
    if (
      row.load_class === "task-selected" &&
      PRESET_INDEPENDENT_CAPABILITIES.some(
        (entry) => entry.target === row.target && row.trigger === entry.trigger && triggers.has(entry.trigger),
      )
    ) {
      closure.push({
        role_id: row.role_id,
        load_class: row.load_class,
        target: row.target,
        ...(row.chapter === undefined ? {} : { chapter: row.chapter }),
      });
      continue;
    }
    const rules = CAPABILITY_PRESET_RULES[presetDecision];
    const excludes: readonly string[] = rules.excludes;
    // see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md — an
    // identity-owned row is mandatory identity, never a preset-narrowed topic.
    if (row.load_class !== "identity-owned" && excludes.includes(row.target)) continue;
    if (row.load_class === "task-selected") {
      const optionalTopic = !row.target.startsWith(ROLE_OWNED_PREFIX);
      if (skills !== undefined && optionalTopic && !skills.has(row.target)) continue;
      const triggered =
        row.trigger === "standard"
          ? rules.standardTag === "implicit"
          : row.trigger !== undefined && triggers.has(row.trigger);
      if (!triggered) continue;
      if (rules.roleOwnedOnly && !row.target.startsWith(ROLE_OWNED_PREFIX)) continue;
    }
    closure.push({
      role_id: row.role_id,
      load_class: row.load_class,
      target: row.target,
      ...(row.chapter === undefined ? {} : { chapter: row.chapter }),
    });
  }
  return { ok: true, closure, escalations };
}

/** Validate a selected closure against the declarations that own it. */
export function validateClosure(
  roleId: string,
  closure: readonly SelectedCapability[],
  options: ClosureValidationOptions = {},
): GateResult {
  const violations: ValidationResult[] = [];
  if (!ROLE_ID_SET.has(roleId)) {
    violations.push(
      violation(
        "high",
        "roles.capability.role.unknown",
        `closure names role "${roleId}" which is not in the canonical inventory`,
        INVENTORY_FIX,
      ),
    );
    return { ok: false, violations };
  }

  const malformedChapter = closure.find((item) => item.chapter !== undefined && typeof item.chapter !== "string");
  if (malformedChapter !== undefined) {
    return {
      ok: false,
      violations: [
        violation(
          "medium",
          "roles.capability.chapter.type",
          `closure for "${roleId}" presents a non-string chapter for "${malformedChapter.target}"`,
          "name the chapter heading as a string, or omit the chapter selector",
        ),
      ],
    };
  }
  const declarations = options.declarations ?? ROLE_CAPABILITY_DECLARATIONS;
  const structural = structuralViolations(declarations);
  if (structural.length > 0) return { ok: false, violations: [...violations, ...structural] };

  const owned = declarations.filter((row) => row.role_id === roleId);
  const identityOwned = owned.filter((row) => row.load_class === "identity-owned");
  const reference = ROLE_REFERENCE[roleId];
  if (!identityOwned.some((row) => row.target === reference && row.chapter === undefined)) {
    violations.push(
      violation(
        "high",
        "roles.capability.identity.missing",
        `role package for "${roleId}" has no identity-owned declaration for its canonical reference "${reference}"`,
        `declare { role_id: "${roleId}", load_class: "identity-owned", target: "${reference}", delegation: "forbidden" }`,
      ),
    );
  }
  for (const item of closure) {
    for (const key of Object.keys(item)) {
      if (DECLARATION_FIELDS[key] === true) continue;
      violations.push(
        violation(
          "high",
          "roles.capability.authority.widen",
          `closure item for "${roleId}" sets "${key}" \u2014 a closure cannot widen direct mode, authority, permissions or scope`,
          `remove "${key}"; direct authority comes only from the request mode (entry-contract.md)`,
        ),
      );
    }
    if (item.role_id !== roleId) {
      violations.push(
        violation(
          "high",
          "roles.closure.role.mismatch",
          `closure for "${roleId}" contains a target declared for "${item.role_id}"`,
          `select only "${roleId}" targets in this closure`,
        ),
      );
      continue;
    }
    const byTarget = owned.filter((row) => row.target === item.target);
    if (byTarget.length === 0) {
      const owner = declarations.find((row) => row.target === item.target);
      violations.push(
        violation(
          "high",
          "roles.closure.target.undeclared",
          owner === undefined
            ? `closure for "${roleId}" loads undeclared target "${item.target}"`
            : `closure for "${roleId}" loads "${item.target}" which is declared for "${owner.role_id}" \u2014 undeclared cross-role load`,
          `declare the target for "${roleId}" or remove it from the closure`,
        ),
      );
      continue;
    }
    const sameChapter = byTarget.filter((row) => (row.chapter ?? "") === (item.chapter ?? ""));
    if (sameChapter.length === 0) {
      violations.push(
        violation(
          "high",
          "roles.closure.chapter.undeclared",
          `closure for "${roleId}" selects chapter "${String(item.chapter)}" which is not declared for "${item.target}"`,
          "declare the chapter on that target or select a declared chapter",
        ),
      );
      continue;
    }
    const match = sameChapter.find((row) => row.load_class === item.load_class);
    if (match === undefined) {
      violations.push(
        violation(
          "high",
          "roles.closure.loadClass.mismatch",
          `closure for "${roleId}" presents "${item.target}" as ${String(item.load_class)} but it is declared ${sameChapter.map((row) => row.load_class).join(", ")}`,
          `present the target as ${sameChapter.map((row) => row.load_class).join(" or ")}, matching its declaration`,
        ),
      );
      continue;
    }
    if (match.load_class === "escalation-only") {
      violations.push(
        violation(
          "high",
          "roles.closure.escalation.loaded",
          `closure for "${roleId}" loads escalation-only target "${item.target}"`,
          "keep escalation targets as handoff hints; stop and hand off instead of loading them",
        ),
      );
    }
  }
  for (const row of identityOwned) {
    const present = closure.some(
      (item) =>
        item.role_id === roleId &&
        item.load_class === "identity-owned" &&
        item.target === row.target &&
        (item.chapter ?? "") === (row.chapter ?? ""),
    );
    if (!present) {
      violations.push(
        violation(
          "high",
          "roles.closure.identity.missing",
          `closure for "${roleId}" omits its identity-owned target "${row.target}"${row.chapter === undefined ? "" : ` chapter "${row.chapter}"`}`,
          `load every identity-owned declaration of "${roleId}" before the unit runs`,
        ),
      );
    }
  }
  violations.push(...selectedTargetViolations(roleId, closure, options));
  return { ok: violations.length === 0, violations };
}

/** One bounded direct unit: recomputes the permitted selection from the
 * request's effective task facts and preset, then validates the role-bound
 * closure against the corpus. `mode: "writable"` proves the `repo-write` fact
 * and selection derives it without mutating the request. A closure that
 * differs from the selection is refused, so a caller cannot bypass trigger or
 * preset policy by supplying an otherwise-valid closure. */
export function runBoundedUnit(
  roleId: string,
  closure: readonly SelectedCapability[],
  request: BoundedUnitRequest,
  options: ClosureValidationOptions = {},
): BoundedUnitResult {
  if (!DIRECT_MODES.includes(request.mode)) {
    return refuse(
      "roles.direct.mode",
      `direct mode ${describeInput(request.mode)} is not an authority mode`,
      `use mode "read-only", "writable" or "verification"`,
    );
  }
  const intent = request.intent ?? "bounded-unit";
  if (intent === "iteration") {
    return refuse(
      "roles.direct.escalate",
      "a direct unit does not run iteration work",
      "stop the unit and start the iteration route with /iteration-start",
    );
  }
  if (intent !== "bounded-unit") {
    return refuse(
      "roles.direct.escalate",
      `a direct unit does not perform ${intent} work`,
      `stop the unit and hand off to ${LEAD_ROLE_ID}`,
    );
  }
  if (roleId === LEAD_ROLE_ID) {
    return refuse(
      "roles.direct.lead-role",
      `a direct unit cannot bind the lead role "${LEAD_ROLE_ID}"`,
      `bind a leaf role, or use the "${LEAD_ROLE_ID === "project-manager" ? "pm" : LEAD_ROLE_ID}" entry for plan and delivery work`,
    );
  }
  if (!isPresetDecision(request.presetDecision)) {
    return refuse(
      "roles.direct.preset.unknown",
      `preset ${describeInput(request.presetDecision)} is not a direct preset decision`,
      'use the direct or none preset for a direct unit; standard is lead/PM only',
    );
  }
  if (CAPABILITY_PRESET_RULES[request.presetDecision].leadOnly) {
    return refuse(
      "roles.direct.preset.lead-only",
      `the ${request.presetDecision} preset is lead/PM engine use only; a direct unit admits only direct or none`,
      "select the direct or none preset for a direct unit",
    );
  }
  const [invalid] = validateClosure(roleId, closure, options).violations;
  if (invalid !== undefined) return { ok: false, refusal: invalid };
  // A writable unit writes tracked files, so its mode proves the repo-write
  // fact; the caller's request is copied, never mutated.
  // see docs/adr/implemented/architecture/2026-12-09-direct-role-capability-packs.md
  const suppliedTriggers = request.taskFacts.triggers ?? [];
  const taskFacts: TaskFacts =
    request.mode === "writable" && !suppliedTriggers.includes("repo-write")
      ? { ...request.taskFacts, triggers: [...suppliedTriggers, "repo-write"] }
      : request.taskFacts;
  const selection = selectCapabilityClosure(
    roleId,
    taskFacts,
    request.presetDecision,
    options.declarations ?? ROLE_CAPABILITY_DECLARATIONS,
  );
  if (!selection.ok) return selection;
  const permitted = new Set(selection.closure.map(selectionKey));
  const supplied = new Set(closure.map(selectionKey));
  const unselected = closure.find((row) => !permitted.has(selectionKey(row)));
  if (unselected !== undefined) {
    return refuse(
      "roles.direct.closure.unselected",
      `closure for "${roleId}" loads "${unselected.target}" which selection for the request's effective task facts and preset "${request.presetDecision}" does not permit`,
      `select the closure from selectCapabilityClosure with the request's effective task facts (mode "writable" implies the repo-write trigger) and pass it unchanged`,
    );
  }
  const omitted = selection.closure.find((row) => !supplied.has(selectionKey(row)));
  if (omitted !== undefined) {
    return refuse(
      "roles.direct.closure.incomplete",
      `closure for "${roleId}" omits "${omitted.target}" which the selected closure requires for the request's effective task facts and preset "${request.presetDecision}"`,
      `select the closure from selectCapabilityClosure with the request's effective task facts (mode "writable" implies the repo-write trigger) and pass it unchanged`,
    );
  }
  const expectedKeys = selection.closure.map(selectionKey);
  const suppliedKeys = closure.map(selectionKey);
  if (expectedKeys.length !== suppliedKeys.length || expectedKeys.some((key, index) => key !== suppliedKeys[index])) {
    return refuse(
      "roles.direct.closure.order",
      `closure for "${roleId}" is not the canonical selection order or contains duplicates`,
      "pass selection.closure unchanged, in order and without duplicate entries",
    );
  }
  return {
    ok: true,
    exit: {
      mode: request.mode,
      closure: selection.closure.map(({ role_id, load_class, target, chapter }) => ({
        role_id,
        load_class,
        target,
        ...(chapter === undefined ? {} : { chapter }),
      })),
    },
  };
}
