/** see skills/mstar-harness-core/SKILL.md
 * Engine workflow module - v3 workflow snapshot schema
 * (`workflows/<id>/snapshot.json`), lifecycle status enum, validator, and the
 * integration merge mutex shape. The former whole-rewrite file writer is
 * deleted with the file execution route: these documents are read-only
 * migration sources / retained history.
 *
 * Spec sources (each export cites the plan/brief section it enforces):
 * - Snapshot schema (final): `schema_version: 1` (snapshot-own field;
 *   `version` stays the root-file
 *   discriminator), `id` (= plan id or iteration id), `type: "plan" |
 *   "iteration"`, `status` lifecycle enum (terminal set =
 *   `completed|failed|stopped`; `running|paused` are the active root-listed
 *   states), `started_at` / `ended_at?` (required at terminal) / `updated_at`,
 *   `phase?` (free-form phase-machine label), `plans[]` (legacy PlanRow shape
 *   verbatim - unknown row fields preserved, never re-bucketed),
 *   `execution_policy?` (first-class; keys accepted-but-opaque this
 *   iteration), `integration_merge_lease?` (top-level; the v1 root-`metadata`
 *   home is gone), `branch?` / `integration_worktree_path?` (iteration
 *   anchors - the canonical checkout field; the v1 `control_worktree_path`
 *   key survives only as a read alias in `readWorkflowSnapshot`),
 *   `legacy_metadata?` (catch-all for unmapped v1 root-metadata keys),
 *   `compass_ref?` (relative pointer to the iteration delivery compass).
 * - Mutex shape: `validateIntegrationMergeLease` (this module).
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve, sep } from "node:path";
import { type GateResult, type Severity, type ValidationResult } from "../../kernel/core.js";
import {
  WORKFLOW_SNAPSHOT_PAYLOAD_SCHEMA,
  isPlainObject,
  validateRowCoordination,
  validateSnapshotCoordination,
} from "../../kernel/coordination-primitives.js";
import { canonicalizeNearestExisting, resolvePlanDir } from "../../kernel/path.js";
import { canonicalRegisteredPlanPath, resolveRegisteredPlanFile } from "./plan-path.js";
import {
  CLOSE_PHASE,
  EXECUTE_PHASE,
  LEGACY_WORKTREE_PATH_CODE,
  PREPARE_PHASE,
  WORKFLOW_COMPOUND_OUTCOMES,
  WORKFLOW_DELIVERY_KINDS,
  WORKFLOW_LIFECYCLE_STATUSES,
  WORKFLOW_LIFECYCLE_TYPES,
  WORKFLOW_OPERATION_CHECKOUT_PURPOSES,
  WORKFLOW_OPERATION_CHECKOUT_STATES,
  WORKFLOW_SNAPSHOT_FILE,
  WORKFLOW_TERMINAL_STATUSES,
  assertDeliveryRegistrationCoherence,
  deliveryBranchOf,
  deriveLifecyclePhase,
  isStandaloneDevelopmentWorkflow,
  isStandaloneReportOnlyWorkflow,
  rowValidationRoute,
  stableJson,
  validateIntegrationMergeLease,
  validatePlanRow,
  type DeliveryRegistrationEvidence,
  type IntegrationMergeLease,
  type LifecyclePhaseDerivation,
  type PlanRow,
  type WorkflowBranchAnchors,
  type WorkflowCompoundOutcome,
  type WorkflowDeliveryCloseInput,
  type WorkflowDeliveryEvidence,
  type WorkflowDeliveryKind,
  type WorkflowExecutionPolicy,
  type WorkflowLifecycleStatus,
  type WorkflowLifecycleType,
  type WorkflowSnapshot,
} from "../../kernel/contracts.js";

export {
  CLOSE_PHASE,
  EXECUTE_PHASE,
  LEGACY_WORKTREE_PATH_CODE,
  PREPARE_PHASE,
  WORKFLOW_COMPOUND_OUTCOMES,
  WORKFLOW_DELIVERY_KINDS,
  WORKFLOW_LIFECYCLE_STATUSES,
  WORKFLOW_LIFECYCLE_TYPES,
  WORKFLOW_OPERATION_CHECKOUT_PURPOSES,
  WORKFLOW_OPERATION_CHECKOUT_STATES,
  WORKFLOW_SNAPSHOT_FILE,
  WORKFLOW_SNAPSHOT_PAYLOAD_SCHEMA,
  WORKFLOW_TERMINAL_STATUSES,
  assertDeliveryRegistrationCoherence,
  deliveryBranchOf,
  deriveLifecyclePhase,
  isStandaloneDevelopmentWorkflow,
  isStandaloneReportOnlyWorkflow,
  rowValidationRoute,
  stableJson,
  validateIntegrationMergeLease,
  type DeliveryRegistrationEvidence,
  type IntegrationMergeLease,
  type LifecyclePhaseDerivation,
  type WorkflowBranchAnchors,
  type WorkflowCompoundOutcome,
  type WorkflowDeliveryCloseInput,
  type WorkflowDeliveryEvidence,
  type WorkflowDeliveryKind,
  type WorkflowExecutionPolicy,
  type WorkflowLifecycleStatus,
  type WorkflowLifecycleType,
  type WorkflowSnapshot,
};

function violation(severity: Severity, code: string, message: string, fix?: string): ValidationResult {
  return { ok: false, severity, code, message, fix };
}

function validateNonEmptyString(
  violations: ValidationResult[],
  value: unknown,
  field: string,
  missingCode: string,
  invalidCode: string,
): void {
  if (value === undefined) {
    violations.push(violation("high", missingCode, `missing required field: ${field}`));
  } else if (typeof value !== "string" || value.trim() === "") {
    violations.push(violation("medium", invalidCode, `${field} must be a non-empty string`));
  }
}

function validateWorktreePathValue(violations: ValidationResult[], value: unknown, field: string): void {
  if (typeof value !== "string" || value.trim() === "" || !isAbsolute(value)) {
    violations.push(
      violation(
        "high",
        "workflow.snapshot.invalid-delivery-worktree-path",
        `${field} must be a non-empty absolute path \u2014 got ${JSON.stringify(value)}`,
        "record the absolute delivery worktree path (delivery_worktree_path)",
      ),
    );
  }
}

const OPERATION_CHECKOUT_KEYS = [
  "path",
  "purpose",
  "state",
  "head",
  "branch",
  "reason",
  "recorded_at",
  "released_at",
] as const;

/** see docs/specs/architecture/store-authority.md - a path may appear once because the path IS the claim a reader trusts. */
function validateOperationCheckouts(value: unknown): GateResult {
  const violations: ValidationResult[] = [];
  if (!Array.isArray(value)) {
    return {
      ok: false,
      violations: [
        violation(
          "medium",
          "workflow.snapshot.invalid-operation-checkouts",
          "operation_checkouts must be an array of recorded operation checkouts",
        ),
      ],
    };
  }
  const seen = new Map<string, string>();
  value.forEach((entry, index) => {
    const field = `operation_checkouts[${String(index)}]`;
    if (!isPlainObject(entry)) {
      violations.push(violation("medium", "workflow.snapshot.invalid-operation-checkout", `${field} must be an object`));
      return;
    }
    const extra = Object.keys(entry).filter((key) => !(OPERATION_CHECKOUT_KEYS as readonly string[]).includes(key));
    if (extra.length > 0) {
      violations.push(
        violation(
          "medium",
          "workflow.snapshot.invalid-operation-checkout",
          `${field} carries unexpected keys: ${extra.join(", ")} (allowed: ${OPERATION_CHECKOUT_KEYS.join(", ")})`,
        ),
      );
    }
    if (typeof entry.path !== "string" || entry.path.trim() === "" || !isAbsolute(entry.path)) {
      violations.push(
        violation(
          "medium",
          "workflow.snapshot.invalid-operation-checkout",
          `${field}.path must be a non-empty absolute checkout path \u2014 got ${JSON.stringify(entry.path)}`,
        ),
      );
    } else {
      const canonical = canonicalizeNearestExisting(entry.path);
      const owner = seen.get(canonical);
      if (owner !== undefined) {
        violations.push(
          violation(
            "high",
            "workflow.snapshot.invalid-operation-checkout",
            `${field}.path resolves to ${canonical}, already claimed by ${owner} \u2014 one physical checkout has one record`,
          ),
        );
      } else {
        seen.set(canonical, field);
      }
    }
    if (!(WORKFLOW_OPERATION_CHECKOUT_PURPOSES as readonly unknown[]).includes(entry.purpose)) {
      violations.push(
        violation(
          "medium",
          "workflow.snapshot.invalid-operation-checkout",
          `${field}.purpose must be one of ${WORKFLOW_OPERATION_CHECKOUT_PURPOSES.join(" | ")} \u2014 got ${JSON.stringify(entry.purpose)}`,
        ),
      );
    }
    const stateRecorded = (WORKFLOW_OPERATION_CHECKOUT_STATES as readonly unknown[]).includes(entry.state);
    if (!stateRecorded) {
      violations.push(
        violation(
          "medium",
          "workflow.snapshot.invalid-operation-checkout",
          `${field}.state must be one of ${WORKFLOW_OPERATION_CHECKOUT_STATES.join(" | ")} \u2014 got ${JSON.stringify(entry.state)}`,
        ),
      );
    }
    for (const member of ["head", "reason", "recorded_at"] as const) {
      if (typeof entry[member] !== "string" || entry[member].trim() === "") {
        violations.push(
          violation("medium", "workflow.snapshot.invalid-operation-checkout", `${field}.${member} must be a non-empty string`),
        );
      }
    }
    if (entry.branch !== null && (typeof entry.branch !== "string" || entry.branch.trim() === "")) {
      violations.push(
        violation("medium", "workflow.snapshot.invalid-operation-checkout", `${field}.branch must be a branch name or null (detached)`),
      );
    }
    if (entry.state === "released" && entry.released_at === undefined) {
      violations.push(
        violation("high", "workflow.snapshot.invalid-operation-checkout", `${field} is released but carries no released_at`),
      );
    }
    if (entry.state === "active" && entry.released_at !== undefined) {
      violations.push(
        violation("high", "workflow.snapshot.invalid-operation-checkout", `${field} is active but carries released_at`),
      );
    }
    if (entry.released_at !== undefined && (typeof entry.released_at !== "string" || entry.released_at.trim() === "")) {
      violations.push(
        violation("medium", "workflow.snapshot.invalid-operation-checkout", `${field}.released_at must be a non-empty string`),
      );
    }
  });
  return { ok: violations.length === 0, violations };
}

/** see skills/mstar-harness-core/SKILL.md - A full Git object id as the delivery evidence records it: lowercase hex, 40 or 64 characters. */
const DELIVERY_COMMIT_RE = /^[0-9a-f]{40}(?:[0-9a-f]{24})?$/;

/**
 * Validate the optional `delivery` block (contract §3/§4c/§4f): known
 * members only, `compound` an exact-key object of non-empty strings,
 * `merge` a `{commit}` object carrying a full lowercase 40/64-hex Git object id,
 * or `{commits}` listing two or more DISTINCT landings in landing order
 * (the member is optional, an empty one is not), the compound outcome inside
 * the recorded enum, and `skipped` carrying its mandatory reason. Structural
 * validation only - WHICH members the declared delivery kind requires is the
 * consultation's rule (`consultDeliveryEvidence`), so a partially filled block
 * stays writable while it is being collected.
 *
 * Exported (pure, read-only) for the ACTIVE transport's workflow-level `delivery`
 * transition. The transport applies this shared structural rule before recording
 * evidence, preventing the accepted evidence shape from drifting.
 *
 * `mode` separates the two readers of one rule. `record` (the default) is every
 * write: a one-entry `commits` list and a repeated entry are refused there,
 * because both take the weaker per-path proof where `merge.commit` applies the
 * patch-id comparison. `stored` is the snapshot read: a header an earlier
 * release wrote with such a list is history, so refusing it would lock the
 * operator out of the workflow that records the repair — the read keeps every
 * other defect (unknown members, a wrong type, an empty list, a malformed entry)
 * and leaves the list cardinality to `mstar workflow evidence`.
 */
export function deliveryEvidenceViolations(
  value: unknown,
  what: string,
  mode: "record" | "stored" = "record",
): ValidationResult[] {
  const violations: ValidationResult[] = [];
  const invalid = (message: string): void => {
    violations.push(violation("medium", "workflow.snapshot.invalid-delivery-evidence", `${what}: ${message}`));
  };
  if (!isPlainObject(value)) {
    invalid("must be an object");
    return violations;
  }
  const members = ["compound", "merge", "head_ref", "base_sha", "head_sha", "delivery_close"] as const;
  const unknownMembers = Object.keys(value).filter((key) => !(members as readonly string[]).includes(key));
  if (unknownMembers.length > 0) invalid(`unknown member(s) ${unknownMembers.join(", ")} \u2014 expected ${members.join(" | ")}`);

  const headRef = value.head_ref;
  if (headRef !== undefined && (typeof headRef !== "string" || headRef.trim() === "")) {
    invalid("head_ref must be a non-empty string naming the delivery head ref (an iteration's latest layer ref)");
  }
  for (const member of ["base_sha", "head_sha"] as const) {
    const commit = value[member];
    if (commit !== undefined && (typeof commit !== "string" || !DELIVERY_COMMIT_RE.test(commit))) {
      invalid(`${member} must be a full lowercase 40- or 64-hex Git object id`);
    }
  }
  const close = value.delivery_close;
  if (close !== undefined) {
    if (!isPlainObject(close)) invalid("delivery_close must be an object");
    else {
      const unknown = Object.keys(close).filter((key) => !["base_sha", "result_sha", "layer_ref"].includes(key));
      if (unknown.length > 0) invalid(`delivery_close has unknown key(s) ${unknown.join(", ")} \u2014 expected base_sha | result_sha | layer_ref`);
      for (const member of ["base_sha", "result_sha"] as const) {
        if (typeof close[member] !== "string" || !DELIVERY_COMMIT_RE.test(close[member])) invalid(`delivery_close.${member} must be a full lowercase 40- or 64-hex Git object id`);
      }
      if (typeof close.layer_ref !== "string" || close.layer_ref.trim() === "") invalid("delivery_close.layer_ref must be a non-empty string naming the workflow layer ref");
    }
  }


  const compound = value.compound;
  if (compound !== undefined) {
    if (!isPlainObject(compound)) invalid("compound must be an object");
    else {
      const unknown = Object.keys(compound).filter((key) => key !== "outcome" && key !== "reason");
      if (unknown.length > 0) invalid(`compound has unknown key(s) ${unknown.join(", ")}`);
      if (typeof compound.outcome !== "string" || !(WORKFLOW_COMPOUND_OUTCOMES as readonly string[]).includes(compound.outcome)) {
        invalid(`compound.outcome must be one of ${WORKFLOW_COMPOUND_OUTCOMES.join(" | ")} \u2014 got ${JSON.stringify(compound.outcome)}`);
      } else if (compound.outcome === "skipped" && (typeof compound.reason !== "string" || compound.reason.trim() === "")) {
        invalid("compound reason is required when the disposition outcome is 'skipped' (contract \u00a74c)");
      } else if (compound.reason !== undefined && (typeof compound.reason !== "string" || compound.reason.trim() === "")) {
        invalid("compound.reason must be a non-empty string when given");
      }
    }
  }

  const merge = value.merge;
  if (merge !== undefined) {
    if (!isPlainObject(merge)) invalid("merge must be an object");
    else {
      const unknown = Object.keys(merge).filter((key) => key !== "commit" && key !== "commits");
      const recordsCommit = merge.commit !== undefined;
      const recordsCommits = merge.commits !== undefined;
      if (unknown.length > 0) invalid(`merge has unknown key(s) ${unknown.join(", ")} \u2014 expected commit | commits`);
      else if (recordsCommit && recordsCommits) {
        invalid(
          "merge records either commit (one provider commit carrying the whole delivery) or commits (several, in landing order) \u2014 not both; record the several form when the delivery landed as more than one squash",
        );
      }
      // see skills/mstar-harness-core/SKILL.md - The member records at least one fact; an empty block is not evidence.
      else if (!recordsCommit && !recordsCommits) {
        invalid(
          "merge must record its commit \u2014 an empty merge carries no fact; record merge.commit for one commit, merge.commits for several in landing order, or omit the member when the delivery branch tip is contained in the registered target",
        );
      } else if (recordsCommit) {
        if (typeof merge.commit !== "string" || !DELIVERY_COMMIT_RE.test(merge.commit)) {
          invalid(`merge.commit must be a full lowercase 40- or 64-hex Git object id \u2014 got ${JSON.stringify(merge.commit)}`);
        }
      } else if (!Array.isArray(merge.commits)) {
        invalid("merge.commits must be an array of full lowercase 40- or 64-hex Git object ids, in landing order");
      } else {
        if (merge.commits.length === 0) {
          invalid("merge.commits must record at least one commit \u2014 omit the member when the delivery branch tip is contained in the registered target");
        } else if (mode === "record" && merge.commits.length === 1) {
          // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — one landing is the
          // single-commit form's job: its patch-id comparison refuses a landing that carries extra content, while a
          // one-entry list only checks the paths the delivery changed.
          invalid(
            "merge.commits must record at least two landings \u2014 for one landing record merge.commit, whose patch-id comparison proves the whole delivery diff; keep the several form for a delivery that landed as more than one squash",
          );
        } else if (mode === "record") {
          // see skills/mstar-artifacts/references/plan-workflow-lifecycle-contract.md §4f — the several form is the
          // aggregate of landings that are each a different commit: the same commit listed twice records ONE landing,
          // which the list then proves by the weaker path rule instead of merge.commit's patch-id comparison.
          const firstSeen = new Map<string, number>();
          const repeats: string[] = [];
          merge.commits.forEach((commit: unknown, index: number) => {
            if (typeof commit !== "string") return;
            const seenAt = firstSeen.get(commit);
            if (seenAt === undefined) firstSeen.set(commit, index);
            else repeats.push(`merge.commits[${index}] repeats merge.commits[${seenAt}] (${commit})`);
          });
          if (repeats.length > 0) {
            invalid(
              `${repeats.join("; ")} \u2014 a repeated entry records one landing, not several, so the list proves nothing the single-commit form does not; record each landing once in landing order, or record the one landing with merge.commit`,
            );
          }
        }
        // see packages/cli/AGENTS.md (aggregated validation) — every bad entry is named in the SAME
        // response, so an agent correcting a mistyped id never rediscovers the list one refusal at a time.
        merge.commits.forEach((commit: unknown, index: number) => {
          if (typeof commit !== "string" || !DELIVERY_COMMIT_RE.test(commit)) {
            invalid(`merge.commits[${index}] must be a full lowercase 40- or 64-hex Git object id \u2014 got ${JSON.stringify(commit)}`);
          }
        });
      }
    }
  }

  return violations;
}

/** The delivery-evidence members one declared kind records (contract §1/§4c/§4f). */
export function deliveryEvidenceMembers(kind: WorkflowDeliveryKind): readonly string[] {
  return kind === "development" ? ["compound", "merge"] : [];
}

/**
 * The delivery block as a STORED document may carry it. The pre-§4f shape
 * recorded `delivery.pr` and a free-text `merge {provider, evidence}`; the
 * report-only route recorded `delivery.completion`; an intermediate revision
 * recorded the close-owned `delivery.proof`. A stored block is history and is
 * never rewritten, so persisted-state validation reads those retired members
 * as ABSENT instead of refusing the whole snapshot - the same read tolerance
 * the pre-rename `branch.source` spelling gets. The delivery-patch write
 * (`deliveryEvidenceMembers` plus the strict shape rule) refuses them, so no
 * verb records one; a whole-document path - a hand-written file, or a legacy
 * import that carries the header verbatim - may still deliver one, and reading
 * it back is history preservation rather than a repair.
 */
export function storedDeliveryEvidence(value: unknown): unknown {
  if (!isPlainObject(value)) return value;
  const { pr: _legacyPr, completion: _legacyCompletion, proof: _legacyProof, merge, ...members } = value;
  // see skills/mstar-harness-core/SKILL.md - A non-object merge is not the retired spelling: leave it for the shape rule
  // to name instead of silently discarding structured state.
  if (!isPlainObject(merge)) return merge === undefined ? members : { ...members, merge };
  // see skills/mstar-harness-core/SKILL.md - The pre-§4f member was free text (`{provider, evidence}`) and an empty one
  // carries nothing, so both are history without the facts this member records: read them as absent (the member is
  // optional). Every other spelling is kept as stored, because a member holding something the shape rule does not
  // accept (`{hash: ...}`, a non-string `commit`, a non-array `commits`) must be NAMED by that rule, not read as absent.
  const retired = Object.keys(merge).every((key) => key === "provider" || key === "evidence");
  return retired ? members : { ...members, merge };
}

/**
 * Validate a v3 workflow snapshot:
 * enum/type/id checks, `schema_version: 1`, required timestamps, plans[]
 * rows with validated ordinary metadata/coordination, and a validated
 * workflow-level integration merge mutex. Integration worktree path: the
 * canonical member is `integration_worktree_path`; the v1
 * `control_worktree_path` key is a read-only alias whose presence keeps this
 * strict validation a failing gate carrying the migration diagnostic.
 * Both keys present is `workflow.snapshot.conflicting-worktree-paths`.
 * Terminal invariant: `ended_at` is present and no integration mutex remains.
 */
export function validateWorkflowSnapshot(doc: unknown): GateResult {
  const violations: ValidationResult[] = [];
  if (!isPlainObject(doc)) {
    return {
      ok: false,
      violations: [violation("high", "workflow.snapshot.invalid", "workflow snapshot must be an object")],
    };
  }

  if (doc.schema_version === undefined) {
    violations.push(violation("high", "workflow.snapshot.missing-schema-version", "missing required field: schema_version"));
  } else if (doc.schema_version !== 1) {
    violations.push(
      violation(
        "high",
        "workflow.snapshot.invalid-schema-version",
        `schema_version must be 1 \u2014 got ${JSON.stringify(doc.schema_version)} (version is reserved for the root file discriminator)`,
      ),
    );
  }

  // see skills/mstar-harness-core/SKILL.md - a top-level `version` key is reserved for the root
  // status.json discriminator and must never appear on a snapshot - reject
  // it outright (defense-in-depth: the plan reserves `version`; snapshots
  // use `schema_version`).
  if (doc.version !== undefined) {
    violations.push(
      violation(
        "medium",
        "workflow.snapshot.reserved-version",
        `top-level version is reserved for the root status.json discriminator \u2014 snapshots use schema_version; remove the version key (got ${JSON.stringify(doc.version)})`,
        "remove the version key from the snapshot",
      ),
    );
  }

  validateNonEmptyString(violations, doc.id, "id", "workflow.snapshot.missing-id", "workflow.snapshot.invalid-id");

  if (doc.type === undefined) {
    violations.push(violation("high", "workflow.snapshot.missing-type", "missing required field: type"));
  } else if (typeof doc.type !== "string" || !(WORKFLOW_LIFECYCLE_TYPES as readonly string[]).includes(doc.type)) {
    violations.push(
      violation(
        "medium",
        "workflow.snapshot.invalid-type",
        `type must be one of ${WORKFLOW_LIFECYCLE_TYPES.join(" | ")} \u2014 got ${JSON.stringify(doc.type)}`,
      ),
    );
  }

  if (doc.status === undefined) {
    violations.push(violation("high", "workflow.snapshot.missing-status", "missing required field: status"));
  } else if (typeof doc.status !== "string" || !(WORKFLOW_LIFECYCLE_STATUSES as readonly string[]).includes(doc.status)) {
    violations.push(
      violation(
        "medium",
        "workflow.snapshot.invalid-status",
        `status must be one of ${WORKFLOW_LIFECYCLE_STATUSES.join(" | ")} \u2014 got ${JSON.stringify(doc.status)}`,
      ),
    );
  }

  validateNonEmptyString(violations, doc.started_at, "started_at", "workflow.snapshot.missing-started-at", "workflow.snapshot.invalid-started-at");
  validateNonEmptyString(violations, doc.updated_at, "updated_at", "workflow.snapshot.missing-updated-at", "workflow.snapshot.invalid-updated-at");

  if (doc.ended_at !== undefined) {
    validateNonEmptyString(violations, doc.ended_at, "ended_at", "workflow.snapshot.missing-ended-at", "workflow.snapshot.invalid-ended-at");
  }

  if (doc.phase !== undefined && typeof doc.phase !== "string") {
    violations.push(violation("medium", "workflow.snapshot.invalid-phase", "phase must be a string (free-form phase machine label)"));
  }

  if (doc.plans === undefined) {
    violations.push(violation("high", "workflow.snapshot.missing-plans", "missing required field: plans"));
  } else if (!Array.isArray(doc.plans)) {
    violations.push(violation("high", "workflow.snapshot.invalid-plans", "plans must be an array of legacy plan rows"));
  } else {
    const snapshotDoc = doc as WorkflowSnapshot;
    for (const row of doc.plans) {
      violations.push(...validatePlanRow(row).violations);
      // see skills/mstar-harness-core/SKILL.md - Row-level coordination is an ordinary prepared/progress/completion
      // record and is validated by its shared domain validator.
      if (isPlainObject(row) && row.coordination !== undefined) {
        const planRow = row as PlanRow;
        const route = rowValidationRoute(snapshotDoc, planRow);
        violations.push(...validateRowCoordination(row.coordination, `plans[${String(row.id)}].coordination`, route));
      }
    }
  }

  // see skills/mstar-harness-core/SKILL.md - Snapshot-level coordination block (the workflow's coordinator binding).
  if (doc.coordination !== undefined) {
    violations.push(...validateSnapshotCoordination(doc.coordination));
  }

  if (doc.execution_policy !== undefined) {
    if (!isPlainObject(doc.execution_policy)) {
      violations.push(violation("medium", "workflow.snapshot.invalid-execution-policy", "execution_policy must be an object"));
    }
    // see skills/mstar-harness-core/SKILL.md - Keys (plan_parallelism / worktree_mode / push_policy) are
    // accepted-but-opaque this iteration - no semantic gate.
  }

  if (doc.integration_merge_lease !== undefined) {
    violations.push(...validateIntegrationMergeLease(doc.integration_merge_lease).violations);
  }

  if (doc.branch !== undefined) {
    if (!isPlainObject(doc.branch)) {
      violations.push(violation("medium", "workflow.snapshot.invalid-branch", "branch must be an object"));
    } else {
      for (const key of ["base", "work", "source", "target"] as const) {
        if (doc.branch[key] !== undefined && (typeof doc.branch[key] !== "string" || doc.branch[key].trim() === "")) {
          violations.push(violation("medium", "workflow.snapshot.invalid-branch", `branch.${key} must be a non-empty string`));
        }
      }
    }
  }

  // see skills/mstar-harness-core/SKILL.md - Integration worktree path (canonical member + v1 read alias):
  // strict validation never accepts the legacy key - the medium diagnostic
  // keeps `ok` false so the writer refuses; only `readWorkflowSnapshot`
  // normalizes it, in memory. An invalid legacy value never falls back to
  // (or substitutes for) the canonical key.
  const legacyWorktreePath = doc.control_worktree_path;
  const canonicalWorktreePath = doc.delivery_worktree_path;
  if (legacyWorktreePath !== undefined && canonicalWorktreePath !== undefined) {
    violations.push(
      violation(
        "high",
        "workflow.snapshot.conflicting-worktree-paths",
        "both delivery_worktree_path and the legacy control_worktree_path key are present \u2014 the canonical snapshot carries only delivery_worktree_path (refused even when the values are equal)",
        "remove the legacy control_worktree_path key",
      ),
    );
  } else {
    if (canonicalWorktreePath !== undefined) {
      validateWorktreePathValue(violations, canonicalWorktreePath, "delivery_worktree_path");
    }
    if (legacyWorktreePath !== undefined) {
      violations.push(
        violation(
          "medium",
          "workflow.snapshot.legacy-control-worktree-path",
          "legacy control_worktree_path is present \u2014 the canonical reader normalizes it to delivery_worktree_path in memory; migrate on the next authorized write (writers emit only the canonical key)",
          "rename control_worktree_path to delivery_worktree_path on the next authorized write",
        ),
      );
      validateWorktreePathValue(violations, legacyWorktreePath, "control_worktree_path (legacy alias)");
    }
  }

  if (doc.operation_checkouts !== undefined) {
    violations.push(...validateOperationCheckouts(doc.operation_checkouts).violations);
  }

  if (doc.legacy_metadata !== undefined && !isPlainObject(doc.legacy_metadata)) {
    violations.push(violation("medium", "workflow.snapshot.invalid-legacy-metadata", "legacy_metadata must be an object"));
  }

  if (doc.compass_ref !== undefined) {
    validateNonEmptyString(
      violations,
      doc.compass_ref,
      "compass_ref",
      "workflow.snapshot.missing-compass-ref",
      "workflow.snapshot.invalid-compass-ref",
    );
  }

  // see skills/mstar-harness-core/SKILL.md - Registration-declared fields (mstar-artifacts/references/plan-workflow-lifecycle-contract.md §1/§3):
  // delivery kind is an enum, project/completion_policy are non-empty
  // strings. All optional at the schema level (iteration snapshots and
  // pre-contract snapshots carry none); the registration producer enforces
  // the per-kind requirements at registration time.
  const terminalHeader = typeof doc.status === "string" && (WORKFLOW_TERMINAL_STATUSES as readonly string[]).includes(doc.status);
  if (!terminalHeader) {
    const activeBranch = isPlainObject(doc.branch) ? doc.branch : {};
    if (activeBranch.integration !== undefined) {
      violations.push(
        violation(
          "high",
          "workflow.snapshot.retired-integration-anchor",
          `branch.integration is the retired integration anchor and is refused on an ACTIVE workflow \u2014 the delivery head ref advances through completion, never through a registered branch`,
          "register a replacement workflow under the new shape (branch base + target) instead; a terminal workflow keeps its stored anchor as inert history",
        ),
      );
    }
    if (doc.integration_worktree_path !== undefined) {
      violations.push(
        violation(
          "high",
          "workflow.snapshot.retired-integration-worktree-path",
          "integration_worktree_path is the retired checkout member and is refused on an ACTIVE workflow \u2014 record delivery_worktree_path instead",
          "rename the recorded checkout to delivery_worktree_path (the migration and import routes already do)",
        ),
      );
    }
  }
  if (doc.delivery_kind !== undefined) {
    if (typeof doc.delivery_kind !== "string" || !(WORKFLOW_DELIVERY_KINDS as readonly string[]).includes(doc.delivery_kind)) {
      violations.push(
        violation(
          "medium",
          "workflow.snapshot.invalid-delivery-kind",
          `delivery_kind must be one of ${WORKFLOW_DELIVERY_KINDS.join(" | ")} \u2014 got ${JSON.stringify(doc.delivery_kind)}`,
        ),
      );
    }
  }
  if (doc.project !== undefined) {
    validateNonEmptyString(violations, doc.project, "project", "workflow.snapshot.missing-project", "workflow.snapshot.invalid-project");
  }
  if (doc.projects !== undefined) {
    if (!Array.isArray(doc.projects) || doc.projects.length === 0) {
      violations.push(
        violation("medium", "workflow.snapshot.invalid-projects", "projects must be a non-empty array of project register ids"),
      );
    } else {
      for (const projectId of doc.projects) {
        validateNonEmptyString(violations, projectId, "projects[]", "workflow.snapshot.missing-project", "workflow.snapshot.invalid-project");
      }
    }
  }
  if (doc.completion_policy !== undefined) {
    validateNonEmptyString(
      violations,
      doc.completion_policy,
      "completion_policy",
      "workflow.snapshot.missing-completion-policy",
      "workflow.snapshot.invalid-completion-policy",
    );
  }
  // see skills/mstar-harness-core/SKILL.md - Delivery evidence (contract §3/§4c/§4d/§4f): structure only - the
  // per-kind completeness rule lives in `consultDeliveryEvidence`, shared by
  // the close path and the read-only phase-6 gate.
  if (doc.delivery !== undefined) {
    // see packages/engine/src/domains/workflow/workflow.ts (deliveryEvidenceViolations) — the snapshot read is the
    // STORED mode: a header an earlier release wrote with a one-entry or repeated landing list must stay readable,
    // because the same read is what serves the operator the `mstar workflow evidence` repair.
    violations.push(...deliveryEvidenceViolations(storedDeliveryEvidence(doc.delivery), "delivery", "stored"));
  }

  // see skills/mstar-harness-core/SKILL.md - Terminal invariants (): ended_at present, no dangling leases.
  const terminal = terminalHeader;
  if (terminal) {
    if (doc.ended_at === undefined) {
      violations.push(
        violation(
          "high",
          "workflow.snapshot.missing-ended-at",
          `terminal status ${JSON.stringify(doc.status)} requires ended_at \u2014 a terminal snapshot must record when the lifecycle ended`,
        ),
      );
    }
    if (doc.integration_merge_lease !== undefined) {
      violations.push(
        violation(
          "high",
          "workflow.snapshot.terminal-dangling-merge-lease",
          "terminal snapshot must not carry integration_merge_lease (dangling lease) \u2014 release the merge lease before the lifecycle ends",
        ),
      );
    }
  }

  return { ok: violations.length === 0, violations };
}

// see packages/engine/src/kernel/contracts.ts — LEGACY_WORKTREE_PATH_CODE re-exported from kernel/contracts.ts

/**
 * Machine code of the read-time absent-phase derivation diagnostic
 * (`readWorkflowSnapshot`, R3/#293): the document declared no `phase`, and the
 * lifecycle facts derived one. Non-blocking - the derived phase is a read-time
 * view, and the next authorized mutation persists it.
 */
export const DERIVED_PHASE_CODE = "workflow.snapshot.derived-phase";

/**
 * Result of the canonical snapshot read: the validated snapshot plus the
 * non-blocking diagnostics collected while reading (`workflow.snapshot.
 * legacy-control-worktree-path` for v1-shaped documents, `workflow.snapshot.
 * derived-phase` when an absent iteration phase was derived from lifecycle
 * facts). A read with diagnostics is NOT write permission - writers keep
 * strict validation and emit only the canonical shape.
 */
export type WorkflowSnapshotRead = {
  snapshot: WorkflowSnapshot;
  diagnostics: ValidationResult[];
};

/**
 * Canonical snapshot reader (`{WORKFLOW_DIR}/<id>/snapshot.json`): reads
 * `dir/snapshot.json`, validates the raw document, normalizes the single
 * permitted legacy alias (`control_worktree_path` →
 * `delivery_worktree_path`) IN MEMORY and returns its medium migration
 * diagnostic separately. Any other validation violation refuses the read
 * (throw) - read acceptance extends only to the migration diagnostic, so
 * this never weakens the strict writer gate. Performs no writes: the
 * source file's bytes are never touched; legacy snapshots migrate on their
 * next authorized read-modify-write through the canonical writer. Missing
 * files, malformed JSON, and non-object documents throw.
 *
 * R3/#293: a running `type: iteration` document that declares NO `phase`
 * (registered by a producer that predates the phase declaration, or by hand)
 * is the `not-prepare` dead end this reader exists to close. The phase is
 * DERIVED from the lifecycle facts the document already holds
 * (`deriveLifecyclePhase`) and returned as a read-time view with the
 * non-blocking `workflow.snapshot.derived-phase` diagnostic - the bytes stay
 * untouched, and the next authorized mutation persists the repair. Nothing is
 * derived for a plan snapshot (no phase concept) or a terminal document.
 */
export class WorkflowSnapshotValidationError extends Error {
  constructor(message: string, readonly violations: ValidationResult[]) { super(message); }
}

export function readWorkflowSnapshot(dir: string): WorkflowSnapshotRead {
  const snapshotPath = join(dir, WORKFLOW_SNAPSHOT_FILE);
  if (!existsSync(snapshotPath)) {
    throw new Error(`workflow snapshot not found: ${snapshotPath}`);
  }
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(snapshotPath, "utf8"));
  } catch (error) {
    throw new Error(`Invalid JSON in ${snapshotPath}: ${(error as Error).message}`);
  }
  return normalizeWorkflowSnapshot(doc, snapshotPath);
}

function normalizeWorkflowSnapshot(doc: unknown, snapshotPath: string): WorkflowSnapshotRead {
  const gate = validateWorkflowSnapshot(doc);
  const migration = gate.violations.filter((v) => v.code === LEGACY_WORKTREE_PATH_CODE);
  const blocking = gate.violations.filter((v) => v.code !== LEGACY_WORKTREE_PATH_CODE);
  if (blocking.length > 0) {
    const detail = blocking.map((v) => `${v.code}: ${v.message}`).join("; ");
    throw new WorkflowSnapshotValidationError(`refusing to read invalid workflow snapshot ${snapshotPath}: ${detail}`, blocking);
  }
  let snapshot: WorkflowSnapshot;
  if (migration.length === 0) {
    snapshot = doc as WorkflowSnapshot;
  } else {
    // see skills/mstar-harness-core/SKILL.md - In-memory normalization of the single permitted legacy alias.
    const raw = doc as Record<string, unknown>;
    const { control_worktree_path: _legacy, ...rest } = raw;
    snapshot = { ...rest, delivery_worktree_path: raw.control_worktree_path } as unknown as WorkflowSnapshot;
    const revalidated = validateWorkflowSnapshot(snapshot);
    if (!revalidated.ok) {
      const detail = revalidated.violations.map((v) => `${v.code}: ${v.message}`).join("; ");
      throw new Error(
        `refusing to read workflow snapshot ${snapshotPath}: legacy normalization produced an invalid document: ${detail}`,
      );
    }
  }
  const diagnostics = [...migration];
  if (snapshot.phase === undefined) {
    // see skills/mstar-harness-core/SKILL.md - R3/#293 - the absent phase is derived from the lifecycle facts, in
    // memory only. A derived phase is a read-time view: it is reported, never
    // written here, and a derived FORWARD label (execution ownership already
    // exists) is never reset to Prepare.
    const derivation = deriveLifecyclePhase(snapshot);
    if (derivation.phase !== undefined) {
      diagnostics.push(
        violation(
          "medium",
          DERIVED_PHASE_CODE,
          `snapshot ${snapshotPath} declares no phase; the lifecycle facts derive ${derivation.phase} (${derivation.facts.join("; ")})`,
          "no action needed - the derived phase is a read-time view and the next authorized mutation persists it",
        ),
      );
      return { snapshot: { ...snapshot, phase: derivation.phase }, diagnostics };
    }
  }
  return { snapshot, diagnostics };
}

/** Terminal enum predicate only; callers validate document shape separately. */
export function isTerminalSnapshot(doc: WorkflowSnapshot): boolean {
  return (WORKFLOW_TERMINAL_STATUSES as readonly string[]).includes(doc.status);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

// see packages/engine/src/kernel/contracts.ts — DeliveryRegistrationEvidence and assertDeliveryRegistrationCoherence re-exported from kernel/contracts.ts

/**
 * Delivery-kind evidence consultation is the pure rule the terminal close runs
 * (through `verifyDeliveryEvidence`); the read-only Phase-6 gate reads the
 * stored terminal facts and consults nothing, so this rule has one consumer and
 * no second copy of the registered-kind member map exists.
 *
 * Only `type: plan` lifecycles consult this rule (an iteration declares no
 * delivery kind — §1). The registered kind, never inferred fields, determines
 * required evidence, and missing evidence is incomplete registration:
 *
 * - no registered `delivery_kind` while the lifecycle can still act on it →
 *   `PHASE6_DELIVERY_KIND_UNREGISTERED`; on a TERMINAL header the condition is
 *   accepted history and emits nothing — see the note below;
 * - `development` → registered `branch.work`/`branch.target` (the delivery
 *   branch resolves through `deliveryBranchOf`, so a pre-rename `branch.source`
 *   row closes the same way) plus the compound disposition. `delivery.merge`
 *   stays OPTIONAL: it carries the one fact patch equivalence cannot show (the
 *   single commit of a multi-commit squash), and the merge itself is proven
 *   from local Git by `verifyDeliveryEvidence`, so this pure rule never
 *   demands it;
 * - `verification/report-only` → the registered `completion_policy` alone. A
 *   report-only workflow records no fulfilment payload: the policy declares
 *   what the deliverable is, and the close verifies Done rows plus QC/QA, not a
 *   self-reported sentence (§1).
 *
 * A terminal (`completed`/`failed`/`stopped`) `type: plan` header without a
 * registered kind is a LEGACY snapshot: the kind is fixed at registration, so
 * no operation can add it, and the only recovery the ACTIVE wording can name
 * (close as failed, register a replacement) does not exist for a lifecycle that
 * already closed. Reporting it as an actionable `high` on read-only Phase-6
 * output would be an unclearable violation an operator cannot act on, so it
 * emits nothing here. The ACTIVE paths (registration-time / completion-time
 * callers, which pass a non-terminal header) keep the violation unchanged.
 */
export function consultDeliveryEvidence(snapshot: WorkflowSnapshot): ValidationResult[] {
  if (snapshot.type !== "plan") return [];
  const workflowId = nonEmptyString(snapshot.id) ? snapshot.id : "<unknown>";
  const kind = snapshot.delivery_kind;
  if (typeof kind !== "string" || !(WORKFLOW_DELIVERY_KINDS as readonly string[]).includes(kind)) {
    if (isTerminalSnapshot(snapshot)) return [];
    return [
      violation(
        "high",
        "PHASE6_DELIVERY_KIND_UNREGISTERED",
        `Workflow '${workflowId}' is type 'plan' but carries no registered delivery_kind \u2014 a plan workflow declares its delivery kind at registration (mstar-artifacts/references/plan-workflow-lifecycle-contract.md \u00a71), so this snapshot's delivery evidence cannot be consulted`,
        "Cause: this plan workflow has no registered delivery_kind, so delivery evidence cannot be checked. The kind is fixed at registration and cannot be added to an existing workflow. Close it honestly with `mstar workflow lifecycle --workflow <id> --status failed --reason \"<blocker>\"`, then register a replacement workflow with a new id and the correct declared delivery kind; keep the failed workflow as history.",
      ),
    ];
  }
  const branch = isPlainObject(snapshot.branch) ? snapshot.branch : undefined;
  const delivery = isPlainObject(snapshot.delivery) ? snapshot.delivery : undefined;
  // see skills/mstar-harness-core/SKILL.md - The delivery branch resolves through the one helper that knows both
  // spellings, so a row registered before the rename closes exactly like one
  // registered after it.
  const deliveryBranch = deliveryBranchOf(branch);
  const missing: string[] = [];
  if (kind === "development") {
    if (!nonEmptyString(deliveryBranch)) missing.push("branch.work");
    if (!nonEmptyString(branch?.target)) missing.push("branch.target");
    if (!isPlainObject(delivery?.compound)) missing.push("delivery.compound (compound disposition, \u00a74c)");
    // see skills/mstar-harness-core/SKILL.md - §4f `merge` is OPTIONAL on purpose: it exists for the one fact patch
    // equivalence cannot show (the single commit of a multi-commit squash), so
    // requiring the member would reinstate a placeholder that carries nothing. The Git proof
    // (`verifyDeliveryEvidence`) is the merge gate; this pure rule judges only
    // the facts the operator must record.
  } else if (!nonEmptyString(snapshot.completion_policy)) {
    missing.push("completion_policy (the recorded alternative completion policy, \u00a71)");
  }
  if (missing.length === 0) return [];
  const incomplete = (fix: string): ValidationResult => ({
    ...violation(
      "high",
      "PHASE6_DELIVERY_EVIDENCE_INCOMPLETE",
      `Workflow '${workflowId}' declares delivery_kind '${kind}' but its delivery evidence is incomplete \u2014 missing: ${missing.join(", ")} (mstar-artifacts/references/plan-workflow-lifecycle-contract.md \u00a73 lifecycle stages + \u00a74c/\u00a74d/\u00a74f)`,
      fix,
    ),
    // see packages/commands/src/families/workflow.ts (workflowRefusedNext keys on these members)
    missing: [...missing],
  });
  const record = `Record the missing evidence with 'mstar workflow evidence --workflow ${workflowId} --file <payload.json>' (add --session <coordinator envelope> for a coordinated workflow)`;
  return [
    kind === "development"
      ? incomplete(
          `${record}: the compound disposition (\u00a74c). The PR identity is the registered branch anchors, not a recorded copy, and the merge is proven from local Git \u2014 record \u00a74f's optional provider commit only when the merge was a squash or rebase. Done rows alone are not delivery evidence`,
        )
      : incomplete(
          `completion_policy is declared at registration and cannot be added to an existing workflow: close it honestly with 'mstar workflow lifecycle --workflow ${workflowId} --status failed --reason "<blocker>"', then register a replacement with --completion-policy (\u00a71)`,
        ),
  ];
}







/**
 * The plan registration one SELECTED plan document proves (R1, A02): the
 * identity and title the document itself is the authority for. Reading a
 * document resolves and proves facts; it never enrolls anything - no snapshot,
 * no root entry, no catalog row is written here (R1: "research or merely
 * reading an artifact does not enroll it into execution").
 *
 * - `plan.id`: the document's own `plan_id` - the pointer is resolved through
 *   the ONE registered-plan path contract (§4), so the id, the location and
 *   the declared header must agree before the id is used.
 * - `plan.title`: the document's first level-1 heading - the body is the title
 *   authority, exactly as audit promotion reads it (`audit.ts`
 *   `readPlanFileSummary`). A document with no heading proves no title, so the
 *   plan id is the honest fallback rather than a refusal.
 * - `plan.file`: the canonical absolute pointer the §4 resolver returns, so
 *   the row is addressable by the same contract that later resolves it.
 * - `catalogRelativePath`: the same document stated plans-root-relative, which
 *   is the catalog entity location (`catalog-registration.ts`).
 *
 * EVERY form proves the selected document, the fully explicit one included: the
 * §4 resolver runs for every call, so the pointer, the location and the
 * document's own `plan_id` header must agree before any of these values is
 * used, and `catalogRelativePath` is always the plans-root-relative form of the
 * resolved document - never the caller's pointer spelling (an absolute pointer
 * is not a catalog location and is refused as one). A supplied `id`/`title` is
 * a CONSTRAINT on the proven document, not a replacement for it: an id that
 * names a different registered plan and a title that contradicts the document's
 * heading refuse; an omitted one is derived from the document.
 */
export type DerivedPlanRegistration = Readonly<{
  plan: Readonly<{ id: string; title: string; file: string }>;
  /** see skills/mstar-harness-core/SKILL.md - The catalog location spelling of the same document (plans-root-relative). */
  catalogRelativePath: string;
  /** see skills/mstar-harness-core/SKILL.md - The facts this derivation resolved; empty when nothing had to be derived. */
  resolvedFrom: readonly Readonly<{ path: string; source: string }>[];
}>;

export function derivePlanRegistration(input: {
  harnessDir: string;
  plan: { id?: string; title?: string; file: string };
}): DerivedPlanRegistration {
  const file = input.plan.file;
  const declaredId = typeof input.plan.id === "string" && input.plan.id.trim() !== "" ? input.plan.id : undefined;
  const declaredTitle =
    typeof input.plan.title === "string" && input.plan.title.trim() !== "" ? input.plan.title : undefined;
  if (typeof file !== "string" || file.trim() === "") {
    throw new Error(
      "derivePlanRegistration: the selected plan document is required - supply plan.file as the registered plan pointer " +
        "(`{PLAN_DIR}/<id>.md` or its canonical absolute path)",
    );
  }
  const harnessRoot = resolve(input.harnessDir);
  // see skills/mstar-harness-core/SKILL.md - The plan id a pointer names is its file name without the `.md`; a supplied
  // `id` is the CONSTRAINT instead - the §4 resolver below then proves that id,
  // that location and the document's own `plan_id` header are the same
  // registration identity, for the explicit form exactly as for the sparse one.
  const planId = declaredId ?? basename(file).replace(/\.md$/, "");
  const resolved = resolveRegisteredPlanFile({ harnessRoot, planId, file });
  // see skills/mstar-harness-core/SKILL.md - The body is the title authority (the first level-1 heading); a document
  // that declares no heading proves no title, so the plan id is the honest
  // fallback rather than a refusal.
  const heading = /^# (.+)$/m.exec(readFileSync(resolved.planPath, "utf8"))?.[1]?.trim();
  const documentTitle = heading === undefined || heading === "" ? undefined : heading;
  // see skills/mstar-harness-core/SKILL.md - A supplied title is a constraint against the document, never a replacement
  // for it: a title that contradicts the heading the selected document states
  // refuses. A document with no heading states no title to contradict, so there
  // the declaration stands (the same reason it is not refused when derived).
  if (declaredTitle !== undefined && documentTitle !== undefined && declaredTitle.trim() !== documentTitle) {
    throw Object.assign(new Error(`derivePlanRegistration: plan ${JSON.stringify(planId)} was declared with title ${JSON.stringify(declaredTitle)}, but the ` + `selected document ${resolved.planPath} states ${JSON.stringify(documentTitle)} - the selected plan document is the ` + "registration authority (R1/section 4), so a supplied title is a constraint against it, never an override"), { code: "workflow.register.title-constraint" });
  }
  const title = documentTitle ?? declaredTitle ?? planId;
  // see skills/mstar-harness-core/SKILL.md - The catalog entity location is plans-root-relative while the row keeps the
  // §4 canonical pointer: one document, two declared location forms. The
  // relative form is derived from the RESOLVED document for every input form -
  // the caller's pointer spelling (which may be absolute) is never a catalog
  // location.
  const catalogRelativePath = relative(canonicalizeNearestExisting(resolvePlanDir(harnessRoot)), resolved.planPath)
    .split(sep)
    .join("/");
  return {
    plan: { id: planId, title, file: resolved.planPath },
    catalogRelativePath,
    resolvedFrom: [
      {
        path: "plan.file",
        source: `registered plan document ${resolved.planPath} (declared plan_id ${resolved.declaredPlanId})`,
      },
      ...(declaredId === undefined ? [{ path: "plan.id", source: `registered plan document ${resolved.planPath}` }] : []),
      ...(declaredTitle === undefined
        ? [{ path: "plan.title", source: `plan document body of ${resolved.planPath}` }]
        : []),
    ],
  };
}

/** Inputs for constructing a plan workflow snapshot for the catalog migration path. */
export type RegisterPlanWorkflowOptions = {
  /** see skills/mstar-harness-core/SKILL.md - Absolute harness dir that contains `status.json` + `workflows/`. Required. */
  harnessDir: string;
  /** see skills/mstar-harness-core/SKILL.md
   * The owned plan (contract §2: one independently owned plan per workflow on
   * the new normal route). `file` is the selected plan document - the §4
   * registered-plan pointer, the one authority every form proves; `id` and
   * `title` are DERIVED from it when omitted (R1), and a supplied value is a
   * CONSTRAINT on the proven document (an id or title the document does not
   * state refuses) rather than a replacement for reading it.
   */
  plan: { file: string; id?: string; title?: string };
  /** see skills/mstar-harness-core/SKILL.md - Delivery kind declared at registration (contract §1). Required - never inferred. */
  deliveryKind: WorkflowDeliveryKind;
  /** see skills/mstar-harness-core/SKILL.md - Project register id recorded on the snapshot (contract §3 register row). */
  project?: string;
  /** see skills/mstar-harness-core/SKILL.md - The branch the workflow was created from, recorded as `branch.base` (the merge anchor; also L1's explicit main-worktree residency fallback). Optional. */
  branchBase?: string;
  /** see skills/mstar-harness-core/SKILL.md - The delivery branch of the plan, recorded as `branch.work`: the PR head, normally the plan's own feature branch. Required together with `branchTarget` for `development`. */
  branchWork?: string;
  /** see skills/mstar-harness-core/SKILL.md - Target branch. Required together with `branchWork` for `development`. */
  branchTarget?: string;
  /** see skills/mstar-harness-core/SKILL.md
   * Completion policy for `verification/report-only` workflows (contract §1):
   * names the evidence that completes the workflow. Required for that kind.
   */
  completionPolicy?: string;
  /** see skills/mstar-harness-core/SKILL.md
   * Pre-existing coordinator binding recorded at registration. Optional -
   * binding a NEW coordinator session stays on the authorized `bind` seam
   * (`coordination.ts`); this only records an already-held binding.
   */
  coordinator?: { session_id: string; session_file: string };
  /** see skills/mstar-harness-core/SKILL.md - Registration timestamp (YYYY-MM-DD or RFC3339). Default: now. */
  startedAt?: string;
};



/** Build the validated plan snapshot shape consumed by the catalog journal. */
export function planWorkflowSnapshot(
  workflowId: string,
  options: RegisterPlanWorkflowOptions,
  startedAt: string,
): WorkflowSnapshot {
  // see skills/mstar-harness-core/SKILL.md - The row stores the RESOLVED canonical pointer: the caller's spelling is the
  // INPUT the §4 resolver proves and reads, never the persisted value. One
  // canonical form per registered plan is the E07 route-parity contract — the
  // file producer and the DB route must seal the SAME value, so a relative
  // spelling cannot survive into the row.
  const derived = derivePlanRegistration({ harnessDir: options.harnessDir, plan: options.plan }).plan;
  const planRow: PlanRow = { id: options.plan.id ?? derived.id, title: options.plan.title ?? derived.title, file: derived.file, status: "Todo" };
  const snapshot: WorkflowSnapshot = {
    schema_version: 1,
    id: workflowId,
    type: "plan",
    status: "running",
    started_at: startedAt,
    updated_at: startedAt.slice(0, 10),
    plans: [planRow],
    delivery_kind: options.deliveryKind,
  };
  if (options.project !== undefined) snapshot.project = options.project;
  if (options.completionPolicy !== undefined) snapshot.completion_policy = options.completionPolicy;
  if (options.branchBase !== undefined || options.branchWork !== undefined || options.branchTarget !== undefined) {
    // see skills/mstar-harness-core/SKILL.md - `branchBase` is the branch the plan was created from (`branch.base`) -
    // the protected anchor cleanup Rule 2 keeps and L1 reads as its explicit
    // main-worktree residency fallback. `branchWork` is the DELIVERY branch
    // (`branch.work`): writing it into `base` made the feature ref undeletable
    // and pointed L1's residency expectation at the feature branch.
    snapshot.branch = {
      ...(options.branchBase !== undefined ? { base: options.branchBase } : {}),
      ...(options.branchWork !== undefined ? { work: options.branchWork } : {}),
      ...(options.branchTarget !== undefined ? { target: options.branchTarget } : {}),
    };
  }
  if (options.coordinator !== undefined) {
    snapshot.coordination = {
      coordinator: { session_id: options.coordinator.session_id, session_file: options.coordinator.session_file, bound_at: startedAt },
    };
  }
  return snapshot;
}


/** Inputs for constructing an iteration workflow snapshot for the catalog migration path. */
export type RegisterIterationWorkflowOptions = {
  /** see skills/mstar-harness-core/SKILL.md - Absolute harness dir that contains `status.json` + `workflows/`. Required. */
  harnessDir: string;
  /** see skills/mstar-harness-core/SKILL.md - Harness-relative compass ref recorded on the snapshot, e.g. `iterations/<id>/delivery-compass.md`. Required. */
  compassRef: string;
  branch: { base: string; target: string };
  /** see skills/mstar-harness-core/SKILL.md - Initial plan rows. At least one. Every row is written `status: "Todo"`. */
  rows: Array<{ id: string; title: string; file: string }>;
  /** see skills/mstar-harness-core/SKILL.md - Project register id recorded on the snapshot (the first of `projects`). */
  project?: string;
  projects?: string[];
  /** see skills/mstar-harness-core/SKILL.md - Registration timestamp (YYYY-MM-DD or RFC3339). Default: now. */
  startedAt?: string;
};



/**
 * Normalize the registration input's `compassRef` to the stored contract
 * form: the canonical harness-relative pointer of the document it names.
 *
 * Both accepted spellings name the SAME existing reviewed document, and the
 * stored value is always that document's canonical relative form - never the
 * caller's spelling, so a repository-relative `.mstar/...` pointer can never
 * be stored as if it were harness-relative (it was, and every later reader
 * joined it under the harness root twice: I-000863). A pointer that names no
 * existing file, or that would resolve outside the root, refuses here - before
 * any row is published - with the accepted forms spelled out.
 *
 * Containment and existence are both decided on `canonicalizeNearestExisting`
 * of the resolved path, so an in-root symlink whose target lies outside the
 * harness is refused here - the same canonical read `readPrepareCompass`
 * performs later - rather than being stored and failing at amendment time.
 * The canonical form WITHOUT that existence proof is
 * `canonicalIterationCompassRef`, for a caller that must settle the STORED
 * pointer before it reads the mutable document. It is the proof-side form, not
 * the replay identity: a committed registration identifies its retry by the
 * caller's own pointer spelling, decided before this normalization, so a
 * dangling alias still replays (I-000868, PR #578).
 */
export function normalizeIterationCompassRef(
  ref: string,
  harnessRoot: string,
  refuse: (detail: string) => Error,
): string {
  const canonical = canonicalIterationCompassRef(ref, harnessRoot, refuse);
  const path = canonicalizeNearestExisting(resolve(harnessRoot, canonical));
  if (!existsSync(path) || !statSync(path).isFile()) {
    throw refuse(reviewedCompassMissing(ref, harnessRoot));
  }
  return canonical;
}

/**
 * The same pointer in its canonical stored form, WITHOUT requiring the
 * document to exist: containment and canonical spelling are facts about the
 * pointer, so registration can decide an idempotent operation replay and the
 * request fingerprint before it touches the reviewed document, and prove the
 * document itself only for a genuinely new operation (I-000868).
 */
export function canonicalIterationCompassRef(
  ref: string,
  harnessRoot: string,
  refuse: (detail: string) => Error,
): string {
  const rootCanon = canonicalizeNearestExisting(harnessRoot);
  const prefix = rootCanon.endsWith("/") ? rootCanon : `${rootCanon}/`;
  if (isAbsolute(ref)) {
    // see skills/mstar-harness-core/SKILL.md - Canonical-vs-canonical containment and storage (#301 issue 3 / #304
    // issue 2 remedy): the symlink spelling of either side must not leak into
    // the stored pointer. An EXTERNAL symlink reaching an in-root document
    // stores the canonical in-root relative form; a harness root reached
    // through its own symlink spelling stores the same relative form.
    const canon = canonicalizeNearestExisting(resolve(ref));
    if (canon !== rootCanon && !canon.startsWith(prefix)) {
      throw refuse(
        `options.compassRef resolves outside the harness root - the reviewed compass_ref must address a ` +
          `document inside ${harnessRoot}; store the harness-relative pointer of that compass instead`,
      );
    }
    return relative(rootCanon, canon).split(sep).join("/");
  }
  const canon = canonicalizeNearestExisting(resolve(harnessRoot, ref));
  if (canon !== rootCanon && !canon.startsWith(prefix)) {
    throw refuse(
      `options.compassRef escapes the harness root - the reviewed compass_ref must address a document inside ` +
        `${harnessRoot}; store the harness-relative pointer of that compass instead`,
    );
  }
  return relative(rootCanon, canon).split(sep).join("/");
}

/** see skills/mstar-harness-core/SKILL.md
 * The refusal of a pointer that names no existing reviewed compass. It names
 * the two accepted forms, and the one trap that produced I-000863: a
 * repository-relative `.mstar/...` pointer is joined under the harness root,
 * so it can only ever name `.mstar/.mstar/...`.
 */
function reviewedCompassMissing(ref: string, harnessRoot: string): string {
  const repoRelative = isAbsolute(ref) ? undefined : /^(?:\.\/)?\.mstar\//.test(ref);
  return (
    `options.compassRef names no existing reviewed compass under ${harnessRoot}` +
    (repoRelative
      ? ` - the pointer ${JSON.stringify(ref)} is repository-relative, but a compass_ref is resolved against the ` +
        `harness root, so it would name a nested ".mstar/.mstar/..." document; drop the leading ".mstar/"`
      : "") +
    `; pass the compass document's absolute path inside the harness root, or its harness-relative pointer ` +
    `(e.g. iterations/<iteration-id>/delivery-compass.md)`
  );
}

/** Build the validated iteration snapshot shape consumed by the catalog journal. */
export function iterationWorkflowSnapshot(
  workflowId: string,
  options: RegisterIterationWorkflowOptions,
  startedAt: string,
): WorkflowSnapshot {
  const snapshot: WorkflowSnapshot = {
    schema_version: 1,
    id: workflowId,
    type: "iteration",
    status: "running",
    // see skills/mstar-harness-core/SKILL.md - A freshly registered iteration is factually in Prepare - every row is
    // Todo and registration never authorizes execution (#293 producer fix:
    // the consumer's admission demanded this label the producer never wrote).
    phase: PREPARE_PHASE,
    started_at: startedAt,
    updated_at: startedAt.slice(0, 10),
    compass_ref: options.compassRef,
    branch: { base: options.branch.base, target: options.branch.target },
    // see skills/mstar-harness-core/SKILL.md - Each row stores the RESOLVED canonical pointer (E07 parity with the plan
    // producer): the reviewed spelling is input, and the resolver settles the
    // one registered target before anything is written. Only the POINTER is
    // resolved here — the iteration row's id and title are the reviewed
    // declarations, which `derivePlanRegistration` would additionally constrain
    // against the document body (the plan producer's R1 rule, not this route's),
    // and the document itself is proven inside the registration transaction
    // after the operation replay (`assertRegisteredPlanDocuments`).
    plans: options.rows.map((r) => ({
      id: r.id,
      title: r.title,
      file: canonicalRegisteredPlanPath({ harnessRoot: resolve(options.harnessDir), planId: r.id, file: r.file }).planPath,
      status: "Todo",
      metadata: {
        iteration_refs: [options.compassRef],
      },
    })),
  };
  const projectSet = [...new Set([...(options.projects ?? []), ...(options.project === undefined ? [] : [options.project])])];
  const firstProject = projectSet[0];
  if (firstProject !== undefined) snapshot.project = firstProject;
  if (projectSet.length > 0) snapshot.projects = projectSet;
  return snapshot;
}
