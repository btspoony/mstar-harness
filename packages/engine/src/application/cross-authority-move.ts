import { createHash } from "node:crypto";
import {
  collaborationLocationOfRepoKey,
  isGitHubId,
  resolveCollaborationLocation,
  type CollaborationLocation,
} from "../kernel/collaboration-identity.js";
import {
  ISSUE_REF_PATTERN,
  advanceCollaborationRevision,
  openCollaborationStore,
  readCollaborationAuthority,
  readCollaborationStage,
  withCollaborationWrite,
  writeCollaborationStage,
  type CollaborationStoreHandle,
} from "../kernel/collaboration-store.js";
import {
  ISSUE_MOVE_ROUTES,
  IssueError,
  SWITCHED_NOT_PRESENTED_SQL,
  StoreError,
  advanceIssueMove,
  assertMoveTransition,
  assertPresented,
  assertRecordWritable,
  blockingMoveFor,
  blockingMoveForRef,
  computeIdentityKey,
  corruptMove,
  frozenMoveRefusal,
  isForwardMoveTransition,
  nowRfc3339,
  portableSubjectOfCopy,
  providerManagedIssueRefusal,
  readIssueMove,
  recordIssueMove,
  switchedMoveFor,
  type CompositeIntent,
  type IssueMoveConfirmation,
  type IssueMoveDocumentPhase,
  type IssueMovePhase,
  type IssueMoveRecord,
  type IssueMoveRole,
  type IssueMoveRoute,
  type MoveCopy,
  type MoveCounts,
  type MoveReceipt,
  type MoveRequest,
  type PortableSubjectPolicy,
  type StoreContext,
  type StoreDb,
} from "../kernel/contracts.js";
import { runCollaborationComposite } from "./collaboration-operations.js";
import { executionRootTokenOf, reserveCompositeIntent, runExecution as withExecutionTransaction } from "../kernel/uow.js";

export {
  ISSUE_MOVE_ROUTES,
  SWITCHED_NOT_PRESENTED_SQL,
  advanceIssueMove,
  assertMoveTransition,
  assertPresented,
  assertRecordWritable,
  blockingMoveFor,
  blockingMoveForRef,
  frozenMoveRefusal,
  isForwardMoveTransition,
  portableSubjectOfCopy,
  readIssueMove,
  recordIssueMove,
  switchedMoveFor,
  type IssueMoveConfirmation,
  type IssueMoveDocumentPhase,
  type IssueMovePhase,
  type IssueMoveRecord,
  type IssueMoveRole,
  type IssueMoveRoute,
  type MoveCopy,
  type MoveCounts,
  type MoveReceipt,
  type MoveRequest,
  type PortableSubjectPolicy,
};

const routeIsRemoteSourced = (route: IssueMoveRoute): boolean => route.startsWith("remote-");
const PROVIDER_ISSUE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const isRemoteProviderRecordId = (value: string): boolean => PROVIDER_ISSUE_ID.test(value) || isGitHubId(value);

let moveGapForTest: ((point: "stage" | "switch" | "discard") => void | Promise<void>) | undefined;
export function setMoveGapForTest(
  callback: ((point: "stage" | "switch" | "discard") => void | Promise<void>) | undefined,
): void {
  moveGapForTest = callback;
}

function digestOf(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * invariant: Verification's one verdict. The destination staging must carry the source's `issue_ref`,
 * its frozen payload and its carried counts: a copy whose rows were REPLACED rather than added or
 * removed passes a count-only check.
 */
export function stagedMismatch(source: IssueMoveRecord, staged: IssueMoveRecord): string | null {
  if (source.issueRef !== staged.issueRef) {
    return `the staged copy carries reference ${staged.issueRef}, not ${source.issueRef}`;
  }
  if (source.payloadJson !== staged.payloadJson) {
    return "the staged copy's payload differs from the payload frozen with its source row";
  }
  return source.stagedCounts === staged.stagedCounts
    ? null
    : `the staged copy counts ${staged.stagedCounts}, not ${source.stagedCounts}`;
}

function noSuchMove(operationId: string, step: string): StoreError {
  const recovery =
    step === "discard"
      ? `Reissue this --discard from the checkout that ran the move, passing the same ` +
        `--operation-id you used.`
      : `Start the move with \`mstar issue move --id <issue-id> --to-authority <repo-key> --payload ` +
        `'{"reason":"<text>"}' --expect <issue-revision> --expect-store <store-revision> ` +
        `--actor <pm|mgr|orche> --operation-id ${operationId}\`, then reissue that same command to resume it.`;
  return new StoreError(
    "collaboration.move-phase-invalid",
    `No cross-authority move is recorded in this authority under operation id ${JSON.stringify(operationId)}, so there is ` +
      `nothing to ${step}. A move is never resumed, discarded or published from a guess. Nothing was modified.`,
    { operation_id: operationId, recovery },
  );
}

function allocateIssueId(db: StoreDb): string {
  const counter = db.prepare("select next_value as nextValue from issue_counter where id = 1").get() as {
    nextValue: number;
  };
  db.prepare("update issue_counter set next_value = next_value + 1 where id = 1").run();
  return `I-${String(counter.nextValue).padStart(6, "0")}`;
}

function countOf(db: StoreDb, sql: string, ...params: unknown[]): number {
  const row = db.prepare(sql).get(...params) as { n?: unknown } | undefined;
  return typeof row?.n === "number" ? row.n : 0;
}

const CARRIED_ISSUE_COLUMNS = [
  "title",
  "kind",
  "severity",
  "disposition",
  "impact",
  "acceptance",
  "owner",
  "registered_at",
  "closed_at",
  "closure_note",
  "created_at",
  "issue_ref",
] as const;

function carriedRowsOf(db: StoreDb, issueId: string): MoveCopy {
  const rows = (sql: string): Array<Record<string, unknown>> =>
    db.prepare(sql).all(issueId) as Array<Record<string, unknown>>;
  const issue = db.prepare(`select ${CARRIED_ISSUE_COLUMNS.join(", ")} from issues where id = ?`).get(issueId) as
    | Record<string, unknown>
    | undefined;
  if (issue === undefined) throw corruptMove(`${issueId} disappeared while its carried rows were read`);
  return {
    issue,
    occurrences: rows(
      "select occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, location, observed_behavior, " +
        "evidence_json, discovered_at, recorded_at, imported from occurrences where issue_id = ? order by id asc",
    ),
    transitions: rows(
      "select from_disposition, to_disposition, actor, occurred_at, recorded_at, reason, evidence_json, imported, " +
        "issue_revision from issue_transitions where issue_id = ? order by id asc",
    ),
    provenance: rows(
      "select kind, target, source_hash, legacy_project, legacy_bucket, legacy_entry_id, legacy_json, imported_at, origin " +
        "from provenance where issue_id = ? order by id asc",
    ),
    relations: db
      .prepare(
        "select relation, coalesce(to_ref, (select i.issue_ref from issues i where i.id = to_issue)) as toRef " +
          "from relations where from_issue = ? order by relation asc, toRef asc",
      )
      .all(issueId) as Array<{ relation: string; toRef: string }>,
  };
}

function freezeMoveCopy(db: StoreDb, issueId: string): { copy: MoveCopy; counts: MoveCounts } {
  const issue = db
    .prepare(
      "select title, kind, severity, disposition, impact, acceptance, owner, registered_at, closed_at, " +
        "closure_note, created_at, updated_at, revision, provider, external_id, url, identity_key, issue_ref, milestone_id " +
        "from issues where id = ?",
    )
    .get(issueId) as Record<string, unknown> | undefined;
  if (issue === undefined) throw corruptMove(`${issueId} disappeared while its move was being frozen`);
  const { occurrences, transitions, provenance } = carriedRowsOf(db, issueId);
  const outgoing = db
    .prepare(
      "select relation, coalesce(to_ref, (select i.issue_ref from issues i where i.id = to_issue)) as toRef " +
        "from relations where from_issue = ? order by relation asc, toRef asc",
    )
    .all(issueId) as Array<{ relation: string; toRef: string }>;
  return {
    copy: {
      issue,
      occurrences: occurrences as Array<Record<string, unknown>>,
      transitions: transitions as Array<Record<string, unknown>>,
      provenance: provenance as Array<Record<string, unknown>>,
      relations: outgoing,
    },
    counts: {
      occurrences: occurrences.length,
      issueTransitions: transitions.length,
      provenance: provenance.length,
      relations: outgoing.length,
      relationsLeftBehind: countOf(db, "select count(*) as n from relations where to_issue = ?", issueId),
    },
  };
}

async function destinationLaneOf(repoKey: string): Promise<CollaborationLocation> {
  let refusal: unknown = null;
  for (const mode of ["local", "mirror"] as const) {
    const location = collaborationLocationOfRepoKey(repoKey, mode);
    try {
      await readCollaborationStage(location, () => undefined);
      return location;
    } catch (error) {
      const code = typeof (error as { code?: unknown })?.code === "string" ? (error as { code: string }).code : "";
      if (code === "collaboration.not-initialized") {
        throw new StoreError(
          "collaboration.not-initialized",
          `No collaboration authority exists at ${location.dbPath} for ${repoKey}. A cross-authority move writes only an ` +
            `existing active destination lane, so nothing was staged.`,
          {
            repoKey,
            recovery:
              `Create that authority first: run \`mstar store init\` in a checkout of ${repoKey} (or publish it with the ` +
              `reviewed collaboration apply/activate sequence), then reissue this move with the same --operation-id.`,
          },
        );
      }
      if (code !== "collaboration.stale-binding") throw error;
      refusal = error;
    }
  }
  throw refusal;
}

async function moveRowIn(context: StoreContext, operationId: string, role: IssueMoveRole): Promise<IssueMoveRecord | null> {
  const handle = await openCollaborationStore(context, "read");
  try {
    return readIssueMove(handle.db, operationId, role);
  } finally {
    handle.close();
  }
}

function destinationRowIn(location: CollaborationLocation, operationId: string): Promise<IssueMoveRecord | null> {
  return readCollaborationStage(location, ({ db }) => readIssueMove(db, operationId, "destination"));
}

function advanceRowTo(db: StoreDb, operationId: string, role: IssueMoveRole, target: IssueMovePhase): IssueMovePhase {
  const path: readonly IssueMovePhase[] = ["staged", "verified", "switched", "published"];
  const limit = path.indexOf(target);
  for (;;) {
    const row = readIssueMove(db, operationId, role);
    if (row === null) throw corruptMove(`move ${operationId} lost its ${role} row`);
    if (row.phase === target) return row.phase;
    const at = path.indexOf(row.phase);
    if (limit < 0 || at < 0) {
      advanceIssueMove(db, { operationId, role, from: row.phase, to: target });
      return target;
    }
    if (at > limit) return row.phase;
    advanceIssueMove(db, { operationId, role, from: row.phase, to: path[at + 1]! });
  }
}

async function runMoveTransition(
  context: StoreContext,
  request: MoveRequest,
  phase: IssueMovePhase,
  effect: (handle: CollaborationStoreHandle) => void,
): Promise<void> {
  const source = await readCollaborationAuthority(context);
  const frozenPayload = JSON.stringify({
    move: request.operationId,
    phase,
    issue: request.sourceIssueId,
    destination: request.destinationAuthority,
  });
  const operationId = `${request.operationId}:move-${phase}`;
  const prepared = await withExecutionTransaction<
    { done: true } | { done: false; intent: CompositeIntent }
  >(context, (tx) => {
    const recorded = tx.db
      .prepare(
        "select phase, actor from execution_collaboration_intents where execution_store_id = ? and execution_epoch = ? and operation_id = ?",
      )
      .get(tx.storeId, tx.epoch, operationId) as { phase?: unknown; actor?: unknown } | undefined;
    if (recorded?.phase === "confirmed") return { done: true as const };
    // see docs/adr/implemented/architecture/2026-12-24-layer0-identity-unification.md — a prepared pre-clean-cut reservation keeps its recorded actor so a pm recovery resumes it exactly.
    const actor =
      recorded?.actor === RETIRED_MOVE_ACTOR && request.actor === RETIRED_MOVE_RECOVERY_ACTOR
        ? RETIRED_MOVE_ACTOR
        : request.actor;
    const intent: CompositeIntent = {
      key: { executionStoreId: tx.storeId, executionEpoch: tx.epoch, operationId },
      kind: "issue-move",
      requestHash: digestOf(frozenPayload),
      target: { repoKey: source.repoKey, mode: source.mode, storeId: source.storeId, epoch: source.epoch },
      scope: { workflowId: null, planId: null },
      actor,
      expectedExecution: executionRootTokenOf(tx),
      frozenPayload,
    };
    const reservation = reserveCompositeIntent(tx, intent, { revision: tx.execution.revision });
    return { done: false as const, intent: { ...intent, requestHash: reservation.requestHash } };
  });
  if (prepared.done) return;
  await runCollaborationComposite<IssueMovePhase>(context, prepared.intent, {
    apply: (handle) => {
      effect(handle);
      advanceCollaborationRevision(handle);
      return phase;
    },
    finalize: () => phase,
  });
}

function assertStageable(db: StoreDb, request: MoveRequest): void {
  const issue = db.prepare("select id, issue_ref, provider from issues where id = ?").get(request.sourceIssueId) as
    | { id: string; issue_ref: string; provider: string }
    | undefined;
  if (issue === undefined) {
    throw new IssueError("issue.not-found", `Issue ${request.sourceIssueId} does not exist in this authority`);
  }
  if (issue.provider !== "local") throw providerManagedIssueRefusal(request.sourceIssueId, issue.provider);
  assertRecordWritable(db, request.sourceIssueId);
  const pending = countOf(
    db,
    "select count(*) as n from issue_sync_state where local_id = ? and item_state = 'pending'",
    request.sourceIssueId,
  );
  if (pending > 0) {
    throw new StoreError(
      "collaboration.cutover-not-quiescent",
      `Issue ${request.sourceIssueId} holds ${String(pending)} pending mirror row(s); publishing this move would delete them ` +
        `with the record and strand a delivery the provider may already hold. Nothing was staged.`,
      {
        issue_id: request.sourceIssueId,
        pending_rows: pending,
        recovery:
          `Settle the mirror first: run \`mstar issue-sync pending\` and record the outcome with ` +
          `\`mstar issue-sync apply --results <file|->\`, then reissue this move with the same ` +
          `--operation-id.`,
      },
    );
  }
}

function issueRefusal(code: ConstructorParameters<typeof IssueError>[0], message: string, details: Record<string, unknown>): IssueError {
  const error = new IssueError(code, message);
  error.details = details;
  return error;
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}

const RETIRED_MOVE_ACTOR = "project-manager";
const RETIRED_MOVE_RECOVERY_ACTOR = "pm";

function moveResumeCommand(db: StoreDb, row: IssueMoveRecord): string {
  const issue = db.prepare("select revision from issues where id = ?").get(row.sourceIssueId) as { revision?: unknown } | undefined;
  const store = db.prepare("select revision from collaboration_meta where id = 1").get() as { revision?: unknown } | undefined;
  const issueRevision = typeof issue?.revision === "number" ? issue.revision : 0;
  const storeRevision = typeof store?.revision === "number" ? store.revision : 0;
  const payload = JSON.stringify({ reason: row.reason });
  const actor = row.actor === RETIRED_MOVE_ACTOR ? RETIRED_MOVE_RECOVERY_ACTOR : row.actor;
  return [
    "mstar issue move",
    "--id",
    shellQuote(row.sourceIssueId ?? "<issue-id>"),
    "--to-authority",
    shellQuote(row.destinationAuthority),
    "--payload",
    shellQuote(payload),
    "--expect",
    String(issueRevision),
    "--expect-store",
    String(storeRevision),
    "--actor",
    shellQuote(actor),
    "--operation-id",
    shellQuote(row.operationId),
  ].join(" ");
}

function assertBoundRequest(db: StoreDb, row: IssueMoveRecord, request: MoveRequest): void {
  const recorded = {
    sourceIssueId: row.sourceIssueId ?? row.issueRef,
    destinationAuthority: row.destinationAuthority,
    actor: row.actor,
    reason: row.reason,
  };
  const requested = {
    sourceIssueId: request.sourceIssueId,
    destinationAuthority: request.destinationAuthority,
    actor: request.actor,
    reason: request.reason,
  };
  const differing: Array<keyof typeof recorded> = [];
  if (recorded.sourceIssueId !== requested.sourceIssueId) differing.push("sourceIssueId");
  if (recorded.destinationAuthority !== requested.destinationAuthority) differing.push("destinationAuthority");
  const actorMatches =
    recorded.actor === requested.actor ||
    (recorded.actor === RETIRED_MOVE_ACTOR && requested.actor === RETIRED_MOVE_RECOVERY_ACTOR);
  if (!actorMatches) differing.push("actor");
  if (recorded.reason !== requested.reason) differing.push("reason");
  if (differing.length === 0) return;
  throw issueRefusal(
    "store.operation-conflict",
    `Operation id ${JSON.stringify(row.operationId)} already records a move of ${String(row.sourceIssueId)} (${row.issueRef}) ` +
      `to ${row.destinationAuthority}; this request differs in ${differing.join(", ")}. A move is never ` +
      `resumed from a different request, and its recorded result is never reported as another one's. Nothing was modified.`,
    {
      operation_id: row.operationId,
      differing_fields: differing,
      recorded,
      requested,
      recovery:
        `Reissue the recorded request: \`${moveResumeCommand(db, row)}\`. To move ${request.sourceIssueId} to ` +
        `${request.destinationAuthority}, run it under a fresh --operation-id.`,
    },
  );
}

async function boundSourceRow(context: StoreContext, request: MoveRequest): Promise<IssueMoveRecord | null> {
  const handle = await openCollaborationStore(context, "read");
  try {
    const row = readIssueMove(handle.db, request.operationId, "source");
    if (row !== null) assertBoundRequest(handle.db, row, request);
    return row;
  } finally {
    handle.close();
  }
}

async function requireSourceRow(
  context: StoreContext,
  request: MoveRequest,
  step: string,
): Promise<{ row: IssueMoveRecord; resume: string }> {
  const handle = await openCollaborationStore(context, "read");
  try {
    const row = readIssueMove(handle.db, request.operationId, "source");
    if (row === null) throw noSuchMove(request.operationId, step);
    assertBoundRequest(handle.db, row, request);
    return { row, resume: moveResumeCommand(handle.db, row) };
  } finally {
    handle.close();
  }
}

function assertMoveBase(db: StoreDb, request: MoveRequest): void {
  const store = db.prepare("select revision from collaboration_meta where id = 1").get() as { revision?: unknown } | undefined;
  const issue = db.prepare("select revision from issues where id = ?").get(request.sourceIssueId) as
    | { revision?: unknown }
    | undefined;
  const storeRevision = typeof store?.revision === "number" ? store.revision : null;
  const issueRevision = typeof issue?.revision === "number" ? issue.revision : null;
  const reread = `Read the record with \`mstar issue show --id ${request.sourceIssueId}\` and the store with \`mstar issue list\`, `;
  if (request.expectedStoreRevision !== undefined && request.expectedStoreRevision !== storeRevision) {
    throw issueRefusal(
      "milestone.revision-conflict",
      `expectedStoreRevision ${String(request.expectedStoreRevision)} does not match the source store revision ` +
        `${String(storeRevision)}; nothing was staged.`,
      {
        operation_id: request.operationId,
        expectedStoreRevision: request.expectedStoreRevision,
        actualStoreRevision: storeRevision,
        recovery:
          `${reread}then reissue the SAME command with the current --expect-store and the same --operation-id.`,
      },
    );
  }
  if (request.expectedRevision !== undefined && request.expectedRevision !== issueRevision) {
    throw issueRefusal(
      "issue.revision-conflict",
      `expectedRevision ${String(request.expectedRevision)} does not match issue revision ${String(issueRevision)}; nothing ` +
        `was staged.`,
      {
        operation_id: request.operationId,
        expectedRevision: request.expectedRevision,
        actualRevision: issueRevision,
        recovery: `${reread}then reissue the SAME command with the current --expect and the same --operation-id.`,
      },
    );
  }
}

function carriedIssueImage(issue: Record<string, unknown>): Record<string, unknown> {
  const image: Record<string, unknown> = {};
  for (const column of CARRIED_ISSUE_COLUMNS) image[column] = issue[column] ?? null;
  return image;
}

function carriedDifferences(actual: MoveCopy, frozen: MoveCopy): string[] {
  // hash-gate: authorized — The destination adopts a move only when every carried row still matches the frozen record.
  const same = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right);
  const differing: string[] = [];
  const actualIssue = carriedIssueImage(actual.issue);
  const frozenIssue = carriedIssueImage(frozen.issue);
  for (const column of CARRIED_ISSUE_COLUMNS) {
    if (!same(actualIssue[column], frozenIssue[column])) differing.push(column);
  }
  if (!same(actual.occurrences, frozen.occurrences)) differing.push("occurrences");
  if (!same(actual.transitions, frozen.transitions)) differing.push("transitions");
  if (!same(actual.provenance, frozen.provenance)) differing.push("provenance");
  if (!same(actual.relations, frozen.relations)) differing.push("relations");
  return differing;
}

function assertAdmissible(db: StoreDb, request: MoveRequest, copy: MoveCopy, counts: MoveCounts): void {
  if (counts.relations !== copy.relations.length) {
    throw corruptMove(
      `move ${request.operationId} recorded ${String(counts.relations)} relations but froze ${String(copy.relations.length)}`,
    );
  }
  const issueRef = String(copy.issue.issue_ref);
  const existing = db.prepare("select id from issues where issue_ref = ?").get(issueRef) as { id: string } | undefined;
  if (existing !== undefined) {
    const differing = carriedDifferences(carriedRowsOf(db, existing.id), copy);
    if (differing.length === 0) return;
    throw new StoreError(
      "collaboration.move-destination-occupied",
      `${request.destinationAuthority} already holds issue ${existing.id} under reference ${issueRef}, and it differs from the ` +
        `frozen copy in ${differing.join(", ")}. Adopting it would publish this move over content it never carried, so nothing ` +
        `was switched.`,
      {
        operation_id: request.operationId,
        destination_authority: request.destinationAuthority,
        occupied_issue_id: existing.id,
        issue_ref: issueRef,
        differing_sections: differing,
        recovery:
          `Read the occupant from a checkout bound to ${request.destinationAuthority}: \`mstar issue show --id ${existing.id}\`. ` +
          `Then discard this move and start it under a fresh --operation-id once the destination no longer holds ${issueRef}.`,
      },
    );
  }
  const collidingKeys = copy.occurrences
    .map((row) => row.occurrence_key)
    .filter((key): key is string => typeof key === "string")
    .filter((key) => {
      const owner = db
        .prepare("select i.issue_ref as issueRef from occurrences o join issues i on i.id = o.issue_id where o.occurrence_key = ?")
        .get(key) as { issueRef?: unknown } | undefined;
      return owner !== undefined && owner.issueRef !== issueRef;
    });
  if (collidingKeys.length > 0) {
    throw issueRefusal(
      "issue.ambiguous-identity",
      `Admitting ${issueRef} into ${request.destinationAuthority} would reuse occurrence key(s) ` +
        `${collidingKeys.join(", ")} already held by another record; nothing was switched.`,
      {
        operation_id: request.operationId,
        colliding_occurrence_keys: collidingKeys,
        recovery:
          `Read the holder(s) in ${request.destinationAuthority} first, then discard this move and reconcile the ` +
          `duplicated observation instead of moving it here.`,
      },
    );
  }
  const first = copy.occurrences[0];
  if (first === undefined) {
    throw issueRefusal(
      "issue.ambiguous-identity",
      `Issue ${issueRef} carries no recorded occurrence identity, so its repository-scoped identity cannot be recomputed for ` +
        `${request.destinationAuthority}; nothing was switched.`,
      {
        operation_id: request.operationId,
        issue_ref: issueRef,
        recovery:
          `Capture the finding in ${request.destinationAuthority} with \`mstar issue add\` instead of moving a record that has no ` +
          `identity triple, then discard this move with the same --operation-id.`,
      },
    );
  }
  const identityKey = computeIdentityKey(
    String(first.source_identity),
    String(first.root_cause_key),
    String(first.acceptance_key),
  );
  const collision = db.prepare("select id from issues where identity_key = ?").get(identityKey) as { id: string } | undefined;
  if (collision === undefined) return;
  throw issueRefusal(
    "issue.ambiguous-identity",
    `Admitting ${issueRef} into ${request.destinationAuthority} would reuse the identity held by issue ${collision.id}; nothing ` +
      `was switched.`,
    {
      operation_id: request.operationId,
      collidingIssueId: collision.id,
      recovery:
        `Read the surviving issue with \`mstar issue show --id ${collision.id}\`; retire the moved record in its favour with ` +
        `\`mstar issue supersede\` instead of moving it here, then discard this move with the same --operation-id.`,
    },
  );
}

async function deleteDestinationStaging(destination: CollaborationLocation, operationId: string): Promise<void> {
  await writeCollaborationStage(destination, ({ db }) => {
    db.prepare("delete from issue_moves where operation_id = ? and role = 'destination'").run(operationId);
  });
}

function admittedDiscardRefusal(before: IssueMoveRecord, resume: string, destinationIssueId: string): StoreError {
  return new StoreError(
    "collaboration.move-phase-invalid",
    `Move ${before.operationId} is already the member of ${before.destinationAuthority} (issue ${destinationIssueId}), so it ` +
      `cannot be discarded: only a move whose record the destination never admitted can. Reissue the move to publish it ` +
      `instead. Nothing was modified.`,
    {
      operation_id: before.operationId,
      phase: before.phase,
      destination_issue_id: destinationIssueId,
      allowed: ["published"],
      recovery: `Reissue the move to publish it: \`${resume}\`.`,
    },
  );
}

function assertDestinationReady(authority: { state: string; repoKey: string }, request: MoveRequest): void {
  if (authority.state !== "active") {
    throw new StoreError(
      "collaboration.not-active",
      `The destination authority ${request.destinationAuthority} is ${authority.state}; a move admits a record only into an ` +
        `active lane. Nothing was staged there.`,
      {
        repoKey: request.destinationAuthority,
        recovery: "Publish that destination lane, then reissue this move with the same --operation-id.",
      },
    );
  }

}

/**
 * invariant: `stage` freezes the source record and writes the source row in ONE transaction, so the
 * lane's trigger freezes the record at the same commit; then it copies the frozen payload to the
 * destination lane. Its preconditions run FIRST, outside any reservation: a refusal here must leave no
 * durable decline against the operation id, because settling the cause is the documented recovery.
 *
 * invariant: The caller's base revisions are compared INSIDE that freeze transaction and only when this
 * run is the one that stages, so a resume of an already-recorded operation continues it instead of
 * re-applying a base the first run consumed.
 */
export async function stageMove(context: StoreContext, request: MoveRequest): Promise<void> {
  const destination = await destinationLaneOf(request.destinationAuthority);
  const staged = (await boundSourceRow(context, request)) !== null;
  if (!staged) {
    const handle = await openCollaborationStore(context, "read");
    try {
      assertStageable(handle.db, request);
      if (handle.authority.repoKey === request.destinationAuthority) {
        throw issueRefusal(
          "issue.scope-refused",
          `${request.destinationAuthority} is this record's own authority, so there is nothing to carry across one; a move needs ` +
            `a different authority. Nothing was moved.`,
          {
            recovery:
              `Choose a different destination repository and reissue this move with the same --operation-id.`,
          },
        );
      }
    } finally {
      handle.close();
    }
  }
  await readCollaborationStage(destination, ({ authority }) => assertDestinationReady(authority, request));
  await moveGapForTest?.("stage");
  if (!staged) {
    await withCollaborationWrite(context, (handle) => {
      const existing = readIssueMove(handle.db, request.operationId, "source");
      if (existing !== null) {
        assertBoundRequest(handle.db, existing, request);
        return;
      }
      assertMoveBase(handle.db, request);
      assertStageable(handle.db, request);
      const frozen = freezeMoveCopy(handle.db, request.sourceIssueId);
      const payloadJson = JSON.stringify(frozen.copy);
      recordIssueMove(handle.db, {
        operationId: request.operationId,
        role: "source",
        route: "local-remote",
        requestHash: digestOf(`${request.operationId}\n${request.sourceIssueId}\n${request.destinationAuthority}`),
        issueRef: String(frozen.copy.issue.issue_ref),
        sourceIssueId: request.sourceIssueId,
        destinationIssueId: null,
        sourceAuthority: handle.authority.repoKey,
        destinationAuthority: request.destinationAuthority,
        actor: request.actor,
        reason: request.reason,
        phase: "staged",
        payloadJson,
        stagedCounts: JSON.stringify(frozen.counts),
        sourceStoreId: handle.authority.storeId,
        sourceEpoch: handle.authority.epoch,
        removedSyncRows: 0,
      });
      handle.db.prepare("update collaboration_meta set revision = revision + 1 where id = 1").run();
    });
  }
  const row = await moveRowIn(context, request.operationId, "source");
  if (row === null) throw corruptMove(`move ${request.operationId} staged no source row`);
  await writeCollaborationStage(destination, ({ db, authority }) => {
    assertDestinationReady(authority, request);
    if (readIssueMove(db, request.operationId, "destination") !== null) return;
    recordIssueMove(db, {
      operationId: request.operationId,
      role: "destination",
      route: row.route,
      requestHash: row.requestHash,
      issueRef: row.issueRef,
      sourceIssueId: row.sourceIssueId,
      destinationIssueId: null,
      sourceAuthority: row.sourceAuthority,
      destinationAuthority: row.destinationAuthority,
      actor: row.actor,
      reason: row.reason,
      phase: "staged",
      payloadJson: row.payloadJson,
      stagedCounts: row.stagedCounts,
      sourceStoreId: row.sourceStoreId,
      sourceEpoch: row.sourceEpoch,
      removedSyncRows: 0,
    });
  });
}

/**
 * invariant: Verification compares the destination staging with the source row and never advances past
 * a mismatch: the move discards first, so the source record is byte-identical and the destination row
 * is gone. Discarding here is the whole recovery of a refused verification.
 */
export async function verifyMove(context: StoreContext, request: MoveRequest): Promise<void> {
  const { row: source } = await requireSourceRow(context, request, "verify");
  const destination = await destinationLaneOf(request.destinationAuthority);
  const staged = await destinationRowIn(destination, request.operationId);
  if (source.phase === "staged") {
    const mismatch =
      staged === null
        ? `the destination authority ${request.destinationAuthority} holds no staged copy of ${source.issueRef}`
        : stagedMismatch(source, staged);
    if (mismatch !== null) {
      await discardMove(context, request);
      throw new StoreError(
        "collaboration.operation-partial",
        `Move ${request.operationId} failed verification: ${mismatch}. It is discarded: the source record ` +
          `${String(source.sourceIssueId)} is untouched and the destination staging is deleted.`,
        {
          operation_id: request.operationId,
          issue_ref: source.issueRef,
          phase: "discarded",
          mismatch,
          recovery:
            "Reissue the move under a new --operation-id once the destination authority holds what the source carries; the " +
            "source record was never modified.",
        },
      );
    }
    await runMoveTransition(context, request, "verified", (handle) => {
      advanceRowTo(handle.db, request.operationId, "source", "verified");
    });
  }
  await writeCollaborationStage(destination, ({ db }) => {
    advanceRowTo(db, request.operationId, "destination", "verified");
  });
}

/**
 * invariant: The membership switch commits the SOURCE row first, then admits into the destination. A
 * source row at `switched` whose admission did not land is the window the topology accepts: a read
 * names it (`collaboration.operation-partial`) and the same command closes it.
 *
 * invariant: The admission prerequisites are proved BEFORE that commit AND again inside the
 * destination write transaction. A refused admission after the switch leaves the record presented by
 * neither lane, so a collision or a missing identity is a refusal while this lane is still the
 * member; and because another destination writer can insert a record under the same reference
 * between the preflight and the admission, the transaction that adopts or inserts re-runs the whole
 * predicate and adopts only the image the move froze.
 */
export async function switchMove(context: StoreContext, request: MoveRequest): Promise<void> {
  const { row: source, resume } = await requireSourceRow(context, request, "switch");
  const destination = await destinationLaneOf(request.destinationAuthority);
  const admitted = await destinationRowIn(destination, request.operationId);
  if (source.phase === "switched" && admitted?.destinationIssueId != null) return;
  if (admitted?.phase === "discarded") {
    throw new StoreError(
      "collaboration.operation-partial",
      `Move ${request.operationId} was discarded in ${request.destinationAuthority}, so its record can no longer be ` +
        `admitted there. Nothing was modified.`,
      {
        operation_id: request.operationId,
        phase: source.phase,
        recovery: `Finish the discard instead of admitting: \`${resume} --discard\`.`,
      },
    );
  }
  if (source.phase !== "verified" && source.phase !== "switched") {
    throw new StoreError(
      "collaboration.operation-partial",
      `Move ${request.operationId} is at phase ${source.phase}, so it cannot switch: only a verified move becomes the ` +
        `destination's member. Nothing was modified.`,
      {
        operation_id: request.operationId,
        phase: source.phase,
        recovery: `Reissue the same move to resume from that phase: \`${resume}\`.`,
      },
    );
  }
  const copy = JSON.parse(source.payloadJson) as MoveCopy;
  const counts = JSON.parse(source.stagedCounts) as MoveCounts;
  const bound: MoveRequest = { ...request, actor: source.actor, reason: source.reason };
  await readCollaborationStage(destination, ({ db, authority }) => {
    assertDestinationReady(authority, request);
    assertAdmissible(db, bound, copy, counts);
  });
  await moveGapForTest?.("switch");
  await runMoveTransition(context, request, "switched", (handle) => {
    advanceRowTo(handle.db, request.operationId, "source", "switched");
  });
  await writeCollaborationStage(destination, ({ db, authority }) => {
    if (authority.state !== "active") {
      throw new StoreError(
        "collaboration.not-active",
        `The destination authority ${request.destinationAuthority} is ${authority.state}; it cannot admit a record now. ` +
          `Nothing was admitted, and the same command closes the move once that lane is active.`,
        {
          repoKey: request.destinationAuthority,
          recovery: `Publish that destination lane, then reissue the same move: \`${resume}\`.`,
        },
      );
    }
    const row = readIssueMove(db, request.operationId, "destination");
    if (row === null) throw corruptMove(`move ${request.operationId} lost its destination row before admission`);
    if (row.destinationIssueId !== null) return;
    assertAdmissible(db, bound, copy, counts);
    admitMoveCopy(db, bound, copy, counts);
  });
}

function admitMoveCopy(db: StoreDb, request: MoveRequest, copy: MoveCopy, counts: MoveCounts): void {
  if (counts.relations !== copy.relations.length) {
    throw corruptMove(
      `move ${request.operationId} recorded ${String(counts.relations)} relations but froze ${String(copy.relations.length)}`,
    );
  }
  const at = nowRfc3339();
  const issue = copy.issue;
  const issueRef = String(issue.issue_ref);
  const existing = db.prepare("select id from issues where issue_ref = ?").get(issueRef) as { id: string } | undefined;
  let issueId = existing?.id ?? null;
  if (issueId === null) {
    const first = copy.occurrences[0]!;
    const identityKey = computeIdentityKey(
      String(first.source_identity),
      String(first.root_cause_key),
      String(first.acceptance_key),
    );
    issueId = allocateIssueId(db);
    const revision = Number(issue.revision) + 1;
    db.prepare(
      "insert into issues(id, title, kind, severity, disposition, impact, acceptance, owner, registered_at, " +
        "closed_at, closure_note, created_at, updated_at, revision, provider, external_id, url, identity_key, milestone_id, issue_ref) " +
        "values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'local', null, null, ?, null, ?)",
    ).run(
      issueId,
      issue.title,
      issue.kind,
      issue.severity,
      issue.disposition,
      issue.impact,
      issue.acceptance,
      issue.owner,
      issue.registered_at,
      issue.closed_at,
      issue.closure_note,
      issue.created_at,
      at,
      revision,
      identityKey,
      issueRef,
    );
    for (const row of copy.occurrences) {
      db.prepare(
        "insert into occurrences(issue_id, occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, " +
          "location, observed_behavior, evidence_json, discovered_at, recorded_at, imported) " +
          "values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(issueId, row.occurrence_key, row.source_kind, row.source_identity, row.root_cause_key, row.acceptance_key,
        row.location, row.observed_behavior, row.evidence_json, row.discovered_at, row.recorded_at, row.imported);
    }
    for (const row of copy.provenance) {
      db.prepare(
        "insert into provenance(issue_id, kind, target, source_hash, legacy_project, legacy_bucket, legacy_entry_id, " +
          "legacy_json, imported_at, origin) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(issueId, row.kind, row.target, row.source_hash, row.legacy_project, row.legacy_bucket, row.legacy_entry_id,
        row.legacy_json, row.imported_at, row.origin);
    }
    for (const row of copy.transitions) {
      db.prepare(
        "insert into issue_transitions(issue_id, from_disposition, to_disposition, actor, occurred_at, recorded_at, reason, " +
          "evidence_json, imported, issue_revision) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      ).run(issueId, row.from_disposition, row.to_disposition, row.actor, row.occurred_at, row.recorded_at, row.reason,
        row.evidence_json, row.imported, row.issue_revision);
    }

    for (const edge of copy.relations) {
      const target = db.prepare("select id from issues where issue_ref = ?").get(edge.toRef) as { id: string } | undefined;
      if (target === undefined) {
        db.prepare("insert into relations(from_issue, relation, to_ref) values (?, ?, ?)").run(issueId, edge.relation, edge.toRef);
      } else if (edge.relation === "related" && issueId > target.id) {
        db.prepare("insert into relations(from_issue, relation, to_issue) values (?, ?, ?)").run(target.id, edge.relation, issueId);
      } else {
        db.prepare("insert into relations(from_issue, relation, to_issue) values (?, ?, ?)").run(issueId, edge.relation, target.id);
      }
    }

  }
  for (const edge of db
    .prepare("select from_issue as fromIssue, relation from relations where to_ref = ?")
    .all(issueRef) as Array<{ fromIssue: string; relation: string }>) {
    db.prepare("delete from relations where from_issue = ? and relation = ? and to_ref = ?").run(
      edge.fromIssue,
      edge.relation,
      issueRef,
    );
    if (edge.relation === "related" && edge.fromIssue > issueId) {
      db.prepare("insert into relations(from_issue, relation, to_issue) values (?, ?, ?)").run(issueId, edge.relation, edge.fromIssue);
    } else {
      db.prepare("insert into relations(from_issue, relation, to_issue) values (?, ?, ?)").run(edge.fromIssue, edge.relation, issueId);
    }
  }
  advanceRowTo(db, request.operationId, "destination", "verified");
  advanceIssueMove(db, {
    operationId: request.operationId,
    role: "destination",
    from: "verified",
    to: "switched",
    destinationIssueId: issueId,
  });
}

/**
 * invariant: Publication happens once per operation id and is the one destructive step. The source row
 * leaves the blocking set FIRST in the same transaction (or the lane's own trigger refuses the
 * publication it exists to allow), then the record's incoming edges become `to_ref` edges so nothing in
 * this lane still names a record that is leaving, then its children and the record are deleted. The
 * count of rewritten edges is verified against the staged count: a relation that landed mid-flight
 * rolls the whole publication back.
 */
export async function publishMove(context: StoreContext, request: MoveRequest): Promise<void> {
  const { row: source, resume } = await requireSourceRow(context, request, "publish");
  if (source.phase === "published") return;
  if (source.phase !== "switched") {
    throw new StoreError(
      "collaboration.operation-partial",
      `Move ${request.operationId} is at phase ${source.phase}, so it cannot publish: only a switched move deletes its source ` +
        `record. Nothing was modified.`,
      {
        operation_id: request.operationId,
        phase: source.phase,
        recovery: `Reissue the same move to resume from that phase: \`${resume}\`.`,
      },
    );
  }
  const destination = await destinationLaneOf(source.destinationAuthority);
  const admitted = await destinationRowIn(destination, request.operationId);
  if (admitted?.destinationIssueId == null) {
    throw new StoreError(
      "collaboration.operation-partial",
      `Move ${request.operationId} has not been admitted by ${source.destinationAuthority} yet, so publishing would delete ` +
        `the only copy of the record. Nothing was modified.`,
      {
        operation_id: request.operationId,
        phase: "switched",
        recovery:
          `Reissue the same move: it resumes at the destination admission and publishes once that has landed; nothing is lost. ` +
          `\`${resume}\``,
      },
    );
  }
  const counts = JSON.parse(source.stagedCounts) as MoveCounts;
  await runMoveTransition(context, request, "published", (handle) => {
    const { db } = handle;
    const row = readIssueMove(db, request.operationId, "source");
    if (row === null) throw corruptMove(`move ${request.operationId} lost its source row before publication`);
    if (row.phase === "published") return;
    advanceIssueMove(db, { operationId: request.operationId, role: "source", from: row.phase, to: "published" });
    removeSourceRecord(db, row, counts);
  });
}

function removeSourceRecord(db: StoreDb, row: IssueMoveRecord, counts: MoveCounts): void {
  const issueId = row.sourceIssueId;
  const rewritten = db
    .prepare("update relations set to_issue = null, to_ref = ? where to_issue = ? and from_issue in (select id from issues)")
    .run(row.issueRef, issueId) as { changes?: number };
  const rewrittenCount = Number(rewritten?.changes ?? 0);
  if (rewrittenCount > counts.relationsLeftBehind) {
    throw new StoreError(
      "collaboration.operation-partial",
      `Move ${row.operationId} counted ${String(counts.relationsLeftBehind)} incoming relation(s) when it was staged, but ` +
        `this publication rewrote ${String(rewrittenCount)}: a relation landed while the move was in flight. The publication ` +
        `rolled back and the record is unchanged.`,
      {
        operation_id: row.operationId,
        issue_id: issueId,
        expected: counts.relationsLeftBehind,
        rewritten: rewrittenCount,
        recovery:
          "Reissue the same move once no writer holds this record; the staged payload and the source record are unchanged.",
      },
    );
  }
  db.prepare("delete from relations where from_issue = ?").run(issueId);
  const removedSyncRows = countOf(db, "select count(*) as n from issue_sync_state where local_id = ?", issueId);
  db.prepare("delete from issue_sync_state where local_id = ?").run(issueId);
  db.prepare("delete from occurrences where issue_id = ?").run(issueId);
  db.prepare("delete from issue_transitions where issue_id = ?").run(issueId);
  db.prepare("delete from provenance where issue_id = ?").run(issueId);

  db.prepare("delete from issues where id = ?").run(issueId);
  db.prepare("update issue_moves set removed_sync_rows = ?, updated_at = ? where operation_id = ? and role = 'source'").run(
    removedSyncRows,
    nowRfc3339(),
    row.operationId,
  );
}

/**
 * invariant: Discard never touches the record: the source row leaves the blocking set and becomes
 * `discarded`, which restores every source write, and the destination staging is then deleted so a
 * half-written copy never outlives its move.
 *
 * invariant: A switch that never admitted its record is discardable, because the destination then holds
 * no member of it. The no-admission decision and the admission itself are the SAME destination write
 * transaction: discard CLAIMS the destination row as `discarded` there, and admission refuses a claimed
 * row. Whichever commits first therefore wins, so the record is never both restored here and a member
 * there. A destination row that does not exist yet is claimed too, because a staging re-created after
 * this decision must not be admitted.
 */
export async function discardMove(context: StoreContext, request: MoveRequest): Promise<MoveReceipt> {
  const { row: before, resume } = await requireSourceRow(context, request, "discard");
  if (before.phase === "published") {
    throw new StoreError(
      "collaboration.move-phase-invalid",
      `Move ${request.operationId} already published, so its destination copy is the record and there is nothing to discard. ` +
        `Nothing was modified.`,
      { operation_id: request.operationId, phase: before.phase, allowed: [] },
    );
  }
  if (before.phase !== "discarded") {
    const lane = await openCollaborationStore(context, "read");
    try {
      assertMoveBase(lane.db, { ...request, expectedStoreRevision: undefined });
    } finally {
      lane.close();
    }
  }
  const destination = await destinationLaneOf(before.destinationAuthority);
  const staged = await destinationRowIn(destination, request.operationId);
  if (staged?.destinationIssueId != null) throw admittedDiscardRefusal(before, resume, staged.destinationIssueId);
  await moveGapForTest?.("discard");
  await writeCollaborationStage(destination, ({ db }) => {
    const row = readIssueMove(db, request.operationId, "destination");
    if (row === null) {
      recordIssueMove(db, { ...before, role: "destination", destinationIssueId: null, phase: "discarded" });
      return;
    }
    if (row.destinationIssueId !== null) throw admittedDiscardRefusal(before, resume, row.destinationIssueId);
    if (row.phase !== "discarded") advanceRowTo(db, request.operationId, "destination", "discarded");
  });
  if (before.phase !== "discarded") {
    await runMoveTransition(context, request, "discarded", (handle) => {
      advanceRowTo(handle.db, request.operationId, "source", "discarded");
    });
  }
  await deleteDestinationStaging(destination, request.operationId);
  return {
    operationId: request.operationId,
    phase: "discarded",
    issueRef: before.issueRef,
    sourceIssueId: before.sourceIssueId ?? request.sourceIssueId,
    destinationIssueId: null,
    destinationAuthority: before.destinationAuthority,
    resumedFrom: before.phase,
  };
}

/**
 * invariant: `--discard` on a cross-authority move. A one-checkout move keeps BOTH ledger halves in
 * lanes this checkout can open, so one run releases both. A two-checkout exchange holds ONE half per
 * checkout — the other lives in the peer's authority, whose lane this checkout cannot open — so each
 * side releases the row it holds and the source record is writable again as soon as its own source
 * row leaves the blocking set. A move this lane never recorded refuses by name before the route is
 * read. Before the switch neither side holds the member, which is exactly the window in which
 * abandoning is lossless.
 */
export async function discardAcrossAuthorities(context: StoreContext, request: MoveRequest): Promise<MoveReceipt> {
  const own = resolveCollaborationLocation(context);
  if (own.mode === "remote") {
    throw new StoreError(
      "collaboration.mode-unavailable",
      "This checkout is a read-only provider observation cache, so it holds no writable move ledger to discard. Edit the " +
        "record directly in GitHub or Linear and import it with `mstar issue-sync ingest --records <file|->`, or switch " +
        "this checkout to local or mirror collaboration and retry the same verb. Nothing was modified.",
      {
        recovery:
          "Edit the record directly in GitHub or Linear and import it with `mstar issue-sync ingest --records <file|->`, or switch this checkout to local or mirror collaboration and retry the same verb.",
      },
    );
  }
  const role: IssueMoveRole = own.repoKey === request.destinationAuthority ? "destination" : "source";
  if (role === "source" && (await boundOwnSourceRow(context, request)) === null) {
    throw noSuchMove(request.operationId, "discard");
  }
  const row = await ownLaneRow(context, request.operationId, role);
  if (row === null) throw noSuchMove(request.operationId, "discard");

  const addressed = request.sourceIssueId === row.issueRef ? (row.sourceIssueId ?? row.issueRef) : request.sourceIssueId;
  await readOwnLane(context, (db) => assertBoundRequest(db, row, { ...request, sourceIssueId: addressed }));
  if (row.destinationIssueId !== null) throw admittedDiscardRefusal(row, "the recorded move", row.destinationIssueId);
  if (row.phase === "published") {
    throw new StoreError(
      "collaboration.move-phase-invalid",
      `Move ${request.operationId} already published, so its destination copy is the record and there is nothing to discard ` +
        `in this authority. Nothing was modified.`,
      { operation_id: request.operationId, phase: row.phase, allowed: [] },
    );
  }
  if (role === "source" && row.phase === "switched") {
    throw new StoreError(
      "collaboration.move-phase-invalid",
      `Move ${request.operationId} already handed its switch document to ${row.destinationAuthority}, which may hold the ` +
        `only copy of ${row.issueRef}; a switched exchange source is never cancelled. Nothing was modified.`,
      {
        operation_id: request.operationId,
        phase: row.phase,
        destination_authority: row.destinationAuthority,
        recovery:
          `Finish the move instead: reissue \`mstar issue move --id ${row.issueRef} --to-authority ${row.destinationAuthority} --input <admission-document>\` ` +
          `to publish it. If the destination abandoned its half, settle the provider record directly in GitHub or Linear ` +
          `and import it with \`mstar issue-sync ingest --records <file|->\`, then reissue this --discard.`,
      },
    );
  }
  if (row.phase !== "discarded") {
    await writeOwnLaneRow(context, (db) => {
      advanceRowTo(db, request.operationId, role, "discarded");
    });
  }
  return {
    operationId: request.operationId,
    phase: "discarded",
    issueRef: row.issueRef,
    sourceIssueId: row.sourceIssueId ?? request.sourceIssueId,
    destinationIssueId: null,
    destinationAuthority: row.destinationAuthority,
    resumedFrom: row.phase,
  };
}

/**
 * invariant: The one staged route. It resumes from whatever phase the source row already holds and
 * stops at the phase the caller asked for, so the same command completes a move interrupted at any
 * boundary. Every step is idempotent by the move's operation id.
 *
 * invariant: A terminal `discarded` row is finished, not merely reported: discard commits the source
 * first and deletes the destination staging after, so an interruption between those two commits leaves
 * work this replay alone can see. `published` needs nothing, because publication already deleted both
 * sides.
 */
export async function moveAcrossAuthorities(
  context: StoreContext,
  request: MoveRequest,
  target: "staged" | "verified" | "switched" | "published" = "published",
): Promise<MoveReceipt> {
  const before = await boundSourceRow(context, request);
  if (before !== null && before.phase === "discarded") {
    await deleteDestinationStaging(await destinationLaneOf(before.destinationAuthority), request.operationId);
    return receiptOf(context, request, before.phase);
  }
  if (before !== null && before.phase === "published") return receiptOf(context, request, before.phase);
  if (before !== null) {
    const claimed = await destinationRowIn(await destinationLaneOf(before.destinationAuthority), request.operationId);
    if (claimed?.phase === "discarded") return discardMove(context, request);
  }
  await stageMove(context, request);
  if (target !== "staged") {
    await verifyMove(context, request);
    if (target !== "verified") {
      await switchMove(context, request);
      if (target === "published") await publishMove(context, request);
    }
  }
  return receiptOf(context, request, before?.phase ?? null);
}

async function receiptOf(
  context: StoreContext,
  request: MoveRequest,
  resumedFrom: IssueMovePhase | null,
): Promise<MoveReceipt> {
  const { row: source } = await requireSourceRow(context, request, "read");
  const destination = await destinationLaneOf(source.destinationAuthority);
  const destinationRow = await destinationRowIn(destination, request.operationId);
  return {
    operationId: request.operationId,
    phase: source.phase,
    issueRef: source.issueRef,
    sourceIssueId: source.sourceIssueId ?? request.sourceIssueId,
    destinationIssueId: destinationRow?.destinationIssueId ?? null,
    destinationAuthority: source.destinationAuthority,
    resumedFrom,
  };
}

// see packages/engine/src/kernel/contracts.ts — frozenMoveRefusal, switchedMoveFor, assertPresented, SWITCHED_NOT_PRESENTED_SQL re-exported above

const DOCUMENT_PHASE = {
  request: "source",
  staged: "destination",
  switch: "source",
  admission: "destination",
} as const;

/**
 * invariant: The exchange document is a pure function of the ledger row that emitted it, so a
 * reissued command re-derives it instead of remembering it. It carries the frozen copy with its
 * digest and counts: the receiving checkout verifies against the bytes this one froze rather than
 * trusting a file it was handed.
 */
export type IssueMoveDocument = Readonly<{
  version: 1;
  phase: IssueMoveDocumentPhase;
  route: IssueMoveRoute;
  operationId: string;
  issueRef: string;
  sourceAuthority: string;
  destinationAuthority: string;
  actor: string;
  reason: string;
  payloadJson: string;
  stagedCounts: string;
  sourceStoreId: string;
  sourceEpoch: number;
  sourceIssueId: string | null;
  destinationIssueId: string | null;
  confirmation: IssueMoveConfirmation | null;
}>;

function documentRefusal(detail: string, details: Record<string, unknown> = {}): StoreError {
  return new StoreError("remote.input-invalid", `The move document ${detail}; nothing was read.`, details);
}

/**
 * invariant: An exchange document arrives from the other checkout as a file, so every field is proved
 * before anything acts on it — including that its payload still hashes to the digest it carries, which
 * is what makes it the same frozen copy and not a rewritten one.
 */
export function moveDocumentOf(value: unknown): IssueMoveDocument {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw documentRefusal("must be a JSON object");
  const body = value as Record<string, unknown>;
  const text = (field: string): string => {
    const raw = body[field];
    if (typeof raw !== "string" || raw.trim() === "") throw documentRefusal(`carries no ${field}`, { field });
    return raw;
  };
  const nullable = (field: string): string | null => {
    const raw = body[field];
    if (raw === undefined || raw === null) return null;
    if (typeof raw !== "string") throw documentRefusal(`carries a non-string ${field}`, { field });
    return raw;
  };
  const phases = Object.keys(DOCUMENT_PHASE) as IssueMoveDocumentPhase[];
  if (body.version !== 1 || !phases.includes(body.phase as IssueMoveDocumentPhase)) {
    throw documentRefusal(`must carry version 1 and one of phases ${phases.join(", ")}`, {
      version: body.version ?? null,
      phase: body.phase ?? null,
    });
  }
  const issueRef = text("issueRef");
  if (!ISSUE_REF_PATTERN.test(issueRef)) throw documentRefusal("carries a malformed issueRef", { issueRef });
  const operationId = text("operationId");
  const payloadJson = text("payloadJson");
  const stagedCounts = text("stagedCounts");
  try {
    JSON.parse(stagedCounts);
  } catch {
    throw documentRefusal("carries stagedCounts that are not JSON", { operationId });
  }
  const route = text("route");
  if (!ISSUE_MOVE_ROUTES.includes(route as IssueMoveRoute)) {
    throw documentRefusal(`carries route ${route}, not one of ${ISSUE_MOVE_ROUTES.join(", ")}`, { operationId, route });
  }
  const sourceStoreId = text("sourceStoreId");
  const sourceEpoch = body.sourceEpoch;
  if (typeof sourceEpoch !== "number" || !Number.isSafeInteger(sourceEpoch) || sourceEpoch < 1) {
    throw documentRefusal("carries no positive sourceEpoch", { operationId });
  }
  const confirmation = ((): IssueMoveConfirmation | null => {
    const raw = body.confirmation;
    if (raw === undefined || raw === null) return null;
    if (typeof raw !== "object" || Array.isArray(raw)) {
      throw documentRefusal("carries a confirmation that is not an object", { operationId });
    }
    const entry = raw as Record<string, unknown>;
    const memberOf = (field: string): string => {
      const value = entry[field];
      if (typeof value !== "string" || value.trim() === "") {
        throw documentRefusal(`carries a confirmation with no ${field}`, { field: `confirmation.${field}` });
      }
      return value;
    };
    const counts = entry.counts;
    if (counts === null || typeof counts !== "object" || Array.isArray(counts)) {
      throw documentRefusal("carries a confirmation with no counts", { operationId });
    }
    const counted = counts as Record<string, unknown>;
    const countOf = (field: keyof Omit<MoveCounts, "relationsLeftBehind">): number => {
      const value = counted[field];
      if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
        throw documentRefusal(`carries a confirmation with no ${field} count`, {
          field: `confirmation.counts.${field}`,
        });
      }
      return value;
    };
    return {
      operationId: memberOf("operationId"),
      providerIssueId: memberOf("providerIssueId"),
      counts: {
        occurrences: countOf("occurrences"),
        issueTransitions: countOf("issueTransitions"),
        provenance: countOf("provenance"),
        relations: countOf("relations"),
      },
    };
  })();
  return {
    version: 1,
    phase: body.phase as IssueMoveDocumentPhase,
    operationId,
    issueRef,
    route: route as IssueMoveRoute,
    sourceAuthority: text("sourceAuthority"),
    destinationAuthority: text("destinationAuthority"),
    actor: text("actor"),
    reason: text("reason"),
    payloadJson,
    stagedCounts,
    sourceStoreId,
    sourceEpoch,
    sourceIssueId: nullable("sourceIssueId"),
    destinationIssueId: nullable("destinationIssueId"),
    confirmation,
  };
}

function documentOfRow(
  row: IssueMoveRecord,
  phase: IssueMoveDocumentPhase,
  confirmation: IssueMoveConfirmation | null = null,
): IssueMoveDocument {
  return {
    version: 1,
    phase,
    operationId: row.operationId,
    issueRef: row.issueRef,
    sourceAuthority: row.sourceAuthority,
    destinationAuthority: row.destinationAuthority,
    route: row.route,
    actor: row.actor,
    reason: row.reason,
    payloadJson: row.payloadJson,
    stagedCounts: row.stagedCounts,
    sourceStoreId: row.sourceStoreId,
    sourceEpoch: row.sourceEpoch,
    sourceIssueId: row.sourceIssueId,
    destinationIssueId: row.destinationIssueId,
    confirmation,
  };
}

function owedRequestDocument(row: IssueMoveRecord): IssueMoveDocument | null {
  return row.phase === "published" || row.phase === "discarded" ? null : documentOfRow(row, "request");
}

function assertAdmissionConfirmed(
  handoff: IssueMoveDocument,
  request: MoveRequest,
  source: IssueMoveRecord,
  expected: Omit<MoveCounts, "relationsLeftBehind">,
): void {
  const refusal = (detail: string): never => {
    throw new StoreError(
      "collaboration.move-phase-invalid",
      `The handoff carries phase admission but ${detail}. Nothing was modified: the source record ` +
        `${String(source.sourceIssueId ?? source.issueRef)} is still here.`,
      {
        operation_id: request.operationId,
        issue_ref: source.issueRef,
        phase: source.phase,
        recovery:
          "Reissue this command with the admission document the destination wrote after its `outbox-receipt` confirmed the " +
          "create intent; the same operation id and the same --id resume the move.",
      },
    );
  };
  if (handoff.destinationIssueId === null) {
    return refusal("names no admitted record, and a real admission always names the provider issue it adopted");
  }
  if (!isRemoteProviderRecordId(handoff.destinationIssueId)) {
    return refusal(
      `names admitted record ${handoff.destinationIssueId}, which is not a provider issue id (Linear UUID or canonical base-10 GitHub numeric id); a real admission always ` +
        `names the provider record the confirmed create landed as`,
    );
  }
  const confirmation = handoff.confirmation;
  if (confirmation === null) {
    return refusal(
      "carries no confirmed provider create, so there is no evidence the record left this authority for a member",
    );
  }
  const createOperationId = remoteMoveOperationId(request.operationId, "create");
  if (confirmation.operationId !== createOperationId) {
    return refusal(
      `names create step ${confirmation.operationId}, not the ${createOperationId} this move freezes`,
    );
  }
  if (!isRemoteProviderRecordId(confirmation.providerIssueId)) {
    return refusal(
      `confirms provider record ${confirmation.providerIssueId}, which is not a provider issue id (Linear UUID or canonical base-10 GitHub numeric id)`,
    );
  }
  if (confirmation.providerIssueId !== handoff.destinationIssueId) {
    return refusal(
      `confirms ${confirmation.providerIssueId} while the admission names ${handoff.destinationIssueId}`,
    );
  }
  const differing = (Object.keys(expected) as Array<keyof typeof expected>).filter(
    (member) => expected[member] !== confirmation.counts[member],
  );
  if (differing.length > 0) {
    return refusal(
      `confirms ${JSON.stringify(confirmation.counts)}, not the ${JSON.stringify(expected)} this move froze ` +
        `(${differing.join(", ")})`,
    );
  }
}

function assertDocumentBound(document: IssueMoveDocument, request: MoveRequest): void {
  const differing: string[] = [];
  if (document.operationId !== request.operationId) differing.push("operationId");
  if (document.destinationAuthority !== request.destinationAuthority) differing.push("destinationAuthority");

  const actorMatches =
    document.actor === request.actor ||
    (document.actor === RETIRED_MOVE_ACTOR && request.actor === RETIRED_MOVE_RECOVERY_ACTOR);
  if (!actorMatches) differing.push("actor");
  if (document.reason !== request.reason) differing.push("reason");
  if (document.issueRef !== request.sourceIssueId) differing.push("sourceIssueId");
  if (differing.length === 0) return;
  throw issueRefusal(
    "store.operation-conflict",
    `The move document describes a different operation than this command carries; it differs in ${differing.join(", ")}. ` +
      `A document is only acted on by the move it belongs to. Nothing was modified.`,
    { operation_id: request.operationId, differing_fields: differing },
  );
}

/** note: What one exchange run left behind, plus the document the other checkout needs next. */
export type ExchangeReceipt = Readonly<{
  operationId: string;
  phase: IssueMovePhase;
  side: IssueMoveRole;
  issueRef: string;
  sourceIssueId: string | null;
  destinationIssueId: string | null;
  destinationAuthority: string;
  pendingOperationId: string | null;
  document: IssueMoveDocument | null;
}>;

function exchangeReceipt(
  row: IssueMoveRecord,
  side: IssueMoveRole,
  document: IssueMoveDocument | null,
  pendingOperationId: string | null = null,
): ExchangeReceipt {
  return {
    operationId: row.operationId,
    phase: row.phase,
    side,
    issueRef: row.issueRef,
    sourceIssueId: row.sourceIssueId,
    destinationIssueId: row.destinationIssueId,
    destinationAuthority: row.destinationAuthority,
    pendingOperationId,
    document,
  };
}

async function ownLaneRow(context: StoreContext, operationId: string, role: IssueMoveRole): Promise<IssueMoveRecord | null> {
  return moveRowIn(context, operationId, role);
}

async function writeOwnLaneRow(
  context: StoreContext,
  apply: (db: StoreDb, lane: { repoKey: string; storeId: string; epoch: number }) => void,
): Promise<void> {
  await withCollaborationWrite(context, (handle) => apply(handle.db, handle.authority));
}

async function requireOwnSourceRow(context: StoreContext, request: MoveRequest, step: string): Promise<IssueMoveRecord> {
  const row = await ownLaneRow(context, request.operationId, "source");
  if (row === null) throw noSuchMove(request.operationId, step);
  await readOwnLane(context, (db) => assertBoundRequest(db, row, request));
  return row;
}

async function boundOwnSourceRow(context: StoreContext, request: MoveRequest): Promise<IssueMoveRecord | null> {
  const row = await ownLaneRow(context, request.operationId, "source");
  if (row !== null) await readOwnLane(context, (db) => assertBoundRequest(db, row, request));
  return row;
}

async function readOwnLane<T>(context: StoreContext, apply: (db: StoreDb) => T): Promise<T> {
  const handle = await openCollaborationStore(context, "read");
  try {
    return apply(handle.db);
  } finally {
    handle.close();
  }
}

/** note: The deterministic provider operation id of one move step: the same move and step always derives it. */
export function remoteMoveOperationId(operationId: string, step: string): string {
  const bytes = createHash("sha256").update(`move-step:${operationId}:${step}`, "utf8").digest();
  const hex = Buffer.from(bytes.subarray(0, 16)).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function documentMismatch(row: IssueMoveRecord, document: IssueMoveDocument): string | null {
  if (document.issueRef !== row.issueRef) return `the handoff carries reference ${document.issueRef}, not ${row.issueRef}`;
  if (document.payloadJson !== row.payloadJson) {
    return "the handoff's payload differs from the payload frozen with this row";
  }
  if (document.sourceStoreId !== row.sourceStoreId || document.sourceEpoch !== row.sourceEpoch) {
    return (
      `the handoff names source generation ${document.sourceStoreId}/${String(document.sourceEpoch)}, not ` +
      `${row.sourceStoreId}/${String(row.sourceEpoch)}`
    );
  }
  return document.stagedCounts === row.stagedCounts
    ? null
    : `the handoff counts ${document.stagedCounts}, not ${row.stagedCounts}`;
}
function adoptCarriedCopy(row: IssueMoveRecord, document: IssueMoveDocument): MoveCopy | null {
  let staged: MoveCopy;
  let carried: MoveCopy;
  try {
    staged = JSON.parse(row.payloadJson) as MoveCopy;
    carried = JSON.parse(document.payloadJson) as MoveCopy;
  } catch {
    return null;
  }
  for (const column of ["issue_ref", "identity_key", "disposition", "closed_at", "closure_note"] as const) {
    // hash-gate: authorized — Canonical equality proves the carried copy keeps the record's identity and live disposition: identity columns and the tombstone's own writes must equal the staged values; every other field is the confirmed subject's own, which a reviewed repair legitimately rewrote.
    if (JSON.stringify(carried.issue[column] ?? null) !== JSON.stringify(staged.issue[column] ?? null)) return null;
  }
  const stagedFirst = staged.occurrences[0];
  const carriedFirst = carried.occurrences[0];
  for (const column of ["source_identity", "root_cause_key", "acceptance_key"] as const) {
    // hash-gate: authorized — Canonical equality proves the carried copy's first occurrence keeps the identity triple the destination admission derives `identity_key` from; a prepended observation with a different triple is a different record, not a repair.
    if (JSON.stringify(carriedFirst?.[column] ?? null) !== JSON.stringify(stagedFirst?.[column] ?? null)) return null;
  }
  const members: Array<keyof Omit<MoveCopy, "issue">> = ["occurrences", "transitions", "provenance", "relations"];
  for (const member of members) {
    const before = staged[member];
    const after = carried[member];
    if (!Array.isArray(before) || !Array.isArray(after) || after.length < before.length) return null;
    const used = new Array<boolean>(after.length).fill(false);
    for (const row of before) {
      const at = after.findIndex(
        // hash-gate: authorized — Canonical equality is the only proof every staged row survives unchanged in the carried set; a missing row names a rewritten, not extended, payload.
        (candidate, index) => !used[index] && JSON.stringify(candidate) === JSON.stringify(row),
      );
      if (at < 0) return null;
      used[at] = true;
    }
  }
  return carried;
}

async function refuseDocumentMismatch(
  context: StoreContext,
  request: MoveRequest,
  row: IssueMoveRecord,
  mismatch: string,
): Promise<never> {
  await writeOwnLaneRow(context, (db) => {
    advanceRowTo(db, request.operationId, row.role, "discarded");
  });
  const record = row.sourceIssueId === null ? row.issueRef : `${row.sourceIssueId} (${row.issueRef})`;
  throw new StoreError(
    "collaboration.operation-partial",
    `Move ${request.operationId} failed verification against the peer's handoff: ${mismatch}. The move is discarded: the ` +
      `source record ${record} is untouched.`,
    {
      operation_id: request.operationId,
      issue_ref: row.issueRef,
      phase: "discarded",
      mismatch,
      recovery:
        "Reissue the move under a new --operation-id once both checkouts carry what the source froze; the source record " +
        "was never modified.",
    },
  );
}

/**
 * invariant: Local to remote, source half (spec T2 steps 1 and 3). Without a handoff the source freezes
 * the record, writes its `staged` row and emits the `request` document — nothing is written in the
 * destination lane, which this checkout cannot open. With the destination's `admission` handoff it
 * verifies that handoff against its own row, switches, and publishes once. Source writes are fenced
 * from the `staged` commit on, by the lane's own triggers.
 */
export async function exchangeLocalToRemote(
  context: StoreContext,
  request: MoveRequest,
  handoff: IssueMoveDocument | null,
): Promise<ExchangeReceipt> {
  const existing = await boundOwnSourceRow(context, request);
  if (handoff === null) {
    if (existing !== null) return exchangeReceipt(existing, "source", owedRequestDocument(existing));
    await withCollaborationWrite(context, (handle) => {
      if (readIssueMove(handle.db, request.operationId, "source") !== null) return;
      assertMoveBase(handle.db, request);
      assertStageable(handle.db, request);
      if (handle.authority.repoKey === request.destinationAuthority) {
        throw issueRefusal(
          "issue.scope-refused",
          `${request.destinationAuthority} is this record's own authority, so there is nothing to carry across one. ` +
            `Nothing was moved.`,
          {
            recovery:
              `Choose a different destination repository and reissue this move with the same --operation-id.`,
          },
        );
      }
      const frozen = freezeMoveCopy(handle.db, request.sourceIssueId);
      const payloadJson = JSON.stringify(frozen.copy);
      recordIssueMove(handle.db, {
        operationId: request.operationId,
        role: "source",
        route: "local-remote",
        requestHash: digestOf(`${request.operationId}\n${request.sourceIssueId}\n${request.destinationAuthority}`),
        issueRef: String(frozen.copy.issue.issue_ref),
        sourceIssueId: request.sourceIssueId,
        destinationIssueId: null,
        sourceAuthority: handle.authority.repoKey,
        destinationAuthority: request.destinationAuthority,
        actor: request.actor,
        reason: request.reason,
        phase: "staged",
        payloadJson,
        stagedCounts: JSON.stringify(frozen.counts),
        sourceStoreId: handle.authority.storeId,
        sourceEpoch: handle.authority.epoch,
        removedSyncRows: 0,
      });
      handle.db.prepare("update collaboration_meta set revision = revision + 1 where id = 1").run();
    });
    const row = await requireOwnSourceRow(context, request, "stage");
    return exchangeReceipt(row, "source", documentOfRow(row, "request"));
  }
  const source = existing ?? (await requireOwnSourceRow(context, request, "switch"));
  if (handoff.phase !== "admission") {
    throw new StoreError(
      "collaboration.move-phase-invalid",
      `The handoff carries phase ${handoff.phase}, but the source's next step is the destination's admission; nothing was ` +
        `modified.`,
      { operation_id: request.operationId, phase: handoff.phase },
    );
  }
  const mismatch = documentMismatch(source, handoff);
  if (mismatch !== null) return await refuseDocumentMismatch(context, request, source, mismatch);
  const frozenCounts = JSON.parse(source.stagedCounts) as MoveCounts;
  assertAdmissionConfirmed(handoff, request, source, {
    occurrences: frozenCounts.occurrences,
    issueTransitions: frozenCounts.issueTransitions,
    provenance: frozenCounts.provenance,
    relations: frozenCounts.relations,
  });
  if (source.phase === "published") return exchangeReceipt(source, "source", null);
  if (source.phase === "staged" || source.phase === "verified") {
    await runMoveTransition(context, request, "verified", (handle) => {
      advanceRowTo(handle.db, request.operationId, "source", "verified");
    });
    await runMoveTransition(context, request, "switched", (handle) => {
      advanceRowTo(handle.db, request.operationId, "source", "switched");
    });
  }
  const counts = frozenCounts;
  await runMoveTransition(context, request, "published", (handle) => {
    const row = readIssueMove(handle.db, request.operationId, "source");
    if (row === null) throw corruptMove(`move ${request.operationId} lost its source row before publication`);
    if (row.phase === "published") return;
    advanceIssueMove(handle.db, { operationId: request.operationId, role: "source", from: row.phase, to: "published" });
    removeSourceRecord(handle.db, row, counts);
  });
  const published = await requireOwnSourceRow(context, request, "publish");
  return exchangeReceipt(published, "source", null);
}

/**
 * invariant: Local to remote, destination half (spec T2 steps 2 and 3). The remote checkout writes its
 * own `staged` row from the `request` handoff and freezes ONE `issue-create` carrying the handoff's
 * existing `issue_ref` and complete subject; a durable enqueue answers `remote.effect-pending`. Once
 * the host's receipt confirms that intent it verifies the confirmation holds the reference and the
 * carried counts, writes its row `switched` and emits the `admission` document.
 */
/**
 * invariant: Remote to local, destination half (spec T2 steps 2 and 4). The local checkout writes its
 * own `staged` row from the `request` handoff, verifies the handoff against that row, and emits the
 * `staged` document — it admits nothing yet, because the source's tombstone must be confirmed first.
 * On the source's `switch` handoff it admits the record and emits the `admission` document.
 */
export async function exchangeLocalDestination(
  context: StoreContext,
  request: MoveRequest,
  handoff: IssueMoveDocument,
): Promise<ExchangeReceipt> {
  assertDocumentBound(handoff, request);
  const destination = resolveCollaborationLocation(context);
  if (destination.repoKey !== request.destinationAuthority) {
    throw issueRefusal(
      "issue.scope-refused",
      `This checkout is bound to ${destination.repoKey}, but the move addresses ${request.destinationAuthority} as its ` +
        `destination, so it cannot admit the record here. Nothing was admitted.`,
      { repoKey: destination.repoKey, destinationAuthority: request.destinationAuthority },
    );
  }
  if (handoff.phase === "request") {
    const copy = JSON.parse(handoff.payloadJson) as MoveCopy;
    const counts = JSON.parse(handoff.stagedCounts) as MoveCounts;
    const row = await writeDestinationRow(context, request, handoff, (db) => {
      assertAdmissible(db, { ...request, actor: handoff.actor, reason: handoff.reason }, copy, counts);
    });
    const mismatch = documentMismatch(row, handoff);
    if (mismatch !== null) return await refuseDocumentMismatch(context, request, row, mismatch);
    await writeOwnLaneRow(context, (db) => {
      advanceRowTo(db, request.operationId, "destination", "verified");
    });
    const verified = await requireOwnDestinationRow(context, request);
    return exchangeReceipt(verified, "destination", documentOfRow(verified, "staged"));
  }
  if (handoff.phase !== "switch") {
    throw new StoreError(
      "collaboration.move-phase-invalid",
      `The handoff carries phase ${handoff.phase}, but the destination's next step is the source's switch; nothing was ` +
        `admitted.`,
      { operation_id: request.operationId, phase: handoff.phase },
    );
  }
  let row = await requireOwnDestinationRow(context, request);
  if (row.destinationIssueId !== null) return exchangeReceipt(row, "destination", documentOfRow(row, "admission"));
  if (handoff.payloadJson !== row.payloadJson) {
    const replaced = adoptCarriedCopy(row, handoff);
    if (replaced === null) {
      return await refuseDocumentMismatch(
        context,
        request,
        row,
        "the handoff's payload differs from the payload frozen with this row",
      );
    }
    await writeOwnLaneRow(context, (db) => {
      db.prepare(
        "update issue_moves set payload_json = ?, staged_counts = ?, updated_at = ? " +
          "where operation_id = ? and role = 'destination'",
      ).run(handoff.payloadJson, handoff.stagedCounts, nowRfc3339(), request.operationId);
    });
    row = await requireOwnDestinationRow(context, request);
  }
  const mismatch = documentMismatch(row, handoff);
  if (mismatch !== null) return await refuseDocumentMismatch(context, request, row, mismatch);
  const copy = JSON.parse(row.payloadJson) as MoveCopy;
  const counts = JSON.parse(row.stagedCounts) as MoveCounts;
  const bound: MoveRequest = { ...request, actor: row.actor, reason: row.reason };
  const admitted = await writeOwnLaneRow(context, (db) => {
    assertAdmissible(db, bound, copy, counts);
    admitMoveCopy(db, bound, copy, counts);
  }).then(() => requireOwnDestinationRow(context, request));
  return exchangeReceipt(admitted, "destination", documentOfRow(admitted, "admission"));
}

async function requireOwnDestinationRow(context: StoreContext, request: MoveRequest): Promise<IssueMoveRecord> {
  const row = await ownLaneRow(context, request.operationId, "destination");
  if (row === null) throw noSuchMove(request.operationId, "admit");
  return row;
}

async function writeDestinationRow(
  context: StoreContext,
  request: MoveRequest,
  handoff: IssueMoveDocument,
  guard?: (db: StoreDb) => void,
): Promise<IssueMoveRecord> {
  await writeOwnLaneRow(context, (db) => {
    const existing = readIssueMove(db, request.operationId, "destination");
    if (existing !== null) {
      if (existing.phase === "discarded") {
        throw new StoreError(
          "collaboration.move-phase-invalid",
          `Move ${request.operationId} was discarded in this authority, so its staged copy is never admitted and this ` +
            `document stages nothing. Nothing was modified.`,
          { operation_id: request.operationId, phase: existing.phase },
        );
      }
      return;
    }
    assertMoveBase(db, { ...request, expectedRevision: undefined });
    guard?.(db);
    recordIssueMove(db, {
      operationId: handoff.operationId,
      role: "destination",
      route: `${routeIsRemoteSourced(handoff.route) ? "remote" : "local"}-local` as IssueMoveRoute,
      requestHash: digestOf(`${handoff.operationId}\n${handoff.issueRef}\n${handoff.sourceAuthority}`),
      issueRef: handoff.issueRef,
      sourceIssueId: handoff.sourceIssueId,
      destinationIssueId: null,
      sourceAuthority: handoff.sourceAuthority,
      destinationAuthority: handoff.destinationAuthority,
      actor: handoff.actor,
      reason: handoff.reason,
      phase: "staged",
      payloadJson: handoff.payloadJson,
      stagedCounts: handoff.stagedCounts,
      sourceStoreId: handoff.sourceStoreId,
      sourceEpoch: handoff.sourceEpoch,
      removedSyncRows: 0,
    });
  });
  const row = await ownLaneRow(context, request.operationId, "destination");
  if (row === null) throw corruptMove(`move ${request.operationId} holds no destination row after writing one`);
  return row;
}


/**
 * invariant: The one entry the verb calls. Which half this checkout runs is decided by its OWN mode
 * and by who emitted the handoff — never by a flag — because a checkout writes only the lane its mode
 * selects. `--input` without a document means "produce the handoff this side owes"; a document means
 * "continue with what the other side handed over".
 *
 * invariant: A remote-to-remote move is not admitted: the two provider records would have to be
 * rewritten into each other's selector generation as one event, which no transition expresses.
 */
export async function moveAcrossByDocument(
  context: StoreContext,
  request: MoveRequest,
  handoff: IssueMoveDocument | null,
): Promise<ExchangeReceipt> {
  if (resolveCollaborationLocation(context).mode === "remote") {
    throw new StoreError(
      "collaboration.mode-unavailable",
      "This checkout is a read-only provider observation cache, so a cross-authority move writes nothing here. Edit the " +
        "record directly in GitHub or Linear and import it with `mstar issue-sync ingest --records <file|->`, or switch " +
        "this checkout to local or mirror collaboration and retry the same verb. Nothing was staged.",
      {
        recovery:
          "Edit the record directly in GitHub or Linear and import it with `mstar issue-sync ingest --records <file|->`, or switch this checkout to local or mirror collaboration and retry the same verb.",
      },
    );
  }
  if (handoff === null) return exchangeLocalToRemote(context, request, null);
  const ownAuthority = resolveCollaborationLocation(context).repoKey;
  if (ownAuthority === request.destinationAuthority) return exchangeLocalDestination(context, request, handoff);
  return exchangeLocalToRemote(context, request, handoff);
}
