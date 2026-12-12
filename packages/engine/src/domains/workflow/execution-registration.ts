import {
  assertRegisteredCompassDocument,
  assertRegisteredPlanDocuments,
  canonicalRegistrationIdentity,
  normalizeIterationPlanPaths,
  resolveRegistrationPlan,
  validateRegistrationRequest,
  workflowEntryOf,
  type RegistrationReceipt,
  type RegistrationRequest,
  type RegistrationWorkflow,
} from "./execution-registration-request.js";
import { isPlainObject } from "../../kernel/coordination-primitives.js";
import { rowPlanIds } from "../../kernel/contracts.js";
import {
  ExecutionError,
  assertActiveExecutionAuthority,
  assertExecutionToken,
  executionRootTokenOf,
  readCommittedOperationRow,
  readOperationReplay,
  resolveCreateWorkflow,
  semanticRequestHash,
  withExecutionTransaction,
  writeExecutionCreation,
  writeOperationReceipt,
  type ExecutionCaller,
  type ExecutionContext,
  type ExecutionToken,
  type ExecutionTransaction,
} from "./execution-store.js";
import type { StoreContext } from "../../kernel/contracts.js";
import { selectSemanticFields, type SemanticSelection } from "../../kernel/recovery-intent.js";
import { readExecution as withExecutionReadTransaction } from "../../kernel/uow.js";
import { createHash } from "node:crypto";
import { derivePlanRegistration, stableJson } from "./workflow.js";

/** see docs/specs/architecture/store-authority.md - §3.1: the operation kind this verb hashes its request under. */
const COMMIT_REGISTRATION_OPERATION = "commitExecutionRegistration";

const REGISTRATION_SEMANTICS: SemanticSelection = ["actor", "workflow"];

function canonicalIntent(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalIntent);
  if (!isPlainObject(value)) return value;
  const envelope: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) envelope[key] = canonicalIntent(entry);
  }
  return envelope;
}

/** see docs/specs/architecture/store-authority.md
 * §3.1/§4.2 the registration's request fingerprint: the operation kind, the
 * workflow it registers, the trusted caller and the reviewed selection above, in
 * the DB authority's own canonical form (`semanticRequestHash`). One fingerprint
 * definition for the frames, so "the same intent" means one thing on this store.
 *
 * The intent is the request's IDENTITY form (`canonicalRegistrationIdentity`):
 * plan-row pointers are canonical exactly as the previous release hashed them,
 * while the compass keeps the caller's own spelling. Canonicalizing the compass
 * follows symlinks, so hashing its resolved form would move the identity of a
 * committed alias once its target is deleted and turn its retry into a conflict
 * (PR #578). Only the stored pointer and the new-registration proof are
 * canonical.
 */
function registrationRequestHash(caller: ExecutionCaller, request: RegistrationRequest): string {
  return semanticRequestHash({
    operation: COMMIT_REGISTRATION_OPERATION,
    address: { workflow_id: request.workflow.workflowId },
    caller,
    intent: selectSemanticFields(canonicalIntent(request), REGISTRATION_SEMANTICS),
  });
}

/** see docs/specs/architecture/store-authority.md
 * The fingerprint the previous release recorded for the same intent: the
 * request with the compass canonicalized too. Receipts committed before this
 * version are looked up under it as well, so an unchanged retry still replays
 * after the upgrade; a genuinely different intent matches neither form. A
 * pointer that no longer resolves (an external alias whose target was deleted)
 * cannot have produced a legacy receipt this call can match, so it contributes
 * no second fingerprint rather than refusing the retry.
 */
function legacyRegistrationRequestHash(caller: ExecutionCaller, request: RegistrationRequest): string | null {
  try {
    return registrationRequestHash(caller, normalizeIterationPlanPaths(request));
  } catch {
    return null;
  }
}

type RegistrationReplayForm = Readonly<{ hash: string; request: RegistrationRequest }>;

/**
 * Every fingerprint a registration may have been committed under: the live
 * identity form and the pointer-normalized legacy form. A retry matches one of
 * them; a changed intent matches none.
 * see docs/specs/architecture/collaboration-authority.md
 */
function registrationReplayForms(
  caller: ExecutionCaller,
  identity: RegistrationRequest,
): RegistrationReplayForm[] {
  let normalized: RegistrationRequest | null = null;
  try {
    normalized = normalizeIterationPlanPaths(identity);
  } catch {
    normalized = null;
  }
  const candidates: Array<{ hash: string | null; request: RegistrationRequest }> = [
    { hash: registrationRequestHash(caller, identity), request: identity },
    { hash: legacyRegistrationRequestHash(caller, identity), request: normalized ?? identity },
  ];
  const seen = new Set<string>();
  const forms: RegistrationReplayForm[] = [];
  for (const candidate of candidates) {
    if (typeof candidate.hash !== "string" || seen.has(candidate.hash)) continue;
    seen.add(candidate.hash);
    forms.push({ hash: candidate.hash, request: candidate.request });
  }
  return forms;
}

/** see docs/specs/architecture/store-authority.md - a registration retry is a lookup of the committed receipt under the
 * CURRENT intent's own fingerprint: only the same intent (policy, anchors, rows, plans and cursor) replays; a changed
 * intent or another workflow behind the same id is a conflict. Nothing is submitted and nothing is written.
 */
export type RegistrationRetryLookup =
  | { kind: "absent" }
  | { kind: "conflict" }
  | { kind: "match"; receipt: RegistrationReceipt };

/** see docs/specs/architecture/store-authority.md - The `data` of a stored receipt when that receipt is a registration's, or
 * null for any other operation kind: a registration carries exactly its operation and workflow. The one discriminator the
 * engine lookup and the commands' public receipt reader both apply. */
export function registrationReceiptData(stored: unknown): Record<string, unknown> | null {
  const data = isPlainObject(stored) && isPlainObject(stored.data) ? stored.data : null;
  return data !== null && Object.keys(data).sort().join(",") === "operationId,workflowId" ? data : null;
}

export async function lookupRegistrationRetry(
  context: ExecutionContext,
  request: Omit<RegistrationRequest, "operationId"> & { operationId?: string },
): Promise<RegistrationRetryLookup> {
  const identity = canonicalRegistrationIdentity({
    ...request,
    operationId: request.operationId ?? derivedOperationId({ actor: request.actor, workflow: request.workflow }),
  });
  const hashes = registrationReplayForms(context.caller, identity).map((form) => form.hash);
  return withExecutionReadTransaction(context, (tx) => {
    const recorded = readCommittedOperationRow(tx, identity.operationId);
    if (recorded === null) return { kind: "absent" };
    let stored: unknown;
    try { stored = JSON.parse(recorded.resultJson); } catch { return { kind: "absent" }; }
    const data = registrationReceiptData(stored);
    // see docs/specs/architecture/store-authority.md — an id committed by a phase receipt is not this lookup's conflict: the phase route replays it.
    if (data === null) return { kind: "absent" };
    if (recorded.workflowId !== identity.workflow.workflowId || !hashes.includes(recorded.requestHash)) {
      return { kind: "conflict" };
    }
    if (data.operationId !== identity.operationId || data.workflowId !== identity.workflow.workflowId) {
      return { kind: "conflict" };
    }
    return { kind: "match", receipt: { operationId: identity.operationId, workflowId: identity.workflow.workflowId } };
  });
}

/** One registration's immutable intent: the actor and workflow its request fingerprint was committed over. */
export type RegistrationIntent = { actor: string; workflow: RegistrationWorkflow };

/**
 * see docs/specs/architecture/store-authority.md - The registration intent a committed operation recorded, or null when
 * the id is no registration or records none. A degraded retry rebuilds its request from THIS record: the live header can
 * move through a supported anchor repair, so it is never the intent the receipt was committed under.
 */
export async function readRegistrationIntent(context: StoreContext, operationId: string): Promise<RegistrationIntent | null> {
  return withExecutionReadTransaction(context, (tx) => {
    const recorded = readCommittedOperationRow(tx, operationId);
    if (recorded === null) return null;
    let stored: unknown;
    try { stored = JSON.parse(recorded.resultJson); } catch { return null; }
    if (registrationReceiptData(stored) === null || !isPlainObject(stored)) return null;
    const intent = stored.registration_intent;
    if (!isPlainObject(intent)) return null;
    try {
      const validated = validateRegistrationRequest({ operationId, actor: intent.actor, workflow: intent.workflow });
      return { actor: validated.actor, workflow: validated.workflow };
    } catch {
      return null;
    }
  });
}

/** see docs/specs/architecture/store-authority.md - The operation id a registration derives from its intent: the intent's stable form, hashed. */
function derivedOperationId(intent: { actor: string; workflow: RegistrationWorkflow }): string {
  return `op-${createHash("sha256").update(stableJson(intent), "utf8").digest("hex").slice(0, 24)}`;
}

function legacyDerivedOperationIds(actor: string, identity: RegistrationRequest): string[] {
  let legacy: RegistrationRequest | null = null;
  try {
    legacy = normalizeIterationPlanPaths(identity);
  } catch {
    legacy = null;
  }
  if (legacy === null || legacy.workflow === identity.workflow) return [];
  return [derivedOperationId({ actor, workflow: legacy.workflow })];
}

/**
 * §7 register one execution lifecycle on an ACTIVE execution authority.
 *
 * ONE transaction publishes the workflow header, its registry membership, its
 * plan rows, their sealed frozen inputs and the operation receipt.
 *
 * §3.1 a retry of the same reviewed intent advances nothing and returns its
 * recorded receipt.
 *
 * Refusals, in the order they are evaluated:
 *
 * - `execution.not-active` — the execution authority is not active;
 * - `execution.operation-conflict` — this operation id is already committed for
 *   a different reviewed intent (another producer call or actor);
 * - `coordination.invalid-input` — the request does not describe a registerable
 *   lifecycle; a NEW iteration registration names no non-empty reviewed compass
 *   for this workflow, or a plan row whose document is missing, unreadable or
 *   not that plan's. A committed operation id replays its receipt instead
 *   (I-000868), so these proofs run only for new work;
 * - `plan-path.*` — a NEW iteration registration names a plan row pointer that
 *   does not resolve as that plan's document; same replay rule;
 * - `execution.token-kind` / `execution.scope-mismatch` / `store.stale-epoch` /
 *   `execution.stale-token` — `expected` is not this store's CURRENT root token;
 * - `execution.not-empty` — the workflow identity already exists (a lifecycle is
 *   create-only), or the supplied snapshot already carries a binding, a lease or
 *   delivery evidence;
 * - `coordination.*` — the producer call or the caller's scope does not describe
 *   a new lifecycle.
 */
export async function commitExecutionRegistration(
  context: ExecutionContext,
  request: RegistrationRequest & { expected: ExecutionToken },
): Promise<RegistrationReceipt> {
  // see docs/specs/architecture/store-authority.md - §4.1 identity BEFORE the pointers are resolved: plan-row pointers are
  // canonical (the previous release's hash) while the compass keeps the
  // caller's committed spelling, because canonicalization follows symlinks and
  // hashing the normalized pointer would move the identity of a committed alias
  // once its target is deleted (PR #578). The stored pointer and the
  // new-registration proof below stay canonical.
  const identity = canonicalRegistrationIdentity(request);
  const replayForms = registrationReplayForms(context.caller, identity);
  const replayHashes = replayForms.map((form) => form.hash);
  const requestHash = replayHashes[0]!;

  return withExecutionTransaction(context, (tx) => {
    assertActiveExecutionAuthority(
      tx,
      `state: ${tx.execution.authorityState}; registration requires the active execution authority. ` +
        `Finish the reviewed activation with \`mstar store activate --manifest <migration.json> --operator <name>\`.`,
    );
    const replayed = readOperationReplay<RegistrationReceipt>(tx, {
      operationId: identity.operationId,
      requestHash,
      legacyRequestHash: replayHashes,
      workflowId: identity.workflow.workflowId,
      planId: null,
      token: { kind: "root", key: [] },
    });
    if (replayed !== null) return replayed.data;

    const plan = resolveRegistrationPlan(context, request);
    const operationId = plan.request.operationId;
    const creation = resolveCreateWorkflow(context.caller, workflowEntryOf(plan, plan.snapshot), plan.snapshot, operationId);
    assertRegisteredCompassDocument(plan.request.workflow);
    assertRegisteredPlanDocuments(plan.request.workflow);

    assertExecutionToken(request.expected, {
      kind: "root",
      storeId: tx.storeId,
      epoch: tx.epoch,
      key: [],
      revision: tx.execution.revision,
    });

    // Plan-target ownership is one rule read from the HOLDER side for every
    // requester: only a PLAN lifecycle owns an executable plan target. An
    // iteration row never counts as an owner, so it neither blocks a plan
    // lifecycle from taking the target nor makes the registration ambiguous;
    // it is refused only when a plan lifecycle already owns that target. Two
    // iterations may carry the same reviewed plan row.
    // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md
    const planIds = plan.snapshot.plans.flatMap(rowPlanIds);
    const planOwner = tx.db.prepare(
      "select p.workflow_id as workflow_id, p.plan_id as plan_id from execution_plans p " +
        "join execution_registry r on r.workflow_id = p.workflow_id " +
        "where p.plan_id = ? and p.workflow_id != ? and json_extract(r.entry_json, '$.type') = 'plan' limit 1",
    );
    for (const planId of planIds) {
      const holder = planOwner.get(planId, plan.workflowId) as { workflow_id?: unknown } | undefined;
      if (holder !== undefined && typeof holder.workflow_id === "string") {
        throw new ExecutionError(
          "execution.plan-target-conflict",
          `plan ${JSON.stringify(planId)} is already executed by ACTIVE workflow ${JSON.stringify(holder.workflow_id)}. ` +
            "One plan target has one executing workflow; register a workflow for a different plan id, or continue the existing workflow. Nothing was created.",
          { plan_id: planId, workflow_id: holder.workflow_id },
        );
      }
    }

    // Create-only admission: a workflow identity another lifecycle already
    // holds is a deterministic conflict, so it is refused BEFORE any write.
    // `writeExecutionCreation` remains the authoritative check at finalization;
    // admitting it here is what keeps a duplicate from writing an effect and
    // then reporting an unresumable partial. The wording is kept identical to
    // that guard deliberately.
    // simplify: a second copy of the create-only guard, not yet composable
    // because execution-store keeps `assertWorkflowIdentityIsNew` private.
    // upgrade: export `assertWorkflowIdentityIsNew` from execution-store and
    // compose the guard, or when a third copy would be required.
    const existing = tx.db
      .prepare("select revision from execution_workflows where workflow_id = ?")
      .get(plan.workflowId) as { revision?: unknown } | undefined;
    if (existing !== undefined) {
      throw new ExecutionError(
        "execution.not-empty",
        `execution_workflows already holds workflow ${plan.workflowId} (revision ${String(existing.revision)}). A workflow ` +
          `identity is create-only: re-creating it never restores registry membership, resets revisions or rewrites its ` +
          `rows. Nothing was created.`,
      );
    }

    const now = new Date().toISOString();
    const result: RegistrationReceipt = { operationId, workflowId: plan.workflowId };
    writeExecutionCreation(tx, { caller: context.caller, creation, now });
    writeOperationReceipt(tx, {
      operationId,
      requestHash,
      workflowId: plan.workflowId,
      planId: null,
      now,
      // see docs/specs/architecture/store-authority.md - The receipt carries the intent it was committed under, so a
      // retry after the documents are gone reconstructs that intent instead of the repairable live header.
      receipt: {
        data: result,
        token: executionRootTokenOf(tx),
        storeId: tx.storeId,
        epoch: tx.epoch,
        registration_intent: { actor: identity.actor, workflow: identity.workflow },
      },
    });
    return result;
  });
}

function replayOrRootToken(
  tx: ExecutionTransaction,
  input: {
    operationId: string;
    requestHash: string;
    workflowId: string;
    replayHashes: string[];
    legacyOperationIds: string[];
  },
): { replayed: RegistrationReceipt } | { expected: ExecutionToken } {
  const lookup = (operationId: string) =>
    readOperationReplay<RegistrationReceipt>(tx, {
      operationId,
      requestHash: input.requestHash,
      legacyRequestHash: input.replayHashes,
      workflowId: input.workflowId,
      planId: null,
      token: { kind: "root", key: [] },
    });
  const replayed = lookup(input.operationId);
  if (replayed !== null) return { replayed: replayed.data };
  for (const legacyOperationId of input.legacyOperationIds) {
    const legacyReplayed = lookup(legacyOperationId);
    if (legacyReplayed !== null) return { replayed: legacyReplayed.data };
  }
  return { expected: executionRootTokenOf(tx) };
}

/**
 * Register a shipped workflow on the ACTIVE store. The root token is read from
 * one execution transaction, and `commitExecutionRegistration` rechecks it under
 * its own transaction.
 *
 * §4.1 the recorded receipt is resolved BEFORE the optional supplied
 * expectation is enforced: an identical retry after a lost response
 * re-presents the token its own first attempt already advanced, so it must
 * replay rather than be judged stale. A supplied expectation is a constraint on
 * a NEW registration attempt, never a veto over an already-recorded operation.
 */
export async function registerShippedExecution(
  context: ExecutionContext,
  input: {
    actor: string;
    workflow: RegistrationWorkflow;
    operationId?: string;
    expected?: ExecutionToken;
  },
): Promise<RegistrationReceipt> {
  const drafted = canonicalRegistrationIdentity({
    operationId: input.operationId ?? "request-derived",
    actor: input.actor,
    workflow: input.workflow,
  });
  const identity: RegistrationRequest = {
    operationId: input.operationId ?? derivedOperationId({ actor: input.actor, workflow: drafted.workflow }),
    actor: input.actor,
    workflow: drafted.workflow,
  };
  const replayForms = registrationReplayForms(context.caller, identity);
  const replayHashes = replayForms.map((form) => form.hash);
  const requestHash = replayHashes[0]!;
  const legacyOperationIds =
    input.operationId === undefined ? legacyDerivedOperationIds(input.actor, identity) : [];
  const preflight = await withExecutionTransaction<{ replayed: RegistrationReceipt } | { expected: ExecutionToken }>(
    context,
    (tx) => {
      const replay = replayOrRootToken(tx, {
        operationId: identity.operationId,
        requestHash,
        workflowId: identity.workflow.workflowId,
        replayHashes,
        legacyOperationIds,
      });
      if ("replayed" in replay) return replay;
      if (input.workflow.kind === "plan") {
        const options: unknown = input.workflow.options;
        if (isPlainObject(options) && typeof options.harnessDir === "string" && isPlainObject(options.plan)) {
          const { file, id, title } = options.plan;
          if (typeof file === "string") {
            derivePlanRegistration({
              harnessDir: options.harnessDir,
              plan: { file, ...(typeof id === "string" ? { id } : {}), ...(typeof title === "string" ? { title } : {}) },
            });
          }
        }
      }
      const expected = replay.expected;
      if (input.expected !== undefined) {
        assertExecutionToken(input.expected, {
          kind: "root",
          storeId: tx.storeId,
          epoch: tx.epoch,
          key: [],
        });
        if (input.expected !== expected) {
          throw new ExecutionError(
            "execution.stale-token",
            "the supplied root expectation is not this store's current execution token. Re-read the current root token " +
              "with `mstar status validate` (output field data.token) and retry with it; an operation id already committed " +
              "for this intent replays instead of being refused.",
          );
        }
      }
      return { expected };
    },
  );
  if ("replayed" in preflight) return preflight.replayed;
  return commitExecutionRegistration(context, { ...identity, expected: preflight.expected });
}
