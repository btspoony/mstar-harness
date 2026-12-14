/** see packages/engine/src/application/store-read.ts - store-read.ts -- the issue-store READ boundary, whose rules are the execution state authority page's dashboard view reads section. One request = one read handle (`withStoreRead`): an optional lazy projection refresh for the views that need projected execution rows, then every view query inside ONE read transaction over committed store data. The view readers return DTOs only -- no source JSON is read or parsed here, and no filesystem probe happens in a view (source I/O is isolated in the projection refresh boundary, `refreshProjections`). Why the view SQL is written out here instead of calling `listIssues` / `getIssue`: those functions each open their OWN connection, which would break both requirements of that rule -- "one store handle per request" and one transaction that sees issue, projection and execution rows at the same point in time. The issue readers below therefore mirror `issue.ts` (`LAST_ACTIVITY_SQL`, `bindFilter`, `listIssues`, `getIssue`) statement for statement, and `store-read.test.ts` pins the two readers to the same answer so a future change to one side cannot drift silently. Refusals reuse the frozen vocabulary: `store.not-active` for a staged store, the issue domain's `issue.not-found` for an absent issue, and the engine's `SddScriptError(…, 2)` usage failure (the CLI's exit-2 / HTTP-400 class) for a request shape the contract does not define -- an unknown view, a missing required filter or an out-of-range page. */
import { createHash } from "node:crypto";
import type { DocumentKind, DocumentLifecycle } from "../kernel/documents.js";
import { assertIssueStoreActive } from "../domains/issue/issue.js";
import { readMilestonesOn } from "../domains/issue/milestone-store.js";
import {
  ISSUE_REF_PATTERN,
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
  remoteProjectList,
  remoteProjectListItem,
  remoteResidualCounts,
  type RemoteReadView,
} from "../domains/collaboration/collaboration-remote-read.js";
import { resolveCollaborationLocation, type CollaborationLocation } from "../kernel/collaboration-identity.js";
import {
  DocumentError,
  getDocument,
  listDocuments,
  type DocumentFailure,
  type DocumentRootKind,
  type DocumentSummary,
} from "../kernel/documents.js";
import { ProjectionError, refreshProjections, type ProjectionFreshness, type SourceDiagnostic } from "./projection.js";
import { SddScriptError } from "../domains/workflow/sdd.js";
import { legacyRetirementStarted, openStore, StoreError, type StoreContext, type StoreDb, type StoreHandle } from "../kernel/store-db.js";
import { isAbsolute, join } from "node:path";
import type { Severity } from "../kernel/core.js";
import {
  ExecutionError,
  ISSUE_DISPOSITIONS,
  ISSUE_KINDS,
  ISSUE_SEVERITIES,
  IssueError,
  SWITCHED_NOT_PRESENTED_SQL,
  TERMINAL_DISPOSITIONS,
  assertPresented,
  deliveryBranchOf,
  rowPlanId,
  vocabularyMap,
  type Disposition,
  type ExecutionTransaction,
  type IssueDetail,
  type IssueFilter,
  type IssueKind,
  type IssuePage,
  type MilestoneRead,
  type ProviderOnlyIssue,
  type StoreReadQuery as KernelStoreReadQuery,
  type StoreReadSourcesShape,
  type WorkflowBranchAnchors,
} from "../kernel/contracts.js";
import { isPlainObject } from "../kernel/coordination-primitives.js";
import { assertActiveExecutionAuthority } from "../kernel/uow.js";
import { readExecutionStateGraph, type ExecutionPlanView, type ExecutionState } from "../domains/workflow/execution-store.js";
import { canonicalizeNearestExisting } from "../kernel/path.js";
import { WORKFLOW_TERMINAL_STATUSES } from "../domains/workflow/workflow.js";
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
 * request never requested projected rows -- a collaboration view, and also the
 * runtime view, which reads the live execution graph instead of the projection:
 * the null members are an absence of observation, not a health verdict.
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
export type ExecutionObservation =
  | { asOf: string; storeId: string; epoch: number; revision: number }
  | { asOf: null; code: string };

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

/** The corpus roots the workflow and iteration views consume, so no other root can change their rows. */
const DOCUMENT_VIEW_ROOTS: readonly DocumentRootKind[] = ["plans", "iterations"];

/** The compass file name the corpus convention fixes; the kernel derives `documentKind: "compass"` from it. */
const COMPASS_DOCUMENT = "delivery-compass.md";

/**
 * The record a failed document addresses, by the id the view asks for: the plan file's
 * stem (the plans listing keys by it), or the iteration directory a compass lives in.
 *
 * shortcut: both are path-convention identities, not the declaration facts the views key rows by, so a
 * failed `iterations/<dir>/delivery-compass.md` that declares another `iteration_id`, or a failed plan
 * file whose row registers a different path, is addressed under its path name and its detail answers
 * 404 or a stale row instead of refusing. upgrade: derive the addressed id from the row's declaration.
 */
function addressedIdOf(failure: DocumentFailure): string | undefined {
  const name = failure.path.split("/").pop() ?? failure.path;
  if (failure.rootKind === "plans") return name.replace(/\.md$/i, "");
  if (failure.rootKind === "iterations" && name.toLowerCase() === COMPASS_DOCUMENT) return iterationOfCompass(failure.path);
  return undefined;
}

function compassIterationId(summary: DocumentSummary): string | null {
  if (summary.rootKind !== "iterations" || summary.documentKind !== "compass") return null;
  return summary.iterationId ?? iterationOfCompass(summary.path);
}

async function registeredIterationCompasses(context: StoreContext): Promise<Array<{ iterationId: string; compassRef: string }>> {
  const declared: Array<{ iterationId: string; compassRef: string }> = [];
  let handle: StoreHandle;
  try {
    handle = await openStore(context, "read");
  } catch {
    return declared;
  }
  try {
    const rows = handle.db.prepare(
      "select h.state_json from execution_workflows h join execution_registry r on r.workflow_id = h.workflow_id order by h.workflow_id",
    ).all() as Array<{ state_json: string }>;
    for (const row of rows) {
      let state: unknown;
      try {
        state = JSON.parse(row.state_json);
      } catch {
        continue;
      }
      if (!isPlainObject(state) || state.type !== "iteration") continue;
      const compassRef = text(state.compass_ref);
      const iterationId = text(state.id);
      if (compassRef !== null && iterationId !== null) declared.push({ iterationId, compassRef });
    }
  } catch {
    return declared;
  } finally {
    handle.close();
  }
  return declared;
}

async function discoverDocuments(context: StoreContext): Promise<DocumentSnapshot> {
  const failures: DocumentFailureRecord[] = [];
  const structural: DocumentFailure[] = [];
  const listed = listDocuments(context, {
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
  const registered = await registeredIterationCompasses(context);
  // see docs/knowledge/architecture-patterns/stored-authority-pointer-traps.md
  const registeredRefs = new Map(registered.map((declared) => [declared.iterationId, declared.compassRef]));
  const documents = registeredRefs.size === 0
    ? listed
    : listed.filter((document) => {
        const iterationId = compassIterationId(document);
        return iterationId === null || !registeredRefs.has(iterationId);
      });
  for (const declared of registered) {
    try {
      const detail = getDocument(context, { rootKind: "iterations", path: declared.compassRef, declared: true });
      if (detail.iterationId !== declared.iterationId) {
        failures.push({
          rootKind: "iterations",
          path: declared.compassRef,
          code: "document.unreadable",
          message: `the registered compass declares ${detail.iterationId ?? "no iteration_id"}, not ${declared.iterationId}; fix the frontmatter`,
          addressedId: declared.iterationId,
        });
        continue;
      }
      documents.push(detail);
    } catch (error) {
      if (!(error instanceof DocumentError)) throw error;
      failures.push({
        rootKind: "iterations",
        path: declared.compassRef,
        code: error.code,
        message: error.detail,
        addressedId: declared.iterationId,
      });
    }
  }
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

/** Dashboard views (store-authority.md, dashboard view reads). */
export type DashboardView =
  | "issues"
  | "issue-detail"
  | "workflows"
  | "workflow-detail"
  | "iterations"
  | "iteration-detail"
  | "runtime"
  | "projects"
  | "issue-flow"
  | "milestones"
  | "overview";

/**
 * Request filters. Only the fields a view needs are read: `id` for the three
 * detail views, `issue` for the issue list, `projectId` for the project-scoped
 * views, and `limit`/`offset` for the four lists.
 */
export type DashboardFilters = {
  id?: string;
  projectId?: string;
  issue?: IssueFilter;
  limit?: number;
  offset?: number;
};

// see docs/specs/architecture/store-authority.md - ---------------------------------------------------------------------------
// DTOs (dashboard view reads: plain data, no raw HTML/Markdown, no filesystem probe)
// ---------------------------------------------------------------------------

/**
 * Git document identity as disclosed on a dashboard DTO: the content-addressed
 * facts discovery derives, never a registry row.
 */
export type DocumentIdentityDTO = {
  path: string;
  commit: string | null;
  sha256: string;
  title: string;
  documentKind: DocumentKind;
};

/**
 * Explicit join disclosure (dashboard view reads): a projection that never published is
 * an explicit unavailable badge, not a guessed set of rows.
 */
export type DashboardBadge = "execution-unavailable";

export type MilestoneDTO = { milestone: string; target: string | null; status: string | null };

export type CompassDTO = {
  iterationId: string;
  summary: string | null;
  milestones: MilestoneDTO[];
  startedAt: string | null;
  endedAt: string | null;
  status: string | null;
};

export type LeaseDTO = {
  workflowId: string;
  planId: string;
  kind: "execution" | "integration-merge";
  holder: string | null;
  worktreePath: string | null;
  expiresAt: string | null;
};

export type WorkflowPlanDTO = {
  workflowId: string;
  planId: string;
  status: string | null;
  progress: string | null;
  phase: string | null;
  doneAt: string | null;
  inputPinCommit: string | null;
  document: DocumentIdentityDTO | null;
  leases: LeaseDTO[];
  badges: DashboardBadge[];
};

/** One workflow: the execution projection joined to the Git document that carries it. */
export type WorkflowDTO = {
  id: string;
  type: string;
  status: string;
  phase: string | null;
  startedAt: string | null;
  endedAt: string | null;
  updatedAt: string | null;
  branch: {
    base: string | null;
    source: string | null;
    target: string | null;
  };
  activeRegistration: boolean;
  document: DocumentIdentityDTO | null;
  plans: WorkflowPlanDTO[];
  badges: DashboardBadge[];
};

export type TerminalUnregisteredDTO = { id: string; status: "completed" | "stopped" | "failed"; revision: number };
export type TerminalAdoptionDTO = {
  id: string; status: "completed" | "stopped" | "failed"; revision: number;
  lifecycle_adopted_at: string; adopt_reason: string; actor_session_id: string; operation_id: string;
};
export type WorkflowListDTO = { items: WorkflowDTO[]; total: number; terminalUnregistered?: TerminalUnregisteredDTO[]; terminalAdoptions?: TerminalAdoptionDTO[] };

export type IterationPlanDTO = {
  planId: string;
  document: DocumentIdentityDTO | null;
  /** see docs/specs/architecture/store-authority.md - The projection's plan row, when a workflow carries one for this plan. */
  execution: {
    workflowId: string;
    status: string | null;
    progress: string | null;
    phase: string | null;
    doneAt: string | null;
  } | null;
  inputPinCommit: string | null;
  badges: DashboardBadge[];
};

/**
 * The iteration lifecycle steps a store read can prove: Start / Execute /
 * Close / PR delivery. Step 5 (Merge ready) has no store row -- the merge
 * happens outside the harness -- so it is never the answer.
 */
export type IterationGateStep = 1 | 2 | 3 | 4;

/**
 * The iteration's EXECUTION lifecycle, derived from its iteration workflow
 * (contract C1): `active` while the workflow is active-registered, the
 * projected terminal status otherwise, and the literal `"none"` when the
 * iteration has no projected workflow row at all.
 */
export type IterationExecutionLifecycle = "active" | "completed" | "stopped" | "failed" | "none";

/**
 * One iteration. Its identity is the compass document Git discovery finds under
 * `{ITERATION_DIR}`; plan membership is the compass frontmatter's own record,
 * and the execution projection only adds the execution overlay.
 */
export type IterationDTO = {
  iterationId: string;
  document: DocumentIdentityDTO | null;
  compass: CompassDTO | null;
  workflow: { id: string; status: string; phase: string | null; activeRegistration: boolean } | null;
  /** see docs/specs/architecture/store-authority.md - Execution lifecycle from the workflow (C1): `"none"` when there is no workflow row. */
  executionLifecycle: IterationExecutionLifecycle;
  plans: IterationPlanDTO[];
  /** see docs/specs/architecture/store-authority.md
   * The furthest step the store proves, or null for two causes: the iteration
   * records no compass, or no execution projection has been published. The
   * `badges` member tells them apart -- "execution-unavailable" is the second.
   */
  gateStep: IterationGateStep | null;
  badges: DashboardBadge[];
};

export type IterationListDTO = { items: IterationDTO[]; total: number };

/**
 * One project and its current open-issue count. `project` is `null` when the read
 * holds no collaboration project row for the id it counted issues for: a project
 * id in a selection or an issue is scope evidence, never an identity, so this DTO
 * never invents a title or a lifecycle for it.
 */
export type ProjectListItem = {
  projectId: string;
  project: {
    id: string;
    title: string;
    description: string | null;
    lifecycle: DocumentLifecycle | null;
    kind?: "project";
    relativePath?: string | null;
    revision?: number;
    registeredAt?: string | null;
    updatedAt?: string | null;
  } | null;
  openIssues: number;
};

export type ProjectListDTO = { items: ProjectListItem[]; total: number };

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
 * One member of an aggregate read: the authority answered (`read`), no subject
 * resolved (`not-applicable`), or the read failed (`unavailable`, the store's
 * own message). Never a flattened null, so one failed member degrades only
 * itself.
 */
export type OverviewMember<T> =
  | { readonly state: "read"; readonly data: T }
  | { readonly state: "not-applicable"; readonly reason: string }
  | { readonly state: "unavailable"; readonly reason: string };

/** The five closed severity literals, always all present, never omitted. */
export type ResidualCounts = { critical: number; high: number; medium: number; low: number; nit: number };

/**
 * The aggregated "what is the state right now" read: one collaboration
 * snapshot's worth of projects, open residuals, the resolved project's
 * milestones and the dated issue flow.
 *
 * Collaboration-only by construction: disposable execution data (the
 * projection, the current graph) is never a member here, so an unavailable
 * execution store cannot break or silently empty this page.
 */
export type OverviewDTO = {
  /** see docs/specs/architecture/store-authority.md
   * The project these members resolve for, or `null` when none does. The prototype's
   * Milestones head states it (`engine`); the milestones below are that project's.
   */
  projectId: string | null;
  /** see docs/specs/architecture/store-authority.md
   * The collaboration project list with each project's open-issue count, scoped by
   * `projectId` when one resolves so the row states the same project the other
   * members of this read answer for.
   */
  projects: OverviewMember<ProjectListDTO>;
  /** see docs/specs/architecture/store-authority.md
   * Open residuals by severity plus the reconciling total (the sum of the five),
   * scoped by `projectId` when one resolves.
   */
  residuals: OverviewMember<{ open: number; bySeverity: ResidualCounts }>;
  /** see docs/specs/architecture/store-authority.md - The resolved project's milestone grouping. */
  milestones: OverviewMember<MilestoneRead>;
  /** see docs/specs/architecture/store-authority.md - The dated issue flow with its own incomplete-history disclosure. */
  issueFlow: OverviewMember<IssueFlow>;
};

/**
 * One plan row of the CURRENT execution graph, as a display fact set: status,
 * progress summary, completion instant and the plan file the row names. The
 * row's coordination block, frozen input, delivery route, lease and CAS
 * revision stay in the engine -- a display read publishes no mutation
 * credential.
 */
export type RuntimePlanDTO = {
  planId: string;
  status: string | null;
  progress: string | null;
  doneAt: string | null;
  file: string | null;
};

/**
 * One active-registered workflow of the CURRENT execution graph. This is the
 * graph as committed right now -- not the disposable projection -- reduced to
 * the facts a screen states: identity, lifecycle header, branch anchors and the
 * plan rows. The coordinator session, integration lease, execution tokens and
 * the raw graph never leave the engine.
 */
export type RuntimeWorkflowDTO = {
  id: string;
  type: string;
  status: string;
  phase: string | null;
  startedAt: string | null;
  endedAt: string | null;
  updatedAt: string | null;
  branch: {
    base: string | null;
    source: string | null;
    target: string | null;
  };
  plans: RuntimePlanDTO[];
};

/**
 * A terminal row the lifecycle adoption recorded, as a display fact: the
 * adopting session and the operation id stay in the engine.
 */
export type RuntimeTerminalAdoptionDTO = {
  id: string;
  status: "completed" | "stopped" | "failed";
  revision: number;
  lifecycle_adopted_at: string;
  adopt_reason: string;
};

/**
 * The runtime view: a paged, display-only read of the current execution graph.
 * Terminals outside the active registry are disclosed so a screen can show the
 * work the graph no longer lists, and the request's own `execution` observation
 * (with its revision) is the read's evidence -- the graph's CAS tokens are not
 * republished.
 */
export type RuntimeDTO = {
  items: RuntimeWorkflowDTO[];
  total: number;
  terminalUnregistered: TerminalUnregisteredDTO[];
  terminalAdoptions: RuntimeTerminalAdoptionDTO[];
};

/** The DTO each dashboard view answers with. */
export type DashboardViewData = {
  issues: IssuePage;
  "issue-detail": IssueDetail | ProviderOnlyIssue;
  workflows: WorkflowListDTO;
  "workflow-detail": WorkflowDTO | null;
  iterations: IterationListDTO;
  "iteration-detail": IterationDTO | null;
  runtime: RuntimeDTO;
  projects: ProjectListDTO;
  "issue-flow": IssueFlow;
  /** see packages/engine/src/application/store-read.ts - collaboration-only: no execution store needed. */
  milestones: MilestoneRead;
  overview: OverviewDTO;
};

/** see docs/specs/architecture/store-authority.md - Which views refresh projected execution rows (the projection-observation rule). */
const DASHBOARD_VIEWS: Record<DashboardView, { needsProjection: boolean }> = {
  issues: { needsProjection: false },
  "issue-detail": { needsProjection: false },
  workflows: { needsProjection: true },
  "workflow-detail": { needsProjection: true },
  iterations: { needsProjection: true },
  "iteration-detail": { needsProjection: true },
  projects: { needsProjection: false },
  "issue-flow": { needsProjection: false },
  // see packages/engine/src/application/store-read.ts - purely collaboration, so no projection and no execution store.
  milestones: { needsProjection: false },
  // see docs/specs/architecture/store-authority.md - Reads the live execution graph inside the transaction the handle already
  // owns, so it never refreshes the projection it does not serve.
  runtime: { needsProjection: false },
  // see docs/specs/architecture/store-authority.md - A collaboration aggregate only: it joins non-projected collaboration tables,
  // so it neither takes the projection refresh nor opens the execution store.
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

/** see docs/specs/architecture/store-authority.md - JSON text a projection column carries; a malformed value is empty, never a crash. */
function parseJsonArray<T>(value: unknown): T[] {
  if (typeof value !== "string" || value === "") return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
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
        (state === "staged" && legacyRetirementStarted(handle.db)
          ? "This staged store belongs to `mstar store init --discard-legacy`: finish or retry that discard " +
            "(`mstar store init --discard-legacy --harness <abs>`), then retry."
          : "Finish the reviewed activation with `mstar store activate --manifest <migration.json> --operator <name>`, " +
            "or initialize a fresh execution store and recover work items from Git and collaboration; then retry."),
    );
  }
  const row = handle.db.prepare("select revision from store_meta where id = 1").get() as { revision?: unknown } | undefined;
  const revision = integer(row?.revision);
  if (revision === null) {
    throw new StoreReadError("store.not-active", "store_meta is missing; the store cannot serve reads");
  }
  return { asOf, storeId: handle.storeId, epoch: handle.epoch, revision };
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
          remoteView = await openRemoteReadView(context, query.collaboration?.projectIds, remoteLocation);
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
            ? remoteCollaborationObservation(remoteView, scope, query.collaboration?.projectIds)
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
    filter.projectId ?? "*",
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
  const projectId = text(filters.projectId);
  const narrowed = (id: string | null): readonly string[] | undefined => (id === null ? undefined : [id]);
  switch (view) {
    case "issues": {
      const issue = filters.issue ?? {};
      return {
        documents: "not-requested",
        collaboration: { scope: { kind: "query", key: issuePageKey(issue) }, required: true, projectIds: narrowed(issue.projectId ?? null) },
        execution: "not-requested",
      };
    }
    case "issue-detail": {
      const id = requireId(filters, "issue-detail");
      return {
        documents: "not-requested",
        collaboration: {
          scope: { kind: "query", key: `issue:${id}` },
          required: true,
          projectIds: ISSUE_REF_PATTERN.test(id) ? undefined : narrowed(projectId),
        },
        execution: "not-requested",
      };
    }
    case "projects":
      return { documents: "not-requested", collaboration: { scope: { kind: "query", key: "projects" }, required: true }, execution: "not-requested" };
    case "issue-flow":
      return { documents: "not-requested", collaboration: { scope: { kind: "query", key: `issue-flow:${projectId ?? "*"}` }, required: true, projectIds: narrowed(projectId) }, execution: "not-requested" };
    case "milestones": {
      // see packages/engine/src/application/store-read.ts - a milestone grouping belongs to one project.
      if (projectId === null) usage("the milestones view requires a project");
      return {
        documents: "not-requested",
        collaboration: { scope: { kind: "milestone", key: projectId }, required: true, projectIds: [projectId] },
        execution: "not-requested",
      };
    }
    case "workflows":
      return { documents: "required", collaboration: null, execution: "required" };
    case "workflow-detail":
      requireId(filters, "workflow-detail");
      return { documents: "required", collaboration: null, execution: "required" };
    case "iterations":
      return { documents: "required", collaboration: null, execution: "required" };
    case "iteration-detail":
      requireId(filters, "iteration-detail");
      return { documents: "required", collaboration: null, execution: "required" };
    case "runtime":
      // see docs/specs/architecture/store-authority.md - the live graph is execution-only: no corpus scan and no collaboration
      // authority, so a broken document corpus or an unconfigured store cannot keep this view from answering.
      return { documents: "not-requested", collaboration: null, execution: "required" };
    case "overview":
      // see docs/specs/architecture/store-authority.md - collaboration-only: documents and the execution store are not part of
      // this read, so an unreadable corpus or an unmigrated store degrades nothing here.
      return { documents: "not-requested", collaboration: { scope: { kind: "query", key: `overview:${projectId ?? "*"}` }, required: true, projectIds: narrowed(projectId) }, execution: "not-requested" };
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
export function queryIssueFlow(projectId?: string): StoreReadQuery<IssueFlow> {
  const scoped = projectId === undefined ? undefined : text(projectId);
  if (projectId !== undefined && scoped === null) usage("projectId must be a non-empty id");
  return {
    view: "issue-flow",
    needsProjection: false,
    documents: "not-requested",
    collaboration: {
      scope: { kind: "query", key: `issue-flow:${scoped ?? "*"}` },
      required: true,
      projectIds: scoped === null || scoped === undefined ? undefined : [scoped],
    },
    execution: "not-requested",
    run: (sources) => ({
      data:
        sources.remote === null
          ? readIssueFlow(collaborationSource(sources), scoped ?? undefined)
          : remoteIssueFlow(sources.remote, scoped ?? undefined),
    }),
  };
}

const OPEN_ISSUE_PREVIEW_LIMIT = 10;

/**
 * One scoped open-issue snapshot: the total, the grouping by severity and by
 * project, and the panel's bounded preview rows. Read completeness (collaboration-authority.md):
 * a rollup's totals are SQL aggregates over ONE collaboration snapshot (never a
 * retry over paging tables), and the preview is never the count source.
 */
export type OpenIssueRollup = {
  totalOpen: number;
  bySeverity: Record<string, number>;
  byProject: Record<string, number>;
  recent: IssuePage["items"];
};

function readOpenIssueRollup(db: StoreDb, projectId?: string): OpenIssueRollup {
  const where =
    `where issues.disposition = 'open' and ${SWITCHED_NOT_PRESENTED_SQL}` +
    `${projectId === undefined ? "" : " and issues.project_id = ?"}`;
  const params = projectId === undefined ? [] : [projectId];
  const bySeverity: Record<string, number> = {};
  for (const severity of ISSUE_SEVERITIES) bySeverity[severity] = 0;
  const severities = db
    .prepare(`select issues.severity as severity, count(*) as count from issues ${where} group by issues.severity`)
    .all(...params) as Array<{ severity: string; count: number }>;
  for (const row of severities) bySeverity[row.severity] = row.count;
  const byProject: Record<string, number> = {};
  const projects = db
    .prepare(`select issues.project_id as projectId, count(*) as count from issues ${where} group by issues.project_id order by issues.project_id asc`)
    .all(...params) as Array<{ projectId: string; count: number }>;
  for (const row of projects) byProject[row.projectId] = row.count;
  const total = db.prepare(`select count(*) as count from issues ${where}`).get(...params) as { count: number };
  return {
    totalOpen: total.count,
    bySeverity,
    byProject,
    recent: readIssuePage(db, {
      disposition: "open",
      limit: OPEN_ISSUE_PREVIEW_LIMIT,
      ...(projectId === undefined ? {} : { projectId }),
    }).items,
  };
}

/**
 * The open-issue rollup as one read request: repository-wide, or one project.
 * Every statement runs inside the request's single collaboration read
 * transaction, so the total, the grouping and the preview cannot be joined
 * across generations.
 */
export function queryOpenIssueRollup(projectId?: string): StoreReadQuery<OpenIssueRollup> {
  if (projectId !== undefined && (typeof projectId !== "string" || projectId.trim() === "")) {
    usage("projectId must be a non-empty id");
  }
  const scoped = projectId === undefined ? undefined : projectId.trim();
  const scope: CollaborationScope =
    scoped === undefined ? { kind: "repository", key: "open-issues:repository" } : { kind: "project", key: scoped };
  return {
    view: "open-issue-rollup",
    needsProjection: false,
    documents: "not-requested",
    collaboration: { scope, required: true, ...(scoped === undefined ? {} : { projectIds: [scoped] }) },
    execution: "not-requested",
    run: (sources) => ({
      data:
        sources.remote === null
          ? readOpenIssueRollup(collaborationSource(sources), scoped)
          : readRemoteOpenIssueRollup(sources.remote, scoped),
    }),
  };
}

function readRemoteOpenIssueRollup(view: RemoteReadView, projectId: string | undefined): OpenIssueRollup {
  const counts = remoteResidualCounts(view, projectId);
  return {
    totalOpen: counts.open,
    bySeverity: counts.bySeverity,
    byProject: counts.byProject,
    recent: remoteIssuePage(view, {
      disposition: "open",
      limit: OPEN_ISSUE_PREVIEW_LIMIT,
      ...(projectId === undefined ? {} : { projectId }),
    }).items,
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

function executionSource(sources: StoreReadSources): StoreDb {
  if (sources.execution === null) {
    throw new StoreError("store.not-initialized", "This view requires the execution authority, which was not opened for this read.");
  }
  return sources.execution.db;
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
        : remoteIssueRead(sources.remote, requireId(filters, "issue-detail"), text(filters.projectId) ?? undefined).detail;
    case "workflows":
      return readWorkflowList(sources, filters);
    case "workflow-detail":
      return readWorkflowDetail(sources, filters);
    case "iterations":
      return readIterationList(sources, filters);
    case "iteration-detail":
      return readIterationDetail(sources, filters);
    case "runtime":
      return readRuntime(sources, filters);
    case "projects":
      return readProjectList(sources);
    case "issue-flow":
      return sources.remote === null
        ? readIssueFlow(collaborationSource(sources), text(filters.projectId) ?? undefined)
        : remoteIssueFlow(sources.remote, text(filters.projectId) ?? undefined);
    case "milestones": {
      const projectId = text(filters.projectId) as string;
      return sources.remote === null
        ? readMilestonesOn(collaborationSource(sources), projectId)
        : remoteMilestones(sources.remote, projectId);
    }
    case "overview":
      return readOverview(sources, filters);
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
  if (filter.projectId !== undefined) {
    if (text(filter.projectId) === null) usage("projectId must be a non-empty id");
    clauses.push("issues.project_id = ?");
    params.push(filter.projectId);
  }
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
  // see docs/specs/architecture/store-authority.md - The prototype's head reads `26 open across 4 projects`: the span of the result set, not
  // of the page. One extra aggregate, so a paged read can still state it.
  const spanRow = db
    .prepare(`select count(distinct project_id) as n from issues ${where}`)
    .get(...params) as { n: number };
  const rows = db
    .prepare(
      `select issues.id, issues.project_id as projectId, issues.title, issues.kind, issues.severity, issues.disposition,
              issues.registered_at as registeredAt, issues.revision, issues.milestone_id as milestoneId,
              (${ISSUE_LAST_ACTIVITY_SQL}) as lastActivity
       from issues ${where} ${ISSUE_ORDER_SQL} limit ? offset ?`,
    )
    .all(...params, limit, offset) as Array<{
    id: string;
    projectId: string;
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
      projectId: row.projectId,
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
    projectCount: spanRow.n,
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
      `select id, project_id, title, kind, severity, disposition, impact, acceptance, owner, registered_at, closed_at, closure_note, created_at, updated_at, revision, provider, external_id, url, identity_key, issue_ref${milestoneColumn} from issues where id = ?`,
    )
    .get(id) as
    | {
        id: string;
        project_id: string;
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

  const projectMoves = (
    db
      .prepare(
        "select from_project_id, to_project_id, actor, reason, occurred_at, issue_revision from issue_project_moves where issue_id = ? order by id asc",
      )
      .all(id) as Array<{
      from_project_id: string;
      to_project_id: string;
      actor: string;
      reason: string;
      occurred_at: string;
      issue_revision: number;
    }>
  ).map((row) => ({
    fromProject: row.from_project_id,
    toProject: row.to_project_id,
    actor: row.actor,
    reason: row.reason,
    occurredAt: row.occurred_at,
    issueRevision: row.issue_revision,
  }));

  return {
    id: issue.id,
    projectId: issue.project_id,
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
    projectMoves,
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

function readIssueFlow(db: StoreDb, projectId: string | undefined): IssueFlow {
  const scope = projectId === undefined ? "" : "where project_id = ?";
  const scopeParams = projectId === undefined ? [] : [projectId];

  const captureRows = db
    .prepare(
      `select registered_at as at,
              exists (select 1 from occurrences o where o.issue_id = issues.id and o.imported = 1) as imported
       from issues ${scope}`,
    )
    .all(...scopeParams) as Array<{ at: string | null; imported: number }>;

  const closureRows = db
    .prepare(
      `select closed_at as at,
              exists (
                select 1 from issue_transitions t
                where t.issue_id = issues.id and t.imported = 1 and t.to_disposition = issues.disposition
              ) as imported
       from issues ${scope ? `${scope} and` : "where"} disposition in (${TERMINAL_DISPOSITION_SQL})`,
    )
    .all(...scopeParams) as Array<{ at: string | null; imported: number }>;

  const openRow = db
    .prepare(
      `select count(*) as n from issues ${scope ? `${scope} and` : "where"} disposition = 'open' and ` +
        SWITCHED_NOT_PRESENTED_SQL,
    )
    .get(...scopeParams) as { n: number };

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

function iterationDocuments(sources: StoreReadSources): Map<string, DocumentIdentityDTO> {
  const byId = new Map<string, DocumentIdentityDTO>();
  for (const summary of sources.documents) {
    const iterationId = compassIterationId(summary);
    if (iterationId === null) continue;
    if (!byId.has(iterationId)) byId.set(iterationId, toDocumentIdentity(summary));
  }
  return byId;
}

function planDocuments(sources: StoreReadSources): Map<string, DocumentIdentityDTO[]> {
  const byId = new Map<string, DocumentIdentityDTO[]>();
  for (const summary of sources.documents) {
    if (summary.rootKind !== "plans") continue;
    const planId = (summary.path.split("/").pop() ?? summary.path).replace(/\.md$/i, "");
    const list = byId.get(planId) ?? [];
    list.push(toDocumentIdentity(summary));
    byId.set(planId, list);
  }
  for (const list of byId.values()) list.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  return byId;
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
 * see docs/specs/architecture/collaboration-authority.md - The project list, each row carrying its own open-issue count.
 *
 * `projectId` narrows the list to that one project, so a scoped read answers the
 * same span its residual count, milestones and issue flow do. The local lane and
 * the remote lane therefore answer one project the same way; `total` is the
 * narrowed list's own length in both.
 */
function readProjectListOn(db: StoreDb, projectId?: string): ProjectListDTO {
  const scope = projectId === undefined ? "" : " where project_ids.id = ?";
  const statement = db.prepare(
    `with project_ids as (
       select project_id as id from projects
       union select project_id as id from issues
     )
     select project_ids.id as id, projects.title, projects.description, projects.relative_path,
            projects.lifecycle, projects.revision, projects.registered_at, projects.updated_at,
            count(issues.id) as open_issues
     from project_ids
     left join projects on projects.project_id = project_ids.id
     left join issues on issues.project_id = project_ids.id and issues.disposition = 'open'
       and ${SWITCHED_NOT_PRESENTED_SQL}
     ${scope}
     group by project_ids.id
     order by coalesce(projects.title, project_ids.id) asc, project_ids.id asc`,
  );
  const rows = (projectId === undefined ? statement.all() : statement.all(projectId)) as Array<{
    id: string;
    title: string | null;
    description: string | null;
    relative_path: string | null;
    lifecycle: DocumentLifecycle | null;
    revision: number | null;
    registered_at: string | null;
    updated_at: string | null;
    open_issues: number;
  }>;
  const items = rows.map((row) => ({
    projectId: row.id,
    project:
      row.title === null
        ? null
        : {
            kind: "project" as const,
            id: row.id,
            title: row.title,
            description: row.description,
            relativePath: row.relative_path,
            lifecycle: row.lifecycle ?? "active",
            revision: row.revision ?? 1,
            registeredAt: row.registered_at,
            updatedAt: row.updated_at,
          },
    openIssues: row.open_issues,
  }));
  return { items, total: items.length };
}

function readProjectList(sources: StoreReadSources): ProjectListDTO {
  return sources.remote === null ? readProjectListOn(collaborationSource(sources)) : remoteProjectList(sources.remote);
}

/**
 * One project row, or `null` when no project backs that id.
 *
 * Scoped to the requested id by construction: an unreadable SIBLING project cannot turn
 * this answer into a refusal, which is what a whole-list lookup would do in remote mode.
 */
export async function readProjectRow(
  context: StoreContext,
  projectId: string,
): Promise<ProjectListDTO["items"][number] | null> {
  const envelope = await withStoreRead(context, queryProjectRow(projectId));
  return envelope.data;
}

/** see packages/engine/src/application/store-read.ts - a single-project read: collaboration only. */
function queryProjectRow(projectId: string): StoreReadQuery<ProjectListDTO["items"][number] | null> {
  return {
    view: "projects",
    needsProjection: false,
    documents: "not-requested",
    collaboration: { scope: { kind: "query", key: `project:${projectId}` }, required: true, projectIds: [projectId] },
    execution: "not-requested",
    run: (sources) => ({
      data:
        sources.remote === null
          ? projectRowOn(collaborationSource(sources), projectId)
          : remoteProjectRow(sources.remote, projectId),
    }),
  };
}

/** see packages/engine/src/application/store-read.ts - `null` when no project row backs the id. */
function projectRowOn(db: StoreDb, projectId: string): ProjectListDTO["items"][number] | null {
  const row = db
    .prepare(
      `select projects.project_id as id, projects.title as title, projects.description, projects.relative_path,
              projects.lifecycle, projects.revision, projects.registered_at, projects.updated_at,
              (select count(*) from issues where issues.project_id = projects.project_id and issues.disposition = 'open'
                 and ${SWITCHED_NOT_PRESENTED_SQL}) as open_issues
       from projects where projects.project_id = ?`,
    )
    .get(projectId) as
    | {
        id: string;
        title: string;
        description: string | null;
        relative_path: string;
        lifecycle: DocumentLifecycle;
        revision: number;
        registered_at: string;
        updated_at: string;
        open_issues: number;
      }
    | undefined;
  if (row === undefined) return null;
  return {
    projectId: row.id,
    project: {
      kind: "project",
      id: row.id,
      title: row.title,
      description: row.description,
      relativePath: row.relative_path,
      lifecycle: row.lifecycle,
      revision: row.revision,
      registeredAt: row.registered_at,
      updatedAt: row.updated_at,
    },
    openIssues: row.open_issues,
  };
}

/** see packages/engine/src/domains/collaboration/collaboration-remote-read.ts - the same row from the admitted snapshot. */
function remoteProjectRow(view: RemoteReadView, projectId: string): ProjectListDTO["items"][number] | null {
  return remoteProjectListItem(view, projectId);
}


// see docs/specs/architecture/store-authority.md - ---------------------------------------------------------------------------
// Projection rows (current generation)
// ---------------------------------------------------------------------------

type ProjectedWorkflowRow = {
  id: string;
  type: string;
  status: string;
  phase: string | null;
  started_at: string | null;
  ended_at: string | null;
  updated_at: string | null;
  branch_base: string | null;
  branch_source: string | null;
  branch_target: string | null;
  active_registration: number;
};

type ProjectedPlanRow = {
  workflow_id: string;
  plan_id: string;
  status: string | null;
  progress: string | null;
  phase: string | null;
  done_at: string | null;
  input_pin_commit: string | null;
};

type ProjectedLeaseRow = {
  workflow_id: string;
  plan_id: string;
  kind: string;
  holder: string | null;
  worktree_path: string | null;
  expires_at: string | null;
};

type ProjectedCompassRow = {
  iteration_id: string;
  summary: string | null;
  milestones_json: string;
  plans_json: string;
  started_at: string | null;
  ended_at: string | null;
  status: string | null;
};

type GeneratedRows = {
  generation: number | null;
  workflows: ProjectedWorkflowRow[];
  plans: ProjectedPlanRow[];
  leases: ProjectedLeaseRow[];
  compasses: ProjectedCompassRow[];
  planFiles: Map<string, string>;
};

function planInputKey(workflowId: string, planId: string): string {
  return `${workflowId}\u0000${planId}`;
}

function readRegisteredPlanFiles(db: StoreDb): Map<string, string> {
  const files = new Map<string, string>();
  const rows = db.prepare("select workflow_id, plan_id, state_json from execution_plans").all() as Array<{
    workflow_id: string;
    plan_id: string;
    state_json: string;
  }>;
  for (const row of rows) {
    let state: unknown;
    try {
      state = JSON.parse(row.state_json);
    } catch {
      continue;
    }
    if (!isPlainObject(state)) continue;
    const file = state.file;
    if (typeof file !== "string" || file === "") continue;
    files.set(planInputKey(row.workflow_id, row.plan_id), file);
  }
  return files;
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

/** see docs/specs/architecture/store-authority.md
 * Every projected row of the CURRENT generation, in one read. The projection is
 * disposable data: an absent generation yields empty sets and the envelope's
 * freshness block carries the honest `unavailable` disclosure.
 */
function readGeneratedRows(db: StoreDb): GeneratedRows {
  const generation = integer(
    (db.prepare("select generation from projection_meta where id = 1").get() as { generation?: unknown } | undefined)?.generation,
  );
  if (generation === null) {
    return { generation: null, workflows: [], plans: [], leases: [], compasses: [], planFiles: new Map() };
  }
  return {
    generation,
    workflows: db
      .prepare(
        "select id, type, status, phase, started_at, ended_at, updated_at, branch_base, branch_source, branch_target, active_registration " +
          "from projection_workflows where generation = ? order by id asc",
      )
      .all(generation) as ProjectedWorkflowRow[],
    plans: db
      .prepare(
        "select workflow_id, plan_id, status, progress, phase, done_at, input_pin_commit from projection_plans where generation = ? " +
          "order by workflow_id asc, plan_id asc",
      )
      .all(generation) as ProjectedPlanRow[],
    leases: db
      .prepare(
        "select workflow_id, plan_id, kind, holder, worktree_path, expires_at from projection_leases where generation = ? " +
          "order by workflow_id asc, plan_id asc, kind asc",
      )
      .all(generation) as ProjectedLeaseRow[],
    compasses: db
      .prepare(
        "select iteration_id, summary, milestones_json, plans_json, started_at, ended_at, status from projection_compasses where generation = ? " +
          "order by iteration_id asc",
      )
      .all(generation) as ProjectedCompassRow[],
    planFiles: readRegisteredPlanFiles(db),
  };
}

function workflowDocument(
  context: StoreContext,
  workflow: { id: string; type: string },
  compasses: Map<string, DocumentIdentityDTO>,
  plans: Map<string, DocumentIdentityDTO[]>,
  planFiles: ReadonlyMap<string, string>,
): DocumentIdentityDTO | null {
  if (workflow.type === "iteration") return compasses.get(workflow.id) ?? null;
  return planDocumentFor(context, plans.get(workflow.id), planFiles.get(planInputKey(workflow.id, workflow.id)));
}

function toWorkflowDTO(
  context: StoreContext,
  row: ProjectedWorkflowRow,
  planRows: ProjectedPlanRow[],
  leases: ProjectedLeaseRow[],
  compasses: Map<string, DocumentIdentityDTO>,
  plans: Map<string, DocumentIdentityDTO[]>,
  planFiles: ReadonlyMap<string, string>,
): WorkflowDTO {
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    phase: row.phase,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    updatedAt: row.updated_at,
    branch: {
      base: row.branch_base,
      source: row.branch_source,
      target: row.branch_target,
    },
    activeRegistration: row.active_registration === 1,
    document: workflowDocument(context, row, compasses, plans, planFiles),
    plans: planRows.map((plan) => ({
      workflowId: plan.workflow_id,
      planId: plan.plan_id,
      status: plan.status,
      progress: plan.progress,
      phase: plan.phase,
      doneAt: plan.done_at,
      inputPinCommit: plan.input_pin_commit,
      document: planDocumentFor(context, plans.get(plan.plan_id), planFiles.get(planInputKey(row.id, plan.plan_id))),
      leases: leases
        .filter((lease) => lease.workflow_id === row.id && lease.plan_id === plan.plan_id)
        .map((lease) => ({
          workflowId: lease.workflow_id,
          planId: lease.plan_id,
          kind: lease.kind === "integration-merge" ? ("integration-merge" as const) : ("execution" as const),
          holder: lease.holder,
          worktreePath: lease.worktree_path,
          expiresAt: lease.expires_at,
        })),
      badges: [],
    })),
    badges: [],
  };
}

// see docs/specs/architecture/store-authority.md - ---------------------------------------------------------------------------
// Workflow views
// ---------------------------------------------------------------------------

function readTerminalState(db: StoreDb): { unregistered: TerminalUnregisteredDTO[]; adopted: TerminalAdoptionDTO[] } {
  const rows = db.prepare(
    "select h.workflow_id, h.revision, h.state_json from execution_workflows h " +
      "left join execution_registry r on r.workflow_id = h.workflow_id where r.workflow_id is null order by h.workflow_id",
  ).all() as Array<{ workflow_id: string; revision: number; state_json: string }>;
  const unregistered: TerminalUnregisteredDTO[] = [];
  const adopted: TerminalAdoptionDTO[] = [];
  for (const row of rows) {
    const parsed: unknown = JSON.parse(row.state_json);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) continue;
    const state = parsed as Record<string, unknown>;
    if (state.status !== "completed" && state.status !== "stopped" && state.status !== "failed") continue;
    if (typeof state.lifecycle_adopted_at === "string" && typeof state.adopt_reason === "string" &&
        typeof state.adoption_actor_session_id === "string" && typeof state.adoption_operation_id === "string") {
      adopted.push({
        id: row.workflow_id, status: state.status, revision: row.revision,
        lifecycle_adopted_at: state.lifecycle_adopted_at, adopt_reason: state.adopt_reason,
        actor_session_id: state.adoption_actor_session_id, operation_id: state.adoption_operation_id,
      });
    } else {
      unregistered.push({ id: row.workflow_id, status: state.status, revision: row.revision });
    }
  }
  return { unregistered, adopted };
}
/**
 * see docs/specs/architecture/document-corpus.md - A detail view reports the document it
 * addresses and nothing else: a sibling's unreadable document degrades only its own rows.
 */
function refuseAddressedDocument(
  sources: StoreReadSources,
  rootKind: DocumentRootKind,
  id: string,
): void {
  const failure = sources.documentFailures.find((candidate) => candidate.rootKind === rootKind && candidate.addressedId === id);
  if (failure === undefined) return;
  throw new StoreReadError(
    "store.read-corpus-unavailable",
    `the ${failure.rootKind} document this record addresses could not be read ` +
      `(${failure.path}: [${failure.code}] ${failure.message}). Fix that document and retry the read.`,
  );
}

function readWorkflowList(
  sources: StoreReadSources,
  filters: DashboardFilters,
): WorkflowListDTO {
  const db = executionSource(sources);
  const terminal = readTerminalState(db);
  const { limit, offset } = paging(filters.limit, filters.offset);
  const generated = readGeneratedRows(db);
  if (generated.generation === null) {
    return { items: [], total: 0,
      ...(terminal.unregistered.length === 0 ? {} : { terminalUnregistered: terminal.unregistered }),
      ...(terminal.adopted.length === 0 ? {} : { terminalAdoptions: terminal.adopted }),
    };
  }

  const plansByWorkflow = new Map<string, ProjectedPlanRow[]>();
  for (const plan of generated.plans) {
    const list = plansByWorkflow.get(plan.workflow_id) ?? [];
    list.push(plan);
    plansByWorkflow.set(plan.workflow_id, list);
  }

  const scoped = generated.workflows.filter((workflow) => workflow.active_registration);
  const page = scoped.slice(offset, offset + limit);
  const compasses = iterationDocuments(sources);
  const plans = planDocuments(sources);
  return {
    items: page.map((workflow) =>
      toWorkflowDTO(sources.context, workflow, plansByWorkflow.get(workflow.id) ?? [], generated.leases, compasses, plans, generated.planFiles),
    ),
    total: scoped.length,
    ...(terminal.unregistered.length === 0 ? {} : { terminalUnregistered: terminal.unregistered }),
    ...(terminal.adopted.length === 0 ? {} : { terminalAdoptions: terminal.adopted }),
  };
}

function readWorkflowDetail(sources: StoreReadSources, filters: DashboardFilters): WorkflowDTO | null {
  const db = executionSource(sources);
  const id = requireId(filters, "workflow-detail");
  const generated = readGeneratedRows(db);
  const workflow = generated.workflows.find((row) => row.id === id);
  if (workflow === undefined) return null;
  // The row's own document is the compass of an iteration workflow and the plan file of a plan one.
  refuseAddressedDocument(sources, workflow.type === "iteration" ? "iterations" : "plans", id);
  const plans = generated.plans.filter((plan) => plan.workflow_id === id);
  return toWorkflowDTO(sources.context, workflow, plans, generated.leases, iterationDocuments(sources), planDocuments(sources), generated.planFiles);
}

// see docs/specs/architecture/store-authority.md - ---------------------------------------------------------------------------
// Iteration views
// ---------------------------------------------------------------------------

/** see docs/specs/architecture/store-authority.md - The one compass row per iteration; first row wins, so a duplicated compass row keeps first-match semantics. */
function compassesByIteration(generated: GeneratedRows): Map<string, ProjectedCompassRow> {
  const byIteration = new Map<string, ProjectedCompassRow>();
  for (const row of generated.compasses) {
    if (!byIteration.has(row.iteration_id)) byIteration.set(row.iteration_id, row);
  }
  return byIteration;
}

function iterationMembershipPlanIds(
  compassByIteration: Map<string, ProjectedCompassRow>,
  iterationIds: readonly string[],
): Map<string, string[]> {
  const merged = new Map<string, string[]>();
  for (const iterationId of iterationIds) {
    const compassRow = compassByIteration.get(iterationId);
    merged.set(iterationId, [...new Set(parseJsonArray<string>(compassRow?.plans_json))].sort());
  }
  return merged;
}

/**
 * C1's one derivation of the execution lifecycle. The projected `status` is a
 * free string, so the terminal arm is a CLOSED mapping against the workflow
 * domain's own terminal set: a terminal literal answers for itself, and any
 * other projected status is not terminal — it answers the vocabulary's
 * non-terminal arm rather than leaking an out-of-union literal.
 *
 * `active` IS that closed non-terminal arm, including a non-terminal projected
 * status on a row the registry does not list as active (`active_registration`
 * is the registry's only claim). Accepted limit, not a corruption code to
 * encode: docs/adr/implemented/architecture/2026-11-12-low-sweep-accepted-limits.md
 */
function executionLifecycleOf(workflowRow: ProjectedWorkflowRow | undefined): IterationExecutionLifecycle {
  if (workflowRow === undefined) return "none";
  if (workflowRow.active_registration === 1) return "active";
  return WORKFLOW_TERMINAL_STATUSES.find((status) => status === workflowRow.status) ?? "active";
}

function composeIteration(
  context: StoreContext,
  iterationId: string,
  document: DocumentIdentityDTO | null,
  generated: GeneratedRows,
  compassRow: ProjectedCompassRow | undefined,
  planIds: readonly string[],
  planDocs: Map<string, DocumentIdentityDTO[]>,
  planFiles: ReadonlyMap<string, string>,
): IterationDTO {
  const badges: DashboardBadge[] = [];
  if (generated.generation === null) badges.push("execution-unavailable");
  const workflowRow = generated.workflows.find((row) => row.id === iterationId && row.type === "iteration");

  const plans: IterationPlanDTO[] = planIds.map((planId) => {
    // see docs/specs/architecture/store-authority.md - Scope by the projection's own (workflow_id, plan_id) key: the
    // iteration's own row wins, and a plan not yet executing under the
    // iteration may still surface its dedicated plan-workflow row
    // (workflow_id == plan_id). A third workflow's row sharing the plan id is
    // never this plan's execution state.
    const executionRow =
      generated.plans.find((plan) => plan.plan_id === planId && plan.workflow_id === iterationId) ??
      generated.plans.find((plan) => plan.plan_id === planId && plan.workflow_id === planId);
    const registeredFile = executionRow === undefined ? undefined : planFiles.get(planInputKey(executionRow.workflow_id, planId));
    if (executionRow === undefined) {
      return { planId, document: planDocumentFor(context, planDocs.get(planId), registeredFile), execution: null, inputPinCommit: null, badges: ["execution-unavailable"] };
    }
    return {
      planId,
      document: planDocumentFor(context, planDocs.get(planId), registeredFile),
      execution: {
        workflowId: executionRow.workflow_id,
        status: executionRow.status,
        progress: executionRow.progress,
        phase: executionRow.phase,
        doneAt: executionRow.done_at,
      },
      inputPinCommit: executionRow.input_pin_commit,
      badges: [],
    };
  });

  return {
    iterationId,
    document,
    compass:
      compassRow === undefined
        ? null
        : {
            iterationId,
            summary: compassRow.summary,
            milestones: parseJsonArray<MilestoneDTO>(compassRow.milestones_json),
            startedAt: compassRow.started_at,
            endedAt: compassRow.ended_at,
            status: compassRow.status,
          },
    workflow:
      workflowRow === undefined
        ? null
        : {
            id: workflowRow.id,
            status: workflowRow.status,
            phase: workflowRow.phase,
            activeRegistration: workflowRow.active_registration === 1,
          },
    // see docs/specs/architecture/store-authority.md - C1: the execution lifecycle derives here and nowhere else.
    executionLifecycle: executionLifecycleOf(workflowRow),
    plans,
    gateStep: gateStepOf(compassRow?.status, plans),
    badges,
  };
}

/** see docs/specs/architecture/store-authority.md
 * The furthest iteration-lifecycle step the STORE PROVES (Start / Execute /
 * Close / PR delivery), from facts the DTO already carries. No compass row is
 * the absent arm -- null, not step 1. Step 5 (Merge ready) is never derived:
 * the merge happens outside the harness and no store row records it.
 *
 * Close needs EVIDENCE: a non-empty plan set whose every row is `Done`. An
 * empty set is not proof of anything (`every` would be vacuously true), and the
 * store's own gate agrees -- `evaluatePhaseGate` leaves Execute only with a
 * non-empty registered set (`iteration.ts` `registered.length > 0`). A locked
 * iteration with no plan links yet is Execute (2).
 *
 * `null` therefore covers two causes, which the DTO distinguishes with its
 * `badges`: no compass row for this iteration, or no published execution
 * projection at all (`badges` then carries "execution-unavailable").
 *
 * A compass ROW with no status is a defensive arm, not a store state the
 * producer can create (`validateCompassShape` admits only the closed status
 * values), and it answers step 1 for the same reason an unproven status does:
 * the row proves a compass exists and nothing further. A `completed` compass
 * answers 4 even when a plan row is not `Done` -- close wrote `completed`, and a
 * stale plan row cannot un-close the iteration.
 */
function gateStepOf(
  compassStatus: string | null | undefined,
  plans: readonly IterationPlanDTO[],
): IterationGateStep | null {
  if (compassStatus === undefined) return null;
  if (compassStatus !== "locked" && compassStatus !== "completed") return 1;
  if (compassStatus === "completed") return 4;
  return plans.length > 0 && plans.every((plan) => plan.execution?.status === "Done") ? 3 : 2;
}

function orderedIterations(sources: StoreReadSources): Array<[string, DocumentIdentityDTO]> {
  return [...iterationDocuments(sources).entries()].sort((left, right) => {
    if (left[1].title !== right[1].title) return left[1].title < right[1].title ? -1 : 1;
    return left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0;
  });
}

function readIterationList(sources: StoreReadSources, filters: DashboardFilters): IterationListDTO {
  const db = executionSource(sources);
  const { limit, offset } = paging(filters.limit, filters.offset);
  const generated = readGeneratedRows(db);
  const all = orderedIterations(sources);
  const compassByIteration = compassesByIteration(generated);
  const planIds = iterationMembershipPlanIds(compassByIteration, all.map(([iterationId]) => iterationId));
  const planDocs = planDocuments(sources);
  const page = all.slice(offset, offset + limit);
  return {
    items: page.map(([iterationId, document]) =>
      composeIteration(sources.context, iterationId, document, generated, compassByIteration.get(iterationId), planIds.get(iterationId) ?? [], planDocs, generated.planFiles),
    ),
    total: all.length,
  };
}

function readIterationDetail(sources: StoreReadSources, filters: DashboardFilters): IterationDTO | null {
  const db = executionSource(sources);
  const iterationId = requireId(filters, "iteration-detail");
  refuseAddressedDocument(sources, "iterations", iterationId);
  const generated = readGeneratedRows(db);
  const compassByIteration = compassesByIteration(generated);
  const document = iterationDocuments(sources).get(iterationId) ?? null;
  const compassRow = compassByIteration.get(iterationId);
  if (document === null && compassRow === undefined) return null;
  const planIds = iterationMembershipPlanIds(compassByIteration, [iterationId]).get(iterationId) ?? [];
  return composeIteration(sources.context, iterationId, document, generated, compassRow, planIds, planDocuments(sources), generated.planFiles);
}

// see docs/specs/architecture/store-authority.md - ---------------------------------------------------------------------------
// Aggregated overview view
// ---------------------------------------------------------------------------

/**
 * see docs/specs/architecture/collaboration-authority.md - the overview aggregate.
 * The overview is a collaboration aggregate: the project list carries each
 * project's open-issue count, so the page states its scope before any project is
 * chosen. It reads no projection and no execution store, which is why an
 * unavailable execution authority cannot empty or break it.
 *
 * A scoped read answers one project on every member, the project list included:
 * the member that answered a store-wide list on one lane and that project's row
 * on the other made the same page state two scopes, so the local and remote
 * lanes now narrow through the same `projectId`.
 */
function readOverview(sources: StoreReadSources, filters: DashboardFilters): OverviewDTO {
  const collaborationDb = sources.remote === null ? collaborationSource(sources) : null;
  const remote = sources.remote;
  const projectId = text(filters.projectId);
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
    projectId,
    projects: member(() =>
      remote === null
        ? readProjectListOn(collaborationDb as StoreDb, projectId ?? undefined)
        : remoteProjectList(remote),
    ),
    residuals:
      remote === null
        ? member(() => readResidualCounts(collaborationDb as StoreDb, projectId ?? undefined))
        : member(() => {
            const counts = remoteResidualCounts(remote, projectId ?? undefined);
            return { open: counts.open, bySeverity: counts.bySeverity as ResidualCounts };
          }),
    milestones:
      projectId === null
        ? { state: "not-applicable", reason: "no project resolves for this read" }
        : remote === null
          ? member(() => readMilestonesOn(collaborationDb as StoreDb, projectId))
          : member(() => remoteMilestones(remote, projectId)),
    issueFlow:
      remote === null
        ? member(() => readIssueFlow(collaborationDb as StoreDb, projectId ?? undefined))
        : member(() => remoteIssueFlow(remote, projectId ?? undefined)),
  };
}

/** see docs/specs/architecture/store-authority.md
 * Open residuals by severity: all five literals, and `open` is their sum (D20).
 * Scoped by `projectId` when one resolves, so the count states the same span the
 * milestones and the issue flow of that same read do.
 */
function readResidualCounts(db: StoreDb, projectId?: string): { open: number; bySeverity: ResidualCounts } {
  const bySeverity: ResidualCounts = { critical: 0, high: 0, medium: 0, low: 0, nit: 0 };
  const scope = projectId === undefined ? "" : " and project_id = ?";
  const rows = db
    .prepare(
      `select severity, count(*) as n from issues where disposition = 'open' and ${SWITCHED_NOT_PRESENTED_SQL}${scope} group by severity`,
    )
    .all(...(projectId === undefined ? [] : [projectId])) as Array<{ severity: string; n: number }>;
  for (const row of rows) {
    if (Object.hasOwn(bySeverity, row.severity)) bySeverity[row.severity as keyof ResidualCounts] = row.n;
  }
  const open = bySeverity.critical + bySeverity.high + bySeverity.medium + bySeverity.low + bySeverity.nit;
  return { open, bySeverity };
}

// see docs/specs/architecture/store-authority.md - ---------------------------------------------------------------------------
// Runtime view
// ---------------------------------------------------------------------------

/**
 * see docs/specs/architecture/store-authority.md - dashboard view reads.
 * The current execution graph, paged and reduced to display facts. It is served
 * INSIDE the read transaction the handle already owns by the same decoder every
 * other state read uses (`readExecutionStateGraph`), so the rows, the
 * observation's revision and the store identity describe one committed
 * snapshot -- a second handle here would be the nested read the read boundary refuses
 * instead.
 *
 * A missing store, an execution schema below the domain's floor and a
 * non-ACTIVE authority all refuse: an empty page would read as "no work is
 * running", and that is exactly the claim this view may not make when it cannot
 * see the graph.
 */
function readRuntime(sources: StoreReadSources, filters: DashboardFilters): RuntimeDTO {
  const handle = sources.execution;
  if (handle === null) {
    throw new StoreError(
      "store.not-initialized",
      "The runtime view reads the current execution graph, which requires the execution authority this read did not open.",
    );
  }
  if (handle.execution === null) {
    throw new ExecutionError(
      "execution.not-active",
      `the store at this harness predates the execution schema (migration ${handle.schemaVersion} applied), so there is no ` +
        "execution graph to read. A store written by another build is never upgraded: recover work items from Git and " +
        "collaboration, then initialize a fresh execution store with `mstar harness init` and `mstar store init`.",
    );
  }
  const tx: ExecutionTransaction = {
    db: handle.db,
    storeId: handle.storeId,
    epoch: handle.epoch,
    execution: handle.execution,
  };
  assertActiveExecutionAuthority(tx, "The runtime view reads the current execution graph, which requires an ACTIVE execution authority.");
  const state = readExecutionStateGraph(tx).data;
  const { limit, offset } = paging(filters.limit, filters.offset);
  const rows = state.workflows.map(runtimeWorkflow);
  return {
    items: rows.slice(offset, offset + limit),
    total: rows.length,
    terminalUnregistered: (state.terminalUnregistered ?? []).map((entry) => ({
      id: entry.id,
      status: entry.status,
      revision: entry.revision,
    })),
    terminalAdoptions: (state.terminalAdoptions ?? []).map((entry) => ({
      id: entry.id,
      status: entry.status,
      revision: entry.revision,
      lifecycle_adopted_at: entry.lifecycle_adopted_at,
      adopt_reason: entry.adopt_reason,
    })),
  };
}

/** see docs/specs/architecture/store-authority.md - One graph workflow as display facts: the tokens, coordinator session, lease, frozen input and delivery route stay in the engine. */
function runtimeWorkflow(entry: ExecutionState["workflows"][number]): RuntimeWorkflowDTO {
  const state = entry.state;
  const branch: WorkflowBranchAnchors | undefined = state.branch;
  return {
    id: state.id,
    type: state.type,
    status: state.status,
    phase: text(state.phase),
    startedAt: text(state.started_at),
    endedAt: text(state.ended_at),
    updatedAt: text(state.updated_at),
    branch: {
      base: text(branch?.base),
      source: deliveryBranchOf(branch) ?? null,
      target: text(branch?.target),
    },
    plans: entry.plans.map(runtimePlan),
  };
}

/**
 * One graph plan row: `id` is the row's validated key (a row that does not
 * describe its own key is refused by the decoder, never invented here), and the
 * published progress is the summary the plan's own
 * `progressExecutionPlan` recorded under `coordination.progress`.
 *
 * The coordination block is where a progress write lands, so reading a display
 * field off the row itself answered `null` for every plan that ever progressed.
 * The block's other members -- status, evidence paths, track branches -- stay in
 * the engine: this read publishes the summary and nothing else.
 *
 * see docs/specs/architecture/store-authority.md
 */
function runtimePlan(view: ExecutionPlanView): RuntimePlanDTO {
  const row = view.plan;
  const planId = rowPlanId(row);
  if (planId === undefined) {
    throw new StoreError(
      "store.corrupt",
      "an execution plan row carries no plan id, so it cannot be named. Inspect the stored rows with `mstar status validate`; " +
        "a row whose key is missing is repaired by its owning workflow, not by this read.",
    );
  }
  return {
    planId,
    status: text(row.status),
    progress: text(view.coordination?.progress?.summary),
    doneAt: text(row.done_at),
    file: text(row.file),
  };
}
