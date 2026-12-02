/**
 * Engine iteration module — compass frontmatter schema, phase-transition
 * gate evaluation, push-cadence probe, catalog completeness.
 *
 * Spec pointers (each export cites the skill section it enforces):
 * - skills/mstar-iteration/SKILL.md — §1.3 fields, phase transition gates, §2.6
 * - skills/mstar-iteration/references/iteration-compass-template.md — Fields guide
 * - skills/mstar-iteration/references/phase-3-iteration-close.md — §3.1, §3.5
 * - the project-manager `pr-delivery.md`「Push cadence」push gate 1 + 2
 * - the project-manager `workflow-close.md`「Cleanup handoff」+「Evidence」
 * - state-projection contract §4 — catalog completeness
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseDocumentFrontmatterEntries, setOwn } from "./document-frontmatter.js";
import type { GateResult, Severity, ValidationResult } from "./core.js";
// Call-time-only cycle with catalog.ts (which reaches this module through
// coordination.ts): `catalogRootDir` only resolves roots when a catalog
// consumer runs, and this module only calls it from its own completeness
// query, so neither side dereferences the other during module evaluation.
import { catalogRootDir } from "./catalog.js";
import { StoreError, openStore, readStoreAuthority, type StoreContext } from "./store-db.js";
import { openCollaborationStore } from "./collaboration-store.js";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import { readProjectIdentity } from "./project.js";
import { validateStatusV2, type StatusV2Doc } from "./status.js";
import { LEGACY_WORKTREE_PATH_CODE, isTerminalSnapshot, validateWorkflowSnapshot, type WorkflowSnapshot } from "./workflow.js";

const COMPASS_STATUSES = ["active", "locked", "completed"] as const;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const PLAN_STATUS_DONE = "Done";
const COMPASS_FILE = "delivery-compass.md";

/**
 * note: The marker file a project package used to carry. A catalog row registered at
 * `projects/<id>/roadmap.md` and one registered at the directory `projects/<id>` name the same
 * project: the roadmap authority is gone, so the marker is history, and a completeness or import
 * comparison treats the two spellings as that one project instead of reporting a gap or a conflict
 * against a row the store already holds.
 */
export const PROJECT_MARKER_FILE = "roadmap.md";

/**
 * note: One project location's identity: `projects/<id>` and its retired marker spelling agree on the id.
 * The marker is compared LITERALLY (no pattern), so an ordinary document whose name merely resembles it
 * keeps its own identity instead of collapsing onto the directory.
 */
export function projectLocationIdentity(relativePath: string): string {
  const suffix = `/${PROJECT_MARKER_FILE}`;
  return relativePath.endsWith(suffix) ? relativePath.slice(0, -suffix.length) : relativePath;
}

/**
 * Loose shape of a parsed workflow snapshot (`workflows/<id>/snapshot.json`).
 * All fields are `unknown` because documents come from JSON at runtime;
 * validators narrow them. `plans[]` rows are the legacy PlanRow shape
 * verbatim () — `findPlanRow` accepts `id` or `plan_id`.
 *
 * Deliberate decoupling: this is a loose LOCAL re-declaration,
 * NOT an import of `WorkflowSnapshot` from workflow.ts. The loose phase-gate
 * reads (`evaluatePhaseGate`) only touch `plans[].status`, so the full
 * schema stays out of those call paths. The Phase-6 gate
 * (`evaluatePostMergeCloseFromExecutionAuthority`) consumes the strict T1
 * validator directly (static edge iteration → workflow; workflow's closure
 * never imports this module, so no cycle is created). Keep this shape in sync
 * manually when the snapshot schema changes.
 */
export type SnapshotDoc = {
  plans?: unknown;
  [key: string]: unknown;
};

/**
 * Loose shape of a parsed delivery-compass.md frontmatter. All fields are
 * `unknown` because documents come from YAML at runtime; validators narrow
 * them.
 */
export type CompassDoc = {
  iteration_id?: unknown;
  start_date?: unknown;
  end_date?: unknown;
  status?: unknown;
  iteration_base_branch?: unknown;
  target_branch?: unknown;
  plans?: unknown;
  [key: string]: unknown;
};

/** Where the iteration stands per the Phase transition gates table. */
export type PhaseTransition = "phase-2-execute" | "phase-3-close";

/**
 * Git probe inputs for the §3.5 exit checklist. The engine never shells out
 * to git; callers (CLI / host hooks) probe and pass values in.
 */
export type PhaseGateOptions = {
  /** `git branch --show-current` of the working checkout (Phase 3 runs on the integration branch). */
  currentBranch?: string;
  /** Expected `spec_integration_branch` (status.json metadata / compass Delivery Branch Policy). */
  specIntegrationBranch?: string;
  /** Resolved PR base branch for Phase 4 (§3.5 exit item 6). */
  prBaseBranch?: string;
};

/**
 * Result of the phase-transition gate evaluation. `entry`/`exit` are the
 * checkable subsets of the §3.1 / §3.5 checklists; `ok`/`violations` are the
 * gate verdict over the triggered transition:
 * - not all plans Done → `phase-2-execute` (keep executing; gate passes).
 * - all plans Done → `phase-3-close` (Phase 3 required; missing checklist
 *   items listed in `violations`).
 *
 * `phase-3-close` is the transition from the moment every plan is Done.
 * `transition` names the window; `ok` is the gate's pass signal inside the
 * `phase-3-close` window — it becomes `true` only after the close write
 * (`status: completed` + `end_date`) already landed, and it is also `true`
 * under `phase-2-execute`, when the gate has nothing to check — so `ok` is a
 * close-complete signal, never a precondition waited on before starting the
 * close work that produces it.
 *
 * Note : during the Phase-3 window `ok` is false because the
 * §3.4 close items (`status: completed` + `end_date`) are only written at
 * the END of close — the exit checklist gates the delivery chain, not the
 * Phase-3 entry, so callers (e.g. the CLI, which exits 1) must treat that as
 * "close work pending", not "don't enter Phase 3".
 */
export type PhaseGateResult = {
  transition: PhaseTransition;
  allPlansDone: boolean;
  /** §3.1 close entry checklist — checkable subset (HARD GATE before §3.2). */
  entry: GateResult;
  /** §3.5 close exit checklist — checkable subset (gate to Phase 4). */
  exit: GateResult;
  ok: boolean;
  violations: ValidationResult[];
};

/** Narrowed shape of a valid compass frontmatter (mirrors the zod 4 schema semantics previously used). */
type CompassShape = {
  iteration_id: string;
  start_date: string;
  status: string;
  iteration_base_branch: string;
  target_branch: string;
  plans?: string[];
  end_date?: string;
};

type CompassShapeIssue = {
  path: (string | number)[];
  message: string;
};

type CompassShapeResult =
  | { ok: true; data: CompassShape }
  | { ok: false; issues: CompassShapeIssue[] };

function typeName(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

/**
 * Hand-rolled compass frontmatter schema validator (zero external runtime
 * deps — replaces the previous zod 4 `z.object(...)` schema with identical
 * observable semantics: required non-empty strings, YYYY-MM-DD dates,
 * status enum, optional array of non-empty plan ids, unknown keys ignored,
 * issues reported in schema key order).
 */
function validateCompassShape(doc: Record<string, unknown>): CompassShapeResult {
  const issues: CompassShapeIssue[] = [];

  const expectString = (key: string, opts: { regex?: RegExp; min?: number } = {}): void => {
    const value = doc[key];
    if (typeof value !== "string") {
      issues.push({ path: [key], message: `expected string, received ${typeName(value)}` });
      return;
    }
    if (opts.min !== undefined && value.length < opts.min) {
      issues.push({ path: [key], message: `string must contain at least ${opts.min} character(s)` });
      return;
    }
    if (opts.regex !== undefined && !opts.regex.test(value)) {
      issues.push({ path: [key], message: `string must match ${opts.regex}` });
    }
  };

  expectString("iteration_id", { min: 1 });
  expectString("start_date", { regex: DATE_RE });

  const status = doc.status;
  if (typeof status !== "string" || !(COMPASS_STATUSES as readonly string[]).includes(status)) {
    issues.push({
      path: ["status"],
      message: `expected one of ${COMPASS_STATUSES.map((s) => `'${s}'`).join(" | ")}, received ${typeName(status)}`,
    });
  }

  expectString("iteration_base_branch", { min: 1 });
  expectString("target_branch", { min: 1 });

  const plans = doc.plans;
  if (plans !== undefined) {
    if (!Array.isArray(plans)) {
      issues.push({ path: ["plans"], message: `expected array, received ${typeName(plans)}` });
    } else {
      plans.forEach((entry, index) => {
        if (typeof entry !== "string") {
          issues.push({ path: ["plans", index], message: `expected string, received ${typeName(entry)}` });
        } else if (entry.length < 1) {
          issues.push({ path: ["plans", index], message: "string must contain at least 1 character(s)" });
        }
      });
    }
  }

  const end_date = doc.end_date;
  if (end_date !== undefined) {
    if (typeof end_date !== "string") {
      issues.push({ path: ["end_date"], message: `expected string, received ${typeName(end_date)}` });
    } else if (!DATE_RE.test(end_date)) {
      issues.push({ path: ["end_date"], message: `string must match ${DATE_RE}` });
    }
  }

  if (issues.length > 0) return { ok: false, issues };
  return {
    ok: true,
    data: {
      iteration_id: doc.iteration_id as string,
      start_date: doc.start_date as string,
      status: status as string,
      iteration_base_branch: doc.iteration_base_branch as string,
      target_branch: doc.target_branch as string,
      ...(plans !== undefined ? { plans: plans as string[] } : {}),
      ...(end_date !== undefined ? { end_date: end_date as string } : {}),
    },
  };
}

function violation(severity: Severity, code: string, message: string, fix?: string): ValidationResult {
  return { ok: false, severity, code, message, fix };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Validate a parsed delivery-compass.md frontmatter (mstar-iteration §1.3 +
 * iteration-compass-template.md Fields guide). `end_date` is required only
 * when `status: completed` (Phase 3 §3.4) and is a violation while the
 * iteration is still `active`/`locked`.
 */
export function validateCompassFrontmatter(doc: unknown): GateResult {
  if (!isPlainObject(doc)) {
    return {
      ok: false,
      violations: [
        violation(
          "medium",
          "COMPASS_INVALID_FIELD",
          "Compass frontmatter must be a YAML object with iteration_id / start_date / status / iteration_base_branch / target_branch (template: mstar-iteration \u00a71.3)",
          "Fix the frontmatter of {ITERATION_DIR}/<iteration-id>/delivery-compass.md",
        ),
      ],
    };
  }
  const parsed = validateCompassShape(doc);
  if (!parsed.ok) {
    return {
      ok: false,
      violations: parsed.issues.map((issue) => {
        const field = issue.path.join(".") || "(root)";
        return violation(
          "medium",
          "COMPASS_INVALID_FIELD",
          `Compass frontmatter field '${field}' is invalid: ${issue.message}`,
          `Fix '${field}' in {ITERATION_DIR}/<iteration-id>/delivery-compass.md frontmatter (template: mstar-iteration \u00a71.3)`,
        );
      }),
    };
  }
  const violations: ValidationResult[] = [];
  const { status, end_date } = parsed.data;
  if (status === "completed" && end_date === undefined) {
    violations.push(
      violation(
        "high",
        "COMPASS_END_DATE_REQUIRED",
        "Compass frontmatter status is 'completed' but end_date is missing \u2014 end_date is required at iteration-close (mstar-iteration \u00a73.4, template Fields guide)",
        "Add `end_date: YYYY-MM-DD` to the frontmatter",
      ),
    );
  }
  if (status !== "completed" && end_date !== undefined) {
    violations.push(
      violation(
        "medium",
        "COMPASS_END_DATE_NOT_ALLOWED",
        `Compass frontmatter sets end_date while status is '${status}' \u2014 end_date is only written at iteration-close (mstar-iteration \u00a73.4)`,
        "Remove end_date until iteration-close",
      ),
    );
  }
  return { ok: violations.length === 0, violations };
}

/** Plan ids registered in compass frontmatter `plans` (non-empty strings only). */
function registeredPlanIds(compassDoc: CompassDoc): string[] {
  if (!Array.isArray(compassDoc.plans)) return [];
  return compassDoc.plans.filter((plan): plan is string => typeof plan === "string" && plan.length > 0);
}

/**
 * Locate the snapshot plans[] row for a plan id. Reads accept `id` or
 * `plan_id` (`mstar-project-governance/references/migration-source-shapes.md`
 * § "Plan-key compatibility": read accepts both, write prefers `id`).
 */
function findPlanRow(snapshotDoc: SnapshotDoc, planId: string): Record<string, unknown> | null {
  if (!Array.isArray(snapshotDoc.plans)) return null;
  for (const row of snapshotDoc.plans) {
    if (!isPlainObject(row)) continue;
    const rowId = typeof row.id === "string" ? row.id : typeof row.plan_id === "string" ? row.plan_id : null;
    if (rowId === planId) return row;
  }
  return null;
}

/** §3.1 entry item 1 — every compass-registered plan is `Done` in the snapshot plans[]. */
function entryPlansAllDone(snapshotDoc: SnapshotDoc, registered: string[]): ValidationResult[] {
  const violations: ValidationResult[] = [];
  if (registered.length === 0) {
    violations.push(
      violation(
        "medium",
        "COMPASS_NO_PLANS",
        "Compass frontmatter registers no plans \u2014 the all-plans-Done transition cannot be verified (mstar-iteration \u00a71.3 / Phase transition gates)",
        "List the iteration's plan ids in the compass frontmatter `plans`",
      ),
    );
    return violations;
  }
  for (const planId of registered) {
    const row = findPlanRow(snapshotDoc, planId);
    if (row === null) {
      violations.push(
        violation(
          "high",
          "PLAN_NOT_IN_STATUS",
          `Plan '${planId}' is registered in the compass frontmatter but has no row in the workflow snapshot plans[] (mstar-iteration \u00a73.1 entry item 1)`,
          "Add the plan row to {HARNESS_DIR}/workflows/<id>/snapshot.json",
        ),
      );
      continue;
    }
    if (row.status !== PLAN_STATUS_DONE) {
      violations.push(
        violation(
          "high",
          "PLAN_NOT_DONE",
          `Plan '${planId}' status is ${JSON.stringify(row.status)} in the workflow snapshot \u2014 all compass-registered plans must be 'Done' before iteration-close (mstar-iteration \u00a73.1 entry item 1)`,
        ),
      );
    }
  }
  return violations;
}

/** §3.1 entry item 5 (checkable subset) — compass shape satisfies the frontmatter schema. */
function entryFrontmatterComplete(compassDoc: CompassDoc): ValidationResult[] {
  return validateCompassFrontmatter(compassDoc).violations;
}

/** §3.5 exit item 4 — frontmatter `status: completed` + `end_date` (YYYY-MM-DD) present. */
function exitFrontmatterClosed(compassDoc: CompassDoc): ValidationResult[] {
  const violations: ValidationResult[] = [];
  if (compassDoc.status !== "completed") {
    violations.push(
      violation(
        "high",
        "EXIT_STATUS_NOT_COMPLETED",
        `Compass frontmatter status must be 'completed' at close exit \u2014 current: ${JSON.stringify(compassDoc.status)} (mstar-iteration \u00a73.4 / \u00a73.5 exit item 4)`,
      ),
    );
  }
  const endDate = compassDoc.end_date;
  if (typeof endDate !== "string" || !DATE_RE.test(endDate)) {
    violations.push(
      violation(
        "high",
        "EXIT_END_DATE_REQUIRED",
        "Compass frontmatter end_date (YYYY-MM-DD) is required when closing (mstar-iteration \u00a73.4 / \u00a73.5 exit item 4)",
      ),
    );
  }
  return violations;
}

/** §3.5 exit item 5 — the working branch is `spec_integration_branch`. */
function exitBranchCheck(opts: PhaseGateOptions): ValidationResult[] {
  const violations: ValidationResult[] = [];
  const { currentBranch, specIntegrationBranch } = opts;
  if (currentBranch === undefined || specIntegrationBranch === undefined) {
    violations.push(
      violation(
        "medium",
        "EXIT_BRANCH_UNVERIFIABLE",
        "Cannot verify the current branch is spec_integration_branch \u2014 missing currentBranch / specIntegrationBranch probe inputs (mstar-iteration \u00a73.5 exit item 5)",
      ),
    );
  } else if (currentBranch !== specIntegrationBranch) {
    violations.push(
      violation(
        "high",
        "EXIT_BRANCH_MISMATCH",
        `Current branch '${currentBranch}' is not the spec_integration_branch '${specIntegrationBranch}' (mstar-iteration \u00a73.5 exit item 5)`,
      ),
    );
  }
  return violations;
}

/** §3.5 exit item 6 — PR base equals the compass `target_branch`, never an undocumented branch. */
function exitPrBaseCheck(compassDoc: CompassDoc, opts: PhaseGateOptions): ValidationResult[] {
  const violations: ValidationResult[] = [];
  const target = compassDoc.target_branch;
  const { prBaseBranch } = opts;
  if (prBaseBranch === undefined) {
    violations.push(
      violation(
        "medium",
        "EXIT_PR_BASE_UNVERIFIABLE",
        "Cannot verify the PR base \u2014 missing prBaseBranch probe input (mstar-iteration \u00a73.5 exit item 6)",
      ),
    );
  } else if (typeof target !== "string" || prBaseBranch !== target) {
    violations.push(
      violation(
        "high",
        "EXIT_PR_BASE_MISMATCH",
        `PR base '${prBaseBranch}' must equal the compass target_branch '${String(target)}' \u2014 not an undocumented branch (mstar-iteration \u00a73.5 exit item 6)`,
      ),
    );
  }
  return violations;
}

/**
 * Evaluate the Phase transition gates (mstar-iteration Phase transition
 * gates table): all compass-registered plans `Done` (per the workflow
 * snapshot plans[] status) → Phase 3 required, with the checkable subsets
 * of the §3.1 entry and §3.5 exit checklists as missing-item violations.
 *
 * v3 relocation: the first doc is the workflow snapshot
 * (`workflows/<id>/snapshot.json`); the compass stays the second input.
 * The §3.1 residual item relocated to the project-layer
 * `findingsCleanupGate(register, planId)` — the snapshot carries no
 * residuals (residual close is a project-register state change).
 *
 * Pure function — git probes (`currentBranch`, `specIntegrationBranch`,
 * `prBaseBranch`) come from the caller via `opts`.
 */
export function evaluatePhaseGate(
  snapshotDoc: SnapshotDoc,
  compassDoc: CompassDoc,
  opts: PhaseGateOptions = {},
): PhaseGateResult {
  const registered = registeredPlanIds(compassDoc);
  const entryViolations: ValidationResult[] = [
    ...entryPlansAllDone(snapshotDoc, registered),
    ...entryFrontmatterComplete(compassDoc),
  ];
  const exitViolations: ValidationResult[] = [
    ...exitFrontmatterClosed(compassDoc),
    ...exitBranchCheck(opts),
    ...exitPrBaseCheck(compassDoc, opts),
  ];
  const allPlansDone =
    registered.length > 0 &&
    registered.every((planId) => {
      const row = findPlanRow(snapshotDoc, planId);
      return row !== null && row.status === PLAN_STATUS_DONE;
    });
  const entry: GateResult = { ok: entryViolations.length === 0, violations: entryViolations };
  const exit: GateResult = { ok: exitViolations.length === 0, violations: exitViolations };
  const transition: PhaseTransition = allPlansDone ? "phase-3-close" : "phase-2-execute";
  const gateBlocking = allPlansDone ? [...entryViolations, ...exitViolations] : [];
  return {
    transition,
    allPlansDone,
    entry,
    exit,
    ok: gateBlocking.length === 0,
    violations: gateBlocking,
  };
}

/**
 * The Phase-6 post-merge close gate (issue #428: the pre-activation
 * snapshot/status file arm is retired, so this ACTIVE-authority form is the
 * only one). It evaluates the same checks and violation codes from the
 * execution DB authority. Facts and sources:
 *
 * - root register + registration  → the served graph's root (`readExecutionState`)
 * - terminal status, delivery evidence, plan rows Done → the workflow's own
 *   authoritative state row (addressed read by exact id — registration-
 *   independent, so a completed-and-unregistered workflow stays verifiable)
 * - dangling leases → held/claimed lease rows only; a `released` tombstone is
 *   the authority's retained history, not a carried lease
 *
 * A workflow with no authority record at all is `PHASE6_INVALID_SNAPSHOT` —
 * the gate answers for workflows the store knows about, never inventing a
 * verdict for an unknown id.
 */
/** Read just the registered workflow and its plan rows for ACTIVE phase gates. */
export async function readRegisteredWorkflowFromExecutionAuthority(
  context: StoreContext,
  workflowId: string,
): Promise<WorkflowSnapshot | null> {
  const handle = await openStore(context, "read");
  try {
    handle.db.exec("begin deferred");
    try {
      const authority = handle.db.prepare(
        "select authority_state from execution_meta where id = 1",
      ).get() as { authority_state: string } | undefined;
      if (authority?.authority_state !== "active") {
        throw new StoreError(
          "execution.consumer-not-ready",
          "the execution authority is not ACTIVE; this gate cannot answer from non-authoritative execution data",
        );
      }
      const registration = handle.db.prepare(
        "select entry_json from execution_registry where workflow_id = ?",
      ).get(workflowId) as { entry_json: string } | undefined;
      if (registration === undefined) return null;
      let entry: unknown;
      try {
        entry = JSON.parse(registration.entry_json);
      } catch {
        throw new StoreError("store.corrupt", `workflow '${workflowId}' has malformed root registration JSON`);
      }
      if (!isPlainObject(entry) || entry.id !== workflowId) {
        throw new StoreError("store.corrupt", `workflow '${workflowId}' root registration identity is invalid`);
      }
      const row = handle.db.prepare(
        "select state_json from execution_workflows where workflow_id = ?",
      ).get(workflowId) as { state_json: string } | undefined;
      if (row === undefined) return null;
      let snapshot: WorkflowSnapshot;
      try {
        const parsed: unknown = JSON.parse(row.state_json);
        if (!isPlainObject(parsed)) throw new Error("workflow state is not an object");
        if (parsed.id !== workflowId) {
          throw new StoreError(
            "execution.workflow-identity-mismatch",
            `workflow identity mismatch: requested '${workflowId}', stored state identifies '${String(parsed.id)}'`,
          );
        }
        snapshot = parsed as unknown as WorkflowSnapshot;
      } catch (error) {
        if (error instanceof StoreError) throw error;
        throw new StoreError("store.corrupt", `workflow '${workflowId}' state is not a valid object`);
      }
      const planRows = handle.db.prepare(
        "select plan_id, state_json from execution_plans where workflow_id = ? order by ordinal",
      ).all(workflowId) as Array<{ plan_id: string; state_json: string }>;
      try {
        snapshot.plans = planRows.map(({ plan_id, state_json }) => {
          const plan: unknown = JSON.parse(state_json);
          if (!isPlainObject(plan) || plan.id !== plan_id) {
            throw new StoreError(
              "execution.workflow-identity-mismatch",
              `plan identity mismatch in workflow '${workflowId}': row key '${plan_id}', stored state identifies '${String(isPlainObject(plan) ? plan.id : undefined)}'`,
            );
          }
          return plan;
        });
      } catch (error) {
        if (error instanceof StoreError) throw error;
        throw new StoreError("store.corrupt", `workflow '${workflowId}' plan state is not valid JSON`);
      }
      return snapshot;
    } finally {
      try { handle.db.exec("commit"); } catch { /* read-only deferred txn */ }
    }
  } finally {
    handle.close();
  }
}

export async function evaluatePostMergeCloseFromExecutionAuthority(context: StoreContext, workflowId: string): Promise<GateResult> {
  const violations: ValidationResult[] = [];
  const handle = await openStore(context, "read");
  try {
    handle.db.exec("begin deferred");
    try {
      // Read the root register and addressed workflow under the same SQLite
      // snapshot. Do not assemble the whole graph: unrelated workflow state
      // corruption must not block this addressed check.
      const authority = handle.db.prepare("select authority_state, root_updated_at from execution_meta where id = 1").get() as
        { authority_state: string; root_updated_at: string } | undefined;
      if (authority?.authority_state !== "active") {
        throw new StoreError(
          "execution.consumer-not-ready",
          "the execution authority is not ACTIVE; this gate cannot answer from non-authoritative execution data",
        );
      }
      const registrations = handle.db.prepare(
        "select workflow_id, entry_json from execution_registry order by rowid",
      ).all() as Array<{ workflow_id: string; entry_json: string }>;
      const entries: Record<string, unknown>[] = [];
      let rootMalformed = false;
      let targetRegistered = false;
      for (const registration of registrations) {
        let entry: unknown;
        try {
          entry = JSON.parse(registration.entry_json);
        } catch {
          rootMalformed = true;
          continue;
        }
        if (!isPlainObject(entry) || typeof entry.id !== "string") {
          rootMalformed = true;
          continue;
        }
        if (entry.id !== registration.workflow_id) rootMalformed = true;
        if (entry.id === workflowId || registration.workflow_id === workflowId) targetRegistered = true;
        entries.push(entry);
      }
      let rootDoc: Record<string, unknown> | null = null;
      try {
        if (authority === undefined) throw new Error("execution root metadata is missing");
        rootDoc = {
          version: 2,
          updated_at: authority.root_updated_at.slice(0, 10),
          workflows: entries,
        };
      } catch {
        rootMalformed = true;
      }
      if (rootDoc === null || rootMalformed || !validateStatusV2(rootDoc as StatusV2Doc).ok) {
        violations.push(violation("high", "PHASE6_INVALID_ROOT", "The served root register is not a readable v2 workflow registry"));
      }
      if (targetRegistered) {
        violations.push(
          violation(
            "high",
            "PHASE6_ROOT_ENTRY_PRESENT",
            `Workflow '${workflowId}' is still registered in the root register \u2014 post-merge close unregisters it (removal-at-terminal)`,
            "Run 'mstar status workflow-close --workflow <id>' to finish the unregister",
          ),
        );
      }

      const row = handle.db.prepare(
        "select state_json from execution_workflows where workflow_id = ?",
      ).get(workflowId) as { state_json: string } | undefined;
      if (row === undefined) {
        violations.push(violation("high", "PHASE6_INVALID_SNAPSHOT", `Workflow '${workflowId}' has no execution authority record`));
        return { ok: false, violations };
      }
      let snapshot: WorkflowSnapshot | null = null;
      try {
        const parsed: unknown = JSON.parse(row.state_json);
        if (isPlainObject(parsed)) snapshot = parsed as unknown as WorkflowSnapshot;
        else violations.push(violation("high", "PHASE6_INVALID_SNAPSHOT", `Workflow '${workflowId}' state is not an object`));
      } catch {
        violations.push(violation("high", "PHASE6_INVALID_SNAPSHOT", `Workflow '${workflowId}' state is not valid JSON`));
      }

      let planRowsReadable = true;
      if (snapshot !== null) {
        const planRows = handle.db.prepare(
          "select state_json from execution_plans where workflow_id = ? order by ordinal",
        ).all(workflowId) as Array<{ state_json: string }>;
        try {
          snapshot.plans = planRows.map((planRow) => JSON.parse(planRow.state_json));
        } catch {
          planRowsReadable = false;
        }
      }
      let shapeOk = false;
      if (snapshot !== null) {
        const shape = validateWorkflowSnapshot(snapshot);
        const blocking = shape.violations.filter((entry) => entry.code !== LEGACY_WORKTREE_PATH_CODE);
        shapeOk = blocking.length === 0 && planRowsReadable;
        if (!shapeOk) {
          violations.push(
            violation(
              "high",
              "PHASE6_INVALID_SNAPSHOT",
              `Workflow state failed v3 snapshot validation \u2014 the Phase-6 close state cannot be verified (${blocking.map((entry) => entry.message).join("; ")}${planRowsReadable ? "" : "; plan state is not valid JSON"})`,
            ),
          );
        }
      }
      const terminal = snapshot !== null && isTerminalSnapshot(snapshot);
      if (shapeOk && snapshot !== null && !terminal) {
        violations.push(
          violation(
            "high",
            "PHASE6_NOT_TERMINAL",
            `Workflow status is ${JSON.stringify(snapshot.status)} \u2014 post-merge close requires a terminal state (completed | failed | stopped); run 'mstar status workflow-close --workflow <id>' first`,
          ),
        );
      }
      if (terminal) {
        const integrationLease = handle.db.prepare(
          "select lease_json from execution_integration_leases where workflow_id = ?",
        ).get(workflowId) as { lease_json: string } | undefined;
        if (integrationLease !== undefined) {
          let status: unknown = "held";
          try {
            const parsed = JSON.parse(integrationLease.lease_json) as Record<string, unknown>;
            if (isPlainObject(parsed) && parsed.status !== undefined) status = parsed.status;
          } catch { /* unparseable lease bytes are carried state — treat as held */ }
          if (status !== "released") {
            violations.push(
              violation(
                "high",
                "PHASE6_DANGLING_LEASE",
                "The workflow still carries a held integration merge mutex; completed close cannot release it, and failed/stopped close needs an attested recovery of the exact recorded coordinator holder before terminal close.",
                "Cause: the workflow is stopped and its integration merge lease remains held by the recorded coordinator. Run `mstar status validate` (with no arguments), then locate this workflow by `id` in the returned `data.authority.terminalUnregistered[]` collection, or in `data.authority.terminalAdoptions[]` for an adopted close (a closed lifecycle is out of `data.workflows[]`); that row publishes the terminal status and the header revision. Then run `mstar session recover --workflow <id> --prior-session <holder-id> --reason <text> --attestation <absolute-json> --operation <id>`: omit `--expect` and the verb derives the terminal header's current CAS token itself inside the guarded transaction (pass `--expect <workflow-token>` when you already hold the token). That is the terminal lease release: it proceeds only while the lease is still held and the attestation names exactly that recorded holder as stopped, and it releases the lease alone \u2014 the terminal header, snapshot, registry membership and session rows stay exactly as recorded.",
              ),
            );
          }
        }
      }
      if (shapeOk && terminal && snapshot?.type === "plan" && snapshot.status === "completed") {
        // The close proved the merge before it wrote this state; the gate reads
        // the stored lifecycle facts and never re-litigates the proof a routine
        // cleanup can no longer reproduce.
        for (const plan of snapshot.plans ?? []) {
          if (isPlainObject(plan) && plan.status !== PLAN_STATUS_DONE) {
            violations.push(
              violation(
                "high",
                "PHASE6_PLAN_ROW_NOT_DONE",
                `Workflow '${workflowId}' is completed but owned plan row '${String(plan.id)}' is ${JSON.stringify(plan.status)} \u2014 a completed close requires every plan row Done`,
                "Bring the owned plan row to Done (or close the lifecycle as failed/stopped with a recorded reason), then re-run 'mstar iteration gate --phase 6 --workflow <id>'",
              ),
            );
          }
        }
      }
    } finally {
      try { handle.db.exec("commit"); } catch { /* read-only deferred txn */ }
    }
  } finally {
    handle.close();
  }
  return { ok: violations.length === 0, violations };
}

/**
 * §5.1a push-cadence probe (HARD): never push the PR head while required CI
 * is still queued/in_progress or an AI/bot review wave is running. Pure
 * function — no external calls; callers probe CI / review state and pass the
 * booleans. Fix locally early, push once the wave settles (§5.1a push gate
 * 1 + 2).
 */
export function pushCadenceProbe(ciRunning: boolean, reviewWaveActive: boolean): GateResult {
  const violations: ValidationResult[] = [];
  if (ciRunning) {
    violations.push(
      violation(
        "high",
        "PUSH_BLOCKED_CI",
        "CI checks are still queued/in_progress on the current head \u2014 do not push until the wave completes (mstar-iteration \u00a75.1a push gate 1)",
        "Wait for CI to settle, then push once with the whole local batch",
      ),
    );
  }
  if (reviewWaveActive) {
    violations.push(
      violation(
        "high",
        "PUSH_BLOCKED_REVIEW_WAVE",
        "An AI/bot review wave is still running on the current head \u2014 do not push until it settles (mstar-iteration \u00a75.1a push gate 2)",
        "Wait for the review wave, then push once",
      ),
    );
  }
  return { ok: violations.length === 0, violations };
}

/* ------------------------------------------------------------------------ *
 * § Catalog completeness — the DB query that replaced the README index
 *   obligations (state-projection contract §4)
 * ------------------------------------------------------------------------ */

/**
 * Catalog roots the completeness query covers. These are the families whose
 * bodies are files but whose identity/membership is catalog authority
 * (contract §1): every discovered store must be registered in `store.db`.
 */
export type CatalogCompletenessRoot = "iterations" | "plans" | "knowledge" | "specs" | "projects";

/** One location present on disk that the catalog does not hold. */
export type CatalogCompletenessGap = {
  rootKind: CatalogCompletenessRoot;
  /** Layout identity the convention proposes for this location. */
  kind: "iteration" | "plan" | "document" | "project";
  relativePath: string;
  id: string;
  code:
    | "catalog.discovery.missing-iteration"
    | "catalog.discovery.missing-plan"
    | "catalog.discovery.missing-project"
    | "catalog.discovery.missing-document";
  message: string;
};

/** Read-only result of the catalog completeness query. */
export type CatalogCompletenessReport = {
  ok: boolean;
  /** Locations found on disk (the proposal side, §4 explicit proposal). */
  discovered: number;
  /** Catalog rows the store holds for the covered roots. */
  registered: number;
  gaps: CatalogCompletenessGap[];
  violations: ValidationResult[];
  storeRevision: number;
  catalogRevision: number;
};

/** Every root the query covers when the caller names none. */
const COMPLETENESS_ROOTS: readonly CatalogCompletenessRoot[] = ["iterations", "plans", "knowledge", "specs", "projects"];

/** One discovered location, before it is matched against the catalog. */
type DiscoveredLocation = {
  rootKind: CatalogCompletenessRoot;
  kind: CatalogCompletenessGap["kind"];
  id: string;
  relativePath: string;
};

/** Directory names directly under `dir` (empty when it is missing/not a dir). */
function listChildDirectories(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
      .sort();
  } catch {
    return [];
  }
}

/**
 * Markdown bodies under `dir` (posix-relative), excluding the `README.md` /
 * `index.md` index files and never following a symlink — the same walk rule
 * `mstar catalog discover` uses, so this proposal cannot hang on a cycle and
 * cannot treat an index file as a document body.
 */
function listDocumentBodies(dir: string, base = ""): string[] {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const bodies: string[] = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const relativePath = base === "" ? entry.name : `${base}/${entry.name}`;
    if (entry.isDirectory()) {
      bodies.push(...listDocumentBodies(join(dir, entry.name), relativePath));
    } else if (entry.name.endsWith(".md") && entry.name !== "README.md" && entry.name !== "index.md") {
      bodies.push(relativePath);
    }
  }
  return bodies.sort();
}

/** see packages/engine/src/iteration.ts - Every store location the harness layout convention proposes (§4: discovery is a proposal, never a live parallel authority). Identity comes from the layout rule — an iteration is a directory carrying a compass, a project a directory under `projects/`, a plan a file under `plans/` — and never from a maintained index table. */
function discoverCatalogLocations(context: StoreContext, roots: readonly CatalogCompletenessRoot[]): DiscoveredLocation[] {
  const locations: DiscoveredLocation[] = [];
  for (const rootKind of roots) {
    // The catalog domain's own root resolver: registered `relative_path`s and
    // this proposal must be resolved by the same rule, or a complete catalog
    // would look incomplete.
    const dir = catalogRootDir(context, rootKind);
    switch (rootKind) {
      case "iterations": {
        for (const id of listChildDirectories(dir)) {
          if (existsSync(join(dir, id, COMPASS_FILE))) {
            locations.push({ rootKind, kind: "iteration", id, relativePath: `${id}/${COMPASS_FILE}` });
          }
        }
        break;
      }
      case "projects": {
        for (const id of listChildDirectories(dir)) {
          locations.push({ rootKind, kind: "project", id, relativePath: id });
        }
        break;
      }
      case "plans": {
        for (const relativePath of listDocumentBodies(dir)) {
          locations.push({
            rootKind,
            kind: "plan",
            id: relativePath.replace(/\.md$/, ""),
            relativePath,
          });
        }
        break;
      }
      case "knowledge":
      case "specs": {
        for (const relativePath of listDocumentBodies(dir)) {
          locations.push({ rootKind, kind: "document", id: relativePath, relativePath });
        }
        break;
      }
    }
  }
  return locations;
}

const GAP_CODE: Record<CatalogCompletenessGap["kind"], CatalogCompletenessGap["code"]> = {
  iteration: "catalog.discovery.missing-iteration",
  plan: "catalog.discovery.missing-plan",
  project: "catalog.discovery.missing-project",
  document: "catalog.discovery.missing-document",
};

/**
 * The catalog completeness query (state-projection contract §4): every store
 * location the layout convention proposes must have a catalog row, and a
 * Markdown index table is never the authority for that. `README.md` absence is
 * therefore not a failure — the README is prose, not a register.
 *
 * Refusal discipline (§2/§4): a MISSING database is `store.not-initialized`
 * and a staged one is `store.not-active`; both are reported as violations, so
 * a workspace with no catalog can never be read as an empty-but-complete
 * catalog. Any other store failure (corrupt bytes, unsupported runtime)
 * propagates instead of being flattened into a gap report.
 *
 * Reads only: the rows come from the catalog read path (`listCatalog`) and the
 * proposal side from the filesystem. Registered rows of any lifecycle count as
 * covering their location — an archived/superseded row is a deliberate
 * catalog decision about that location, not an unregistered store.
 */
export async function readCatalogCompleteness(
  context: StoreContext,
  roots: readonly CatalogCompletenessRoot[] = COMPLETENESS_ROOTS,
): Promise<CatalogCompletenessReport> {
  const covered = new Set<CatalogCompletenessRoot>(roots);
  for (const rootKind of covered) {
    if (!COMPLETENESS_ROOTS.includes(rootKind)) {
      throw new Error(`"${String(rootKind)}" is not a covered catalog root (expected ${COMPLETENESS_ROOTS.join(", ")})`);
    }
  }
  const discovered = discoverCatalogLocations(context, [...covered]);
  const registered = new Set<string>();
  /** see packages/engine/src/iteration.ts - The project directory identities backed by an ACTUAL project row. A document registered under the `projects` root - at the directory spelling or at a retained body's path - is not a project registration, so it can neither cover a discovered directory nor hide a missing project row. */
  const registeredProjects = new Set<string>();
  let storeRevision = 0;
  let catalogRevision = 0;
  try {
    const handle = await openStore(context, "read");
    try {
      const authority = readStoreAuthority(handle.db);
      storeRevision = typeof authority.revision === "number" ? authority.revision : 0;
      catalogRevision = typeof authority.catalogRevision === "number" ? authority.catalogRevision : 0;
      // see packages/engine/src/iteration.ts - // note: The row KIND is read with the location: only a project row names a project. The execution catalog
      // holds iteration|plan|document rows; a project's directory identity is read from the collaboration
      // `projects` authority below.
      const rows = handle.db
        .prepare("select kind, root_kind, relative_path from catalog_entities")
        .all() as Array<{ kind?: unknown; root_kind?: unknown; relative_path?: unknown }>;
      for (const row of rows) {
        if (typeof row.root_kind !== "string" || typeof row.relative_path !== "string") continue;
        if (!covered.has(row.root_kind as CatalogCompletenessRoot)) continue;
        registered.add(`${row.root_kind}\u0000${row.relative_path}`);
        // see packages/engine/src/iteration.ts - // invariant: A PROJECT row registered at the retired `roadmap.md` marker names the same project as
        // its directory, so the directory it names reads as registered. Only a project row can say this:
        // the set below is what the project gap check consults, and nothing else writes to it.
        if (row.kind === "project" && row.root_kind === "projects") {
          registeredProjects.add(projectLocationIdentity(row.relative_path));
        }
      }
    } finally {
      handle.close();
    }
  } catch (error) {
    if (
      error instanceof StoreError &&
      (error.code === "store.not-initialized" ||
        error.code === "store.not-active" ||
        error.code === "collaboration.not-initialized" ||
        error.code === "collaboration.not-active")
    ) {
      return completenessRefusal(error.code, error.message, discovered.length, storeRevision, catalogRevision);
    }
    throw error;
  }

  if (covered.has("projects")) {
    // Project identity is collaboration authority: the lane's `projects` table
    // in local/mirror mode, the admitted provider selection under remote.
    try {
      const location = resolveCollaborationLocation(context);
      if (location.mode === "remote") {
        // Count the BOUND selection's project identities, not on-disk
        // directories: `readProjectIdentity` proves the active binding still
        // matches the selector commit/generation, so every selected project is
        // registered even without a local directory. Discovered directories
        // remain the gap-detection input below.
        for (const project of location.selection?.projects ?? []) {
          if ((await readProjectIdentity(context, project.localProjectId)) === null) continue;
          registered.add(`projects\u0000${project.localProjectId}`);
          registeredProjects.add(projectLocationIdentity(project.localProjectId));
        }
      } else {
        const lane = await openCollaborationStore(context, "read");
        try {
          const rows = lane.db.prepare("select relative_path from projects").all() as Array<{
            relative_path: unknown;
          }>;
          for (const row of rows) {
            if (typeof row.relative_path !== "string") continue;
            registered.add(`projects\u0000${row.relative_path}`);
            registeredProjects.add(projectLocationIdentity(row.relative_path));
          }
        } finally {
          lane.close();
        }
      }
    } catch (error) {
      if (error instanceof StoreError && (error.code === "collaboration.not-initialized" || error.code === "collaboration.not-active")) {
        return completenessRefusal(error.code, error.message, discovered.length, storeRevision, catalogRevision);
      }
      throw error;
    }
  }

  const gaps: CatalogCompletenessGap[] = [];
  for (const location of discovered) {
    // see packages/engine/src/iteration.ts - // note: A discovered project location is covered only by a project row naming it - directly, or
    // through the retired marker alias. A document at the same path is not that row.
    if (location.rootKind === "projects") {
      if (registeredProjects.has(location.relativePath)) continue;
    } else if (registered.has(`${location.rootKind}\u0000${location.relativePath}`)) {
      continue;
    }
    const code = GAP_CODE[location.kind];
    gaps.push({
      rootKind: location.rootKind,
      kind: location.kind,
      relativePath: location.relativePath,
      id: location.id,
      code,
      message:
        `${location.rootKind}/${location.relativePath} exists but has no catalog row \u2014 ` +
        `register it through the catalog domain boundary (e.g. \`mstar catalog import\` after a reviewed \`mstar catalog discover\`)`,
    });
  }
  const violations = gaps.map((gap) =>
    violation("high", gap.code, gap.message, "run `mstar catalog discover` and import the reviewed mapping"),
  );
  return {
    ok: gaps.length === 0,
    discovered: discovered.length,
    registered: registered.size,
    gaps,
    violations,
    storeRevision,
    catalogRevision,
  };
}

/** A refusal-shaped report (never `ok`, never an empty catalog). */
function completenessRefusal(
  code: string,
  message: string,
  discovered: number,
  storeRevision: number,
  catalogRevision: number,
): CatalogCompletenessReport {
  return {
    ok: false,
    discovered,
    registered: 0,
    gaps: [],
    violations: [violation("high", code, message, "run `mstar store init` (or the staged migration) and retry")],
    storeRevision,
    catalogRevision,
  };
}

/** The gate shape of `readCatalogCompleteness` for host hooks and CLI checks. */
export async function assertCatalogCompleteness(
  context: StoreContext,
  roots: readonly CatalogCompletenessRoot[] = COMPLETENESS_ROOTS,
): Promise<GateResult> {
  const report = await readCatalogCompleteness(context, roots);
  return { ok: report.ok, violations: report.violations };
}

/**
 * Parse the YAML frontmatter of a delivery-compass.md into a flat doc.
 *
 * The compass frontmatter is a flat YAML subset (scalar keys plus one
 * `plans:` list-of-scalars — see `skills/mstar-iteration/references/
 * iteration-compass-template.md` Fields guide); `validateCompassFrontmatter`
 * validates the parsed doc. The engine deliberately has no YAML dependency,
 * so this hand-rolled flat-subset parser lives here — the single shared
 * parser used by the CLI and the compass validator (no fork). Path wrapper
 * over `parseCompassFrontmatterText`.
 *
 * Throws with the file path on structural errors (no fence / unterminated
 * fence / unsupported line) so callers can fail with a precise message.
 */
export function parseCompassFrontmatter(filePath: string): Record<string, unknown> {
  return parseCompassFrontmatterText(readFileSync(filePath, "utf8"), filePath);
}

/**
 * Parse flat-subset YAML frontmatter from raw file content — the single
 * shared parser core behind `parseCompassFrontmatter` (path wrapper).
 * The structural parse delegates to `parseDocumentFrontmatterEntries` in
 * the flat profile — one pass, no line rescan, and that profile already
 * carries the compass scalar contract: values are the decoded declaration
 * text (one boundary quote pair strips, a double-quoted scalar
 * JSON-escape-decodes) and are never typed `true` / numbers / `null`.
 */
export function parseCompassFrontmatterText(content: string, filePath: string): Record<string, unknown> {
  const lines = content.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") {
    throw new Error(`no YAML frontmatter fence in ${filePath} (expected first line "---")`);
  }
  const end = lines.indexOf("---", 1);
  if (end === -1) {
    throw new Error(`unterminated YAML frontmatter in ${filePath} (no closing "---")`);
  }
  const frontmatter = lines.slice(1, end).join("\n");
  // One structural pass in the shared reader under the flat compass
  // profile: nested maps and block scalars refuse with the file and line,
  // and every entry carries its original scalar text, so nothing is
  // rescanned here.
  // see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
  const entries = parseDocumentFrontmatterEntries(frontmatter, filePath, "flat");
  const doc: Record<string, unknown> = {};
  // Every projected key lands as an own data property: a plain assignment
  // for the accepted key `__proto__` would invoke the inherited prototype
  // setter, dropping the value and repointing the prototype instead.
  // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
  for (const [key, entry] of entries) {
    // A bare `key:` with no children is null in the compass contract; a list
    // (bare key with `- item` children, flow array, or block list) projects
    // its items; every other scalar is the value the flat profile decoded.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    const bare = entry.kind !== "list" && entry.rawText === "";
    setOwn(doc, key, bare ? null : entry.value);
  }
  return doc;
}
