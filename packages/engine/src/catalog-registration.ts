/**
 * Recovery operations for registration journals created before the ACTIVE-only
 * cutover: pending-journal guards, abort/list/purge, and the record reader.
 * New execution registrations are committed by `commitExecutionRegistration`
 * in `execution-registration.ts`; this module neither creates nor finishes
 * journaled file registrations.
 */
import { resolve, sep } from "node:path";
import { CatalogError } from "./catalog.js";
import { isPlainObject } from "./coordination-write.js";
import { openStore, readStoreAuthority, type StoreContext, type StoreDb } from "./store-db.js";

/** Journal version retained for recovery of records created before cutover. */
export const CATALOG_REGISTRATION_JOURNAL_VERSION = 1;

// ---------------------------------------------------------------------------
// Vocabulary (contract §3)
// ---------------------------------------------------------------------------

/**
 * The workflow kinds recorded in a catalog journal: the two creation intents
 * accepted by the ACTIVE execution composer, plus the `audit` label still
 * found in pre-standardization journals — pending-registration reporting
 * keeps naming stored history faithfully rather than relabelling it.
 */
export type CatalogExecutionKind = "plan" | "iteration" | "audit";

/** Journal phases (contract §2 `catalog_operations.phase`). */
export type CatalogExecutionPhase = "prepared" | "execution-written" | "committed" | "aborted";

/** The catalog families a workflow can be bound to (`catalog_execution_bindings`). */
export type CatalogExecutionBindingKind = "plan" | "iteration";

/** The workflow's own catalog identity, recorded at publish (§1/§2). */
export type CatalogExecutionBinding = {
  catalogKind: CatalogExecutionBindingKind;
  catalogId: string;
};

/** One pending operation as `mstar catalog reconcile --list` reports it. */
export type PendingCatalogRegistration = {
  operationId: string;
  workflowId: string;
  kind: CatalogExecutionKind;
  phase: "prepared" | "execution-written";
  createdAt: string;
  updatedAt: string;
  /** Whether the native execution root register currently contains this workflow. */
  rootVisible: boolean;
};

/** Current store/catalog revisions — what a caller records as the expectation. */
export type CatalogRevisions = { storeRevision: number; catalogRevision: number };

/** Stable refusal codes; `store.*` / `catalog.not-found` are the shared ones. */
export type CatalogRegistrationErrorCode =
  | "catalog.registration-invalid"
  | "catalog.registration-pending"
  | "catalog.reconcile-conflict"
  | "catalog.purge-not-found"
  | "catalog.purge-identity-mismatch";

export class CatalogRegistrationError extends Error {
  readonly code: CatalogRegistrationErrorCode;

  constructor(code: CatalogRegistrationErrorCode, message: string) {
    super(`[${code}] ${message}`);
    this.name = "CatalogRegistrationError";
    this.code = code;
  }
}

function requireText(value: unknown, field: string): string {
  if (typeof value !== "string" || value.trim() === "") {
    throw new CatalogRegistrationError("catalog.registration-invalid", `${field} must be a non-empty string`);
  }
  return (value as string).trim();
}

// ---------------------------------------------------------------------------
// Journal rows share the native SQLite transaction: authority identity, epoch,
// CAS and the native phase guards are read on its handle (contract §2/§3).

type JournalDelta = {
  version: number;
  workflow: {
    kind: CatalogExecutionKind;
    workflowId: string;
    harnessDir: string;
    dir: string;
    snapshotPath: string;
    statusPath: string;
    identity: string;
  };
  /** The retired request and delta shapes, kept opaque: only the workflow id is read. */
  execution: unknown;
  catalog: unknown;
  actor: string;
  expectedCatalogRevision: number;
};

type JournalRow = {
  operation_id: string;
  request_hash: string;
  phase: CatalogExecutionPhase;
  catalog_delta_json: string;
  before_versions_json: string;
  after_versions_json: string;
  result_json: string | null;
  created_at: string;
  updated_at: string;
};

const JOURNAL_COLUMNS =
  "operation_id, request_hash, phase, catalog_delta_json, before_versions_json, after_versions_json, result_json, created_at, updated_at";

function nowRfc3339(): string {
  return new Date().toISOString();
}

async function withJournalWrite<T>(
  context: StoreContext,
  fn: (db: StoreDb, generation: { storeId: string; epoch: number }) => T,
): Promise<T> {
  const { withExecutionTransaction } = await import("./execution-store.js");
  return await withExecutionTransaction(context, (tx) => {
    assertStoreActive(tx.db);
    return fn(tx.db, { storeId: tx.storeId, epoch: tx.epoch });
  });
}
function refuseActiveCatalogRecovery(db: StoreDb, workflowId: string, recoveryCommand: string): void {
  const active = db.prepare("select 1 from execution_registry where workflow_id = ?").get(workflowId) !== undefined;
  if (active) {
    failReconcile(
      `workflow ${JSON.stringify(workflowId)} is still registered as active; keep its native execution intact and complete/stop it with ` +
        `\`mstar workflow lifecycle --workflow ${workflowId} --status <completed|stopped|failed> --reason <text>\` using its bound coordinator identity, ` +
        `then retry \`${recoveryCommand}\``,
    );
  }
}

/**
 * A staged store is read-only to the ordinary domain verbs (contract §2), and
 * a registration publishes catalog rows — so the journal refuses there too
 * rather than half-registering against a store that cannot record it.
 */
function assertStoreActive(db: StoreDb): void {
  const row = readStoreAuthority(db);
  if (typeof row.authorityState !== "string") {
    throw new CatalogError("store.not-active", "store_meta is missing; the store cannot accept an execution registration. Run mstar store upgrade --operator <name> (one-command minimal activation) or mstar store activate --manifest <migration.json> --attestation <file.json>, then retry.");
  }
  if (row.authorityState !== "active") {
    throw new CatalogError(
      "store.not-active",
      `The catalog store is ${row.authorityState}; registering an execution publishes catalog rows and therefore requires an active store. Run mstar store upgrade --operator <name> (one-command minimal activation) or mstar store activate --manifest <migration.json> --attestation <file.json>, then retry.`,
    );
  }
}

function readJournalVersions(db: StoreDb): { storeRevision: number; catalogRevision: number } {
  const row = db
    .prepare("select revision, catalog_revision from store_meta where id = 1")
    .get() as { revision?: unknown; catalog_revision?: unknown } | undefined;
  if (!row || typeof row.revision !== "number" || typeof row.catalog_revision !== "number") {
    throw new CatalogError("store.not-active", `store_meta is missing; the store cannot accept an execution registration. Run mstar store upgrade --operator <name> (one-command minimal activation) or mstar store activate --manifest <migration.json> --attestation <file.json>, then retry.`);
  }
  return { storeRevision: row.revision, catalogRevision: row.catalog_revision };
}

function bumpSharedRevision(db: StoreDb): void {
  db.prepare("update store_meta set revision = revision + 1 where id = 1").run();
}

function readRow(db: StoreDb, operationId: string): JournalRow | undefined {
  return db.prepare(`select ${JOURNAL_COLUMNS} from catalog_operations where operation_id = ?`).get(operationId) as
    | JournalRow
    | undefined;
}

function pendingRows(db: StoreDb): JournalRow[] {
  return db
    .prepare(`select ${JOURNAL_COLUMNS} from catalog_operations where phase in ('prepared','execution-written') order by updated_at asc`)
    .all() as JournalRow[];
}

/**
 * The non-committed legacy journal row for one workflow, read by the ACTIVE
 * registration guard and recovery surface. `execution-written` is reported as
 * itself and every other non-committed row as `prepared`; committed or aborted
 * rows are not pending.
 *
 * `hasIdentityFailure` is the fact `purge-registration` requires
 * (`after_versions_json.failure` with the four identity fields): a caller that
 * offers purge must KNOW the journal carries one, because purge refuses a plain
 * pending row with `catalog.purge-not-found`.
 */
export function pendingRegistrationOf(
  db: StoreDb,
  workflowId: string,
): { operationId: string; phase: "prepared" | "execution-written"; hasIdentityFailure: boolean } | null {
  const row = pendingRows(db).find((candidate) => parseJournalWorkflowId(candidate) === workflowId);
  if (row === undefined) return null;
  return {
    operationId: row.operation_id,
    phase: row.phase === "execution-written" ? "execution-written" : "prepared",
    hasIdentityFailure: identityFailureOf(row) !== undefined,
  };
}

function identityFailureOf(row: JournalRow): {
  workflow_id: string;
  snapshot_path: string;
  snapshot_content_sha256: string;
  reviewed_identity: string;
} | undefined {
  let after: unknown;
  try { after = JSON.parse(row.after_versions_json); } catch { return undefined; }
  const failure = isPlainObject(after) ? after.failure : undefined;
  return isPlainObject(failure)
    && typeof failure.workflow_id === "string"
    && typeof failure.snapshot_path === "string"
    && typeof failure.snapshot_content_sha256 === "string"
    && typeof failure.reviewed_identity === "string"
    ? {
        workflow_id: failure.workflow_id,
        snapshot_path: failure.snapshot_path,
        snapshot_content_sha256: failure.snapshot_content_sha256,
        reviewed_identity: failure.reviewed_identity,
      }
    : undefined;
}

function recordAborted(db: StoreDb, operationId: string, reason: string): void {
  db.prepare("update catalog_operations set phase = 'aborted', result_json = ?, updated_at = ? where operation_id = ?").run(
    JSON.stringify({ aborted: true, reason, sourceBytesRetained: true }),
    nowRfc3339(),
    operationId,
  );
  bumpSharedRevision(db);
}

function parseJournalDelta(row: JournalRow): JournalDelta {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.catalog_delta_json);
  } catch (error) {
    return failReconcile(`journal row ${row.operation_id} has an unparseable delta: ${(error as Error).message}`);
  }
  if (!isPlainObject(parsed) || !isPlainObject(parsed.workflow) || !isPlainObject(parsed.execution) || !isPlainObject(parsed.catalog)) {
    return failReconcile(`journal row ${row.operation_id} does not carry a registration delta`);
  }
  return parsed as unknown as JournalDelta;
}

function failReconcile(detail: string): never {
  throw new CatalogRegistrationError("catalog.reconcile-conflict", detail);
}

// ---------------------------------------------------------------------------
// Public interface (contract §3)
// ---------------------------------------------------------------------------

/** What an explicit abort reports. */
export type CatalogExecutionAbort = {
  operationId: string;
  workflowId: string;
  phase: "aborted";
  sourceBytesRetained: true;
};

/**
 * Abandon a pending registration only while its workflow is absent from the
 * native execution registry. Any old snapshot/root bytes remain untouched.
 */
export async function abortCatalogExecution(
  context: StoreContext,
  operationId: string,
  reason?: string,
): Promise<CatalogExecutionAbort> {
  const id = requireText(operationId, "operationId");
  return await withJournalWrite(context, (db) => {
    const row = readRow(db, id);
    if (row === undefined) {
      throw new CatalogError("catalog.not-found", `No catalog registration operation ${JSON.stringify(id)} is recorded in this store.`);
    }
    const journal = parseJournalDelta(row);
    if (row.phase === "aborted") return { operationId: id, workflowId: journal.workflow.workflowId, phase: "aborted", sourceBytesRetained: true };
    if (row.phase === "committed") {
      failReconcile(`operation ${JSON.stringify(id)} is committed (workflow ${JSON.stringify(journal.workflow.workflowId)} is registered); a completed registration is never aborted \u2014 remove that workflow through its own lifecycle instead`);
    }
    refuseActiveCatalogRecovery(
      db,
      journal.workflow.workflowId,
      `mstar catalog reconcile --abort --operation-id ${id}`,
    );
    recordAborted(db, id, reason ?? "abandoned by the operator; original source bytes retained");
    return { operationId: id, workflowId: journal.workflow.workflowId, phase: "aborted", sourceBytesRetained: true };
  });
}

/** The current store/catalog revisions: what a caller records as the expectation. */
export async function readCatalogRevisions(context: StoreContext): Promise<CatalogRevisions> {
  const handle = await openStore(context, "read");
  try {
    assertStoreActive(handle.db);
    return readJournalVersions(handle.db);
  } finally {
    handle.close();
  }
}

/**
 * The ONE refusal a pending registration produces, verbatim for the dispatch
 * gate, the handle-taking gate and the active DB registration route. It states
 * only what is known — the pending phase — because the registration entry
 * reaches it without a registry row; the caller names root visibility when its
 * own read proved one.
 *
 * invariant: A root-visible workflow's journal settlement is NOT reachable by itself. Both
 * settlements refuse while the workflow stays registered (`refuseActiveCatalogRecovery`), so the
 * refusal must name the mandatory lifecycle close FIRST — with the coordinator identity that
 * alone can perform it — and only then the journal route. Naming a command that refuses is not a
 * recovery. `reconcile --abort` is the route that always applies to a plain pending journal;
 * `purge-registration` is offered only where the caller PROVED the journal carries an
 * identity-failure record, because it refuses one that does not.
 */
export function refusePendingRegistration(
  workflowId: string,
  pending: { operationId: string; phase: "prepared" | "execution-written"; hasIdentityFailure?: boolean },
  rootVisible = false,
): never {
  const closeFirst = rootVisible
    ? `First stop the active lifecycle with "mstar workflow lifecycle --workflow ${workflowId} --status <completed|stopped|failed> --reason <text>" as its bound coordinator (a registered workflow's journal cannot be settled while it stays active); then `
    : "Then ";
  const settle = pending.hasIdentityFailure === true
    ? `use "mstar catalog purge-registration --workflow ${workflowId} --operation ${pending.operationId} --expect <catalog-revision> --actor <role>" to settle its recorded identity failure in the native store (if the revision is stale, retry with the current revision printed in the refusal)`
    : `use "mstar catalog reconcile --abort --operation-id ${pending.operationId}" to abandon the unregistered journal`;
  throw new CatalogRegistrationError(
    "catalog.registration-pending",
    `workflow ${JSON.stringify(workflowId)}'s catalog registration is ${pending.phase}, not committed ` +
      `(operation ${JSON.stringify(pending.operationId)})${rootVisible ? " while the workflow is root-visible" : ""}; registration must refuse until the legacy journal is settled. ` +
      `${closeFirst}${settle}. Source bytes are retained.`,
  );
}

/**
 * The registration gate for an ACTIVE execution transaction, from facts
 * resolved OUTSIDE it: registry visibility is the execution store's own row,
 * while `pending` is the journal verdict read from whichever file OWNS
 * `catalog_operations` (the reviewed cutover moves it into the collaboration
 * lane, and a transaction body cannot open that lane).
 *
 * Store-state tolerances stay with the handle owner: a missing store never gets
 * here (the opener refuses `store.not-initialized`), and a `store_meta` that is
 * not ACTIVE keeps the pre-activation exclusion (§7) — a staged store is not a
 * catalog verdict, so it passes through and is never retro-refused here.
 */
export function assertCatalogExecutionCommittedOn(
  db: StoreDb,
  workflowId: string,
  pending: { operationId: string; phase: "prepared" | "execution-written"; hasIdentityFailure: boolean } | null,
): void {
  const id = requireText(workflowId, "workflowId");
  if (!catalogVerdictApplies(db, id)) return;
  if (pending === null) return;
  refusePendingRegistration(id, pending, true);
}

function catalogVerdictApplies(db: StoreDb, workflowId: string): boolean {
  if (readStoreAuthority(db).authorityState !== "active") return false;
  return db.prepare("select workflow_id from execution_registry where workflow_id = ?").get(workflowId) !== undefined;
}

/**
 * why: Async handle-taking gate for callers outside an execution transaction
 * (`packages/dsh/src/gates/workflow-selection.ts`, `coordination.ts`). Registry
 * visibility and the legacy journal verdict are the execution store's own rows.
 */
export async function assertCatalogExecutionCommitted(context: StoreContext, workflowId: string): Promise<void> {
  const handle = await openStore(context, "read");
  try {
    const id = requireText(workflowId, "workflowId");
    if (!catalogVerdictApplies(handle.db, id)) return;
    assertCatalogExecutionCommittedOn(handle.db, id, pendingRegistrationOf(handle.db, id));
  } finally {
    handle.close();
  }
}

/** Every pending registration operation, oldest first (recovery discovery). */
export async function listPendingCatalogRegistrations(context: StoreContext): Promise<PendingCatalogRegistration[]> {
  return await withJournalWrite(context, (db) =>
    pendingRows(db).flatMap((row) => {
      const workflowId = parseJournalWorkflowId(row);
      if (workflowId === undefined) return [];
      let kind: CatalogExecutionKind = "plan";
      try {
        const parsed = JSON.parse(row.catalog_delta_json) as { workflow?: { kind?: unknown } };
        const raw = parsed?.workflow?.kind;
        if (raw === "plan" || raw === "iteration" || raw === "audit") kind = raw;
      } catch {
        // An unparseable delta is still reported as a pending operation.
      }
      return [{
        operationId: row.operation_id,
        workflowId,
        kind,
        phase: row.phase === "execution-written" ? ("execution-written" as const) : ("prepared" as const),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        rootVisible: db.prepare("select 1 from execution_registry where workflow_id = ?").get(workflowId) !== undefined,
      }];
    }),
  );
}

/** The workflow id a journal row was prepared for, or undefined when unreadable. */
function parseJournalWorkflowId(row: JournalRow): string | undefined {
  try {
    const parsed = JSON.parse(row.catalog_delta_json) as { workflow?: { workflowId?: unknown } };
    const id = parsed?.workflow?.workflowId;
    return typeof id === "string" && id.trim() !== "" ? id : undefined;
  } catch {
    return undefined;
  }
}

export type PurgeCatalogRegistrationReceipt = {
  workflowId: string;
  /** The historical producer failure digest recorded in the journal — never a
   * re-certification of the live snapshot bytes at settlement time. */
  preservedDigest: string;
  sourceBytesRetained: true;
  actor: string;
  timestamp: string;
};

/** Settle a failed registration without changing its source snapshots. */
export async function purgeCatalogRegistration(
  context: StoreContext,
  input: {
    workflowId: string;
    operationId: string;
    expectedCatalogRevision: number;
    actor: string;
  },
): Promise<PurgeCatalogRegistrationReceipt> {
  const workflowId = requireText(input.workflowId, "workflowId");
  const operationId = requireText(input.operationId, "operationId");
  const actor = requireText(input.actor, "actor");
  const initial = await withJournalWrite(context, (db, generation) => {
    const row = readRow(db, operationId);
    if (row === undefined || parseJournalWorkflowId(row) !== workflowId) {
      throw new CatalogRegistrationError("catalog.purge-not-found", `no failed registration record exists for workflow ${JSON.stringify(workflowId)}; run \`mstar catalog reconcile --list\` and retry with the matching operation id`);
    }
    const failure = identityFailureOf(row);
    if (!isPlainObject(failure) || failure.workflow_id !== workflowId) {
      throw new CatalogRegistrationError("catalog.purge-not-found", `operation ${JSON.stringify(operationId)} has no identity-failure record for this workflow; if it is pending and unregistered, abandon it without file changes using \`mstar catalog reconcile --abort --operation-id ${operationId}\``);
    }
    const snapshotPath = resolve(failure.snapshot_path);
    const harnessDir = resolve(context.harnessDir);
    if (!snapshotPath.startsWith(`${harnessDir}${sep}`)) {
      throw new CatalogRegistrationError("catalog.purge-identity-mismatch", `recorded snapshot path is outside the canonical harness root; original bytes were retained; settle the pending journal with \`mstar catalog reconcile --abort --operation-id ${operationId}\``);
    }
    return { snapshotPath, digest: failure.snapshot_content_sha256, identity: failure.reviewed_identity, generation };
  });
  // Current source bytes, including later edits, remain untouched; only native
  // journal identity and generation govern settlement.
  return await withJournalWrite(context, (db, generation) => {
    if (generation.storeId !== initial.generation.storeId || generation.epoch !== initial.generation.epoch) {
      throw new CatalogError("store.operation-conflict", "the selected store identity or authority epoch changed during purge-registration; re-read the pending registration and retry against the current authority");
    }
    const row = readRow(db, operationId);
    if (row === undefined || parseJournalWorkflowId(row) !== workflowId) {
      throw new CatalogRegistrationError("catalog.purge-not-found", `failed registration record disappeared for workflow ${JSON.stringify(workflowId)}; run \`mstar catalog reconcile --list\` and retry with the current operation id`);
    }
    if (row.phase !== "aborted") {
      const current = readJournalVersions(db).catalogRevision;
      if (current !== input.expectedCatalogRevision) {
        throw new CatalogError("catalog.revision-conflict", `expected catalog revision ${input.expectedCatalogRevision}; current revision is ${current}; retry purge-registration with this current value`);
      }
    }
    let after: unknown;
    try { after = JSON.parse(row.after_versions_json); } catch { after = undefined; }
    const failure = isPlainObject(after) ? after.failure : undefined;
    if (!isPlainObject(failure) ||
      failure.workflow_id !== workflowId ||
      failure.snapshot_path !== initial.snapshotPath ||
      failure.snapshot_content_sha256 !== initial.digest || // hash-gate: authorized — Settle only the same producer failure record selected for this catalog operation; this does not gate source document edits.
      failure.reviewed_identity !== initial.identity) {
      throw new CatalogRegistrationError("catalog.purge-not-found", `operation ${JSON.stringify(operationId)} no longer matches its identity-failure record`);
    }
    if (row.phase !== "aborted") {
      refuseActiveCatalogRecovery(
        db,
        workflowId,
        `mstar catalog purge-registration --workflow ${workflowId} --operation ${operationId} --expect ${input.expectedCatalogRevision} --actor ${actor}`,
      );
    }
    if (row.phase === "aborted") {
      let receipt: unknown;
      try { receipt = JSON.parse(row.result_json ?? "null"); } catch { receipt = null; }
      if (isPlainObject(receipt) &&
        receipt.workflowId === workflowId &&
        receipt.preservedDigest === initial.digest && // hash-gate: authorized — Replay a settled catalog operation only when its recorded receipt names the same producer failure digest.
        receipt.sourceBytesRetained === true &&
        receipt.actor === actor &&
        typeof receipt.timestamp === "string") {
        return receipt as unknown as PurgeCatalogRegistrationReceipt;
      }
      throw new CatalogRegistrationError("catalog.reconcile-conflict", `operation ${JSON.stringify(operationId)} was already settled; retry with its original actor or use a new registration operation`);
    }
    if (row.phase !== "prepared" && row.phase !== "execution-written") {
      throw new CatalogRegistrationError("catalog.reconcile-conflict", `operation ${JSON.stringify(operationId)} is ${row.phase}; only pending identity-failed registrations can be settled`);
    }
    const timestamp = nowRfc3339();
    const receipt: PurgeCatalogRegistrationReceipt = {
      workflowId,
      preservedDigest: initial.digest,
      sourceBytesRetained: true,
      actor,
      timestamp,
    };
    db.prepare("update catalog_operations set phase = 'aborted', result_json = ?, updated_at = ? where operation_id = ?")
      .run(JSON.stringify(receipt), timestamp, operationId);
    bumpSharedRevision(db);
    return receipt;
  });
}
