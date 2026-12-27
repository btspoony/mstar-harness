import {
  openRemoteCache,
  readCollaborationBinding,
  ISSUE_REF_PATTERN,
  type CollaborationObservation,
  type CollaborationProviderScope,
  type CollaborationScope,
} from "../../kernel/collaboration-store.js";
import {
  resolveCollaborationLocation,
  assertSelectionUnchanged,
  isGitHubId,
  type CollaborationLocation,
  type CollaborationSelectorBinding,
} from "../../kernel/collaboration-identity.js";
import {
  conflictMerged,
  REMOTE_SCOPE_TTL_MS,
  type ProviderProjectScope,
  type RemoteIssue,
  type RemoteSnapshot,
} from "./collaboration-remote.js";
import type { Severity } from "../../kernel/core.js";
import {
  IssueError,
  MilestoneError,
  StoreError,
  type Disposition,
  type IssueDetail,
  type IssueFilter,
  type IssueKind,
  type IssuePage,
  type IssueSummary,
  type MilestoneNamesRead,
  type MilestoneRead,
  type RepositoryMilestoneDTO,
  type ProviderOnlyIssue,
  type StoreContext,
} from "../../kernel/contracts.js";
import { remoteSnapshotSchema } from "./remote-documents.js";

const PROVIDER_ISSUE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SEVERITY_RANK: Record<Severity, number> = { critical: 5, high: 4, medium: 3, low: 2, nit: 1 };
const TERMINAL = new Set<Disposition>(["resolved", "waived", "duplicate", "superseded", "obsolete"]);

let remoteReadSampleGapForTest: (() => void | Promise<void>) | undefined;
export function setRemoteReadSampleGapForTest(callback: (() => void | Promise<void>) | undefined): void {
  remoteReadSampleGapForTest = callback;
}

/** note: The repository binding as this cache serves it, or why it cannot serve. */
export type RemoteEvidence = Readonly<{
  scope: ProviderProjectScope,
  journalIssueId: string;
  revision: number;
  asOf: string | null;
  completeness: "complete" | "partial" | "unavailable";
  code: string | null;
  freshness: "fresh" | "expired" | "incomplete";
  asOfFresh: boolean;
  snapshot: RemoteSnapshot | null;
}>;

/** note: The current generation's evidence, loaded once per read request. */
export type RemoteReadView = Readonly<{
  repoKey: string;
  storeId: string;
  epoch: number;
  selectorCommit: string;
  generation: number;
  phase: "active" | "draining";
  evidence: RemoteEvidence;
  revision: number;
}>;

type StoredEvidenceRow = {
  provider: string;
  workspace_id: string | null;
  team_id: string | null;
  provider_project_id: string | null;
  github_owner: string | null;
  github_repo: string | null;
  github_repository_id: string | null;
  journal_issue_id: string;
  verified_at: string;
  verification_json: string;
  revision: number | null;
  as_of: string | null;
  completeness: string | null;
  code: string | null;
  snapshot_json: string | null;
};

/**
 * `remote read`: load this generation's admitted evidence for the DECLARED
 * contributing projects into memory. A narrowed query passes its project set, so
 * an unrelated project's missing, partial, expired or unparseable snapshot never
 * refuses or contributes to it; an unfiltered read declares every selected
 * project. The cache is opened read-only and closed before the caller's view
 * work; the rows loaded are ONE deferred snapshot of the lane.
 *
 * A missing/unbound checkout keeps the store's own refusal
 * (`collaboration.stale-binding`); the returned view is only built from the
 * exact generation the checkout is bound to.
 *
 * A project with an unresolved outbox fork is served as `unavailable`
 * (`remote.effect-conflict`), so no count, rollup or gate decides on a base a
 * recorded conflict still disputes.
 *
 * A caller that has already resolved this checkout's location passes it in, so
 * one request resolves the published selector ONCE and the cache lane is opened
 * for that same checked location and binding.
 */
export async function openRemoteReadView(
  context: StoreContext,
  resolvedLocation?: CollaborationLocation,
): Promise<RemoteReadView> {
  const location = resolvedLocation ?? resolveCollaborationLocation(context);
  if (location.mode !== "remote" || location.selection === undefined) {
    throw new StoreError(
      "collaboration.stale-binding",
      "This checkout does not resolve a trusted remote selector, so it has no remote evidence lane to read. Nothing was read.",
    );
  }
  const binding = readCollaborationBinding(context);
  if (binding === null || binding.version !== 3 || binding.state !== "active") {
    throw new StoreError(
      "collaboration.stale-binding",
      "This checkout holds no finalized remote binding, so it cannot be proven to belong to the selector generation. " +
        'Run the reviewed remote bind ("mstar store collaboration remote bind --input <file|->"); nothing was read.',
    );
  }
  const selection = location.selection;
  if (selection.binding === null) {
    throw new StoreError("remote.scope-mismatch", "The checked remote selector publishes no repository binding. Nothing was read.");
  }
  await remoteReadSampleGapForTest?.();
  const handle = await openRemoteCache(context, "read", { location, binding });
  try {
    handle.db.exec("begin");
    const latest = handle.db
      .prepare("select max(generation) as generation from remote_bindings")
      .get() as { generation?: unknown } | undefined;
    if (latest?.generation !== binding.generation) {
      throw new StoreError(
        "collaboration.stale-binding",
        `This read sampled selector commit ${selection.commit} generation ${String(binding.generation)}, but the cache ` +
          `lane has since committed generation ${String(latest?.generation ?? "none")}; the sampled generation is ` +
          `inspection-only. Re-run the read against the current scope; nothing was returned from the predecessor.`,
      );
    }
    const rows = handle.db
      .prepare(
        "select b.provider, b.workspace_id, b.team_id, b.provider_project_id, b.github_owner, b.github_repo, " +
          "b.github_repository_id, b.journal_issue_id, b.verified_at, b.verification_json, " +
          "o.revision, o.as_of, o.completeness, o.code, o.snapshot_json " +
          "from remote_bindings b left join remote_observations o on o.generation = b.generation " +
          "where b.generation = ?",
      )
      .all(binding.generation) as StoredEvidenceRow[];
    const outbox = handle.db
      .prepare(
        "select operation_id, state, resolved_by from remote_outbox where generation = ?",
      )
      .all(binding.generation) as Array<{
      operation_id?: unknown;
      state?: unknown;
      resolved_by?: unknown;
    }>;
    handle.db.exec("commit");
    assertSelectionUnchanged(context, location);
    const links = new Map<string, { state: string; resolvedBy: string | null }>();
    for (const entry of outbox) {
      if (typeof entry.operation_id !== "string" || typeof entry.state !== "string") continue;
      links.set(entry.operation_id, {
        state: entry.state,
        resolvedBy: typeof entry.resolved_by === "string" ? entry.resolved_by : null,
      });
    }
    const row = rows[0];
    const unresolved = [...links].some(([operationId, link]) => {
      if (link.state !== "conflict") return false;
      let snapshot: RemoteSnapshot | null = null;
      if (typeof row?.snapshot_json === "string") {
        try {
          snapshot = JSON.parse(row.snapshot_json) as RemoteSnapshot;
        } catch {
          snapshot = null;
        }
      }
      return !conflictMerged(handle.db, links, operationId, snapshot);
    });
    const now = Date.now();
    const evidence: RemoteEvidence = row === undefined || unresolved
      ? unavailableEvidence(selection.binding, unresolved ? "remote.effect-conflict" : undefined)
      : {
          scope: scopeFromEvidenceRow(row),
          journalIssueId: row.journal_issue_id,
          revision: typeof row.revision === "number" ? row.revision : 0,
          asOf: row.as_of,
          completeness: row.completeness === "complete" || row.completeness === "partial" || row.completeness === "unavailable"
            ? row.completeness
            : "unavailable" as const,
          code: row.code,
          freshness: outcomeLabel(row.verification_json) === "verified" &&
            Math.abs(now - Date.parse(row.verified_at)) <= REMOTE_SCOPE_TTL_MS &&
            row.completeness === "complete"
            ? "fresh" as const
            : outcomeLabel(row.verification_json) === "verified" &&
                Math.abs(now - Date.parse(row.verified_at)) <= REMOTE_SCOPE_TTL_MS &&
                row.completeness !== "unavailable"
              ? "incomplete" as const
              : "expired" as const,
          asOfFresh: row.as_of !== null && Number.isFinite(Date.parse(row.as_of)) &&
            Math.abs(now - Date.parse(row.as_of)) <= REMOTE_SCOPE_TTL_MS,
          snapshot: row.completeness === "unavailable" ? null : snapshotOf(row.snapshot_json),
        };
    return {
      repoKey: handle.authority.repoKey,
      storeId: handle.authority.storeId,
      epoch: handle.authority.epoch,
      selectorCommit: selection.commit,
      generation: selection.generation,
      phase: selection.phase,
      evidence,
      revision: evidence.revision,
    };
  } finally {
    handle.close();
  }
}

function scopeFromEvidenceRow(row: StoredEvidenceRow): ProviderProjectScope {
  if (row.provider === "github") {
    if (
      typeof row.github_owner !== "string" || row.github_owner === "" ||
      typeof row.github_repo !== "string" || row.github_repo === "" ||
      typeof row.github_repository_id !== "string" || row.github_repository_id === ""
    ) {
      throw new StoreError(
        "collaboration.unreadable",
        "The stored GitHub repository binding carries incomplete scope columns; rerun the reviewed remote bind. Nothing was read.",
      );
    }
    return {
      provider: "github",
      owner: row.github_owner,
      repo: row.github_repo,
      repositoryId: row.github_repository_id,
    };
  }
  if (row.provider === "linear") {
    if (
      typeof row.workspace_id !== "string" || row.workspace_id === "" ||
      typeof row.team_id !== "string" || row.team_id === "" ||
      typeof row.provider_project_id !== "string" || row.provider_project_id === ""
    ) {
      throw new StoreError(
        "collaboration.unreadable",
        "The stored Linear repository binding carries incomplete scope columns; rerun the reviewed remote bind. Nothing was read.",
      );
    }
    return {
      provider: "linear",
      workspaceId: row.workspace_id,
      teamId: row.team_id,
      projectId: row.provider_project_id,
    };
  }
  throw new StoreError(
    "collaboration.unreadable",
    `The stored repository binding carries unsupported provider '${String(row.provider)}'; rerun the reviewed remote bind. Nothing was read.`,
  );
}

function unavailableEvidence(
  selected: CollaborationSelectorBinding,
  code = "remote.unavailable",
): RemoteEvidence {
  return {
    scope: selected.provider === "github"
      ? {
          provider: "github",
          owner: selected.owner,
          repo: selected.repo,
          repositoryId: selected.repositoryId,
        }
      : {
          provider: "linear",
          workspaceId: selected.workspaceId,
          teamId: selected.teamId,
          projectId: selected.projectId,
        },
    journalIssueId: selected.journalIssueId,
    revision: 0,
    asOf: null,
    completeness: "unavailable",
    code,
    freshness: "incomplete",
    asOfFresh: false,
    snapshot: null,
  };
}

function outcomeLabel(verificationJson: string): string {
  try {
    const parsed: unknown = JSON.parse(verificationJson);
    if (parsed !== null && typeof parsed === "object" && "outcome" in parsed) {
      const outcome = parsed.outcome;
      if (outcome !== null && typeof outcome === "object" && "kind" in outcome && typeof outcome.kind === "string") {
        return outcome.kind;
      }
    }
  } catch {
  }
  return "unavailable";
}

function snapshotOf(raw: string | null): RemoteSnapshot | null {
  if (raw === null || raw === "") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new StoreError(
      "collaboration.unreadable",
      "The stored repository observation is not valid JSON; this cache cannot serve it. Nothing was read.",
    );
  }
  if (!remoteSnapshotSchema.safeParse(parsed).success) {
    throw new StoreError(
      "collaboration.unreadable",
      "The stored repository observation predates the current snapshot contract or is not a complete repository " +
        "snapshot, so it cannot be served as current. Re-observe with " +
        "`mstar store collaboration remote observe --harness <abs> --input <file|->`; nothing was read.",
    );
  }
  return parsed as RemoteSnapshot;
}

/** invariant: Missing, partial, unavailable or stale singleton evidence never answers a required read. */
export function requireRemoteEvidence(view: RemoteReadView | null): RemoteEvidence {
  if (view === null) {
    throw new StoreError(
      "remote.unavailable",
      "This view requires the remote authority, which this request could not open. Nothing was read.",
    );
  }
  const evidence = view.evidence;
  if (evidence.snapshot === null || evidence.completeness === "unavailable") {
    throw new StoreError(
      "remote.unavailable",
      `No complete observation is stored for the repository${evidence.code === null ? "" : ` (${evidence.code})`}. ` +
        "Reverify with the host and submit a complete observation; this read never answers an empty result instead.",
      { code: evidence.code },
    );
  }
  if (evidence.completeness === "partial") {
    throw new StoreError(
      "collaboration.observation-incomplete",
      `The stored repository observation is partial${evidence.code === null ? "" : ` (${evidence.code})`}; ` +
        "a required read never exposes unverified rows. Refresh all required streams with a complete observation.",
      { code: evidence.code },
    );
  }
  if (evidence.freshness !== "fresh") {
    throw new StoreError(
      "collaboration.observation-stale",
      "The repository access check is no longer current, so its data cannot serve a required read. " +
        "Reverify the scope and resubmit the observation.",
    );
  }
  if (!evidence.asOfFresh) {
    throw new StoreError(
      "collaboration.observation-stale",
      `The repository observation started its provider traversal at ${evidence.asOf ?? "an unrecorded time"}, outside the ` +
        `${String(REMOTE_SCOPE_TTL_MS / 1000)}-second freshness window, so it cannot serve a required read even though its ` +
        "access check is current. Re-observe the scope.",
    );
  }
  return evidence;
}

/** The remote arm of one scoped observation over the repository's singleton evidence. */
export function remoteCollaborationObservation(
  view: RemoteReadView,
  scope: CollaborationScope,
): CollaborationObservation {
  const evidence = view.evidence;
  const providerScopes: CollaborationProviderScope[] = [{
    projectId: evidence.scope.provider === "linear" ? evidence.scope.projectId : evidence.scope.repositoryId,
    scope: evidence.scope,
    completeness: evidence.completeness,
    asOf: evidence.asOf,
    revision: evidence.revision,
  }];
  const base = {
    scope,
    source: "remote" as const,
    selectorCommit: view.selectorCommit,
    generation: view.generation,
    providerScopes,
  };
  const unavailable = (code: string): CollaborationObservation => ({
    ...base,
    completeness: "unavailable",
    asOf: null,
    authority: null,
    code,
  });
  if (evidence.snapshot === null || evidence.completeness === "unavailable" || evidence.asOf === null) {
    return unavailable(evidence.code ?? "remote.unavailable");
  }
  if (evidence.freshness === "expired" || !evidence.asOfFresh) return unavailable("collaboration.observation-stale");
  if (evidence.completeness !== "complete") {
    return {
      ...base,
      completeness: "partial",
      asOf: evidence.asOf,
      authority: { repoKey: view.repoKey, mode: "remote", storeId: view.storeId, epoch: view.epoch },
      revision: evidence.revision,
      code: evidence.code ?? "collaboration.observation-incomplete",
    };
  }
  return {
    ...base,
    completeness: "complete",
    asOf: evidence.asOf,
    authority: { repoKey: view.repoKey, mode: "remote", storeId: view.storeId, epoch: view.epoch },
    revision: evidence.revision,
  };
}

type Subject = NonNullable<RemoteIssue["mstar"]>;

function subjectOf(issue: RemoteIssue): Subject | null {
  return issue.mstar;
}

function unreadable(detail: string): never {
  throw new StoreError(
    "collaboration.unreadable",
    `The stored repository observation does not carry ${detail}; this read cannot serve it. Nothing was read.`,
  );
}

function fieldsOf(issue: RemoteIssue): Record<string, unknown> {
  const subject = subjectOf(issue);
  if (subject === null) unreadable("an MStar subject");
  return subject.fields;
}

function textField(issue: RemoteIssue, key: string): string {
  const value = fieldsOf(issue)[key];
  if (typeof value !== "string") unreadable(`fields.${key}`);
  return value;
}

function nullableTextField(issue: RemoteIssue, key: string): string | null {
  const value = fieldsOf(issue)[key];
  if (value !== null && typeof value !== "string") unreadable(`fields.${key}`);
  return value;
}

function numberField(issue: RemoteIssue, key: string): number {
  const value = fieldsOf(issue)[key];
  if (typeof value !== "number" || !Number.isInteger(value)) unreadable(`fields.${key}`);
  return value;
}

function subjectField<T>(issue: RemoteIssue, key: keyof Subject): T {
  const subject = subjectOf(issue);
  if (subject === null) unreadable("an MStar subject");
  return subject[key] as T;
}

function severityOf(issue: RemoteIssue): Severity {
  const value = textField(issue, "severity");
  if (!Object.hasOwn(SEVERITY_RANK, value)) unreadable("fields.severity");
  return value as Severity;
}

function dispositionOf(issue: RemoteIssue): Disposition {
  const value = textField(issue, "disposition");
  if (value !== "open" && !TERMINAL.has(value as Disposition)) unreadable("fields.disposition");
  return value as Disposition;
}

function lastActivityOf(issue: RemoteIssue): string | null {
  const subject = subjectOf(issue);
  if (subject === null) return issue.providerUpdatedAt;
  const stamps: Array<string | null> = [nullableTextField(issue, "registeredAt")];
  for (const occurrence of subject.occurrences) {
    const value = occurrence.discoveredAt;
    stamps.push(typeof value === "string" ? value : null);
  }
  for (const transition of subject.transitions) {
    const value = transition.occurredAt;
    stamps.push(typeof value === "string" ? value : null);
  }
  const present = stamps.filter((value): value is string => typeof value === "string" && value !== "");
  return present.length === 0 ? null : present.sort().at(-1) as string;
}

const INSTANT_SECONDS_END = "YYYY-MM-DDTHH:MM:SS".length;

function instantOrder(left: string, right: string): number {
  const whole = Date.parse(`${left.slice(0, INSTANT_SECONDS_END)}Z`) - Date.parse(`${right.slice(0, INSTANT_SECONDS_END)}Z`);
  if (whole !== 0) return whole;
  const leftFraction = left.slice(INSTANT_SECONDS_END + 1, -1).replace(/0+$/, "");
  const rightFraction = right.slice(INSTANT_SECONDS_END + 1, -1).replace(/0+$/, "");
  return leftFraction < rightFraction ? -1 : leftFraction > rightFraction ? 1 : 0;
}

function pageBounds(filter: IssueFilter): { limit: number; offset: number } {
  const limit = filter.limit ?? 50;
  const offset = filter.offset ?? 0;
  if (!Number.isInteger(limit) || limit < 1 || limit > 200 || !Number.isInteger(offset) || offset < 0) {
    throw new IssueError("issue.scope-refused", "limit must be 1..200 and offset must be nonnegative");
  }
  return { limit, offset };
}

function queryMatches(issue: RemoteIssue, query: string): boolean {
  const needle = query.toLowerCase();
  const subject = subjectOf(issue);
  if (subject === null) return issue.nativeTitle.toLowerCase().includes(needle);
  if (String(subject.fields.title).toLowerCase().includes(needle)) return true;
  return subject.occurrences.some((occurrence) => {
    const evidence = Array.isArray(occurrence.evidence) ? occurrence.evidence.join("\n") : "";
    return [occurrence.observedBehavior, evidence, occurrence.location].some(
      (value) => typeof value === "string" && value.toLowerCase().includes(needle),
    );
  });
}

/** The repository issue page over admitted singleton evidence. */
export function remoteIssuePage(view: RemoteReadView, filter: IssueFilter): IssuePage {
  const { limit, offset } = pageBounds(filter);
  const evidence = requireRemoteEvidence(view);
  const disposition = filter.disposition ?? "open";
  const matched = (evidence.snapshot?.issues ?? []).filter((issue) => {
    if (issue.mstar === null || dispositionOf(issue) !== disposition) return false;
    if (filter.kind !== undefined && textField(issue, "kind") !== filter.kind) return false;
    if (filter.severity !== undefined && severityOf(issue) !== filter.severity) return false;
    return filter.query === undefined || filter.query === "" || queryMatches(issue, filter.query);
  });
  matched.sort((left, right) => {
    const rank = SEVERITY_RANK[severityOf(left)] - SEVERITY_RANK[severityOf(right)];
    if (rank !== 0) return -rank;
    const leftAt = lastActivityOf(left);
    const rightAt = lastActivityOf(right);
    if (leftAt !== rightAt) {
      if (leftAt === null) return 1;
      if (rightAt === null) return -1;
      return leftAt < rightAt ? 1 : -1;
    }
    return subjectField<string>(left, "issueRef") < subjectField<string>(right, "issueRef") ? -1 : 1;
  });
  const items: IssueSummary[] = matched.slice(offset, offset + limit).map((issue) => ({
    id: subjectField<string>(issue, "issueRef"),
    issueRef: subjectField<string>(issue, "issueRef"),
    title: textField(issue, "title"),
    kind: textField(issue, "kind") as IssueKind,
    severity: severityOf(issue),
    disposition: dispositionOf(issue),
    registeredAt: nullableTextField(issue, "registeredAt"),
    lastActivity: lastActivityOf(issue),
    revision: numberField(issue, "revision"),
    milestoneId: nullableTextField(issue, "milestoneId"),
    nativeStatus: issue.nativeStatus,
    provider: issue.identity.provider,
  }));
  const providerIssues: ProviderOnlyIssue[] = disposition === "open"
    ? (evidence.snapshot?.issues ?? [])
        .filter((issue) => issue.mstar === null)
        .filter((issue) => filter.query === undefined || filter.query === "" || queryMatches(issue, filter.query))
        .sort((left, right) => {
          const order = -instantOrder(left.providerUpdatedAt, right.providerUpdatedAt);
          if (order !== 0) return order;
          return left.identity.issueId < right.identity.issueId ? -1 : left.identity.issueId > right.identity.issueId ? 1 : 0;
        })
        .slice(offset, offset + limit)
        .map(providerOnly)
    : [];
  return {
    items,
    total: matched.length,
    storeRevision: view.revision,
    ...(providerIssues.length === 0 ? {} : { providerIssues }),
  };
}

function providerOnly(issue: RemoteIssue): ProviderOnlyIssue {
  return {
    kind: "provider-only",
    issueRef: null,
    title: issue.nativeTitle,
    nativeStatus: issue.nativeStatus,
    providerUpdatedAt: issue.providerUpdatedAt,
    identity: issue.identity,
  };
}

/** The answer of one issue read: an MStar subject, or a visible unmarked native issue. */
export type RemoteIssueRead =
  | Readonly<{ kind: "mstar"; detail: IssueDetail }>
  | Readonly<{ kind: "native"; detail: ProviderOnlyIssue }>;

/** Resolve an IssueRef or exact immutable provider issue id within the repository's observed scope. */
export function remoteIssueRead(view: RemoteReadView, id: string): RemoteIssueRead {
  if (!ISSUE_REF_PATTERN.test(id) && !PROVIDER_ISSUE_ID.test(id) && !isGitHubId(id)) {
    throw new IssueError(
      "issue.scope-refused",
      `Issue detail addresses an 'mstar:issue:<uuid>' reference or exact immutable provider issue id (Linear UUID or canonical base-10 GitHub numeric id), not ${JSON.stringify(id)}.`,
    );
  }
  const evidence = requireRemoteEvidence(view);
  const issue = (evidence.snapshot?.issues ?? []).find((entry) =>
    ISSUE_REF_PATTERN.test(id) ? entry.mstar?.issueRef === id : entry.identity.issueId === id,
  );
  if (issue === undefined) throw new IssueError("issue.not-found", `Issue ${id} does not exist in the observed repository scope.`);
  return issue.mstar === null
    ? { kind: "native", detail: providerOnly(issue) }
    : { kind: "mstar", detail: mstarDetail(issue, view) };
}

function mstarDetail(issue: RemoteIssue, view: RemoteReadView): IssueDetail {
  const subject = subjectOf(issue);
  if (subject === null) unreadable("an MStar subject");
  const issueRef = subject.issueRef;
  const occurrences = subject.occurrences.map((row, index) => ({
    id: index + 1,
    eventId: typeof row.eventId === "string" ? row.eventId : undefined,
    occurrenceKey: String(row.occurrenceKey),
    sourceKind: String(row.sourceKind),
    sourceIdentity: String(row.sourceIdentity),
    rootCauseKey: String(row.rootCauseKey),
    acceptanceKey: String(row.acceptanceKey),
    location: String(row.location),
    observedBehavior: String(row.observedBehavior),
    evidence: Array.isArray(row.evidence) ? row.evidence.filter((value): value is string => typeof value === "string") : [],
    discoveredAt: typeof row.discoveredAt === "string" ? row.discoveredAt : null,
    recordedAt: String(row.recordedAt),
    imported: row.imported === true,
  }));
  const transitions = subject.transitions.map((row, index) => ({
    id: index + 1,
    eventId: typeof row.eventId === "string" ? row.eventId : undefined,
    fromDisposition: String(row.fromDisposition),
    toDisposition: String(row.toDisposition),
    actor: typeof row.actor === "string" ? row.actor : null,
    occurredAt: typeof row.occurredAt === "string" ? row.occurredAt : null,
    recordedAt: String(row.recordedAt),
    reason: String(row.reason),
    evidence: row.evidence,
    imported: row.imported === true,
    issueRevision: typeof row.issueRevision === "number" ? row.issueRevision : 0,
  }));
  const relations = subject.relations.map((row) => ({
    fromIssue: issueRef,
    relation: String(row.relation),
    toIssue: String(row.target),
    title: titleOfRef(view, String(row.target)),
  }));
  const provenance = subject.provenance.map((row, index) => ({
    id: index + 1,
    eventId: typeof row.eventId === "string" ? row.eventId : undefined,
    kind: String(row.kind),
    target: String(row.target),
    sourceHash: String(row.sourceHash),
    origin: row.origin === "unscoped" ? ("unscoped" as const) : ("scoped" as const),
    legacyProject: typeof row.legacyProject === "string" ? row.legacyProject : null,
    legacyBucket: typeof row.legacyBucket === "string" ? row.legacyBucket : null,
    legacyEntryId: typeof row.legacyEntryId === "string" ? row.legacyEntryId : null,
    legacyJson: row.legacyRecord === null || row.legacyRecord === undefined ? null : JSON.stringify(row.legacyRecord),
    importedAt: typeof row.importedAt === "string" ? row.importedAt : null,
  }));
  return {
    id: issueRef,
    issueRef,
    title: textField(issue, "title"),
    kind: textField(issue, "kind") as IssueKind,
    severity: severityOf(issue),
    disposition: dispositionOf(issue),
    impact: textField(issue, "impact"),
    acceptance: textField(issue, "acceptance"),
    owner: nullableTextField(issue, "owner"),
    registeredAt: nullableTextField(issue, "registeredAt"),
    closedAt: nullableTextField(issue, "closedAt"),
    closureNote: nullableTextField(issue, "closureNote"),
    createdAt: textField(issue, "createdAt"),
    updatedAt: textField(issue, "updatedAt"),
    revision: numberField(issue, "revision"),
    provider: issue.identity.provider,
    externalId: issue.identity.issueId,
    url: null,
    identityKey: issueRef,
    milestoneId: nullableTextField(issue, "milestoneId"),
    occurrences,
    transitions,
    relations,
    provenance,
    nativeTitle: issue.nativeTitle,
    nativeStatus: issue.nativeStatus,
    providerIdentity: issue.identity,
  };
}

function titleOfRef(view: RemoteReadView, issueRef: string): string | null {
  const evidence = view.evidence;
  if (evidence.freshness !== "fresh" || !evidence.asOfFresh || evidence.snapshot === null) return null;
  for (const issue of evidence.snapshot.issues) {
    if (issue.mstar?.issueRef === issueRef) {
      const title = issue.mstar.fields.title;
      return typeof title === "string" ? title : null;
    }
  }
  return null;
}

/** A complete plan-scoped findings observation over the repository evidence. */
export function remotePlanFindings(view: RemoteReadView, planId: string): {
  observation: CollaborationObservation;
  open: readonly { id: string; severity: Severity }[];
} {
  const evidence = requireRemoteEvidence(view);
  const open = (evidence.snapshot?.issues ?? []).flatMap((issue) => {
    const subject = issue.mstar;
    if (subject === null || dispositionOf(issue) !== "open") return [];
    const linked = subject.provenance.some(
      (row) => row.kind === "plan" && row.target === planId && (row.origin === "scoped" || row.origin === undefined),
    );
    return linked ? [{ id: subject.issueRef, severity: severityOf(issue) }] : [];
  });
  open.sort((left, right) => left.id < right.id ? -1 : left.id > right.id ? 1 : 0);
  return { observation: remoteCollaborationObservation(view, { kind: "plan", key: planId }), open };
}

/** Repository residual counts; provider-only issues never count as findings. */
export function remoteResidualCounts(view: RemoteReadView): {
  open: number;
  bySeverity: Record<Severity, number>;
} {
  const evidence = requireRemoteEvidence(view);
  const bySeverity: Record<Severity, number> = { critical: 0, high: 0, medium: 0, low: 0, nit: 0 };
  for (const issue of evidence.snapshot?.issues ?? []) {
    if (issue.mstar !== null && dispositionOf(issue) === "open") bySeverity[severityOf(issue)] += 1;
  }
  return { open: Object.values(bySeverity).reduce((sum, count) => sum + count, 0), bySeverity };
}

/** The dated history over repository MStar subjects; provider-only issues carry no MStar dates. */
export function remoteIssueFlow(view: RemoteReadView) {
  const evidence = requireRemoteEvidence(view);
  type Day = { captured: number; retired: number; importedCaptured: number; importedRetired: number };
  const days = new Map<string, Day>();
  const dayOf = (date: string): Day => {
    const existing = days.get(date);
    if (existing !== undefined) return existing;
    const created: Day = { captured: 0, retired: 0, importedCaptured: 0, importedRetired: 0 };
    days.set(date, created);
    return created;
  };
  const utcDay = (timestamp: string | null): string | null => {
    if (timestamp === null || timestamp === "") return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(timestamp)) return timestamp;
    const parsed = new Date(timestamp);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
  };
  let unknownCaptureDates = 0;
  let unknownClosureDates = 0;
  let currentOpen = 0;
  for (const issue of evidence.snapshot?.issues ?? []) {
    const subject = issue.mstar;
    if (subject === null) continue;
    const disposition = dispositionOf(issue);
    if (disposition === "open") currentOpen += 1;
    const captured = utcDay(nullableTextField(issue, "registeredAt"));
    if (captured === null) unknownCaptureDates += 1;
    else {
      const day = dayOf(captured);
      day.captured += 1;
      if (subject.occurrences.some((row) => row.imported === true)) day.importedCaptured += 1;
    }
    if (!TERMINAL.has(disposition)) continue;
    const closed = utcDay(nullableTextField(issue, "closedAt"));
    if (closed === null) {
      unknownClosureDates += 1;
      continue;
    }
    const day = dayOf(closed);
    day.retired += 1;
    if (subject.transitions.some((row) => row.imported === true && row.toDisposition === disposition)) day.importedRetired += 1;
  }
  const buckets = [];
  let capturedCumulative = 0;
  let retiredCumulative = 0;
  for (const date of [...days.keys()].sort()) {
    const day = days.get(date) as Day;
    capturedCumulative += day.captured;
    retiredCumulative += day.retired;
    const allImported = day.importedCaptured === day.captured && day.importedRetired === day.retired &&
      day.importedCaptured + day.importedRetired > 0;
    buckets.push({
      date,
      capturedCumulative,
      retiredCumulative,
      openDifference: capturedCumulative - retiredCumulative,
      origin: allImported ? ("register-history" as const) : ("store" as const),
    });
  }
  return {
    buckets,
    unknownCaptureDates,
    unknownClosureDates,
    currentOpen,
    incompleteHistory: unknownCaptureDates > 0 || unknownClosureDates > 0,
  };
}

/** One repository milestone grouping and its MStar membership from admitted evidence. */
export function remoteMilestones(view: RemoteReadView, milestoneId?: string): MilestoneRead {
  const evidence = requireRemoteEvidence(view);
  const source = evidence.snapshot?.project.milestones ?? [];
  if (milestoneId !== undefined && !source.some((row) => row.milestoneId === milestoneId)) {
    throw new MilestoneError("milestone.not-found", `Milestone ${milestoneId} does not exist.`);
  }
  const subjects = (evidence.snapshot?.issues ?? []).flatMap((issue) => issue.mstar === null ? [] : [{ issue, subject: issue.mstar }]);
  const milestones: RepositoryMilestoneDTO[] = source
    .filter((row) => milestoneId === undefined || row.milestoneId === milestoneId)
    .sort((left, right) => left.ordinal - right.ordinal || (left.milestoneId < right.milestoneId ? -1 : 1))
    .map((row) => {
      const held = subjects.filter((entry) => nullableTextField(entry.issue, "milestoneId") === row.milestoneId);
      const dispositions = held.map((entry) => dispositionOf(entry.issue));
      return {
        milestoneId: row.milestoneId,
        name: row.name,
        effortSessions: row.effortSessions,
        status: row.status,
        ordinal: row.ordinal,
        revision: row.revision,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        totalIssues: held.length,
        openIssues: dispositions.filter((value) => value === "open").length,
        resolvedIssues: dispositions.filter((value) => value === "resolved").length,
        otherRetiredIssues: dispositions.filter((value) => value !== "open" && value !== "resolved").length,
      };
    });
  const issues = subjects
    .filter((entry) => nullableTextField(entry.issue, "milestoneId") !== null)
    .filter((entry) => milestoneId === undefined || nullableTextField(entry.issue, "milestoneId") === milestoneId)
    .sort((left, right) => {
      const leftId = nullableTextField(left.issue, "milestoneId") as string;
      const rightId = nullableTextField(right.issue, "milestoneId") as string;
      return leftId < rightId ? -1 : leftId > rightId ? 1 : left.subject.issueRef < right.subject.issueRef ? -1 : 1;
    })
    .map((entry) => ({
      id: entry.subject.issueRef,
      title: textField(entry.issue, "title"),
      acceptance: textField(entry.issue, "acceptance"),
      disposition: dispositionOf(entry.issue),
      revision: numberField(entry.issue, "revision"),
      milestoneId: nullableTextField(entry.issue, "milestoneId") as string,
    }));
  const unassignedIssues = subjects.filter((entry) => nullableTextField(entry.issue, "milestoneId") === null).length;
  return { milestones, issues, unassignedIssues };
}

/** Repository milestone names, ordered by their stable ordinal. */
export function remoteMilestoneNames(view: RemoteReadView): MilestoneNamesRead {
  return { milestones: remoteMilestones(view).milestones.map((milestone) => ({ name: milestone.name })) };
}
