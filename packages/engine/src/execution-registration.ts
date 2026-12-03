/**
 * §7 the ACTIVE registration route: one transaction publishes the execution
 * lifecycle of a reviewed workflow — its header, registry membership, plan rows
 * and their sealed frozen inputs, plus the operation receipt. A registration
 * writes execution rows only: no document registry, delta, binding or revision
 * counter is involved, and `prepare` is the one writer that freezes Git inputs.
 *
 * A failure anywhere — a refused document proof, a foreign identity, a
 * `SQLITE_BUSY` timeout, a process crash — rolls back the whole thing, so a
 * half-written lifecycle is never visible and nothing reports success for a
 * registration that did not commit.
 */
import {
  assertRegisteredCompassDocument,
  assertRegisteredPlanDocuments,
  canonicalRegistrationIdentity,
  normalizeIterationPlanPaths,
  resolveRegistrationPlan,
  workflowEntryOf,
  type RegistrationReceipt,
  type RegistrationRequest,
  type RegistrationWorkflow,
} from "./execution-registration-request.js";
import { isPlainObject } from "./coordination-write.js";
import {
  ExecutionError,
  assertActiveExecutionAuthority,
  assertExecutionToken,
  executionRootTokenOf,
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
import { selectSemanticFields, type SemanticSelection } from "./recovery-intent.js";
import { createHash } from "node:crypto";
import { derivePlanRegistration, stableJson } from "./workflow.js";

/** §3.1: the operation kind this verb hashes its request under. */
const COMMIT_REGISTRATION_OPERATION = "commitExecutionRegistration";

/**
 * §4.2 the semantic selection of one registration intent: the reviewed workflow
 * and the actor attributed to every published row.
 *
 * `operationId` is the replay address and the root token is a checked
 * constraint rather than business intent. The fingerprint therefore remains
 * actor + canonical workflow. Retries with that same intent replay; a changed
 * intent conflicts (A13).
 */
const REGISTRATION_SEMANTICS: SemanticSelection = ["actor", "workflow"];

/**
 * §3.1/§4.2 the canonical envelope of one semantic selection. E01's published
 * rule for a selected path is "a path that is absent or `undefined` contributes
 * nothing; a path present with any other value — `null` included — is part of
 * the selection"; this applies that rule at every depth of the whole-subtree
 * paths this verb selects.
 *
 * It matters on the sparse route: a transport that builds the producer call
 * field-by-field from optional inputs (`plan.id`/`plan.title`) may pass an
 * explicit `undefined`, and `derivePlanRegistration` derives exactly that field.
 * Without this step the same omission would be ACCEPTED by the derivation and
 * REFUSED by the fingerprint as `execution.canonical-value`, i.e. one route
 * answering one intent two ways. A non-plain object and an `undefined` ARRAY
 * element are left exactly as they are, so a class instance or a hole in the
 * reviewed workflow still refuses as a non-canonical value instead of being
 * silently rewritten into a different request.
 */
function canonicalIntent(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalIntent);
  if (!isPlainObject(value)) return value;
  const envelope: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) envelope[key] = canonicalIntent(entry);
  }
  return envelope;
}

/**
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

/**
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

/** The operation id a registration derives from its intent: the intent's stable form, hashed. */
function derivedOperationId(intent: { actor: string; workflow: RegistrationWorkflow }): string {
  return `op-${createHash("sha256").update(stableJson(intent), "utf8").digest("hex").slice(0, 24)}`;
}

/**
 * The derived operation ids previous releases recorded for the same intent: the
 * derivation over the identity forms those releases hashed. The live derivation
 * keeps the caller's compass spelling, so a non-canonical spelling now derives a
 * DIFFERENT id than the receipt an earlier release committed — the retry looks
 * its receipt up under every prior id instead. Empty when this call has no
 * distinct older form: a plan intent had none, and a pointer that no longer
 * resolves cannot have produced a legacy receipt this call can match (same rule
 * as `legacyRegistrationRequestHash`).
 */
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
  // §4.1 identity BEFORE the pointers are resolved: plan-row pointers are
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
        `Upgrade required: mstar store upgrade --operator <name>.`,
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
      receipt: { data: result, token: executionRootTokenOf(tx), storeId: tx.storeId, epoch: tx.epoch },
    });
    return result;
  });
}

/**
 * The replay lookup of one shipped registration, on a transaction the caller
 * already owns: the committed receipt of any accepted operation id, or the root
 * token a NEW registration must present.
 */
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
export async function registerShippedCatalogExecution(
  context: ExecutionContext,
  input: {
    actor: string;
    workflow: RegistrationWorkflow;
    operationId?: string;
    expected?: ExecutionToken;
  },
): Promise<RegistrationReceipt> {
  // The operation id (supplied or derived) and the request fingerprint are
  // taken from the request's IDENTITY form: plan-row pointers canonical, as the
  // previous release hashed them, and the compass in the caller's own spelling,
  // so a re-spelled plan pointer keeps its derived id and a dangling alias
  // still replays (I-000868, PR #578). The stored pointer and the
  // new-registration proof stay canonical inside the commit.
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
  // Only a DERIVED id moved with the identity forms: a caller-supplied id keeps
  // its single lookup plus the legacy fingerprints.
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
      // A NEW operation proves the selected plan document before its token
      // constraint: the document's H1 is the registration authority (R1), so a
      // declared title that contradicts it is reported as that title constraint
      // rather than as a stale token. A replay above already returned its
      // recorded receipt, so a committed registration still replays after its
      // document was deleted or edited (I-000868).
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
