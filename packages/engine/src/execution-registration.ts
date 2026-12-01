import {
  CatalogError,
  linkCatalogEntitiesOn,
  readCatalogStoreVersionsOn,
  registerCatalogEntityOn,
  type CatalogEntityInput,
  type CatalogKey,
  type CatalogLinkInput,
  type CatalogReceipt,
  type ComposedStoreRevision,
} from "./catalog.js";
import {
  advanceCollaborationRevision,
  hasPreparedCompositeIntent,
  noteOutstandingAcknowledgement,
  repairCompositeAcknowledgement,
  remoteCompositeOperationId,
  reserveCompositeIntent,
  runCollaborationComposite,
  type CompositeIntent,
  type CompositeKey,
} from "./collaboration-operations.js";
import {
  openCollaborationStore,
  readCollaborationAuthority,
  readRemoteCacheAuthority,
  withRemoteCacheWriteHeld,
  type CollaborationStamp,
} from "./collaboration-store.js";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import { prepareRemoteProjectWrite, readRemoteIntent, type RemoteIntentRead } from "./collaboration-remote.js";
import {
  assertRegisteredCompassDocument,
  assertRegisteredPlanDocuments,
  bindingInputOf,
  canonicalRegistrationIdentity,
  normalizeIterationPlanPaths,
  openSplitJournal,
  pendingRegistrationInTransaction,
  refusePendingRegistration,
  resolveCatalogExecutionPlan,
  withSplitJournal,
  workflowEntryOf,
  writeBinding,
  type CatalogExecutionCatalogDelta,
  type CatalogExecutionPlan,
  type CatalogExecutionReceipt,
  type CatalogExecutionRequest,
  type CatalogExecutionWorkflow,
  type SplitJournal,
} from "./catalog-registration.js";
import { isPlainObject } from "./coordination-write.js";
import { readCatalogPlanSelection } from "./coordination.js";
import { canonicalRegisteredPlanPath } from "./plan-path.js";
import { relative, sep } from "node:path";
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
  type CreationCatalogSelection,
  type ExecutionCaller,
  type ExecutionContext,
  type ExecutionToken,
  type ExecutionTransaction,
} from "./execution-store.js";
import { StoreError, openStore, type StoreDb } from "./store-db.js";
import { selectSemanticFields, type SemanticSelection } from "./recovery-intent.js";
import { createHash } from "node:crypto";
import { derivePlanRegistration, stableJson } from "./workflow.js";

/** §3.1: the operation kind this verb hashes its request under. */
const COMMIT_REGISTRATION_OPERATION = "commitExecutionRegistration";

/**
 * §4.2 the semantic selection of one registration intent: the reviewed workflow,
 * catalog delta and actor attributed to every published row.
 *
 * `operationId` is the replay address; root and catalog expectations are
 * checked constraints rather than business intent. The fingerprint therefore
 * remains actor + canonical workflow + catalog delta. Retries with that same
 * intent replay; a changed intent conflicts (A13).
 */
const REGISTRATION_SEMANTICS: SemanticSelection = ["actor", "workflow", "delta"];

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
 * element are left exactly as they are, so a class instance, a `Date` or a hole
 * in the reviewed delta still refuses as a non-canonical value instead of being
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
function registrationRequestHash(caller: ExecutionCaller, request: CatalogExecutionRequest): string {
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
function legacyRegistrationRequestHash(caller: ExecutionCaller, request: CatalogExecutionRequest): string | null {
  try {
    return registrationRequestHash(caller, normalizeIterationPlanPaths(request));
  } catch {
    return null;
  }
}

/**
 * Every fingerprint a registration may have been committed under: live, pointer-normalized legacy,
 * prior-release delta on the identity form, and prior-release delta on the pointer-normalized form.
 * A prepared or declined reservation records one of these; a changed intent matches none.
 * see docs/specs/architecture/collaboration-authority.md
 */
function deltaEntityKey(entity: CatalogExecutionCatalogDelta["entities"][number]): string {
  return [
    entity.kind,
    entity.id,
    entity.title,
    entity.rootKind,
    entity.relativePath,
    entity.description ?? "",
    entity.documentKind ?? "",
    entity.lifecycle ?? "",
  ].join("\u0000");
}

function deltaLinkKey(link: NonNullable<CatalogExecutionCatalogDelta["links"]>[number]): string {
  return [link.from.kind, link.from.id, link.relation, link.to.kind, link.to.id, link.ordinal ?? 0].join("\u0000");
}

/**
 * Semantic equality with the delta this release generates for the workflow; order is not a fact.
 * see docs/specs/architecture/collaboration-authority.md
 */
function sameRegistrationDelta(supplied: CatalogExecutionCatalogDelta, generated: CatalogExecutionCatalogDelta): boolean {
  if (supplied.binding.catalogKind !== generated.binding.catalogKind) return false;
  if (supplied.binding.catalogId !== generated.binding.catalogId) return false;
  const suppliedEntities = supplied.entities.map(deltaEntityKey).sort();
  const generatedEntities = generated.entities.map(deltaEntityKey).sort();
  if (suppliedEntities.length !== generatedEntities.length) return false;
  if (suppliedEntities.some((entity, index) => entity !== generatedEntities[index])) return false;
  const suppliedLinks = (supplied.links ?? []).map(deltaLinkKey).sort();
  const generatedLinks = (generated.links ?? []).map(deltaLinkKey).sort();
  if (suppliedLinks.length !== generatedLinks.length) return false;
  return suppliedLinks.every((link, index) => link === generatedLinks[index]);
}

type RegistrationReplayForm = Readonly<{ hash: string; request: CatalogExecutionRequest }>;

function registrationReplayForms(
  caller: ExecutionCaller,
  identity: CatalogExecutionRequest,
): RegistrationReplayForm[] {
  const knownUpgrade =
    identity.workflow.kind === "iteration" &&
    sameRegistrationDelta(identity.delta, catalogDeltaFor(identity.workflow));
  const priorDelta = knownUpgrade ? priorReleaseDelta(identity.workflow) : null;
  let normalized: CatalogExecutionRequest | null = null;
  try {
    normalized = normalizeIterationPlanPaths(identity);
  } catch {
    normalized = null;
  }
  const candidates: Array<{ hash: string | null; request: CatalogExecutionRequest }> = [
    { hash: registrationRequestHash(caller, identity), request: identity },
    { hash: legacyRegistrationRequestHash(caller, identity), request: normalized ?? identity },
  ];
  if (priorDelta !== null) {
    candidates.push(
      { hash: registrationRequestHash(caller, { ...identity, delta: priorDelta }), request: { ...identity, delta: priorDelta } },
    );
    if (normalized !== null) {
      candidates.push({
        hash: registrationRequestHash(caller, { ...normalized, delta: priorDelta }),
        request: { ...normalized, delta: priorDelta },
      });
    }
  }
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
function derivedOperationId(intent: {
  actor: string;
  workflow: CatalogExecutionWorkflow;
  delta: CatalogExecutionCatalogDelta;
}): string {
  return `op-${createHash("sha256").update(stableJson(intent), "utf8").digest("hex").slice(0, 24)}`;
}

/**
 * The derived operation id the previous release recorded for the same intent:
 * the same derivation over the LEGACY identity form (compass canonicalized too).
 * The live derivation keeps the caller's compass spelling, so a non-canonical
 * spelling now derives a DIFFERENT id than the receipt the previous release
 * committed — the retry looks its receipt up under both ids instead. Null when
 * this call has no distinct older form: a plan intent had none, and a pointer
 * that no longer resolves cannot have produced a legacy receipt this call can
 * match (same rule as `legacyRegistrationRequestHash`).
 */
/**
 * The derived operation ids previous releases recorded for the same intent: the
 * derivation over the identity forms and delta shapes those releases hashed.
 * The live derivation keeps the caller's compass spelling, so a non-canonical
 * spelling now derives a DIFFERENT id than the receipt an earlier release
 * committed — the retry looks its receipt up under every prior id instead.
 * Empty when this call has no distinct older form: a plan intent had none
 * before the delta widened, and a pointer that no longer resolves cannot have
 * produced a legacy receipt this call can match (same rule as
 * `legacyRegistrationRequestHash`).
 */
function legacyDerivedOperationIds(actor: string, identity: CatalogExecutionRequest): string[] {
  let legacy: CatalogExecutionRequest | null = null;
  try {
    legacy = normalizeIterationPlanPaths(identity);
  } catch {
    legacy = null;
  }
  const candidates: Array<{ workflow: CatalogExecutionWorkflow; delta: CatalogExecutionCatalogDelta }> = [];
  // This release widened the reviewed delta: a pre-upgrade receipt derived its
  // id over the prior, smaller delta.
  const priorIdentityDelta = priorReleaseDelta(identity.workflow);
  if (priorIdentityDelta !== null) candidates.push({ workflow: identity.workflow, delta: priorIdentityDelta });
  if (legacy !== null && legacy.workflow !== identity.workflow) {
    // The pointer-normalized identity form (compass canonicalized too) an even
    // earlier release hashed, under both delta shapes.
    candidates.push({ workflow: legacy.workflow, delta: catalogDeltaFor(legacy.workflow) });
    const priorLegacyDelta = priorReleaseDelta(legacy.workflow);
    if (priorLegacyDelta !== null) candidates.push({ workflow: legacy.workflow, delta: priorLegacyDelta });
  }
  return [...new Set(candidates.map((candidate) => derivedOperationId({ actor, ...candidate })))];
}

/**
 * The catalog delta the previous release reviewed for the same intent: an
 * iteration registration published its iteration entity and binding only —
 * plan-row membership entities, their `plan belongs-to iteration` links and the
 * project links are published by this version. The delta is part of the request
 * fingerprint and the derived operation id, so a committed pre-upgrade
 * registration must be looked up under its own prior form instead of
 * conflicting with its own retry. Null when this release introduced no delta
 * change (a plan intent).
 */
function priorReleaseDelta(workflow: CatalogExecutionWorkflow): CatalogExecutionCatalogDelta | null {
  if (workflow.kind !== "iteration") return null;
  return {
    entities: [{ kind: "iteration", id: workflow.workflowId, title: workflow.workflowId, rootKind: "iterations", relativePath: workflow.workflowId }],
    binding: { catalogKind: "iteration", catalogId: workflow.workflowId },
  };
}

let registrationJournalGapForTest: (() => void) | undefined;
export function setRegistrationJournalGapForTest(callback: (() => void) | undefined): void {
  registrationJournalGapForTest = callback;
}

let registrationSettlementGapForTest: (() => void | Promise<void>) | undefined;
export function setRegistrationSettlementGapForTest(
  callback: (() => void | Promise<void>) | undefined,
): void {
  registrationSettlementGapForTest = callback;
}

let registrationAbsenceGapForTest: (() => void | Promise<void>) | undefined;
export function setRegistrationAbsenceGapForTest(
  callback: (() => void | Promise<void>) | undefined,
): void {
  registrationAbsenceGapForTest = callback;
}

/**
 * §7 register one execution lifecycle together with its reviewed catalog delta,
 * atomically, on an ACTIVE execution authority.
 *
 * ONE transaction publishes all of it: the workflow header, its registry
 * membership, its plan rows, their sealed frozen inputs, every reviewed catalog
 * entity and relation, the workflow's committed catalog binding, and the
 * operation receipt. A failure anywhere — a catalog domain refusal, a foreign
 * identity, a `SQLITE_BUSY` timeout, a process crash — rolls back the whole
 * thing, so neither the catalog nor the execution lifecycle is ever visible
 * without the other, and nothing reports success for a half-written
 * registration.
 *
 * §3.1 the accepted multi-domain transaction advances the SHARED
 * `store_meta.revision` exactly once, however many catalog rows the delta
 * publishes: the catalog rows join the transaction's single advance and the
 * catalog revision advances once per published row. A retry of the same reviewed
 * intent advances none of them and returns its recorded receipt.
 *
 * Refusals, in the order they are evaluated:
 *
 * - `execution.not-active` — the execution authority is not active;
 * - `execution.operation-conflict` — this operation id is already committed for
 *   a different reviewed intent (another producer call, delta or actor);
 * - `catalog.registration-invalid` — a NEW iteration registration names no
 *   non-empty reviewed compass for this workflow; a committed operation id
 *   replays its receipt instead (I-000868);
 * - `plan-path.*` — a NEW iteration registration names a plan row whose
 *   document is missing, unreadable or not that plan's; same replay rule;
 * - `execution.token-kind` / `execution.scope-mismatch` / `store.stale-epoch` /
 *   `execution.stale-token` — `expected` is not this store's CURRENT root token;
 * - `catalog.revision-conflict` — the catalog moved past the revision the delta
 *   was reviewed against (nothing was published);
 * - `catalog.registration-pending` — a legacy journal is still prepared or
 *   execution-written; settle it through abort/purge recovery before retrying;
 * - `execution.not-empty` — the workflow identity already exists (a lifecycle is
 *   create-only), or the supplied snapshot already carries a binding, a lease or
 *   delivery evidence;
 * - `coordination.invalid-input` / `coordination.*` — the producer call or the
 *   caller's scope does not describe a new lifecycle;
 * - the catalog domain's own refusals at publish (`catalog.duplicate`,
 *   `catalog.path-refused`, `catalog.link-refused`, `store.operation-conflict`)
 *   and `catalog.registration-invalid` for a malformed request or delta.
 */
export async function commitExecutionRegistration(
  context: ExecutionContext,
  request: CatalogExecutionRequest & { expected: ExecutionToken },
): Promise<CatalogExecutionReceipt> {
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
  const legacyRequestHash = replayHashes[1] ?? null;

  const preflight = await withExecutionTransaction(context, (tx) => {
    assertActiveExecutionAuthority(
      tx,
      `state: ${tx.execution.authorityState}; registration requires the active execution authority. ` +
        `Upgrade required: mstar store upgrade --operator <name>.`,
    );
    return readOperationReplay<CatalogExecutionReceipt>(tx, {
      operationId: identity.operationId,
      requestHash,
      legacyRequestHash: replayHashes,
      workflowId: identity.workflow.workflowId,
      planId: null,
      token: { kind: "root", key: [] },
    });
  });
  if (preflight !== null) {
    return noteOutstandingAcknowledgement(
      preflight.data,
      await repairCompositeAcknowledgement(context, {
        executionStoreId: preflight.storeId,
        executionEpoch: preflight.epoch,
        operationId: identity.operationId,
      }),
    );
  }

  const remote = resolveCollaborationLocation(context).mode === "remote";
  let remoteSettlements: readonly RegistrationSettlement[] = [];
  let remoteResumeRequest: CatalogExecutionRequest | null = null;
  let remoteAbsentReservations: readonly RegistrationReservation[] = [];
  if (remote) {
    const decision = await prepareRemoteRegistration(context, request, identity, requestHash, replayForms);
    if (decision.kind === "done") return decision.receipt;
    remoteSettlements = decision.settlements;
    remoteResumeRequest = decision.request;
    remoteAbsentReservations = decision.absentReservations;
  }
  const runComposite = (): Promise<CatalogExecutionReceipt> =>
    commitCompositeRegistration(
      context,
      request,
      identity,
      requestHash,
      legacyRequestHash,
      remote,
      remoteSettlements,
      remoteResumeRequest,
    );
  if (remote && remoteAbsentReservations.length > 0) {
    return withAbsentReservationLane(context, remoteAbsentReservations, runComposite);
  }
  return runComposite();
}

async function commitCompositeRegistration(
  context: ExecutionContext,
  request: CatalogExecutionRequest & { expected: ExecutionToken },
  identity: CatalogExecutionRequest,
  requestHash: string,
  legacyRequestHash: string | null,
  remote: boolean,
  remoteSettlements: readonly RegistrationSettlement[],
  remoteResumeRequest: CatalogExecutionRequest | null,
): Promise<CatalogExecutionReceipt> {
  const journalProject = remote ? remoteRegistrationProject(request.workflow) : null;
  if (remote && journalProject === null) {
    throw new CatalogError(
      "catalog.invalid-entity",
      "A remote registration publishes its catalog delta into one project journal, so the reviewed workflow must name " +
        "exactly one project (a plan's `project`, or one iteration project). Split a multi-project iteration into one " +
        "registration per project. Nothing was reserved.",
    );
  }
  const splitJournal = await openSplitJournal(context);
  const prepared = await withSplitJournal(splitJournal, async () => {
    const target = await collaborationStamp(context);
    registrationJournalGapForTest?.();
    return await withExecutionTransaction(context, (tx) => {
      const replayed = readOperationReplay<CatalogExecutionReceipt>(tx, {
        operationId: identity.operationId,
        requestHash,
        legacyRequestHash,
        workflowId: identity.workflow.workflowId,
        planId: null,
        token: { kind: "root", key: [] },
      });
      if (replayed !== null) return { kind: "replay" as const, receipt: replayed };

      const plan = resolveCatalogExecutionPlan(context, remoteResumeRequest ?? request);
      const operationId = plan.request.operationId;
      const creation = resolveCreateWorkflow(context.caller, workflowEntryOf(plan, plan.snapshot), plan.snapshot, operationId);
      if (remote) {
        const pinned = creation.plans.filter((entry) => entry.pin !== null);
        if (pinned.length > 0) {
          throw new StoreError(
            "collaboration.mode-unavailable",
            `Plan ${pinned.map((entry) => entry.planId).join(", ")} carries a catalog pin from a local catalog store, which a ` +
              `remote registration cannot satisfy. Re-register these plans against the provider project, or drop the pin. ` +
              `Nothing was reserved.`,
          );
        }
      }
      assertRegisteredCompassDocument(plan.request.workflow);
      assertRegisteredPlanDocuments(plan.request.workflow);

      assertExecutionToken(request.expected, {
        kind: "root",
        storeId: tx.storeId,
        epoch: tx.epoch,
        key: [],
        revision: tx.execution.revision,
      });

      const pending = pendingRegistrationInTransaction(splitJournal, tx.db, plan.workflowId);
      if (pending !== null) refusePendingRegistration(plan.workflowId, pending);

      // Create-only admission: a workflow identity another lifecycle already
      // holds is a deterministic conflict, so it is refused BEFORE the catalog
      // delta publishes. `writeExecutionCreation` remains the authoritative check
      // at finalization; admitting it here is what keeps a duplicate from
      // publishing an effect and then reporting an unresumable partial. The
      // wording is kept identical to that guard deliberately.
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

      const key: CompositeKey = { executionStoreId: tx.storeId, executionEpoch: tx.epoch, operationId };
      const expectedCatalogRevision = frozenCatalogExpectation(tx, key) ?? plan.request.expectedCatalogRevision;
      const intent: CompositeIntent = {
        key,
        kind: "execution-register",
        requestHash,
        target,
        scope: { workflowId: plan.workflowId, planId: null },
        actor: plan.request.actor,
        expectedExecution: executionRootTokenOf(tx),
        frozenPayload: stableJson({
          operationId,
          actor: plan.request.actor,
          workflow: plan.request.workflow,
          delta: plan.request.delta,
          expectedCatalogRevision,
        }),
      };
      const reservation = reserveCompositeIntent(tx, intent, { revision: tx.execution.revision });
      return {
        kind: "reserved" as const,
        intent: { ...intent, requestHash: reservation.requestHash },
        plan,
        creation,
        expectedCatalogRevision,
      };
    });
  });
  if (prepared.kind === "replay") {
    return noteOutstandingAcknowledgement(
      prepared.receipt.data,
      await repairCompositeAcknowledgement(context, {
        executionStoreId: prepared.receipt.storeId,
        executionEpoch: prepared.receipt.epoch,
        operationId: identity.operationId,
      }),
    );
  }

  const { plan, creation, expectedCatalogRevision } = prepared;
  const pinnedPlanIds = [...new Set(creation.plans.filter((entry) => entry.pin !== null).map((entry) => entry.planId))];
  const selection = remote ? { storeId: null, planIds: [] } : await readCatalogPlanSelection(context.harnessDir, pinnedPlanIds);
  const reviewedPlanIds = (plan.request.delta.entities ?? [])
    .filter((entity) => entity.kind === "plan")
    .map((entity) => entity.id);
  const creationCatalog: CreationCatalogSelection = {
    storeId: selection.storeId,
    planIds: [...new Set([...selection.planIds, ...reviewedPlanIds])],
  };
  return runCollaborationComposite<CatalogExecutionReceipt>(context, prepared.intent, {
    apply(handle) {
      const before = readCatalogStoreVersionsOn(handle.db);
      if (before.catalogRevision !== expectedCatalogRevision) {
        throw new CatalogError(
          "catalog.revision-conflict",
          `the reviewed delta expects catalog revision ${expectedCatalogRevision}, but the collaboration catalog is at ` +
            `${before.catalogRevision}; nothing was registered.`,
        );
      }
      const composed: ComposedStoreRevision = { committedStoreRevision: advanceCollaborationRevision(handle) };
      const entities: PublishedRegistrationEntity[] = [];
      for (const [index, entity] of plan.request.delta.entities.entries()) {
        const receipt = registerCatalogEntityOn(
          handle.db,
          context,
          entity,
          { operationId: `${plan.request.operationId}:entity:${index}`, actor: plan.request.actor },
          composed,
        );
        entities.push({
          reviewed: { kind: entity.kind, id: entity.id },
          published: { kind: receipt.kind, id: receipt.id, revision: receipt.revision },
        });
      }
      for (const [index, link] of (plan.request.delta.links ?? []).entries()) {
        linkCatalogEntitiesOn(
          handle.db,
          context,
          link,
          { operationId: `${plan.request.operationId}:link:${index}`, actor: plan.request.actor },
          composed,
        );
      }
      return stableJson({ catalogRevision: readCatalogStoreVersionsOn(handle.db).catalogRevision, entities });
    },
    async remote(context) {
      const operationId = remoteCompositeOperationId(prepared.intent.key);
      return prepareRemoteProjectWrite(context, {
        projectId: journalProject as string,
        operationId,
        executionKey: { ...prepared.intent.key, operationId },
        reservation: prepared.intent.key,
        next: (current) => {
          const entities = current.catalogEntities as Array<Record<string, unknown>>;
          const nextEntities = [...entities];
          for (const entity of plan.request.delta.entities) {
            const desired = portableCatalogRow(entity);
            const existing = nextEntities.find((row) => row.kind === entity.kind && row.id === entity.id);
            if (existing !== undefined) {
              if (!samePortableCatalogRow(existing, desired)) {
                throw new CatalogError(
                  "catalog.duplicate",
                  `${entity.kind} ${entity.id} is already registered in the observed project with different content; ` +
                    `nothing was enqueued. Settle the reviewed field first with its own remote catalog write ` +
                    `(\`mstar catalog update ${entity.kind} ${entity.id} --project ${journalProject as string} ` +
                    `--expect <observed-revision> --operation-id <uuid> --actor <role>\`), dispatch and confirm that ` +
                    `journal write, re-observe, then reissue this SAME registration: the settled row is adopted ` +
                    `identically instead of rewritten.`,
                );
              }
              continue;
            }
            nextEntities.push(desired);
          }
          const known = new Set(nextEntities.map((row) => `${String(row.kind)}:${String(row.id)}`));
          let nextLinks = [...(current.catalogLinks as Array<Record<string, unknown>>)];
          for (const link of plan.request.delta.links ?? []) {
            for (const endpoint of [link.from, link.to]) {
              if (!known.has(`${endpoint.kind}:${endpoint.id}`)) {
                throw new CatalogError(
                  "catalog.link-refused",
                  `${endpoint.kind} ${endpoint.id} is not registered in the observed project; a dangling link is never published.`,
                );
              }
            }
            const desired = portableCatalogLink(link);
            nextLinks = [...nextLinks.filter((row) => !samePortableLinkEndpoints(row, desired)), desired];
          }
          return { ...current, catalogEntities: nextEntities, catalogLinks: nextLinks };
        },
        origin: {
          verb: "execution-register",
          request: { projectId: journalProject, delta: plan.request.delta },
        },
      });
    },
    finalize(tx, receipt) {
      const facts = remote
        ? remoteRegistrationFacts(receipt.facts, plan.request.delta)
        : registrationEffectFacts(receipt.facts);
      const binding = plan.request.delta.binding;
      const bound = facts.entities.find(
        (entity) => entity.reviewed.kind === binding.catalogKind && entity.reviewed.id === binding.catalogId,
      );
      if (bound === undefined) {
        throw new StoreError(
          "store.corrupt",
          `the committed catalog effect of registration ${JSON.stringify(prepared.intent.key.operationId)} carries no ` +
            `published row for its binding entity ${binding.catalogKind} ${JSON.stringify(binding.catalogId)}; the binding is ` +
            `not written from a guessed identity.`,
        );
      }
      const now = new Date().toISOString();
      if (remote) {
        declineRegistrationSettlements(tx, remoteSettlements, now);
        assertNoOtherPreparedRegistration(tx, plan.workflowId, plan.request.operationId);
      }
      writeExecutionCreation(tx, { caller: context.caller, creation, catalog: creationCatalog, now });
      writeBinding(
        tx.db,
        plan,
        bound.published.id,
        { ...bindingInputOf(plan), id: bound.published.id },
        receipt.catalogRevision,
      );
      const result: CatalogExecutionReceipt = {
        operationId: plan.request.operationId,
        workflowId: plan.workflowId,
        catalogRevision: receipt.catalogRevision,
        recovered: false,
      };
      writeOperationReceipt(tx, {
        operationId: plan.request.operationId,
        requestHash: prepared.intent.requestHash,
        workflowId: plan.workflowId,
        planId: null,
        now,
        receipt: { data: result, token: executionRootTokenOf(tx), storeId: tx.storeId, epoch: tx.epoch },
        allowReservedIntent: true,
      });
      return result;
    },
    remoteIds: () => [remoteCompositeOperationId(prepared.intent.key)],
    abandonedRetry:
      `reissue this registration for the same workflow under a NEW operation id; remote registration is local execution ` +
      `only, so the new operation creates the local lifecycle without applying the abandoned provider effect`,
  });
}

type PublishedRegistrationEntity = Readonly<{
  reviewed: CatalogKey;
  published: Readonly<{ kind: string; id: string; revision: number }>;
}>;

type RegistrationReservation = Readonly<{ operationId: string; remoteOperationId: string; requestHash: string }>;
type RemoteEffectState = RemoteIntentRead | "absent";

function errorCode(error: unknown): string | null {
  if (error === null || typeof error !== "object" || !("code" in error)) return null;
  return typeof error.code === "string" ? error.code : null;
}

function preparedRegistrationRows(
  db: StoreDb,
  storeId: string,
  epoch: number,
  workflowId: string,
): RegistrationReservation[] {
  const rows = db
    .prepare(
      "select operation_id, request_hash from execution_collaboration_intents where execution_store_id = ? " +
        "and execution_epoch = ? and phase = 'prepared' and kind = 'execution-register' and workflow_id = ? " +
        "order by created_at, operation_id",
    )
    .all(storeId, epoch, workflowId) as Array<{ operation_id?: unknown; request_hash?: unknown }>;
  return rows.flatMap((row) => {
    if (typeof row.operation_id !== "string" || typeof row.request_hash !== "string") return [];
    return [
      {
        operationId: row.operation_id,
        remoteOperationId: remoteCompositeOperationId({
          executionStoreId: storeId,
          executionEpoch: epoch,
          operationId: row.operation_id,
        }),
        requestHash: row.request_hash,
      },
    ];
  });
}

async function preparedRegistrationReservations(
  context: ExecutionContext,
  workflowId: string,
): Promise<RegistrationReservation[]> {
  const handle = await openStore(context, "read");
  try {
    return preparedRegistrationRows(handle.db, handle.storeId, handle.epoch, workflowId);
  } finally {
    handle.close();
  }
}

type DeclinedRegistration = Readonly<{
  requestHash: string;
  code: string;
  message: string;
  details: Record<string, unknown>;
}>;

function declinedRegistrationRow(
  db: StoreDb,
  storeId: string,
  epoch: number,
  workflowId: string,
  operationId: string,
): DeclinedRegistration | null {
  const row = db
    .prepare(
      "select request_hash, cause_code, cause_message, cause_details_json from execution_collaboration_intents " +
        "where execution_store_id = ? and execution_epoch = ? and phase = 'declined' and kind = 'execution-register' " +
        "and workflow_id = ? and operation_id = ?",
    )
    .get(storeId, epoch, workflowId, operationId) as
    | { request_hash?: unknown; cause_code?: unknown; cause_message?: unknown; cause_details_json?: unknown }
    | undefined;
  if (row === undefined) return null;
  let details: Record<string, unknown> = {};
  if (typeof row.cause_details_json === "string") {
    try {
      const parsed: unknown = JSON.parse(row.cause_details_json);
      if (isPlainObject(parsed)) details = parsed;
    } catch {
      details = {};
    }
  }
  return {
    requestHash: typeof row.request_hash === "string" ? row.request_hash : "",
    code: typeof row.cause_code === "string" && row.cause_code !== "" ? row.cause_code : "collaboration.operation-partial",
    message:
      typeof row.cause_message === "string" && row.cause_message !== ""
        ? row.cause_message
        : `registration operation ${JSON.stringify(operationId)} was declined before any effect`,
    details,
  };
}

function assertNoOtherPreparedRegistration(
  tx: ExecutionTransaction,
  workflowId: string,
  operationId: string,
): void {
  const rows = tx.db
    .prepare(
      "select operation_id from execution_collaboration_intents where execution_store_id = ? and execution_epoch = ? " +
        "and phase = 'prepared' and kind = 'execution-register' and workflow_id = ? and operation_id != ? " +
        "order by created_at",
    )
    .all(tx.storeId, tx.epoch, workflowId, operationId) as Array<{ operation_id?: unknown }>;
  const pending = rows.flatMap((row) => (typeof row.operation_id === "string" ? [row.operation_id] : []));
  if (pending.length === 0) return;
  throw new StoreError(
    "collaboration.operation-partial",
    `workflow ${JSON.stringify(workflowId)} still has other prepared registration operations ` +
      `${pending.map((id) => JSON.stringify(id)).join(", ")}. This confirmed settlement is not finalized until every ` +
      `sibling reservation is settled; nothing was written.`,
    {
      operation_id: operationId,
      pending_operations: pending,
      recovery:
        `Inspect each listed operation with \`mstar store collaboration remote outbox-show --harness <abs> ` +
        `--operation <uuid>\`. An enqueued or unconfirmed sibling must be dispatched with ` +
        `\`mstar store collaboration remote outbox-dispatch --harness <abs> --operation <uuid>\` and receipted with ` +
        `\`mstar store collaboration remote outbox-receipt --harness <abs> --input <file|->\` until confirmed; a ` +
        `conflicted sibling must be resolved. Only absent, confirmed or abandoned siblings can be settled by the ` +
        `canonical registration. Then reissue this canonical operation id.`,
    },
  );
}

async function declinedRegistrationReservation(
  context: ExecutionContext,
  workflowId: string,
  operationId: string,
): Promise<DeclinedRegistration | null> {
  const handle = await openStore(context, "read");
  try {
    return declinedRegistrationRow(handle.db, handle.storeId, handle.epoch, workflowId, operationId);
  } finally {
    handle.close();
  }
}

/**
 * The settled effect of one reservation: a conflict taken over by a reviewed
 * `outbox-resolve` replacement is read through `resolvedBy` to its terminal
 * intent, with a cycle guard. The first id being absent is the unfrozen case;
 * a missing replacement in a recorded chain is corruption and refuses.
 * see docs/specs/architecture/collaboration-authority.md
 */
async function remoteEffectState(
  context: ExecutionContext,
  remoteOperationId: string,
): Promise<RemoteEffectState> {
  const visited = new Set<string>();
  let cursor = remoteOperationId;
  for (;;) {
    if (visited.has(cursor)) {
      throw new StoreError(
        "collaboration.unreadable",
        `the outbox replacement chain from ${JSON.stringify(remoteOperationId)} loops at ${JSON.stringify(cursor)}; ` +
          `the settled provider effect cannot be classified. Nothing was registered.`,
        { operation_id: remoteOperationId, cycle_at: cursor },
      );
    }
    visited.add(cursor);
    let read: RemoteIntentRead;
    try {
      read = await readRemoteIntent(context, cursor);
    } catch (error) {
      if (errorCode(error) === "remote.intent-not-found" && cursor === remoteOperationId) return "absent";
      throw error;
    }
    if (read.state !== "conflict" || read.resolvedBy === null) return read;
    cursor = read.resolvedBy;
  }
}

function unfrozenRegistrationCause(operationId: string): Readonly<{
  code: string;
  message: string;
  details: Record<string, unknown>;
}> {
  return {
    code: "collaboration.operation-partial",
    message:
      `Prepared registration operation ${JSON.stringify(operationId)} froze no provider effect before it was ` +
      `interrupted, so it was settled locally without a provider intent; remote registration is execution-only.`,
    details: {
      operation_id: operationId,
      recovery: localRegistrationRetryRecovery(),
    },
  };
}

function supersededRegistrationCause(
  operationId: string,
  supersededBy: string,
): Readonly<{ code: string; message: string; details: Record<string, unknown> }> {
  return {
    code: "collaboration.operation-partial",
    message:
      `Registration operation ${operationId} is superseded by ${supersededBy}; its confirmed provider effect is ` +
      `durable and is never re-sent.`,
    details: {
      operation_id: operationId,
      superseded_by: supersededBy,
      recovery:
        `Registration operation ${supersededBy} owns this workflow. The confirmed provider effect of ` +
        `${operationId} remains durable and is never re-sent; use a NEW operation id only for a different workflow.`,
    },
  };
}

type RegistrationCause = Readonly<{ code: string; message: string; details: Record<string, unknown> }>;

type RegistrationSettlement = Readonly<{
  reservation: RegistrationReservation;
  cause: RegistrationCause;
}>;

/**
 * Decline the given prepared reservations inside the caller's transaction; returns the ids actually settled.
 * see docs/specs/architecture/collaboration-authority.md
 */
function declineRegistrationSettlements(
  tx: ExecutionTransaction,
  settlements: readonly RegistrationSettlement[],
  now: string,
): Set<string> {
  const settled = new Set<string>();
  if (settlements.length === 0) return settled;
  const update = tx.db.prepare(
    "update execution_collaboration_intents set phase = 'declined', cause_code = ?, cause_message = ?, " +
      "cause_details_json = ?, updated_at = ? where execution_store_id = ? and execution_epoch = ? " +
      "and operation_id = ? and phase = 'prepared'",
  );
  for (const settlement of settlements) {
    const result = update.run(
      settlement.cause.code,
      settlement.cause.message,
      JSON.stringify(settlement.cause.details),
      now,
      tx.storeId,
      tx.epoch,
      settlement.reservation.operationId,
    ) as { changes?: number | bigint };
    if (Number(result.changes) > 0) settled.add(settlement.reservation.operationId);
  }
  return settled;
}

function localRegistrationRetryRecovery(): string {
  return (
    `Remote registration is local execution only: reissue this registration for the same workflow under a NEW ` +
    `operation id; the new operation creates the local lifecycle without applying or re-sending the declined ` +
    `provider effect.`
  );
}

function registrationIntentConflict(
  operationId: string,
  recordedFingerprint: string,
  requestedFingerprint: string | null,
): ExecutionError {
  return new ExecutionError(
    "execution.operation-conflict",
    `operation id ${JSON.stringify(operationId)} is reserved for a different reviewed registration (actor, ` +
      `workflow or payload differs from the recorded fingerprint). Reissue the original intent under this operation ` +
      `id, or use a NEW operation id for a different intent. Nothing was registered.`,
    {
      operation_id: operationId,
      recorded_fingerprint: recordedFingerprint,
      requested_fingerprint: requestedFingerprint,
      recovery:
        "Reissue the original registration intent under this operation id, or use a NEW operation id for a different " +
        "actor, workflow or payload.",
    },
  );
}

function declinedRegistrationReplay(
  operationId: string,
  declined: DeclinedRegistration,
  acceptedHashes: ReadonlyArray<string | null>,
): Error & { code: string; details: Record<string, unknown> } {
  const hashes = acceptedHashes.filter((hash): hash is string => typeof hash === "string");
  if (!hashes.includes(declined.requestHash)) {
    throw registrationIntentConflict(operationId, declined.requestHash, hashes[0] ?? null);
  }
  const supersededBy = typeof declined.details.superseded_by === "string" ? declined.details.superseded_by : null;
  const recovery =
    supersededBy === null
      ? localRegistrationRetryRecovery()
      : `This reservation was superseded by canonical registration operation ${JSON.stringify(supersededBy)}, which ` +
        `created the workflow. Operation ${JSON.stringify(operationId)} is closed; its provider intent record is ` +
        `retained and is never re-sent. No further action is required for this operation id.`;
  const message =
    supersededBy === null
      ? `${declined.message} ${recovery}`
      : `Registration operation ${JSON.stringify(operationId)} was superseded by canonical operation ` +
        `${JSON.stringify(supersededBy)}, which created the workflow. This operation id is closed and cannot create ` +
        `or finalize another lifecycle.`;
  const error = new Error(message) as Error & {
    code: string;
    details: Record<string, unknown>;
  };
  error.name = "RecordedCompositeRefusal";
  error.code = declined.code;
  error.details = {
    ...declined.details,
    operation_id: operationId,
    phase: "declined",
    recovery,
  };
  return error;
}

function pendingRegistrationRefusal(
  workflowId: string,
  pendingOperationId: string,
  requestedOperationId: string,
): StoreError {
  return new StoreError(
    "collaboration.operation-partial",
    `workflow ${JSON.stringify(workflowId)} still has prepared registration operation ` +
      `${JSON.stringify(pendingOperationId)}; a different operation id (${JSON.stringify(requestedOperationId)}) ` +
      `cannot start another lifecycle for it. Reissue this same registration with --operation ` +
      `${pendingOperationId}: that resumes the frozen provider intent until it is confirmed, and no second workflow ` +
      `is created. Nothing was registered.`,
    {
      operation_id: pendingOperationId,
      requested_operation_id: requestedOperationId,
      recovery:
        `Reissue the same registration with --operation ${pendingOperationId}, dispatch and confirm its frozen provider ` +
        `intent, then reissue it again under that same operation id to finalize the local lifecycle.`,
    },
  );
}

type RegistrationJournal = Readonly<{ splitJournal: SplitJournal | null; checked: boolean }>;

const JOURNAL_FALLBACK_CODES = new Set([
  "collaboration.not-initialized",
  "collaboration.repo-identity-unresolved",
  "collaboration.stale-binding",
  "collaboration.upgrade-required",
  "collaboration.cutover-required",
  "collaboration.unreadable",
  "collaboration.not-active",
  "store.corrupt",
  "store.schema-drift",
  "store.schema-unsupported",
  "store.not-initialized",
]);

let registrationJournalOpenerForTest: (() => Promise<SplitJournal | null>) | undefined;
export function setRegistrationJournalOpenerForTest(
  opener: (() => Promise<SplitJournal | null>) | undefined,
): void {
  registrationJournalOpenerForTest = opener;
}

async function openRegistrationJournal(context: ExecutionContext): Promise<RegistrationJournal> {
  try {
    const opened = registrationJournalOpenerForTest === undefined
      ? await openSplitJournal(context)
      : await registrationJournalOpenerForTest();
    return { splitJournal: opened, checked: true };
  } catch (error) {
    const code = errorCode(error);
    if (code !== null && JOURNAL_FALLBACK_CODES.has(code)) {
      return { splitJournal: null, checked: false };
    }
    throw error;
  }
}

async function withRegistrationJournal<T>(
  context: ExecutionContext,
  run: (journal: RegistrationJournal) => Promise<T>,
): Promise<T> {
  const journal = await openRegistrationJournal(context);
  try {
    return await run(journal);
  } finally {
    journal.splitJournal?.close();
  }
}

class RegistrationSettlementFailure {
  constructor(readonly cause: unknown) {}
}

/**
 * Hold the remote-cache write lane from the absence proof through the execution settlement commit.
 * see docs/specs/architecture/collaboration-authority.md
 */
async function withAbsentReservationLane<T>(
  context: ExecutionContext,
  reservations: readonly RegistrationReservation[],
  run: () => Promise<T>,
): Promise<T> {
  if (reservations.length === 0) return run();
  try {
    return await withRemoteCacheWriteHeld(context, async (handle) => {
      const durable = reservations.filter(
        (reservation) =>
          handle.db
            .prepare("select 1 as found from remote_outbox where operation_id = ?")
            .get(reservation.remoteOperationId) !== undefined,
      );
      if (durable.length > 0) {
        throw new StoreError(
          "collaboration.operation-partial",
          `unfrozen sibling ${durable.map((entry) => JSON.stringify(entry.operationId)).join(", ")} now holds a frozen ` +
            `provider intent, so it cannot be declined as unfrozen. Nothing was settled.`,
          {
            operation_ids: durable.map((entry) => entry.operationId),
            recovery:
              "Reissue this registration after the frozen sibling is dispatched and confirmed or resolved; a frozen " +
              "provider intent is never orphaned.",
          },
        );
      }
      try {
        return await run();
      } catch (error) {
        throw new RegistrationSettlementFailure(error);
      }
    });
  } catch (error) {
    if (error instanceof RegistrationSettlementFailure) throw error.cause;
    if (errorCode(error) === "collaboration.operation-partial") throw error;
    throw new StoreError(
      "collaboration.operation-partial",
      `the remote-cache lane could not prove the unfrozen reservations absent (${errorCode(error) ?? "unreadable cache"}); ` +
        `nothing was settled.`,
      {
        recovery:
          "Repair the remote cache lane, then reissue this registration; a clean registration with no unfrozen " +
          "reservation does not require this lane.",
      },
    );
  }
}

async function prepareRemoteRegistration(
  context: ExecutionContext,
  request: CatalogExecutionRequest & { expected: ExecutionToken },
  identity: CatalogExecutionRequest,
  requestHash: string,
  replayForms: readonly RegistrationReplayForm[],
): Promise<
  | { kind: "done"; receipt: CatalogExecutionReceipt }
  | {
      kind: "resume";
      settlements: readonly RegistrationSettlement[];
      absentReservations: readonly RegistrationReservation[];
      request: CatalogExecutionRequest;
    }
> {
  const replayHashes = replayForms.map((form) => form.hash);
  const workflowId = identity.workflow.workflowId;
  const declined = await declinedRegistrationReservation(context, workflowId, identity.operationId);
  if (declined !== null) throw declinedRegistrationReplay(identity.operationId, declined, replayHashes);

  const pending = await preparedRegistrationReservations(context, workflowId);
  if (pending.length === 0) {
    return withRegistrationJournal(context, async (journal) => ({
      kind: "done",
      receipt: await commitRemoteExecutionRegistration(context, request, identity, requestHash, replayHashes, [], journal),
    }));
  }
  const canonical = pending[0]!;
  if (canonical.operationId !== identity.operationId) {
    throw pendingRegistrationRefusal(workflowId, canonical.operationId, identity.operationId);
  }
  const matchedForm = replayForms.find((form) => form.hash === canonical.requestHash);
  if (matchedForm === undefined) {
    throw registrationIntentConflict(identity.operationId, canonical.requestHash, replayHashes[0] ?? null);
  }

  const states: Array<{ reservation: RegistrationReservation; state: RemoteEffectState }> = [];
  for (const reservation of pending) {
    states.push({ reservation, state: await remoteEffectState(context, reservation.remoteOperationId) });
  }
  await registrationAbsenceGapForTest?.();
  const requested = states[0]!;
  const absentReservations: RegistrationReservation[] = [];
  const absentSettlements: RegistrationSettlement[] = [];
  const terminalSettlements: RegistrationSettlement[] = [];
  for (const sibling of states.slice(1)) {
    if (sibling.state === "absent") {
      absentReservations.push(sibling.reservation);
      absentSettlements.push({
        reservation: sibling.reservation,
        cause: unfrozenRegistrationCause(sibling.reservation.operationId),
      });
    } else if (sibling.state.state === "confirmed" || sibling.state.state === "abandoned") {
      terminalSettlements.push({
        reservation: sibling.reservation,
        cause: supersededRegistrationCause(sibling.reservation.operationId, canonical.operationId),
      });
    }
  }
  if (requested.state === "absent") {
    absentReservations.unshift(canonical);
    absentSettlements.unshift({ reservation: canonical, cause: unfrozenRegistrationCause(canonical.operationId) });
    return withRegistrationJournal(context, async (journal) => ({
      kind: "done",
      receipt: await withAbsentReservationLane(context, absentReservations, () =>
        commitRemoteExecutionRegistration(
          context,
          request,
          identity,
          requestHash,
          replayHashes,
          [...absentSettlements, ...terminalSettlements],
          journal,
        ),
      ),
    }));
  }
  return {
    kind: "resume",
    settlements: [...absentSettlements, ...terminalSettlements],
    absentReservations,
    request: matchedForm.request,
  };
}

/**
 * The execution-only remote registration: a remote checkout keeps its catalog
 * on the provider, so a registration with no frozen provider effect commits the
 * local lifecycle and its receipt without a catalog delta, a composite
 * reservation, a catalog binding or a provider intent. Prepared reservations
 * that froze no provider effect are settled in the same transaction.
 * see docs/specs/architecture/collaboration-authority.md
 */
async function commitRemoteExecutionRegistration(
  context: ExecutionContext,
  request: CatalogExecutionRequest & { expected: ExecutionToken },
  identity: CatalogExecutionRequest,
  requestHash: string,
  replayHashes: readonly string[],
  settlements: readonly RegistrationSettlement[],
  journal: RegistrationJournal,
): Promise<CatalogExecutionReceipt> {
  if (request.expectedCatalogRevision !== 0) {
    throw new CatalogError(
      "catalog.revision-conflict",
      `remote registration is execution-only and has no local catalog revision, so an expectation of ` +
        `${String(request.expectedCatalogRevision)} cannot be satisfied. Omit the catalog expectation or supply 0; ` +
        `nothing was registered.`,
    );
  }
  await registrationSettlementGapForTest?.();
  return withExecutionTransaction(context, (tx) => {
    assertActiveExecutionAuthority(
      tx,
      `state: ${tx.execution.authorityState}; registration requires the active execution authority. ` +
        `Upgrade required: mstar store upgrade --operator <name>.`,
    );
    const replayed = readOperationReplay<CatalogExecutionReceipt>(tx, {
      operationId: identity.operationId,
      requestHash,
      legacyRequestHash: replayHashes,
      workflowId: identity.workflow.workflowId,
      planId: null,
      token: { kind: "root", key: [] },
    });
    if (replayed !== null) return replayed.data;

    const plan = resolveCatalogExecutionPlan(context, request);
    const operationId = plan.request.operationId;
    const creation = resolveCreateWorkflow(context.caller, workflowEntryOf(plan, plan.snapshot), plan.snapshot, operationId);
    const pinned = creation.plans.filter((entry) => entry.pin !== null);
    if (pinned.length > 0) {
      throw new StoreError(
        "collaboration.mode-unavailable",
        `Plan ${pinned.map((entry) => entry.planId).join(", ")} carries a catalog pin from a local catalog store, which a ` +
          `remote registration cannot satisfy. Re-register these plans against the provider project, or drop the pin. ` +
          `Nothing was reserved.`,
      );
    }
    assertRegisteredCompassDocument(plan.request.workflow);
    assertRegisteredPlanDocuments(plan.request.workflow);
    assertExecutionToken(request.expected, {
      kind: "root",
      storeId: tx.storeId,
      epoch: tx.epoch,
      key: [],
      revision: tx.execution.revision,
    });
    if (journal.checked) {
      const pending = pendingRegistrationInTransaction(journal.splitJournal, tx.db, plan.workflowId);
      if (pending !== null) refusePendingRegistration(plan.workflowId, pending);
    }
    const now = new Date().toISOString();
    const settled = declineRegistrationSettlements(tx, settlements, now);
    assertNoOtherPreparedRegistration(tx, plan.workflowId, plan.request.operationId);
    writeExecutionCreation(tx, {
      caller: context.caller,
      creation,
      catalog: { storeId: null, planIds: [] },
      now,
    });
    const result: CatalogExecutionReceipt = {
      operationId,
      workflowId: plan.workflowId,
      catalogRevision: 0,
      recovered: false,
    };
    writeOperationReceipt(tx, {
      operationId,
      requestHash,
      workflowId: plan.workflowId,
      planId: null,
      now,
      receipt: { data: result, token: executionRootTokenOf(tx), storeId: tx.storeId, epoch: tx.epoch },
      ...(settled.has(identity.operationId) ? { allowReservedIntent: true as const } : {}),
    });
    return result;
  });
}


function frozenCatalogExpectation(tx: ExecutionTransaction, key: CompositeKey): number | null {
  const row = tx.db
    .prepare(
      "select frozen_payload from execution_collaboration_intents where execution_store_id = ? and execution_epoch = ? " +
        "and operation_id = ? and phase = 'prepared'",
    )
    .get(key.executionStoreId, key.executionEpoch, key.operationId) as { frozen_payload?: unknown } | undefined;
  if (typeof row?.frozen_payload !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(row.frozen_payload);
    return isPlainObject(parsed) && typeof parsed.expectedCatalogRevision === "number"
      ? parsed.expectedCatalogRevision
      : null;
  } catch {
    return null;
  }
}

function registrationEffectFacts(facts: string): { catalogRevision: number; entities: PublishedRegistrationEntity[] } {
  const parsed: unknown = JSON.parse(facts);
  if (!isPlainObject(parsed) || typeof parsed.catalogRevision !== "number" || !Array.isArray(parsed.entities)) {
    throw new StoreError("store.corrupt", "the committed registration effect carries no readable catalog facts");
  }
  return parsed as unknown as { catalogRevision: number; entities: PublishedRegistrationEntity[] };
}

function remoteRegistrationProject(workflow: CatalogExecutionWorkflow): string | null {
  if (workflow.kind === "plan") {
    const project = workflow.options.project;
    return typeof project === "string" && project.trim() !== "" ? project.trim() : null;
  }
  const declared = workflow.options.projects ?? (workflow.options.project === undefined ? [] : [workflow.options.project]);
  const projects = [...new Set(declared.filter((entry) => typeof entry === "string" && entry.trim() !== ""))];
  return projects.length === 1 ? projects[0]! : null;
}

function portableCatalogRow(entity: CatalogEntityInput): Record<string, unknown> {
  return {
    kind: entity.kind,
    id: entity.id,
    title: entity.title,
    description: entity.description ?? null,
    documentKind: entity.documentKind ?? null,
    lifecycle: entity.lifecycle ?? "active",
    revision: 1,
  };
}

function portableCatalogLink(link: CatalogLinkInput): Record<string, unknown> {
  return {
    fromKind: link.from.kind,
    fromId: link.from.id,
    relation: link.relation,
    toKind: link.to.kind,
    toId: link.to.id,
    ordinal: link.ordinal ?? 0,
  };
}

function samePortableCatalogRow(row: Record<string, unknown>, desired: Record<string, unknown>): boolean {
  const field = (value: unknown): unknown => value ?? null;
  return (
    row.kind === desired.kind &&
    row.id === desired.id &&
    row.title === desired.title &&
    field(row.description) === desired.description &&
    field(row.documentKind) === desired.documentKind &&
    (row.lifecycle ?? "active") === desired.lifecycle
  );
}

function samePortableLinkEndpoints(row: Record<string, unknown>, desired: Record<string, unknown>): boolean {
  return (
    row.fromKind === desired.fromKind &&
    row.fromId === desired.fromId &&
    row.relation === desired.relation &&
    row.toKind === desired.toKind &&
    row.toId === desired.toId
  );
}

function remoteEffectMismatch(
  settled: ReadonlyArray<{ operationId: string; recordId: string | null }>,
  what: string,
  details: Record<string, unknown>,
): StoreError {
  const operations = settled.map((entry) => entry.operationId).join(", ") || "(unrecorded)";
  const records = settled.map((entry) => entry.recordId).filter((id): id is string => id !== null);
  const route =
    `Inspect the settled effect with \`mstar store collaboration remote outbox-show --harness <abs> --operation ` +
    `${settled[0]?.operationId ?? "<uuid>"}\`. This legacy registration is declined and no execution binding is written. ` +
    `Remote registration is local execution only: reissue this registration for the same workflow under a NEW ` +
    `operation id; the new operation creates the local lifecycle without settling provider catalog fields or ` +
    `re-sending the settled effect.`;
  return new StoreError(
    "remote.effect-mismatch",
    `the confirmed provider effect ${operations}${records.length === 0 ? "" : ` (record ${records.join(", ")})`} ${what}, ` +
      `so the reviewed registration's business outcome never fully landed and the execution binding is not written from ` +
      `a guessed identity. ${route}`,
    {
      settled_operations: settled.map((entry) => entry.operationId),
      settled_records: records,
      confirmed_components: settled.map((entry) => `provider:${entry.operationId}`),
      recovery: route,
      ...details,
    },
  );
}

function remoteRegistrationFacts(
  facts: string,
  delta: CatalogExecutionCatalogDelta,
): { catalogRevision: number; entities: PublishedRegistrationEntity[] } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(facts);
  } catch {
    parsed = null;
  }
  if (!isPlainObject(parsed) || !("remote" in parsed) || !Array.isArray(parsed.remote)) {
    throw new StoreError(
      "store.corrupt",
      "the committed remote registration effect carries no readable remote facts",
    );
  }
  const rows = new Map<string, Record<string, unknown>>();
  const links: Array<Record<string, unknown>> = [];
  const settled: Array<{ operationId: string; recordId: string | null }> = [];
  for (const entry of parsed.remote) {
    if (!isPlainObject(entry) || !isPlainObject(entry.event)) {
      throw new StoreError(
        "collaboration.unreadable",
        "the confirmed remote registration effect carries no readable provider event, so it proves no published row",
      );
    }
    const change = entry.event.change;
    if (
      !isPlainObject(change) ||
      change.kind !== "project-replace" ||
      !isPlainObject(change.project) ||
      !Array.isArray(change.project.catalogEntities)
    ) {
      throw new StoreError(
        "collaboration.unreadable",
        "the confirmed remote registration effect is not a readable project journal with catalog rows",
      );
    }
    settled.push({
      operationId: typeof entry.operationId === "string" ? entry.operationId : "(unrecorded)",
      recordId: typeof entry.recordId === "string" ? entry.recordId : null,
    });
    for (const row of change.project.catalogEntities) {
      if (!isPlainObject(row) || typeof row.kind !== "string" || typeof row.id !== "string") continue;
      rows.set(`${row.kind}:${row.id}`, row);
    }
    for (const link of Array.isArray(change.project.catalogLinks) ? change.project.catalogLinks : []) {
      if (isPlainObject(link)) links.push(link);
    }
  }
  for (const entity of delta.entities) {
    const row = rows.get(`${entity.kind}:${entity.id}`);
    if (row === undefined) {
      throw remoteEffectMismatch(settled, `publishes no ${entity.kind} ${JSON.stringify(entity.id)} row`, {
        missing_entity: { kind: entity.kind, id: entity.id },
      });
    }
    if (!samePortableCatalogRow(row, portableCatalogRow(entity))) {
      throw remoteEffectMismatch(
        settled,
        `publishes ${entity.kind} ${JSON.stringify(entity.id)} with different portable content than the reviewed delta`,
        { mismatched_entity: { kind: entity.kind, id: entity.id } },
      );
    }
  }
  for (const link of delta.links ?? []) {
    const desired = portableCatalogLink(link);
    const edges = links.filter((row) => samePortableLinkEndpoints(row, desired)).length;
    if (edges !== 1) {
      throw remoteEffectMismatch(
        settled,
        edges === 0
          ? `publishes no ${link.from.kind} ${JSON.stringify(link.from.id)} ${link.relation} ${link.to.kind} ` +
              `${JSON.stringify(link.to.id)} link`
          : `publishes ${String(edges)} parallel ${link.from.kind} ${JSON.stringify(link.from.id)} ${link.relation} ` +
              `${link.to.kind} ${JSON.stringify(link.to.id)} edges for one reviewed relation`,
        {
          ...(edges === 0 ? { missing_link: { from: { kind: link.from.kind, id: link.from.id }, relation: link.relation, to: { kind: link.to.kind, id: link.to.id } } } : {}),
          link_edges: edges,
        },
      );
    }
  }
  return {
    catalogRevision: 0,
    entities: delta.entities.map((entity) => {
      const row = rows.get(`${entity.kind}:${entity.id}`) as Record<string, unknown>;
      return {
        reviewed: { kind: entity.kind, id: entity.id },
        published: {
          kind: entity.kind,
          id: entity.id,
          revision: typeof row.revision === "number" ? row.revision : 1,
        },
      };
    }),
  };
}

async function collaborationStamp(context: ExecutionContext): Promise<CollaborationStamp> {
  if (resolveCollaborationLocation(context).mode === "remote") {
    const authority = await readRemoteCacheAuthority(context);
    return { repoKey: authority.repoKey, mode: "remote", storeId: authority.storeId, epoch: authority.epoch };
  }
  const handle = await openCollaborationStore(context, "write");
  try {
    return {
      repoKey: handle.authority.repoKey,
      mode: handle.authority.mode,
      storeId: handle.authority.storeId,
      epoch: handle.authority.epoch,
    };
  } finally {
    handle.close();
  }
}

/**
 * Derive the catalog delta from the ACTIVE workflow intent: a plan entity
 * follows its workflow options, an iteration entity its workflow id. The
 * binding follows the workflow's primary association.
 */
function catalogDeltaFor(workflow: CatalogExecutionWorkflow): CatalogExecutionCatalogDelta {
  if (workflow.kind === "plan") {
    // The plan entity's identity, title and catalog LOCATION are derived from
    // the selected document (R1) through the same derivation the snapshot row
    // uses: the reviewed delta states the catalog spelling (plans-root-relative)
    // while the registered row keeps the §4 canonical pointer, and the two can
    // never disagree about which document this registration is.
    const selected = derivePlanRegistration({ harnessDir: workflow.options.harnessDir, plan: workflow.options.plan });
    return {
      entities: [
        {
          kind: "plan",
          id: selected.plan.id,
          title: selected.plan.title,
          rootKind: "plans",
          relativePath: selected.catalogRelativePath,
        },
      ],
      binding: { catalogKind: "plan", catalogId: selected.plan.id },
    };
  }
  // C2/C4: the registration delta is the catalog projection of the reviewed
  // intent — the iteration's plan rows become catalog plan entities with one
  // `plan belongs-to iteration` link each (a catalog relation may not dangle,
  // so the link requires the entity), and every declared project gets one
  // `iteration belongs-to project` link. Plan locations derive from the row
  // pointers WITHOUT reading the documents, so a committed operation still
  // replays after its files are gone (I-000868).
  const planEntities = workflow.options.rows.map((row) => {
    // One resolver for both halves: the catalog location is the plan document's
    // path relative to the plan dir THE RESOLVER derives (same canonical root),
    // never a second plan-dir spelling of the caller's harnessDir.
    const resolved = canonicalRegisteredPlanPath({
      harnessRoot: workflow.options.harnessDir,
      planId: row.id,
      file: row.file,
    });
    return {
      kind: "plan" as const,
      id: row.id,
      title: row.title,
      rootKind: "plans" as const,
      relativePath: relative(resolved.planDir, resolved.planPath).split(sep).join("/"),
    };
  });
  const projects = [...new Set(workflow.options.projects ?? (workflow.options.project === undefined ? [] : [workflow.options.project]))];
  return {
    entities: [
      { kind: "iteration", id: workflow.workflowId, title: workflow.workflowId, rootKind: "iterations", relativePath: workflow.workflowId },
      ...planEntities,
    ],
    links: [
      ...planEntities.map((plan) => ({
        from: { kind: "plan" as const, id: plan.id },
        relation: "belongs-to" as const,
        to: { kind: "iteration" as const, id: workflow.workflowId },
      })),
      ...projects.map((project) => ({
        from: { kind: "iteration" as const, id: workflow.workflowId },
        relation: "belongs-to" as const,
        to: { kind: "project" as const, id: project },
      })),
    ],
    binding: { catalogKind: "iteration", catalogId: workflow.workflowId },
  };
}
/**
 * Register a shipped workflow on the ACTIVE store. The reviewed catalog
 * revision is read from the repository's ACTIVE collaboration lane (the catalog
 * moved there), the root token from one execution transaction, and
 * `commitExecutionRegistration` rechecks both under its own composite.
 *
 * §4.1 the recorded receipt is resolved BEFORE the optional supplied
 * expectations are enforced: an identical retry after a lost response
 * re-presents the tokens its own first attempt already advanced, so it must
 * replay rather than be judged stale. A supplied expectation is a constraint on
 * a NEW registration attempt, never a veto over an already-recorded operation.
 */
export async function registerShippedCatalogExecution(
  context: ExecutionContext,
  input: {
    actor: string;
    workflow: CatalogExecutionWorkflow;
    operationId?: string;
    expected?: ExecutionToken;
    expectedCatalogRevision?: number;
  },
): Promise<CatalogExecutionReceipt> {
  const initialDelta = catalogDeltaFor(input.workflow);
  // The operation id (supplied or derived) and the request fingerprint are
  // taken from the request's IDENTITY form: plan-row pointers canonical, as the
  // previous release hashed them, and the compass in the caller's own spelling,
  // so a re-spelled plan pointer keeps its derived id and a dangling alias
  // still replays (I-000868, PR #578). The stored pointer and the
  // new-registration proof stay canonical below.
  const drafted = canonicalRegistrationIdentity({
    actor: input.actor,
    operationId: input.operationId ?? "request-derived",
    expectedCatalogRevision: 0,
    workflow: input.workflow,
    delta: initialDelta,
  });
  const intent = { actor: input.actor, workflow: drafted.workflow, delta: catalogDeltaFor(drafted.workflow) };
  const operationId = input.operationId ?? derivedOperationId(intent);
  const request: CatalogExecutionRequest = {
    ...intent,
    operationId,
    expectedCatalogRevision: 0,
  };
  const identity = canonicalRegistrationIdentity(request);
  const replayForms = registrationReplayForms(context.caller, identity);
  const replayHashes = replayForms.map((form) => form.hash);
  const requestHash = replayHashes[0]!;
  // Only a DERIVED id moved with the identity and delta forms: a caller-supplied
  // id keeps its single lookup plus the legacy fingerprints.
  const legacyOperationIds =
    input.operationId === undefined ? legacyDerivedOperationIds(input.actor, identity) : [];
  const replay = await withExecutionTransaction<
    { replayed: CatalogExecutionReceipt } | { expected: ExecutionToken; resuming: boolean }
  >(
    context,
    (tx) => {
      const expected = executionRootTokenOf(tx);
      const replayed = readOperationReplay<CatalogExecutionReceipt>(tx, {
        operationId: identity.operationId,
        requestHash,
        legacyRequestHash: replayHashes,
        workflowId: identity.workflow.workflowId,
        planId: null,
        token: { kind: "root", key: [] },
      });
      if (replayed !== null) return { replayed: replayed.data };
      for (const legacyOperationId of legacyOperationIds) {
        const legacyReplayed = readOperationReplay<CatalogExecutionReceipt>(tx, {
          operationId: legacyOperationId,
          requestHash,
          legacyRequestHash: replayHashes,
          workflowId: identity.workflow.workflowId,
          planId: null,
          token: { kind: "root", key: [] },
        });
        if (legacyReplayed !== null) return { replayed: legacyReplayed.data };
      }
      for (const declinedId of [identity.operationId, ...legacyOperationIds]) {
        const declined = declinedRegistrationRow(tx.db, tx.storeId, tx.epoch, identity.workflow.workflowId, declinedId);
        if (declined !== null) {
          throw declinedRegistrationReplay(declinedId, declined, replayHashes);
        }
      }
      const canonical = resolveCatalogExecutionPlan(context, request);
      assertRegisteredCompassDocument(canonical.request.workflow);
      assertRegisteredPlanDocuments(canonical.request.workflow);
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
      const resuming = hasPreparedCompositeIntent(tx, {
        executionStoreId: tx.storeId,
        executionEpoch: tx.epoch,
        operationId: identity.operationId,
      });
      return { expected, resuming };
    },
  );
  if ("replayed" in replay) return replay.replayed;
  const remote = resolveCollaborationLocation(context).mode === "remote";
  /*
   * Remote registration is execution-only: no local catalog is read, and the
   * receipt records the absent catalog as revision 0. A supplied non-zero
   * expectation is refused instead of being overwritten.
   * see docs/specs/architecture/collaboration-authority.md
   */
  if (remote) {
    if (input.expectedCatalogRevision !== undefined && input.expectedCatalogRevision !== 0) {
      throw new CatalogError(
        "catalog.revision-conflict",
        `remote registration is execution-only and has no local catalog revision, so an expectation of ` +
          `${String(input.expectedCatalogRevision)} cannot be satisfied. Omit the catalog expectation or supply 0; ` +
          `nothing was registered.`,
      );
    }
    return commitExecutionRegistration(context, { ...request, expectedCatalogRevision: 0, expected: replay.expected });
  }
  const authority = await readCollaborationAuthority(context);
  if (!replay.resuming && input.expectedCatalogRevision !== undefined && input.expectedCatalogRevision !== authority.catalogRevision) {
    throw new CatalogError(
      "catalog.revision-conflict",
      `the supplied catalog expectation is ${input.expectedCatalogRevision}, but the collaboration catalog is at ` +
        `${authority.catalogRevision}. Read the current store and catalog revisions (the ACTIVE catalog-revisions read), ` +
        "or omit the catalog expectation on the shipped registration so it derives the current revision, then retry.",
    );
  }
  return commitExecutionRegistration(context, {
    ...request,
    expectedCatalogRevision: replay.resuming
      ? input.expectedCatalogRevision ?? authority.catalogRevision
      : authority.catalogRevision,
    expected: replay.expected,
  });
}
