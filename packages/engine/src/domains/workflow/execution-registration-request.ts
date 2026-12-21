import { readFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import type { ValidationResult } from "../../kernel/core.js";
import { CoordinationError, isPlainObject } from "../../kernel/coordination-primitives.js";
import { assertSafePathComponent, canonicalizeNearestExisting } from "../../kernel/path.js";
import { parseCompassFrontmatter, validateCompassFrontmatter } from "./iteration.js";
import { canonicalRegisteredPlanPath, resolveRegisteredPlanFile } from "./plan-path.js";
import { planQualityBar } from "../../kernel/plan-quality.js";
import type { StoreContext } from "../../kernel/store-db.js";
import { validateWorkflowEntry, type WorkflowEntry } from "./status.js";
import {
  assertDeliveryRegistrationCoherence,
  canonicalIterationCompassRef,
  iterationWorkflowSnapshot,
  planWorkflowSnapshot,
  type RegisterIterationWorkflowOptions,
  type RegisterPlanWorkflowOptions,
  type WorkflowDeliveryKind,
  type WorkflowSnapshot,
} from "./workflow.js";

/** The workflow kinds a producer registers. */
export type RegistrationKind = "plan" | "iteration";

/**
 * The workflow intent accepted by the registration composer: plan and iteration
 * each carry their workflow id and producer options.
 */
export type RegistrationWorkflow =
  | { kind: "plan"; workflowId: string; options: RegisterPlanWorkflowOptions }
  | { kind: "iteration"; workflowId: string; options: RegisterIterationWorkflowOptions };

/**
 * One execution registration: the actor attributed to every written row, the
 * workflow intent, and the replay id that is stable across retries.
 */
export type RegistrationRequest = {
  operationId: string;
  actor: string;
  workflow: RegistrationWorkflow;
};

/** What a completed registration reports: its replay address and the lifecycle it created. */
export type RegistrationReceipt = {
  operationId: string;
  workflowId: string;
};

function invalid(detail: string): never {
  throw new CoordinationError("coordination.invalid-input", detail);
}

function requireText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") invalid(`${field} must be a non-empty string`);
  return (value as string).trim();
}

function requireAbsoluteDir(value: unknown, field: string): string {
  const text = requireText(value, field);
  if (!text.startsWith("/") && !/^[A-Za-z]:[\\/]/.test(text)) {
    invalid(`${field} must be an absolute path (the canonical harness directory)`);
  }
  return text;
}

function assertDeliveryRegistrationFor(options: Record<string, unknown>, at: string): void {
  const deliveryKind = options.deliveryKind;
  if (typeof deliveryKind !== "string" || (deliveryKind !== "development" && deliveryKind !== "verification/report-only")) {
    invalid(`${at}.options.deliveryKind must be development | verification/report-only \u2014 got ${JSON.stringify(deliveryKind)}`);
  }
  try {
    assertDeliveryRegistrationCoherence(deliveryKind as WorkflowDeliveryKind, options, "workflow registration");
  } catch (error) {
    invalid(`${at}.options: ${(error as Error).message}`);
  }
  if (options.coordinator !== undefined) {
    if (!isPlainObject(options.coordinator)) invalid(`${at}.options.coordinator must be { session_id, session_file }`);
    requireText((options.coordinator as Record<string, unknown>).session_id, `${at}.options.coordinator.session_id`);
    requireText((options.coordinator as Record<string, unknown>).session_file, `${at}.options.coordinator.session_file`);
  }
  if (options.startedAt !== undefined) requireText(options.startedAt, `${at}.options.startedAt`);
}

/**
 * Shape gate over one reviewed request before registration commits it. It
 * validates every non-pointer field (actor, workflow shape) while leaving the
 * caller's pointer spelling untouched: the replay identity built on top of it
 * is `canonicalRegistrationIdentity`.
 */
export function validateRegistrationRequest(request: unknown): RegistrationRequest {
  if (!isPlainObject(request)) invalid("an execution registration request object is required");
  const operationId = requireText(request.operationId, "request.operationId");
  const actor = requireText(request.actor, "request.actor");
  const workflow = request.workflow;
  if (!isPlainObject(workflow)) invalid("request.workflow is required (kind + workflow options)");

  let validated: RegistrationWorkflow;
  switch (workflow.kind) {
    case "plan": {
      const options = workflow.options;
      if (!isPlainObject(options)) invalid("request.workflow.options (RegisterPlanWorkflowOptions) is required");
      requireAbsoluteDir(options.harnessDir, "request.workflow.options.harnessDir");
      if (!isPlainObject(options.plan)) invalid("request.workflow.options.plan is required (the selected plan document)");
      requireText((options.plan as Record<string, unknown>).file, "request.workflow.options.plan.file");
      for (const field of ["id", "title"] as const) {
        const value = (options.plan as Record<string, unknown>)[field];
        if (value !== undefined) requireText(value, `request.workflow.options.plan.${field}`);
      }
      assertDeliveryRegistrationFor(options, "request.workflow");
      validated = { kind: "plan", workflowId: requireText(workflow.workflowId, "request.workflow.workflowId"), options: options as unknown as RegisterPlanWorkflowOptions };
      break;
    }
    case "iteration": {
      const options = workflow.options;
      if (!isPlainObject(options)) invalid("request.workflow.options (RegisterIterationWorkflowOptions) is required");
      requireAbsoluteDir(options.harnessDir, "request.workflow.options.harnessDir");
      requireText(options.compassRef, "request.workflow.options.compassRef");
      if (!isPlainObject(options.branch)) invalid("request.workflow.options.branch is required (base, target)");
      for (const anchor of ["base", "target"] as const) {
        requireText((options.branch as Record<string, unknown>)[anchor], `request.workflow.options.branch.${anchor}`);
      }
      const rows = options.rows;
      if (!Array.isArray(rows) || rows.length === 0) {
        invalid("request.workflow.options.rows must be a non-empty array of { id, title, file }");
      }
      const seenRows = new Set<string>();
      for (const [index, row] of rows.entries()) {
        if (!isPlainObject(row)) invalid(`request.workflow.options.rows[${index}] must be an object`);
        for (const field of ["id", "title", "file"] as const) {
          requireText((row as Record<string, unknown>)[field], `request.workflow.options.rows[${index}].${field}`);
        }
        const rowId = (row as Record<string, unknown>).id as string;
        if (seenRows.has(rowId)) invalid(`request.workflow.options.rows repeats the plan row id ${JSON.stringify(rowId)}`);
        seenRows.add(rowId);
        if ("status" in row) {
          invalid(
            `request.workflow.options.rows[${index}] supplies a status \u2014 rows are always registered Todo; ` +
              "a state transition is requested through the lifecycle seams, never at registration",
          );
        }
      }
      validated = {
        kind: "iteration",
        workflowId: requireText(workflow.workflowId, "request.workflow.workflowId"),
        options: options as unknown as RegisterIterationWorkflowOptions,
      };
      break;
    }
    default:
      invalid(`request.workflow.kind must be one of plan | iteration \u2014 got ${JSON.stringify(workflow.kind)}`);
  }

  return { operationId, actor, workflow: validated };
}

function normalizeIterationRowFiles(workflow: RegistrationWorkflow): RegistrationWorkflow {
  if (!isPlainObject(workflow) || workflow.kind !== "iteration") return workflow;
  const options: unknown = workflow.options;
  if (!isPlainObject(options)) return workflow;
  const rows = options.rows;
  const harnessDir = options.harnessDir;
  if (!Array.isArray(rows) || typeof harnessDir !== "string" || !isAbsolute(harnessDir)) return workflow;
  let changed = false;
  const resolvedRows = rows.map((row) => {
    if (!isPlainObject(row)) return row;
    const id = row.id;
    const file = row.file;
    if (typeof id !== "string" || id.trim() === "" || typeof file !== "string" || file.trim() === "") return row;
    const planPath = canonicalRegisteredPlanPath({ harnessRoot: harnessDir, planId: id, file }).planPath;
    if (planPath === file) return row;
    changed = true;
    return { ...row, file: planPath };
  });
  if (!changed) return workflow;
  return { ...workflow, options: { ...options, rows: resolvedRows } } as unknown as RegistrationWorkflow;
}

/**
 * The REGISTRATION IDENTITY form of one request, shared by both producers and
 * their request fingerprints: the pre-change canonical normalization of every
 * field (the iteration plan-row pointers included) with the compass pointer
 * kept in the caller's own spelling.
 *
 * Those are two different facts. The row pointer is canonical so a retry that
 * re-spells the same document keeps the identity the previous release gave it
 * (Greptile, PR #578); the compass spelling is lexical because canonicalizing
 * follows symlinks, and a committed alias whose target was later deleted must
 * still replay instead of conflicting with its own retry (I-000868). Only a
 * NEW registration resolves the compass for the stored pointer and for the
 * containment/document proof.
 */
export function canonicalRegistrationIdentity(request: unknown): RegistrationRequest {
  const validated = validateRegistrationRequest(request);
  if (validated.workflow.kind !== "iteration") return validated;
  const workflow = normalizeIterationRowFiles(validated.workflow);
  return workflow === validated.workflow ? validated : { ...validated, workflow };
}

/**
 * The PROOF-side canonical form: every iteration pointer resolved (plan rows
 * and compass) before the stored snapshot is derived. Inputs are unchanged.
 *
 * Only POINTER facts run here: a spelling, containment or target-identity
 * refusal is decided from the reviewed request alone, so the STORED pointer
 * does not move when the documents later do. The compass resolution follows
 * symlinks, so this form also supplies the LEGACY replay fingerprint (the
 * request the previous release hashed); the live identity keeps the caller's
 * compass spelling (`canonicalRegistrationIdentity`). The documents themselves
 * are proven after the operation replay (`assertRegisteredCompassDocument` /
 * `assertRegisteredPlanDocuments`), so a committed operation id still returns
 * its receipt once they are gone, emptied or rewritten (I-000868, PR #578).
 */
export function normalizeIterationPlanPaths(request: RegistrationRequest): RegistrationRequest {
  if (!isPlainObject(request)) return request;
  const workflow = request.workflow;
  if (!isPlainObject(workflow) || workflow.kind !== "iteration") return request;
  const options: unknown = workflow.options;
  if (!isPlainObject(options)) return request;
  const compassRef = options.compassRef;
  const harnessDir = options.harnessDir;
  if (
    !Array.isArray(options.rows) ||
    typeof harnessDir !== "string" ||
    !isAbsolute(harnessDir) ||
    typeof compassRef !== "string" ||
    compassRef.trim() === ""
  ) return request;
  const normalizedCompassRef = canonicalIterationCompassRef(compassRef, harnessDir, invalid);
  const withRows = normalizeIterationRowFiles(workflow);
  if (normalizedCompassRef === compassRef && withRows === workflow) return request;
  const rows = (withRows.options as Record<string, unknown>).rows;
  return {
    ...request,
    workflow: { ...workflow, options: { ...options, compassRef: normalizedCompassRef, rows } } as unknown as RegistrationWorkflow,
  };
}

function assertReviewedCompassDocument(workflowId: string, harnessDir: string, compassRef: string): void {
  const path = canonicalizeNearestExisting(join(harnessDir, compassRef));
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    invalid(`options.compassRef could not be read as ${path}: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (text.trim() === "") invalid(`options.compassRef names an empty document (${path}); it must be the reviewed delivery compass`);
  let doc: Record<string, unknown>;
  try {
    doc = parseCompassFrontmatter(path);
  } catch (error) {
    invalid(
      `options.compassRef names a document with no readable compass frontmatter (${path}): ` +
        `${error instanceof Error ? error.message : String(error)}`,
    );
  }
  const validation = validateCompassFrontmatter(doc);
  if (!validation.ok) {
    invalid(`options.compassRef names an invalid compass (${path}): ${validation.violations.map((entry) => entry.message).join("; ")}`);
  }
  if (doc.iteration_id !== workflowId) {
    invalid(
      `options.compassRef names the compass of iteration ${JSON.stringify(String(doc.iteration_id))}, not of workflow ` +
        `${workflowId} (${path}); registration records this iteration's own reviewed delivery compass`,
    );
  }
}

/**
 * The reviewed-compass proof of one canonical registration request, run by the
 * producers INSIDE their transaction after the operation replay: a genuinely
 * new registration must name this iteration's own non-empty reviewed compass,
 * while a committed operation id returns its recorded receipt even when the
 * document has since been emptied or rewritten (I-000868).
 */
export function assertRegisteredCompassDocument(workflow: RegistrationWorkflow): void {
  if (workflow.kind !== "iteration") return;
  assertReviewedCompassDocument(workflow.workflowId, workflow.options.harnessDir, workflow.options.compassRef);
}

/**
 * The plan documents of one canonical iteration registration, proven readable,
 * self-declaring and admitted by the shared Goal Contract proof. Run by the
 * producers INSIDE their transaction after the operation replay, next to
 * `assertRegisteredCompassDocument`: a committed operation id returns its
 * recorded receipt even when its documents have since been removed or edited
 * (I-000868), while a NEW registration cannot carry a row the standalone route
 * would refuse. Returns advisory admission warnings collected across rows.
 */
export function assertRegisteredPlanDocuments(workflow: RegistrationWorkflow): ValidationResult[] {
  if (workflow.kind !== "iteration") return [];
  const warnings: ValidationResult[] = [];
  for (const row of workflow.options.rows) {
    const registered = resolveRegisteredPlanFile({ harnessRoot: resolve(workflow.options.harnessDir), planId: row.id, file: row.file });
    warnings.push(...assertPlanAdmission(readFileSync(registered.planPath, "utf8"), `plan row ${JSON.stringify(row.id)}`));
  }
  return warnings;
}

// see packages/engine/src/kernel/plan-quality.ts - keep hard fence/syntax/plan_id errors blocking; downgrade ceremony lints to warnings.
function isHardPlanAdmissionViolation(entry: ValidationResult): boolean {
  if (entry.code === "lint.plan.frontmatter.absent") return true;
  if (entry.code === "lint.plan.frontmatter.missing") {
    return /\bmissing required field plan_id\b/.test(entry.message);
  }
  if (entry.code === "lint.plan.frontmatter.invalid") {
    return /:\s*invalid front matter\b/.test(entry.message) || /\binvalid plan_id\b/.test(entry.message);
  }
  return false;
}

/**
 * The one plan-admission proof both producers run for a genuinely new
 * registration, after the operation replay and before any write: hard
 * structural/parse/identity violations refuse with `details.violations`, while
 * non-parse/ceremony `lint.plan.*` and `lint.plan-quality.*` findings return
 * as advisory warnings so callers can surface them in `recovery.warnings[]`.
 */
export function assertPlanAdmission(planText: string, source: string): ValidationResult[] {
  const verdict = planQualityBar(planText);
  if (verdict.ok) return [];
  const blocking = verdict.violations.filter((entry) => isHardPlanAdmissionViolation(entry));
  const warnings = verdict.violations.filter((entry) => !isHardPlanAdmissionViolation(entry));
  if (blocking.length === 0) return warnings;
  throw new CoordinationError(
    "coordination.invalid-input",
    `plan admission refused at ${source}: ` +
      blocking
        .map((entry) => `[${entry.code}] ${entry.message}${entry.fix === undefined ? "" : ` (fix: ${entry.fix})`}`)
        .join("; "),
    { violations: blocking, ...(warnings.length === 0 ? {} : { warnings }) },
  );
}

/** The pure derivation of one registration: its identity, snapshot and harness root. */
export type RegistrationPlan = {
  kind: RegistrationKind;
  workflowId: string;
  harnessDir: string;
  snapshot: WorkflowSnapshot;
  request: RegistrationRequest;
};

/**
 * Validate and canonicalize one shipped workflow request and derive its
 * in-memory snapshot. This pure derivation leaves the ACTIVE registration
 * composer to commit the result.
 */
export function resolveRegistrationPlan(context: StoreContext, request: unknown): RegistrationPlan {
  const validated = validateRegistrationRequest(normalizeIterationPlanPaths(request as RegistrationRequest));
  const workflow = validated.workflow;
  const harnessDir = resolve(workflow.options.harnessDir);
  if (resolve(context.harnessDir) !== harnessDir) {
    invalid(
      `the store context harness dir (${resolve(context.harnessDir)}) and the producer's harnessDir (${harnessDir}) must be the same root: ` +
        "one execution registration, one harness root",
    );
  }
  const workflowId = workflow.workflowId;
  assertSafePathComponent(workflowId, "workflow id");
  const startedAt = workflow.options.startedAt ?? new Date().toISOString();
  const snapshot =
    workflow.kind === "plan"
      ? planWorkflowSnapshot(workflowId, workflow.options, startedAt)
      : iterationWorkflowSnapshot(workflowId, workflow.options, startedAt);
  return { kind: workflow.kind, workflowId, harnessDir, snapshot, request: validated };
}

/**
 * The root `WorkflowEntry` this ACTIVE transaction derives from its in-memory
 * snapshot. It is validated before creation and never writes a file.
 */
export function workflowEntryOf(plan: RegistrationPlan, snapshot: WorkflowSnapshot): WorkflowEntry {
  const entry: WorkflowEntry = {
    id: plan.workflowId,
    type: snapshot.type,
    started_at: snapshot.started_at,
    dir: `workflows/${plan.workflowId}`,
  };
  const gate = validateWorkflowEntry(entry);
  if (!gate.ok) {
    invalid(`refusing to register invalid workflow entry: ${gate.violations.map((v) => v.message).join("; ")}`);
  }
  return entry;
}
