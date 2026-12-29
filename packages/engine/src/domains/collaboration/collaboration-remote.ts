import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  readCollaborationBinding,
  initializeRemoteCacheStore,
  ISSUE_REF_PATTERN,
  localPredecessorRetiredPath,
  openRemoteCache,
  readLocalPredecessorLane,
  retireLocalPredecessorLane,
  writeRemoteCacheStage,
  writeRemoteCollaborationBinding,
  withRemoteCacheWrite,
  assertIssueRef,
  assertRemoteCacheIdentity,
  withCollaborationLockFile,
  type CollaborationAuthority,
  type CollaborationBinding,
  type CollaborationStoreHandle,
  type IssueRef,
} from "../../kernel/collaboration-store.js";
import {
  IssueError,
  ISSUE_DISPOSITIONS,
  ISSUE_KINDS,
  ISSUE_PROVENANCE_KINDS,
  ISSUE_RELATIONS,
  ISSUE_SEVERITIES,
  MILESTONE_STATUSES,
  requireSemanticKey,
  type RemoteMilestone,
} from "../../kernel/contracts.js";
import {
  assertSelectionUnchanged,
  CollaborationIdentityError,
  isGitHubId,
  isGitHubOwner,
  isGitHubRepo,
  resolveCollaborationLocation,
  type AudiencePolicy,
  type CollaborationLocation,
  type CollaborationSelection,
  type CollaborationSelectorBinding,
} from "../../kernel/collaboration-identity.js";
import {
  StoreError,
  nowRfc3339,
  type StoreContext,
  type StoreDb,
  type StoreErrorCode,
} from "../../kernel/sqlite-runtime.js";

let remoteBindTransitionGapForTest: (() => void) | undefined;
export function setRemoteBindTransitionGapForTest(callback: (() => void) | undefined): void {
  remoteBindTransitionGapForTest = callback;
}

let remoteBindingPublicationGapForTest: (() => void | Promise<void>) | undefined;
export function setRemoteBindingPublicationGapForTest(
  callback: (() => void | Promise<void>) | undefined,
): void {
  remoteBindingPublicationGapForTest = callback;
}

/** note: The dedicated Linear project the repository is bound to. */
export type LinearProjectScope = Readonly<{
  provider: "linear";
  workspaceId: string;
  teamId: string;
  projectId: string;
}>;

/** note: The dedicated GitHub Issues repository the repository is bound to. */
export type GitHubProjectScope = Readonly<{
  provider: "github";
  owner: string;
  repo: string;
  repositoryId: string;
}>;

/** note: The dedicated provider scope (Linear project or GitHub repository) the repository is bound to. */
export type ProviderProjectScope = LinearProjectScope | GitHubProjectScope;

/** note: The bound provider record an MStar issue is anchored to. */
export type ProviderIssueIdentity =
  | (LinearProjectScope & Readonly<{ issueId: string }>)
  | (GitHubProjectScope & Readonly<{ issueId: string }>);

/** note: The five capabilities a binding must prove before it can hold authority. */
export type ScopeCapabilities = Readonly<{
  fullRead: boolean;
  appendOnly: boolean;
  exactLookup: boolean;
  fieldFidelity: boolean;
  privateAudience: boolean;
}>;

/** note: What the Host Agent's live access check established for the repository binding. */
export type ScopeOutcome =
  | Readonly<{
      kind: "verified";
      readerId: string;
      capabilities: ScopeCapabilities;
    }>
  | Readonly<{ kind: "unavailable" | "scope-mismatch" | "denied" | "revoked" | "unsafe-fidelity" }>;

/** note: One project's verified (or refused) access at the host's `checkedAt`. */
export type ScopeCheck = Readonly<{
  scope: ProviderProjectScope;
  audiencePolicy?: AudiencePolicy;
  checkedAt: string;
  outcome: ScopeOutcome;
}>;

/** note: `remote bind --input` - exactly one positive check per selected project. */
export type VerificationBatch = Readonly<{
  version: 1;
  selectorCommit: string;
  generation: number;
  checks: readonly ScopeCheck[];
}>;

/**
 * note: The MStar subject as it travels in the snapshot. Its interior history is the
 * reviewed subject document the read boundary consumes, so this boundary
 * validates that each named member is present with the contract's container
 * kind and preserves it whole - it does not reinterpret local authority.
 */
export type RemoteMstarIssue = Readonly<{
  issueRef: string;
  fields: Record<string, unknown>;
  occurrences: readonly Record<string, unknown>[];
  transitions: readonly Record<string, unknown>[];
  relations: readonly Record<string, unknown>[];
  provenance: readonly Record<string, unknown>[];
}>;

/** note: `mstar: null` is a provider-only issue: visible, never counted as an MStar record. */
export type RemoteIssue = Readonly<{
  identity: ProviderIssueIdentity;
  nativeTitle: string;
  nativeStatus: string;
  providerUpdatedAt: string;
  mstar: RemoteMstarIssue | null;
}>;

/**
 * note: Provider-backed project identity as the observation carries it. A fresh or
 * rebuilt cache has no local project row, so the observation itself must be able
 * to convey what the provider says the project is; nothing here re-introduces a
 * document registry.
 */
export type RemoteSnapshotProject = Readonly<{
  binding: ProviderProjectScope;
  milestones: readonly RemoteMilestone[];
}>;

/** note: A complete traversal, or the one known gap that makes this a partial observation. */
export type SnapshotCoverage =
  | Readonly<{ kind: "complete" }>
  | Readonly<{
      kind: "partial";
      stream: "issues" | "comments" | "journal";
      nextCursor: string | null;
      code: string;
    }>;

export type RemoteSnapshot = Readonly<{
  asOf: string;
  coverage: SnapshotCoverage;
  project: RemoteSnapshotProject;
  issues: readonly RemoteIssue[];
}>;

/** note: `remote observe --input` - one verification and at most one whole-project snapshot. */
export type ObservationSubmission = Readonly<{
  version: 1;
  selectorCommit: string;
  generation: number;
  check: ScopeCheck;
  expectRevision: number;
  snapshot: RemoteSnapshot | null;
}>;

type ObservationHeader = Omit<ObservationSubmission, "snapshot"> & Readonly<{ snapshot: unknown }>;

const RCF3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const SHA256 = /^[0-9a-f]{64}$/;
const GIT_OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const LINEAR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const UUID = LINEAR_ID;

const CAPABILITY_KEYS = ["fullRead", "appendOnly", "exactLookup", "fieldFidelity", "privateAudience"] as const;
const MANDATORY_CAPABILITY_KEYS = ["fullRead", "appendOnly", "exactLookup", "fieldFidelity"] as const;

/** note: A positive access check expires 60 seconds after `checkedAt`. */
export const REMOTE_SCOPE_TTL_MS = 60_000;

function invalid(path: string, detail: string): never {
  throw new StoreError("remote.input-invalid", `${path}: ${detail}. Nothing was written.`);
}

function unsafeFidelity(path: string, detail: string): never {
  throw new StoreError("remote.unsafe-fidelity", `${path}: ${detail}. The addressed cache is invalidated instead of serving it.`);
}

const PORTABLE_FIELD_LIMIT = 512;

const URL_TOKEN = /https?:\/\/[^\s"'`<>()[\]{}]+/gi;

const HOME_PATH = /\/(?:Users|home|root|Volumes)\//i;

const URL_CREDENTIAL_KEY =
  /(?:^|[_-])(?:authorization|token|secret|password|passwd|passphrase|credential|api[_-]?key|apikey|access[_-]?token|client[_-]?secret|secret[_-]?key|private[_-]?key)$/i;

const EMBEDDED_PATH = /(?:^|[^\w])\/(?!\/)\S|\b[A-Za-z]:[\\/]|\\\\|~\/|file:\/\//i;

const CREDENTIAL_SHAPE =
  /\bBearer\s+[A-Za-z0-9._~+\/=-]{4,}|\b(?:sk-[A-Za-z0-9_-]{8,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|AKIA[0-9A-Z]{12,})/i;
const AUTHORIZATION_HEADER = /\bauthorization\b\s*[:=]\s*\S/i;
const CREDENTIAL_ASSIGNMENT =
  /\b(?:token|secret|password|passwd|passphrase|credential|api[_\s-]?key|access[_\s-]?token|client[_\s-]?secret|secret[_\s-]?key|private[_\s-]?key)\b\s*[:=]\s*/gi;

function urlRefusal(raw: string): string | null {
  if (HOME_PATH.test(raw)) return "names an absolute home path";
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    // shortcut: a URL the parser rejects is refused only by its visible home path; upgrade: when a malformed form can carry a credential.
    return null;
  }
  if (url.username !== "" || url.password !== "") return "carries URL userinfo credentials";
  const keys = [...url.searchParams.keys(), ...new URLSearchParams(url.hash.slice(1)).keys()];
  if (keys.some((key) => URL_CREDENTIAL_KEY.test(key))) return "carries a credential query key";
  return null;
}

function assignedCredential(value: string): boolean {
  if (CREDENTIAL_SHAPE.test(value) || AUTHORIZATION_HEADER.test(value)) return true;
  for (const match of value.matchAll(CREDENTIAL_ASSIGNMENT)) {
    const rest = value.slice((match.index ?? 0) + match[0].length);
    const token = /^\S+/.exec(rest)?.[0];
    if (token === undefined) continue;
    if (!/^\s+\S/.test(rest.slice(token.length))) return true;
  }
  return false;
}

function portableValue(value: unknown, path: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") {
    unsafeFidelity(path, "carries a structured value, which the reviewed portable representation cannot keep");
  }
  if (value.length > PORTABLE_FIELD_LIMIT) {
    unsafeFidelity(path, `is longer than ${String(PORTABLE_FIELD_LIMIT)} characters`);
  }
  if (/[\u0000-\u001f\u007f]/.test(value)) unsafeFidelity(path, "carries a control character");
  for (const match of value.matchAll(URL_TOKEN)) {
    const refusal = urlRefusal(match[0]);
    if (refusal !== null) unsafeFidelity(path, `${refusal}, which the snapshot cannot represent`);
  }
  const withoutUrls = value.replace(URL_TOKEN, " ");
  if (
    /^(?:[A-Za-z]:[\\/]|[\\/~])/.test(value) ||
    value.split(/[\\/]/).includes("..") ||
    EMBEDDED_PATH.test(withoutUrls) ||
    assignedCredential(value)
  ) {
    unsafeFidelity(path, "carries a filesystem location or credential material, which the snapshot cannot represent");
  }
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function record(value: unknown, path: string): Record<string, unknown> {
  if (!isRecord(value)) invalid(path, "must be an object");
  return value;
}

function list(value: unknown, path: string): readonly unknown[] {
  if (!Array.isArray(value)) invalid(path, "must be an array");
  return value;
}

function text(value: unknown, path: string): string {
  if (typeof value !== "string" || value.trim() === "") invalid(path, "must be a non-empty string");
  return value;
}

function semanticKey(value: unknown, path: string): string {
  if (typeof value !== "string") invalid(path, "must be a non-empty string");
  try {
    return requireSemanticKey(path, value);
  } catch (error) {
    invalid(path, error instanceof IssueError ? error.message : "is unknown or ambiguous");
  }
}

function optionalText(value: unknown, path: string): string | null {
  if (value === null) return null;
  return text(value, path);
}

function instant(value: unknown, path: string): string {
  const raw = text(value, path);
  if (!RCF3339.test(raw) || !Number.isFinite(Date.parse(raw))) {
    invalid(path, "must be a UTC RFC 3339 instant (YYYY-MM-DDTHH:MM:SS[.fff]Z)");
  }
  return raw;
}

function digest(value: unknown, path: string): string {
  const raw = text(value, path);
  if (!SHA256.test(raw)) invalid(path, "must be a canonical lowercase SHA-256 digest");
  return raw;
}

function integer(value: unknown, path: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) invalid(path, "must be a safe integer");
  return value;
}

function positiveInteger(value: unknown, path: string): number {
  const raw = integer(value, path);
  if (raw <= 0) invalid(path, "must be a positive integer");
  return raw;
}

function nonNegativeInteger(value: unknown, path: string): number {
  const raw = integer(value, path);
  if (raw < 0) invalid(path, "must be a non-negative integer");
  return raw;
}

function boolean(value: unknown, path: string): boolean {
  if (typeof value !== "boolean") invalid(path, "must be a boolean");
  return value;
}

function oneOf<const T extends string>(value: unknown, allowed: readonly T[], path: string): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    invalid(path, `must be one of ${allowed.join("|")}`);
  }
  return value as T;
}

function allowOnly(
  body: Record<string, unknown>,
  path: string,
  allowed: readonly string[],
  errors?: string[],
): void {
  for (const key of Object.keys(body)) {
    if (allowed.includes(key)) continue;
    if (errors === undefined) invalid(`${path}.${key}`, "is not a contract field");
    errors.push(`${path}.${key}: is not a contract field`);
  }
}

function diagnosticOf(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.endsWith(NOTHING_WRITTEN) ? message.slice(0, -NOTHING_WRITTEN.length) : message;
}

const NOTHING_WRITTEN = ". Nothing was written.";

function collected<T>(errors: string[] | undefined, read: () => T, fallback: T): T {
  if (errors === undefined) return read();
  try {
    return read();
  } catch (error) {
    if (error instanceof StoreError && error.code === "remote.unsafe-fidelity") throw error;
    errors.push(diagnosticOf(error));
    return fallback;
  }
}

function stringList(value: unknown, path: string): string[] {
  return list(value, path).map((entry, index) => text(entry, `${path}[${index}]`));
}

function nullableString(value: unknown, path: string): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string") invalid(path, "must be a string or null");
  return value;
}

function nullableInstant(value: unknown, path: string): string | null {
  if (value === undefined || value === null) return null;
  return instant(value, path);
}

function eventId(value: unknown, path: string): string {
  const raw = text(value, path);
  if (!UUID.test(raw)) invalid(path, "must be a stable event UUID");
  return raw;
}

function linearId(value: unknown, path: string): string {
  const raw = text(value, path);
  if (!LINEAR_ID.test(raw)) invalid(path, "must be an immutable Linear object id (lowercase UUID)");
  return raw;
}

function githubId(value: unknown, path: string): string {
  const raw = text(value, path);
  if (!isGitHubId(raw)) {
    invalid(path, "must be an immutable GitHub numeric id (canonical base-10 string; never '#number', leading zeros, node_id, or title)");
  }
  return raw;
}

function githubOwnerSlug(value: unknown, path: string): string {
  const raw = text(value, path);
  if (!isGitHubOwner(raw)) invalid(path, "must be a normalized lowercase GitHub owner login");
  return raw;
}

function githubRepoSlug(value: unknown, path: string): string {
  const raw = text(value, path);
  if (!isGitHubRepo(raw)) invalid(path, "must be a normalized lowercase GitHub repository name (not '.', '..', or trailing '.git')");
  return raw;
}

function providerRecordId(value: unknown, provider: "linear" | "github", path: string): string {
  return provider === "github" ? githubId(value, path) : linearId(value, path);
}

function anyProviderRecordId(value: unknown, path: string): string {
  const raw = text(value, path);
  if (LINEAR_ID.test(raw) || isGitHubId(raw)) return raw;
  invalid(path, "must be an immutable provider object id (Linear lowercase UUID or canonical base-10 GitHub numeric id)");
}

function effectiveAudiencePolicy(value: AudiencePolicy | undefined): AudiencePolicy {
  return value ?? "private-required";
}

function parseOptionalAudiencePolicy(
  value: unknown,
  provider: "linear" | "github",
  path: string,
): AudiencePolicy | undefined {
  if (value === undefined) return undefined;
  const parsed = oneOf(value, ["private-required", "public-opt-in"] as const, path);
  if (provider === "linear" && parsed === "public-opt-in") {
    throw new StoreError(
      "remote.unsafe-fidelity",
      `${path}: audiencePolicy 'public-opt-in' applies only to GitHub bindings. Remove audiencePolicy or set it to 'private-required' and resubmit; nothing was written.`,
    );
  }
  return parsed;
}

function projectScope(value: unknown, path: string, errors?: string[]): ProviderProjectScope {
  const body = record(value, path);
  const provider = collected(errors, () => oneOf(body.provider, ["linear", "github"] as const, `${path}.provider`), "linear");
  if (provider === "github") {
    for (const forbidden of ["workspaceId", "teamId", "projectId"]) {
      if (Object.hasOwn(body, forbidden)) {
        const message = `${path}.${forbidden}: is not a contract field for a GitHub scope`;
        if (errors === undefined) invalid(`${path}.${forbidden}`, "is not a contract field for a GitHub scope");
        errors.push(message);
      }
    }
    return {
      provider: "github",
      owner: collected(errors, () => githubOwnerSlug(body.owner, `${path}.owner`), ""),
      repo: collected(errors, () => githubRepoSlug(body.repo, `${path}.repo`), ""),
      repositoryId: collected(errors, () => githubId(body.repositoryId, `${path}.repositoryId`), ""),
    };
  }
  for (const forbidden of ["owner", "repo", "repositoryId"]) {
    if (Object.hasOwn(body, forbidden)) {
      const message = `${path}.${forbidden}: is not a contract field for a Linear scope`;
      if (errors === undefined) invalid(`${path}.${forbidden}`, "is not a contract field for a Linear scope");
      errors.push(message);
    }
  }
  return {
    provider: "linear",
    workspaceId: collected(errors, () => linearId(body.workspaceId, `${path}.workspaceId`), ""),
    teamId: collected(errors, () => linearId(body.teamId, `${path}.teamId`), ""),
    projectId: collected(errors, () => linearId(body.projectId, `${path}.projectId`), ""),
  };
}

function issueIdentity(value: unknown, path: string, errors?: string[]): ProviderIssueIdentity {
  const body = record(value, path);
  if (body.provider === "github") {
    allowOnly(body, path, ["provider", "owner", "repo", "repositoryId", "issueId"], errors);
    const scope = projectScope(body, path, errors);
    if (scope.provider !== "github") {
      return {
        provider: "github",
        owner: "",
        repo: "",
        repositoryId: "",
        issueId: collected(errors, () => githubId(body.issueId, `${path}.issueId`), ""),
      };
    }
    return { ...scope, issueId: collected(errors, () => githubId(body.issueId, `${path}.issueId`), "") };
  }
  allowOnly(body, path, ["provider", "workspaceId", "teamId", "projectId", "issueId"], errors);
  const scope = projectScope(body, path, errors);
  if (scope.provider !== "linear") {
    return {
      provider: "linear",
      workspaceId: "",
      teamId: "",
      projectId: "",
      issueId: collected(errors, () => linearId(body.issueId, `${path}.issueId`), ""),
    };
  }
  return { ...scope, issueId: collected(errors, () => linearId(body.issueId, `${path}.issueId`), "") };
}

function sameScope(left: ProviderProjectScope, right: ProviderProjectScope): boolean {
  if (left.provider !== right.provider) return false;
  if (left.provider === "linear" && right.provider === "linear") {
    return (
      left.workspaceId === right.workspaceId &&
      left.teamId === right.teamId &&
      left.projectId === right.projectId
    );
  }
  if (left.provider === "github" && right.provider === "github") {
    return (
      left.owner === right.owner &&
      left.repo === right.repo &&
      left.repositoryId === right.repositoryId
    );
  }
  return false;
}

function capabilities(value: unknown, path: string): ScopeCapabilities {
  const body = record(value, path);
  const result: Record<string, boolean> = {};
  for (const key of CAPABILITY_KEYS) {
    const flag = body[key];
    if (typeof flag !== "boolean") invalid(`${path}.${key}`, "must be a boolean");
    result[key] = flag;
  }
  return result as ScopeCapabilities;
}

function scopeOutcome(value: unknown, path: string): ScopeOutcome {
  const body = record(value, path);
  const kind = body.kind;
  if (kind === "verified") {
    const proven = capabilities(body.capabilities, `${path}.capabilities`);
    for (const key of MANDATORY_CAPABILITY_KEYS) {
      if (!proven[key]) invalid(`${path}.capabilities.${key}`, "an authoritative binding needs every capability");
    }
    return {
      kind: "verified",
      readerId: text(body.readerId, `${path}.readerId`),
      capabilities: proven,
    };
  }
  return { kind: oneOf(kind, ["unavailable", "scope-mismatch", "denied", "revoked", "unsafe-fidelity"], `${path}.kind`) };
}

const NEGATIVE_OUTCOME_CODES: Readonly<Record<Exclude<ScopeOutcome["kind"], "verified">, StoreErrorCode>> = {
  unavailable: "remote.unavailable",
  "scope-mismatch": "remote.scope-mismatch",
  denied: "remote.denied",
  revoked: "remote.revoked",
  "unsafe-fidelity": "remote.unsafe-fidelity",
};

function scopeCheck(value: unknown, path: string): ScopeCheck {
  const body = record(value, path);
  allowOnly(body, path, ["scope", "audiencePolicy", "checkedAt", "outcome"]);
  const scope = projectScope(body.scope, `${path}.scope`);
  const audiencePolicy = parseOptionalAudiencePolicy(body.audiencePolicy, scope.provider, `${path}.audiencePolicy`);
  return {
    scope,
    ...(audiencePolicy === undefined ? {} : { audiencePolicy }),
    checkedAt: instant(body.checkedAt, `${path}.checkedAt`),
    outcome: scopeOutcome(body.outcome, `${path}.outcome`),
  };
}

function verificationBatch(value: unknown): VerificationBatch {
  const body = record(value, "batch");
  if (body.version !== 1) invalid("batch.version", "must be 1");
  const selectorCommit = text(body.selectorCommit, "batch.selectorCommit");
  if (!GIT_OBJECT_ID.test(selectorCommit)) invalid("batch.selectorCommit", "must be a Git object id");
  const checks = list(body.checks, "batch.checks");
  if (checks.length !== 1) invalid("batch.checks", "must contain exactly one check");
  return {
    version: 1,
    selectorCommit,
    generation: positiveInteger(body.generation, "batch.generation"),
    checks: checks.map((entry, index) => scopeCheck(entry, `batch.checks[${index}]`)),
  };
}

function milestone(value: unknown, path: string): RemoteMilestone {
  const body = record(value, path);
  if (Object.hasOwn(body, "target")) invalid(`${path}.target`, '"target" is retired; submit "effortSessions" as null or an integer of at least 1 (a count of standard sessions)');
  return {
    milestoneId: text(body.milestoneId, `${path}.milestoneId`),
    name: text(body.name, `${path}.name`),
    effortSessions: body.effortSessions === null ? null : positiveInteger(body.effortSessions, `${path}.effortSessions`),
    status: oneOf(body.status, MILESTONE_STATUSES, `${path}.status`),
    ordinal: nonNegativeInteger(body.ordinal, `${path}.ordinal`),
    revision: positiveInteger(body.revision, `${path}.revision`),
    createdAt: instant(body.createdAt, `${path}.createdAt`),
    updatedAt: instant(body.updatedAt, `${path}.updatedAt`),
  };
}

const MSTAR_FIELD_KEYS = [
  "title", "kind", "severity", "disposition", "impact", "acceptance", "owner", "registeredAt", "closedAt",
  "closureNote", "createdAt", "updatedAt", "revision", "milestoneId",
] as const;

function mstarFields(value: unknown, path: string, errors?: string[]): Record<string, unknown> {
  const body = collected(errors, () => record(value, path), {} as Record<string, unknown>);
  allowOnly(body, path, MSTAR_FIELD_KEYS, errors);
  return {
    title: collected(errors, () => text(body.title, `${path}.title`), ""),
    kind: collected(errors, () => oneOf(body.kind, ISSUE_KINDS, `${path}.kind`), "bug"),
    severity: collected(errors, () => oneOf(body.severity, ISSUE_SEVERITIES, `${path}.severity`), "high"),
    disposition: collected(errors, () => oneOf(body.disposition, ISSUE_DISPOSITIONS, `${path}.disposition`), "open"),
    impact: collected(errors, () => text(body.impact, `${path}.impact`), ""),
    acceptance: collected(errors, () => text(body.acceptance, `${path}.acceptance`), ""),
    owner: collected(errors, () => nullableString(body.owner, `${path}.owner`), null),
    registeredAt: collected(errors, () => nullableInstant(body.registeredAt, `${path}.registeredAt`), null),
    closedAt: collected(errors, () => nullableInstant(body.closedAt, `${path}.closedAt`), null),
    closureNote: collected(errors, () => nullableString(body.closureNote, `${path}.closureNote`), null),
    createdAt: collected(errors, () => instant(body.createdAt, `${path}.createdAt`), ""),
    updatedAt: collected(errors, () => instant(body.updatedAt, `${path}.updatedAt`), ""),
    revision: collected(errors, () => positiveInteger(body.revision, `${path}.revision`), 0),
    milestoneId: collected(errors, () => nullableString(body.milestoneId, `${path}.milestoneId`), null),
  };
}

const OCCURRENCE_KEYS = [
  "eventId", "occurrenceKey", "sourceKind", "sourceIdentity", "rootCauseKey", "acceptanceKey", "location",
  "observedBehavior", "evidence", "discoveredAt", "recordedAt", "imported",
] as const;

function occurrence(value: unknown, path: string, errors?: string[]): Record<string, unknown> {
  const body = record(value, path);
  allowOnly(body, path, OCCURRENCE_KEYS, errors);
  return {
    eventId: collected(errors, () => eventId(body.eventId, `${path}.eventId`), ""),
    occurrenceKey: collected(errors, () => text(body.occurrenceKey, `${path}.occurrenceKey`), ""),
    sourceKind: collected(errors, () => text(body.sourceKind, `${path}.sourceKind`), ""),
    sourceIdentity: collected(errors, () => text(body.sourceIdentity, `${path}.sourceIdentity`), ""),
    rootCauseKey: collected(errors, () => text(body.rootCauseKey, `${path}.rootCauseKey`), ""),
    acceptanceKey: collected(errors, () => text(body.acceptanceKey, `${path}.acceptanceKey`), ""),
    location: collected(errors, () => text(body.location, `${path}.location`), ""),
    observedBehavior: collected(errors, () => text(body.observedBehavior, `${path}.observedBehavior`), ""),
    evidence: collected(errors, () => stringList(body.evidence, `${path}.evidence`), []),
    discoveredAt: collected(errors, () => nullableInstant(body.discoveredAt, `${path}.discoveredAt`), null),
    recordedAt: collected(errors, () => instant(body.recordedAt, `${path}.recordedAt`), ""),
    imported: collected(errors, () => boolean(body.imported, `${path}.imported`), false),
  };
}

function frozenOccurrence(value: unknown, path: string, errors?: string[]): Record<string, unknown> {
  const row = occurrence(value, path, errors);
  return {
    ...row,
    rootCauseKey: collected(errors, () => semanticKey(row.rootCauseKey, `${path}.rootCauseKey`), ""),
    acceptanceKey: collected(errors, () => semanticKey(row.acceptanceKey, `${path}.acceptanceKey`), ""),
  };
}

const TRANSITION_KEYS = [
  "eventId", "fromDisposition", "toDisposition", "actor", "occurredAt", "recordedAt", "reason", "evidence",
  "issueRevision", "imported",
] as const;

const TRANSITION_EVIDENCE_KEYS = ["reason", "scope", "references", "canonicalIssueId", "alignmentRef"] as const;

function transitionEvidence(value: unknown, path: string, errors?: string[]): Record<string, unknown> {
  const body = record(value, path);
  allowOnly(body, path, TRANSITION_EVIDENCE_KEYS, errors);
  const evidence: Record<string, unknown> = {};
  for (const key of TRANSITION_EVIDENCE_KEYS) {
    if (!(key in body)) continue;
    evidence[key] = collected(
      errors,
      () =>
        key === "references" ? stringList(body.references, `${path}.references`) : nullableString(body[key], `${path}.${key}`),
      key === "references" ? [] : null,
    );
  }
  return evidence;
}

const IMPORTED_RECORD_FIELDS = [
  ["legacyId", "id"],
  ["title", "title"],
  ["severity", "severity"],
  ["source", "source"],
  ["scope", "scope"],
  ["decision", "decision"],
  ["owner", "owner"],
  ["target", "target"],
  ["tracking", "tracking"],
  ["detailDoc", "detail_doc"],
  ["lifecycle", "lifecycle"],
  ["closedAt", "closed_at"],
  ["closureNote", "closure_note"],
  ["closureEvidence", "closure_evidence"],
  ["supersededBy", "superseded_by"],
  ["sourcePlan", "source_plan"],
  ["registeredAt", "registered_at"],
] as const;

const IMPORTED_RECORD_KEYS: ReadonlySet<string> = new Set(
  IMPORTED_RECORD_FIELDS.flatMap(([portable, legacy]) => [portable, legacy]),
);

function importedRecord(value: unknown, path: string, errors?: string[]): Record<string, string | null> {
  const body = record(value, path);
  for (const key of Object.keys(body)) {
    if (!IMPORTED_RECORD_KEYS.has(key)) {
      unsafeFidelity(`${path}.${key}`, "is not a field the reviewed portable representation defines");
    }
  }
  const portable: Record<string, string | null> = {};
  for (const [key, legacy] of IMPORTED_RECORD_FIELDS) {
    if (key !== legacy && legacy in body && key in body) {
      const message = `${path}.${key}: duplicates ${legacy}; send one spelling`;
      if (errors === undefined) invalid(`${path}.${key}`, `duplicates ${legacy}; send one spelling`);
      errors.push(message);
    }
    if (!(legacy in body) && !(key in body)) continue;
    const sent = legacy in body ? legacy : key;
    const read = () => portableValue(body[sent], `${path}.${sent}`);
    if (errors === undefined) {
      portable[key] = read();
      continue;
    }
    try {
      portable[key] = read();
    } catch (error) {
      if (error instanceof StoreError && error.code !== "remote.unsafe-fidelity") {
        errors.push(diagnosticOf(error));
        portable[key] = null;
        continue;
      }
      throw error;
    }
  }
  if (Object.keys(portable).length === 0) {
    const message = `${path}: must carry the imported record's business fields (legacy id, title, lifecycle, ...)`;
    if (errors === undefined) invalid(path, "must carry the imported record's business fields (legacy id, title, lifecycle, ...)");
    errors.push(message);
  }
  return portable;
}

function transition(value: unknown, path: string, errors?: string[]): Record<string, unknown> {
  const body = record(value, path);
  allowOnly(body, path, TRANSITION_KEYS, errors);
  if (!("evidence" in body)) {
    const message = `${path}.evidence: must be present (the recorded transition evidence)`;
    if (errors === undefined) invalid(`${path}.evidence`, "must be present (the recorded transition evidence)");
    errors.push(message);
  }
  const imported = collected(errors, () => boolean(body.imported, `${path}.imported`), false);
  return {
    eventId: collected(errors, () => eventId(body.eventId, `${path}.eventId`), ""),
    fromDisposition: collected(errors, () => oneOf(body.fromDisposition, ISSUE_DISPOSITIONS, `${path}.fromDisposition`), "open"),
    toDisposition: collected(errors, () => oneOf(body.toDisposition, ISSUE_DISPOSITIONS, `${path}.toDisposition`), "open"),
    actor: collected(errors, () => nullableString(body.actor, `${path}.actor`), null),
    occurredAt: collected(errors, () => nullableInstant(body.occurredAt, `${path}.occurredAt`), null),
    recordedAt: collected(errors, () => instant(body.recordedAt, `${path}.recordedAt`), ""),
    reason: collected(errors, () => text(body.reason, `${path}.reason`), ""),
    evidence: imported
      ? importedRecord(body.evidence, `${path}.evidence`, errors)
      : transitionEvidence(body.evidence, `${path}.evidence`, errors),
    issueRevision: collected(errors, () => nonNegativeInteger(body.issueRevision, `${path}.issueRevision`), 0),
    imported,
  };
}

const RELATION_KEYS = ["relation", "target"] as const;

function relation(value: unknown, path: string, errors?: string[]): Record<string, unknown> {
  const body = record(value, path);
  allowOnly(body, path, RELATION_KEYS, errors);
  return {
    relation: collected(errors, () => oneOf(body.relation, ISSUE_RELATIONS, `${path}.relation`), "related"),
    target: collected(errors, () => assertIssueRef(text(body.target, `${path}.target`)), "mstar:issue:00000000-0000-4000-8000-000000000000"),
  };
}

function provenanceKinds(): readonly string[] {
  return [...ISSUE_PROVENANCE_KINDS, "capture", "migration"];
}

const PROVENANCE_KEYS = [
  "eventId", "kind", "target", "sourceHash", "origin", "legacyProject", "legacyBucket", "legacyEntryId",
  "legacyRecord", "legacyJson", "importedAt",
] as const;

function provenanceRecord(body: Record<string, unknown>, path: string, errors?: string[]): Record<string, string | null> | null {
  if ("legacyJson" in body && "legacyRecord" in body) {
    const message = `${path}.legacyRecord: duplicates legacyJson; send one representation`;
    if (errors === undefined) invalid(`${path}.legacyRecord`, "duplicates legacyJson; send one representation");
    errors.push(message);
  }
  if ("legacyRecord" in body) {
    return body.legacyRecord === null ? null : importedRecord(body.legacyRecord, `${path}.legacyRecord`, errors);
  }
  if (!("legacyJson" in body) || body.legacyJson === null) return null;
  const raw = body.legacyJson;
  if (typeof raw !== "string") unsafeFidelity(`${path}.legacyJson`, "must be the legacy row's JSON text or null");
  // shortcut: one legacy register row is a small JSON document; 64 KiB is far above any
  // observed row, and a larger one is refused rather than parsed unbounded.
  // upgrade: when a legacy register row can exceed 64 KiB.
  if (raw.length > 64 * 1024) unsafeFidelity(`${path}.legacyJson`, "is too large to be one legacy register row");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    unsafeFidelity(`${path}.legacyJson`, "is not JSON the reviewed representation can read");
  }
  return importedRecord(parsed, `${path}.legacyJson`, errors);
}

function provenanceLink(value: unknown, path: string, errors?: string[]): Record<string, unknown> {
  const body = record(value, path);
  allowOnly(body, path, PROVENANCE_KEYS, errors);
  const readTarget = () => {
    const target = portableValue(text(body.target, `${path}.target`), `${path}.target`);
    if (target === null) invalid(`${path}.target`, "must be a non-empty string");
    return target;
  };
  const readHash = () => {
    const sourceHash = text(body.sourceHash, `${path}.sourceHash`);
    if (!SHA256.test(sourceHash)) invalid(`${path}.sourceHash`, "must be a canonical lowercase SHA-256 digest");
    return sourceHash;
  };
  return {
    eventId: collected(errors, () => eventId(body.eventId, `${path}.eventId`), ""),
    kind: collected(errors, () => oneOf(body.kind, provenanceKinds(), `${path}.kind`), "plan"),
    target: collected(errors, readTarget, ""),
    sourceHash: collected(errors, readHash, ""),
    origin: collected(errors, () => oneOf(body.origin, ["scoped", "unscoped"] as const, `${path}.origin`), "scoped"),
    legacyProject: collected(errors, () => portableValue(body.legacyProject, `${path}.legacyProject`), null),
    legacyBucket: collected(errors, () => portableValue(body.legacyBucket, `${path}.legacyBucket`), null),
    legacyEntryId: collected(errors, () => portableValue(body.legacyEntryId, `${path}.legacyEntryId`), null),
    legacyRecord: provenanceRecord(body, path, errors),
    importedAt: collected(errors, () => nullableInstant(body.importedAt, `${path}.importedAt`), null),
  };
}

function mstarIssue(value: unknown, path: string): RemoteMstarIssue {
  const body = record(value, path);
  allowOnly(body, path, ["issueRef", "fields", "occurrences", "transitions", "relations", "provenance"]);
  return {
    issueRef: assertIssueRef(text(body.issueRef, `${path}.issueRef`)),
    fields: mstarFields(body.fields, `${path}.fields`),
    occurrences: list(body.occurrences, `${path}.occurrences`).map((entry, index) =>
      occurrence(entry, `${path}.occurrences[${index}]`),
    ),
    transitions: list(body.transitions, `${path}.transitions`).map((entry, index) =>
      transition(entry, `${path}.transitions[${index}]`),
    ),
    relations: list(body.relations, `${path}.relations`).map((entry, index) =>
      relation(entry, `${path}.relations[${index}]`),
    ),
    provenance: list(body.provenance, `${path}.provenance`).map((entry, index) =>
      provenanceLink(entry, `${path}.provenance[${index}]`),
    ),
  };
}

function remoteIssue(value: unknown, path: string): RemoteIssue {
  const body = record(value, path);
  return {
    identity: issueIdentity(body.identity, `${path}.identity`),
    nativeTitle: text(body.nativeTitle, `${path}.nativeTitle`),
    nativeStatus: text(body.nativeStatus, `${path}.nativeStatus`),
    providerUpdatedAt: instant(body.providerUpdatedAt, `${path}.providerUpdatedAt`),
    mstar: body.mstar === null ? null : mstarIssue(body.mstar, `${path}.mstar`),
  };
}

function coverage(value: unknown, path: string): SnapshotCoverage {
  const body = record(value, path);
  if (body.kind === "complete") return { kind: "complete" };
  if (body.kind !== "partial") invalid(`${path}.kind`, "must be 'complete' or 'partial'");
  return {
    kind: "partial",
    stream: oneOf(body.stream, ["issues", "comments", "journal"], `${path}.stream`),
    nextCursor: optionalText(body.nextCursor, `${path}.nextCursor`),
    code: text(body.code, `${path}.code`),
  };
}

function snapshot(value: unknown, check: ScopeCheck): RemoteSnapshot {
  const body = record(value, "submission.snapshot");
  const asOf = instant(body.asOf, "submission.snapshot.asOf");
  if (Date.parse(asOf) > Date.parse(check.checkedAt)) {
    invalid("submission.snapshot.asOf", "cannot be later than the check that verified it");
  }
  const project = record(body.project, "submission.snapshot.project");
  // see packages/engine/src/domains/collaboration/collaboration-remote.ts - // invariant: The project document's members are the contract's own: provider identity, the
  // derived head, the verified binding and the admitted milestones. Document identity comes from Git, so
  // no catalog entry appears here, and the retired `roadmap` member stays refused by name.
  allowOnly(project, "submission.snapshot.project", ["binding", "milestones"]);
  const binding = projectScope(project.binding, "submission.snapshot.project.binding");
  if (!sameScope(binding, check.scope)) {
    throw new StoreError(
      "remote.scope-mismatch",
      "The snapshot's provider project does not equal the verified scope; foreign tenant content is never cached. Nothing was written.",
    );
  }
  const milestones = list(project.milestones, "submission.snapshot.project.milestones").map((entry, index) =>
    milestone(entry, `submission.snapshot.project.milestones[${index}]`),
  );
  if (new Set(milestones.map((entry) => entry.milestoneId)).size !== milestones.length) {
    invalid("submission.snapshot.project.milestones", "must not repeat a milestone id");
  }
  const issues = list(body.issues, "submission.snapshot.issues").map((entry, index) =>
    remoteIssue(entry, `submission.snapshot.issues[${index}]`),
  );
  const providers = new Set<string>();
  const references = new Set<string>();
  for (const issue of issues) {
    if (!sameScope(issue.identity, check.scope)) {
      throw new StoreError(
        "remote.scope-mismatch",
        `Issue ${issue.identity.issueId} belongs to another provider scope than the verified scope; a snapshot never carries foreign scope. Nothing was written.`,
      );
    }
    if (providers.has(issue.identity.issueId)) {
      invalid("submission.snapshot.issues", `repeats provider issue ${issue.identity.issueId}`);
    }
    providers.add(issue.identity.issueId);
    if (issue.mstar === null) continue;
    if (references.has(issue.mstar.issueRef)) {
      invalid("submission.snapshot.issues", `two issues carry the same IssueRef ${issue.mstar.issueRef}`);
    }
    references.add(issue.mstar.issueRef);
  }
  return {
    asOf,
    coverage: coverage(body.coverage, "submission.snapshot.coverage"),
    project: {
      binding,
      milestones,
    },
    issues,
  };
}

function observationSubmission(value: unknown): ObservationHeader {
  const body = record(value, "submission");
  if (body.version !== 1) invalid("submission.version", "must be 1");
  const selectorCommit = text(body.selectorCommit, "submission.selectorCommit");
  if (!GIT_OBJECT_ID.test(selectorCommit)) invalid("submission.selectorCommit", "must be a Git object id");
  const check = scopeCheck(body.check, "submission.check");
  return {
    version: 1,
    selectorCommit,
    generation: positiveInteger(body.generation, "submission.generation"),
    check,
    expectRevision: nonNegativeInteger(body.expectRevision, "submission.expectRevision"),
    snapshot: body.snapshot,
  };
}

function remoteSelection(location: CollaborationLocation): CollaborationSelection {
  if (location.mode !== "remote" || location.selection === undefined) {
    throw new StoreError(
      "collaboration.stale-binding",
      `This checkout resolves ${location.mode} collaboration, not a checked remote selector, so there is no provider ` +
        `scope to bind or observe. Nothing was changed.`,
    );
  }
  return location.selection;
}

function selectedBinding(selection: CollaborationSelection): CollaborationSelectorBinding {
  if (selection.binding === null) {
    throw new StoreError("remote.scope-mismatch", "The checked remote selector publishes no repository binding. Nothing was written.");
  }
  return selection.binding;
}

function assertAudiencePolicy(check: ScopeCheck, selected: CollaborationSelectorBinding): AudiencePolicy {
  const selectorPolicy: AudiencePolicy =
    selected.provider === "github" ? effectiveAudiencePolicy(selected.audiencePolicy) : "private-required";
  const hostPolicy: AudiencePolicy = effectiveAudiencePolicy(check.audiencePolicy);

  if (selected.provider === "linear" && hostPolicy === "public-opt-in") {
    throw new StoreError(
      "remote.unsafe-fidelity",
      "The host scope check declares audiencePolicy 'public-opt-in' for a Linear binding, which applies only to GitHub " +
        "bindings. Remove audiencePolicy or set it to 'private-required' and resubmit the scope check; nothing was written.",
    );
  }
  if (check.outcome.kind !== "verified") return selectorPolicy;

  const isPrivate = check.outcome.capabilities.privateAudience;
  if (selectorPolicy === "private-required") {
    if (isPrivate) {
      if (hostPolicy === "public-opt-in") {
        throw new StoreError(
          "remote.unsafe-fidelity",
          "The host scope check declares audiencePolicy 'public-opt-in', which does not match this 'private-required' " +
            "selector binding. Resubmit the scope check with audiencePolicy omitted or 'private-required'; nothing was written.",
        );
      }
      return "private-required";
    }
    if (hostPolicy === "public-opt-in") {
      throw new StoreError(
        "remote.unsafe-fidelity",
        "The host scope check declares audiencePolicy 'public-opt-in' for a non-private repository, but the checked " +
          "selector binding requires 'private-required'. Host opt-in alone never overrides a private-required selector: " +
          "make the repository private and re-verify, or publish a reviewed selector with " +
          "binding.audiencePolicy: 'public-opt-in' and resubmit; nothing was written.",
      );
    }
    throw new StoreError(
      "remote.unsafe-fidelity",
      "The repository is not private (capabilities.privateAudience is false) and the binding requires " +
        "'private-required'. Make the repository private and re-verify, or (for GitHub only) publish a reviewed " +
        "selector with binding.audiencePolicy: 'public-opt-in' and resubmit a scopeCheck declaring " +
        "audiencePolicy: 'public-opt-in'; nothing was written.",
    );
  }
  if (isPrivate) {
    throw new StoreError(
      "remote.scope-mismatch",
      "The selector binding declares audiencePolicy 'public-opt-in', but the host reports the repository is now private " +
        "(capabilities.privateAudience is true). Publish a reviewed selector rotating binding.audiencePolicy back to " +
        "'private-required', then re-run bind/observe; nothing was written.",
    );
  }
  if (hostPolicy !== "public-opt-in") {
    throw new StoreError(
      "remote.scope-mismatch",
      "The selector binding declares audiencePolicy 'public-opt-in' for a public/non-private GitHub repository, " +
        "but the host scope check does not explicitly acknowledge it (audiencePolicy omitted or 'private-required'). " +
        "Resubmit a fresh scopeCheck with audiencePolicy: 'public-opt-in' and capabilities.privateAudience: false; " +
        "nothing was written.",
    );
  }
  return "public-opt-in";
}

function assertCheckAddresses(check: ScopeCheck, selected: CollaborationSelectorBinding): AudiencePolicy {
  const scopeMismatch =
    check.scope.provider !== selected.provider ||
    (check.scope.provider === "linear" && selected.provider === "linear"
      ? check.scope.workspaceId !== selected.workspaceId ||
        check.scope.teamId !== selected.teamId ||
        check.scope.projectId !== selected.projectId
      : check.scope.provider === "github" && selected.provider === "github"
        ? check.scope.owner !== selected.owner ||
          check.scope.repo !== selected.repo ||
          check.scope.repositoryId !== selected.repositoryId
        : true);
  if (scopeMismatch) {
    throw new StoreError(
      "remote.scope-mismatch",
      "The check does not address the repository's selected provider scope (Linear workspace/team/project or GitHub owner/repo/repositoryId). Nothing was written.",
    );
  }
  return assertAudiencePolicy(check, selected);
}

function assertCheckCurrent(check: ScopeCheck, now: number): void {
  const checkedAt = Date.parse(check.checkedAt);
  if (checkedAt > now || now - checkedAt > REMOTE_SCOPE_TTL_MS) {
    throw new StoreError(
      "collaboration.observation-stale",
      `The repository access check at ${check.checkedAt} is not current: it must be dated within ${String(REMOTE_SCOPE_TTL_MS / 1000)} seconds of this process and never in the future. Reverify with the host; nothing was written.`,
    );
  }
}

function negativeRefusal(outcome: ScopeOutcome): StoreError {
  const kind = outcome.kind === "verified" ? "unavailable" : outcome.kind;
  return new StoreError(
    NEGATIVE_OUTCOME_CODES[kind],
    `The host's access check for the repository binding is ${kind}. Nothing was authorized.`,
  );
}

export type RemoteProjectStatus = Readonly<{
  scope: ProviderProjectScope;
  audiencePolicy: AudiencePolicy;
  privateAudience: boolean | null;
  verifiedAt: string;
  outcome: string;
  revision: number;
  completeness: "complete" | "partial" | "unavailable";
  asOf: string | null;
  code: string | null;
  freshness: "fresh" | "expired" | "incomplete";
}>;

export type RemoteStatus = Readonly<{
  version: 1;
  project: RemoteProjectStatus;
  selector: Readonly<{ commit: string; generation: number; phase: "active" | "draining" }>;
  binding: Readonly<{
    state: "bound" | "unbound";
    selectorCommit: string | null;
    generation: number | null;
    storeId: string | null;
    epoch: number | null;
  }>;
  available: boolean;
  code: string | null;
}>;

type StoredBindingRow = {
  selector_commit: string;
  provider: string;
  workspace_id: string | null;
  team_id: string | null;
  provider_project_id: string | null;
  github_owner: string | null;
  github_repo: string | null;
  github_repository_id: string | null;
  audience_policy: string;
  verified_at: string;
  verification_json: string;
};

type StoredObservationRow = {
  revision: number;
  as_of: string | null;
  completeness: "complete" | "partial" | "unavailable";
  code: string | null;
};

function bindingRows(db: StoreDb, generation: number): StoredBindingRow[] {
  return db
    .prepare(
      "select selector_commit, provider, workspace_id, team_id, provider_project_id, " +
        "github_owner, github_repo, github_repository_id, " +
        "audience_policy, verified_at, verification_json from remote_bindings where generation = ?",
    )
    .all(generation)
    .filter((row): row is StoredBindingRow => row !== null && typeof row === "object" && "selector_commit" in row);
}

function scopeFromBindingRow(row: Record<string, unknown>): ProviderProjectScope {
  if (row.provider === "github") {
    if (
      typeof row.github_owner !== "string" || row.github_owner === "" ||
      typeof row.github_repo !== "string" || row.github_repo === "" ||
      typeof row.github_repository_id !== "string" || row.github_repository_id === ""
    ) {
      throw new StoreError(
        "collaboration.unreadable",
        "The cache's GitHub repository binding has incomplete scope columns; rerun the reviewed remote bind.",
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
        "The cache's Linear repository binding has incomplete scope columns; rerun the reviewed remote bind.",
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
    `The cache's repository binding carries unsupported provider '${String(row.provider)}'; rerun the reviewed remote bind.`,
  );
}

function audiencePolicyFromRow(raw: unknown): AudiencePolicy {
  return raw === "public-opt-in" ? "public-opt-in" : "private-required";
}

function verifiedPrivateAudience(verificationJson: string): boolean | null {
  try {
    const parsed: unknown = JSON.parse(verificationJson);
    if (
      isRecord(parsed) &&
      isRecord(parsed.outcome) &&
      parsed.outcome.kind === "verified" &&
      isRecord(parsed.outcome.capabilities) &&
      typeof parsed.outcome.capabilities.privateAudience === "boolean"
    ) {
      return parsed.outcome.capabilities.privateAudience;
    }
  } catch {
  }
  return null;
}

function observationRows(db: StoreDb, generation: number): StoredObservationRow[] {
  return db
    .prepare(
      "select revision, as_of, completeness, code from remote_observations where generation = ?",
    )
    .all(generation)
    .filter(
      (row): row is StoredObservationRow =>
        row !== null && typeof row === "object" && "revision" in row,
    );
}

function outcomeLabel(verificationJson: string): string {
  try {
    const parsed: unknown = JSON.parse(verificationJson);
    if (isRecord(parsed) && isRecord(parsed.outcome) && typeof parsed.outcome.kind === "string") return parsed.outcome.kind;
  } catch {
  }
  return "unavailable";
}

/**
 * `remote status`: the current selector/phase, this checkout's binding state, and
 * each bound project's latest revision, completeness, `asOf` and access verdict.
 * It creates and changes nothing and surfaces no provider content.
 */
export async function readRemoteStatus(context: StoreContext): Promise<RemoteStatus> {
  const location = resolveCollaborationLocation(context);
  const selection = remoteSelection(location);
  const selected = selectedBinding(selection);
  const recorded = readCollaborationBinding(context);
  const bound = recorded !== null && recorded.version === 3 && recorded.repoKey === location.repoKey ? recorded : null;
  const binding =
    bound !== null
      ? {
          state: "bound" as const,
          selectorCommit: bound.selectorCommit,
          generation: bound.generation,
          storeId: bound.storeId,
          epoch: bound.epoch,
        }
      : {
          state: "unbound" as const,
          selectorCommit: null,
          generation: null,
          storeId: null,
          epoch: null,
        };
  const unavailableStatus: RemoteProjectStatus = {
    scope: selected.provider === "github"
      ? { provider: "github", owner: "", repo: "", repositoryId: "" }
      : { provider: "linear", workspaceId: "", teamId: "", projectId: "" },
    audiencePolicy: selected.provider === "github" ? effectiveAudiencePolicy(selected.audiencePolicy) : "private-required",
    privateAudience: null,
    verifiedAt: "",
    outcome: "unavailable",
    revision: 0,
    completeness: "unavailable",
    asOf: null,
    code: null,
    freshness: "incomplete",
  };
  const status = (available: boolean, code: string | null, project: RemoteProjectStatus): RemoteStatus => ({
    version: 1,
    project,
    selector: { commit: selection.commit, generation: selection.generation, phase: selection.phase },
    binding,
    available,
    code,
  });
  if (bound === null) return status(false, "collaboration.stale-binding", unavailableStatus);
  let handle: CollaborationStoreHandle;
  try {
    handle = await openRemoteCache(context, "read", { location, binding: bound });
  } catch (error) {
    if (
      error instanceof StoreError &&
      (error.code === "collaboration.not-initialized" || error.code === "collaboration.not-active")
    ) {
      return status(false, error.code, unavailableStatus);
    }
    throw error;
  }
  try {
    const rows = bindingRows(handle.db, bound.generation);
    const observation = observationRows(handle.db, bound.generation)[0];
    const now = Date.now();
    const projects = rows.map((row): RemoteProjectStatus => {
      const complete = observation?.completeness === "complete";
      const outcome = outcomeLabel(row.verification_json);
      const current = outcome === "verified" && Math.abs(now - Date.parse(row.verified_at)) <= REMOTE_SCOPE_TTL_MS;
      return {
        scope: scopeFromBindingRow(row),
        audiencePolicy: audiencePolicyFromRow(row.audience_policy),
        privateAudience: verifiedPrivateAudience(row.verification_json),
        verifiedAt: row.verified_at,
        outcome,
        revision: observation?.revision ?? 0,
        completeness: observation?.completeness ?? "unavailable",
        asOf: observation?.as_of ?? null,
        code: observation?.code ?? null,
        freshness: current && complete ? "fresh" : complete ? "expired" : "incomplete",
      };
    });

    const unavailable = projects.find((entry) => entry.freshness !== "fresh");
    return status(
      projects.length > 0 && unavailable === undefined,
      projects.length === 0
        ? "remote.unavailable"
        : unavailable === undefined
          ? null
          : unavailable.code ??
            (unavailable.freshness === "expired"
              ? "collaboration.observation-stale"
              : "collaboration.observation-incomplete"),
      projects[0] ?? unavailableStatus,
    );
  } finally {
    handle.close();
  }
}

export type RemoteAvailability = Readonly<{
  revision: number,
  completeness: "complete" | "partial" | "unavailable";
  code: string | null;
}>;

export type RemoteBindResult = Readonly<{
  version: 1;
  selectorCommit: string;
  generation: number;
  replayed: boolean;
  binding: CollaborationBinding;
  availability: readonly RemoteAvailability[];
  retiredPredecessor: Readonly<{ mode: "local" | "mirror"; storeId: string; epoch: number; path: string }> | null;
}>;

function availabilityOf(db: StoreDb, generation: number): readonly RemoteAvailability[] {
  const observation = observationRows(db, generation)[0];
  return [{
    revision: observation?.revision ?? 0,
    completeness: observation?.completeness ?? "unavailable",
    code: observation?.code ?? null,
  }];
}

function assertFreshLane(authority: CollaborationAuthority, db: StoreDb): void {
  if (authority.state === "active") return;
  const row = db
    .prepare("select revision from collaboration_meta where id = 1")
    .get();
  const revision = isRecord(row) ? row.revision : 0;
  const receipts = db.prepare("select count(*) as n from collaboration_operations").get();
  const publications = db.prepare("select count(*) as n from cutover_publications").get();
  const before =
    (typeof revision === "number" ? revision : -1) +
    (isRecord(receipts) && typeof receipts.n === "number" ? receipts.n : -1) +
    (isRecord(publications) && typeof publications.n === "number" ? publications.n : -1);
  if (before !== 0) {
    throw new StoreError(
      "collaboration.not-active",
      "The remote cache lane is staged and holds recorded evidence, so it belongs to an interrupted reviewed bind. " +
        "Rerun the same bind with its identical input; nothing was written.",
    );
  }
}

function publishStagedLane(db: StoreDb, authority: CollaborationAuthority, selection: CollaborationSelection): void {
  if (authority.state === "active") return;
  const at = nowRfc3339();
  const flipped = db
    .prepare(
      "update collaboration_meta set authority_state = 'active', activated_at = ? " +
        "where id = 1 and authority_state = 'staged' and store_id = ? and authority_epoch = ? and revision = 0",
    )
    .run(at, authority.storeId, authority.epoch);
  if (isRecord(flipped) && typeof flipped.changes === "number" && flipped.changes !== 1) {
    throw new StoreError(
      "collaboration.not-active",
      "The staged remote cache lane changed while the bind was publishing it; rerun the same bind. Nothing was written.",
    );
  }
  db.prepare(
    "insert into collaboration_operations(key_space, operation_id, request_hash, result_json, committed_at) " +
      "values ('standalone', ?, ?, ?, ?)",
  ).run(
    `remote-bind:${authority.storeId}:${String(authority.epoch)}`,
    selection.commit,
    JSON.stringify({
      version: 1,
      producer: "remote-bind",
      storeId: authority.storeId,
      epoch: authority.epoch,
      selectorCommit: selection.commit,
      generation: selection.generation,
      createdAt: at,
    }),
    at,
  );
}

function assertPredecessorTransition(
  selection: CollaborationSelection,
  mode: "local" | "mirror",
): void {
  const previous = selection.previous;
  const fence = selection.cutover;
  const lineage = previous !== null && previous.mode === mode && previous.generation < selection.generation;
  const fenced = fence !== null && fence.sourceFenced && fence.pendingOperationIds.length === 0;
  if (!lineage || !fenced) {
    throw new StoreError(
      "collaboration.stale-binding",
      `This scope's canonical lane is a ${mode} predecessor, and the checked selector generation ` +
        `${String(selection.generation)} does not supersede a ${mode} generation with a fenced, pending-free cutover. ` +
        `The predecessor is not proven fenced, so it is never retired. Nothing was written.`,
    );
  }
}

/**
 * `remote bind`: verify every selected project and create (or advance) this
 * checkout's private cache lane.
 *
 * The batch must name the checked commit and generation, carry exactly one
 * positive check per selected project and no others, and each check must
 * address that project's exact provider tuple and writer. A lane that already
 * records a generation may only advance through the reviewed lineage: the
 * selector's `previous` must name the recorded generation and commit, and the
 * transition must be fenced with no pending operations. The cache transaction
 * commits BEFORE the v3 checkout binding is published, and replaying the same
 * batch after a crash completes that publication.
 */
export async function bindRemoteAuthority(context: StoreContext, input: unknown): Promise<RemoteBindResult> {
  const batch = verificationBatch(input);
  const location = resolveCollaborationLocation(context);
  const selection = remoteSelection(location);
  if (batch.selectorCommit !== selection.commit || batch.generation !== selection.generation) {
    throw new StoreError(
      "collaboration.stale-binding",
      `The bind names selector commit ${batch.selectorCommit} generation ${String(batch.generation)}, but the checked ` +
        `selector is ${selection.commit} generation ${String(selection.generation)}. Nothing was changed.`,
    );
  }
  if (selection.phase !== "active") {
    throw new StoreError(
      "collaboration.stale-binding",
      `The checked selector generation ${String(selection.generation)} is ${selection.phase}; only an active selector ` +
        `bootstraps this checkout's remote cache. Reconcile the transition first; nothing was changed.`,
    );
  }

  const selected = selectedBinding(selection);
  const check = batch.checks[0]!;
  assertCheckAddresses(check, selected);
  if (check.outcome.kind !== "verified") throw negativeRefusal(check.outcome);
  assertCheckCurrent(check, Date.now());
  const checks = [check];

  const recorded = readCollaborationBinding(context);
  if (recorded !== null && recorded.repoKey !== location.repoKey) {
    throw new StoreError(
      "collaboration.stale-binding",
      `This checkout is bound to repository ${recorded.repoKey}, not the resolved ${location.repoKey}; a bind never ` +
        `overwrites a foreign checkout's binding. Nothing was changed.`,
    );
  }
  if (recorded !== null && recorded.version === 3 && recorded.generation > batch.generation) {
    throw new StoreError(
      "collaboration.stale-binding",
      `This checkout already recorded remote generation ${String(recorded.generation)}, and the checked selector is the ` +
        `older generation ${String(batch.generation)}; a bind never downgrades a generation. Nothing was changed.`,
    );
  }
  if (
    recorded !== null &&
    recorded.version === 3 &&
    recorded.generation === batch.generation &&
    recorded.selectorCommit !== batch.selectorCommit
  ) {
    throw new StoreError(
      "collaboration.stale-binding",
      `This checkout recorded selector commit ${recorded.selectorCommit} at generation ${String(batch.generation)}, and ` +
        `the bind names ${batch.selectorCommit} at that same generation; a different selector never reuses a recorded ` +
        `generation. Publish a successor generation with its reviewed lineage. Nothing was changed.`,
    );
  }

  const predecessor = await readLocalPredecessorLane(location);
  if (recorded !== null && recorded.version === 2) {
    if (recorded.state !== "active") {
      throw new StoreError(
        "collaboration.stale-binding",
        `This checkout holds an unfinished ${recorded.mode} binding (state ${recorded.state}); finish that activation ` +
          `before the reviewed transition to remote. Nothing was changed.`,
      );
    }
    if (predecessor === null) {
      if (!existsSync(localPredecessorRetiredPath(location, recorded))) {
        throw new StoreError(
          "collaboration.stale-binding",
          `This checkout is bound to the ${recorded.mode} predecessor store ${recorded.storeId} epoch ` +
            `${String(recorded.epoch)}, but that lane is missing and has no preserved image. Restore it or resolve the ` +
            `transition again; nothing was changed.`,
        );
      }
      assertPredecessorTransition(selection, recorded.mode);
    } else if (
      predecessor.mode !== recorded.mode ||
      predecessor.storeId !== recorded.storeId ||
      predecessor.epoch !== recorded.epoch
    ) {
      throw new StoreError(
        "collaboration.stale-binding",
        `This checkout is bound to the ${recorded.mode} predecessor store ${recorded.storeId} epoch ` +
          `${String(recorded.epoch)}, but the lane at ${location.dbPath} is ${predecessor.mode} store ` +
          `${predecessor.storeId} epoch ${String(predecessor.epoch)}; a bind never retires another generation. ` +
          `Nothing was changed.`,
      );
    }
  }
  if (predecessor !== null) {
    if (predecessor.state !== "active") {
      throw new StoreError(
        "collaboration.stale-binding",
        `The ${predecessor.mode} lane at ${location.dbPath} is ${predecessor.state}; only a published predecessor is ` +
          `retired by the reviewed transition. Finish or discard that bootstrap first; nothing was changed.`,
      );
    }
    assertPredecessorTransition(selection, predecessor.mode);
  }

  remoteBindTransitionGapForTest?.();
  const retiredPath =
    predecessor === null
      ? null
      : await withCollaborationLockFile(
          join(dirname(location.dbPath), "collaboration-retire.lock"),
          "collaboration retirement",
          () => retireLocalPredecessorLane(context, location, predecessor),
        );
  const cachePresent = existsSync(location.dbPath);
  if (!cachePresent && recorded !== null && recorded.version === 3 && recorded.generation < batch.generation) {
    const previous = selection.previous;
    const fenced =
      selection.cutover !== null && selection.cutover.sourceFenced && selection.cutover.pendingOperationIds.length === 0;
    if (
      previous === null ||
      previous.mode !== "remote" ||
      previous.generation !== recorded.generation ||
      previous.selectorCommit !== recorded.selectorCommit ||
      !fenced
    ) {
      throw new StoreError(
        "collaboration.stale-binding",
        `This checkout records remote generation ${String(recorded.generation)} (${recorded.selectorCommit}), its cache ` +
          `is absent, and the checked selector generation ${String(batch.generation)} does not name that record with a ` +
          `fenced transition. A missing cache never substitutes for lineage; nothing was created.`,
      );
    }
  }
  const staged = await initializeRemoteCacheStore(
    location,
    recorded !== null && recorded.version === 3 ? { storeId: recorded.storeId, epoch: recorded.epoch } : undefined,
  );
  if (cachePresent && recorded !== null && recorded.version === 3) assertRemoteCacheIdentity(staged, recorded);
  const outcome = await writeRemoteCacheStage(location, ({ db, authority }) => {
    if (authority.storeId !== staged.storeId || authority.epoch !== staged.epoch) {
      throw new StoreError(
        "collaboration.stale-binding",
        `The remote cache lane at ${location.dbPath} is store ${authority.storeId} epoch ${String(authority.epoch)}, not the ` +
          `store ${staged.storeId} epoch ${String(staged.epoch)} this bind admitted. Re-run the reviewed bind; nothing was written.`,
      );
    }
    assertFreshLane(authority, db);
    const latest = db
      .prepare("select generation, selector_commit from remote_bindings order by generation desc limit 1")
      .get();
    const recordedGeneration = isRecord(latest) && typeof latest.generation === "number" ? latest.generation : null;
    const recordedCommit = isRecord(latest) && typeof latest.selector_commit === "string" ? latest.selector_commit : null;
    if (recorded !== null && recorded.version === 3 && recorded.generation < batch.generation) {
      const previous = selection.previous;
      const fenced =
        selection.cutover !== null && selection.cutover.sourceFenced && selection.cutover.pendingOperationIds.length === 0;
      const namesRecorded =
        previous !== null &&
        previous.mode === "remote" &&
        previous.generation === recorded.generation &&
        previous.selectorCommit === recorded.selectorCommit;
      const namesCommittedCache =
        recordedGeneration !== null &&
        recordedGeneration > recorded.generation &&
        previous !== null &&
        previous.mode === "remote" &&
        previous.generation === recordedGeneration &&
        previous.selectorCommit === recordedCommit;
      if (!fenced || (!namesRecorded && !namesCommittedCache)) {
        throw new StoreError(
          "collaboration.stale-binding",
          `This checkout records remote generation ${String(recorded.generation)} (${recorded.selectorCommit}) and the ` +
            `checked selector generation ${String(batch.generation)} names ` +
            `${previous === null ? "no predecessor" : `${String(previous.generation)} (${previous.selectorCommit})`}` +
            `${fenced ? "" : " with an unfenced cutover"}. A successor must name either this record or the committed ` +
            `cache generation with a fenced transition; nothing was written.`,
        );
      }
    }
    if (recordedGeneration !== null && recordedGeneration > batch.generation) {
      throw new StoreError(
        "collaboration.stale-binding",
        `The cache lane already records generation ${String(recordedGeneration)}; the checked selector is the older ` +
          `generation ${String(batch.generation)}. Nothing was written.`,
      );
    }
    if (recordedGeneration !== null && recordedGeneration < batch.generation) {
      const previous = selection.previous;
      const fenced = selection.cutover;
      if (
        previous === null ||
        previous.generation !== recordedGeneration ||
        previous.selectorCommit !== recordedCommit ||
        fenced === null ||
        !fenced.sourceFenced ||
        fenced.pendingOperationIds.length > 0
      ) {
        throw new StoreError(
          "collaboration.stale-binding",
          `The cache lane records generation ${String(recordedGeneration)} (${String(recordedCommit)}), but the checked ` +
            `selector generation ${String(batch.generation)} does not name that predecessor with a fenced, pending-free ` +
            `cutover. The predecessor is unfenced; nothing was written.`,
        );
      }
    }
    publishStagedLane(db, authority, selection);
    const upsert = db.prepare(
      "insert into remote_bindings(generation, selector_commit, provider, workspace_id, team_id, " +
        "provider_project_id, github_owner, github_repo, github_repository_id, " +
        "audience_policy, verified_at, verification_json) " +
        "values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
        "on conflict(generation) do update set selector_commit = excluded.selector_commit, " +
        "audience_policy = excluded.audience_policy, " +
        "verified_at = excluded.verified_at, verification_json = excluded.verification_json " +
        "where remote_bindings.selector_commit = excluded.selector_commit",
    );
    const observation = db.prepare(
      "insert or ignore into remote_observations(generation, revision, as_of, completeness, code, snapshot_json, received_at) " +
        "values (?, 0, null, 'unavailable', null, null, ?)",
    );
    const at = nowRfc3339();
    for (const check of checks) {
      const selected = selectedBinding(selection);
      if (check.outcome.kind !== "verified") throw negativeRefusal(check.outcome);
      const audiencePolicy = assertAudiencePolicy(check, selected);
      const previous = db
        .prepare("select verified_at, verification_json from remote_bindings where generation = ?")
        .get(batch.generation);
      if (isRecord(previous)) assertCheckAdvances("the repository binding", check, previous, { replayUnsafeFidelity: false });
      upsert.run(
        batch.generation,
        batch.selectorCommit,
        selected.provider,
        selected.provider === "linear" ? selected.workspaceId : null,
        selected.provider === "linear" ? selected.teamId : null,
        selected.provider === "linear" ? selected.projectId : null,
        selected.provider === "github" ? selected.owner : null,
        selected.provider === "github" ? selected.repo : null,
        selected.provider === "github" ? selected.repositoryId : null,
        audiencePolicy,
        check.checkedAt,
        JSON.stringify(serializeCheck(check)),
      );
      const existing = db
        .prepare(
          "select selector_commit, provider, workspace_id, team_id, provider_project_id, " +
            "github_owner, github_repo, github_repository_id, audience_policy " +
            "from remote_bindings where generation = ?",
        )
        .get(batch.generation);
      const matchesSelected =
        isRecord(existing) &&
        existing.selector_commit === batch.selectorCommit &&
        existing.provider === selected.provider &&
        existing.audience_policy === audiencePolicy &&
        (selected.provider === "linear"
          ? existing.workspace_id === selected.workspaceId &&
            existing.team_id === selected.teamId &&
            existing.provider_project_id === selected.projectId
          : existing.github_owner === selected.owner &&
            existing.github_repo === selected.repo &&
            existing.github_repository_id === selected.repositoryId);
      if (!matchesSelected) {
        throw new StoreError(
          "collaboration.stale-binding",
          "The recorded repository binding disagrees with the checked selector; the lane is never re-keyed in place. Nothing was written.",
        );
      }
      observation.run(batch.generation, at);
    }
    return {
      replayed: recordedGeneration === batch.generation,
      availability: availabilityOf(db, batch.generation),
      stamp: { storeId: authority.storeId, epoch: authority.epoch },
    };
  }, context);

  const binding = await withCollaborationLockFile(
    join(context.harnessDir, "collaboration-binding.lock"),
    "collaboration binding publication",
    async () => {
      await remoteBindingPublicationGapForTest?.();
      try {
        assertSelectionUnchanged(context, location);
      } catch (error) {
        if (error instanceof CollaborationIdentityError && error.code === "collaboration.stale-binding") {
          throw new StoreError(
            "collaboration.stale-binding",
            `The checked selector moved before this checkout's binding was published. The verified cache transaction ` +
              `already committed at store ${outcome.stamp.storeId} epoch ${String(outcome.stamp.epoch)} for selector commit ` +
              `${batch.selectorCommit} generation ${String(batch.generation)}, and this attempt published no checkout ` +
              `binding. Re-run the reviewed bind for the current live selector: the committed generation is the reviewed ` +
              `predecessor its successor must name, so the checkout binding completes without republishing a stale ` +
              `selector; the cache rows stand.`,
          );
        }
        if (error instanceof CollaborationIdentityError && error.code === "remote.selector-unavailable") {
          throw new CollaborationIdentityError(
            "remote.selector-unavailable",
            `The canonical origin could not be checked before this checkout's binding was published. The verified cache ` +
              `transaction already committed at store ${outcome.stamp.storeId} epoch ${String(outcome.stamp.epoch)} for ` +
              `selector commit ${batch.selectorCommit} generation ${String(batch.generation)}, and this attempt published ` +
              `no checkout binding. Restore Git access to the canonical origin and re-run the reviewed bind for the ` +
              `current live selector; the cache rows stand.`,
            error.recovery,
          );
        }
        throw error;
      }
      return writeRemoteCollaborationBinding(context, {
        repoKey: location.repoKey,
        selectorCommit: batch.selectorCommit,
        generation: batch.generation,
        storeId: outcome.stamp.storeId,
        epoch: outcome.stamp.epoch,
      });
    },
  );
  return {
    version: 1,
    selectorCommit: batch.selectorCommit,
    generation: batch.generation,
    replayed: outcome.replayed,
    binding,
    availability: outcome.availability,
    retiredPredecessor:
      predecessor === null || retiredPath === null
        ? null
        : { mode: predecessor.mode, storeId: predecessor.storeId, epoch: predecessor.epoch, path: retiredPath },
  };
}

function assertCheckAdvances(
  projectId: string,
  check: ScopeCheck,
  recorded: Record<string, unknown>,
  options: Readonly<{ replayUnsafeFidelity: boolean }>,
): void {
  if (typeof recorded.verified_at !== "string") return;
  const prior = Date.parse(recorded.verified_at);
  const current = Date.parse(check.checkedAt);
  if (current > prior) return;
  if (current === prior) {
    if (recorded.verification_json === JSON.stringify(serializeCheck(check))) return;
    if (
      options.replayUnsafeFidelity &&
      check.outcome.kind === "verified" &&
      recordedOutcome(recorded) === "unsafe-fidelity" &&
      recorded.verification_json === JSON.stringify(serializeCheck({ ...check, outcome: { kind: "unsafe-fidelity" } }))
    ) return;
    if (check.outcome.kind !== "verified" && recordedOutcome(recorded) === "verified") return;
  }
  throw new StoreError(
    "collaboration.observation-stale",
    `The check for ${projectId} is dated ${check.checkedAt}, which does not advance the binding's recorded ` +
      `verification (${recorded.verified_at}); only a later check, an identical replay, or a revocation at the ` +
      `same instant is accepted. Nothing was written.`,
  );
}

function recordedOutcome(recorded: Record<string, unknown>): string | null {
  const json = recorded.verification_json;
  if (typeof json !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(json);
    return isRecord(parsed) && isRecord(parsed.outcome) && typeof parsed.outcome.kind === "string"
      ? parsed.outcome.kind
      : null;
  } catch {
    return null;
  }
}

function serializeCheck(check: ScopeCheck): ScopeCheck {
  return {
    scope: { ...check.scope },
    ...(check.audiencePolicy === undefined ? {} : { audiencePolicy: check.audiencePolicy }),
    checkedAt: check.checkedAt,
    outcome:
      check.outcome.kind === "verified"
        ? {
            kind: "verified",
            readerId: check.outcome.readerId,
            capabilities: { ...check.outcome.capabilities },
          }
        : { kind: check.outcome.kind },
  };
}

export type RemoteObservationResult = Readonly<{
  version: 1,
  generation: number,
  revision: number;
  completeness: "complete" | "partial";
  asOf: string;
  code: string | null;
}>;

/**
 * `remote observe`: accept one verification/observation submission.
 *
 * A negative access check records the invalidation, clears the active
 * projection and is then returned as its named refusal. A snapshot whose portable
 * representation cannot keep a field is refused the same way: the addressed cache
 * is invalidated with `remote.unsafe-fidelity` before that refusal is reported.
 * A positive check requires the whole project snapshot (never a diff: the cache
 * replaces the project atomically) and commits at `expectRevision`; a stale base
 * refuses `collaboration.observation-stale` and a known gap is stored as `partial`.
 * This never creates or adopts an issue, never confirms an intent and never
 * writes a local-authority table.
 */
export async function ingestRemoteObservation(
  context: StoreContext,
  input: unknown,
): Promise<RemoteObservationResult> {
  const submission = observationSubmission(input);
  const location = resolveCollaborationLocation(context);
  const selection = remoteSelection(location);
  const binding = readCollaborationBinding(context);
  if (
    binding === null ||
    binding.version !== 3 ||
    binding.state !== "active" ||
    binding.selectorCommit !== submission.selectorCommit ||
    binding.generation !== submission.generation
  ) {
    throw new StoreError(
      "collaboration.stale-binding",
      `The submission names selector commit ${submission.selectorCommit} generation ${String(submission.generation)}, which ` +
        `is not this checkout's finalized remote binding. Run the reviewed remote bind first; nothing was written.`,
    );
  }
  const selected = selectedBinding(selection);
  const audiencePolicy = assertCheckAddresses(submission.check, selected);
  const checkedAt = Date.parse(submission.check.checkedAt);
  const now = Date.now();
  if (checkedAt > now) {
    throw new StoreError(
      "collaboration.observation-stale",
      `The repository check is dated in the future (${submission.check.checkedAt}); a host time is ` +
        `never accepted ahead of this process. Nothing was written.`,
    );
  }
  const negative = submission.check.outcome.kind === "verified" ? null : negativeRefusal(submission.check.outcome);
  if (negative === null && submission.snapshot === null) {
    throw new StoreError(
      "collaboration.observation-incomplete",
      `A verified repository check must carry its complete snapshot; a missing snapshot is ` +
        `never recorded as a current result. Nothing was written.`,
    );
  }
  if (negative === null && now - checkedAt > REMOTE_SCOPE_TTL_MS) {
    throw new StoreError(
      "collaboration.observation-stale",
      `The verified repository check is older than ${String(REMOTE_SCOPE_TTL_MS / 1000)} seconds, so ` +
        `it cannot serve a current observation. Reverify with the host and resubmit; nothing was written.`,
    );
  }

  let snapshotValue: RemoteSnapshot | null = null;
  let unsafe: StoreError | null = null;
  if (submission.snapshot !== null) {
    try {
      snapshotValue = snapshot(submission.snapshot, submission.check);
    } catch (error) {
      if (error instanceof StoreError && error.code === "remote.unsafe-fidelity") unsafe = error;
      else throw error;
    }
  }

  const outcome = await withRemoteCacheWrite(context, ({ db }) =>
    recordObservation(db, submission, audiencePolicy, negative, snapshotValue, unsafe),
  );

  if ("refused" in outcome) throw outcome.refused;
  return outcome.recorded;
}

function recordObservation(
  db: StoreDb,
  submission: ObservationHeader,
  audiencePolicy: AudiencePolicy,
  negative: StoreError | null,
  snapshotValue: RemoteSnapshot | null,
  unsafe: StoreError | null,
): { recorded: RemoteObservationResult } | { refused: StoreError } {
  const stored = db
    .prepare(
      "select verified_at, verification_json, selector_commit from remote_bindings where generation = ?",
    )
    .get(submission.generation);
  if (!isRecord(stored)) {
    throw new StoreError(
      "remote.scope-mismatch",
      `The repository is not bound at generation ${String(submission.generation)} in this cache; ` +
        `run the reviewed remote bind first. Nothing was written.`,
    );
  }
  if (stored.selector_commit !== submission.selectorCommit) {
    throw new StoreError(
      "collaboration.stale-binding",
      "The cache binds the repository to another selector commit than the submission names. Nothing was written.",
    );
  }
  assertCheckAdvances("the repository binding", submission.check, stored, {
    replayUnsafeFidelity: unsafe !== null,
  });
  const current = db
    .prepare("select revision from remote_observations where generation = ?")
    .get(submission.generation);
  const revision = isRecord(current) && typeof current.revision === "number" ? current.revision : undefined;
  if (revision === undefined) {
    throw new StoreError(
      "collaboration.unreadable",
      "The cache holds no repository observation row; rerun the reviewed remote bind. Nothing was written.",
    );
  }
  const next = revision + 1;
  const at = nowRfc3339();
  const refusal = negative ?? unsafe;
  const recordedCheck =
    negative === null && unsafe !== null ? { ...submission.check, outcome: { kind: "unsafe-fidelity" as const } } : submission.check;
  db.prepare(
    "update remote_bindings set verified_at = ?, verification_json = ?, audience_policy = ? " +
      "where generation = ?",
  ).run(
    submission.check.checkedAt,
    JSON.stringify(serializeCheck(recordedCheck)),
    audiencePolicy,
    submission.generation,
  );
  if (refusal !== null) {
    db.prepare(
      "update remote_observations set revision = ?, as_of = null, completeness = 'unavailable', code = ?, " +
        "snapshot_json = null, received_at = ? where generation = ?",
    ).run(next, refusal.code, at, submission.generation);
    db.prepare("delete from remote_issue_identities where generation = ?").run(
      submission.generation,
    );
    return { refused: refusal };
  }
  if (submission.expectRevision !== revision) {
    throw new StoreError(
      "collaboration.observation-stale",
      `The submission expects observation revision ${String(submission.expectRevision)}, but the cache holds ` +
        `${String(revision)} for the repository. Re-read the scope and resubmit; nothing was written.`,
    );
  }
  if (snapshotValue === null) {
    throw new StoreError(
      "collaboration.observation-incomplete",
      "A verified observation needs its project snapshot; nothing was written.",
    );
  }
  const completeness = snapshotValue.coverage.kind === "complete" ? "complete" : "partial";
  const code = snapshotValue.coverage.kind === "partial" ? snapshotValue.coverage.code : null;
  db.prepare(
    "update remote_observations set revision = ?, as_of = ?, completeness = ?, code = ?, snapshot_json = ?, received_at = ? " +
      "where generation = ?",
  ).run(
    next,
    snapshotValue.asOf,
    completeness,
    code,
    JSON.stringify(snapshotValue),
    at,
    submission.generation,
  );
  db.prepare("delete from remote_issue_identities where generation = ?").run(
    submission.generation,
  );
  const insert = db.prepare("insert into remote_issue_identities(generation, provider_issue_id, issue_ref) values (?, ?, ?)");
  for (const issue of snapshotValue.issues) {
    insert.run(submission.generation, issue.identity.issueId, issue.mstar === null ? null : issue.mstar.issueRef);
  }
  return {
    recorded: {
      version: 1,
      generation: submission.generation,
      revision: next,
      completeness,
      asOf: snapshotValue.asOf,
      code,
    },
  };
}
