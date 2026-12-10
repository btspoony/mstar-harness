/**
 * Engine role capability packs — the declaration schema, closure validation
 * and the direct loader operations for role capability selection. The
 * canonical inventory lives in `role-capability-inventory.ts` and is
 * re-exported here.
 *
 * Contract sources (this module implements their deterministic rules):
 * - `docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md`
 *   (three load classes, declaration fields, fail-closed closure, delegation
 *   forbidden by default).
 * - `skills/mstar-harness-core/references/entry-contract.md` (direct Mode /
 *   Authority / Exit; lifecycle, Done and delivery work escalate).
 * - `skills/mstar-roles/SKILL.md` (canonical role ids and family parameters —
 *   every role id here derives from `role-inventory.ts`).
 *
 * see docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { GateResult, Severity, ValidationResult } from "../../kernel/core.js";
import { CANONICAL_ROLE_IDS, LEAD_ROLE_ID, ROLE_MAPPING } from "./role-inventory.js";
import {
  CAPABILITY_TRIGGER_FACTS,
  ROLE_CAPABILITY_DECLARATIONS,
} from "./role-capability-inventory.js";
import type { CapabilityDeclaration, DelegationPolicy, LoadClass } from "./role-capability-inventory.js";

export { CAPABILITY_TRIGGER_FACTS, ROLE_CAPABILITY_DECLARATIONS };
export type { CapabilityDeclaration, DelegationPolicy, LoadClass } from "./role-capability-inventory.js";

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

export type DeclarationValidationOptions = { rolesDir?: string; skillsRoot?: string };

export type ClosureValidationOptions = DeclarationValidationOptions & {
  declarations?: readonly CapabilityDeclaration[];
};

export type Refusal = { ok: false; refusal: ValidationResult };

export type RoleBinding = { ok: true; roleId: string; source: "explicit" | "inferred" } | Refusal;

export type RoleBindingFacts = { namedRoleIds?: readonly string[] };

export type PresetDecision = "none" | "standard" | "direct";

export type TaskFacts = { triggers?: readonly string[] };

export type CapabilitySelection =
  | { ok: true; closure: SelectedCapability[]; escalations: SelectedCapability[] }
  | Refusal;

export type BoundedUnitResult =
  | { ok: true; exit: { mode: DirectMode; closure: SelectedCapability[] } }
  | Refusal;

const LOAD_CLASSES: readonly string[] = ["identity-owned", "task-selected", "escalation-only"];
const DELEGATION_POLICIES: readonly string[] = ["forbidden", "caller-granted"];
const DIRECT_MODES: readonly string[] = ["read-only", "writable", "verification"];
const PRESET_DECISIONS: readonly string[] = ["none", "standard", "direct"];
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
const ROLE_OWNED_PREFIX = "references/";
const ROLE_ID_SHAPE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const INVENTORY_FIX = `use one of: ${CANONICAL_ROLE_IDS.join(", ")}`;

const ROLE_ID_SET = new Set(CANONICAL_ROLE_IDS);
/** Canonical reference file per role — the identity-owned target every role
 * package must declare and every closure must load.
 * see docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md */
const ROLE_REFERENCE: Record<string, string> = Object.fromEntries(
  ROLE_MAPPING.map((row) => [row.agentId, row.reference]),
);

function violation(severity: Severity, code: string, message: string, fix: string): ValidationResult {
  return { ok: false, severity, code, message, fix };
}

/** A refusal quotes a supplied value only when it has a string form, so a
 * malformed runtime value refuses instead of throwing from coercion.
 * see docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md */
function describeInput(value: unknown): string {
  if (typeof value === "string") return `"${value}"`;
  return value === null ? "null" : typeof value;
}

function refuse(code: string, message: string, fix: string): Refusal {
  return { ok: false, refusal: violation("high", code, message, fix) };
}

/** The runner and the selector validate one preset allowlist, and the runner
 * must refuse a field the selector's default would otherwise supply.
 * see docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md */
function presetRefusal(presetDecision: unknown): Refusal {
  return refuse(
    "roles.direct.preset.unknown",
    `preset decision ${describeInput(presetDecision)} is not a preset decision`,
    `set presetDecision to "none", "standard" or "direct"`,
  );
}

/** `taskFacts.triggers` is an optional array of capability-fact tokens. A
 * present value that is not an array of strings refuses instead of being
 * spread into characters or coerced, so a malformed request never throws.
 * see docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md */
function triggersShapeRefusal(triggers: unknown): Refusal | undefined {
  if (triggers === undefined) return undefined;
  if (Array.isArray(triggers) && triggers.every((token) => typeof token === "string")) return undefined;
  return refuse(
    "roles.direct.taskFacts.malformed",
    `taskFacts.triggers must be an array of trigger strings, not ${describeInput(triggers)}`,
    `pass taskFacts.triggers as an array of trigger strings (see mstar roles direct --facts), or omit it`,
  );
}

/** One selected or supplied closure entry, compared by the fields selection
 * emits. A duplicate declaration cannot produce the same key twice
 * (`roles.capability.duplicate`), so a set comparison is exact.
 * see docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md */
function selectionKey(row: SelectedCapability): string {
  return `${row.role_id}\u0000${row.load_class}\u0000${row.target}\u0000${typeof row.chapter === "string" ? row.chapter : ""}`;
}

/** Unconditional lifecycle and role-hub startup targets: a direct unit never
 * loads these, whatever their trigger. `standard` keeps them for lead use.
 * see docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md */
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
 * see docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md */
const TRIGGER_IMPLICATIONS: Readonly<Record<string, readonly string[]>> = {
  "pr-review": ["review-audit"],
  dispatch: ["route"],
};

/** Observable request-kind facts for an unbound direct request: one token names
 * the work kind, the role it binds and the capability facts it implies.
 * see docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md */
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
    const entry = Object.hasOwn(DIRECT_REQUEST_KINDS, kind) ? DIRECT_REQUEST_KINDS[kind] : undefined;
    if (entry === undefined) {
      return refuse(
        "roles.direct.requestKind.unknown",
        `request kind "${kind}" is not a direct request kind`,
        `use --request-kind with one of: ${acceptedKinds.join(", ")}`,
      );
    }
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

/** Target resolution is path-based on purpose: a validator may read the
 * corpus, while model startup only needs the inventory data. `missingRoot`
 * names the corpus root the target needs but the caller did not supply.
 * see docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md */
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

function hasChapter(text: string, chapter: string): boolean {
  const needle = chapter.replace(/\s+/g, " ").trim().toLowerCase();
  if (needle === "") return false;
  return text.split(/\r?\n/).some((line) => {
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    return heading !== null && heading[1].replace(/\s+/g, " ").trim().toLowerCase().includes(needle);
  });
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
 * see docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md */
function structuralViolations(declarations: readonly CapabilityDeclaration[]): ValidationResult[] {
  const violations: ValidationResult[] = [];
  const seen = new Set<string>();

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
      const key = `${row.role_id}\u0000${row.target}\u0000${chapterIsString ? row.chapter : ""}`;
      if (seen.has(key)) {
        violations.push(
          violation(
            "medium",
            "roles.capability.duplicate",
            `declaration for "${row.role_id}" repeats target "${row.target}"${chapterIsString ? ` chapter "${row.chapter}"` : ""}`,
            "keep one declaration per role, target and chapter",
          ),
        );
      }
      seen.add(key);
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
 * see docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md */
function corpusViolations(
  declarations: readonly CapabilityDeclaration[],
  options: DeclarationValidationOptions,
): ValidationResult[] {
  const violations: ValidationResult[] = [];
  const missingRoots = new Set<string>();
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
    if (!existsSync(file)) {
      violations.push(
        violation(
          "medium",
          "roles.capability.target.unknown",
          `declaration for "${row.role_id}" targets "${row.target}" which does not resolve to ${file}`,
          "create the target or fix the declaration (mstar-roles Role Reference Mapping)",
        ),
      );
      continue;
    }
    if (typeof row.chapter !== "string") continue;
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      violations.push(
        violation(
          "medium",
          "roles.capability.chapter.missing",
          `declaration for "${row.role_id}" selects chapter "${row.chapter}" but ${file} is unreadable`,
          "fix the file permissions or drop the chapter selector",
        ),
      );
      continue;
    }
    if (!hasChapter(text, row.chapter)) {
      violations.push(
        violation(
          "medium",
          "roles.capability.chapter.missing",
          `declaration for "${row.role_id}" selects chapter "${row.chapter}" which is not a heading in ${file}`,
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

/** Validate declarations: structural rules always, corpus rules only when
 * the roots they need are supplied. Rootless validation of a file target or
 * chapter refuses as incomplete instead of claiming it exists. */
export function validateCapabilityDeclarations(
  declarations: readonly CapabilityDeclaration[],
  options: DeclarationValidationOptions = {},
): GateResult {
  const violations = [...structuralViolations(declarations), ...corpusViolations(declarations, options)];
  return { ok: violations.length === 0, violations };
}

/** Resolve exactly one canonical role id: a valid explicit binding always
 * wins; inference reads only role ids the request itself names. */
export function resolveRoleBinding(
  explicitBinding: string | undefined | null,
  facts: RoleBindingFacts = {},
): RoleBinding {
  if (explicitBinding !== undefined && explicitBinding !== null) {
    if (typeof explicitBinding !== "string") {
      return refuse(
        "roles.binding.malformed",
        `explicit role binding ${describeInput(explicitBinding)} is not a role id (lowercase letters, digits and hyphens)`,
        INVENTORY_FIX,
      );
    }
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

  const namedRoles: unknown = facts.namedRoleIds;
  if (
    namedRoles !== undefined &&
    namedRoles !== null &&
    (!Array.isArray(namedRoles) || namedRoles.some((id) => typeof id !== "string"))
  ) {
    return refuse(
      "roles.binding.malformed",
      `namedRoleIds must be an array of role id strings, not ${describeInput(namedRoles)}`,
      `pass namedRoleIds as an array of role id strings, or omit it; ${INVENTORY_FIX}`,
    );
  }
  const namedRoleIds = ((namedRoles ?? []) as readonly string[]).map((id) => id.trim());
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

/** Ordered closure: identity-owned targets, then task-selected targets whose
 * observable trigger holds. `standard` is the lead/PM preset; `direct` is the
 * drt default and drops the lifecycle/role-hub startup targets in
 * `DIRECT_STARTUP_EXCLUSIONS`; under `none` a triggered role-owned method (a
 * target under `references/`) stays selected while optional topic-skill
 * presets drop. Escalation-only targets are handoff hints.
 * Selection validates declaration structure and the mandatory identity
 * declaration first; target existence and chapters are verified by
 * `validateClosure` / `runBoundedUnit` when the corpus roots are supplied. */
export function selectCapabilityClosure(
  roleId: string,
  taskFacts: TaskFacts = {},
  presetDecision: PresetDecision = "standard",
  declarations: readonly CapabilityDeclaration[] = ROLE_CAPABILITY_DECLARATIONS,
): CapabilitySelection {
  if (!ROLE_ID_SET.has(roleId)) {
    return refuse(
      "roles.capability.role.unknown",
      `cannot select capabilities for role "${roleId}" which is not in the canonical inventory`,
      INVENTORY_FIX,
    );
  }
  if (!PRESET_DECISIONS.includes(presetDecision)) return presetRefusal(presetDecision);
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
  const malformedTriggers = triggersShapeRefusal(taskFacts.triggers);
  if (malformedTriggers !== undefined) return malformedTriggers;
  const suppliedTriggers = [...(taskFacts.triggers ?? [])];
  const unknownTrigger = suppliedTriggers.find((token) => !Object.hasOwn(CAPABILITY_TRIGGER_FACTS, token));
  if (unknownTrigger !== undefined) {
    return refuse(
      "roles.capability.trigger.unknown",
      `task fact trigger "${unknownTrigger}" is not a documented capability fact`,
      `pass triggers from: ${Object.keys(CAPABILITY_TRIGGER_FACTS).join(", ")}`,
    );
  }
  const triggers = new Set(suppliedTriggers);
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
    if (presetDecision === "direct" && DIRECT_STARTUP_EXCLUSIONS[row.target] === true) continue;
    if (row.load_class === "task-selected") {
      const triggered =
        row.trigger === "standard"
          ? presetDecision !== "none"
          : row.trigger !== undefined && triggers.has(row.trigger);
      if (!triggered) continue;
      if (presetDecision === "none" && !row.target.startsWith(ROLE_OWNED_PREFIX)) continue;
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

  const declarations = options.declarations ?? ROLE_CAPABILITY_DECLARATIONS;
  const malformedChapter = closure.find(
    (item) => item.chapter !== undefined && typeof item.chapter !== "string",
  );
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
  const structural = structuralViolations(declarations);
  if (structural.length > 0) return { ok: false, violations: [...violations, ...structural] };
  const dependency = validateCapabilityDeclarations(declarations, {
    ...(options.rolesDir === undefined ? {} : { rolesDir: options.rolesDir }),
    ...(options.skillsRoot === undefined ? {} : { skillsRoot: options.skillsRoot }),
  });
  violations.push(...dependency.violations);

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
    const match = byTarget.find((row) => (row.chapter ?? "") === (item.chapter ?? ""));
    if (match === undefined) {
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
    if (item.load_class !== match.load_class) {
      violations.push(
        violation(
          "high",
          "roles.closure.loadClass.mismatch",
          `closure for "${roleId}" presents "${item.target}" as ${String(item.load_class)} but it is declared ${match.load_class}`,
          `present the target as ${match.load_class}, matching its declaration`,
        ),
      );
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
  if (request === null || typeof request !== "object" || Array.isArray(request)) {
    return refuse(
      "roles.direct.request.malformed",
      `the direct request must be an object, not ${describeInput(request)}`,
      `pass { mode, presetDecision, intent?, taskFacts: { triggers?: [...] } }`,
    );
  }
  const suppliedFacts: unknown = request.taskFacts;
  if (suppliedFacts === null || typeof suppliedFacts !== "object" || Array.isArray(suppliedFacts)) {
    return refuse(
      "roles.direct.taskFacts.malformed",
      `task facts ${describeInput(suppliedFacts)} are not an object of request facts`,
      `pass a request of the form { mode, presetDecision, intent?, taskFacts: { triggers?: [...] } }`,
    );
  }
  const malformedTriggers = triggersShapeRefusal(request.taskFacts.triggers);
  if (malformedTriggers !== undefined) return malformedTriggers;
  if (!DIRECT_MODES.includes(request.mode)) {
    return refuse(
      "roles.direct.mode",
      `direct mode ${describeInput(request.mode)} is not an authority mode`,
      `use mode "read-only", "writable" or "verification"`,
    );
  }
  if (!PRESET_DECISIONS.includes(request.presetDecision)) return presetRefusal(request.presetDecision);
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
  const [invalid] = validateClosure(roleId, closure, options).violations;
  if (invalid !== undefined) return { ok: false, refusal: invalid };
  // A writable unit writes tracked files, so its mode proves the repo-write
  // fact; the caller's request is copied, never mutated.
  // see docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md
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
