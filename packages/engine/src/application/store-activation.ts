/**
 * store-activation.ts — verified collaboration-lane backup/restore and the
 * fresh-scope collaboration authority bootstrap (issue-store-contract §7).
 *
 * - `backupRepositoryStores` / `restoreCollaborationBackup` take and restore
 *   the verified pair image of one ACTIVE collaboration lane, with the
 *   consistent backup and recovery rules in docs/migration-5.0.md#backup-and-restore.
 * - `ensureCollaborationAuthority` bootstraps a fresh scope's collaboration
 *   lane; a staged lane carrying migration evidence is never published here
 *   and points at the 5.x bridge in docs/migration-6.0.md.
 * - Nothing here reads or writes a lease, session, workflow snapshot or
 *   `status.json`.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join, resolve } from "node:path";
import { resolveCollaborationLocation, type CollaborationLocation, type CollaborationMode } from "../kernel/collaboration-identity.js";
import {
  COLLABORATION_MIGRATIONS,
  admitCollaborationImage,
  applyCollaborationLadder,
  clearBindingClaim,
  collaborationInventoryOf,
  readBindingClaim,
  assertCollaborationTargetAdmission,
  assertControlCheckoutScope,
  initializeCollaborationStore,
  openCollaborationStore,
  readCollaborationAuthority,
  readCollaborationBinding,
  readCollaborationStage,
  readRemoteCacheAuthority,
  writeCollaborationBinding,
  writeCollaborationStage,
  type CollaborationAuthority,
} from "../kernel/collaboration-store.js";
import {
  ACTIVATION_PROTOCOL_VERSION,
  CONSUMER_KINDS,
  CUTOVER_HANDLE_KINDS,
  DISPOSITIONS,
  SESSION_STATES,
  StoreActivationError,
  validateActivationAttestation,
  validateRecoveryAttestation,
  type ActivationAttestation,
  type AttestationConsumerKind,
  type AttestationDisposition,
  type CutoverAttestation,
  type CutoverStoppedHandle,
  type InstalledConsumerAttestation,
  type StoppedSessionAttestation,
  type StoreActivationErrorCode,
} from "../kernel/attestation.js";
import {
  BACKUP_RECEIPT_VERSION,
  RecoveryPointInconsistentError,
  RecoveryPointStructureError,
  backupStore,
  inspectBackupCopy,
  scalarCount as scalar,
  type BackupExecutionMeta,
  type BackupInspection,
  type BackupReceipt,
  type RecoveryPointForeignKeyViolation,
} from "../kernel/store-backup.js";
import {
  assertStoreRuntimeSupported,
  busyTimeoutMs,
  connect,
  nowRfc3339,
  openStore,
  readCollaborationFence,
  heldCollaborationSourceTables,
  storeDbPath,
  syncDirectoryEntry,
  tableNamesOn,
  StoreError,
  type StoreContext,
  type StoreDb,
} from "../kernel/store-db.js";

export {
  ACTIVATION_PROTOCOL_VERSION,
  BACKUP_RECEIPT_VERSION,
  CONSUMER_KINDS,
  CUTOVER_HANDLE_KINDS,
  DISPOSITIONS,
  RecoveryPointInconsistentError,
  RecoveryPointStructureError,
  SESSION_STATES,
  StoreActivationError,
  backupStore,
  inspectBackupCopy,
  validateActivationAttestation,
  validateRecoveryAttestation,
  type ActivationAttestation,
  type AttestationConsumerKind,
  type AttestationDisposition,
  type BackupExecutionMeta,
  type BackupInspection,
  type BackupReceipt,
  type CutoverAttestation,
  type CutoverStoppedHandle,
  type InstalledConsumerAttestation,
  type RecoveryPointForeignKeyViolation,
  type StoppedSessionAttestation,
  type StoreActivationErrorCode,
};

// see docs/specs/architecture/store-authority.md - ---------------------------------------------------------------------------
// Small shared helpers
// ---------------------------------------------------------------------------

/** see docs/specs/architecture/store-authority.md - SHA-256 of raw bytes — the only correctness token used for source bytes. */
function sha256Bytes(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * One verified image of the collaboration lane. Every fact comes from the copy
 * itself, exactly like the execution half: identity, state, epoch, both
 * revisions and the row counts the image was verified to hold.
 */
export type CollaborationBackupImage = Readonly<{
  path: string;
  authority: CollaborationAuthority;
  takenAt: string;
  counts: Readonly<Record<string, number>>;
}>;

/**
 * The verified collaboration image one `store backup` publishes. Execution
 * state is disposable and is never a recovery point, so the manifest names the
 * collaboration image only.
 *
 * `collaboration.path` is a SAFE SIBLING BASENAME: the image is published
 * beside the manifest, and a restore resolves it against the manifest location
 * the operator supplied. `manifestPath` records where the manifest was
 * published (provenance), never the locator a restore depends on — a moved,
 * intact image therefore restores from its new directory.
 */
export type RepositoryBackupReceipt = Readonly<{
  version: 1;
  manifestPath: string;
  collaboration: CollaborationBackupImage;
}>;

type CollaborationCounts = Readonly<Record<string, number>>;

type CollaborationImageInspection = Readonly<{
  authority: CollaborationAuthority;
  counts: CollaborationCounts;
  operations: readonly Readonly<{
    keySpace: string;
    operationId: string;
    executionStoreId: string | null;
    executionEpoch: number | null;
    state: EffectState;
  }>[];
}>;

const COLLABORATION_CLAIM_KEY = "collaboration-cutover-claim";

type EffectState = "acknowledged" | "declined" | "unacknowledged" | "unreadable";

const DECLINE_KEYS = ["at", "code", "details", "message"];
const EFFECT_KEYS = ["acknowledgedAt", "receipt"];

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const present = Object.keys(value).sort();
  return present.length === keys.length && keys.every((key, index) => present[index] === key);
}

function isOwnedDecline(row: Record<string, unknown>, declined: unknown): boolean {
  if (!isPlainRecord(declined) || !hasExactKeys(declined, DECLINE_KEYS)) return false;
  if (typeof declined.code !== "string" || declined.code.trim() === "") return false;
  if (typeof declined.message !== "string" || declined.message.trim() === "") return false;
  if (typeof declined.at !== "string" || Number.isNaN(Date.parse(declined.at))) return false;
  if (declined.details !== null && !isPlainRecord(declined.details)) return false;
  if (typeof row.execution_store_id !== "string" || row.execution_store_id === "") return false;
  if (typeof row.execution_epoch !== "number" || !Number.isSafeInteger(row.execution_epoch)) return false;
  // hash-gate: authorized — A row with no recorded request hash is not a complete recorded decline; treating it as settled history would replay a refusal that was never recorded.
  if (typeof row.request_hash !== "string" || row.request_hash === "") return false;
  return true;
}

function effectStateOf(row: Record<string, unknown>): EffectState {
  if (row.key_space !== "composite") return "acknowledged";
  const raw = row.result_json;
  if (typeof raw !== "string") return "unreadable";
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return "unreadable";
  }
  if (!isPlainRecord(parsed)) return "unreadable";
  if (hasExactKeys(parsed, ["declined"])) return isOwnedDecline(row, parsed.declined) ? "declined" : "unreadable";
  if (!hasExactKeys(parsed, EFFECT_KEYS)) return "unreadable";
  if (!isPlainRecord(parsed.receipt)) return "unreadable";
  return typeof parsed.acknowledgedAt === "string" ? "acknowledged" : "unacknowledged";
}

type LaneOperation = {
  keySpace: string;
  operationId: string;
  executionStoreId: string | null;
  executionEpoch: number | null;
  state: EffectState;
};

function assertNoPendingClaim(operations: readonly LaneOperation[], where: string): void {
  const claim = operations.find((row) => row.keySpace === "standalone" && row.operationId === COLLABORATION_CLAIM_KEY);
  if (claim !== undefined) {
    throw incompletePair(
      `The collaboration authority ${where} holds a pending cutover claim, so it was frozen mid-activation. Finish ` +
        `that attempt before taking a backup: rerun its reviewed activate, which releases only its own stale claim ` +
        `when the live collaboration projection has drifted, then re-plan and activate the new manifest.`,
    );
  }
}

function assertLaneQuiescent(operations: readonly LaneOperation[], where: string): void {
  assertNoPendingClaim(operations, where);
  const outstanding = operations.filter((row) => row.state === "unacknowledged" || row.state === "unreadable");
  if (outstanding.length > 0) {
    throw incompletePair(
      `The collaboration authority ${where} holds ${outstanding.length} composite effect(s) that are not settled ` +
        `(${outstanding.map((row) => `${row.operationId}: ${row.state}`).join(", ")}). Replay each owning verb so its ` +
        `acknowledgement lands (or its refusal is recorded), then take the backup against a quiescent authority.`,
    );
  }
}

const LANE_OPERATION_COLUMNS = "key_space, operation_id, execution_store_id, execution_epoch, request_hash, result_json";

async function liveLaneOperations(context: StoreContext): Promise<LaneOperation[]> {
  const location = resolveCollaborationLocation(context);
  return readCollaborationStage(location, ({ db }) =>
    (
      db
        .prepare(`select ${LANE_OPERATION_COLUMNS} from collaboration_operations order by operation_id`)
        .all() as Array<Record<string, unknown>>
    ).map((row) => ({
      keySpace: String(row.key_space),
      operationId: String(row.operation_id),
      executionStoreId: typeof row.execution_store_id === "string" ? row.execution_store_id : null,
      executionEpoch: typeof row.execution_epoch === "number" ? row.execution_epoch : null,
      state: effectStateOf(row),
    })),
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function incompletePair(detail: string): StoreError {
  return new StoreError("collaboration.backup-incomplete", `${detail} Nothing was written.`);
}

function canonicalJsonOf(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJsonOf).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, entry]) => entry !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([key, entry]) => `${JSON.stringify(key)}:${canonicalJsonOf(entry)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

async function inspectCollaborationImage(path: string, expected: Readonly<{ repoKey: string; mode: CollaborationMode }>): Promise<CollaborationImageInspection> {
  assertStoreRuntimeSupported();
  if (!existsSync(path)) throw incompletePair(`The collaboration image ${path} is missing.`);
  const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as {
    DatabaseSync: new (p: string, options?: { readOnly?: boolean }) => StoreDb;
  };
  let db: StoreDb;
  try {
    db = new DatabaseSync(path, { readOnly: true });
  } catch (error) {
    throw incompletePair(`The collaboration image ${path} cannot be opened (${messageOf(error)}).`);
  }
  try {
    db.exec("pragma query_only=ON");
    const integrity = (db.prepare("pragma integrity_check").all() as Array<Record<string, unknown>>)
      .map((row) => String(Object.values(row)[0] ?? ""));
    if (integrity.length !== 1 || integrity[0] !== "ok") {
      throw incompletePair(
        `The collaboration image ${path} fails SQLite integrity_check (${integrity.slice(0, 3).join("; ") || "no result"}).`,
      );
    }
    const violations = db.prepare("pragma foreign_key_check").all() as Array<Record<string, unknown>>;
    if (violations.length > 0) {
      throw incompletePair(`The collaboration image ${path} holds ${violations.length} row(s) violating its foreign keys.`);
    }
    const maxVersion = scalar(db, "select max(version) as n from schema_version");
    const applied = scalar(db, "select count(*) as n from schema_version");
    if (maxVersion < 1 || applied !== maxVersion) {
      throw incompletePair(`The collaboration image ${path} records a non-contiguous schema ledger.`);
    }
    if (maxVersion > COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version) {
      throw incompletePair(
        `The collaboration image ${path} records schema version ${String(maxVersion)}, which this build does not have; ` +
          `it is not a recovery point for this build. Restore it with a build that supports schema version ` +
          `${String(maxVersion)}, or select another verified backup this build can admit.`,
      );
    }
    const inventory = collaborationInventoryOf(maxVersion);
    const tables = tableNamesOn(db);
    for (const [table, columns] of Object.entries(inventory)) {
      if (!tables.has(table)) {
        throw incompletePair(`The collaboration image ${path} is missing the collaboration table ${table}.`);
      }
      const present = new Set(
        (db.prepare(`pragma table_info(${table})`).all() as Array<{ name?: unknown }>).map((row) => String(row.name)),
      );
      const missing = columns.filter((column) => !present.has(column));
      if (missing.length > 0) {
        throw incompletePair(
          `The collaboration image ${path} table ${table} is missing the column(s) ${missing.join(", ")}.`,
        );
      }
    }
    const meta = db
      .prepare(
        "select repository_key, mode, store_id, authority_state, authority_epoch, revision " +
          "from collaboration_meta where id = 1",
      )
      .get() as Record<string, unknown> | undefined;
    if (
      meta === undefined ||
      typeof meta.repository_key !== "string" ||
      (meta.mode !== "local" && meta.mode !== "mirror") ||
      typeof meta.store_id !== "string" ||
      (meta.authority_state !== "staged" && meta.authority_state !== "active") ||
      typeof meta.authority_epoch !== "number" ||
      typeof meta.revision !== "number"
    ) {
      throw incompletePair(`The collaboration image ${path} records no readable collaboration_meta singleton.`);
    }
    if (meta.repository_key !== expected.repoKey || meta.mode !== expected.mode) {
      throw new StoreError(
        "collaboration.stale-binding",
        `The collaboration image ${path} belongs to repository ${meta.repository_key} (${String(meta.mode)}), not to this ` +
          `checkout's ${expected.repoKey} (${expected.mode}). A verified image of another repository never restores here; ` +
          `run the recovery from a checkout of that repository. Nothing was written.`,
      );
    }
    const counts: Record<string, number> = {};
    for (const table of Object.keys(inventory)) counts[table] = scalar(db, `select count(*) as n from ${table}`);
    const operations = (
      db
        .prepare(`select ${LANE_OPERATION_COLUMNS} from collaboration_operations order by operation_id`)
        .all() as Array<Record<string, unknown>>
    ).map((row) => ({
      keySpace: String(row.key_space),
      operationId: String(row.operation_id),
      executionStoreId: typeof row.execution_store_id === "string" ? row.execution_store_id : null,
      executionEpoch: typeof row.execution_epoch === "number" ? row.execution_epoch : null,
      state: effectStateOf(row),
    }));
    return {
      authority: {
        repoKey: meta.repository_key,
        mode: meta.mode,
        storeId: meta.store_id,
        epoch: meta.authority_epoch,
        state: meta.authority_state,
        schemaVersion: maxVersion,
        revision: meta.revision,
      },
      counts,
      operations,
    };
  } catch (error) {
    if (error instanceof StoreError) throw error;
    throw incompletePair(`The collaboration image ${path} is not a readable collaboration store (${messageOf(error)}).`);
  } finally {
    db.close();
  }
}

async function liveCollaborationAuthority(context: StoreContext): Promise<CollaborationAuthority> {
  const handle = await openCollaborationStore(context, "read");
  handle.close();
  return handle.authority;
}

async function repairOwnRestorePublication(
  context: StoreContext,
  dbPath: string,
  collaborationImagePath: string,
): Promise<CollaborationAuthority | null> {
  const imageSha = sha256Bytes(readFileSync(collaborationImagePath));
  const db = await connect(dbPath, "read", busyTimeoutMs());
  let recorded: { storeId: string; epoch: number; restoredFrom: string } | null = null;
  try {
    const meta = db.prepare("select store_id, authority_epoch, repository_key, mode from collaboration_meta where id = 1").get();
    if (meta === null || typeof meta !== "object" || !("store_id" in meta) || typeof meta.store_id !== "string") return null;
    const rows = db
      .prepare(
        "select result_json from collaboration_operations where key_space = 'standalone' and operation_id like 'restore:%'",
      )
      .all() as Array<{ result_json?: unknown }>;
    for (const row of rows) {
      if (typeof row.result_json !== "string") continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(row.result_json);
      } catch {
        continue;
      }
      if (parsed === null || typeof parsed !== "object") continue;
      const record = parsed as Record<string, unknown>;
      const restoredFrom = record.restoredFrom;
      // hash-gate: authorized — Adopt only a restore record naming this database image's exact sha256; a record for different image bytes describes another restore and cannot repair this one.
      if (record.imageSha256 !== imageSha) continue;
      const authority = record.authority;
      if (authority === null || typeof authority !== "object") continue;
      const storeId = (authority as Record<string, unknown>).storeId;
      const epoch = (authority as Record<string, unknown>).epoch;
      if (typeof storeId !== "string" || storeId !== meta.store_id || typeof epoch !== "number") continue;
      recorded = {
        storeId,
        epoch,
        restoredFrom: restoredFrom !== null && typeof restoredFrom === "object" ? JSON.stringify(restoredFrom) : "{}",
      };
      break;
    }
  } finally {
    db.close();
  }
  if (recorded === null) return null;
  const location = resolveCollaborationLocation(context);
  try {
    syncDirectoryEntry(dirname(dbPath));
    writeCollaborationBinding(context, {
      repoKey: location.repoKey,
      mode: location.mode,
      storeId: recorded.storeId,
      epoch: recorded.epoch,
      binding: "active",
    });
    return await readCollaborationAuthority(context);
  } catch (error) {
    throw new StoreError(
      "collaboration.operation-partial",
      `The collaboration authority was PUBLISHED at ${dbPath} (store ${recorded.storeId}, epoch ${recorded.epoch}) but this ` +
        `retry could not finish binding it (${messageOf(error)}). The database is already in place and is never overwritten: ` +
        `repair the reported cause (for example a read-only harness directory) and re-run the SAME restore command.`,
      {
        phase: "published",
        authority: { storeId: recorded.storeId, epoch: recorded.epoch, repoKey: location.repoKey, mode: location.mode, path: dbPath },
        failure: messageOf(error),
        recovery: "Repair the reported cause, then re-run the same restore command: it repairs the binding and returns the published authority.",
      },
    );
  }
}

/**
 * `backupRepositoryStores` — the verified collaboration image.
 *
 * Preconditions, all proved before anything is published: the live lane holds
 * no pending cutover claim and no composite effect whose execution half never
 * acknowledged it, and the collaboration authority is ACTIVE. The image is then
 * copied with SQLite's own snapshot (`VACUUM INTO`) into a PRIVATE, uniquely
 * owned file and re-opened against its own bytes. The authority must hold the
 * SAME generation — identity, epoch, revision AND catalog revision — before and
 * after the copy, and the verified image must describe exactly that generation.
 * Only then is the image linked into its canonical name and the manifest
 * published, both create-only. A concurrent attempt that wins either name is
 * refused; this attempt removes only the files it created and never another
 * attempt's image. Every refusal is `collaboration.backup-incomplete` with
 * nothing named as a backup.
 */
export async function backupRepositoryStores(
  context: StoreContext,
  options: {
    out: string;
    hooks?: { afterImage?: () => void | Promise<void> };
  },
): Promise<RepositoryBackupReceipt> {
  if (typeof options?.out !== "string" || options.out.trim() === "") {
    throw incompletePair("A repository backup needs the absolute manifest path it publishes (--out <abs-manifest>).");
  }
  const manifestPath = resolve(options.out);
  const collaborationImagePath = `${manifestPath}.collaboration.db`;
  const location = resolveCollaborationLocation(context);

  if (existsSync(manifestPath)) {
    throw incompletePair(
      `A repository backup manifest already exists at ${manifestPath}; pass --out <path> naming a new destination instead of ` +
        `overwriting a recorded recovery point.`,
    );
  }
  const claimPath = `${manifestPath}.backup-attempt.json`;
  if (existsSync(collaborationImagePath) || existsSync(claimPath)) {
    if (!existsSync(claimPath)) {
      throw incompletePair(
        `An image name exists at ${collaborationImagePath} without a manifest and without this attempt's durable claim, so it ` +
          `never belonged to a verified snapshot window. Remove it or pass --out <path> naming a new destination; nothing ` +
          `was published.`,
      );
    }
    return resumeInterruptedBackup(location, { manifestPath, claimPath, collaborationImagePath });
  }

  const collaborationBefore = await liveCollaborationAuthority(context);
  if (collaborationBefore.state !== "active") {
    throw incompletePair(
      `The collaboration authority at ${location.dbPath} is ${collaborationBefore.state}; a repository backup is taken of ` +
        `the ACTIVE authority only. Publish it with its own activation first.`,
    );
  }
  assertLaneQuiescent(await liveLaneOperations(context), `at ${location.dbPath}`);

  const attempt = `${process.pid}-${randomUUID()}`;
  const privateImage = join(dirname(collaborationImagePath), `.${basename(collaborationImagePath)}.${attempt}.tmp`);
  const linked: string[] = [];
  let claimWritten = false;
  let inspection: CollaborationImageInspection | undefined;

  try {
    await writeCollaborationImage(location.dbPath, privateImage);
    inspection = await inspectCollaborationImage(privateImage, location).catch((error: unknown) => {
      throw error instanceof StoreError ? error : incompletePair(`The collaboration image could not be verified (${messageOf(error)}).`);
    });

    await options.hooks?.afterImage?.();

    const collaborationAfter = await liveCollaborationAuthority(context).catch((error: unknown) => {
      throw incompletePair(`The collaboration authority changed during the copy and cannot be re-read (${messageOf(error)}).`);
    });
    const sameGeneration = (generation: CollaborationAuthority): boolean =>
      generation.storeId === collaborationBefore.storeId &&
      generation.epoch === collaborationBefore.epoch &&
      generation.revision === collaborationBefore.revision;
    if (!sameGeneration(collaborationAfter) || !sameGeneration(inspection.authority)) {
      throw incompletePair(
        `The collaboration authority moved while the image was copied (store ${collaborationBefore.storeId} epoch ` +
          `${collaborationBefore.epoch} revision ${collaborationBefore.revision} -> revision ${collaborationAfter.revision}, ` +
          `image revision ${inspection.authority.revision}); a backup is only published against one stable generation. ` +
          `Stop the writers and retry.`,
      );
    }
    assertLaneQuiescent(inspection.operations, `at ${privateImage}`);

    const claim: BackupAttemptClaim = {
      version: 1,
      attempt,
      takenAt: new Date().toISOString(),
      collaboration: {
        name: basename(collaborationImagePath),
        privatePath: privateImage,
        sha256: sha256Bytes(readFileSync(privateImage)),
        storeId: inspection.authority.storeId,
        epoch: inspection.authority.epoch,
        revision: inspection.authority.revision,
      },
    };
    publishBackupClaim(claimPath, claim);
    claimWritten = true;

    linkSync(privateImage, collaborationImagePath);
    linked.push(collaborationImagePath);
  } catch (error) {
    if (!claimWritten) removeOwnedClaim(claimPath, attempt);
    for (const path of linked) rmSync(path, { force: true });
    rmSync(`${privateImage}-wal`, { force: true });
    rmSync(`${privateImage}-shm`, { force: true });
    throw error instanceof StoreError
      ? error
      : incompletePair(`The backup image could not be published (${messageOf(error)}).`);
  } finally {
    if (!claimWritten || existsSync(manifestPath)) rmSync(privateImage, { force: true });
  }

  const receipt: RepositoryBackupReceipt = {
    version: 1,
    manifestPath,
    collaboration: {
      path: basename(collaborationImagePath),
      authority: inspection!.authority,
      takenAt: new Date().toISOString(),
      counts: inspection!.counts,
    },
  };
  publishBackupManifest(manifestPath, receipt);
  rmSync(claimPath, { force: true });
  rmSync(privateImage, { force: true });
  return receipt;
}

async function resumeInterruptedBackup(
  location: CollaborationLocation,
  paths: { manifestPath: string; claimPath: string; collaborationImagePath: string },
): Promise<RepositoryBackupReceipt> {
  const claim = requireBackupAttemptClaim(paths.claimPath);
  const side = claim.collaboration;
  if (side.name !== basename(paths.collaborationImagePath)) {
    throw incompletePair(
      `The backup attempt at ${paths.claimPath} names ${side.name}, not this destination's image; nothing was published.`,
    );
  }
  const imageDir = dirname(paths.collaborationImagePath);
  if (existsSync(paths.collaborationImagePath)) {
    let stats: ReturnType<typeof lstatSync>;
    try {
      stats = lstatSync(paths.collaborationImagePath);
    } catch (error) {
      throw incompletePair(
        `The backup attempt's image ${paths.collaborationImagePath} cannot be inspected (${messageOf(error)}); nothing was published.`,
      );
    }
    if (!stats.isFile() || stats.size === 0) {
      throw incompletePair(
        `The backup attempt's image ${paths.collaborationImagePath} is not a complete regular file, so this attempt never ` +
          `verified it; re-copying over it would adopt unverified bytes. Remove it and retry, or pass --out <path> naming a ` +
          `new destination. Nothing was published.`,
      );
    }
    // hash-gate: authorized — Reuse the destination image only when its bytes equal the digest this attempt verified; a replaced image never shared the attempt's snapshot window.
    if (sha256Bytes(readFileSync(paths.collaborationImagePath)) !== side.sha256) {
      throw incompletePair(
        `The image at ${paths.collaborationImagePath} is not the one this attempt copied (its bytes differ from the recorded ` +
          `attempt), so it never shared a verified snapshot window. Remove it or pass --out <path> naming a new destination; ` +
          `nothing was published.`,
      );
    }
  } else if (!reusePrivateImage(side, paths.collaborationImagePath, claim.attempt, imageDir)) {
    throw incompletePair(
      `The interrupted attempt's image ${paths.collaborationImagePath} is missing and its own retained verified image ` +
        `(${side.privatePath}) is gone, so the attempt cannot be completed. An image is never re-copied from the live ` +
        `authority; pass --out <path> naming a new destination and take a fresh backup.`,
    );
  }
  if (ownsPrivateImage(side, claim.attempt, imageDir)) rmSync(side.privatePath, { force: true });
  const inspection = await inspectCollaborationImage(paths.collaborationImagePath, location);
  assertLaneQuiescent(inspection.operations, `at ${paths.collaborationImagePath}`);
  const receipt: RepositoryBackupReceipt = {
    version: 1,
    manifestPath: paths.manifestPath,
    collaboration: {
      path: basename(paths.collaborationImagePath),
      authority: inspection.authority,
      takenAt: new Date().toISOString(),
      counts: inspection.counts,
    },
  };
  publishBackupManifest(paths.manifestPath, receipt);
  rmSync(paths.claimPath, { force: true });
  return receipt;
}

type BackupAttemptClaim = {
  version: 1;
  attempt: string;
  takenAt: string;
  collaboration: {
    name: string;
    privatePath: string;
    sha256: string;
    storeId: string;
    epoch: number;
    revision: number;
  };
};

function ownsPrivateImage(side: BackupAttemptClaim["collaboration"], attempt: string, imageDir: string): boolean {
  if (basename(side.privatePath) !== `.${side.name}.${attempt}.tmp`) return false;
  if (dirname(side.privatePath) !== imageDir) return false;
  try {
    if (realpathSync(dirname(side.privatePath)) !== realpathSync(imageDir)) return false;
  } catch {
    return false;
  }
  let stats: ReturnType<typeof lstatSync>;
  try {
    stats = lstatSync(side.privatePath);
  } catch {
    return false;
  }
  if (!stats.isFile() || stats.size === 0) return false;
  // hash-gate: authorized — Adopt the retained private image as this attempt's evidence only when its bytes match the digest the attempt verified.
  return sha256Bytes(readFileSync(side.privatePath)) === side.sha256;
}

function reusePrivateImage(
  side: BackupAttemptClaim["collaboration"],
  publicPath: string,
  attempt: string,
  imageDir: string,
): boolean {
  if (!ownsPrivateImage(side, attempt, imageDir)) return false;
  if (!existsSync(side.privatePath)) return false;
  let stats: ReturnType<typeof statSync>;
  try {
    stats = statSync(side.privatePath);
  } catch {
    return false;
  }
  if (!stats.isFile() || stats.size === 0) return false;
  // hash-gate: authorized — Re-verify the private image bytes immediately before linking it into the public name so bytes changed after the ownership check are never published.
  if (sha256Bytes(readFileSync(side.privatePath)) !== side.sha256) {
    throw incompletePair(
      `The attempt's retained private image ${side.privatePath} no longer matches the digest this attempt verified, so it ` +
        `cannot be reused. Remove it and pass --out <path> naming a new destination; nothing was published.`,
    );
  }
  try {
    linkSync(side.privatePath, publicPath);
  } catch (error) {
    throw incompletePair(`The verified private image could not be published at ${publicPath} (${messageOf(error)}).`);
  }
  return true;
}

function removeOwnedClaim(path: string, attempt: string): void {
  try {
    const claimed = requireBackupAttemptClaim(path);
    if (claimed.attempt === attempt) rmSync(path, { force: true });
  } catch {
  }
}

function publishBackupClaim(path: string, claim: BackupAttemptClaim): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, `${JSON.stringify(claim, null, 2)}\n`, "utf8");
    linkSync(tmp, path);
  } catch (error) {
    if (error !== null && typeof error === "object" && "code" in error && error.code === "EEXIST") {
      throw incompletePair(
        `Another attempt already claims the backup destination ${path}; inspect it before retrying, or pass --out <path> ` +
          `naming a new destination.`,
      );
    }
    throw incompletePair(`The backup attempt evidence could not be recorded at ${path} (${messageOf(error)}).`);
  } finally {
    rmSync(tmp, { force: true });
  }
}

function requireBackupAttemptClaim(path: string): BackupAttemptClaim {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    throw incompletePair(`The backup attempt evidence at ${path} cannot be read (${messageOf(error)}); nothing was published.`);
  }
  const isSide = (value: unknown): value is BackupAttemptClaim["collaboration"] => {
    if (value === null || typeof value !== "object") return false;
    const side = value as Record<string, unknown>;
    return (
      typeof side.name === "string" &&
      typeof side.privatePath === "string" &&
      typeof side.sha256 === "string" &&
      /^[0-9a-f]{64}$/.test(side.sha256) &&
      typeof side.storeId === "string" &&
      typeof side.epoch === "number" &&
      typeof side.revision === "number"
    );
  };
  const record = parsed as Record<string, unknown> | null;
  if (
    record === null ||
    typeof record !== "object" ||
    record.version !== 1 ||
    typeof record.attempt !== "string" ||
    !isSide(record.collaboration)
  ) {
    throw incompletePair(`The backup attempt evidence at ${path} is malformed; nothing was published.`);
  }
  return record as BackupAttemptClaim;
}

function publishBackupManifest(manifestPath: string, receipt: RepositoryBackupReceipt): void {
  try {
    publishTextCreateOnly(manifestPath, `${JSON.stringify(receipt, null, 2)}\n`);
  } catch (error) {
    if (existsSync(manifestPath)) {
      throw incompletePair(
        `The backup was published at ${manifestPath} but its directory entry could not be synchronized ` +
          `(${messageOf(error)}); the manifest and its image are retained with UNCERTAIN durability. Verify the backup from ` +
          `a second process before relying on it for recovery.`,
      );
    }
    throw error instanceof StoreError
      ? error
      : incompletePair(`The manifest could not be published at ${manifestPath} (${messageOf(error)}).`);
  }
}

function allocateRecoveryGeneration(
  storeDir: string,
  storeId: string,
  backupEpoch: number,
): { epoch: number; generation: number; previousEpoch: number | null } {
  const path = join(storeDir, "restore-lineage.json");
  let generation = 1;
  let previousEpoch: number | null = null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    if (typeof parsed.generation === "number" && Number.isSafeInteger(parsed.generation)) generation = parsed.generation + 1;
    const prior = parsed.epochByStore;
    if (prior !== null && typeof prior === "object" && !Array.isArray(prior)) {
      const last = (prior as Record<string, unknown>)[storeId];
      if (typeof last === "number" && Number.isSafeInteger(last)) previousEpoch = last;
    }
  } catch {
  }
  const epoch = Math.max(backupEpoch, previousEpoch ?? 0) + 1;
  const body = {
    version: 1,
    generation,
    epochByStore: { ...(previousEpoch === null ? {} : { [storeId]: previousEpoch }), [storeId]: epoch },
    allocatedAt: nowRfc3339(),
  };
  mkdirSync(storeDir, { recursive: true, mode: 0o700 });
  const tmp = join(storeDir, `.restore-lineage.${process.pid}.${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
  return { epoch, generation, previousEpoch };
}

async function writeCollaborationImage(dbPath: string, out: string): Promise<void> {
  mkdirSync(dirname(out), { recursive: true });
  const source = await connect(dbPath, "write", busyTimeoutMs(), { keepJournalMode: true, noCreate: true }).catch((error: unknown) => {
    throw incompletePair(`The collaboration authority at ${dbPath} cannot be read for a copy (${messageOf(error)}).`);
  });
  try {
    source.prepare("vacuum into ?").run(out);
  } catch (error) {
    throw incompletePair(`The collaboration image could not be written to ${out} (${messageOf(error)}).`);
  } finally {
    source.close();
  }
}


function publishTextCreateOnly(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, text, "utf8");
    linkSync(tmp, path);
  } catch (error) {
    if (error !== null && typeof error === "object" && "code" in error && error.code === "EEXIST") {
      throw incompletePair(`A repository backup manifest already exists at ${path}.`);
    }
    throw error;
  } finally {
    rmSync(tmp, { force: true });
  }
  syncDirectoryEntry(dirname(path));
}

/**
 * `restoreCollaborationBackup` — the scoped collaboration restore.
 *
 * It validates the collaboration image (and the manifest it was published
 * under), the repository/mode it belongs to, and the lane's settled effect
 * boundary; then it stages a private copy, bumps the restored authority's
 * epoch, records the restore receipt in the same transaction and publishes the
 * canonical path create-only. An absent target is the only admitted
 * destination: a live, corrupt or foreign collaboration authority is never
 * overwritten, quarantined or deleted. Execution sessions, leases and rows are
 * neither copied nor changed.
 */
export async function restoreCollaborationBackup(
  context: StoreContext,
  receipt: RepositoryBackupReceipt,
  options: { operator: string; attestation: ActivationAttestation; manifestPath?: string },
): Promise<CollaborationAuthority> {
  const location = resolveCollaborationLocation(context);
  if (location.mode === "remote") {
    throw new StoreError(
      "collaboration.mode-unavailable",
      `This checkout selects remote collaboration, where the provider is the authority: restoring a local image ` +
        `cannot restore or retarget that authority. Re-establish the cache with "mstar store collaboration remote bind" ` +
        `and a complete "remote observe". Nothing was written.`,
    );
  }
  const supplied = requireRepositoryBackupReceipt(receipt);
  await assertControlCheckoutScope(context, location);
  assertCollaborationTargetAdmission(location);

  const manifestFile = resolve(options?.manifestPath ?? supplied.manifestPath);
  const collaborationImagePath = join(dirname(manifestFile), supplied.collaboration.path);

  let manifestText: string;
  try {
    manifestText = readFileSync(manifestFile, "utf8");
  } catch (error) {
    throw incompletePair(`The backup manifest ${manifestFile} cannot be read (${messageOf(error)}).`);
  }
  let manifest: unknown;
  try {
    manifest = JSON.parse(manifestText) as unknown;
  } catch {
    throw incompletePair(`The backup manifest ${manifestFile} is not readable JSON.`);
  }
  if (canonicalJsonOf(manifest) !== canonicalJsonOf(supplied)) {
    throw incompletePair(
      `The supplied receipt is not the manifest published at ${manifestFile}; supply the verified backup's own ` +
        `manifest rather than images assembled by hand.`,
    );
  }

  const collaborationInspection = await inspectCollaborationImage(collaborationImagePath, location);
  const recorded = supplied.collaboration.authority;
  if (
    collaborationInspection.authority.storeId !== recorded.storeId ||
    collaborationInspection.authority.epoch !== recorded.epoch ||
    collaborationInspection.authority.revision !== recorded.revision ||
    collaborationInspection.authority.state !== recorded.state ||
    canonicalJsonOf(collaborationInspection.counts) !== canonicalJsonOf(supplied.collaboration.counts)
  ) {
    throw incompletePair(
      `The collaboration image at ${collaborationImagePath} does not describe the generation the manifest records.`,
    );
  }
  assertCausalBoundary(supplied, collaborationInspection);

  const attestation = validateActivationAttestation(options?.attestation);
  const operator = options?.operator;
  if (typeof operator !== "string" || operator.trim() === "") {
    throw new StoreError(
      "store.attestation-invalid",
      "A collaboration restore requires the named operator (--operator <name>); it is recorded as the approving actor.",
    );
  }
  if (attestation.operator.actor !== operator) {
    throw new StoreError(
      "store.attestation-invalid",
      `The attestation names operator ${attestation.operator.actor}, not ${operator}. Attest this restore under the operator ` +
        `who actually approved it; nothing was restored.`,
    );
  }

  const dbPath = location.dbPath;
  if (existsSync(dbPath)) {
    const repaired = await repairOwnRestorePublication(context, dbPath, collaborationImagePath);
    if (repaired !== null) return repaired;
    throw new StoreError(
      "collaboration.cutover-conflict",
      `A collaboration authority already exists at ${dbPath}. A restore is create-only: it never overwrites, quarantines or ` +
        `deletes a live, staged or corrupt authority. Inspect the existing authority with "mstar harness paths", move it aside ` +
        `only through an explicit operator action after reconciliation, then restore into the absent target. Nothing was written.`,
    );
  }

  const dir = dirname(dbPath);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stagingDir = join(dir, `.restore-${process.pid}-${randomUUID()}`);
  const stagingPath = join(stagingDir, basename(dbPath));
  try {
    mkdirSync(stagingDir, { mode: 0o700 });
  } catch (error) {
    throw incompletePair(`A private staging directory could not be created beside ${dbPath} (${messageOf(error)}).`);
  }
  let staged = false;
  let nextEpoch = 0;
  let newStoreId = "";
  try {
    copyFileSync(collaborationImagePath, stagingPath);
    chmodSync(stagingPath, 0o600);
    const imageSha = sha256Bytes(readFileSync(stagingPath));
    const stagedInspection = await inspectCollaborationImage(stagingPath, location);
    if (canonicalJsonOf(stagedInspection.counts) !== canonicalJsonOf(collaborationInspection.counts)) {
      throw incompletePair(`The staged copy of ${collaborationImagePath} does not hold the verified rows.`);
    }
    if (collaborationInspection.authority.schemaVersion < COLLABORATION_MIGRATIONS[COLLABORATION_MIGRATIONS.length - 1]!.version) {
      const db = await connect(stagingPath, "write", busyTimeoutMs(), { keepJournalMode: true });
      try {
        db.exec("begin immediate");
        try {
          applyCollaborationLadder(db, stagingPath);
          db.exec("commit");
        } catch (error) {
          try {
            db.exec("rollback");
          } catch {
          }
          throw error;
        }
      } catch (error) {
        throw error instanceof StoreError
          ? error
          : incompletePair(
              `The verified collaboration image ${collaborationImagePath} could not be advanced to this build's schema (${messageOf(error)}).`,
            );
      } finally {
        db.close();
      }
    }
    const admitted = await admitCollaborationImage(location, stagingPath).catch((error: unknown) => {
      throw error instanceof StoreError
        ? error
        : incompletePair(`The staged copy of ${collaborationImagePath} is not an admissible collaboration store (${messageOf(error)}).`);
    });
    if (admitted.storeId !== recorded.storeId || admitted.epoch !== recorded.epoch || admitted.state !== recorded.state) {
      throw incompletePair(
        `The staged copy of ${collaborationImagePath} is not the generation the manifest records (identity, epoch or state changed).`,
      );
    }
    const restoredAt = nowRfc3339();
    const lineage = allocateRecoveryGeneration(dir, recorded.storeId, recorded.epoch);
    nextEpoch = lineage.epoch;
    newStoreId = randomUUID();
    const db = await connect(stagingPath, "write", busyTimeoutMs(), { keepJournalMode: true });
    try {
      db.exec("begin immediate");
      try {
        const flipped = db
          .prepare(
            "update collaboration_meta set authority_state = 'active', store_id = ?, authority_epoch = ?, activated_at = ? " +
              "where id = 1 and store_id = ? and repository_key = ? and mode = ? and authority_epoch = ?",
          )
          .run(newStoreId, nextEpoch, restoredAt, recorded.storeId, location.repoKey, location.mode, recorded.epoch) as { changes?: number };
        if (Number(flipped?.changes) !== 1) {
          throw incompletePair(
            `The verified collaboration image changed between its inspection and the restore transaction (identity, ` +
              `repository, mode or epoch no longer match).`,
          );
        }
        db.prepare(
          "insert into collaboration_operations(key_space, operation_id, request_hash, result_json, committed_at) " +
            "values ('standalone', ?, ?, ?, ?)",
        ).run(
          `restore:${nextEpoch}:${imageSha}`,
          imageSha,
          JSON.stringify({
            version: 3,
            imagePath: basename(collaborationImagePath),
            imageSha256: imageSha,
            restoredFrom: { storeId: recorded.storeId, epoch: recorded.epoch, revision: recorded.revision },
            lineage: { generation: lineage.generation, previousEpoch: lineage.previousEpoch },
            authority: { storeId: newStoreId, epoch: nextEpoch, repoKey: location.repoKey, mode: location.mode },
            operator,
            restoredAt,
          }),
          restoredAt,
        );
        db.exec("commit");
      } catch (error) {
        try {
          db.exec("rollback");
        } catch {
        }
        throw error;
      }
      const folded = db.prepare("pragma journal_mode=delete").get() as { journal_mode?: string } | undefined;
      if (folded?.journal_mode !== "delete") {
        throw incompletePair(`The restored image could not be folded into one database file (${String(folded?.journal_mode ?? "unknown")}).`);
      }
    } finally {
      db.close();
    }
    try {
      linkSync(stagingPath, dbPath);
    } catch (error) {
      if (error !== null && typeof error === "object" && "code" in error && error.code === "EEXIST") {
        throw new StoreError(
          "collaboration.cutover-conflict",
          `A collaboration authority appeared at ${dbPath} while this restore was staging; it is never overwritten. ` +
            `Inspect the existing authority and retry only against an absent target.`,
        );
      }
      throw incompletePair(`The restored image could not be published at ${dbPath} (${messageOf(error)}).`);
    }
    staged = true;
  } finally {
    try {
      for (const suffix of ["", "-journal", "-wal", "-shm"]) rmSync(`${stagingPath}${suffix}`, { force: true });
      rmdirSync(stagingDir);
    } catch {
    }
  }
  if (!staged) throw incompletePair(`The restore did not publish ${dbPath}.`);
  const target = { repoKey: location.repoKey, mode: location.mode, storeId: newStoreId, epoch: nextEpoch, binding: "active" as const };
  try {
    syncDirectoryEntry(dir);
    writeCollaborationBinding(context, target);
    clearBindingClaim(context);
    return await readCollaborationAuthority(context);
  } catch (error) {
    throw new StoreError(
      "collaboration.operation-partial",
      `The collaboration authority was PUBLISHED at ${dbPath} (store ${newStoreId}, epoch ${nextEpoch}) but the post-publication ` +
        `step failed (${messageOf(error)}), so this checkout is not bound to it yet. Re-run the SAME restore command: it ` +
        `recognises this request's published generation by its image digest, repairs the binding and returns the authority; ` +
        `the database is already in place and is never overwritten.`,
      {
        phase: "published",
        authority: { storeId: newStoreId, epoch: nextEpoch, repoKey: location.repoKey, mode: location.mode, path: dbPath },
        failure: messageOf(error),
        recovery:
          "Re-run the same restore command (same --backup manifest and operator): it repairs the binding for the already " +
          "published generation and returns that authority.",
      },
    );
  }
}

function requireRepositoryBackupReceipt(value: unknown): RepositoryBackupReceipt {
  const bad = (detail: string): never => {
    throw incompletePair(`The supplied repository backup receipt is not usable: ${detail}.`);
  };
  if (value === null || typeof value !== "object" || Array.isArray(value)) bad("it is not an object");
  const receipt = value as Record<string, unknown>;
  if (receipt.version !== 1) bad(`its version is ${JSON.stringify(receipt.version)}, not this build's 1`);
  const manifestPath = receipt.manifestPath;
  if (typeof manifestPath !== "string" || manifestPath.trim() === "") bad("it names no manifest path");
  const requireSibling = (name: unknown, what: string): void => {
    if (typeof name !== "string" || name.trim() === "") bad(`its ${what} names no image`);
    const imageName = name as string;
    if (imageName !== basename(imageName) || imageName === "." || imageName === "..") {
      bad(`its ${what} is ${JSON.stringify(imageName)}, not a sibling file name (an image is resolved beside its manifest)`);
    }
  };
  const collaboration = receipt.collaboration;
  if (collaboration === null || typeof collaboration !== "object") bad("it carries no collaboration image");
  const image = collaboration as Record<string, unknown>;
  if (image.authority === null || typeof image.authority !== "object") {
    bad("its collaboration image names no verified authority");
  }
  requireSibling(image.path, "collaboration image");
  if (image.counts === null || typeof image.counts !== "object" || Array.isArray(image.counts)) {
    bad("its collaboration image records no row counts");
  }
  return value as RepositoryBackupReceipt;
}

function assertCausalBoundary(receipt: RepositoryBackupReceipt, collaboration: CollaborationImageInspection): void {
  assertNoPendingClaim(collaboration.operations, `at ${receipt.collaboration.path}`);
  for (const row of collaboration.operations) {
    if (row.keySpace !== "composite") continue;
    if (row.state === "unreadable") {
      throw incompletePair(
        `The collaboration image records composite row ${row.operationId} whose result is neither a receipt nor a recorded ` +
          `refusal; an uninterpretable effect is never restored as history.`,
      );
    }
    if (row.state === "unacknowledged") {
      throw incompletePair(
        `The collaboration image records composite effect ${row.operationId} (execution store ${String(row.executionStoreId)}) ` +
          `without its acknowledgement; that root's owning verb must replay it before this image can be restored over it.`,
      );
    }
  }
}

/**
 * `ensureCollaborationAuthority` — the fresh/file-era bootstrap.
 *
 * A checkout whose combined store provably holds no collaboration rows (or no
 * store at all) gets its repository's collaboration authority from here:
 * `initializeCollaborationStore` creates it create-only or reuses the matching
 * record WITHOUT clearing it, and a freshly created empty staged lane is
 * published as this scope's first active generation. A lane that recorded any
 * staging evidence belongs to a cutover or register import and is never
 * published by a bootstrap. A combined source that still owns collaboration rows
 * is not a fresh scope: it directs to the reviewed cutover.
 */
export async function ensureCollaborationAuthority(context: StoreContext): Promise<CollaborationAuthority> {
  const location = resolveCollaborationLocation(context);
  const binding = readCollaborationBinding(context);
  if (binding !== null && (binding.repoKey !== location.repoKey || binding.mode !== location.mode)) {
    throw new StoreError(
      "collaboration.stale-binding",
      `This control checkout is bound to repository ${binding.repoKey} (${binding.mode}), but now resolves to ` +
        `${location.repoKey} (${location.mode}); a retargeted checkout never adopts another repository's authority. ` +
        `Re-resolve the scope deliberately (mstar harness paths) or start a new checkout for the other repository. ` +
        `Nothing was created or changed.`,
    );
  }
  if (existsSync(storeDbPath(context))) {
    const handle = await openStore(context, "read");
    try {
      const fence = readCollaborationFence(handle.db);
      if (fence === null) {
        const held = heldCollaborationSourceTables(handle.db);
        if (held.length > 0) {
          throw new StoreError(
            "collaboration.cutover-required",
            `The combined store at ${storeDbPath(context)} still owns collaboration rows (${held.join(", ")}); it is not a ` +
              `fresh scope. Complete the reviewed collaboration cutover on the 5.x release line described in ` +
              `docs/migration-6.0.md. No collaboration authority was created or changed.`,
          );
        }
      }
    } finally {
      handle.close();
    }
  }
  const claim = readBindingClaim(context);
  if (claim !== null && (claim.repoKey !== location.repoKey || claim.mode !== location.mode)) {
    throw new StoreError(
      "collaboration.stale-binding",
      `An interrupted authority publication claim for repository ${claim.repoKey} (${claim.mode}) is recorded in this checkout, which now ` +
        `resolves to ${location.repoKey} (${location.mode}). A mismatched attempt is never discarded or replaced silently: ` +
        `finish that publication under its own scope or remove the claim deliberately (mstar harness paths). Nothing was ` +
        `created or changed.`,
    );
  }
  if (location.mode === "remote") {
    try {
      return await readRemoteCacheAuthority(context);
    } catch (error) {
      if (
        error instanceof StoreError &&
        (error.code === "collaboration.not-initialized" || error.code === "collaboration.not-active")
      ) {
        throw new StoreError(
          "remote.unavailable",
          `This control checkout resolves remote collaboration but its verified cache lane at ${location.dbPath} is ` +
            `${error.code === "collaboration.not-initialized" ? "absent" : "not published"}. A remote checkout initializes ` +
            `execution only, after the reviewed remote bind has created that lane for the checked selector generation: ` +
            `run mstar store collaboration remote status --harness ${context.harnessDir}, have the Host Agent verify the ` +
            `selected scope, then run mstar store collaboration remote bind --harness ${context.harnessDir} ` +
            `--input <file|-> and retry this verb. Nothing was created.`,
        );
      }
      throw error;
    }
  }
  const authority = await initializeCollaborationStore(location);
  if (authority.state === "active") {
    const binding = readCollaborationBinding(context);
    if (binding !== null && binding.state === "active" && binding.storeId === authority.storeId) return authority;
    throw new StoreError(
      "collaboration.stale-binding",
      `This checkout holds no finalized binding for the ACTIVE collaboration authority store ${authority.storeId} at ` +
        `${location.dbPath}, and store init never adopts an active authority. Acquire it with the supported adoption verb: ` +
        `mstar store collaboration adopt --harness ${context.harnessDir} --expect-store ${authority.storeId} (it verifies the ` +
        `recorded publication lineage), or restore that generation from its verified backup with mstar store collaboration restore. ` +
        `Nothing was adopted or changed.`,
    );
  }
  const published = await writeCollaborationStage(location, ({ db, authority: current }) => {
    if (current.state === "active") return current;
    const evidence =
      scalar(db, "select count(*) as n from cutover_publications") +
      scalar(db, "select count(*) as n from collaboration_operations") +
      current.revision;
    if (evidence !== 0) {
      throw new StoreError(
        "collaboration.not-active",
        `The collaboration authority at ${location.dbPath} is staged and holds recorded staging evidence from a pre-5.0 ` +
          `register import or combined-store cutover, which this build never publishes. Complete that reviewed migration ` +
          `on the 5.x release line described in docs/migration-6.0.md, then initialize a fresh collaboration lane at a new ` +
          `scope instead of treating this one as fresh. Nothing was written.`,
      );
    }
    const at = nowRfc3339();
    const flipped = db
      .prepare(
        "update collaboration_meta set authority_state = 'active', activated_at = ? " +
          "where id = 1 and authority_state = 'staged' and store_id = ? and authority_epoch = ? and revision = 0",
      )
      .run(at, current.storeId, current.epoch) as { changes?: number };
    if (Number(flipped?.changes) !== 1) {
      throw new StoreError(
        "collaboration.not-active",
        `The staged collaboration authority at ${location.dbPath} changed while it was being published; inspect it with ` +
          `mstar harness paths before retrying. Nothing was written.`,
      );
    }
    db.prepare(
      "insert into collaboration_operations(key_space, operation_id, request_hash, result_json, committed_at) " +
        "values ('standalone', ?, ?, ?, ?)",
    ).run(
      `creation:${current.storeId}:${current.epoch}`,
      current.storeId,
      JSON.stringify({
        version: 1,
        producer: "store-init",
        storeId: current.storeId,
        epoch: current.epoch,
        repoKey: location.repoKey,
        mode: location.mode,
        createdAt: at,
      }),
      at,
    );
    return { ...current, state: "active" as const };
  });
  writeCollaborationBinding(context, {
    repoKey: location.repoKey,
    mode: location.mode,
    storeId: published.storeId,
    epoch: published.epoch,
    binding: "active",
  });
  return published;
}


