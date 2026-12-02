import {
  CatalogError,
  linkCatalogEntitiesOn,
  readCatalogStoreVersionsOn,
  registerCatalogEntityOn,
  type CatalogKey,
} from "./catalog.js";
import {
  assertRegisteredCompassDocument,
  assertRegisteredPlanDocuments,
  bindingInputOf,
  canonicalRegistrationIdentity,
  normalizeIterationPlanPaths,
  pendingRegistrationOf,
  refusePendingRegistration,
  resolveCatalogExecutionPlan,
  workflowEntryOf,
  writeBinding,
  type CatalogExecutionCatalogDelta,
  type CatalogExecutionReceipt,
  type CatalogExecutionRequest,
  type CatalogExecutionWorkflow,
} from "./catalog-registration.js";
import { isPlainObject } from "./coordination-write.js";
import { catalogPlanSelectionOn } from "./coordination.js";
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
import { StoreError } from "./store-db.js";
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
    assertRegisteredCompassDocument(plan.request.workflow);
    assertRegisteredPlanDocuments(plan.request.workflow);

    assertExecutionToken(request.expected, {
      kind: "root",
      storeId: tx.storeId,
      epoch: tx.epoch,
      key: [],
      revision: tx.execution.revision,
    });

    const pending = pendingRegistrationOf(tx.db, plan.workflowId);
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

    // The reviewed catalog revision is a constraint on a NEW registration,
    // checked against the same `store_meta.catalog_revision` the delta commits
    // against, inside the one transaction that publishes it.
    const before = readCatalogStoreVersionsOn(tx.db);
    if (before.catalogRevision !== plan.request.expectedCatalogRevision) {
      throw new CatalogError(
        "catalog.revision-conflict",
        `the reviewed delta expects catalog revision ${plan.request.expectedCatalogRevision}, but the execution catalog is at ` +
          `${before.catalogRevision}; nothing was registered.`,
      );
    }

    const published: PublishedRegistrationEntity[] = [];
    for (const [index, entity] of plan.request.delta.entities.entries()) {
      const receipt = registerCatalogEntityOn(
        tx.db,
        context,
        entity,
        { operationId: `${operationId}:entity:${index}`, actor: plan.request.actor },
      );
      published.push({
        reviewed: { kind: entity.kind, id: entity.id },
        published: { kind: receipt.kind, id: receipt.id, revision: receipt.revision },
      });
    }
    for (const [index, link] of (plan.request.delta.links ?? []).entries()) {
      linkCatalogEntitiesOn(
        tx.db,
        context,
        link,
        { operationId: `${operationId}:link:${index}`, actor: plan.request.actor },
      );
    }
    const catalogRevision = readCatalogStoreVersionsOn(tx.db).catalogRevision;

    const binding = plan.request.delta.binding;
    const bound = published.find(
      (entity) => entity.reviewed.kind === binding.catalogKind && entity.reviewed.id === binding.catalogId,
    );
    if (bound === undefined) {
      throw new StoreError(
        "store.corrupt",
        `the committed catalog effect of registration ${JSON.stringify(operationId)} carries no published row for its ` +
          `binding entity ${binding.catalogKind} ${JSON.stringify(binding.catalogId)}; the binding is not written from a ` +
          `guessed identity.`,
      );
    }

    const now = new Date().toISOString();
    const pinnedPlanIds = [...new Set(creation.plans.filter((entry) => entry.pin !== null).map((entry) => entry.planId))];
    const reviewedPlanIds = plan.request.delta.entities.filter((entity) => entity.kind === "plan").map((entity) => entity.id);
    const catalog: CreationCatalogSelection = {
      storeId: tx.storeId,
      planIds: [...new Set([...catalogPlanSelectionOn(tx.db, pinnedPlanIds), ...reviewedPlanIds])],
    };
    writeExecutionCreation(tx, { caller: context.caller, creation, catalog, now });
    writeBinding(
      tx.db,
      plan,
      bound.published.id,
      { ...bindingInputOf(plan), id: bound.published.id },
      catalogRevision,
    );
    const result: CatalogExecutionReceipt = {
      operationId,
      workflowId: plan.workflowId,
      catalogRevision,
      recovered: false,
    };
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

type PublishedRegistrationEntity = Readonly<{
  reviewed: CatalogKey;
  published: Readonly<{ kind: string; id: string; revision: number }>;
}>;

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
 * revision and the root token are read from one execution transaction, and
 * `commitExecutionRegistration` rechecks both under its own transaction.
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
  const preflight = await withExecutionTransaction<
    { replayed: CatalogExecutionReceipt } | { expected: ExecutionToken; catalogRevision: number }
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
      return { expected, catalogRevision: readCatalogStoreVersionsOn(tx.db).catalogRevision };
    },
  );
  if ("replayed" in preflight) return preflight.replayed;
  if (input.expectedCatalogRevision !== undefined && input.expectedCatalogRevision !== preflight.catalogRevision) {
    throw new CatalogError(
      "catalog.revision-conflict",
      `the supplied catalog expectation is ${input.expectedCatalogRevision}, but the execution catalog is at ` +
        `${preflight.catalogRevision}. Read the current store and catalog revisions (the ACTIVE catalog-revisions read), ` +
        "or omit the catalog expectation on the shipped registration so it derives the current revision, then retry.",
    );
  }
  return commitExecutionRegistration(context, {
    ...request,
    expectedCatalogRevision: preflight.catalogRevision,
    expected: preflight.expected,
  });
}
