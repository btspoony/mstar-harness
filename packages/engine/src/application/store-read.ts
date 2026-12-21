/** see packages/engine/src/application/store-read.ts - store-read.ts -- the issue-store READ boundary, whose rules are the execution state authority page's dashboard view reads section. One request = one read handle (`withStoreRead`): an optional lazy projection refresh for the views that need projected execution rows, then every view query inside ONE read transaction over committed store data. The view readers return DTOs only -- no source JSON is read or parsed here, and no filesystem probe happens in a view (source I/O is isolated in the projection refresh boundary, `refreshProjections`). Why the view SQL is written out here instead of calling `listIssues` / `getIssue`: those functions each open their OWN connection, which would break both requirements of that rule -- "one store handle per request" and one transaction that sees issue, projection and execution rows at the same point in time. The issue readers below therefore mirror `issue.ts` (`LAST_ACTIVITY_SQL`, `bindFilter`, `listIssues`, `getIssue`) statement for statement, and `store-read.test.ts` pins the two readers to the same answer so a future change to one side cannot drift silently. Refusals reuse the frozen vocabulary: `store.not-active` for a staged store, the issue domain's `issue.not-found` for an absent issue, and the engine's `SddScriptError(…, 2)` usage failure (the CLI's exit-2 / HTTP-400 class) for a request shape the contract does not define -- an unknown view, a missing required filter or an out-of-range page. */
import { createHash } from "node:crypto";
import type { DocumentKind } from "../kernel/documents.js";
import { assertIssueStoreActive } from "../domains/issue/issue.js";
import { readMilestonesOn } from "../domains/issue/milestone-store.js";
import {
  openCollaborationStore,
  readCollaborationObservation,
  type CollaborationObservation,
  type CollaborationScope,
  type CollaborationStoreHandle,
} from "../kernel/collaboration-store.js";
import {
  openRemoteReadView,
  remoteCollaborationObservation,
  remoteIssueFlow,
  remoteIssuePage,
  remoteIssueRead,
  remoteMilestones,
  remoteResidualCounts,
  type RemoteReadView,
} from "../domains/collaboration/collaboration-remote-read.js";
import { resolveCollaborationLocation, type CollaborationLocation } from "../kernel/collaboration-identity.js";
import {
  getDocument,
  listDocuments,
  type DocumentFailure,
  type DocumentRootKind,
  type DocumentSummary,
} from "../kernel/documents.js";
import { ProjectionError, refreshProjections, type ProjectionFreshness, type SourceDiagnostic } from "./projection.js";
import { SddScriptError } from "../domains/workflow/sdd.js";
import { openStore, StoreError, type StoreContext, type StoreDb, type StoreHandle } from "../kernel/store-db.js";
import { isAbsolute, join } from "node:path";
import type { Severity } from "../kernel/core.js";
import {
  ISSUE_DISPOSITIONS,
  ISSUE_KINDS,
  ISSUE_SEVERITIES,
  IssueError,
  SWITCHED_NOT_PRESENTED_SQL,
  TERMINAL_DISPOSITIONS,
  assertPresented,
  vocabularyMap,
  type Disposition,
  type IssueDetail,
  type IssueFilter,
  type IssueKind,
  type IssuePage,
  type MilestoneRead,
  type ProviderOnlyIssue,
  type StoreReadQuery as KernelStoreReadQuery,
  type StoreReadSourcesShape,
} from "../kernel/contracts.js";
import { canonicalizeNearestExisting } from "../kernel/path.js";
import {
  readExecutionSource,
  resolveCurrentAuthority,
  resolveExecutionReadRoute,
  type ExecutionReadRoute,
  type ExecutionSourceRead,
} from "./authority-route.js";

export {
  readExecutionSource,
  resolveCurrentAuthority,
  resolveExecutionReadRoute,
  type ExecutionReadRoute,
  type ExecutionSourceRead,
};

/** Refusal codes the read boundary itself raises. */
export type StoreReadErrorCode = "store.not-active" | "store.read-unstable" | "store.read-corpus-unavailable";

/** Typed refusal for a read the store cannot serve. */
export class StoreReadError extends Error {
  readonly code: StoreReadErrorCode;

  constructor(code: StoreReadErrorCode, message: string) {
    super(`[${code}] ${message}`);
    this.name = "StoreReadError";
    this.code = code;
  }
}

// see docs/specs/architecture/store-authority.md - ---------------------------------------------------------------------------
// Envelope and request shapes (store-authority.md, dashboard view reads)
// ---------------------------------------------------------------------------

/**
 * The projection health block a read envelope discloses. The projection is
 * disposable execution data, so its health is reported separately from the
 * authority of the rows a view answers with. `observed: false` means this
 * request never requested projected rows -- true for every collaboration
 * dashboard view: the null members are an absence of observation, not a health verdict.
 */
export type ReadProjection = {
  observed: boolean;
  generation: number | null;
  freshness: ProjectionFreshness;
  builtAt: string | null;
  checkedAt: string;
  /** see docs/specs/architecture/store-authority.md - Named source problems only: source key, reason, safe message. */
  diagnostics: SourceDiagnostic[];
};

/** One read of the execution domain, or its named unavailability. */
export type ExecutionObservation = { asOf: string } | { asOf: null; code: string };

/**
 * Read completeness (collaboration-authority.md): the view DTO plus the source evidence it was
 * read at. `storeRevision` names the collaboration lane and is `null` when it
 * was not observed.
 */
export type ReadEnvelope<T> = {
  data: T;
  projection: ReadProjection;
  storeRevision: number | null;
  documentToken?: string;
  collaboration: CollaborationObservation | null;
  execution: ExecutionObservation | null;
};

/** One corpus document discovery could not read, plus the record id its path addresses when the corpus convention gives one. */
type DocumentFailureRecord = DocumentFailure & { addressedId?: string };

type DocumentSnapshot = {
  token: string;
  documents: readonly DocumentSummary[];
  /** The documents discovery isolated instead of refusing the whole set it shares a root with. */
  failures: readonly DocumentFailureRecord[];
};

const NO_DOCUMENTS: readonly DocumentSummary[] = [];
const NO_DOCUMENT_FAILURES: readonly DocumentFailureRecord[] = [];

/** The corpus roots scanned when a custom read query declares `documents: "required"`. */
const DOCUMENT_VIEW_ROOTS: readonly DocumentRootKind[] = ["plans", "iterations"];

/** The compass file name the corpus convention fixes; the kernel derives `documentKind: "compass"` from it. */
const COMPASS_DOCUMENT = "delivery-compass.md";

/**
 * The record a failed document addresses, by the id path conventions name: the
 * plan file's stem, or the iteration directory a compass lives in.
 */
function addressedIdOf(failure: DocumentFailure): string | undefined {
  const name = failure.path.split("/").pop() ?? failure.path;
  if (failure.rootKind === "plans") return name.replace(/\.md$/i, "");
  if (failure.rootKind === "iterations" && name.toLowerCase() === COMPASS_DOCUMENT) return iterationOfCompass(failure.path);
  return undefined;
}

async function discoverDocuments(context: StoreContext): Promise<DocumentSnapshot> {
  const failures: DocumentFailureRecord[] = [];
  const structural: DocumentFailure[] = [];
  const documents = listDocuments(context, {
    rootKinds: DOCUMENT_VIEW_ROOTS,
    onFailure: (failure) => {
      // A failure that names one Markdown document is isolated to it; a root, or an entry
      // that is not a Markdown document, leaves an unknown set, so it keeps refusing the whole read.
      if (!failure.path.toLowerCase().endsWith(".md")) {
        structural.push(failure);
        return;
      }
      const addressedId = addressedIdOf(failure);
      failures.push(addressedId === undefined ? failure : { ...failure, addressedId });
    },
  });
  const [first] = structural;
  if (first !== undefined) {
    throw new StoreReadError(
      "store.read-corpus-unavailable",
      `${structural.length} corpus location(s) could not be read, so no complete document set exists to serve ` +
        `(first: ${first.rootKind} ${first.path}: [${first.code}] ${first.message}). Fix the corpus and retry the read.`,
    );
  }
  const entries = documents.map((document) => `${document.rootKind}\u0000${document.path}\u0000${document.sha256}`);
  for (const failure of failures) {
    entries.push(`unreadable\u0000${failure.rootKind}\u0000${failure.path}\u0000${failure.code}`);
  }
  return { token: createHash("sha256").update(entries.sort().join("\n")).digest("hex"), documents, failures };
}

/** The handles one view's synchronous work is composed from, plus the corpus documents discovery isolated. */
export type StoreReadSources = StoreReadSourcesShape<
  DocumentSummary,
  CollaborationStoreHandle,
  RemoteReadView,
  StoreHandle
> & {
  /** Isolated per-document failures: list views serve the survivors, an addressed detail reports its own. */
  documentFailures: readonly DocumentFailureRecord[];
};

/** One request's view work. */
export type StoreReadQuery<T> = KernelStoreReadQuery<T, StoreReadSources>;

/** Collaboration dashboard views (store-authority.md, dashboard view reads). */
export type DashboardView =
  | "issues"
  | "issue-detail"
  | "issue-flow"
  | "milestones"
  | "overview";

/**
 * Request filters. Only the fields a collaboration view needs are read: `id`
 * for `issue-detail`, and `issue` for the issue list.
 */
export type DashboardFilters = {
  id?: string;
  issue?: IssueFilter;
};

// see docs/specs/architecture/store-authority.md - ---------------------------------------------------------------------------
// DTOs (dashboard view reads: plain data, no raw HTML/Markdown, no filesystem probe)
// ---------------------------------------------------------------------------

/**
 * Git document identity as disclosed on a DTO: the content-addressed
 * facts discovery derives, never a registry row.
 */
export type DocumentIdentityDTO = {
  path: string;
  commit: string | null;
  sha256: string;
  title: string;
  documentKind: DocumentKind;
};

export type IssueFlowBucket = {
  /** see docs/specs/architecture/store-authority.md - UTC calendar day, `YYYY-MM-DD`. */
  date: string;
  capturedCumulative: number;
  retiredCumulative: number;
  openDifference: number;
  /** see docs/specs/architecture/store-authority.md
   * `register-history` only when EVERY event contributing to this day came
   * from an imported record (`occurrences.imported` / `issue_transitions.imported`);
   * a day with any locally recorded event is `store`.
   */
  origin: "register-history" | "store";
};

/**
 * Dated issue history (store-authority.md, dashboard view reads). Only recorded timestamps contribute;
 * an absent historical date stays absent and is counted, never imputed, and
 * the authoritative current open count is reported separately so a
 * partial history never reads as a total gap.
 */
export type IssueFlow = {
  buckets: IssueFlowBucket[];
  unknownCaptureDates: number;
  unknownClosureDates: number;
  currentOpen: number;
  /** see docs/specs/architecture/store-authority.md - True while at least one recorded event carries no usable date. */
  incompleteHistory: boolean;
};

/**
 * One member of an aggregate read: the authority answered (`read`) or the read
 * failed (`unavailable`, the store's own message). Never a flattened null, so
 * one failed member degrades only itself.
 */
export type OverviewMember<T> =
  | { readonly state: "read"; readonly data: T }
  | { readonly state: "unavailable"; readonly reason: string };

/** The five closed severity literals, always all present, never omitted. */
export type ResidualCounts = { critical: number; high: number; medium: number; low: number; nit: number };

/**
 * The aggregated "what is the state right now" read: one repository
 * collaboration snapshot's worth of open residuals, milestones and the dated
 * issue flow.
 *
 * Collaboration-only by construction: disposable execution data (the
 * projection, the current graph) is never a member here, so an unavailable
 * execution store cannot break or silently empty this page.
 */
export type OverviewDTO = {
  /** see docs/specs/architecture/store-authority.md - Open residuals by severity plus the reconciling total (the sum of the five). */
  residuals: OverviewMember<{ open: number; bySeverity: ResidualCounts }>;
  /** see docs/specs/architecture/store-authority.md - The repository's milestone grouping. */
  milestones: OverviewMember<MilestoneRead>;
  /** see docs/specs/architecture/store-authority.md - The dated issue flow with its own incomplete-history disclosure. */
  issueFlow: OverviewMember<IssueFlow>;
};

/** The DTO each dashboard view answers with. */
export type DashboardViewData = {
  issues: IssuePage;
  "issue-detail": IssueDetail | ProviderOnlyIssue;
  "issue-flow": IssueFlow;
  milestones: MilestoneRead;
  overview: OverviewDTO;
};

/** All collaboration dashboard views read committed collaboration rows without refreshing projections. */
const DASHBOARD_VIEWS: Record<DashboardView, { needsProjection: false }> = {
  issues: { needsProjection: false },
  "issue-detail": { needsProjection: false },
  "issue-flow": { needsProjection: false },
  milestones: { needsProjection: false },
  overview: { needsProjection: false },
};
// see docs/specs/architecture/store-authority.md - ---------------------------------------------------------------------------
// Small conversions
// ---------------------------------------------------------------------------

function text(value: unknown): string | null {
  return typeof value === "string" && value !== "" ? value : null;
}

function integer(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function usage(message: string): never {
  throw new SddScriptError(message, 2);
}

/** see docs/specs/architecture/store-authority.md - Paging defaults (limit 50, bounded 1..200; offset a nonnegative integer), shared by every list view. */
function paging(limit: number | undefined, offset: number | undefined): { limit: number; offset: number } {
  const resolvedLimit = limit ?? 50;
  const resolvedOffset = offset ?? 0;
  if (!Number.isInteger(resolvedLimit) || resolvedLimit < 1 || resolvedLimit > 200) {
    usage("limit must be an integer between 1 and 200");
  }
  if (!Number.isInteger(resolvedOffset) || resolvedOffset < 0) usage("offset must be a nonnegative integer");
  return { limit: resolvedLimit, offset: resolvedOffset };
}

function requireId(filters: DashboardFilters, view: DashboardView): string {
  const id = text(filters.id);
  if (id === null) usage(`the ${view} view requires filters.id`);
  return id;
}

function errorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const { code } = error;
    if (typeof code === "string" && code !== "") return code;
  }
  return "store.authority-unreadable";
}

function unobservedProjection(): ReadProjection {
  return {
    observed: false,
    generation: null,
    freshness: "unavailable",
    builtAt: null,
    checkedAt: new Date().toISOString(),
    diagnostics: [],
  };
}

function readExecutionObservation(handle: StoreHandle): ExecutionObservation {
  const asOf = new Date().toISOString();
  const authority = handle.db.prepare("select authority_state from execution_meta where id = 1").get() as
    | { authority_state?: unknown }
    | undefined;
  if (authority?.authority_state !== "active") {
    const state = typeof authority?.authority_state === "string" ? authority.authority_state : "missing";
    throw new StoreReadError(
      "store.not-active",
      `The execution authority is ${state}; a non-active execution store is not read authority. ` +
        (state === "staged"
          ? "This staged execution store comes from a retired legacy-input discard: finish or abandon that discard on the " +
            "5.x release line described in docs/migration-6.0.md, move the staged store and its -wal/-shm sidecars aside, " +
            "then initialize a fresh execution store with mstar harness init and mstar store init; then retry."
          : "Initialize a fresh execution store with mstar harness init and mstar store init and recover work items from Git and collaboration; then retry."),
    );
  }
  const row = handle.db.prepare("select revision from store_meta where id = 1").get() as { revision?: unknown } | undefined;
  const revision = integer(row?.revision);
  if (revision === null) {
    throw new StoreReadError("store.not-active", "store_meta is missing; the store cannot serve reads");
  }
  return { asOf };
}

/** see docs/specs/architecture/store-authority.md - Last-refresh diagnostics: `projection_meta.last_error_json.sources` (P5's shape). */
function readProjectionBlock(db: StoreDb): ReadProjection {
  const row = db
    .prepare("select generation, built_at, checked_at, freshness, last_error_json from projection_meta where id = 1")
    .get() as Record<string, unknown> | undefined;
  if (row === undefined) {
    throw new ProjectionError("projection.schema-outdated", "projection_meta has no current row; the store schema is incomplete");
  }
  const freshness = text(row.freshness);
  let diagnostics: SourceDiagnostic[] = [];
  const lastError = text(row.last_error_json);
  if (lastError !== null) {
    try {
      const parsed = JSON.parse(lastError) as { sources?: unknown };
      if (Array.isArray(parsed.sources)) {
        diagnostics = parsed.sources.flatMap((entry) => {
          if (typeof entry !== "object" || entry === null) return [];
          const source = entry as Record<string, unknown>;
          const sourceKey = text(source.sourceKey);
          const reason = text(source.reason);
          const message = text(source.message);
          return sourceKey !== null && reason !== null && message !== null ? [{ sourceKey, reason, message }] : [];
        });
      }
    } catch {
      diagnostics = [];
    }
  }
  return {
    observed: true,
    generation: integer(row.generation),
    freshness: freshness === "current" || freshness === "stale" ? freshness : "unavailable",
    builtAt: text(row.built_at),
    checkedAt: text(row.checked_at) ?? "",
    diagnostics,
  };
}

// see docs/specs/architecture/store-authority.md - ---------------------------------------------------------------------------
// Entry points (store-authority.md, dashboard view reads)
// ---------------------------------------------------------------------------

/** see docs/specs/architecture/document-corpus.md - Document discovery: one corpus scan serves one view. */
export async function withStoreRead<T>(context: StoreContext, query: StoreReadQuery<T>): Promise<ReadEnvelope<T>> {
  // see packages/engine/src/application/store-read.ts - discovery never runs for a query that declares no document need.
  if (query?.documents !== "required") return withStoreReadOnce(context, query, NO_DOCUMENTS, NO_DOCUMENT_FAILURES);
  let snapshot = await discoverDocuments(context);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const envelope = await withStoreReadOnce(context, query, snapshot.documents, snapshot.failures);
    const after = await discoverDocuments(context);
    if (snapshot.token === after.token) return { ...envelope, documentToken: snapshot.token };
    snapshot = after;
  }
  throw new StoreReadError(
    "store.read-unstable",
    `the discovered document set changed while the view was read (settled at ${snapshot.token}); the rows and the change ` +
      "token cannot be joined across two scans. Retry the read.",
  );
}

/** see docs/specs/architecture/store-authority.md
 * Open the sources the view declares, refresh the projection when it needs it,
 * and run the view's synchronous work inside EACH opened source's own read
 * transaction. The sources are independent snapshots composed by key in
 * memory; nothing here claims a cross-file transaction.
 *
 * A required source that cannot be opened (missing, corrupt, below-floor
 * runtime, newer schema, non-active) refuses -- it never degrades into an
 * empty result set or a placeholder total. An optional source that cannot be
 * opened is disclosed as unavailable.
 */
async function withStoreReadOnce<T>(
  context: StoreContext,
  query: StoreReadQuery<T>,
  documents: readonly DocumentSummary[],
  documentFailures: readonly DocumentFailureRecord[],
): Promise<ReadEnvelope<T>> {
  const declared =
    typeof query === "object" &&
    query !== null &&
    typeof query.run === "function" &&
    typeof query.view === "string" &&
    typeof query.needsProjection === "boolean" &&
    (query.documents === "required" || query.documents === "not-requested") &&
    (query.collaboration === null || typeof query.collaboration === "object") &&
    (query.execution === "not-requested" || query.execution === "required" || query.execution === "optional");
  if (!declared) usage("withStoreRead requires a view query built by queryDashboard/queryMilestones/queryIssueFlow");
  const scope = query.collaboration === null ? null : query.collaboration.scope;

  // see docs/specs/architecture/store-authority.md - The single source-I/O boundary. It may write derived
  // projection rows and health; issue/catalog and execution authority are
  // never touched by it, and a refused refresh leaves the last good generation.
  if (query.needsProjection) await refreshProjections(context);

  let collaborationHandle: CollaborationStoreHandle | null = null;
  let remoteView: RemoteReadView | null = null;
  let executionHandle: StoreHandle | null = null;
  let remoteSelection: { selectorCommit: string; generation: number } | null = null;
  try {
    let collaborationCode: string | null = null;
    let executionCode: string | null = null;
    if (scope !== null) {
      let remote: boolean | null = null;
      let remoteLocation: CollaborationLocation | undefined;
      try {
        const location = resolveCollaborationLocation(context);
        remote = location.mode === "remote";
        if (remote) remoteLocation = location;
        if (remote === true && location.selection !== undefined) {
          remoteSelection = {
            selectorCommit: location.selection.commit,
            generation: location.selection.generation,
          };
        }
      } catch (error) {
        if (query.collaboration?.required !== false) throw error;
        collaborationCode = errorCode(error);
      }
      if (remote === true) {
        try {
          remoteView = await openRemoteReadView(context, remoteLocation);
        } catch (error) {
          if (query.collaboration?.required !== false) throw error;
          collaborationCode = errorCode(error);
        }
      } else if (remote === false) {
        try {
          collaborationHandle = await openCollaborationStore(context, "read");
        } catch (error) {
          if (query.collaboration?.required !== false) throw error;
          collaborationCode = errorCode(error);
        }
      }
    }
    if (query.execution !== "not-requested") {
      try {
        executionHandle = await openStore(context, "read");
      } catch (error) {
        if (query.execution === "required") throw error;
        executionCode = errorCode(error);
      }
    }
    if (collaborationHandle !== null) collaborationHandle.db.exec("begin deferred");
    if (executionHandle !== null) executionHandle.db.exec("begin deferred");
    try {
      const collaboration =
        collaborationHandle !== null && scope !== null
          ? readCollaborationObservation(collaborationHandle, scope)
          : remoteView !== null && scope !== null
            ? remoteCollaborationObservation(remoteView, scope)
            : null;
      const execution: ExecutionObservation | null =
        executionHandle !== null
          ? readExecutionObservation(executionHandle)
          : executionCode === null
            ? null
            : { asOf: null, code: executionCode };
      // see docs/specs/architecture/store-authority.md - The projection is disposable, so it is observed only when the query
      // declared it needs it: a view that answers from collaboration rows (or from the live graph) never reads `projection_meta`
      // and reports an absence of observation rather than a health verdict.
      const projection =
        query.needsProjection && executionHandle !== null ? readProjectionFor(executionHandle) : unobservedProjection();

      const result = query.run({
        context,
        documents,
        documentFailures,
        collaboration: collaborationHandle,
        remote: remoteView,
        execution: executionHandle,
      });
      const withGap: CollaborationObservation | null =
        collaboration !== null && result.collaborationGap !== undefined && collaboration.completeness !== "unavailable"
          ? { ...collaboration, completeness: "partial", code: result.collaborationGap }
          : collaboration;
      const storeRevision = withGap !== null && withGap.completeness !== "unavailable" ? withGap.revision : null;

      if (collaborationHandle !== null) collaborationHandle.db.exec("commit");
      if (executionHandle !== null) executionHandle.db.exec("commit");
      return {
        data: result.data,
        projection,
        storeRevision,
        collaboration:
          withGap ??
          (scope === null
            ? null
            : {
                scope,
                ...(remoteSelection === null ? {} : { source: "remote" as const, ...remoteSelection }),
                completeness: "unavailable",
                asOf: null,
                authority: null,
                code: collaborationCode ?? "collaboration.not-initialized",
              }),
        execution,
      };
    } catch (error) {
      for (const db of [collaborationHandle?.db, executionHandle?.db]) {
        if (db === undefined) continue;
        try {
          db.exec("rollback");
        } catch {
        }
      }
      throw error;
    }
  } finally {
    collaborationHandle?.close();
    executionHandle?.close();
  }
}

function readProjectionFor(handle: StoreHandle): ReadProjection {
  const table = handle.db
    .prepare("select count(*) as n from sqlite_master where type = 'table' and name = 'projection_meta'")
    .get() as { n?: number } | undefined;
  if (!table?.n) {
    throw new ProjectionError(
      "projection.schema-outdated",
      `The store at schema version ${handle.schemaVersion} has no projection tables. ` +
        "Execution schemas are never upgraded: use the release that wrote these projection tables, or initialize a fresh " +
        "execution store and recover work items from Git and collaboration; nothing was read.",
    );
  }
  return readProjectionBlock(handle.db);
}

type ViewSources = Pick<StoreReadQuery<unknown>, "documents" | "collaboration" | "execution">;

function issuePageKey(filter: IssueFilter): string {
  const { limit, offset } = paging(filter.limit, filter.offset);
  return [
    "issues",
    filter.disposition ?? "open",
    filter.kind ?? "*",
    filter.severity ?? "*",
    filter.query === undefined || filter.query === "" ? "*" : filter.query,
    limit,
    offset,
  ].join(":");
}

/** see docs/specs/architecture/store-authority.md - which sources each view reads and requires (collaboration completeness in collaboration-authority.md). */
function viewSources(view: DashboardView, filters: DashboardFilters): ViewSources {
  switch (view) {
    case "issues": {
      const issue = filters.issue ?? {};
      return {
        documents: "not-requested",
        collaboration: { scope: { kind: "query", key: issuePageKey(issue) }, required: true },
        execution: "not-requested",
      };
    }
    case "issue-detail": {
      const id = requireId(filters, "issue-detail");
      return {
        documents: "not-requested",
        collaboration: { scope: { kind: "query", key: `issue:${id}` }, required: true },
        execution: "not-requested",
      };
    }
    case "issue-flow":
      return { documents: "not-requested", collaboration: { scope: { kind: "query", key: "issue-flow:repository" }, required: true }, execution: "not-requested" };
    case "milestones":
      return {
        documents: "not-requested",
        collaboration: { scope: { kind: "milestone", key: "milestones:repository" }, required: true },
        execution: "not-requested",
      };
    case "overview":
      return { documents: "not-requested", collaboration: { scope: { kind: "query", key: "overview:repository" }, required: true }, execution: "not-requested" };
  }
}

/** One dashboard view (store-authority.md, dashboard view reads) as a request the read boundary can serve. */
export function queryDashboard<V extends DashboardView>(
  view: V,
  filters: DashboardFilters = {},
): StoreReadQuery<DashboardViewData[V]> {
  if (!Object.hasOwn(DASHBOARD_VIEWS, view)) {
    usage(`unknown dashboard view ${JSON.stringify(String(view))}`);
  }
  const sources = viewSources(view, filters);
  return {
    view,
    needsProjection: DASHBOARD_VIEWS[view].needsProjection,
    documents: sources.documents,
    collaboration: sources.collaboration,
    execution: sources.execution,
    run: (readSources) => ({ data: dashboardView(view, readSources, filters) as DashboardViewData[V] }),
  };
}

/**
 * The dated issue history (store-authority.md, dashboard view reads). Issue-only: it never reads the
 * projection, so it needs no refresh -- a closure-gate or rollup consumer can
 * ask it directly.
 */
export function queryIssueFlow(): StoreReadQuery<IssueFlow> {
  return {
    view: "issue-flow",
    needsProjection: false,
    documents: "not-requested",
    collaboration: { scope: { kind: "query", key: "issue-flow:repository" }, required: true },
    execution: "not-requested",
    run: (sources) => ({
      data: sources.remote === null ? readIssueFlow(collaborationSource(sources)) : remoteIssueFlow(sources.remote),
    }),
  };
}

const OPEN_ISSUE_PREVIEW_LIMIT = 10;

/**
 * One repository open-issue snapshot: the total, the grouping by severity and
 * the panel's bounded preview rows. Read completeness (collaboration-authority.md):
 * a rollup's totals are SQL aggregates over ONE collaboration snapshot (never a
 * retry over paging tables), and the preview is never the count source.
 */
export type OpenIssueRollup = {
  totalOpen: number;
  bySeverity: Record<string, number>;
  recent: IssuePage["items"];
};

function readOpenIssueRollup(db: StoreDb): OpenIssueRollup {
  const where = `where issues.disposition = 'open' and ${SWITCHED_NOT_PRESENTED_SQL}`;
  const bySeverity: Record<string, number> = {};
  for (const severity of ISSUE_SEVERITIES) bySeverity[severity] = 0;
  const severities = db
    .prepare(`select issues.severity as severity, count(*) as count from issues ${where} group by issues.severity`)
    .all() as Array<{ severity: string; count: number }>;
  for (const row of severities) bySeverity[row.severity] = row.count;
  const total = db.prepare(`select count(*) as count from issues ${where}`).get() as { count: number };
  return {
    totalOpen: total.count,
    bySeverity,
    recent: readIssuePage(db, { disposition: "open", limit: OPEN_ISSUE_PREVIEW_LIMIT }).items,
  };
}

/**
 * The repository open-issue rollup as one read request. Every statement runs
 * inside the request's single collaboration read transaction, so the total,
 * the grouping and the preview cannot be joined across generations.
 */
export function queryOpenIssueRollup(): StoreReadQuery<OpenIssueRollup> {
  const scope: CollaborationScope = { kind: "repository", key: "open-issues:repository" };
  return {
    view: "open-issue-rollup",
    needsProjection: false,
    documents: "not-requested",
    collaboration: { scope, required: true },
    execution: "not-requested",
    run: (sources) => ({
      data:
        sources.remote === null
          ? readOpenIssueRollup(collaborationSource(sources))
          : readRemoteOpenIssueRollup(sources.remote),
    }),
  };
}

function readRemoteOpenIssueRollup(view: RemoteReadView): OpenIssueRollup {
  const counts = remoteResidualCounts(view);
  return {
    totalOpen: counts.open,
    bySeverity: counts.bySeverity,
    recent: remoteIssuePage(view, { disposition: "open", limit: OPEN_ISSUE_PREVIEW_LIMIT }).items,
  };
}

function collaborationSource(sources: StoreReadSources): StoreDb {
  if (sources.collaboration === null) {
    throw new StoreError(
      "collaboration.not-initialized",
      "This view requires the collaboration authority, which was not opened for this read.",
    );
  }
  return sources.collaboration.db;
}

function dashboardView(view: DashboardView, sources: StoreReadSources, filters: DashboardFilters): unknown {
  switch (view) {
    case "issues":
      return sources.remote === null
        ? readIssuePage(collaborationSource(sources), filters.issue ?? {})
        : remoteIssuePage(sources.remote, filters.issue ?? {});
    case "issue-detail":
      return sources.remote === null
        ? readIssueDetail(collaborationSource(sources), requireId(filters, "issue-detail"))
        : remoteIssueRead(sources.remote, requireId(filters, "issue-detail")).detail;
    case "issue-flow":
      return sources.remote === null
        ? readIssueFlow(collaborationSource(sources))
        : remoteIssueFlow(sources.remote);
    case "milestones":
      return sources.remote === null
        ? readMilestonesOn(collaborationSource(sources))
        : remoteMilestones(sources.remote);
    case "overview":
      return readOverview(sources);
  }
}

// see docs/specs/architecture/store-authority.md - ---------------------------------------------------------------------------
// Issue views (mirror of issue.ts listIssues/getIssue, same transaction)
// ---------------------------------------------------------------------------

const ISSUE_KIND_MAP: Record<IssueKind, true> = vocabularyMap(ISSUE_KINDS);
const ISSUE_SEVERITY_MAP: Record<Severity, true> = vocabularyMap(ISSUE_SEVERITIES);
const ISSUE_DISPOSITION_MAP: Record<Disposition, true> = vocabularyMap(ISSUE_DISPOSITIONS);

/** see docs/specs/architecture/store-authority.md - issue.ts `LAST_ACTIVITY_SQL`: max nonnull registration / discovery / transition date. */
const ISSUE_LAST_ACTIVITY_SQL = `(select max(ts) from (
  select issues.registered_at as ts
  union all select o.discovered_at from occurrences o where o.issue_id = issues.id
  union all select t.occurred_at from issue_transitions t where t.issue_id = issues.id
))`;

const ISSUE_ORDER_SQL = `order by case issues.severity
    when 'critical' then 5 when 'high' then 4 when 'medium' then 3 when 'low' then 2 when 'nit' then 1 else 0 end desc,
  case when (${ISSUE_LAST_ACTIVITY_SQL}) is null then 1 else 0 end asc,
  (${ISSUE_LAST_ACTIVITY_SQL}) desc,
  issues.id asc`;

function bindIssueFilter(filter: IssueFilter): { where: string; params: unknown[] } {
  const clauses: string[] = [];
  const params: unknown[] = [];
  const disposition = filter.disposition ?? "open";
  if (!Object.hasOwn(ISSUE_DISPOSITION_MAP, disposition)) usage("disposition is not a contract vocabulary value");
  clauses.push("issues.disposition = ?");
  params.push(disposition);
  if (filter.kind !== undefined) {
    if (!Object.hasOwn(ISSUE_KIND_MAP, filter.kind)) usage("kind is not a contract vocabulary value");
    clauses.push("issues.kind = ?");
    params.push(filter.kind);
  }
  if (filter.severity !== undefined) {
    if (!Object.hasOwn(ISSUE_SEVERITY_MAP, filter.severity)) usage("severity is not a contract vocabulary value");
    clauses.push("issues.severity = ?");
    params.push(filter.severity);
  }
  if (filter.query !== undefined && filter.query !== "") {
    // see docs/specs/architecture/store-authority.md - Literal substring: bound parameter, never a LIKE/GLOB pattern.
    clauses.push(
      "(instr(lower(issues.title), lower(?)) > 0 or exists (select 1 from occurrences o where o.issue_id = issues.id and instr(lower(o.observed_behavior || char(10) || o.evidence_json || char(10) || o.location), lower(?)) > 0))",
    );
    params.push(filter.query, filter.query);
  }
  clauses.push(SWITCHED_NOT_PRESENTED_SQL);
  return { where: clauses.length ? `where ${clauses.join(" and ")}` : "", params };
}

function collaborationRevisionOn(db: StoreDb): number {
  const row = db.prepare("select revision from collaboration_meta where id = 1").get() as { revision?: unknown } | undefined;
  const revision = integer(row?.revision);
  if (revision === null) {
    throw new StoreError(
      "collaboration.unreadable",
      "The collaboration authority has no readable revision; this read cannot state the revision it answered at.",
    );
  }
  return revision;
}

function readIssuePage(db: StoreDb, filter: IssueFilter): IssuePage {
  const { limit, offset } = paging(filter.limit, filter.offset);
  const { where, params } = bindIssueFilter(filter);
  const storeRevision = collaborationRevisionOn(db);
  const totalRow = db.prepare(`select count(*) as n from issues ${where}`).get(...params) as { n: number };
  const rows = db
    .prepare(
      `select issues.id, issues.title, issues.kind, issues.severity, issues.disposition,
              issues.registered_at as registeredAt, issues.revision, issues.milestone_id as milestoneId,
              (${ISSUE_LAST_ACTIVITY_SQL}) as lastActivity
       from issues ${where} ${ISSUE_ORDER_SQL} limit ? offset ?`,
    )
    .all(...params, limit, offset) as Array<{
    id: string;
    title: string;
    kind: IssueKind;
    severity: Severity;
    disposition: Disposition;
    registeredAt: string | null;
    revision: number;
    lastActivity: string | null;
    milestoneId: string | null;
  }>;
  return {
    items: rows.map((row) => ({
      id: row.id,
      title: row.title,
      kind: row.kind,
      severity: row.severity,
      disposition: row.disposition,
      registeredAt: row.registeredAt,
      lastActivity: row.lastActivity,
      revision: row.revision,
      milestoneId: row.milestoneId,
    })),
    total: totalRow.n,
    storeRevision,
  };
}

function parseEvidenceText(json: string): string[] {
  try {
    const parsed = JSON.parse(json) as unknown;
    return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

function readIssueDetail(db: StoreDb, id: string): IssueDetail {
  assertIssueStoreActive(db);
  const milestoneColumn = ", milestone_id";
  const issue = db
    .prepare(
      `select id, title, kind, severity, disposition, impact, acceptance, owner, registered_at, closed_at, closure_note, created_at, updated_at, revision, provider, external_id, url, identity_key, issue_ref${milestoneColumn} from issues where id = ?`,
    )
    .get(id) as
    | {
        id: string;
        title: string;
        kind: IssueKind;
        severity: Severity;
        disposition: Disposition;
        impact: string;
        acceptance: string;
        owner: string | null;
        registered_at: string | null;
        closed_at: string | null;
        closure_note: string | null;
        created_at: string;
        updated_at: string;
        revision: number;
        provider: string;
        external_id: string | null;
        url: string | null;
        identity_key: string;
        milestone_id: string | null;
        issue_ref: string;
      }
    | undefined;
  if (!issue) throw new IssueError("issue.not-found", `Issue ${id} does not exist`);
  assertPresented(db, id);

  const occurrences = (
    db
      .prepare(
        "select id, occurrence_key, source_kind, source_identity, root_cause_key, acceptance_key, location, observed_behavior, evidence_json, discovered_at, recorded_at, imported from occurrences where issue_id = ? order by id asc",
      )
      .all(id) as Array<{
      id: number;
      occurrence_key: string;
      source_kind: string;
      source_identity: string;
      root_cause_key: string;
      acceptance_key: string;
      location: string;
      observed_behavior: string;
      evidence_json: string;
      discovered_at: string | null;
      recorded_at: string;
      imported: number;
    }>
  ).map((row) => ({
    id: row.id,
    occurrenceKey: row.occurrence_key,
    sourceKind: row.source_kind,
    sourceIdentity: row.source_identity,
    rootCauseKey: row.root_cause_key,
    acceptanceKey: row.acceptance_key,
    location: row.location,
    observedBehavior: row.observed_behavior,
    evidence: parseEvidenceText(row.evidence_json),
    discoveredAt: row.discovered_at,
    recordedAt: row.recorded_at,
    imported: row.imported === 1,
  }));

  const transitions = (
    db
      .prepare(
        "select id, from_disposition, to_disposition, actor, occurred_at, recorded_at, reason, evidence_json, imported, issue_revision from issue_transitions where issue_id = ? order by id asc",
      )
      .all(id) as Array<{
      id: number;
      from_disposition: string;
      to_disposition: string;
      actor: string | null;
      occurred_at: string | null;
      recorded_at: string;
      reason: string;
      evidence_json: string;
      imported: number;
      issue_revision: number;
    }>
  ).map((row) => ({
    id: row.id,
    fromDisposition: row.from_disposition,
    toDisposition: row.to_disposition,
    actor: row.actor,
    occurredAt: row.occurred_at,
    recordedAt: row.recorded_at,
    reason: row.reason,
    evidence: JSON.parse(row.evidence_json) as unknown,
    imported: row.imported === 1,
    issueRevision: row.issue_revision,
  }));

  // see docs/specs/architecture/store-authority.md - The prototype's Relations table has a `Title` column: the title of the other end of the
  // join, which is the issue this one is not.
  const relations = db
    .prepare(
      `select r.from_issue as fromIssue, r.relation, r.to_issue as toIssue, r.to_ref as toRef,
              (select i.title from issues i
                 where i.id = case when r.from_issue = ? then r.to_issue else r.from_issue end) as title
         from relations r where r.from_issue = ? or r.to_issue = ?`,
    )
    .all(id, id, id) as IssueDetail["relations"];

  const provenance = (
    db
      .prepare(
        "select id, kind, target, source_hash, origin, legacy_project, legacy_bucket, legacy_entry_id, legacy_json, imported_at from provenance where issue_id = ? order by id asc",
      )
      .all(id) as Array<{
      id: number;
      kind: string;
      target: string;
      source_hash: string;
      origin: "scoped" | "unscoped";
      legacy_project: string | null;
      legacy_bucket: string | null;
      legacy_entry_id: string | null;
      legacy_json: string | null;
      imported_at: string | null;
    }>
  ).map((row) => ({
    id: row.id,
    kind: row.kind,
    target: row.target,
    origin: row.origin,
    sourceHash: row.source_hash,
    legacyProject: row.legacy_project,
    legacyBucket: row.legacy_bucket,
    legacyEntryId: row.legacy_entry_id,
    legacyJson: row.legacy_json,
    importedAt: row.imported_at,
  }));

  return {
    id: issue.id,
    title: issue.title,
    kind: issue.kind,
    severity: issue.severity,
    disposition: issue.disposition,
    impact: issue.impact,
    acceptance: issue.acceptance,
    owner: issue.owner,
    registeredAt: issue.registered_at,
    closedAt: issue.closed_at,
    closureNote: issue.closure_note,
    createdAt: issue.created_at,
    updatedAt: issue.updated_at,
    revision: issue.revision,
    provider: issue.provider,
    externalId: issue.external_id,
    url: issue.url,
    identityKey: issue.identity_key,
    issueRef: issue.issue_ref,
    milestoneId: issue.milestone_id ?? null,
    occurrences,
    transitions,
    relations,
    provenance,
  };
}

// see docs/specs/architecture/store-authority.md - ---------------------------------------------------------------------------
// Dated history (store-authority.md, dashboard view reads)
// ---------------------------------------------------------------------------

/** see docs/specs/architecture/store-authority.md - Terminal dispositions: every one counts as retired. */
const TERMINAL_DISPOSITION_SQL = TERMINAL_DISPOSITIONS.map((value) => `'${value}'`).join(", ");

/** see docs/specs/architecture/store-authority.md
 * The UTC day of a recorded timestamp, or `null` when the stored lexeme has no
 * usable date -- an unknown date is counted, never imputed to the read time.
 * A date-only lexeme is already a day; a date-time is converted to UTC.
 */
function utcDay(timestamp: string | null): string | null {
  if (timestamp === null || timestamp === "") return null;
  if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(timestamp)) return timestamp;
  const parsed = new Date(timestamp);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

function readIssueFlow(db: StoreDb): IssueFlow {
  const captureRows = db
    .prepare(
      `select registered_at as at,
              exists (select 1 from occurrences o where o.issue_id = issues.id and o.imported = 1) as imported
       from issues`,
    )
    .all() as Array<{ at: string | null; imported: number }>;

  const closureRows = db
    .prepare(
      `select closed_at as at,
              exists (
                select 1 from issue_transitions t
                where t.issue_id = issues.id and t.imported = 1 and t.to_disposition = issues.disposition
              ) as imported
       from issues where disposition in (${TERMINAL_DISPOSITION_SQL})`,
    )
    .all() as Array<{ at: string | null; imported: number }>;

  const openRow = db
    .prepare(`select count(*) as n from issues where disposition = 'open' and ` + SWITCHED_NOT_PRESENTED_SQL)
    .get() as { n: number };

  type Day = { captured: number; retired: number; importedCaptured: number; importedRetired: number };
  const days = new Map<string, Day>();
  const dayOf = (date: string): Day => {
    const existing = days.get(date);
    if (existing !== undefined) return existing;
    const created: Day = { captured: 0, retired: 0, importedCaptured: 0, importedRetired: 0 };
    days.set(date, created);
    return created;
  };

  let unknownCaptureDates = 0;
  let unknownClosureDates = 0;
  for (const row of captureRows) {
    const date = utcDay(row.at);
    if (date === null) {
      unknownCaptureDates += 1;
      continue;
    }
    const day = dayOf(date);
    day.captured += 1;
    if (row.imported === 1) day.importedCaptured += 1;
  }
  for (const row of closureRows) {
    const date = utcDay(row.at);
    if (date === null) {
      unknownClosureDates += 1;
      continue;
    }
    const day = dayOf(date);
    day.retired += 1;
    if (row.imported === 1) day.importedRetired += 1;
  }

  const dates = [...days.keys()].sort();
  const buckets: IssueFlowBucket[] = [];
  let capturedCumulative = 0;
  let retiredCumulative = 0;
  for (const date of dates) {
    const day = days.get(date) as Day;
    capturedCumulative += day.captured;
    retiredCumulative += day.retired;
    const allImported =
      day.importedCaptured === day.captured &&
      day.importedRetired === day.retired &&
      day.importedCaptured + day.importedRetired > 0;
    buckets.push({
      date,
      capturedCumulative,
      retiredCumulative,
      openDifference: capturedCumulative - retiredCumulative,
      origin: allImported ? "register-history" : "store",
    });
  }

  return {
    buckets,
    unknownCaptureDates,
    unknownClosureDates,
    currentOpen: openRow.n,
    incompleteHistory: unknownCaptureDates > 0 || unknownClosureDates > 0,
  };
}

function toDocumentIdentity(summary: DocumentSummary): DocumentIdentityDTO {
  return {
    path: summary.path,
    commit: summary.commit,
    sha256: summary.sha256,
    title: summary.title,
    documentKind: summary.documentKind,
  };
}

function iterationOfCompass(path: string): string {
  const parts = path.split("/");
  return parts[parts.length - 2] ?? path;
}

/**
 * The plan document a plan row owns: the candidate whose Git path its frozen
 * input names, else the only candidate when the id is unambiguous. A plan with no
 * pin and a shared file name answers `null` — a basename is never proof of a
 * document's identity, so the read does not guess one.
 */
export function documentForPlan(
  candidates: readonly DocumentIdentityDTO[] | undefined,
  frozenPath: string | null,
): DocumentIdentityDTO | null {
  if (candidates === undefined) return null;
  if (frozenPath !== null) return candidates.find((candidate) => candidate.path === frozenPath) ?? null;
  return candidates.length === 1 ? (candidates[0] as DocumentIdentityDTO) : null;
}

/**
 * The document a registered plan file names, resolved through discovery (the same
 * reader `prepare` uses): a relative file is relative to the control harness root.
 * A file that names no plan document answers `null` — the caller then falls back
 * only to an unambiguous plan id, never to a same-named file.
 */
export function registeredPlanDocument(context: StoreContext, file: string): DocumentIdentityDTO | null {
  if (file === "") return null;
  const reference = isAbsolute(file) ? file : join(canonicalizeNearestExisting(context.harnessDir), file);
  try {
    return toDocumentIdentity(getDocument(context, { rootKind: "plans", path: reference }));
  } catch {
    return null;
  }
}

/**
 * A plan row's document: its registered file when the plan names one, else the
 * single candidate with that id. A registered file that is missing, unreadable or
 * outside the plans root keeps that absence — another plan that happens to share
 * the file name is never substituted for it.
 */
export function planDocumentFor(
  context: StoreContext,
  candidates: readonly DocumentIdentityDTO[] | undefined,
  registeredFile: string | undefined,
): DocumentIdentityDTO | null {
  if (registeredFile !== undefined) return registeredPlanDocument(context, registeredFile);
  return documentForPlan(candidates, null);
}

// see docs/specs/architecture/store-authority.md - ---------------------------------------------------------------------------
// Aggregated overview view
// ---------------------------------------------------------------------------

/**
 * see docs/specs/architecture/collaboration-authority.md - the overview aggregate.
 * The overview is a repository collaboration aggregate: open residuals, the
 * repository's milestones and the dated issue flow. It reads no projection and
 * no execution store, which is why an unavailable execution authority cannot
 * empty or break it.
 */
function readOverview(sources: StoreReadSources): OverviewDTO {
  const collaborationDb = sources.remote === null ? collaborationSource(sources) : null;
  const remote = sources.remote;
  const member = <T>(read: () => T): OverviewMember<T> => {
    try {
      return { state: "read", data: read() };
    } catch (error) {
      // see docs/specs/architecture/store-authority.md - A typed contract refusal keeps its class: the transport's error arm owns
      // it, and flattening it into a 200 payload would hide the refusal.
      if (error instanceof SddScriptError) throw error;
      return { state: "unavailable", reason: error instanceof Error ? error.message : String(error) };
    }
  };

  return {
    residuals:
      remote === null
        ? member(() => readResidualCounts(collaborationDb as StoreDb))
        : member(() => {
            const counts = remoteResidualCounts(remote);
            return { open: counts.open, bySeverity: counts.bySeverity as ResidualCounts };
          }),
    milestones:
      remote === null
        ? member(() => readMilestonesOn(collaborationDb as StoreDb))
        : member(() => remoteMilestones(remote)),
    issueFlow:
      remote === null
        ? member(() => readIssueFlow(collaborationDb as StoreDb))
        : member(() => remoteIssueFlow(remote)),
  };
}

/** see docs/specs/architecture/store-authority.md
 * Open residuals by severity: all five literals, and `open` is their sum (D20).
 */
function readResidualCounts(db: StoreDb): { open: number; bySeverity: ResidualCounts } {
  const bySeverity: ResidualCounts = { critical: 0, high: 0, medium: 0, low: 0, nit: 0 };
  const rows = db
    .prepare(
      `select severity, count(*) as n from issues where disposition = 'open' and ${SWITCHED_NOT_PRESENTED_SQL} group by severity`,
    )
    .all() as Array<{ severity: string; n: number }>;
  for (const row of rows) {
    if (Object.hasOwn(bySeverity, row.severity)) bySeverity[row.severity as keyof ResidualCounts] = row.n;
  }
  const open = bySeverity.critical + bySeverity.high + bySeverity.medium + bySeverity.low + bySeverity.nit;
  return { open, bySeverity };
}
