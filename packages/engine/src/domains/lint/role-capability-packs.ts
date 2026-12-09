/**
 * Engine role capability packs \u2014 the declaration schema, closure validation
 * and the direct loader operations for role capability selection.
 *
 * Contract sources (this module implements their deterministic rules):
 * - `docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md`
 *   (three load classes, declaration fields, fail-closed closure, delegation
 *   forbidden by default).
 * - `skills/mstar-harness-core/references/entry-contract.md` (direct Mode /
 *   Authority / Exit; lifecycle, Done and delivery work escalate).
 * - `skills/mstar-roles/SKILL.md` (canonical role ids and family parameters \u2014
 *   every role id here derives from `role-inventory.ts`).
 *
 * see docs/adr/proposed/architecture/2026-12-09-direct-role-capability-packs.md
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { GateResult, Severity, ValidationResult } from "../../kernel/core.js";
import { CANONICAL_ROLE_IDS, LEAD_ROLE_ID, ROLE_MAPPING } from "./role-inventory.js";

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

export type BoundedUnitRequest = { mode: DirectMode; intent?: UnitIntent };

export type DeclarationValidationOptions = { rolesDir?: string; skillsRoot?: string };

export type ClosureValidationOptions = DeclarationValidationOptions & {
  declarations?: readonly CapabilityDeclaration[];
};

export type Refusal = { ok: false; refusal: ValidationResult };

export type RoleBinding = { ok: true; roleId: string; source: "explicit" | "inferred" } | Refusal;

export type RoleBindingFacts = { namedRoleIds?: readonly string[] };

export type PresetDecision = "none" | "standard";

export type TaskFacts = { triggers?: readonly string[] };

export type CapabilitySelection =
  | { ok: true; closure: SelectedCapability[]; escalations: SelectedCapability[] }
  | Refusal;

export type BoundedUnitResult =
  | { ok: true; exit: { mode: DirectMode; targets: string[] } }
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
const ROLE_ID_SHAPE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SHARED_LEAF = "references/_shared/leaf-executor-core.md";
const INVENTORY_FIX = `use one of: ${CANONICAL_ROLE_IDS.join(", ")}`;

const ROLE_ID_SET = new Set(CANONICAL_ROLE_IDS);

function violation(severity: Severity, code: string, message: string, fix: string): ValidationResult {
  return { ok: false, severity, code, message, fix };
}

function refuse(code: string, message: string, fix: string): Refusal {
  return { ok: false, refusal: violation("high", code, message, fix) };
}

/**
 * Canonical declarations for every shipped role. Task 2 adds each role's
 * task-selected capabilities and observable triggers; the identity-owned
 * rows and the escalation handoff stay stable.
 */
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
 * corpus, while model startup only needs the inventory data. */
function resolveTarget(
  target: string,
  options: DeclarationValidationOptions,
): { roleId?: string; file?: string } {
  if (target.startsWith(ROLE_TARGET_PREFIX)) {
    return { roleId: target.slice(ROLE_TARGET_PREFIX.length) };
  }
  if (target.includes("/")) {
    return options.rolesDir === undefined ? {} : { file: join(options.rolesDir, target) };
  }
  return options.skillsRoot === undefined ? {} : { file: join(options.skillsRoot, target, "SKILL.md") };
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
    if (load_class === "escalation-only" || !target.startsWith(ROLE_TARGET_PREFIX)) continue;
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

/** Validate declarations against the canonical inventory and, when corpus
 * roots are supplied, against the files and chapters they name. */
export function validateCapabilityDeclarations(
  declarations: readonly CapabilityDeclaration[],
  options: DeclarationValidationOptions = {},
): GateResult {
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

    const key = `${row.role_id}\u0000${row.target}\u0000${row.chapter ?? ""}`;
    if (seen.has(key)) {
      violations.push(
        violation(
          "medium",
          "roles.capability.duplicate",
          `declaration for "${row.role_id}" repeats target "${row.target}"${row.chapter ? ` chapter "${row.chapter}"` : ""}`,
          "keep one declaration per role, target and chapter",
        ),
      );
    }
    seen.add(key);

    if (typeof row.target !== "string" || row.target.trim() === "") continue;
    const resolved = resolveTarget(row.target, options);
    if (row.target.startsWith(ROLE_TARGET_PREFIX)) {
      if (resolved.roleId === undefined || !ROLE_ID_SET.has(resolved.roleId)) {
        violations.push(
          violation(
            "medium",
            "roles.capability.target.unknown",
            `declaration for "${row.role_id}" loads role "${String(resolved.roleId)}" which is not in the canonical inventory`,
            INVENTORY_FIX,
          ),
        );
      }
      if (row.chapter !== undefined) {
        violations.push(
          violation(
            "medium",
            "roles.capability.chapter.target",
            `declaration for "${row.role_id}" selects chapter "${row.chapter}" on a role target`,
            "select chapters only on skill or reference targets",
          ),
        );
      }
      continue;
    }
    if (resolved.file === undefined) continue;
    if (!existsSync(resolved.file)) {
      violations.push(
        violation(
          "medium",
          "roles.capability.target.unknown",
          `declaration for "${row.role_id}" targets "${row.target}" which does not resolve to ${resolved.file}`,
          `create the target or fix the declaration (mstar-roles \u00a7 Role Reference Mapping)`,
        ),
      );
      continue;
    }
    if (row.chapter === undefined) continue;
    let text: string;
    try {
      text = readFileSync(resolved.file, "utf8");
    } catch {
      violations.push(
        violation(
          "medium",
          "roles.capability.chapter.missing",
          `declaration for "${row.role_id}" selects chapter "${row.chapter}" but ${resolved.file} is unreadable`,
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
          `declaration for "${row.role_id}" selects chapter "${row.chapter}" which is not a heading in ${resolved.file}`,
          "select an existing chapter heading or update the target",
        ),
      );
    }
  }

  const cycle = cycleViolation(declarations);
  if (cycle !== null) violations.push(cycle);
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

  const [named] = facts.namedRoleIds ?? [];
  if (named === undefined) {
    return refuse(
      "roles.binding.inferred.missing",
      "no explicit role binding and the request names no role, so no identity can be resolved",
      `pass an explicit binding (role=<id>) or name the role in the request; ${INVENTORY_FIX}`,
    );
  }
  const id = named.trim();
  if (!ROLE_ID_SHAPE.test(id)) {
    return refuse(
      "roles.binding.malformed",
      `the request names "${named}" which is not a role id (lowercase letters, digits and hyphens)`,
      INVENTORY_FIX,
    );
  }
  if (!ROLE_ID_SET.has(id)) {
    return refuse(
      "roles.binding.inferred.unknown",
      `the request names role "${id}" which is not in the canonical role inventory`,
      INVENTORY_FIX,
    );
  }
  return { ok: true, roleId: id, source: "inferred" };
}

/** Ordered closure: identity-owned targets, then task-selected targets whose
 * observable trigger holds. Escalation-only targets are handoff hints. */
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
  const triggers = new Set(taskFacts.triggers ?? []);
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
    if (row.load_class === "task-selected") {
      if (presetDecision === "none" || row.trigger === undefined || !triggers.has(row.trigger)) continue;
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
  const dependency = validateCapabilityDeclarations(declarations, {
    ...(options.rolesDir === undefined ? {} : { rolesDir: options.rolesDir }),
    ...(options.skillsRoot === undefined ? {} : { skillsRoot: options.skillsRoot }),
  });
  violations.push(...dependency.violations);

  const owned = declarations.filter((row) => row.role_id === roleId);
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
  return { ok: violations.length === 0, violations };
}

/** One bounded direct unit: returns its exit artifact, or stops for a lead
 * route when the request needs lifecycle, Done or delivery authority. */
export function runBoundedUnit(
  closure: readonly SelectedCapability[],
  request: BoundedUnitRequest,
): BoundedUnitResult {
  if (!DIRECT_MODES.includes(request.mode)) {
    return refuse(
      "roles.direct.mode",
      `direct mode "${String(request.mode)}" is not an authority mode`,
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
  return { ok: true, exit: { mode: request.mode, targets: closure.map((row) => row.target) } };
}
