import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync, readdirSync, type Dirent } from "node:fs";
import { join, resolve } from "node:path";
import { discoverCatalog, type CatalogImportPlan } from "./catalog-import.js";
import { CatalogError, catalogRootDir } from "./catalog.js";
import { resolveCollaborationLocation } from "./collaboration-identity.js";
import { mintIssueRef, readCollaborationStage, writeCollaborationStage } from "./collaboration-store.js";
import { heldCollaborationSourceTables, openStore, readCollaborationFence, storeDbPath, tableNamesOn, StoreError, type StoreContext, type StoreDb } from "./store-db.js";
import { computeIdentityKey, type Disposition, type IssueKind, type Severity } from "./issue.js";
import { isOpenResidual, normalizeSeverity } from "./status.js";

/** Transport version of a `MigrationManifest` (§7). */
export const MIGRATION_MANIFEST_VERSION = 1;

/** The constant proposed kind for legacy register rows, declared in the vocabulary. */
const LEGACY_ISSUE_KIND: IssueKind = "review-obligation";

/** Stable refusal codes for the migration transport (§7 + Task G1b). */
export type StoreMigrationErrorCode =
  | "store.migration-duplicate-entry"
  | "store.migration-manifest-invalid"
  | "store.migration-unresolved"
  | "store.migration-source-changed"
  | "store.migration-active-store"
  | "store.migration-row-removed";

export class StoreMigrationError extends Error {
  readonly code: StoreMigrationErrorCode;

  constructor(code: StoreMigrationErrorCode, message: string) {
    super(`[${code}] ${message}`);
    this.name = "StoreMigrationError";
    this.code = code;
  }
}

/** Declared legacy → issue vocabulary (§3/§7 "legacy vocabulary mapping"). */
export type MigrationVocabulary = {
  /** `lifecycle=open` or absent maps to open; wont-fix is the explicit waived mapping. */
  lifecycle: Record<string, Disposition>;
  /** Legacy absent/empty → medium, `warning` → low (existing normalizeSeverity rules); `nit` stays `nit`. */
  severity: Record<string, Severity>;
  /** Legacy rows carry no kind; the constant proposed kind is declared here. */
  kind: IssueKind;
};

export const MIGRATION_VOCABULARY: MigrationVocabulary = {
  lifecycle: {
    open: "open",
    resolved: "resolved",
    waived: "waived",
    "wont-fix": "waived",
    superseded: "superseded",
    duplicate: "duplicate",
  },
  severity: {
    critical: "critical",
    high: "high",
    medium: "medium",
    low: "low",
    warning: "low",
    nit: "nit",
  },
  kind: LEGACY_ISSUE_KIND,
};

/** The stable legacy source identity tuple (§3). */
export type MigrationSourceIdentity = {
  /** Register path relative to the projects root, posix separators. */
  registerPath: string;
  project: string;
  /** The entries key (plan id or synthetic backlog bucket name). */
  bucket: string;
  entryId: string;
};

/** One legacy register file as read, with its byte digest and parsed counts. */
export type MigrationSourceFile = {
  project: string;
  relativePath: string;
  sha256: string;
  bytes: number;
  entryCount: number;
  openCount: number;
  closedCount: number;
};

/**
 * One classified source row (§7 "proposed issue IDs or reviewed decisions";
 * plan Task 1: each row is issue / imported history / explicitly excluded
 * with rationale).
 */
export type MigrationEntryMapping = {
  source: MigrationSourceIdentity;
  /**
   * The reviewed row classification. `issue` allocates an issue at apply;
   * `history` / `excluded` are persisted on the receipt verbatim WITHOUT
   * allocating one (§3: history-only rows remain in the receipt/archive only
   * with an explicit reviewed reason; no open obligation may be discarded as
   * history). Dropping a mapping from a reviewed manifest is NOT the
   * representation of history-only — `applyStoreMigration` refuses removed
   * rows (`store.migration-row-removed`).
   */
  classification: "issue" | "history" | "excluded";
  /** The reviewed reason for a history/excluded row; null for an issue row. */
  rationale: string | null;
  disposition: Disposition;
  severity: Severity;
  kind: IssueKind;
  /** Deterministic proposed issue id (`I-` + 6-digit counter, §3 sort order); empty for a history/excluded row. */
  proposedIssueId: string;
  /** The exact legacy labels this row was mapped FROM (verbatim, never relabelled). */
  legacy: { lifecycle: string | null; decision: string | null; severity: string | null; closedAt: string | null };
  /** The full original entry, every field preserved losslessly (§3). */
  legacyJson: string;
};

/**
 * One history/excluded row as disclosed on the migration receipt (§3, plan
 * QC fix wave FW-2): the verbatim legacy record plus its reviewed rationale,
 * carried WITHOUT an allocated issue. The vocabulary mapping
 * (`legacy.lifecycle` → `disposition`, e.g. `wont-fix` → `waived`) is
 * retained in the manifest's mapping — never relabelled `resolved`.
 */
export type MigrationHistoryRow = {
  source: MigrationSourceIdentity;
  classification: "history" | "excluded";
  rationale: string;
  legacyJson: string;
};

/** What the planner could not resolve; each entry blocks apply (§3/§7). */
export type MigrationUnknown = {
  code: "register-unreadable" | "invalid-register" | "missing-field" | "unknown-lifecycle" | "unknown-severity";
  source: MigrationSourceIdentity | null;
  detail: string;
};

/** Sources proposed for retirement at activation: whole registers plus P2 index sections. */
export type MigrationRetirement = {
  registers: { project: string; relativePath: string; sha256: string }[];
  indexSections: CatalogImportPlan["retirementSections"];
};

/** The reviewable full manifest (§7). */
export type MigrationManifest = {
  version: number;
  controlRoot: string;
  sources: MigrationSourceFile[];
  /** SHA-256 over the sorted `(relativePath, sha256)` tuple set. */
  sourceSetDigest: string;
  mappings: MigrationEntryMapping[];
  unresolved: MigrationUnknown[];
  vocabulary: MigrationVocabulary;
  retirement: MigrationRetirement;
  /** The P2 catalog dry-run inventory embedded verbatim (conflicts block). */
  catalog: CatalogImportPlan;
  /** True when any unresolved mapping or catalog conflict blocks apply. */
  blocksApply: boolean;
};

function sha256Bytes(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * Enumerate the live legacy registers through the configured project resolver:
 * every directory under the resolved projects root that holds a
 * `residuals.json` regular file (symlinks never followed). This is all four
 * live projects by construction — never `_default` alone and never a
 * hard-coded `.mstar` path.
 */
function registerSources(context: StoreContext): { project: string; absolutePath: string; relativePath: string }[] {
  const projectsRoot = catalogRootDir(context, "projects");
  let entries: Dirent[];
  try {
    entries = readdirSync(projectsRoot, { withFileTypes: true });
  } catch {
    return [];
  }
  const sources: { project: string; absolutePath: string; relativePath: string }[] = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.isSymbolicLink() || !entry.isDirectory()) continue;
    const registerPath = join(projectsRoot, entry.name, "residuals.json");
    let info;
    try {
      info = lstatSync(registerPath);
    } catch {
      continue; // a project directory without a register has nothing to migrate
    }
    if (info.isSymbolicLink() || !info.isFile()) continue;
    sources.push({ project: entry.name, absolutePath: registerPath, relativePath: `${entry.name}/residuals.json` });
  }
  return sources;
}

type BucketRows = { bucket: string; rows: { entryId: string; entry: Record<string, unknown> }[] };

/**
 * Parse one register document into per-bucket rows. Structural failures land
 * in `unresolved` (blocking) instead of being skipped silently; a duplicate
 * entry id WITHIN one bucket refuses the whole preview (§3 — an error, not a
 * row), while the same id in different buckets stays distinct.
 */
function parseRegister(
  text: string,
  source: { project: string; relativePath: string },
  unresolved: MigrationUnknown[],
): BucketRows[] {
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch (error) {
    unresolved.push({
      code: "register-unreadable",
      source: null,
      detail: `${source.relativePath} is not valid JSON: ${(error as Error).message}`,
    });
    return [];
  }
  if (doc === null || typeof doc !== "object" || Array.isArray(doc)) {
    unresolved.push({ code: "invalid-register", source: null, detail: `${source.relativePath} is not a register object` });
    return [];
  }
  const entries = (doc as { entries?: unknown }).entries;
  if (entries !== undefined && (entries === null || typeof entries !== "object" || Array.isArray(entries))) {
    unresolved.push({ code: "invalid-register", source: null, detail: `${source.relativePath} entries must be an object keyed by plan id` });
    return [];
  }
  const buckets: BucketRows[] = [];
  for (const bucket of Object.keys(entries as Record<string, unknown>).sort()) {
    const value = (entries as Record<string, unknown>)[bucket];
    if (!Array.isArray(value)) {
      unresolved.push({
        code: "invalid-register",
        source: null,
        detail: `${source.relativePath} entries[${JSON.stringify(bucket)}] must be an array of residual entries`,
      });
      continue;
    }
    const rows: BucketRows["rows"] = [];
    const seen = new Set<string>();
    let refused = false;
    for (const raw of value) {
      if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
        unresolved.push({
          code: "invalid-register",
          source: null,
          detail: `${source.relativePath} entries[${JSON.stringify(bucket)}] holds a non-object entry`,
        });
        refused = true;
        continue;
      }
      const entry = raw as Record<string, unknown>;
      const entryId = typeof entry.id === "string" ? entry.id : "";
      if (entryId === "") {
        unresolved.push({
          code: "missing-field",
          source: { registerPath: source.relativePath, project: source.project, bucket, entryId: "" },
          detail: `${source.relativePath} entries[${JSON.stringify(bucket)}] holds an entry without a string id`,
        });
        refused = true;
        continue;
      }
      if (seen.has(entryId)) {
        throw new StoreMigrationError(
          "store.migration-duplicate-entry",
          `${source.relativePath} bucket ${JSON.stringify(bucket)} holds duplicate entry id ${JSON.stringify(entryId)}; ` +
            "the source must be repaired before a manifest can be planned",
        );
      }
      seen.add(entryId);
      rows.push({ entryId, entry });
    }
    if (!refused) buckets.push({ bucket, rows });
  }
  return buckets;
}

/**
 * Classify one source row against the declared vocabulary (§3). A row whose
 * lifecycle/severity the vocabulary does not define — or whose required
 * finding evidence is missing beyond the history-only fields — becomes an
 * UNRESOLVED mapping that blocks apply; nothing is synthesized. A row whose
 * ONLY absent required evidence is `tracking`/`target` classifies as
 * reviewed HISTORY (plan QC fix wave FW-2).
 */
/** The legacy required finding fields (status.ts `RESIDUAL_REQUIRED_FIELDS` vocabulary). */
const LEGACY_REQUIRED_FIELDS = [
  "id",
  "title",
  "severity",
  "source",
  "scope",
  "decision",
  "owner",
  "target",
  "tracking",
] as const;

/**
 * The required fields whose ABSENCE the reviewed 2026-09-19 disposition maps
 * to history-only instead of an unresolved blocking row: a row carrying
 * everything but `tracking`/`target` cannot become an actionable issue, and
 * the missing evidence is never synthesized (§3), so the row migrates as
 * reviewed history — verbatim fields, retained vocabulary mapping, no issue.
 * Absence of ANY other required field stays unresolved and blocks apply.
 */
const HISTORY_ONLY_ABSENT_FIELDS: readonly string[] = ["tracking", "target"];

type EntryClassification =
  | { classification: "issue"; disposition: Disposition; severity: Severity }
  | { classification: "history"; disposition: Disposition; severity: Severity; rationale: string };

function classifyEntry(
  source: MigrationSourceIdentity,
  entry: Record<string, unknown>,
  vocabulary: MigrationVocabulary,
  unresolved: MigrationUnknown[],
): EntryClassification | null {
  // Required finding evidence is checked for PRESENCE, not with the new-entry
  // validator: legal legacy labels such as `wont-fix` and `warning` never
  // satisfy the new-entry enum and must map through the reviewed vocabulary,
  // not refuse the preview (§3).
  const missing = LEGACY_REQUIRED_FIELDS.filter((field) => {
    const value = entry[field];
    return typeof value !== "string" || value.trim() === "";
  });
  const historyOnly = missing.length > 0 && missing.every((field) => HISTORY_ONLY_ABSENT_FIELDS.includes(field));
  if (missing.length > 0 && !historyOnly) {
    unresolved.push({
      code: "missing-field",
      source,
      detail: `entry ${JSON.stringify(source.entryId)} is missing required finding evidence: ${missing.map((field) => JSON.stringify(field)).join(", ")}`,
    });
    return null;
  }
  // jq semantics: an absent (or null/false) lifecycle is open (isOpenResidual).
  const effectiveLifecycle = isOpenResidual(entry) ? "open" : String(entry.lifecycle);
  const disposition = vocabulary.lifecycle[effectiveLifecycle];
  if (disposition === undefined) {
    unresolved.push({
      code: "unknown-lifecycle",
      source,
      detail: `entry ${JSON.stringify(source.entryId)} carries lifecycle ${JSON.stringify(String(entry.lifecycle))}, which the reviewed vocabulary does not define; a per-row decision is required`,
    });
    return null;
  }
  const normalized = normalizeSeverity(entry.severity);
  const severity = typeof normalized === "string" ? vocabulary.severity[normalized] : undefined;
  if (severity === undefined) {
    unresolved.push({
      code: "unknown-severity",
      source,
      detail: `entry ${JSON.stringify(source.entryId)} carries severity ${JSON.stringify(entry.severity)}, which the reviewed vocabulary does not define; a per-row decision is required`,
    });
    return null;
  }
  if (historyOnly) {
    // Reviewed disposition (2026-09-19, plan QC fix wave FW-2): the row is
    // imported as history only — every original field stays verbatim in
    // `legacyJson`, the lifecycle mapping is retained (a legacy `wont-fix`
    // stays mapped to `waived`, never relabelled `resolved`), no issue is
    // allocated and no missing evidence is synthesized (§3).
    return {
      classification: "history",
      disposition,
      severity,
      rationale:
        `entry is missing required finding evidence: ${missing.map((field) => JSON.stringify(field)).join(", ")} \u2014 ` +
        "the reviewed disposition imports this row as history only: verbatim fields and lifecycle mapping retained, " +
        "no issue allocated, nothing synthesized (issue contract \u00a73)",
    };
  }
  return { classification: "issue", disposition, severity };
}

/**
 * `planStoreMigration(context)` -- the read-only migration planner (§7):
 * enumerate every legacy register through the configured project resolver,
 * classify every row, embed the P2 catalog dry-run inventory, and return the
 * reviewable manifest with byte digests, a source-set digest and retirement
 * sections. Creates no database and writes nothing. A duplicate entry id
 * within one bucket refuses the preview; unresolved mappings and catalog
 * conflicts surface in the manifest and block apply.
 */
export async function planStoreMigration(context: StoreContext): Promise<MigrationManifest> {
  const unresolved: MigrationUnknown[] = [];
  const sources: MigrationSourceFile[] = [];
  const rows: { source: MigrationSourceIdentity; entry: Record<string, unknown> }[] = [];

  for (const source of registerSources(context)) {
    const bytes = readFileSync(source.absolutePath);
    const buckets = parseRegister(bytes.toString("utf8"), source, unresolved);
    let openCount = 0;
    let closedCount = 0;
    for (const { bucket, rows: entries } of buckets) {
      for (const { entryId, entry } of entries) {
        if (isOpenResidual(entry)) openCount += 1;
        else closedCount += 1;
        rows.push({ source: { registerPath: source.relativePath, project: source.project, bucket, entryId }, entry });
      }
    }
    sources.push({
      project: source.project,
      relativePath: source.relativePath,
      sha256: sha256Bytes(bytes),
      bytes: bytes.length,
      entryCount: openCount + closedCount,
      openCount,
      closedCount,
    });
  }

  // Deterministic first-allocation order (§3): project / path / bucket / entry id.
  rows.sort(
    (a, b) =>
      a.source.project.localeCompare(b.source.project) ||
      a.source.registerPath.localeCompare(b.source.registerPath) ||
      a.source.bucket.localeCompare(b.source.bucket) ||
      a.source.entryId.localeCompare(b.source.entryId),
  );

  const mappings: MigrationEntryMapping[] = [];
  for (const [index, row] of rows.entries()) {
    const classified = classifyEntry(row.source, row.entry, MIGRATION_VOCABULARY, unresolved);
    if (classified === null) continue;
    mappings.push({
      source: row.source,
      classification: classified.classification,
      rationale: classified.classification === "issue" ? null : classified.rationale,
      disposition: classified.disposition,
      severity: classified.severity,
      kind: MIGRATION_VOCABULARY.kind,
      // Only an issue-classified row proposes an issue id; the deterministic
      // §3 sort order keeps existing proposals stable across re-previews.
      proposedIssueId: classified.classification === "issue" ? `I-${String(index + 1).padStart(6, "0")}` : "",
      legacy: {
        lifecycle: typeof row.entry.lifecycle === "string" ? row.entry.lifecycle : null,
        decision: typeof row.entry.decision === "string" ? row.entry.decision : null,
        severity: typeof row.entry.severity === "string" ? row.entry.severity : null,
        closedAt: typeof row.entry.closed_at === "string" ? row.entry.closed_at : null,
      },
      legacyJson: JSON.stringify(row.entry),
    });
  }

  // The catalog half of the manifest is the P2 dry-run inventory, verbatim and
  // still read-only: conflicts block apply, no source is silently preferred.
  const catalog = await discoverCatalog(context);

  const sourceSetDigest = sha256Bytes(
    Buffer.from(
      sources
        .map((source) => `${source.relativePath}\u0000${source.sha256}\n`)
        .sort()
        .join(""),
      "utf8",
    ),
  );

  return {
    version: MIGRATION_MANIFEST_VERSION,
    controlRoot: context.harnessDir,
    sources,
    sourceSetDigest,
    mappings,
    unresolved,
    vocabulary: MIGRATION_VOCABULARY,
    retirement: {
      registers: sources.map((source) => ({ project: source.project, relativePath: source.relativePath, sha256: source.sha256 })),
      indexSections: catalog.retirementSections,
    },
    catalog,
    blocksApply: unresolved.length > 0 || catalog.conflicts.length > 0,
  };
}

// ---------------------------------------------------------------------------
// Staged apply (§7)
// ---------------------------------------------------------------------------

/** The stable legacy source tuple key used for ID mapping and reconciliation. */
function tupleKeyOf(source: MigrationSourceIdentity): string {
  return [source.registerPath, source.project, source.bucket, source.entryId].join("\u0000");
}

function migrationSourceIdentity(tuple: string, project: string, bucket: string, entryId: string): string {
  return `${tuple}|${project}|${bucket}|${entryId}`;
}

function canonicalManifestJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalManifestJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalManifestJson(record[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/** Canonical hash of a manifest: every field a reviewer saw, without the derived `blocksApply`. */
export function migrationManifestHash(manifest: MigrationManifest): string {
  const { blocksApply: _blocksApply, ...rest } = manifest;
  return sha256Bytes(Buffer.from(canonicalManifestJson(rest), "utf8"));
}

/** One persistent source→issue ID assignment recorded in the receipt (§3/§7). */
export type MigrationIdMapping = {
  source: MigrationSourceIdentity;
  issueId: string;
};

/** The receipt of a completed staged apply (§7, recorded as a lane row). */
export type MigrationReceipt = {
  manifestHash: string;
  phase: "applied";
  /** True when an identical manifest replayed the recorded receipt without writes. */
  replayed: boolean;
  /** The persistent legacy-source-tuple → issue ID mapping (issue-classified rows only). */
  issueIds: MigrationIdMapping[];
  /** History/excluded rows carried verbatim on the receipt WITHOUT an allocated issue (§3, FW-2). */
  historyRows: MigrationHistoryRow[];
  counts: {
    issues: number;
    open: number;
    closed: number;
    /** Rows persisted as reviewed history (no issue allocated, FW-2). */
    history: number;
    /** Rows explicitly excluded with rationale (no issue allocated, FW-2). */
    excluded: number;
    catalogEntities: number;
    catalogLinks: number;
    /** Rows created/updated by THIS apply (0 on a replay). */
    created: number;
    updated: number;
    storeRevision: number;
  };
  storeRevision: number;
  /** Whether the frozen catalog delta has landed in the execution store. */
  catalogApplied: boolean;
  appliedAt: string;
};

/**
 * The three phases one reviewed import records, each as its OWN standalone
 * `collaboration_operations` row. The lane schema is a closed v1 inventory, so
 * the receipt ledger is the lane's existing operation ledger rather than a new
 * migration table.
 */
export type MigrationPhase = "applied" | "activated" | "retired";

/** The lane operation id of one phase of one reviewed import. */
export function migrationPhaseOperationId(phase: MigrationPhase, manifestHash: string): string {
  return `migration:${phase}:${manifestHash}`;
}

let migrationMarkerGapForTest: ((manifest: MigrationManifest, manifestHash: string) => void) | undefined;
/**
 * Test-only seam: runs after the read-only preflight and before the lane
 * transaction, so a case can publish the applied marker another caller would
 * have written in that window.
 */
export function setStoreMigrationMarkerGapForTest(
  callback: ((manifest: MigrationManifest, manifestHash: string) => void) | undefined,
): void {
  migrationMarkerGapForTest = callback;
}

/** One recorded phase row; `rowid` is its commit order in the lane. */
export type MigrationPhaseRow = { resultJson: string; committedAt: string; rowid: number };

const PHASE_ROW_COLUMNS = "result_json, committed_at, rowid";

function phaseRowOf(row: unknown): MigrationPhaseRow | undefined {
  if (row === undefined) return undefined;
  if (row === null || typeof row !== "object") {
    throw new StoreError("store.corrupt", "a collaboration operation row is not readable; the migration receipt cannot be trusted");
  }
  if (!("result_json" in row) || !("committed_at" in row) || !("rowid" in row)) {
    throw new StoreError("store.corrupt", "a collaboration operation row is missing its receipt columns");
  }
  const { result_json: resultJson, committed_at: committedAt, rowid } = row;
  if (typeof resultJson !== "string" || typeof committedAt !== "string" || typeof rowid !== "number") {
    throw new StoreError("store.corrupt", "a collaboration operation row carries a malformed receipt; the migration receipt cannot be trusted");
  }
  return { resultJson, committedAt, rowid };
}

/** The recorded `phase` row of one reviewed import, addressed by its manifest hash. */
export function readMigrationPhaseRow(db: StoreDb, phase: MigrationPhase, manifestHash: string): MigrationPhaseRow | undefined {
  return phaseRowOf(
    db.prepare(`select ${PHASE_ROW_COLUMNS} from collaboration_operations where operation_id = ?`)
      .get(migrationPhaseOperationId(phase, manifestHash)),
  );
}

/** Every recorded row of one phase, in the order the lane committed them. */
export function readMigrationPhaseRows(db: StoreDb, phase: MigrationPhase): MigrationPhaseRow[] {
  const rows = db
    .prepare(`select ${PHASE_ROW_COLUMNS} from collaboration_operations where operation_id like ? order by rowid`)
    .all(`migration:${phase}:%`);
  return rows.map((row) => phaseRowOf(row)!);
}

/**
 * Record one phase row inside the caller's lane transaction. The lane's unique
 * operation index is the whole replay guard: an operation id that already
 * exists — this import's own replay, or an unrelated operation that happens to
 * carry a `migration:*` id — is refused by name instead of being adopted.
 */
export function insertMigrationPhaseRow(db: StoreDb, phase: MigrationPhase, manifestHash: string, result: unknown, at: string): void {
  const operationId = migrationPhaseOperationId(phase, manifestHash);
  const occupied = db.prepare("select key_space from collaboration_operations where operation_id = ?").get(operationId);
  if (occupied !== undefined) {
    const keySpace = occupied !== null && typeof occupied === "object" && "key_space" in occupied ? String(occupied.key_space) : "unknown";
    throw new StoreMigrationError(
      "store.migration-manifest-invalid",
      `the collaboration lane already records the operation id ${operationId} (${keySpace} key space); ` +
        `refusing to adopt another operation's ${phase} receipt. Nothing was written.`,
    );
  }
  db.prepare(
    "insert into collaboration_operations(key_space, operation_id, request_hash, result_json, committed_at) " +
      "values ('standalone', ?, ?, ?, ?)",
  ).run(operationId, manifestHash, JSON.stringify(result), at);
}

/** The stored document of one applied phase: the manifest, the mapping and the counts. */
export type StoredApply = {
  manifest: MigrationManifest;
  mapping: MigrationMappingWithId[];
  counts: MigrationReceipt["counts"];
  /** The reviewed catalog delta frozen at preflight; absent on pre-unification rows. */
  catalogDelta?: FrozenCatalogDelta | null;
  /** Whether step 3 (or the activation deferral) already applied it. */
  catalogApplied?: boolean;
};

/** The receipt projection of one recorded applied phase. */
export function receiptOfStoredApply(stored: StoredApply, manifestHash: string, committedAt: string, replayed: boolean): MigrationReceipt {
  const storedMapping = stored.mapping;
  const counts = stored.counts;
  return {
    manifestHash,
    phase: "applied",
    replayed,
    issueIds: storedMapping
      .filter((entry) => entry.issueId !== "")
      .map((entry) => ({ source: entry.source, issueId: entry.issueId })),
    historyRows: storedMapping
      .filter(
        (entry): entry is MigrationMappingWithId & { classification: "history" | "excluded" } =>
          entry.issueId === "" && (entry.classification === "history" || entry.classification === "excluded"),
      )
      .map((entry) => ({
        source: entry.source,
        classification: entry.classification,
        rationale: entry.rationale ?? "",
        legacyJson: entry.legacyJson,
      })),
    // Pre-FW-2 receipts carry neither field in the stored counts JSON.
    counts: {
      issues: counts.issues,
      open: counts.open,
      closed: counts.closed,
      history: counts.history ?? 0,
      excluded: counts.excluded ?? 0,
      catalogEntities: counts.catalogEntities,
      catalogLinks: counts.catalogLinks,
      // A replay reports no work: the recorded counts describe the first apply.
      // see docs/specs/architecture/collaboration-authority.md
      created: replayed ? 0 : (counts.created ?? 0),
      updated: replayed ? 0 : (counts.updated ?? 0),
      storeRevision: counts.storeRevision,
    },
    storeRevision: counts.storeRevision,
    catalogApplied: stored.catalogApplied ?? true,
    appliedAt: committedAt,
  };
}

/**
 * Re-enumerate the legacy registers and compare the source PATH SET against
 * the reviewed manifest (§7). Added or missing registers refuse
 * `store.migration-source-changed` before the database is opened — no writes.
 * The recorded byte digests are provenance and are never re-compared: a
 * register whose bytes changed since review is described by the manifest, not
 * refused.
 */
async function assertSourcesUnchanged(context: StoreContext, manifest: MigrationManifest): Promise<void> {
  const current = registerSources(context);
  const currentPaths = current.map((source) => source.relativePath).sort();
  const manifestPaths = manifest.sources.map((source) => source.relativePath).sort();
  if (currentPaths.length !== manifestPaths.length || currentPaths.some((path, index) => path !== manifestPaths[index])) {
    throw new StoreMigrationError(
      "store.migration-source-changed",
      `the legacy register set changed since the manifest was reviewed ` +
        `(manifest: ${manifestPaths.length} registers, current: ${currentPaths.length}); ` +
        "re-run the preview and have the new manifest reviewed. Nothing was written.",
    );
  }
}

function readCounter(db: StoreDb): number {
  const row = db.prepare("select next_value from issue_counter where id = 1").get();
  if (row === null || typeof row !== "object" || !("next_value" in row) || typeof row.next_value !== "number") {
    throw new StoreError("store.corrupt", "issue_counter is missing; the store cannot allocate issue IDs");
  }
  return row.next_value;
}

function countOf(db: StoreDb, sql: string): number {
  const row = db.prepare(sql).get();
  if (row === null || typeof row !== "object" || !("n" in row) || typeof row.n !== "number") {
    throw new StoreError("store.corrupt", `the collaboration lane could not be counted (${sql})`);
  }
  return row.n;
}

function readLaneRevision(db: StoreDb): number {
  const row = db.prepare("select revision from collaboration_meta where id = 1").get();
  if (row === null || typeof row !== "object" || !("revision" in row) || typeof row.revision !== "number") {
    throw new StoreError("store.corrupt", "collaboration_meta is missing; the staged lane revision cannot be read");
  }
  return row.revision;
}

async function assertNotCombinedSource(context: StoreContext): Promise<void> {
  if (!existsSync(storeDbPath(context))) return;
  const handle = await openStore(context, "read");
  try {
    const fence = readCollaborationFence(handle.db);
    if (fence !== null) {
      throw new StoreError(
        "collaboration.cutover-conflict",
        `This combined store was already cut over (manifest ${fence.manifestId}, fenced at ${fence.fencedAt}), so a ` +
          `file-era register import cannot write collaboration rows into it. The pre-cutover rows remain readable in ` +
          `the verified image at ${fence.backupPath}. Nothing was written.`,
      );
    }
    const held = heldCollaborationSourceTables(handle.db);
    if (held.length > 0) {
      throw new StoreError(
        "collaboration.cutover-required",
        `This store still owns collaboration rows (${held.join(", ")}), so it is a combined source: a file-era ` +
          `register import would create a second collaboration authority beside it. Nothing was written.`,
      );
    }
  } finally {
    handle.close();
  }
}

function allocateIssueId(db: StoreDb): string {
  const next = readCounter(db);
  db.prepare("update issue_counter set next_value = next_value + 1 where id = 1").run();
  return `I-${String(next).padStart(6, "0")}`;
}

type ImportRow = {
  mapping: MigrationEntryMapping;
  tuple: string;
  entry: Record<string, unknown>;
};

function parseImportRow(mapping: MigrationEntryMapping): ImportRow {
  return { mapping, tuple: tupleKeyOf(mapping.source), entry: JSON.parse(mapping.legacyJson) as Record<string, unknown> };
}

/** Mapping plus the effective issue id assigned at apply time. */
type MigrationMappingWithId = MigrationEntryMapping & { issueId: string };

function verbatimString(entry: Record<string, unknown>, ...keys: string[]): string {
  for (const key of keys) {
    const value = entry[key];
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return "";
}

/**
 * Insert one migrated issue with its capture occurrence, migration
 * provenance and (for a closed row) the single imported terminal transition
 * (§3). Every original field travels losslessly in `provenance.legacy_json`;
 * timestamps keep their original lexeme or stay NULL — nothing is
 * synthesized.
 */
function insertMigratedIssue(db: StoreDb, row: ImportRow, issueId: string, at: string): "created" | "reused" {
  const existing = db.prepare("select id from issues where id = ?").get(issueId) as { id?: string } | undefined;
  if (existing) return "reused"; // reconciliation: the tuple already owns this id
  const { mapping, entry } = row;
  const source = mapping.source;
  const identity = migrationSourceIdentity("legacy", source.project, source.bucket, source.entryId);
  const identityKey = computeIdentityKey(source.project, identity, "legacy-register", mapping.legacy.decision ?? "open");
  const registeredAt = typeof entry.registered_at === "string" && entry.registered_at.trim() !== "" ? entry.registered_at : null;
  const closed = mapping.disposition !== "open";
  const closedAt = closed ? mapping.legacy.closedAt : null;
  const closureNote = typeof entry.closure_note === "string" && entry.closure_note.trim() !== "" ? entry.closure_note : null;
  // impact/acceptance are NOT NULL columns; they carry the ORIGINAL verbatim
  // fields (impact/scope and acceptance/decision) — never synthesized text.
  const impact = verbatimString(entry, "impact", "scope");
  const acceptance = verbatimString(entry, "acceptance", "decision");
  db.prepare(
    "insert into issues(id, project_id, title, kind, severity, disposition, impact, acceptance, owner, registered_at, closed_at, closure_note, created_at, updated_at, revision, identity_key, issue_ref) " +
      "values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)",
  ).run(
    issueId,
    source.project,
    verbatimString(entry, "title"),
    mapping.kind,
    mapping.severity,
    mapping.disposition,
    impact,
    acceptance,
    typeof entry.owner === "string" && entry.owner.trim() !== "" ? entry.owner : null,
    registeredAt,
    closedAt,
    closureNote,
    at,
    at,
    identityKey,
    mintIssueRef(),
  );
  // One imported capture occurrence per row (§3).
  db.prepare(
    "insert into occurrences(issue_id, occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, location, observed_behavior, evidence_json, discovered_at, recorded_at, imported) " +
      "values (?, ?, 'legacy-register', ?, 'legacy-register', ?, ?, ?, ?, NULL, ?, 1)",
  ).run(
    issueId,
    `migration:${identity}`,
    identity,
    mapping.legacy.decision ?? "open",
    source.registerPath,
    verbatimString(entry, "title"),
    mapping.legacyJson,
    at,
  );
  // Typed migration provenance with the full lossless record.
  db.prepare(
    "insert into provenance(issue_id, kind, target, source_hash, origin, legacy_project, legacy_bucket, legacy_entry_id, legacy_json, imported_at) " +
      "values (?, 'migration', ?, ?, 'unscoped', ?, ?, ?, ?, ?)",
  ).run(issueId, source.registerPath, createHash("sha256").update(mapping.legacyJson, "utf8").digest("hex"), source.project, source.bucket, source.entryId, mapping.legacyJson, at);
  // A closed row also carries its single imported terminal transition (§3).
  if (closed) {
    insertImportedTerminalTransition(db, issueId, mapping.disposition, closedAt, mapping.legacyJson, at);
  }
  return "created";
}

/** The single imported terminal transition of a closed migrated row (§3). */
function insertImportedTerminalTransition(
  db: StoreDb,
  issueId: string,
  disposition: Disposition,
  closedAt: string | null,
  legacyJson: string,
  at: string,
): void {
  db.prepare(
    "insert into issue_transitions(issue_id, from_disposition, to_disposition, actor, occurred_at, recorded_at, reason, evidence_json, imported, issue_revision) " +
      "values (?, 'open', ?, NULL, ?, ?, 'legacy import (reviewed manifest)', ?, 1, 1)",
  ).run(issueId, disposition, closedAt, at, legacyJson);
}

/** Migration-owned columns reconciled when a re-reviewed manifest changes a row. */
function reconcileMigratedIssue(db: StoreDb, row: ImportRow, issueId: string, at: string): void {
  const { mapping, entry } = row;
  const closed = mapping.disposition !== "open";
  const prior = db.prepare("select disposition from issues where id = ?").get(issueId) as
    | { disposition?: string }
    | undefined;
  db.prepare(
    "update issues set title = ?, severity = ?, disposition = ?, closed_at = ?, closure_note = ?, updated_at = ? where id = ?",
  ).run(
    verbatimString(entry, "title"),
    mapping.severity,
    mapping.disposition,
    closed ? mapping.legacy.closedAt : null,
    typeof entry.closure_note === "string" && entry.closure_note.trim() !== "" ? entry.closure_note : null,
    at,
    issueId,
  );
  // The occurrence's lossless evidence follows the reconciled record.
  db.prepare("update occurrences set evidence_json = ?, observed_behavior = ? where occurrence_key = ?").run(
    mapping.legacyJson,
    verbatimString(entry, "title"),
    `migration:${migrationSourceIdentity("legacy", mapping.source.project, mapping.source.bucket, mapping.source.entryId)}`,
  );
  db.prepare("update provenance set legacy_json = ? where issue_id = ? and kind = 'migration'").run(mapping.legacyJson, issueId);
  // The §3 row invariant holds in BOTH directions: a row that reconciles to
  // closed gains its single imported terminal transition; a row that
  // reconciles back to open loses the stale one.
  const priorClosed = prior?.disposition !== undefined && prior.disposition !== "open";
  if (closed && !priorClosed) {
    insertImportedTerminalTransition(db, issueId, mapping.disposition, mapping.legacy.closedAt, mapping.legacyJson, at);
  } else if (!closed && priorClosed) {
    db.prepare("delete from issue_transitions where issue_id = ? and imported = 1").run(issueId);
  }
}

type EntityResolution = { kind: string; id: string; created: boolean };

/**
 * Apply the reviewed catalog proposals inside the caller's transaction with
 * the same identity/location semantics as `registerCatalogEntity` (§2): the
 * composite `(kind, id)` is the identity, an existing identity at the same
 * location is a no-op, and a proposal whose location is already owned
 * attaches to that row instead of minting a duplicate.
 */
function applyCatalogEntities(db: StoreDb, plan: CatalogImportPlan, at: string): { entities: EntityResolution[]; createdEntities: number; createdLinks: number } {
  const effective = new Map<string, EntityResolution>();
  let createdEntities = 0;
  for (const proposal of plan.entities) {
    const existing = db.prepare("select id, root_kind, relative_path from catalog_entities where kind = ? and id = ?").get(
      proposal.kind,
      proposal.id,
    ) as { id: string; root_kind: string; relative_path: string } | undefined;
    if (existing) {
      if (existing.root_kind !== proposal.rootKind || existing.relative_path !== proposal.relativePath) {
        throw new StoreMigrationError(
          "store.migration-manifest-invalid",
          `catalog proposal ${proposal.kind}:${proposal.id} is already registered at ${existing.root_kind}/${existing.relative_path}, ` +
            `not ${proposal.rootKind}/${proposal.relativePath}; resolve the conflict in review. Nothing was written.`,
        );
      }
      effective.set(`${proposal.kind}\u0000${proposal.id}`, { kind: proposal.kind, id: existing.id, created: false });
      continue;
    }
    const located = db
      .prepare("select id from catalog_entities where kind = ? and root_kind = ? and relative_path = ?")
      .get(proposal.kind, proposal.rootKind, proposal.relativePath) as { id: string } | undefined;
    if (located) {
      effective.set(`${proposal.kind}\u0000${proposal.id}`, { kind: proposal.kind, id: located.id, created: false });
      continue;
    }
    db.prepare(
      "insert into catalog_entities(kind, id, title, description, root_kind, relative_path, document_kind, lifecycle, revision, registered_at, updated_at, source_hash) " +
        "values (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)",
    ).run(
      proposal.kind,
      proposal.id,
      proposal.title,
      proposal.description,
      proposal.rootKind,
      proposal.relativePath,
      proposal.documentKind,
      proposal.lifecycle,
      at,
      at,
      proposal.sourceHash,
    );
    createdEntities += 1;
    effective.set(`${proposal.kind}\u0000${proposal.id}`, { kind: proposal.kind, id: proposal.id, created: true });
  }
  let createdLinks = 0;
  for (const link of plan.links) {
    const from = effective.get(`${link.from.kind}\u0000${link.from.id}`) ?? { kind: link.from.kind, id: link.from.id, created: false };
    const to = effective.get(`${link.to.kind}\u0000${link.to.id}`) ?? { kind: link.to.kind, id: link.to.id, created: false };
    const present = db
      .prepare("select count(*) as n from catalog_links where from_kind = ? and from_id = ? and relation = ? and to_kind = ? and to_id = ?")
      .get(from.kind, from.id, link.relation, to.kind, to.id) as { n: number };
    if (present.n > 0) continue;
    db.prepare(
      "insert into catalog_links(from_kind, from_id, relation, to_kind, to_id, ordinal) values (?, ?, ?, ?, ?, ?)",
    ).run(from.kind, from.id, link.relation, to.kind, to.id, link.ordinal);
    createdLinks += 1;
  }
  return { entities: [...effective.values()], createdEntities, createdLinks };
}

/** The reviewed catalog proposals, resolved against the execution catalog at preflight. */
export type FrozenCatalogDelta = Readonly<{
  entities: ReadonlyArray<{
    kind: string;
    id: string;
    title: string;
    description: string | null;
    rootKind: string;
    relativePath: string;
    documentKind: string | null;
    lifecycle: string;
    sourceHash: string | null;
  }>;
  links: ReadonlyArray<{
    fromKind: string;
    fromId: string;
    relation: string;
    toKind: string;
    toId: string;
    ordinal: number | null;
  }>;
}>;

/**
 * Resolve the reviewed catalog proposals against the execution catalog WITHOUT
 * writing. A (kind,id) already registered at another location is a
 * `catalog.duplicate`; the effective id of a proposal whose location is owned by
 * another id is that owner's id (the same attachment `registerCatalogEntity`
 * uses). Links resolve through the same effective ids.
 */
function freezeCatalogDelta(db: StoreDb, plan: CatalogImportPlan): {
  delta: FrozenCatalogDelta;
  createdEntities: number;
  createdLinks: number;
} {
  const effective = new Map<string, string>();
  const entities: Array<FrozenCatalogDelta["entities"][number]> = [];
  let createdEntities = 0;
  for (const proposal of plan.entities) {
    // Project identity is collaboration state (the lane's `projects` table);
    // the execution catalog is closed to iteration/plan/document.
    // see docs/specs/architecture/collaboration-authority.md
    if (proposal.kind === "project") continue;
    const key = `${proposal.kind}\u0000${proposal.id}`;
    const byId = db
      .prepare("select id, root_kind, relative_path from catalog_entities where kind = ? and id = ?")
      .get(proposal.kind, proposal.id) as { id: string; root_kind: string; relative_path: string } | undefined;
    if (byId !== undefined) {
      if (byId.root_kind !== proposal.rootKind || byId.relative_path !== proposal.relativePath) {
        throw new StoreError(
          "catalog.duplicate",
          `catalog proposal ${proposal.kind}:${proposal.id} is already registered at ${byId.root_kind}/${byId.relative_path}, ` +
            `not ${proposal.rootKind}/${proposal.relativePath}; resolve the conflict in review. Nothing was written.`,
        );
      }
      effective.set(key, proposal.id);
      continue;
    }
    const byLocation = db
      .prepare("select id from catalog_entities where kind = ? and root_kind = ? and relative_path = ?")
      .get(proposal.kind, proposal.rootKind, proposal.relativePath) as { id: string } | undefined;
    const id = byLocation?.id ?? proposal.id;
    if (byLocation === undefined) createdEntities += 1;
    effective.set(key, id);
    entities.push({
      kind: proposal.kind,
      id,
      title: proposal.title,
      description: proposal.description,
      rootKind: proposal.rootKind,
      relativePath: proposal.relativePath,
      documentKind: proposal.documentKind,
      lifecycle: proposal.lifecycle,
      sourceHash: proposal.sourceHash,
    });
  }
  const links: Array<FrozenCatalogDelta["links"][number]> = [];
  let createdLinks = 0;
  for (const link of plan.links) {
    const fromId = effective.get(`${link.from.kind}\u0000${link.from.id}`) ?? link.from.id;
    const toId = effective.get(`${link.to.kind}\u0000${link.to.id}`) ?? link.to.id;
    const present = db
      .prepare(
        "select count(*) as n from catalog_links where from_kind = ? and from_id = ? and relation = ? and to_kind = ? and to_id = ?",
      )
      .get(link.from.kind, fromId, link.relation, link.to.kind, toId) as { n: number };
    if (present.n === 0) createdLinks += 1;
    links.push({
      fromKind: link.from.kind,
      fromId,
      relation: link.relation,
      toKind: link.to.kind,
      toId,
      ordinal: link.ordinal,
    });
  }
  return { delta: { entities, links }, createdEntities, createdLinks };
}

const MIGRATION_JOURNAL_PREFIX = "migration:";

/** Refuse a delta whose identity/location no longer matches the execution catalog. */
function assertDeltaUnclaimed(db: StoreDb, delta: FrozenCatalogDelta): void {
  for (const entity of delta.entities) {
    if (entity.kind === "project") {
      throw new CatalogError(
        "catalog.invalid-entity",
        `The recorded catalog work carries project ${entity.id} as a document-catalog entity; the execution catalog holds ` +
          `iteration, plan and document rows only, and project identity is collaboration state. Re-plan the manifest with ` +
          `this release (project rows are not carried), then re-run. Nothing was written.`,
        {
          kind: "project",
          id: entity.id,
          recovery: `mstar project register --project ${entity.id} --title <title> --operation <id> --expect-store <n>`,
        },
      );
    }
    const byId = db
      .prepare("select id, root_kind, relative_path from catalog_entities where kind = ? and id = ?")
      .get(entity.kind, entity.id) as { id: string; root_kind: string; relative_path: string } | undefined;
    if (byId !== undefined) {
      if (byId.root_kind !== entity.rootKind || byId.relative_path !== entity.relativePath) {
        throw new StoreError(
          "catalog.duplicate",
          `the recorded catalog work expects ${entity.kind}:${entity.id} at ${entity.rootKind}/${entity.relativePath}, but the ` +
            `execution catalog holds it at ${byId.root_kind}/${byId.relative_path}; resolve the competing claim, then re-run. Nothing was written.`,
        );
      }
      continue;
    }
    const byLocation = db
      .prepare("select id from catalog_entities where kind = ? and root_kind = ? and relative_path = ?")
      .get(entity.kind, entity.rootKind, entity.relativePath) as { id: string } | undefined;
    if (byLocation !== undefined && byLocation.id !== entity.id) {
      throw new StoreError(
        "catalog.duplicate",
        `the recorded catalog work expects ${entity.kind}:${entity.id} at ${entity.rootKind}/${entity.relativePath}, but ` +
          `${entity.kind}:${byLocation.id} already owns that location; resolve the intervening claim, then re-run. Nothing was written.`,
      );
    }
  }
}

/** Read-only conflict probe for a recorded or newly frozen delta. */
function applyFrozenDeltaDryRun(
  db: StoreDb,
  delta: FrozenCatalogDelta,
  manifestHash: string,
): "ok" | "replayed" | "conflict" {
  try {
    assertDeltaUnclaimed(db, delta);
  } catch (error) {
    if (error instanceof StoreError && error.code === "catalog.duplicate") return "conflict";
    throw error;
  }
  if (db.prepare("select 1 as hit from catalog_operations where operation_id = ?").get(`${MIGRATION_JOURNAL_PREFIX}${manifestHash}`) !== undefined) {
    return "replayed";
  }
  return "ok";
}

/** Apply one frozen delta to the execution store; the journal row is the replay proof. */
function applyFrozenDelta(db: StoreDb, delta: FrozenCatalogDelta, manifestHash: string, at: string): "applied" | "replayed" {
  const operationId = `${MIGRATION_JOURNAL_PREFIX}${manifestHash}`;
  // The recorded work is validated even on a replay: an intervening claim that
  // moved or took its identity/location refuses before the journal is trusted.
  assertDeltaUnclaimed(db, delta);
  if (db.prepare("select 1 as hit from catalog_operations where operation_id = ?").get(operationId) !== undefined) {
    return "replayed";
  }
  let created = 0;
  for (const entity of delta.entities) {
    const byId = db
      .prepare("select id, root_kind, relative_path from catalog_entities where kind = ? and id = ?")
      .get(entity.kind, entity.id) as { id: string; root_kind: string; relative_path: string } | undefined;
    if (byId !== undefined) {
      if (byId.root_kind !== entity.rootKind || byId.relative_path !== entity.relativePath) {
        throw new StoreError(
          "catalog.duplicate",
          `the recorded catalog work expects ${entity.kind}:${entity.id} at ${entity.rootKind}/${entity.relativePath}, but the ` +
            `execution catalog holds it at ${byId.root_kind}/${byId.relative_path}; resolve the competing claim, then re-run. Nothing was written.`,
        );
      }
      continue;
    }
    const byLocation = db
      .prepare("select id from catalog_entities where kind = ? and root_kind = ? and relative_path = ?")
      .get(entity.kind, entity.rootKind, entity.relativePath) as { id: string } | undefined;
    if (byLocation !== undefined && byLocation.id !== entity.id) {
      throw new StoreError(
        "catalog.duplicate",
        `the recorded catalog work expects ${entity.kind}:${entity.id} at ${entity.rootKind}/${entity.relativePath}, but ` +
          `${entity.kind}:${byLocation.id} already owns that location; resolve the intervening claim, then re-run. Nothing was written.`,
      );
    }
    db.prepare(
      "insert into catalog_entities(kind, id, title, description, root_kind, relative_path, document_kind, lifecycle, " +
        "revision, registered_at, updated_at, source_hash) values (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)",
    ).run(
      entity.kind,
      entity.id,
      entity.title,
      entity.description,
      entity.rootKind,
      entity.relativePath,
      entity.documentKind,
      entity.lifecycle,
      at,
      at,
      entity.sourceHash,
    );
    created += 1;
  }
  for (const link of delta.links) {
    db.prepare(
      "insert or ignore into catalog_links(from_kind, from_id, relation, to_kind, to_id, ordinal) values (?, ?, ?, ?, ?, ?)",
    ).run(link.fromKind, link.fromId, link.relation, link.toKind, link.toId, link.ordinal);
  }
  if (created > 0 || delta.links.length > 0) {
    db.prepare("update store_meta set catalog_revision = catalog_revision + 1 where id = 1").run();
  }
  db.prepare(
    "insert into catalog_operations(operation_id, request_hash, phase, catalog_delta_json, before_versions_json, " +
      "after_versions_json, result_json, created_at, updated_at) values (?, ?, 'committed', ?, ?, ?, ?, ?, ?)",
  ).run(
    operationId,
    manifestHash,
    JSON.stringify({ mutation: "applyStoreMigration", entities: delta.entities.length, links: delta.links.length }),
    JSON.stringify({}),
    JSON.stringify({}),
    JSON.stringify({ manifestHash }),
    at,
    at,
  );
  return "applied";
}

/**
 * Apply deferred migration deltas to an ALREADY OPEN execution store inside the
 * caller's transaction. `store activate` opens the execution handle
 * synchronously (the lane transaction is synchronous) and calls this inside its
 * activation transaction.
 */
export function applyDeferredCatalogRows(
  executionDb: StoreDb,
  rows: readonly MigrationPhaseRow[],
  at: string,
): number {
  let applied = 0;
  for (const row of rows) {
    let stored: StoredApply;
    try {
      stored = JSON.parse(row.resultJson) as StoredApply;
    } catch {
      continue;
    }
    if (stored.catalogDelta === undefined || stored.catalogDelta === null) continue;
    const hash = migrationManifestHash(stored.manifest);
    if (applyFrozenDelta(executionDb, stored.catalogDelta, hash, at) === "applied") applied += 1;
  }
  return applied;
}

/**
 * Apply every deferred migration delta whose journal row is absent. `store
 * activate` calls this inside its lane transaction when the execution store was
 * still staged during `store migrate --apply`.
 */
export async function applyDeferredMigrationCatalog(
  context: StoreContext,
  laneDb: StoreDb,
  at: string,
): Promise<void> {
  const rows = readMigrationPhaseRows(laneDb, "applied");
  if (rows.length === 0) return;
  let handle;
  try {
    handle = await openStore(context, "write");
  } catch {
    return; // no execution store: nothing can hold the catalog yet
  }
  try {
    handle.db.exec("begin immediate");
    try {
      for (const row of rows) {
        let stored: StoredApply;
        try {
          stored = JSON.parse(row.resultJson) as StoredApply;
        } catch {
          continue;
        }
        if (stored.catalogDelta === undefined || stored.catalogDelta === null) continue;
        const hash = migrationManifestHash(stored.manifest);
        applyFrozenDelta(handle.db, stored.catalogDelta, hash, at);
      }
      handle.db.exec("commit");
    } catch (error) {
      try {
        handle.db.exec("rollback");
      } catch {
      }
      throw error;
    }
  } finally {
    handle.close();
  }
}

/**
 * `applyStoreMigration(context, manifest)` — the reviewed staged apply (§7).
 *
 * Requires a fully resolved manifest (no unresolved mapping, no catalog
 * conflict) and unchanged sources (byte hashes AND the source set). The issue
 * import, the catalog import and the applied phase receipt commit in ONE
 * collaboration-lane transaction; an identical manifest repeats as a replay
 * returning the recorded IDs; a changed manifest reconciles migration-owned
 * data through the stable legacy tuple, and a row removed from the sources
 * refuses instead of being deleted. The checkout's execution store is never
 * written: a combined source that still owns collaboration rows refuses with
 * the cutover route, and an already published lane refuses as a second
 * activation. Legacy register files are never written.
 */
export async function applyStoreMigration(
  context: StoreContext,
  manifest: MigrationManifest,
  hooks: { beforeRow?(index: number): void } = {},
): Promise<MigrationReceipt> {
  if (!manifest || manifest.version !== MIGRATION_MANIFEST_VERSION || typeof manifest.controlRoot !== "string") {
    throw new StoreMigrationError("store.migration-manifest-invalid", "the manifest is missing or carries an unsupported version; re-run the preview");
  }
  if (resolve(manifest.controlRoot) !== resolve(context.harnessDir)) {
    throw new StoreMigrationError(
      "store.migration-manifest-invalid",
      `the manifest was reviewed for control root ${manifest.controlRoot}, not ${context.harnessDir}; nothing was written.`,
    );
  }
  if (manifest.unresolved.length > 0 || manifest.catalog.conflicts.length > 0 || manifest.blocksApply) {
    throw new StoreMigrationError(
      "store.migration-unresolved",
      `the manifest still blocks apply: ${manifest.unresolved.length} unresolved mapping(s), ` +
        `${manifest.catalog.conflicts.length} catalog conflict(s). Resolve them in review first; nothing was written.`,
    );
  }
  for (const mapping of manifest.mappings) {
    if (mapping.classification !== "issue" && mapping.classification !== "history" && mapping.classification !== "excluded") {
      throw new StoreMigrationError(
        "store.migration-manifest-invalid",
        `mapping ${mapping.source.registerPath} bucket ${JSON.stringify(mapping.source.bucket)} entry ${JSON.stringify(mapping.source.entryId)} ` +
          `carries unknown classification ${JSON.stringify(String(mapping.classification))}; nothing was written.`,
      );
    }
    if (mapping.classification !== "issue" && !(typeof mapping.rationale === "string" && mapping.rationale.trim() !== "")) {
      throw new StoreMigrationError(
        "store.migration-manifest-invalid",
        `history/excluded mapping ${mapping.source.registerPath} bucket ${JSON.stringify(mapping.source.bucket)} entry ${JSON.stringify(mapping.source.entryId)} ` +
          "requires an explicit reviewed rationale (issue contract \u00a73); nothing was written.",
      );
    }
  }
  await assertSourcesUnchanged(context, manifest);
  const manifestHash = migrationManifestHash(manifest);
  const at = new Date().toISOString();
  await assertNotCombinedSource(context);
  const location = resolveCollaborationLocation(context);
  if (!existsSync(location.dbPath)) {
    throw new StoreError(
      "collaboration.not-initialized",
      `No staged collaboration target exists at ${location.dbPath}; a file-era import applies to a staged authority only. Nothing was written.`,
    );
  }

  // 1. Read-only preflight: lane shape, reconciliation gate, and the frozen
  // catalog delta resolved against the execution catalog. No write happens
  // until every check has passed.
  const preflightLane = () =>
    (db: StoreDb): {
      priorApplications: MigrationPhaseRow[];
      priorByTuple: Map<string, MigrationMappingWithId>;
      marker: StoredApply | undefined;
    } => {
      const priorApplications = readMigrationPhaseRows(db, "applied");
      const priorStored = priorApplications.at(-1);
      const priorMapping: MigrationMappingWithId[] = priorStored
        ? (JSON.parse(priorStored.resultJson) as StoredApply).mapping
        : [];
      const priorByTuple = new Map(priorMapping.map((entry) => [tupleKeyOf(entry.source), entry]));
      const removed = priorMapping.filter(
        (entry) => !manifest.mappings.some((m) => tupleKeyOf(m.source) === tupleKeyOf(entry.source)),
      );
      if (removed.length > 0) {
        const first = removed[0]!;
        throw new StoreMigrationError(
          "store.migration-row-removed",
          `${removed.length} previously imported row(s) are gone from the re-reviewed manifest ` +
            `(first: ${first.source.registerPath} bucket ${JSON.stringify(first.source.bucket)} entry ${JSON.stringify(first.source.entryId)}); ` +
            "a removed row requires an explicit reviewed disposition, never a blind deletion. Nothing was written.",
        );
      }
      for (const mapping of manifest.mappings) {
        const prior = priorByTuple.get(tupleKeyOf(mapping.source));
        if (prior !== undefined && prior.classification === "issue" && mapping.classification !== "issue") {
          throw new StoreMigrationError(
            "store.migration-manifest-invalid",
            `entry ${JSON.stringify(mapping.source.entryId)} was imported as issue ${prior.issueId} but the re-reviewed manifest ` +
              `classifies it ${mapping.classification}; an imported issue is never demoted by a re-review. Nothing was written.`,
          );
        }
      }
      const markerRow = readMigrationPhaseRow(db, "applied", manifestHash);
      const marker = markerRow === undefined ? undefined : (JSON.parse(markerRow.resultJson) as StoredApply);
      return { priorApplications, priorByTuple, marker };
    };

  let persistedMarker: StoredApply | undefined;
  await readCollaborationStage(location, ({ db, authority }) => {
    if (authority.state !== "staged") {
      throw new StoreMigrationError(
        "store.migration-active-store",
        "the collaboration authority is not staged; a live published authority cannot be overwritten by reimporting a manifest. Nothing was written.",
      );
    }
    const publications = countOf(db, "select count(*) as n from cutover_publications");
    if (Number(publications) > 0) {
      throw new StoreError(
        "collaboration.cutover-conflict",
        `the collaboration authority at ${location.dbPath} is staged by the reviewed CUTOVER (${String(publications)} ` +
          `publication record(s)); its target is that manifest's, not a file-era register import's. Nothing was written.`,
      );
    }
    persistedMarker = preflightLane()(db).marker;
    return null;
  });
  const executionHandle = await openStore(context, "read");
  let delta: FrozenCatalogDelta | null;
  let executionActive: boolean;
  try {
    const state = executionHandle.db
      .prepare("select authority_state from store_meta where id = 1")
      .get() as { authority_state?: unknown } | undefined;
    executionActive = state?.authority_state === "active";
    // A persisted applied marker is the recorded work: replay its exact frozen
    // delta instead of re-resolving today's catalog into a different shape.
    delta = persistedMarker?.catalogDelta ?? freezeCatalogDelta(executionHandle.db, manifest.catalog).delta;
    if (delta !== null && applyFrozenDeltaDryRun(executionHandle.db, delta, manifestHash) === "conflict") {
      throw new StoreError(
        "catalog.duplicate",
        "the recorded catalog delta conflicts with an intervening claim in the execution catalog; resolve it, then re-run. Nothing was written.",
      );
    }
  } finally {
    executionHandle.close();
  }

  migrationMarkerGapForTest?.(manifest, manifestHash);

  // 2. Lane apply: issues + the applied marker carrying the frozen delta. The
  // gate is re-run under the write lock; the catalog is never touched here.
  const applied = await writeCollaborationStage(location, ({ db, authority }) => {
    if (authority.state !== "staged") {
      throw new StoreMigrationError(
        "store.migration-active-store",
        "the collaboration authority is not staged; a live published authority cannot be overwritten by reimporting a manifest. Nothing was written.",
      );
    }
    const { priorApplications, priorByTuple } = preflightLane()(db);
    const existing = readMigrationPhaseRow(db, "applied", manifestHash);
    if (existing !== undefined) {
      return {
        stored: JSON.parse(existing.resultJson) as StoredApply,
        committedAt: existing.committedAt,
        replayed: true,
      };
    }
    const rows: ImportRow[] = manifest.mappings.map(parseImportRow);
    const assignments: MigrationMappingWithId[] = [];
    let created = 0;
    let updated = 0;
    for (const [index, row] of rows.entries()) {
      hooks.beforeRow?.(index);
      if (row.mapping.classification !== "issue") {
        assignments.push({ ...row.mapping, issueId: "" });
        continue;
      }
      const priorEntry = priorByTuple.get(row.tuple);
      if (priorEntry) {
        if (priorEntry.issueId === "") {
          const issueId = allocateIssueId(db);
          const result = insertMigratedIssue(db, row, issueId, at);
          if (result === "created") created += 1;
          assignments.push({ ...row.mapping, issueId });
          continue;
        }
        if (priorEntry.legacyJson !== row.mapping.legacyJson) {
          reconcileMigratedIssue(db, row, priorEntry.issueId, at);
          updated += 1;
        }
        assignments.push({ ...row.mapping, issueId: priorEntry.issueId });
        continue;
      }
      const issueId = priorApplications.length === 0 ? row.mapping.proposedIssueId : allocateIssueId(db);
      const result = insertMigratedIssue(db, row, issueId, at);
      if (result === "created") created += 1;
      assignments.push({ ...row.mapping, issueId });
    }
    const issueAssignments = assignments.filter((entry) => entry.classification === "issue");
    if (priorApplications.length === 0) {
      const maxAllocated = issueAssignments.reduce((max, entry) => Math.max(max, Number.parseInt(entry.issueId.slice(2), 10)), 0);
      if (maxAllocated + 1 > readCounter(db)) {
        db.prepare("update issue_counter set next_value = ? where id = 1").run(maxAllocated + 1);
      }
    }
    db.prepare("update collaboration_meta set revision = revision + 1 where id = 1").run();
    const storeRevision = readLaneRevision(db);
    const openCount = issueAssignments.filter((entry) => entry.disposition === "open").length;
    const counts: MigrationReceipt["counts"] = {
      issues: issueAssignments.length,
      open: openCount,
      closed: issueAssignments.length - openCount,
      history: assignments.filter((entry) => entry.classification === "history").length,
      excluded: assignments.filter((entry) => entry.classification === "excluded").length,
      catalogEntities: delta?.entities.length ?? 0,
      catalogLinks: delta?.links.length ?? 0,
      created,
      updated,
      storeRevision,
    };
    const stored: StoredApply = {
      manifest,
      mapping: assignments,
      counts,
      catalogDelta: delta,
      catalogApplied: false,
    };
    insertMigrationPhaseRow(db, "applied", manifestHash, stored, at);
    return { stored, committedAt: at, replayed: false };
  });

  // 3. Execution apply (only into an ACTIVE execution authority). The delta is
  // ALWAYS the one on the marker the lane transaction returned — another caller
  // may have published it after our preflight, and the caller's preflight delta
  // is never applied past the lane boundary. A staged execution store defers the
  // delta to `store activate`.
  const appliedDelta = applied.stored.catalogDelta ?? null;
  let catalogApplied = applied.stored.catalogApplied === true;
  if (!catalogApplied && executionActive && appliedDelta !== null) {
    const handle = await openStore(context, "write");
    try {
      handle.db.exec("begin immediate");
      try {
        if (applyFrozenDeltaDryRun(handle.db, appliedDelta, manifestHash) === "conflict") {
          throw new StoreError(
            "catalog.duplicate",
            "the applied marker's recorded catalog delta conflicts with an intervening claim in the execution catalog; " +
              "resolve it, then re-run. Nothing was written.",
          );
        }
        applyFrozenDelta(handle.db, appliedDelta, manifestHash, at);
        handle.db.exec("commit");
        catalogApplied = true;
      } catch (error) {
        try {
          handle.db.exec("rollback");
        } catch {
        }
        throw error;
      }
    } finally {
      handle.close();
    }
  }

  const receipt = receiptOfStoredApply(applied.stored, manifestHash, applied.committedAt, applied.replayed);
  return { ...receipt, catalogApplied };
}
