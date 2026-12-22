import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  conflictRepairSettled,
  hasConfirmedReceipt,
  hasReceiptLedger,
  readCollaborationBinding,
  REMOTE_CACHE_REBUILD_ROUTE,
  initializeRemoteCacheStore,
  ISSUE_REF_PATTERN,
  localPredecessorRetiredPath,
  openRemoteCache,
  openRemoteCacheRecovery,
  readLocalPredecessorLane,
  retireLocalPredecessorLane,
  writeRemoteCacheStage,
  writeRemoteCollaborationBinding,
  withRemoteCacheRecoveryWrite,
  withRemoteCacheWrite,
  withRemoteCacheWriteHeld,
  assertIssueRef,
  assertRemoteCacheIdentity,
  withCollaborationLockFile,
  type CollaborationAuthority,
  type CollaborationBinding,
  type CollaborationStoreHandle,
  type IssueRef,
} from "../../kernel/collaboration-store.js";
import {
  blockingMoveForRef,
  IssueError,
  ISSUE_DISPOSITIONS,
  ISSUE_KINDS,
  ISSUE_PROVENANCE_KINDS,
  ISSUE_RELATIONS,
  ISSUE_SEVERITIES,
  occurrenceColumns,
  parseIssuePayload,
  REMOTE_MIGRATION_BATCH_LIMIT,
  requireSemanticKey,
  type CaptureInput,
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
import { declinedReservationCause } from "../../kernel/uow.js";
import {
  StoreError,
  nowRfc3339,
  readExecutionReservationRowsSync,
  type StoreContext,
  type StoreDb,
  type StoreErrorCode,
} from "../../kernel/store-db.js";
import { derivedOperationUuid, remoteCompositeEntryOperationId, remoteCompositeOperationId } from "../../kernel/composite-identity.js";
import { manifestDigestOf, type RemoteMilestone } from "./collaboration-manifest.js";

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

let remoteIntentSampleGapForTest: (() => void | Promise<void>) | undefined;
export function setRemoteIntentSampleGapForTest(callback: (() => void | Promise<void>) | undefined): void {
  remoteIntentSampleGapForTest = callback;
}

let remoteWriteScopeGapForTest: (() => void | Promise<void>) | undefined;
export function setRemoteWriteScopeGapForTest(callback: (() => void | Promise<void>) | undefined): void {
  remoteWriteScopeGapForTest = callback;
}

let remoteReplayAdmissionGapForTest: (() => void | Promise<void>) | undefined;
export function setRemoteReplayAdmissionGapForTest(callback: (() => void | Promise<void>) | undefined): void {
  remoteReplayAdmissionGapForTest = callback;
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
      writerId: string | null;
      capabilities: ScopeCapabilities;
    }>
  | Readonly<{ kind: "unavailable" | "scope-mismatch" | "denied" | "revoked" | "unsafe-fidelity" }>;

/** note: One project's verified (or refused) access at the host's `checkedAt`. */
export type ScopeCheck = Readonly<{
  scope: ProviderProjectScope;
  journalIssueId: string;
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
  head: readonly string[];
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
  head: readonly string[] | null;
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

function digestHead(value: unknown, path: string): readonly string[] {
  const raw = list(value, path).map((entry, index) => digest(entry, `${path}[${index}]`));
  const sorted = [...raw].sort();
  if (new Set(raw).size !== raw.length) invalid(path, "must not repeat a digest");
  if (raw.some((entry, index) => entry !== sorted[index])) invalid(path, "must be sorted");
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
      writerId: body.writerId === null ? null : text(body.writerId, `${path}.writerId`),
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
  allowOnly(body, path, ["scope", "journalIssueId", "audiencePolicy", "checkedAt", "outcome"]);
  const scope = projectScope(body.scope, `${path}.scope`);
  const audiencePolicy = parseOptionalAudiencePolicy(body.audiencePolicy, scope.provider, `${path}.audiencePolicy`);
  return {
    scope,
    journalIssueId: providerRecordId(body.journalIssueId, scope.provider, `${path}.journalIssueId`),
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
    status: oneOf(body.status, ["planned", "active", "delivered", "dropped"], `${path}.status`),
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
  allowOnly(body, path, ["issueRef", "head", "fields", "occurrences", "transitions", "relations", "provenance"]);
  return {
    issueRef: assertIssueRef(text(body.issueRef, `${path}.issueRef`)),
    head: digestHead(body.head, `${path}.head`),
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
  allowOnly(project, "submission.snapshot.project", ["head", "binding", "milestones"]);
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
      head: project.head === null ? null : digestHead(project.head, "submission.snapshot.project.head"),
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
    check.journalIssueId !== selected.journalIssueId ||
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
      "The check does not address the repository's selected provider scope (Linear workspace/team/project or GitHub owner/repo/repositoryId) and journalIssueId. Nothing was written.",
    );
  }
  if (check.outcome.kind === "verified" && check.outcome.writerId !== null && check.outcome.writerId !== selected.writerId) {
    throw new StoreError(
      "remote.scope-mismatch",
      "The verified writer is not the writer the checked selector names. Nothing was written.",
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
  journalIssueId: string;
  writerId: string | null;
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
  journal_issue_id: string;
  writer_id: string | null;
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
        "github_owner, github_repo, github_repository_id, journal_issue_id, writer_id, " +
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
    journalIssueId: "",
    writerId: null,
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
        journalIssueId: row.journal_issue_id,
        writerId: row.writer_id,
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
        "provider_project_id, github_owner, github_repo, github_repository_id, journal_issue_id, writer_id, " +
        "audience_policy, verified_at, verification_json) " +
        "values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) " +
        "on conflict(generation) do update set selector_commit = excluded.selector_commit, " +
        "writer_id = excluded.writer_id, audience_policy = excluded.audience_policy, " +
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
        selected.journalIssueId,
        check.outcome.writerId,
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
    journalIssueId: check.journalIssueId,
    ...(check.audiencePolicy === undefined ? {} : { audiencePolicy: check.audiencePolicy }),
    checkedAt: check.checkedAt,
    outcome:
      check.outcome.kind === "verified"
        ? {
            kind: "verified",
            readerId: check.outcome.readerId,
            writerId: check.outcome.writerId,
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

  const outcome = await withRemoteCacheWrite(context, ({ db, authority }) =>
    recordObservation(db, authority.schemaVersion, submission, audiencePolicy, negative, snapshotValue, unsafe),
    { settleOutbox: true },
  );

  if ("refused" in outcome) throw outcome.refused;
  return outcome.recorded;
}

function settlementProjectKey(db: StoreDb, generation: number): string {
  const row = db.prepare("select project_key from remote_bindings where generation = ?").get(generation) as
    | { project_key?: unknown }
    | undefined;
  if (typeof row?.project_key !== "string") {
    throw new StoreError(
      "collaboration.unreadable",
      `The legacy remote binding for generation ${String(generation)} carries no project_key; nothing was written.`,
    );
  }
  return row.project_key;
}

function recordObservation(
  db: StoreDb,
  schemaVersion: number,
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
  if (schemaVersion < 13) {
    db.prepare(
      "update remote_bindings set verified_at = ?, verification_json = ?, writer_id = ? " +
        "where generation = ?",
    ).run(
      submission.check.checkedAt,
      JSON.stringify(serializeCheck(recordedCheck)),
      refusal === null && submission.check.outcome.kind === "verified" ? submission.check.outcome.writerId : null,
      submission.generation,
    );
  } else {
    db.prepare(
      "update remote_bindings set verified_at = ?, verification_json = ?, writer_id = ?, audience_policy = ? " +
        "where generation = ?",
    ).run(
      submission.check.checkedAt,
      JSON.stringify(serializeCheck(recordedCheck)),
      refusal === null && submission.check.outcome.kind === "verified" ? submission.check.outcome.writerId : null,
      audiencePolicy,
      submission.generation,
    );
  }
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
  if (schemaVersion < 12) {
    const projectKey = settlementProjectKey(db, submission.generation);
    const insert = db.prepare(
      "insert into remote_issue_identities(generation, project_key, provider_issue_id, issue_ref) values (?, ?, ?, ?)",
    );
    for (const issue of snapshotValue.issues) {
      insert.run(
        submission.generation,
        projectKey,
        issue.identity.issueId,
        issue.mstar === null ? null : issue.mstar.issueRef,
      );
    }
  } else {
    const insert = db.prepare("insert into remote_issue_identities(generation, provider_issue_id, issue_ref) values (?, ?, ?)");
    for (const issue of snapshotValue.issues) {
      insert.run(submission.generation, issue.identity.issueId, issue.mstar === null ? null : issue.mstar.issueRef);
    }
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

/** note: `adopt-issue` addresses one observed, unmarked native issue by immutable identity. */
export type RemoteAdoptionRequest = Readonly<{
  issueId: string,
  operationId: string;
  adoption: unknown;
}>;

const ADOPTION_CAPTURE_KEYS = [
  "kind", "severity", "impact", "acceptance", "owner", "sourceIdentity", "rootCauseKey", "acceptanceKey",
  "occurrenceKey", "sourceKind", "location", "observedBehavior", "evidence", "discoveredAt",
] as const;
const ADOPTION_RETAIN_KEYS = ["issueRef", "fields", "occurrences", "transitions", "relations", "provenance"] as const;

type AdoptionDocument =
  | Readonly<{ kind: "new"; capture: Omit<CaptureInput, "projectId" | "title"> }>
  | Readonly<{ kind: "retain"; issueRef: string; source: Record<string, unknown> }>;

function adoptionDocument(raw: unknown): AdoptionDocument {
  const body = record(raw, "adoption");
  allowOnly(body, "adoption", ["version", "kind", "capture", "sourceIssue"]);
  if (body.version !== 1) invalid("adoption.version", "must be 1");
  const kind = oneOf(body.kind, ["new", "retain"] as const, "adoption.kind");
  if (kind === "new") {
    const capture = record(body.capture, "adoption.capture");
    allowOnly(capture, "adoption.capture", ADOPTION_CAPTURE_KEYS);
    return { kind, capture: capture as unknown as Omit<CaptureInput, "projectId" | "title"> };
  }
  const source = record(body.sourceIssue, "adoption.sourceIssue");
  allowOnly(source, "adoption.sourceIssue", ADOPTION_RETAIN_KEYS);
  assertIssueRef(source.issueRef);
  for (const key of ["fields", "occurrences", "transitions", "relations", "provenance"] as const) {
    if (key === "fields") {
      record(source.fields, "adoption.sourceIssue.fields");
      continue;
    }
    list(source[key], `adoption.sourceIssue.${key}`).forEach((entry, index) => record(entry, `adoption.sourceIssue.${key}[${String(index)}]`));
  }
  return { kind, issueRef: source.issueRef as string, source };
}

function adoptionSubject(adoption: AdoptionDocument, nativeTitle: string): Record<string, unknown> {
  if (adoption.kind === "retain") {
    const source = adoption.source;
    return {
      fields: source.fields,
      occurrences: source.occurrences,
      transitions: source.transitions,
      relations: source.relations,
      provenance: source.provenance,
    };
  }
  const cols = occurrenceColumns(adoption.capture);
  const at = nowRfc3339();
  return {
    fields: {
      title: nativeTitle,
      kind: adoption.capture.kind,
      severity: adoption.capture.severity,
      disposition: "open",
      impact: adoption.capture.impact,
      acceptance: adoption.capture.acceptance,
      owner: adoption.capture.owner ?? null,
      registeredAt: at,
      closedAt: null,
      closureNote: null,
      createdAt: at,
      updatedAt: at,
      revision: 1,
      milestoneId: null,
    },
    occurrences: [
      {
        eventId: randomUUID(),
        occurrenceKey: cols.occurrenceKey,
        sourceKind: cols.sourceKind,
        sourceIdentity: cols.sourceIdentity,
        rootCauseKey: cols.rootCauseKey,
        acceptanceKey: cols.acceptanceKey,
        location: cols.location,
        observedBehavior: cols.observedBehavior,
        evidence: adoption.capture.evidence,
        discoveredAt: cols.discoveredAt,
        recordedAt: at,
        imported: false,
      },
    ],
    transitions: [],
    relations: [],
    provenance: [
      {
        eventId: randomUUID(),
        kind: "capture",
        target: cols.sourceIdentity,
        sourceHash: createHash("sha256").update(cols.occurrenceKey, "utf8").digest("hex"),
        origin: "unscoped",
        legacyProject: null,
        legacyBucket: null,
        legacyEntryId: null,
        legacyRecord: null,
        importedAt: null,
      },
    ],
  };
}

function replayedOnly(outcome: RemoteIntent | RemoteNoChange, operationId: string): RemoteIntent {
  if ("noChange" in outcome) {
    throw new StoreError(
      "remote.operation-conflict",
      `Operation ${operationId} records an established no-change write; this verb is a different request and needs a ` +
        `new operation id. Nothing was enqueued.`,
      { operationId },
    );
  }
  return outcome;
}

/**
 * `remote adopt-issue`: validate the strict adoption DTO against the exact observed, unmarked
 * native issue, then freeze it as one durable `issue-adopt` intent. The verb never creates an
 * issue, never marks the native issue, never appends to a cache snapshot, and never performs a
 * "cache-only adoption": the effect exists only once the provider has appended it and the
 * receipt has confirmed the exact event.
 */
export async function prepareRemoteAdoption(context: StoreContext, request: RemoteAdoptionRequest): Promise<RemoteIntent> {
  const issueId = anyProviderRecordId(request?.issueId, "issueId");
  const operationId = linearId(request?.operationId, "operationId");
  const adoption = adoptionDocument(request?.adoption);
  const issueRef = adoption.kind === "retain" ? adoption.issueRef : issueRefForOperation(operationId);
  const replay = await replayedIntent(context, operationId, "issue-adopt", issueId, issueRef, null, {
    verb: "issue-adopt",
    request: { issueId, adoption },
  });
  if (replay !== null) return replayedOnly(replay, operationId);
  const scope = await readWriteScope(context);
  const selected = selectedBinding(scope.selection);
  providerRecordId(issueId, selected.provider, "issueId");
  const native = scope.snapshot.issues.find((issue) => issue.identity.issueId === issueId);
  if (native === undefined) {
    throw new IssueError("issue.not-found", `Provider issue ${issueId} is not observed in the repository binding; nothing was written.`);
  }
  if (native.mstar !== null) {
    throw new StoreError(
      "remote.scope-mismatch",
      `Provider issue ${issueId} already carries an MStar marker (${native.mstar.issueRef}); adoption addresses only an ` +
        "observed unmarked native issue, and a differing marker is never replaced. Nothing was written.",
      { issueId },
    );
  }
  if (adoption.kind === "retain") {
    const bound = scope.snapshot.issues.find((issue) => issue.mstar !== null && issue.mstar.issueRef === adoption.issueRef);
    if (bound !== undefined) {
      throw new StoreError(
        "remote.scope-mismatch",
        `Issue reference ${adoption.issueRef} is already bound to provider issue ${bound.identity.issueId}; a retain never ` +
          "re-adopts a bound reference. Nothing was written.",
        { issueRef: adoption.issueRef },
      );
    }
  } else {
    parseIssuePayload("CaptureInput", { ...adoption.capture, title: native.nativeTitle });
  }
  const subject = adoptionSubject(adoption, native.nativeTitle);
  return frozenIntent(await prepareRemoteIssueWrite(context, {
    operationId,
    issueRef,
    issueId,
    kind: "issue-adopt",
    next: () => subject,
    origin: { verb: "issue-adopt", request: { issueId, adoption } },
  }));
}

/** note: The Linear provider binding an intent was frozen under. */
export type LinearRemoteIntentBinding = Readonly<{
  generation: number;
  selectorCommit: string;
  provider: "linear";
  workspaceId: string;
  teamId: string;
  projectId: string;
  journalIssueId: string;
  writerId: string | null;
}>;

/** note: The GitHub Issues provider binding an intent was frozen under. */
export type GitHubRemoteIntentBinding = Readonly<{
  generation: number;
  selectorCommit: string;
  provider: "github";
  owner: string;
  repo: string;
  repositoryId: string;
  journalIssueId: string;
  writerId: string | null;
  audiencePolicy?: AudiencePolicy;
}>;

/** note: The provider binding an intent was frozen under, exactly as the cache materialized it. */
export type RemoteIntentBinding = LinearRemoteIntentBinding | GitHubRemoteIntentBinding;

export type RemoteEventChange =
  | Readonly<{
      kind: "issue-create" | "issue-adopt" | "issue-replace";
      issueRef: string;
      mstar: Record<string, unknown>;
    }>
  | Readonly<{ kind: "repository-replace"; milestones: readonly Record<string, unknown>[] }>;

/** note: The frozen provider event the Host Agent appends; its parents are content digests. */
export type RemoteEvent = Readonly<{
  version: 1;
  repoKey: string;
  operationId: string,
  parents: readonly string[];
  change: RemoteEventChange;
}>;

/** note: The execution reservation a composite intent also owns; null for an ordinary intent. */
export type RemoteIntentExecutionKey = Readonly<{
  executionStoreId: string;
  executionEpoch: number;
  operationId: string;
}>;

/**
 * note: The composite RESERVATION a provider intent belongs to. It is not persisted: the freeze
 * honors it only to prove that reservation is still `prepared`, so a decline that committed while
 * the attempt was already admitted cannot be followed by a durable intent under it.
 */
export type RemoteReservationKey = Readonly<{
  executionStoreId: string;
  executionEpoch: number;
  operationId: string;
}>;

/**
 * note: The business verb and its COMPLETE normalized request, as the ordinary writer that froze
 * the intent received them. Two different verbs (or payloads) never replay as one operation, and
 * neither does a changed request: the final document they produced is not their identity.
 */
export type RemoteWriteOrigin = Readonly<{
  verb: string;
  request: Record<string, unknown>;
}>;

export type RemoteIntentRequest = Readonly<{
  binding: RemoteIntentBinding;
  event: RemoteEvent;
  target: string | null;
  expectedHeads: readonly string[];
  executionKey?: RemoteIntentExecutionKey | null;
  origin?: RemoteWriteOrigin | null;
  result?: unknown;
}>;

export type RemoteIntentState = "enqueued" | "unconfirmed" | "confirmed" | "conflict" | "abandoned";

/** note: The provider record a confirmed receipt proved, kept so a business replay can report it. */
export type RemoteConfirmedEffect = Readonly<{
  identity: ProviderIssueIdentity;
  recordId: string;
  event: RemoteEvent;
}>;

/** note: One intent as its prepare reported it; `replayed` is true only for an identical re-prepare. */
export type RemoteIntent = Readonly<{
  version: 1;
  operationId: string;
  generation: number,
  state: RemoteIntentState;
  requestHash: string;
  target: string | null;
  executionKey: RemoteIntentExecutionKey | null;
  confirmed: RemoteConfirmedEffect | null;
  result: unknown | null;
  replayed: boolean;
  createdAt: string;
  updatedAt: string;
}>;

const REMOTE_UNSETTLED_STATES = ["enqueued", "unconfirmed", "conflict"] as const;
type RemoteUnsettledState = (typeof REMOTE_UNSETTLED_STATES)[number];

/** note: A pending summary: enough to order, select and settle an intent, never a send permit. */
export type RemotePendingIntent = Readonly<{
  operationId: string;
  state: RemoteUnsettledState,
  requestHash: string;
  target: string | null;
  kind: RemoteEventChange["kind"];
  createdAt: string;
}>;

export type RemotePendingIntents = Readonly<{
  version: 1;
  generation: number,
  intents: readonly RemotePendingIntent[];
}>;

const REMOTE_CHANGE_KINDS = ["issue-create", "issue-adopt", "issue-replace", "repository-replace"] as const;

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  const body = value as Record<string, unknown>;
  return `{${Object.keys(body)
    .filter((key) => body[key] !== undefined)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(body[key])}`)
    .join(",")}}`;
}

/**
 * note: The canonical content digest of one event: the head a child event cites as its parent, so
 * a conflict's named heads are proved against the records they claim to name.
 */
export function remoteEventHead(event: RemoteEvent): string {
  return createHash("sha256").update(canonicalJson(event), "utf8").digest("hex");
}

function sameHeads(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((head, index) => head === right[index]);
}

function plainJson(value: unknown, path: string): unknown {
  if (value === null || typeof value === "string" || typeof value === "boolean") return value;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (value === undefined) return null;
  if (Array.isArray(value)) return value.map((entry, index) => plainJson(entry, `${path}[${index}]`));
  if (isRecord(value)) {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .map(([key, entry]) => [key, plainJson(entry, `${path}.${key}`)]),
    );
  }
  return invalid(path, "must be plain JSON");
}

function writeOrigin(value: unknown, path: string): RemoteWriteOrigin {
  const body = record(value, path);
  allowOnly(body, path, ["verb", "request"]);
  return {
    verb: text(body.verb, `${path}.verb`),
    request: record(plainJson(body.request, `${path}.request`), `${path}.request`),
  };
}

function frozenIssueSubject(value: unknown, path: string, errors?: string[]): Record<string, unknown> {
  const body = collected(errors, () => record(value, path), {} as Record<string, unknown>);
  if ("head" in body) invalid(`${path}.head`, "is derived and is not frozen");
  if ("issueRef" in body) invalid(`${path}.issueRef`, "duplicates the event's reference");
  allowOnly(body, path, ["fields", "occurrences", "transitions", "relations", "provenance"], errors);
  return {
    fields: mstarFields(body.fields, `${path}.fields`, errors),
    occurrences: collected(errors, () => list(body.occurrences, `${path}.occurrences`), []).map((entry, index) =>
      collected(errors, () => frozenOccurrence(entry, `${path}.occurrences[${index}]`, errors), {}),
    ),
    transitions: collected(errors, () => list(body.transitions, `${path}.transitions`), []).map((entry, index) =>
      collected(errors, () => transition(entry, `${path}.transitions[${index}]`, errors), {}),
    ),
    relations: collected(errors, () => list(body.relations, `${path}.relations`), []).map((entry, index) =>
      collected(errors, () => relation(entry, `${path}.relations[${index}]`, errors), {}),
    ),
    provenance: collected(errors, () => list(body.provenance, `${path}.provenance`), []).map((entry, index) =>
      collected(errors, () => provenanceLink(entry, `${path}.provenance[${index}]`, errors), {}),
    ),
  };
}

function frozenProjectSubject(
  value: unknown,
  path: string,
  errors: string[] | undefined,
): Record<string, unknown> {
  const body = collected(errors, () => record(value, path), {} as Record<string, unknown>);
  if ("head" in body) invalid(`${path}.head`, "is derived and is not frozen");
  if ("binding" in body) invalid(`${path}.binding`, "is supplied by the selected scope");
  allowOnly(body, path, ["milestones"], errors);
  const repeated = (member: string, keys: readonly string[], detail: string): void => {
    if (new Set(keys).size === keys.length) return;
    if (errors === undefined) invalid(`${path}.${member}`, detail);
    errors.push(`${path}.${member}: ${detail}`);
  };
  const milestones = collected(errors, () => list(body.milestones, `${path}.milestones`), []).map((entry, index) =>
    collected(errors, () => milestone(entry, `${path}.milestones[${index}]`), {} as unknown as RemoteMilestone),
  );
  repeated(
    "milestones",
    milestones.map((entry) => entry.milestoneId).filter((id): id is string => typeof id === "string" && id !== ""),
    "must not repeat a milestone id",
  );
  return { milestones };
}

function intentBinding(raw: unknown): RemoteIntentBinding {
  const body = record(raw, "request.binding");
  const provider = oneOf(body.provider, ["linear", "github"] as const, "request.binding.provider");
  if (provider === "linear" && body.audiencePolicy === "public-opt-in") {
    throw new StoreError(
      "remote.unsafe-fidelity",
      "request.binding.audiencePolicy: 'public-opt-in' applies only to GitHub bindings. Remove audiencePolicy or set it to 'private-required'; nothing was written.",
    );
  }
  const selectorCommit = text(body.selectorCommit, "request.binding.selectorCommit");
  if (!GIT_OBJECT_ID.test(selectorCommit)) invalid("request.binding.selectorCommit", "must be a Git object id");
  const writerId = nullableString(body.writerId, "request.binding.writerId");
  if (provider === "github") {
    allowOnly(body, "request.binding", [
      "generation", "selectorCommit", "provider", "owner", "repo", "repositoryId", "journalIssueId",
      "writerId", "audiencePolicy",
    ]);
    const audiencePolicy = parseOptionalAudiencePolicy(body.audiencePolicy, "github", "request.binding.audiencePolicy");
    return {
      generation: positiveInteger(body.generation, "request.binding.generation"),
      selectorCommit,
      provider: "github",
      owner: githubOwnerSlug(body.owner, "request.binding.owner"),
      repo: githubRepoSlug(body.repo, "request.binding.repo"),
      repositoryId: githubId(body.repositoryId, "request.binding.repositoryId"),
      journalIssueId: githubId(body.journalIssueId, "request.binding.journalIssueId"),
      writerId: writerId === null ? null : githubId(writerId, "request.binding.writerId"),
      ...(audiencePolicy === undefined ? {} : { audiencePolicy }),
    };
  }
  allowOnly(body, "request.binding", [
    "generation", "selectorCommit", "provider", "workspaceId", "teamId", "projectId", "journalIssueId",
    "writerId", "audiencePolicy",
  ]);
  return {
    generation: positiveInteger(body.generation, "request.binding.generation"),
    selectorCommit,
    provider: "linear",
    workspaceId: linearId(body.workspaceId, "request.binding.workspaceId"),
    teamId: linearId(body.teamId, "request.binding.teamId"),
    projectId: linearId(body.projectId, "request.binding.projectId"),
    journalIssueId: linearId(body.journalIssueId, "request.binding.journalIssueId"),
    writerId: writerId === null ? null : linearId(writerId, "request.binding.writerId"),
  };
}

function sameBindingRow(stored: Record<string, unknown>, binding: RemoteIntentBinding): boolean {
  if (
    stored.selector_commit !== binding.selectorCommit ||
    stored.provider !== binding.provider ||
    stored.journal_issue_id !== binding.journalIssueId
  ) {
    return false;
  }
  if (binding.provider === "linear") {
    return (
      stored.workspace_id === binding.workspaceId &&
      stored.team_id === binding.teamId &&
      stored.provider_project_id === binding.projectId
    );
  }
  return (
    stored.github_owner === binding.owner &&
    stored.github_repo === binding.repo &&
    stored.github_repository_id === binding.repositoryId
  );
}

function bindingAddressesSelected(binding: RemoteIntentBinding, selected: CollaborationSelectorBinding): boolean {
  if (binding.provider !== selected.provider) return false;
  if (binding.journalIssueId !== selected.journalIssueId || binding.writerId !== selected.writerId) return false;
  if (binding.provider === "linear" && selected.provider === "linear") {
    return (
      binding.workspaceId === selected.workspaceId &&
      binding.teamId === selected.teamId &&
      binding.projectId === selected.projectId
    );
  }
  if (binding.provider === "github" && selected.provider === "github") {
    return (
      binding.owner === selected.owner &&
      binding.repo === selected.repo &&
      binding.repositoryId === selected.repositoryId &&
      effectiveAudiencePolicy(binding.audiencePolicy) === effectiveAudiencePolicy(selected.audiencePolicy)
    );
  }
  return false;
}

function intentExecutionKey(raw: unknown, operationId: string): RemoteIntentExecutionKey {
  const body = record(raw, "request.executionKey");
  allowOnly(body, "request.executionKey", ["executionStoreId", "executionEpoch", "operationId"]);
  const keyed = linearId(body.operationId, "request.executionKey.operationId");
  if (keyed !== operationId) invalid("request.executionKey.operationId", "must name this intent's operation");
  return {
    executionStoreId: text(body.executionStoreId, "request.executionKey.executionStoreId"),
    executionEpoch: positiveInteger(body.executionEpoch, "request.executionKey.executionEpoch"),
    operationId: keyed,
  };
}

function remoteEvent(
  raw: unknown,
  binding: RemoteIntentBinding,
  errors?: string[],
  path = "request.event",
): RemoteEvent {
  const body = record(raw, path);
  allowOnly(body, path, ["version", "repoKey", "operationId", "parents", "change"], errors);
  const versionOk = body.version === 1;
  if (!versionOk) {
    const message = `${path}.version: must be 1`;
    if (errors === undefined) invalid(`${path}.version`, "must be 1");
    errors.push(message);
  }
  const repoKey = collected(errors, () => text(body.repoKey, `${path}.repoKey`), "");

  const operationId = collected(errors, () => linearId(body.operationId, `${path}.operationId`), "");

  const parents = collected(errors, () => digestHead(body.parents, `${path}.parents`), []);
  const change = record(body.change, `${path}.change`);
  const kind = oneOf(change.kind, REMOTE_CHANGE_KINDS, `${path}.change.kind`);
  if (kind === "issue-replace" && parents.length === 0) {
    if (errors === undefined) invalid(`${path}.parents`, "a replacement must cite at least one replaced head");
    errors.push(`${path}.parents: a replacement must cite at least one replaced head`);
  }
  let frozen: RemoteEventChange;
  if (kind === "repository-replace") {
    allowOnly(change, `${path}.change`, ["kind", "milestones"], errors);
    frozen = {
      kind,
      milestones: frozenProjectSubject({ milestones: change.milestones }, `${path}.change`, errors).milestones as
        readonly Record<string, unknown>[],
    };
  } else {
    allowOnly(change, `${path}.change`, ["kind", "issueRef", "mstar"], errors);
    frozen = {
      kind,
      issueRef: collected(
        errors,
        () => {
          if (typeof change.issueRef !== "string" || !ISSUE_REF_PATTERN.test(change.issueRef)) {
            invalid(`${path}.change.issueRef`, "must be an 'mstar:issue:<lowercase uuid>' reference");
          }
          return change.issueRef as IssueRef;
        },
        "",
      ),
      mstar: frozenIssueSubject(change.mstar, `${path}.change.mstar`, errors),
    };
  }
  return { version: 1, repoKey, operationId, parents, change: frozen };
}

function intentTarget(raw: unknown, change: RemoteEventChange, binding: RemoteIntentBinding): string | null {
  if (change.kind === "issue-create") {
    if (raw !== null && raw !== undefined) invalid("request.target", "must be null for a create");
    return null;
  }
  const target = providerRecordId(raw, binding.provider, "request.target");
  if (change.kind === "repository-replace" && target !== binding.journalIssueId) {
    invalid("request.target", "must be the selected journal anchor for a project event");
  }
  return target;
}

type FreezeRequestPlan = Readonly<{
  binding: RemoteIntentBinding;
  event: RemoteEvent;
  target: string | null;
  expectedHeads: readonly string[];
  executionKey: RemoteIntentExecutionKey | null;
  requestHash: string;
  requestJson: string;
  executionJson: string | null;
  result: unknown | null;
  migrationKey: string | null;
  guard?: (observed: { observationRevision: number }, db: StoreDb) => void;
}>;

function freezeIntentOn(handle: CollaborationStoreHandle, plan: FreezeRequestPlan): RemoteIntent {
  const { binding, event, target, executionKey, requestHash, requestJson, executionJson, result, migrationKey, guard } = plan;
  const db = handle.db;
  const stored = db
    .prepare(
      "select selector_commit, provider, workspace_id, team_id, provider_project_id, " +
        "github_owner, github_repo, github_repository_id, journal_issue_id, writer_id, audience_policy " +
        "from remote_bindings where generation = ?",
    )
    .get(binding.generation) as Record<string, unknown> | undefined;
  const materialized =
    stored !== undefined &&
    sameBindingRow(stored, binding) &&
    (typeof stored.writer_id === "string" ? stored.writer_id : null) === binding.writerId;
  if (!materialized) {
    throw new StoreError(
      "remote.scope-mismatch",
      `The cache does not record this request's binding at generation ${String(binding.generation)}; nothing was enqueued.`,
    );
  }
  const existing = db
    .prepare(
      "select generation, request_hash, state, created_at, updated_at, execution_key_json, request_json " +
        "from remote_outbox where operation_id = ?",
    )
    .get(event.operationId) as Record<string, unknown> | undefined;
  if (existing !== undefined) {
    if (
      existing.request_hash !== requestHash ||
      existing.generation !== binding.generation ||

      (typeof existing.execution_key_json === "string" ? existing.execution_key_json : null) !== executionJson
    ) {
      throw new StoreError(
        "remote.operation-conflict",
        `Operation ${event.operationId} is already recorded under a different request or binding. An operation id is ` +
          `reused only with the identical binding, request and execution key; inspect it with ` +
          `\`mstar store collaboration remote outbox-show --harness <abs> --operation <uuid>\` and submit a new id ` +
          `for a corrected write. Nothing was enqueued.`,
        { operationId: event.operationId, state: existing.state, durable_intent: true },
      );
    }
    return intentOf(
      event.operationId,
      target,
      existing,
      binding,
      executionKey,
      confirmedEffectOf(db, event.operationId),
      recordedResult(existing.request_json, event.operationId),
      true,
    );
  }
  const at = nowRfc3339();
  guard?.({ observationRevision: observationRevisionOf(db, binding.generation) }, db);
  db.prepare(
    "insert into remote_outbox(operation_id, generation, request_hash, request_json, " +
      "execution_key_json, state, created_at, updated_at, migration_key) values (?, ?, ?, ?, ?, 'enqueued', ?, ?, ?)",
  ).run(
    event.operationId,
    binding.generation,
    requestHash,
    requestJson,
    executionJson,
    at,
    at,
    migrationKey,
  );
  return {
    version: 1,
    operationId: event.operationId,

    generation: binding.generation,
    state: "enqueued",
    requestHash,
    target,
    executionKey,
    confirmed: null,
    result,
    replayed: false,
    createdAt: at,
    updatedAt: at,
  } satisfies RemoteIntent;
}

/**
 * `prepareRemoteIntent`: freeze one normalized remote write and commit it as an
 * `enqueued` intent before anything is reported. The request must address the
 * checked selector's current binding; the stored row carries the exact canonical
 * request and its SHA-256. An identical re-prepare returns the stored state; the
 * same operation id under a different request or binding refuses without
 * mutation. The lane must be a v3 cache, so a missing or older outbox never
 * accepts an intent.
 *
 * `guard` runs INSIDE the freeze transaction, after an identical replay has answered, so a caller
 * holding an observed revision proves it against the lane the intent is actually written to.
 *
 * `reservation` names the composite reservation this intent belongs to. It is proved INSIDE the
 * same write lane, before the row is written: a decline holds that lane across its own durable
 * phase, so a reservation declined while this attempt was already admitted refuses here instead of
 * freezing an intent the decline's replay could never finalize.
 */
export async function prepareRemoteIntent(
  context: StoreContext,
  request: unknown,
  guard?: (observed: { observationRevision: number }, db: StoreDb) => void,
  reservation?: RemoteReservationKey | null,
): Promise<RemoteIntent> {
  const body = record(request, "request");
  allowOnly(body, "request", [
    "binding", "event", "target", "expectedHeads", "executionKey", "origin", "result",
  ]);
  const binding = intentBinding(body.binding);
  const event = remoteEvent(body.event, binding, undefined, "request.event");
  const target = intentTarget(body.target, event.change, binding);
  const expectedHeads = digestHead(body.expectedHeads, "request.expectedHeads");
  const origin = body.origin === undefined || body.origin === null ? null : writeOrigin(body.origin, "request.origin");
  const result = body.result === undefined ? null : plainJson(body.result, "request.result");
  const executionKey = body.executionKey === undefined || body.executionKey === null
    ? null
    : intentExecutionKey(body.executionKey, event.operationId);
  const location = resolveCollaborationLocation(context);
  const selection = remoteSelection(location);
  if (selection.phase !== "active") {
    throw new StoreError(
      "collaboration.stale-binding",
      `The checked selector generation ${String(selection.generation)} is draining, so no new remote intent is prepared. ` +
        `Reconcile the outstanding intents and complete the reviewed transition; nothing was enqueued.`,
    );
  }
  if (event.repoKey !== location.repoKey) {
    throw new StoreError(
      "remote.scope-mismatch",
      `The event names repository ${event.repoKey}, not this checkout's ${location.repoKey}; nothing was enqueued.`,
    );
  }
  const selected = selectedBinding(selection);
  const addresses =
    binding.generation === selection.generation &&
    binding.selectorCommit === selection.commit &&
    bindingAddressesSelected(binding, selected);
  if (!addresses) {
    throw new StoreError(
      "remote.scope-mismatch",
      `The request's binding does not address the checked selector commit ${selection.commit} generation ` +
        `${String(selection.generation)} for the repository binding; nothing was enqueued.`,
    );
  }
  const frozenRequest = { binding, event, target, expectedHeads };
  const requestHash = createHash("sha256").update(canonicalJson(frozenRequest), "utf8").digest("hex");
  const requestJson =
    origin === null && result === null
      ? canonicalJson(frozenRequest)
      : canonicalJson({ ...frozenRequest, origin, result });
  const executionJson = executionKey === null ? null : canonicalJson(executionKey);

  const plan: FreezeRequestPlan = {
    binding,
    event,
    target,
    expectedHeads,
    executionKey,
    requestHash,
    requestJson,
    executionJson,
    result: result ?? null,
    migrationKey: null,
    ...(guard === undefined ? {} : { guard }),
  };
  if (reservation === undefined || reservation === null) return withRemoteCacheWrite(context, (handle) => freezeIntentOn(handle, plan));
  return withRemoteCacheWriteHeld(context, async (handle) => {
    const declined = await declinedReservationCause(context, reservation);
    if (declined !== null) throw declinedReservationRefusal(reservation, declined);
    return freezeIntentOn(handle, plan);
  });
}

function declinedReservationRefusal(
  reservation: RemoteReservationKey,
  cause: Readonly<{ code: string; message: string; details: Record<string, unknown> | null }>,
): StoreError {
  return new StoreError(
    "collaboration.operation-partial",
    `The composite reservation ${JSON.stringify(reservation.operationId)} was declined durably before this provider ` +
      `intent was frozen (${cause.code}: ${cause.message}), so nothing was enqueued and no provider state is claimed. ` +
      `The next same-id attempt replays that recorded decline; issue the corrected request under a NEW operation id.`,
    {
      operation_id: reservation.operationId,
      phase: "declined",
      cause: { code: cause.code, message: cause.message, ...(cause.details === null ? {} : { details: cause.details }) },
      recovery:
        `Reissue the SAME verb with the SAME --operation id to replay the recorded decline, or issue the corrected ` +
        `request under a NEW operation id.`,
    },
  );
}

const REMOTE_INTENT_STATES: readonly RemoteIntentState[] = [
  "enqueued",
  "unconfirmed",
  "confirmed",
  "conflict",
  "abandoned",
];

/** note: The outcome of one composite decline the frame decides under the freeze's own lane. */
export type FreezeDeclineDecision =
  | { kind: "declined" }
  | { kind: "durable"; operationIds: readonly string[] }
  | { kind: "unproven"; error: unknown }
  | { kind: "unsettled"; error: unknown };

/**
 * invariant: The composite decline and the provider freeze are ONE pair of decisions over the
 * remote outbox, so both take the remote-cache write lane and neither leaves the lane while its
 * decision is undecided:
 * - a durable intent found here retains the reservation, so a winner that froze before this
 *   decision is never declined away (the absence check is INSIDE the decline's own lane, not a
 *   sample taken beside it);
 * - the durable execution decline is committed WHILE the lane is held, so a freeze that begins
 *   afterwards meets `prepareRemoteIntent`'s own declined-reservation proof inside the same lane
 *   and refuses instead of enqueuing.
 * A lane that cannot be read proves nothing either way (`unproven`): the reservation is retained.
 */
export async function declineUnderFreezeLane(
  context: StoreContext,
  operationIds: readonly string[],
  decline: () => Promise<{ settled: true } | { settled: false; error: unknown }>,
): Promise<FreezeDeclineDecision> {
  if (operationIds.length === 0) {
    const settlement = await decline();
    return settlement.settled ? { kind: "declined" } : { kind: "unsettled", error: settlement.error };
  }
  try {
    return await withRemoteCacheWriteHeld(context, async (handle) => {
      const durable = operationIds.filter(
        (operationId) =>
          handle.db.prepare("select 1 as found from remote_outbox where operation_id = ?").get(operationId) !== undefined,
      );
      if (durable.length > 0) return { kind: "durable" as const, operationIds: durable };
      const settlement = await decline();
      return settlement.settled ? { kind: "declined" as const } : { kind: "unsettled" as const, error: settlement.error };
    });
  } catch (error) {
    return { kind: "unproven", error };
  }
}

function confirmedEffectOf(db: StoreDb, operationId: string): RemoteConfirmedEffect | null {
  const row = db
    .prepare(
      "select evidence_json from remote_outbox_receipts where operation_id = ? and outcome = 'confirmed' " +
        "order by recorded_at, receipt_hash limit 1",
    )
    .get(operationId) as { evidence_json?: unknown } | undefined;
  if (typeof row?.evidence_json !== "string") return null;
  try {
    const evidence = record(JSON.parse(row.evidence_json), "receipt");
    const outcome = receiptOutcomeOf(evidence.outcome, operationId);
    return outcome.kind === "confirmed"
      ? { identity: outcome.identity, recordId: outcome.recordId, event: outcome.event }
      : null;
  } catch {
    return null;
  }
}

/** One link of an intent's resolution chain, read from the held remote-cache lane. */
export type OutboxChainStep = Readonly<{
  operationId: string;
  state: RemoteIntentState;
  resolvedBy: string | null;
  attemptId: string | null;
}>;

/**
 * The tail of one intent's resolution chain. `confirm`/`abandoned` may be
 * reached through `resolved_by` links; `enqueued` means the tail is still
 * unsent (plain, or an undispatched replacement); `unconfirmed` and `conflict`
 * are the two states that still allow a provider effect; `damaged` is a cycle
 * or a link to a missing row.
 */
export type OutboxChainTail = Readonly<{
  kind: "absent" | "confirmed" | "abandoned" | "enqueued" | "unconfirmed" | "conflict" | "damaged";
  tail: string | null;
  confirmed: Readonly<{ recordId: string; issueRef: string | null }> | null;
  steps: readonly OutboxChainStep[];
}>;

/**
 * note: Follow one intent's `resolved_by` chain inside the caller's held lane
 * (never a second connection). Every step is returned so a release can record
 * the conflicts it followed while leaving every row byte-identical; a chain
 * that cycles or names a missing row is `damaged` with the visited ids, and a
 * confirmed tail whose receipt cannot be proved refuses instead of being
 * reported as effect-free.
 */
export function readOutboxChain(db: StoreDb, operationId: string): OutboxChainTail {
  const select = db.prepare("select state, resolved_by, attempt_id from remote_outbox where operation_id = ?");
  const steps: OutboxChainStep[] = [];
  const visited = new Set<string>();
  let cursor: string | null = operationId;
  while (cursor !== null) {
    if (visited.has(cursor)) return { kind: "damaged", tail: null, confirmed: null, steps };
    visited.add(cursor);
    const row = select.get(cursor) as { state?: unknown; resolved_by?: unknown; attempt_id?: unknown } | undefined;
    if (row === undefined) {
      if (steps.length === 0) return { kind: "absent", tail: null, confirmed: null, steps };
      return { kind: "damaged", tail: null, confirmed: null, steps };
    }
    if (!REMOTE_INTENT_STATES.includes(row.state as RemoteIntentState)) {
      throw malformedIntent(cursor, "carries no readable outbox state");
    }
    const state = row.state as RemoteIntentState;
    const resolvedBy = typeof row.resolved_by === "string" ? row.resolved_by : null;
    steps.push({
      operationId: cursor,
      state,
      resolvedBy,
      attemptId: typeof row.attempt_id === "string" ? row.attempt_id : null,
    });
    if (state === "conflict") {
      if (resolvedBy === null) return { kind: "conflict", tail: cursor, confirmed: null, steps };
      cursor = resolvedBy;
      continue;
    }
    if (state === "confirmed") {
      const effect = confirmedEffectOf(db, cursor);
      if (effect === null) {
        throw new StoreError(
          "collaboration.unreadable",
          `Provider entry ${cursor} is confirmed but its receipt cannot be proved, so it is never reported as abandoned ` +
            `or absent. Inspect it with mstar store collaboration remote outbox-show --harness <abs> --operation ${cursor}.`,
          { operationId: cursor, state },
        );
      }
      return {
        kind: "confirmed",
        tail: cursor,
        confirmed: {
          recordId: effect.recordId,
          issueRef: effect.event.change.kind === "repository-replace" ? null : effect.event.change.issueRef,
        },
        steps,
      };
    }
    if (state === "abandoned") return { kind: "abandoned", tail: cursor, confirmed: null, steps };
    if (state === "unconfirmed") return { kind: "unconfirmed", tail: cursor, confirmed: null, steps };
    return {
      kind: steps.at(-1)!.attemptId === null ? "enqueued" : "unconfirmed",
      tail: cursor,
      confirmed: null,
      steps,
    };
  }
  return { kind: "damaged", tail: null, confirmed: null, steps };
}

function assertReservationDispatchable(context: StoreContext, key: RemoteIntentExecutionKey): void {
  const rows = readExecutionReservationRowsSync(context, key.executionStoreId, key.executionEpoch);
  let owner: (typeof rows)[number] | null = null;
  for (const row of rows) {
    const reservation = {
      executionStoreId: key.executionStoreId,
      executionEpoch: key.executionEpoch,
      operationId: row.operation_id,
    };
    if (remoteCompositeOperationId(reservation) === key.operationId) {
      owner = row;
      break;
    }
    let payload: unknown;
    try {
      payload = JSON.parse(row.frozen_payload);
    } catch {
      continue;
    }
    if (!isRecord(payload) || !Array.isArray(payload.entries)) continue;
    let matched = false;
    for (let index = 0; index < payload.entries.length; index += 1) {
      if (remoteCompositeEntryOperationId(reservation, index) === key.operationId) {
        matched = true;
        break;
      }
    }
    if (matched) {
      owner = row;
      break;
    }
  }
  if (owner === null) {
    throw new StoreError(
      "remote.dispatch-refused",
      `Operation ${key.operationId} carries an execution reservation key, but this store proves no reservation that ` +
        `owns it, so it is never sent under an unproven owner. Nothing was sent.`,
      {
        operationId: key.operationId,
        reason: "reservation-absent",
        recovery:
          "Inspect the intent with `mstar store collaboration remote outbox-show --harness <abs> --operation <uuid>`; " +
          "a reservation this store cannot prove owns no dispatch.",
      },
    );
  }
  if (owner.phase === "prepared") return;
  const reservation = {
    executionStoreId: key.executionStoreId,
    executionEpoch: key.executionEpoch,
    operationId: owner.operation_id,
  };
  if (owner.phase === "declined") {
    throw new StoreError(
      "remote.dispatch-refused",
      `The composite reservation ${owner.operation_id} that owns operation ${key.operationId} was released (declined), so ` +
        `the intent is never sent. Nothing was sent.`,
      {
        operationId: key.operationId,
        reason: "reservation-declined",
        reservation,
        cause: declinedCauseOf(owner),
        recovery:
          `The reservation that owns this intent was released; it is never sent. Re-run ` +
          `\`mstar store composite-abandon --harness <abs> --operation ${owner.operation_id} --operator <name> ` +
          `--reason <text>\` to abandon the intent, or ` +
          `\`mstar store collaboration remote outbox-abandon --harness <abs> --operation ${key.operationId} --reason <text>\` ` +
          `directly.`,
      },
    );
  }
  throw new StoreError(
    "remote.dispatch-refused",
    `The composite reservation ${owner.operation_id} that owns operation ${key.operationId} is confirmed; a completed ` +
      `composite owns no dispatchable entry. Nothing was sent.`,
    {
      operationId: key.operationId,
      reason: "reservation-confirmed",
      reservation,
      recovery:
        `Inspect the intent and its owner with \`mstar store collaboration remote outbox-show --harness <abs> --operation ` +
        `${key.operationId}\`; a completed composite needs no send.`,
    },
  );
}

function declinedCauseOf(row: {
  cause_code: string | null;
  cause_message: string | null;
  cause_details_json: string | null;
}): Readonly<{ code: string; message: string; details: Record<string, unknown> | null }> {
  let details: Record<string, unknown> | null = null;
  if (row.cause_details_json !== null) {
    try {
      const parsed: unknown = JSON.parse(row.cause_details_json);
      if (isRecord(parsed)) details = parsed;
    } catch {
      details = null;
    }
  }
  return {
    code: row.cause_code ?? "execution.composite-abandoned",
    message: row.cause_message ?? "the reservation was declined durably",
    details,
  };
}

function recordedResult(requestJson: unknown, operationId: string): unknown {
  if (typeof requestJson !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(requestJson);
  } catch {
    throw malformedIntent(operationId, "carries no readable frozen request");
  }
  const body = record(parsed, "request");
  return body.result === undefined ? null : plainJson(body.result, "request.result");
}

function intentOf(
  operationId: string,
  target: string | null,
  row: Record<string, unknown>,
  binding: RemoteIntentBinding,
  executionKey: RemoteIntentExecutionKey | null,
  confirmed: RemoteConfirmedEffect | null,
  result: unknown,
  replayed: boolean,
): RemoteIntent {
  if (
    row.generation !== binding.generation ||
    typeof row.created_at !== "string" ||
    typeof row.updated_at !== "string" ||
    typeof row.request_hash !== "string" ||
    !REMOTE_INTENT_STATES.includes(row.state as RemoteIntentState)
  ) {
    throw new StoreError(
      "collaboration.unreadable",
      `The stored outbox row for operation ${operationId} is malformed; nothing was enqueued or changed.`,
    );
  }
  return {
    version: 1,
    operationId,

    generation: binding.generation,
    state: row.state as RemoteIntentState,
    requestHash: row.request_hash,
    target,
    executionKey,
    confirmed,
    result,
    replayed,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * `outbox-pending`: every unsettled intent of the current binding - `enqueued`, `unconfirmed` or
 * `conflict` - FIFO by `(createdAt, operationId)`, as summaries carrying their state, and without a
 * send permit or an attempt id. It is a read: no send right is implied by listing, and a settled
 * (`confirmed` or `abandoned`) row is never listed. A `conflict` row is settled by the SAME rule
 * the cache-replacement guard applies: when its `resolvedBy` repair chain reaches a `confirmed`
 * repair holding its recorded confirmed receipt. Listing such a parent would send the operator to
 * `outbox-resolve`, which refuses while that live resolution stands.
 */
export async function readPendingIntents(context: StoreContext): Promise<RemotePendingIntents> {
  const location = resolveCollaborationLocation(context);
  const selection = remoteSelection(location);
  selectedBinding(selection);
  const draining = selection.phase === "draining" && selection.previous?.mode === "remote";
  const generation = draining ? selection.previous!.generation : selection.generation;
  const handle = await openRemoteCacheRecovery(context, "read", undefined, { previousDuringDraining: draining });
  try {
    const rows = handle.db
      .prepare(
        "select operation_id, generation, state, resolved_by, request_hash, request_json, created_at " +
          "from remote_outbox " +
          `where generation = ? and state in (${REMOTE_UNSETTLED_STATES.map(() => "?").join(", ")}) ` +
          "order by created_at, operation_id",
      )
      .all(generation, ...REMOTE_UNSETTLED_STATES) as PendingOutboxRow[];
    const receiptsPresent = hasReceiptLedger(handle.db);
    return {
      version: 1,
      generation,
      intents: rows
        .filter((row) => !(receiptsPresent && conflictRepairSettled(handle.db, row, receiptsPresent)))
        .map((row) => pendingIntentOf(row)),
    };
  } finally {
    handle.close();
  }
}

type PendingOutboxRow = {
  operation_id: string;
  generation: unknown;
  state: string,
  resolved_by: unknown;
  request_hash: string;
  request_json: string;
  created_at: string;
};

function pendingIntentOf(row: Record<string, unknown>): RemotePendingIntent {
  const unreadable = (): never => {
    throw new StoreError(
      "collaboration.unreadable",
      "The stored outbox row is malformed; nothing was read as a pending intent.",
    );
  };
  if (typeof row.operation_id !== "string" || typeof row.request_hash !== "string" || typeof row.created_at !== "string") {
    return unreadable();
  }
  const state = row.state;
  if (typeof state !== "string" || !REMOTE_UNSETTLED_STATES.includes(state as RemoteUnsettledState)) return unreadable();
  let parsed: unknown;
  try {
    parsed = JSON.parse(typeof row.request_json === "string" ? row.request_json : "");
  } catch {
    return unreadable();
  }
  const event = isRecord(parsed) && isRecord(parsed.event) ? parsed.event : undefined;
  const change = event !== undefined && isRecord(event.change) ? event.change : undefined;
  const kind = change?.kind;
  if (typeof kind !== "string" || !REMOTE_CHANGE_KINDS.includes(kind as RemoteEventChange["kind"])) return unreadable();
  return {
    operationId: row.operation_id,
    state: state as RemoteUnsettledState,
    requestHash: row.request_hash,
    target: isRecord(parsed) && typeof parsed.target === "string" ? parsed.target : null,
    kind: kind as RemoteEventChange["kind"],
    createdAt: row.created_at,
  };
}

/** note: The closed receipt outcomes the Host Agent may submit for one attempt. */
export type RemoteReceiptOutcome =
  | Readonly<{ kind: "confirmed"; identity: ProviderIssueIdentity; recordId: string; event: RemoteEvent }>
  | Readonly<{ kind: "unconfirmed"; reason: "no-response" | "not-found" | "ambiguous" | "provider-unavailable" }>
  | Readonly<{
      kind: "conflict";
      expectedHeads: readonly string[];
      observedHeads: readonly string[];
      observedRecords: readonly Readonly<{ identity: ProviderIssueIdentity; recordId: string; event: RemoteEvent }>[];
    }>
  | Readonly<{ kind: "not-sent"; code: string }>;

/** note: One recorded receipt or reconciliation; the evidence behind a durable state. */
export type RemoteReceiptRecord = Readonly<{
  source: "receipt" | "reconcile";
  receiptHash: string;
  outcome: RemoteReceiptOutcome;
  recordedAt: string;
}>;

/**
 * note: `outbox-show`: the durable state plus, only while the scope's current read permission
 * holds, the frozen request and its evidence. `disclosure:"metadata"` withholds every frozen
 * content member (see Q2: expired/denied access exposes metadata only); it is never a send permit.
 */
export type RemoteIntentRead = Readonly<{
  version: 1,
  operationId: string,
  generation: number,
  state: RemoteIntentState;
  attemptId: string | null;
  requestHash: string;
  binding: RemoteIntentBinding;
  disclosure: "full" | "metadata";
  confirmed: RemoteConfirmedEffect | null;
  event: RemoteEvent | null;
  settled: Readonly<{ kind: RemoteEventChange["kind"]; issueRef: IssueRef }> | null;
  target: string | null;
  expectedHeads: readonly string[];
  executionKey: RemoteIntentExecutionKey | null;
  origin: RemoteWriteOrigin | null;
  result: unknown | null;
  operator: string | null;
  reason: string | null;
  resolves: string | null;
  resolvedBy: string | null;
  abandonReason: string | null;
  receipts: readonly RemoteReceiptRecord[];
  createdAt: string;
  updatedAt: string;
}>;

/**
 * note: `outbox-dispatch` evidence for a reviewed resolution: one host-attested traversal of the
 * fork's stream that began after the conflict evidence and terminated, carrying the complete,
 * sorted fork-head set. The engine validates it; the provider traversal itself is the host's.
 */
export type ForkObservation = Readonly<{
  version: 1,
  selectorCommit: string,
  generation: number,
  conflictOperationId: string,
  asOf: string;
  coverage: "complete";
  heads: readonly Readonly<{ recordId: string; issueRef: string; head: string }>[];
}>;

/** note: The one permit one dispatch issues: the frozen request, one attempt id. */
export type RemoteDispatchPermit = Readonly<{
  version: 1;
  attemptId: string;
  binding: RemoteIntentBinding;
  operationId: string;
  requestHash: string;
  frozenRequest: RemoteIntentRequest;
  observation: Readonly<{ generation: number; revision: number; asOf: string | null }>;
}>;

export type RemoteDispatchResult =
  | Readonly<{ kind: "permit"; permit: RemoteDispatchPermit }>
  | Readonly<{ kind: "state"; operationId: string; state: RemoteIntentState; requestHash: string }>;

/** note: `outbox-resolve`: the reviewed replacement event for one conflicted intent. */
export type RemoteResolution = Readonly<{
  operationId: string;
  operator: string;
  reason: string;
  event: unknown;
}>;

type StoredRequest = Readonly<{
  request: RemoteIntentRequest;
  operator: string | null;
  reason: string | null;
  origin: RemoteWriteOrigin | null;
  result: unknown | null;
}>;

type OutboxIntentRow = Readonly<{
  operationId: string;
  generation: number;
  requestHash: string,
  requestJson: string;
  executionKeyJson: string | null;
  state: RemoteIntentState;
  attemptId: string | null;
  createdAt: string;
  updatedAt: string;
  abandonReason: string | null;
  resolves: string | null;
  resolvedBy: string | null;
}>;

const INTENT_STATES: readonly RemoteIntentState[] = ["enqueued", "unconfirmed", "confirmed", "conflict", "abandoned"];

function malformedIntent(operationId: string, detail: string): StoreError {
  return new StoreError(
    "collaboration.unreadable",
    `The stored outbox row for operation ${operationId} ${detail}; nothing was read or changed.`,
  );
}

function intentRow(db: StoreDb, operationId: string): OutboxIntentRow {
  const row = db
    .prepare(
      "select operation_id, generation, request_hash, request_json, execution_key_json, state, attempt_id, " +
        "created_at, updated_at, abandon_reason, resolves, resolved_by from remote_outbox where operation_id = ?",
    )
    .get(operationId) as Record<string, unknown> | undefined;
  if (row === undefined) {
    throw new StoreError(
      "remote.intent-not-found",
      `No outbox intent is recorded for operation ${operationId}; an unknown id names nothing to inspect, dispatch or ` +
        `reconcile. Read the pending intents for the project first. Nothing was changed.`,
      { operationId },
    );
  }
  if (
    typeof row.operation_id !== "string" ||
    typeof row.generation !== "number" ||

    typeof row.request_hash !== "string" ||
    typeof row.request_json !== "string" ||
    typeof row.created_at !== "string" ||
    typeof row.updated_at !== "string" ||
    !INTENT_STATES.includes(row.state as RemoteIntentState)
  ) {
    throw malformedIntent(operationId, "is structurally incomplete");
  }
  return {
    operationId: row.operation_id,
    generation: row.generation,

    requestHash: row.request_hash,
    requestJson: row.request_json,
    executionKeyJson: typeof row.execution_key_json === "string" ? row.execution_key_json : null,
    state: row.state as RemoteIntentState,
    attemptId: typeof row.attempt_id === "string" ? row.attempt_id : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    abandonReason: typeof row.abandon_reason === "string" ? row.abandon_reason : null,
    resolves: typeof row.resolves === "string" ? row.resolves : null,
    resolvedBy: typeof row.resolved_by === "string" ? row.resolved_by : null,
  };
}

function batchIdOf(db: StoreDb, operationId: string, schemaVersion: number): string | null {
  if (schemaVersion < 9) return null;
  const row = db.prepare("select batch_id from remote_outbox where operation_id = ?").get(operationId) as
    | { batch_id?: unknown }
    | undefined;
  return typeof row?.batch_id === "string" ? row.batch_id : null;
}

function storedRequest(row: OutboxIntentRow): StoredRequest {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.requestJson);
  } catch {
    throw malformedIntent(row.operationId, "carries no readable frozen request");
  }
  try {
    const body = record(parsed, "request");
    allowOnly(body, "request", [
      "binding", "event", "target", "expectedHeads", "executionKey", "operator", "reason", "origin", "result",
    ]);
    const binding = intentBinding(body.binding);
    const event = remoteEvent(body.event, binding);
    const target = intentTarget(body.target, event.change, binding);
    const expectedHeads = digestHead(body.expectedHeads, "request.expectedHeads");
    const recordedKey = row.executionKeyJson === null ? null : (JSON.parse(row.executionKeyJson) as unknown);
    const executionKey = recordedKey === null ? null : intentExecutionKey(recordedKey, event.operationId);
    return {
      request: { binding, event, target, expectedHeads, executionKey },
      operator: typeof body.operator === "string" ? body.operator : null,
      reason: typeof body.reason === "string" ? body.reason : null,
      origin: body.origin === undefined || body.origin === null ? null : writeOrigin(body.origin, "request.origin"),
      result: body.result === undefined ? null : plainJson(body.result, "request.result"),
    };
  } catch {
    throw malformedIntent(row.operationId, "carries a frozen request the contract cannot read");
  }
}

type SettledClaim = Readonly<{
  binding: RemoteIntentBinding;
  kind: RemoteEventChange["kind"];
  issueRef: IssueRef;
  target: string;
  executionKey: RemoteIntentExecutionKey | null;
  origin: RemoteWriteOrigin;
  answer: unknown;
}>;

const SETTLED_CLAIM_KEYS = ["settled", "binding", "kind", "issueRef", "target", "origin", "result"] as const;

function settledClaim(row: OutboxIntentRow): SettledClaim | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.requestJson);
  } catch {
    throw malformedIntent(row.operationId, "carries no readable frozen request");
  }
  if (!isRecord(parsed) || parsed.settled === undefined) return null;
  try {
    allowOnly(parsed, "request", SETTLED_CLAIM_KEYS);
    if (parsed.settled !== 1) invalid("request.settled", "must be 1");
    const recordedKey = row.executionKeyJson === null ? null : (JSON.parse(row.executionKeyJson) as unknown);
    const answer = recordedNoChange(plainJson(parsed.result, "request.result"));
    if (answer === null) invalid("request.result", "must record the no-change answer");
    const binding = intentBinding(parsed.binding);
    return {
      binding,
      kind: oneOf(parsed.kind, REMOTE_CHANGE_KINDS, "request.kind"),
      issueRef: assertIssueRef(text(parsed.issueRef, "request.issueRef")),
      target: providerRecordId(parsed.target, binding.provider, "request.target"),
      executionKey: recordedKey === null ? null : intentExecutionKey(recordedKey, row.operationId),
      origin: writeOrigin(parsed.origin, "request.origin"),
      answer: answer.answer,
    };
  } catch {
    throw malformedIntent(row.operationId, "carries a settled claim the contract cannot read");
  }
}

function noSettledClaim(row: OutboxIntentRow, attempt: string): void {
  if (settledClaim(row) === null) return;
  throw new StoreError(
    "remote.dispatch-refused",
    `Operation ${row.operationId} holds a settled no-change claim: the observed authority already carried that write, ` +
      `so nothing was ever sent and no dispatch, receipt, reconciliation, resolution or abandonment applies to it. ` +
      `${attempt} A new write needs a new operation id.`,
    { operationId: row.operationId, settled_no_change: true },
  );
}

function assertFrozenBinding(
  db: StoreDb,
  binding: RemoteIntentBinding,
  operationId: string,
  schemaVersion: number,
): void {
  const columns = schemaVersion < 13
    ? "selector_commit, provider, workspace_id, team_id, provider_project_id, journal_issue_id"
    : "selector_commit, provider, workspace_id, team_id, provider_project_id, " +
      "github_owner, github_repo, github_repository_id, journal_issue_id";
  const stored = db
    .prepare(`select ${columns} from remote_bindings where generation = ?`)
    .get(binding.generation) as Record<string, unknown> | undefined;
  if (stored === undefined || !sameBindingRow(stored, binding)) {
    throw new StoreError(
      "collaboration.stale-binding",
      `Operation ${operationId} was frozen under a binding the cache no longer records at generation ` +
        `${String(binding.generation)} for the repository binding; it is read only under its original binding. ` +
        `Nothing was changed.`,
      { operationId, generation: binding.generation },
    );
  }
}

type SampledLane = Readonly<{
  location: CollaborationLocation;
  binding: CollaborationBinding;
  generation: number;
  selectorCommit: string;
}>;

function admittedLane(context: StoreContext): SampledLane {
  const location = resolveCollaborationLocation(context);
  const binding = readCollaborationBinding(context);
  if (binding === null || binding.version !== 3 || binding.state !== "active") {
    throw new StoreError(
      "collaboration.stale-binding",
      "This checkout holds no finalized remote binding, so no outbox row belongs to its admitted lane. Run the reviewed " +
        "remote bind first; nothing was read or changed.",
    );
  }
  return { location, binding, generation: binding.generation, selectorCommit: binding.selectorCommit };
}

function laneStillRecorded(context: StoreContext, lane: SampledLane): boolean {
  const current = readCollaborationBinding(context);
  return (
    current !== null &&
    current.version === 3 &&
    current.state === "active" &&
    current.generation === lane.generation &&
    current.selectorCommit === lane.selectorCommit
  );
}

function laneStillPublished(context: StoreContext, lane: SampledLane): boolean {
  try {
    assertSelectionUnchanged(context, lane.location);
    return true;
  } catch {
    return false;
  }
}

function assertAdmittedLane(
  lane: { generation: number; selectorCommit: string },
  row: OutboxIntentRow,
  binding: RemoteIntentBinding,
  operationId: string,
  act: string,
): void {
  if (row.generation === lane.generation && binding.selectorCommit === lane.selectorCommit) return;
  throw new StoreError(
    "collaboration.stale-binding",
    `Operation ${operationId} was frozen under selector commit ${binding.selectorCommit} generation ` +
      `${String(binding.generation)}, but this checkout is admitted to ${lane.selectorCommit} generation ` +
      `${String(lane.generation)}; a predecessor row is inspection-only and ${act} stays with the admitted lane. ` +
      `Complete the reviewed bind for the generation that owns it; nothing was changed.`,
    { operationId, generation: binding.generation, admittedGeneration: lane.generation },
  );
}

function receiptRows(db: StoreDb, operationId: string): RemoteReceiptRecord[] {
  const rows = db
    .prepare(
      "select receipt_hash, source, evidence_json, recorded_at from remote_outbox_receipts " +
        "where operation_id = ? order by recorded_at, receipt_hash",
    )
    .all(operationId) as Array<Record<string, unknown>>;
  return rows.map((row) => {
    if (
      typeof row.receipt_hash !== "string" ||
      (row.source !== "receipt" && row.source !== "reconcile") ||
      typeof row.evidence_json !== "string" ||
      typeof row.recorded_at !== "string"
    ) {
      throw malformedIntent(operationId, "holds an unreadable receipt row");
    }
    let evidence: unknown;
    try {
      evidence = JSON.parse(row.evidence_json);
    } catch {
      throw malformedIntent(operationId, "holds a receipt the contract cannot read");
    }
    const body = record(evidence, "receipt");
    return {
      source: row.source as "receipt" | "reconcile",
      receiptHash: row.receipt_hash,
      recordedAt: row.recorded_at,
      outcome: receiptOutcomeOf(body.outcome, operationId),
    };
  });
}

function receiptOutcomeOf(raw: unknown, operationId: string): RemoteReceiptOutcome {
  try {
    return receiptOutcome(raw, "receipt.outcome");
  } catch {
    throw malformedIntent(operationId, "holds a receipt outcome the contract cannot read");
  }
}

const RECEIPT_OUTCOME_KINDS = ["confirmed", "unconfirmed", "conflict", "not-sent"] as const;
const RECONCILE_OUTCOME_KINDS = ["confirmed", "unconfirmed", "conflict"] as const;

function receiptOutcome(
  raw: unknown,
  path: string,
  errors?: string[],
  source: "receipt" | "reconcile" = "receipt",
): RemoteReceiptOutcome {
  const kinds = source === "reconcile" ? RECONCILE_OUTCOME_KINDS : RECEIPT_OUTCOME_KINDS;
  const body = collected(errors, () => record(raw, path), undefined);
  if (body === undefined) return { kind: "unconfirmed", reason: "no-response" };
  if (source === "reconcile" && body.kind === "not-sent") {
    const message =
      `${path}.kind: a reconciliation reports what a lookup saw, so its document has no not-sent arm; record the ` +
      `pre-send refusal with \`mstar store collaboration remote outbox-receipt --harness <abs> --input <file|->\``;
    if (errors === undefined) throw new StoreError("remote.input-invalid", `${message}${NOTHING_WRITTEN}`);
    errors.push(message);
    return { kind: "unconfirmed", reason: "no-response" };
  }
  const kind = typeof body.kind === "string" && (kinds as readonly string[]).includes(body.kind)
    ? (body.kind as RemoteReceiptOutcome["kind"])
    : undefined;
  if (kind === undefined) {
    const message = `${path}.kind: must be one of ${kinds.join("|")}`;
    if (errors === undefined) throw new StoreError("remote.input-invalid", `${message}${NOTHING_WRITTEN}`);
    errors.push(message);
    return { kind: "unconfirmed", reason: "no-response" };
  }
  if (kind === "confirmed") {
    allowOnly(body, path, ["kind", "identity", "recordId", "event"], errors);
    const identity = collected(errors, () => issueIdentity(body.identity, `${path}.identity`, errors), {} as ProviderIssueIdentity);
    const recordId = collected(
      errors,
      () => identity.provider === "github" || identity.provider === "linear"
        ? providerRecordId(body.recordId, identity.provider, `${path}.recordId`)
        : anyProviderRecordId(body.recordId, `${path}.recordId`),
      "",
    );
    return {
      kind,
      identity,
      recordId,
      event: collected(errors, () => frozenEvent(body.event, `${path}.event`, errors), undefined as unknown as RemoteEvent),
    };
  }
  if (kind === "unconfirmed") {
    allowOnly(body, path, ["kind", "reason"], errors);
    return {
      kind,
      reason: collected(
        errors,
        () =>
          oneOf(
            body.reason,
            ["no-response", "not-found", "ambiguous", "provider-unavailable"] as const,
            `${path}.reason`,
          ),
        "no-response",
      ),
    };
  }
  if (kind === "conflict") {
    allowOnly(body, path, ["kind", "expectedHeads", "observedHeads", "observedRecords"], errors);
    return {
      kind,
      expectedHeads: collected(errors, () => digestHead(body.expectedHeads, `${path}.expectedHeads`), []),
      observedHeads: collected(errors, () => digestHead(body.observedHeads, `${path}.observedHeads`), []),
      observedRecords: collected(
        errors,
        () =>
          list(body.observedRecords, `${path}.observedRecords`).map((entry, index) => {
            const recordPath = `${path}.observedRecords[${index}]`;
            const record_ = collected(errors, () => record(entry, recordPath), {} as Record<string, unknown>);
            allowOnly(record_, recordPath, ["identity", "recordId", "event"], errors);
            const identity = collected(
              errors,
              () => issueIdentity(record_.identity, `${recordPath}.identity`, errors),
              {} as ProviderIssueIdentity,
            );
            const recordId = collected(
              errors,
              () => identity.provider === "github" || identity.provider === "linear"
                ? providerRecordId(record_.recordId, identity.provider, `${recordPath}.recordId`)
                : anyProviderRecordId(record_.recordId, `${recordPath}.recordId`),
              "",
            );
            return {
              identity,
              recordId,
              event: collected(
                errors,
                () => frozenEvent(record_.event, `${recordPath}.event`, errors),
                undefined as unknown as RemoteEvent,
              ),
            };
          }),
        [],
      ),
    };
  }
  allowOnly(body, path, ["kind", "code"], errors);
  return { kind, code: collected(errors, () => text(body.code, `${path}.code`), "") };
}

function frozenEvent(raw: unknown, path: string, errors?: string[]): RemoteEvent {
  const body = collected(errors, () => record(raw, path), {} as Record<string, unknown>);
  const binding = intentBinding({
    generation: 1,
    selectorCommit: "0".repeat(40),
    provider: "linear",
    workspaceId: "00000000-0000-4000-8000-000000000000",
    teamId: "00000000-0000-4000-8000-000000000000",
    projectId: "00000000-0000-4000-8000-000000000000",
    journalIssueId: "00000000-0000-4000-8000-000000000000",
    writerId: null,
  });
  return remoteEvent(body, binding, errors, path);
}

function assertReceiptTargets(outcome: RemoteReceiptOutcome, request: StoredRequest, operationId: string): void {
  if (outcome.kind !== "confirmed") return;
  const scope = request.request.binding;
  const kind = request.request.event.change.kind;
  const expectedIssue = kind === "issue-create" ? null : request.request.target;
  if (
    !sameScope(outcome.identity, scope) ||
    (expectedIssue !== null && outcome.identity.issueId !== expectedIssue) ||
    (expectedIssue === null && outcome.identity.issueId === scope.journalIssueId)
  ) {
    throw new StoreError(
      "remote.scope-mismatch",
      `The confirmed record of operation ${operationId} is not the provider record this intent addresses (` +
        `${expectedIssue ?? "a new issue in the bound project"}) in the bound project; a receipt from another scope ` +
        `never confirms it. Nothing was changed.`,
      { operationId, expectedIssue, observedIssue: outcome.identity.issueId },
    );
  }
  if (remoteEventHead(outcome.event) !== remoteEventHead(request.request.event)) {
    throw new StoreError(
      "remote.operation-conflict",
      `The confirmed record of operation ${operationId} carries another event than the frozen request; a differing ` +
        `effect is a conflict to review, never a confirmation. Nothing was changed.`,
      { operationId },
    );
  }
  if (kind === "issue-create" && outcome.recordId !== outcome.identity.issueId) {
    throw new StoreError(
      "remote.operation-conflict",
      `The confirmed record of operation ${operationId} names immutable record ${outcome.recordId}, not the created issue ` +
        `${outcome.identity.issueId} that carries its genesis event; a create is confirmed only on the exact issue it names. ` +
        `Nothing was changed.`,
      { operationId, recordId: outcome.recordId, issueId: outcome.identity.issueId },
    );
  }
}

function assertConflictEvidence(outcome: RemoteReceiptOutcome, request: StoredRequest, operationId: string): void {
  if (outcome.kind !== "conflict") return;
  const frozen = request.request;
  const scope = frozen.binding;
  const conflict = (detail: string, details: Record<string, unknown> = {}): never => {
    throw new StoreError(
      "remote.operation-conflict",
      `The conflict record of operation ${operationId} ${detail}; a complete, bound fork is required before it can be ` +
        `recorded, so nothing was changed.`,
      { operationId, ...details },
    );
  };
  const foreign = (detail: string, details: Record<string, unknown> = {}): never => {
    throw new StoreError(
      "remote.scope-mismatch",
      `The conflict record of operation ${operationId} ${detail}; evidence of another scope never settles this intent, ` +
        `so nothing was changed.`,
      { operationId, ...details },
    );
  };
  if (frozen.event.change.kind === "issue-create") {
    return conflict("names a create, which has no forked record to observe");
  }
  if (!sameHeads(outcome.expectedHeads, frozen.expectedHeads)) {
    return conflict("does not cite the frozen base as its expected heads", { expectedHeads: frozen.expectedHeads });
  }
  if (outcome.observedHeads.length === 0) return conflict("names no observed fork head");
  if (outcome.observedRecords.length !== outcome.observedHeads.length) {
    return conflict("does not carry exactly one record per observed head", {
      observedHeads: outcome.observedHeads.length,
      observedRecords: outcome.observedRecords.length,
    });
  }
  const frozenHead = remoteEventHead(frozen.event);
  const seen = new Set<string>();
  const recordIds = new Set<string>();
  const heads: string[] = [];
  for (const observed of outcome.observedRecords) {
    const identity = observed.identity;
    if (!sameScope(identity, scope) || identity.issueId !== frozen.target) {
      return foreign("observes a record outside the intent's bound target", { observedIssue: identity.issueId });
    }
    if (recordIds.has(observed.recordId)) {
      return conflict("names one immutable record id for two heads", { recordId: observed.recordId });
    }
    recordIds.add(observed.recordId);
    const event = observed.event;
    if (
      event.repoKey !== frozen.event.repoKey ||

      event.change.kind !== frozen.event.change.kind
    ) {
      return foreign("carries a record of another repository, project or change kind", {
        observedOperation: event.operationId,
      });
    }
    if (event.change.kind !== "repository-replace" && frozen.event.change.kind !== "repository-replace") {
      if (event.change.issueRef !== frozen.event.change.issueRef) {
        return foreign("carries a record of another portable issue", { observedIssueRef: event.change.issueRef });
      }
    }
    const head = remoteEventHead(event);
    if (head === frozenHead) return conflict("names the frozen effect itself as a competing head");
    if (seen.has(head)) return conflict("repeats one observed record for two heads");
    seen.add(head);
    heads.push(head);
  }
  heads.sort();
  if (!sameHeads(heads, outcome.observedHeads)) {
    return conflict("does not cite the content digest of each observed record", {
      observedHeads: outcome.observedHeads,
      recordHeads: heads,
    });
  }
}

function receiptHashOf(source: "receipt" | "reconcile", receipt: RemoteReceiptEnvelope, outcome: RemoteReceiptOutcome): string {
  return createHash("sha256")
    .update(
      canonicalJson({
        source,
        attemptId: receipt.attemptId,
        generation: receipt.generation,
        observedAt: receipt.observedAt,
        operationId: receipt.operationId,
        outcome,

        requestHash: receipt.requestHash,
        selectorCommit: receipt.selectorCommit,
      }),
      "utf8",
    )
    .digest("hex");
}

type RemoteReceiptEnvelope = Readonly<{
  version: 1,
  selectorCommit: string,
  generation: number,
  operationId: string,
  attemptId: string;
  requestHash: string;
  observedAt: string;
  outcome: RemoteReceiptOutcome;
}>;

function receiptEnvelope(raw: unknown, source: "receipt" | "reconcile"): RemoteReceiptEnvelope {
  const command = `store.collaboration.remote.outbox-${source}`;
  const errors: string[] = [];
  const body = collected(errors, () => record(raw, "receipt"), {} as Record<string, unknown>);
  allowOnly(body, "receipt", [
    "version", "selectorCommit", "generation", "operationId", "attemptId", "requestHash", "observedAt",
    "outcome",
  ], errors);
  if (body.version !== 1) errors.push("receipt.version: must be 1");
  const selectorCommit = collected(errors, () => text(body.selectorCommit, "receipt.selectorCommit"), "");
  if (selectorCommit !== "" && !GIT_OBJECT_ID.test(selectorCommit)) {
    errors.push("receipt.selectorCommit: must be a Git object id");
  }
  const generation = collected(errors, () => positiveInteger(body.generation, "receipt.generation"), 0);

  const operationId = collected(errors, () => linearId(body.operationId, "receipt.operationId"), "");
  const attemptId = collected(errors, () => linearId(body.attemptId, "receipt.attemptId"), "");
  const requestHash = collected(errors, () => digest(body.requestHash, "receipt.requestHash"), "");
  const observedAt = collected(errors, () => instant(body.observedAt, "receipt.observedAt"), "");
  const outcome = receiptOutcome(body.outcome, "receipt.outcome", errors, source);
  if (errors.length > 0) {
    throw new StoreError(
      "remote.input-invalid",
      `${errors.join("; ")}. Nothing was written. Run \`mstar schema --command ${command}\` for this document's ` +
        `shape, then resubmit the corrected --input document.`,
    );
  }
  return {
    version: 1,
    selectorCommit,
    generation,
    operationId,
    attemptId,
    requestHash,
    observedAt,
    outcome,
  };
}

function invalidateConfirmedBase(db: StoreDb, generation: number, code = "remote.effect-confirmed"): void {
  const at = nowRfc3339();
  db.prepare(
    "update remote_observations set revision = revision + 1, as_of = null, completeness = 'unavailable', " +
      "code = ?, snapshot_json = null, received_at = ? where generation = ?",
  ).run(code, at, generation);
  db.prepare("delete from remote_issue_identities where generation = ?").run(generation);
}

function hasConflictReceipt(db: StoreDb, operationId: string): boolean {
  return (
    db
      .prepare("select 1 as found from remote_outbox_receipts where operation_id = ? and outcome = 'conflict' limit 1")
      .get(operationId) !== undefined
  );
}

/**
 * `recordRemoteReceipt` / `outbox-receipt`: record what one dispatched attempt observed.
 * The receipt must address the intent's own attempt, request and binding; a confirmed effect
 * must be the exact frozen event on the exact addressed record. The evidence row and the
 * resulting state commit together, so a lost response is never reported as either outcome.
 */
export async function recordRemoteReceipt(context: StoreContext, receipt: unknown): Promise<RemoteIntentRead> {
  return recordReceiptEvidence(context, receipt, "receipt");
}

/**
 * `reconcileRemoteIntent` / `outbox-reconcile`: read-only recovery of one uncertain attempt
 * under its ORIGINAL binding (including a draining generation). It never issues a permit and
 * never sends; only a unique exact match advances the intent to `confirmed`.
 */
export async function reconcileRemoteIntent(context: StoreContext, receipt: unknown): Promise<RemoteIntentRead> {
  return recordReceiptEvidence(context, receipt, "reconcile");
}

async function recordReceiptEvidence(
  context: StoreContext,
  raw: unknown,
  source: "receipt" | "reconcile",
): Promise<RemoteIntentRead> {
  const envelope = receiptEnvelope(raw, source);
  return withRemoteCacheRecoveryWrite(context, (handle) => {
    const settled = settleReceiptOn(handle.db, envelope, source, admittedLane(context), handle.authority.schemaVersion);
    if (settled.invalidate === "confirmed") {
      invalidateConfirmedBase(handle.db, settled.generation);
    } else if (settled.invalidate === "conflict") {
      invalidateConfirmedBase(handle.db, settled.generation, "remote.effect-conflict");
    }
    return settled.read;
  }, { previousDuringDraining: source === "reconcile", settleOutbox: true });
}

type SettledLane = Readonly<{ generation: number; selectorCommit: string }>;

type SettledReceipt = Readonly<{
  read: RemoteIntentRead;
  generation: number;
  issueRef: string | null,
  invalidate: "confirmed" | "conflict" | null;
}>;

function settleReceiptOn(
  db: StoreDb,
  envelope: RemoteReceiptEnvelope,
  source: "receipt" | "reconcile",
  lane: SettledLane,
  schemaVersion: number,
): SettledReceipt {
  const row = intentRow(db, envelope.operationId);
  noSettledClaim(row, "A receipt names what one dispatched attempt observed, and this claim was never sent.");
  if (row.generation !== envelope.generation) {
    throw new StoreError(
      "collaboration.stale-binding",
      `Operation ${envelope.operationId} was frozen at generation ${String(row.generation)}, not the receipt's ` +
        `generation ${String(envelope.generation)}; recovery runs under the original binding. Nothing was changed.`,
      { operationId: envelope.operationId },
    );
  }
  const stored = storedRequest(row);
  const change = stored.request.event.change;
  const issueRef = change.kind === "repository-replace" ? null : change.issueRef;
  assertAdmittedLane(lane, row, stored.request.binding, envelope.operationId, `${source} of this attempt`);
  if (envelope.selectorCommit !== stored.request.binding.selectorCommit) {
    throw new StoreError(
      "collaboration.stale-binding",
      `Operation ${envelope.operationId} was frozen under selector commit ${stored.request.binding.selectorCommit}, ` +
        `not the receipt's ${envelope.selectorCommit}; an attempt is only ever settled under the binding it was sent ` +
        `under. Nothing was changed.`,
      { operationId: envelope.operationId },
    );
  }
  if (row.requestHash !== envelope.requestHash) {
    throw new StoreError(
      "remote.operation-conflict",
      `The receipt names request hash ${envelope.requestHash}, but operation ${envelope.operationId} is frozen under ` +
        `${row.requestHash}; evidence of another request never settles this intent. Nothing was changed.`,
      { operationId: envelope.operationId },
    );
  }
  if (row.attemptId === null || row.attemptId !== envelope.attemptId) {
    throw new StoreError(
      "remote.dispatch-refused",
      row.attemptId === null
        ? `Operation ${envelope.operationId} was never dispatched, so no attempt exists to ${source}; prepare and ` +
          `dispatch it, or abandon it. Nothing was changed.`
        : `The receipt names attempt ${envelope.attemptId}, but operation ${envelope.operationId} has attempt ` +
          `${row.attemptId}; evidence of another send never settles this attempt. Nothing was changed.`,
      { operationId: envelope.operationId },
    );
  }
  const outcome = envelope.outcome;
  assertReceiptTargets(outcome, stored, envelope.operationId);
  assertConflictEvidence(outcome, stored, envelope.operationId);
  const receiptHash = receiptHashOf(source, envelope, outcome);
  const recorded = db
    .prepare("select 1 as found from remote_outbox_receipts where operation_id = ? and receipt_hash = ?")
    .get(envelope.operationId, receiptHash) as { found?: number } | undefined;
  if (recorded !== undefined) {
    return {
      read: intentRead(db, row, stored, readPermission(db, row.generation, schemaVersion)),
      generation: row.generation,

      issueRef,
      invalidate: null,
    };
  }
  const unprovenConfirmation = row.state === "confirmed" && !hasConfirmedReceipt(db, envelope.operationId);
  if (unprovenConfirmation && hasConflictReceipt(db, envelope.operationId)) {
    throw new StoreError(
      "remote.dispatch-refused",
      `Operation ${envelope.operationId} already holds a recorded conflict receipt, so a confirmation is never recorded onto it: the row's recorded state contradicts its recorded evidence, so this scope cannot settle it in place - ${REMOTE_CACHE_REBUILD_ROUTE} Nothing was changed.`,
      { operationId: envelope.operationId },
    );
  }
  if (row.state !== "unconfirmed" && row.state !== "conflict" && !unprovenConfirmation) {
    throw new StoreError(
      "remote.dispatch-refused",
      `Operation ${envelope.operationId} is ${row.state}; only an unconfirmed or conflicted send accepts a new receipt ` +
        `or reconciliation. Nothing was changed.`,
      { operationId: envelope.operationId, state: row.state },
    );
  }
  if (row.state === "conflict" && outcome.kind === "confirmed") {
    throw new StoreError(
      "remote.dispatch-refused",
      `Operation ${envelope.operationId} is conflicted, and a conflict is never rewritten into a confirmation: the ` +
        `recorded fork must be resolved by review (outbox-resolve) as a new intent that cites both branches. ` +
        `Nothing was changed.`,
      { operationId: envelope.operationId, state: row.state },
    );
  }
  const at = nowRfc3339();
  db.prepare(
    "insert into remote_outbox_receipts(operation_id, receipt_hash, source, outcome, evidence_json, recorded_at) " +
      "values (?, ?, ?, ?, ?, ?)",
  ).run(
    envelope.operationId,
    receiptHash,
    source,
    outcome.kind,
    JSON.stringify({
      attemptId: envelope.attemptId,
      generation: envelope.generation,
      observedAt: envelope.observedAt,
      operationId: envelope.operationId,
      outcome,

      requestHash: envelope.requestHash,
      selectorCommit: envelope.selectorCommit,
      source,
    }),
    at,
  );
  let invalidate: "confirmed" | "conflict" | null = null;
  if (outcome.kind === "confirmed") {
    db.prepare("update remote_outbox set state = 'confirmed', updated_at = ? where operation_id = ? and state = ?").run(
      at,
      envelope.operationId,
      row.state,
    );
    invalidate = "confirmed";
  } else if (outcome.kind === "conflict") {
    db.prepare("update remote_outbox set state = 'conflict', updated_at = ? where operation_id = ? and state = ?").run(
      at,
      envelope.operationId,
      row.state,
    );
    invalidate = "conflict";
  }
  return {
    read: intentRead(db, intentRow(db, envelope.operationId), stored, readPermission(db, row.generation, schemaVersion)),
    generation: row.generation,

    issueRef,
    invalidate,
  };
}

/**
 * note: One window item at admission. `outstanding` was just frozen; `content-changed` abandoned a
 * provably-unsent row and froze the new content at the next attempt; `rebound` moved an unchanged
 * enqueued row from an older batch to this one; `replayed` already holds the recorded state.
 */
export type RemoteBatchAdmissionItem = Readonly<{
  operationId: string | null;
  issueRef: string | null;
  state:
    | "rebound"
    | "outstanding"
    | "replayed"
    | "content-changed"
    | "rebased"
    | "observed-binding"
    | "journal-fork";
  intentState: RemoteIntentState;
  attemptId: string | null;
  alreadyPresent?: true;
  ownerProven?: boolean;
  owner?: ObservedBindingOwner;
  heads?: readonly string[];
}>;

/** note: One window item this admission left in its own batch: it is in flight (`unconfirmed`) or forked. */
export type RemoteBatchLeftBehindItem = Readonly<{
  operationId: string;
  issueRef: string | null;
  state: RemoteIntentState;
  attemptId: string | null;
}>;

/**
 * note: `migrate-admit`: one complete observation freezes, rebinds or replaces one bounded window
 * and reports every item by key. It issues NO permit — an item that was never dispatched is
 * provably unsent, so a lost admission response can never strand the window behind an ambiguous
 * send. Items whose attempt is already in flight are reported as `leftBehind`, never touched.
 */
export type RemoteBatchAdmission = Readonly<{
  kind: "admitted";
  batchId: string;
  attemptId: string;
  from: number;
  total: number;
  items: readonly RemoteBatchAdmissionItem[];
  leftBehind: readonly RemoteBatchLeftBehindItem[];
}>;

/** note: One item's dispatch target: an exact intent of an admitted batch, or that batch's next enqueued item. */
export type RemoteBatchDispatchTarget =
  | Readonly<{ operationId: string }>
  | Readonly<{ batchId: string; next: true }>;

/**
 * note: `migrate-dispatch` for ONE admitted item. Only the FIRST dispatch of an `enqueued` item
 * returns a permit; every later dispatch of that item (or any other durable state) returns its
 * state and authorizes nothing. The permit is bounded by the admission observation's window
 * (`expiresAt`) and reports how many items of the batch are still enqueued after it.
 */
export type RemoteBatchDispatch =
  | Readonly<{
      kind: "permit";
      version: 1;
      batchId: string;
      operationId: string,
      attemptId: string;
      binding: RemoteIntentBinding;
      observation: Readonly<{ generation: number; revision: number; asOf: string | null }>;
      expiresAt: string;
      requestHash: string;
      frozenRequest: RemoteIntentRequest;
      remaining: number;
    }>
  | Readonly<{
      kind: "state";
      batchId: string;
      operationId: string | null,
      attemptId: string | null;
      state: RemoteIntentState | null;
      requestHash: string | null;
      remaining: number;
    }>;

/** note: `migrate-receipt`: one settlement per item, one observation-base invalidation. */
export type RemoteBatchReceiptItem = Readonly<{
  operationId: string;
  issueRef: string | null;
  state: RemoteIntentState;
  recordId: string | null;
}>;

export type RemoteBatchReceiptResult = Readonly<{
  batchId: string;
  items: readonly RemoteBatchReceiptItem[],
  baseInvalidated: boolean;
}>;

type ParsedMigration = Readonly<{
  migrationId: string;
  milestones: readonly unknown[],
  issues: readonly Readonly<{ issueRef: IssueRef; subject: Record<string, unknown> }>[];
}>;

function parseManifestText(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new StoreError(
      "remote.input-invalid",
      `The manifest text is not valid JSON (${error instanceof Error ? error.message : String(error)}). Nothing was ` +
        "admitted. Pass the text `migrate-export` published, or pass the parsed document instead.",
    );
  }
}

function migrationDocument(raw: unknown): ParsedMigration {
  const errors: string[] = [];
  const body = collected(errors, () => record(raw, "manifest"), {} as Record<string, unknown>);
  allowOnly(body, "manifest", ["version", "migrationId", "source", "milestones", "issues"], errors);
  if (body.version !== 1) errors.push("manifest.version: must be 1");
  const migrationId = collected(errors, () => linearId(body.migrationId, "manifest.migrationId"), "");

  const source = collected(errors, () => record(body.source, "manifest.source"), {} as Record<string, unknown>);
  collected(errors, () => text(source.repoKey, "manifest.source.repoKey"), "");
  collected(errors, () => text(source.storeId, "manifest.source.storeId"), "");
  collected(errors, () => positiveInteger(source.epoch, "manifest.source.epoch"), 0);
  const milestones = collected(errors, () => list(body.milestones, "manifest.milestones"), [] as readonly unknown[]);
  const entries = collected(errors, () => list(body.issues, "manifest.issues"), [] as readonly unknown[]);
  const issues = entries.map((entry, index) => {
    const path = `manifest.issues[${index}]`;
    const item = collected(errors, () => record(entry, path), {} as Record<string, unknown>);
    const issueRef = collected(
      errors,
      () => {
        if (typeof item.issueRef !== "string" || !ISSUE_REF_PATTERN.test(item.issueRef)) {
          invalid(`${path}.issueRef`, "must be an 'mstar:issue:<lowercase uuid>' reference");
        }
        return item.issueRef as IssueRef;
      },
      "" as IssueRef,
    );
    const subject = { ...item };
    delete subject.issueRef;
    return { issueRef, subject };
  });
  if (errors.length > 0) {
    throw new StoreError(
      "remote.input-invalid",
      `${errors.join("; ")}. Nothing was admitted. Run \`mstar schema --command store.collaboration.remote.migrate-admit\` ` +
        "for this document's shape.",
    );
  }
  return { migrationId, milestones, issues };
}

function freezePlanOf(
  binding: RemoteIntentBinding,
  event: RemoteEvent,
  target: string | null,
  expectedHeads: readonly string[],
  guard: (observed: { observationRevision: number }, db: StoreDb) => void,
  origin: RemoteWriteOrigin | null,
  migrationKey: string | null,
): FreezeRequestPlan {
  const frozen = { binding, event, target, expectedHeads };
  return {
    binding,
    event,
    target,
    expectedHeads,
    executionKey: null,
    requestHash: createHash("sha256").update(canonicalJson(frozen), "utf8").digest("hex"),
    requestJson: origin === null ? canonicalJson(frozen) : canonicalJson({ ...frozen, origin }),
    executionJson: null,
    result: null,
    migrationKey,
    guard,
  };
}

type MigrationOutboxRow = Readonly<{
  operationId: string;
  migrationKey: string;
  state: RemoteIntentState;
  attemptId: string | null;
  requestHash: string;
  requestJson: string;
  batchId: string | null;
  createdAt: string;
}>;

type ObservedBindingOwner = Readonly<{
  operationId: string;
  kind: string;
  origin: RemoteWriteOrigin | null;
}>;

type MigrationWindowPlan =
  | Readonly<{ kind: "outstanding"; issueRef: IssueRef | null; keyPart: string; position: number; attempt: number }>
  | Readonly<{
      kind: "content-changed";
      issueRef: IssueRef | null;
      keyPart: string;
      position: number;
      attempt: number;
      previousOperationId: string;
    }>
  | Readonly<{
      kind: "rebased";
      issueRef: null;
      keyPart: string;
      position: number;
      attempt: number;
      previousOperationId: string;
    }>
  | Readonly<{ kind: "rebound"; issueRef: IssueRef | null; operationId: string; previousBatchId: string }>
  | Readonly<{ kind: "replayed"; issueRef: IssueRef | null; operationId: string; batchId: string | null }>
  | Readonly<{
      kind: "left-behind";
      issueRef: IssueRef | null;
      operationId: string;
      state: RemoteIntentState;
      batchId: string | null;
    }>
  | Readonly<{
      kind: "observed-binding";
      issueRef: IssueRef;
      migrationKey: string;
      previousOperationId: string | null;
      previousState: RemoteIntentState | null;
      previousAttemptId: string | null;
      owner: ObservedBindingOwner | undefined;
      ownerProven: boolean;
    }>
  | Readonly<{
      kind: "journal-fork";
      existing: Readonly<{ operationId: string; state: RemoteIntentState; attemptId: string | null }> | null;
      heads: readonly string[];
    }>;

function recordedMigrationAttempt(row: MigrationOutboxRow): number {
  try {
    const body = record(JSON.parse(row.requestJson), "request");
    const origin = record(body.origin, "request.origin");
    const request = record(origin.request, "request.origin.request");
    const attempt = request.attempt;
    return typeof attempt === "number" && Number.isSafeInteger(attempt) && attempt > 0 ? attempt : 0;
  } catch {
    return 0;
  }
}

function recordedSourceMilestones(row: MigrationOutboxRow): readonly RemoteMilestone[] | null {
  try {
    const body = record(JSON.parse(row.requestJson), "request");
    const origin = record(body.origin, "request.origin");
    const request = record(origin.request, "request.origin.request");
    const persisted = request.sourceMilestones;
    if (!Array.isArray(persisted)) return null;
    return persisted.map((entry, index) => milestone(entry, `origin.request.sourceMilestones[${index}]`));
  } catch {
    return null;
  }
}

function sameMilestoneSet(
  recorded: readonly RemoteMilestone[] | null,
  supplied: readonly RemoteMilestone[],
): boolean {
  if (recorded === null || recorded.length !== supplied.length) return false;
  const byId = new Map<string, RemoteMilestone>();
  for (const entry of recorded) {
    if (byId.has(entry.milestoneId)) return false;
    byId.set(entry.milestoneId, entry);
  }
  const seen = new Set<string>();
  for (const entry of supplied) {
    if (seen.has(entry.milestoneId)) return false;
    seen.add(entry.milestoneId);
    const other = byId.get(entry.milestoneId);
    if (other === undefined || !isDeepStrictEqual(other, entry)) return false;
  }
  return true;
}

function sameIssueContent(frozen: RemoteEvent, fresh: RemoteEvent): boolean {
  if (frozen.change.kind === "repository-replace" || fresh.change.kind === "repository-replace") return false;
  return isDeepStrictEqual(frozen.change.mstar, fresh.change.mstar);
}

function assertNoBlockingUnsettledIntents(
  db: StoreDb,
  generation: number,
  snapshot: RemoteSnapshot,
  excludeMigrationId: string | null,
  details: Record<string, unknown>,
  purpose: string,
): void {
  const chain = outboxChain(db, generation);
  const outside = (
    excludeMigrationId === null
      ? db
          .prepare(
            "select operation_id, state from remote_outbox where generation = ? " +
              "and state in ('enqueued','unconfirmed','conflict') order by created_at, operation_id",
          )
          .all(generation)
      : db
          .prepare(
            "select operation_id, state from remote_outbox where generation = ? " +
              "and state in ('enqueued','unconfirmed','conflict') " +
              "and (migration_key is null or migration_key not like ?) order by created_at, operation_id",
          )
          .all(generation, `${excludeMigrationId}:%`)
  ) as Array<{ operation_id?: unknown; state?: unknown }>;
  const blocking = outside.find((entry) => {
    if (entry.state !== "conflict" || typeof entry.operation_id !== "string") return true;
    return !conflictMerged(db, chain, entry.operation_id, snapshot);
  });
  if (blocking === undefined) return;
  const aheadId = typeof blocking.operation_id === "string" ? blocking.operation_id : "?";
  const aheadState = typeof blocking.state === "string" ? blocking.state : "?";
  throw new StoreError(
    "remote.dispatch-refused",
    `Operation ${aheadId} is ${aheadState}, so no ${purpose} is admitted until it is reconciled or resolved. ` +
      "Nothing was admitted.",
    { ahead: aheadId, aheadState, ...details },
  );
}

/** One item an admitted remote issue batch freezes into `remote_outbox`. */
export type RemoteIssueBatchItemInput = Readonly<{
  operationId: string;
  event: RemoteEvent;
  target: string | null;
  expectedHeads: readonly string[];
  origin: RemoteWriteOrigin;
}>;

/** Durable summary of one item inside an admitted remote issue batch (never a send permit). */
export type RemoteIssueBatchAdmissionItem = Readonly<{
  operationId: string;
  issueRef: string;
  eventKind: "issue-create" | "issue-replace";
  target: string | null;
  state: RemoteIntentState;
  attemptId: string | null;
  requestHash: string;
}>;

/** Admission receipt returned by `admitRemoteIssueBatch` (issues no permit). */
export type RemoteIssueBatchAdmission = Readonly<{
  batchId: string | null;
  attemptId: string | null;
  replayed: boolean;
  generation: number;
  observationRevision: number;
  state: RemoteIntentState | "partial";
  items: readonly RemoteIssueBatchAdmissionItem[];
  results: readonly unknown[];
}>;

type StoredIssueBatchOrigin = Readonly<{
  issueBatch: true;
  operationId: string;
  actor: string;
  requestHash: string;
  itemMeta: readonly Readonly<{
    operationId: string;
    issueRef: string;
    eventKind: "issue-create" | "issue-replace";
    target: string | null;
  }>[];
  results: readonly unknown[];
}>;

type StoredZeroItemIssueBatch = Readonly<{
  issueBatch: true;
  operationId: string;
  actor: string;
  requestHash: string;
  generation: number;
  observationRevision: number;
  results: readonly unknown[];
}>;

function zeroItemIssueBatchKey(batchId: string): string {
  return `issue-batch:${batchId}`;
}

function assertMatchingIssueBatchOrigin(
  actual: Readonly<{ generation: number; operationId: string; actor: string; requestHash: string }>,
  expected: Readonly<{ operationId: string; actor: string; requestHash: string; generation: number }>,
  batchId: string,
): void {
  if (
    actual.generation !== expected.generation ||
    actual.operationId !== expected.operationId ||
    actual.actor !== expected.actor ||
    // hash-gate: authorized — Replay a recorded issue batch admitted under this operation id only for the same request hash; a differing hash under the same id is a conflicting intent, not a replay.
    actual.requestHash !== expected.requestHash
  ) {
    throw new StoreError(
      "remote.operation-conflict",
      `Operation ${expected.operationId} is already recorded under a different issue batch manifest or actor; ` +
        `replay the original manifest unchanged or use a fresh --operation-id.`,
      { operationId: expected.operationId, batchId },
    );
  }
}

function aggregateBatchState(states: readonly RemoteIntentState[]): RemoteIntentState | "partial" {
  if (states.length === 0) return "confirmed";
  const unique = new Set(states);
  if (unique.size === 1) return states[0]!;
  return "partial";
}

function readExistingIssueBatch(
  db: StoreDb,
  batchId: string,
  expected: Readonly<{ operationId: string; actor: string; requestHash: string; generation: number }>,
): RemoteIssueBatchAdmission | null {
  const row = db
    .prepare(
      "select batch_id, attempt_id, generation, origin_json, observation_revision " +
        "from remote_outbox_batches where batch_id = ?",
    )
    .get(batchId) as
    | {
        batch_id?: unknown;
        attempt_id?: unknown;
        generation?: unknown;
        origin_json?: unknown;
        observation_revision?: unknown;
      }
    | undefined;
  if (row === undefined) {
    const zeroRow = db
      .prepare(
        "select result_json from collaboration_operations " +
          "where key_space = 'standalone' and operation_id = ?",
      )
      .get(zeroItemIssueBatchKey(batchId)) as { result_json?: unknown } | undefined;
    if (zeroRow === undefined) return null;
    let parsedZero: StoredZeroItemIssueBatch;
    try {
      const body = record(JSON.parse(String(zeroRow.result_json ?? "")), "result");
      if (body.issueBatch !== true) {
        throw new StoreError(
          "remote.operation-conflict",
          `Operation ${expected.operationId} collides with an existing non-issue record ${batchId}; use a fresh --operation-id.`,
          { operationId: expected.operationId, batchId },
        );
      }
      parsedZero = body as unknown as StoredZeroItemIssueBatch;
    } catch (error) {
      if (error instanceof StoreError) throw error;
      throw new StoreError("collaboration.unreadable", `Recorded zero-item issue batch ${batchId} is unreadable.`);
    }
    assertMatchingIssueBatchOrigin(
      {
        generation: Number(parsedZero.generation),
        operationId: parsedZero.operationId,
        actor: parsedZero.actor,
        requestHash: parsedZero.requestHash,
      },
      expected,
      batchId,
    );
    return {
      batchId: null,
      attemptId: null,
      replayed: true,
      generation: Number(parsedZero.generation),
      observationRevision: Number(parsedZero.observationRevision),
      state: "confirmed",
      items: [],
      results: parsedZero.results,
    };
  }
  let parsed: StoredIssueBatchOrigin;
  try {
    const body = record(JSON.parse(String(row.origin_json ?? "")), "origin");
    if (body.issueBatch !== true) {
      throw new StoreError(
        "remote.operation-conflict",
        `Operation ${expected.operationId} collides with an existing non-issue batch ${batchId}; use a fresh --operation-id.`,
        { operationId: expected.operationId, batchId },
      );
    }
    parsed = body as unknown as StoredIssueBatchOrigin;
  } catch (error) {
    if (error instanceof StoreError) throw error;
    throw new StoreError("collaboration.unreadable", `Recorded issue batch ${batchId} is unreadable.`);
  }
  assertMatchingIssueBatchOrigin(
    {
      generation: Number(row.generation),
      operationId: parsed.operationId,
      actor: parsed.actor,
      requestHash: parsed.requestHash,
    },
    expected,
    batchId,
  );
  const items: RemoteIssueBatchAdmissionItem[] = parsed.itemMeta.map((meta) => {
    const intent = intentRow(db, meta.operationId);
    return {
      operationId: meta.operationId,
      issueRef: meta.issueRef,
      eventKind: meta.eventKind,
      target: meta.target,
      state: intent.state,
      attemptId: intent.attemptId,
      requestHash: intent.requestHash,
    };
  });
  return {
    batchId: String(row.batch_id),
    attemptId: String(row.attempt_id),
    replayed: true,
    generation: Number(row.generation),
    observationRevision: Number(row.observation_revision),
    state: aggregateBatchState(items.map((item) => item.state)),
    items,
    results: parsed.results,
  };
}

/**
 * Admit one remote `issue batch` through the shared `remote_outbox_batches` / `remote_outbox` ledger.
 * Freezes every derived intent `enqueued` with `attempt_id: null` and issues NO permit at admission time;
 * items are dispatched with `dispatchRemoteBatch` (`remote migrate-dispatch`) and settled with
 * `recordRemoteBatchReceipt` (`remote migrate-receipt`). An identical replay returns the recorded batch
 * even after receipt settlement invalidates the observation base.
 */
export async function admitRemoteIssueBatch(
  context: StoreContext,
  input: Readonly<{
    batchOperationId: string;
    actor: string;
    requestHash: string;
    derive(scope: Readonly<{
      repoKey: string;
      observationRevision: number;
      project: RemoteSnapshotProject;
      issues: readonly RemoteIssue[];
    }>): Readonly<{
      items: readonly RemoteIssueBatchItemInput[];
      results: readonly unknown[];
    }>;
  }>,
): Promise<RemoteIssueBatchAdmission> {
  const location = resolveCollaborationLocation(context);
  const selection = remoteSelection(location);
  if (selection.phase !== "active") {
    throw new StoreError(
      "collaboration.stale-binding",
      `The checked selector generation ${String(selection.generation)} is draining, so no remote issue batch is admitted. ` +
        "Nothing was enqueued.",
    );
  }
  const binding = readCollaborationBinding(context);
  if (binding === null || binding.version !== 3 || binding.state !== "active") {
    throw new StoreError(
      "collaboration.stale-binding",
      "This checkout holds no finalized remote binding, so no remote issue batch can be admitted. Run the reviewed remote " +
        "bind first; nothing was enqueued.",
    );
  }
  const batchId = derivedOperationUuid(`issue-batch-id:${input.batchOperationId}`);
  const attemptId = derivedOperationUuid(`issue-batch-attempt:${input.batchOperationId}`);
  const expected = {
    operationId: input.batchOperationId,
    actor: input.actor,
    requestHash: input.requestHash,
    generation: binding.generation,
  };
  const readHandle = await openRemoteCache(context, "read", { location, binding });
  try {
    const existing = readExistingIssueBatch(readHandle.db, batchId, expected);
    if (existing !== null) return existing;
  } finally {
    readHandle.close();
  }

  const scope = await readWriteScope(context);
  const derived = input.derive({
    repoKey: scope.location.repoKey,
    observationRevision: scope.observationRevision,
    project: scope.snapshot.project,
    issues: scope.snapshot.issues,
  });
  if (derived.items.length === 0) {
    const resultJson = canonicalJson({
      issueBatch: true,
      operationId: input.batchOperationId,
      actor: input.actor,
      requestHash: input.requestHash,
      generation: scope.binding.generation,
      observationRevision: scope.observationRevision,
      results: derived.results,
    } satisfies StoredZeroItemIssueBatch);
    return withRemoteCacheWrite(context, (handle) => {
      const db = handle.db;
      const generation = scope.binding.generation;
      const replay = readExistingIssueBatch(db, batchId, expected);
      if (replay !== null) return replay;
      assertScopeCurrent(
        scopeRow(db, generation, handle.authority.schemaVersion),
        scope.binding,
        (detail): never => {
          throw new StoreError(
            "collaboration.observation-stale",
            `${detail} The observation this issue batch sampled is no longer current inside its write transaction. ` +
              "Re-observe the whole scope and rerun the same manifest; nothing was admitted.",
            { operationId: input.batchOperationId },
          );
        },
      );
      db.prepare(
        "insert into collaboration_operations(key_space, operation_id, request_hash, result_json, committed_at) " +
          "values ('standalone', ?, ?, ?, ?)",
      ).run(zeroItemIssueBatchKey(batchId), input.requestHash, resultJson, nowRfc3339());
      return {
        batchId: null,
        attemptId: null,
        replayed: false,
        generation,
        observationRevision: scope.observationRevision,
        state: "confirmed",
        items: [],
        results: derived.results,
      } satisfies RemoteIssueBatchAdmission;
    });
  }
  const validated = derived.items.map((item, offset) => {
    const event = remoteEvent(item.event, scope.binding, undefined, `batch.items[${String(offset)}]`);
    if (event.change.kind === "repository-replace") {
      throw new StoreError(
        "remote.input-invalid",
        `batch.items[${String(offset)}]: issue batch admits issue-create/issue-replace intents only.`,
      );
    }
    const target = intentTarget(item.target, event.change, scope.binding);
    const expectedHeads = digestHead(item.expectedHeads, `batch.items[${String(offset)}].expectedHeads`);
    const origin = writeOrigin(item.origin, `batch.items[${String(offset)}].origin`);
    return {
      operationId: item.operationId,
      event,
      target,
      expectedHeads,
      origin,
      issueRef: event.change.issueRef,
      eventKind: event.change.kind === "issue-create" ? ("issue-create" as const) : ("issue-replace" as const),
    };
  });
  const itemMeta = validated.map((entry) => ({
    operationId: entry.operationId,
    issueRef: entry.issueRef,
    eventKind: entry.eventKind,
    target: entry.target,
  }));
  const originJson = canonicalJson({
    issueBatch: true,
    operationId: input.batchOperationId,
    actor: input.actor,
    requestHash: input.requestHash,
    itemMeta,
    results: derived.results,
  } satisfies StoredIssueBatchOrigin);
  const guard = proveSampledBase("the repository binding", scope.observationRevision, undefined);

  return withRemoteCacheWrite(context, (handle) => {
    const db = handle.db;
    const generation = scope.binding.generation;
    const replay = readExistingIssueBatch(db, batchId, expected);
    if (replay !== null) return replay;

    assertScopeCurrent(
      scopeRow(db, generation, handle.authority.schemaVersion),
      scope.binding,
      (detail): never => {
        throw new StoreError(
          "collaboration.observation-stale",
          `${detail} The observation this issue batch sampled is no longer current inside its write transaction. ` +
            "Re-observe the whole scope and rerun the same manifest; nothing was admitted.",
          { operationId: input.batchOperationId },
        );
      },
    );
    assertNoBlockingUnsettledIntents(
      db,
      generation,
      scope.snapshot,
      null,
      { batchOperationId: input.batchOperationId },
      "issue batch",
    );
    for (const entry of validated) {
      const frozen = blockingMoveForRef(db, entry.issueRef);
      if (frozen === null) continue;
      throw new StoreError(
        "issue.move-in-progress",
        `${entry.issueRef} is frozen by move ${frozen.operationId} in phase ${frozen.phase}, so no provider write addresses it until ` +
          `that move publishes or is discarded. Nothing was enqueued.`,
        {
          issue_ref: entry.issueRef,
          operation_id: frozen.operationId,
          phase: frozen.phase,
          recovery:
            `Finish the move with the same operation id, or discard it with \`--discard\` before the destination admits the ` +
            `record; then retry this batch.`,
        },
      );
    }

    const at = nowRfc3339();
    db.prepare(
      "insert into remote_outbox_batches(batch_id, attempt_id, kind, generation, origin_json, " +
        "observation_revision, as_of, item_count, from_index, admitted_at) " +
        "values (?, ?, 'migration', ?, ?, ?, ?, ?, 0, ?)",
    ).run(batchId, attemptId, generation, originJson, scope.observationRevision, scope.asOf ?? at, validated.length, at);

    const attachRow = db.prepare(
      "update remote_outbox set batch_id = ? where operation_id = ? and state = 'enqueued'",
    );
    const items: RemoteIssueBatchAdmissionItem[] = [];
    for (const entry of validated) {
      const freezePlan = freezePlanOf(
        scope.binding,
        entry.event,
        entry.target,
        entry.expectedHeads,
        guard,
        entry.origin,
        null,
      );
      const intent = freezeIntentOn(handle, freezePlan);
      const changed = attachRow.run(batchId, intent.operationId) as { changes?: number };
      if (changed.changes !== 1) {
        throw new StoreError(
          "remote.dispatch-refused",
          `Operation ${intent.operationId} changed state while its issue batch was admitted; nothing was admitted.`,
          { operationId: intent.operationId, batchId },
        );
      }
      items.push({
        operationId: intent.operationId,
        issueRef: entry.issueRef,
        eventKind: entry.eventKind,
        target: entry.target,
        state: intent.state,
        attemptId: null,
        requestHash: intent.requestHash,
      });
    }
    return {
      batchId,
      attemptId,
      replayed: false,
      generation,
      observationRevision: scope.observationRevision,
      state: aggregateBatchState(items.map((item) => item.state)),
      items,
      results: derived.results,
    } satisfies RemoteIssueBatchAdmission;
  });
}

/**
 * `migrate-admit` / `admitRemoteBatch`: one complete observation authorizes one bounded window. A
 * migration item is addressed by its key `(migrationId, issueRef)` — `(migrationId, "milestones")`
 * for the one repository-replace — recorded in `remote_outbox.migration_key`; its operation id is
 * derived per attempt, so a re-admission after a provably-unsent attempt never reuses an id. Only the
 * requested window is validated: an observation that already carries an earlier window's real
 * effects is the expected input to the next window. The whole admission is one transaction.
 */
export async function admitRemoteBatch(
  context: StoreContext,
  rawManifest: unknown,
  from?: number,
): Promise<RemoteBatchAdmission> {
  const manifest = migrationDocument(rawManifest);
  return admitManifest(context, manifest, rawManifest as object, from);
}

function assertManifestTextReproducible(text: string): void {
  if (!text.startsWith("\uFEFF")) return;
  throw new StoreError(
    "remote.input-invalid",
    "The manifest text begins with a UTF-8 byte-order mark, so the bytes an exporter published cannot be reproduced " +
      "from it. Nothing was admitted. Re-encode the manifest without a BOM and retry; do not strip it in place.",
  );
}

/**
 * `migrate-admit` over an already-parsed document plus the exact text it was parsed from: one read and
 * one parse at the command boundary, with that text as the digest source.
 */
export async function admitRemoteBatchDocument(
  context: StoreContext,
  document: unknown,
  text: string,
  from?: number,
): Promise<RemoteBatchAdmission> {
  assertManifestTextReproducible(text);
  return admitManifest(context, migrationDocument(document), text, from);
}

/**
 * `migrate-admit` over the exact text `migrate-export` published: the digest is that text, and the window
 * is the same admission. Invalid JSON refuses `remote.input-invalid` and admits nothing.
 */
export async function admitRemoteBatchText(
  context: StoreContext,
  text: string,
  from?: number,
): Promise<RemoteBatchAdmission> {
  assertManifestTextReproducible(text);
  return admitRemoteBatchDocument(context, parseManifestText(text), text, from);
}

async function admitManifest(
  context: StoreContext,
  manifest: ParsedMigration,
  manifestSource: object | string,
  from: number | undefined,
): Promise<RemoteBatchAdmission> {
  const index = from ?? 0;
  if (!Number.isSafeInteger(index) || index < 0) {
    throw new StoreError(
      "remote.input-invalid",
      "--from must be a non-negative integer index over the manifest's issues. Nothing was admitted.",
    );
  }
  const scope = await readWriteScope(context);
  const milestoneWindow = index === 0;
  const withMilestonesItem = manifest.milestones.length > 0 && milestoneWindow;
  const capacity = REMOTE_MIGRATION_BATCH_LIMIT - (withMilestonesItem ? 1 : 0);
  const slice = manifest.issues.slice(index, index + capacity);
  const windowRefs = new Set<string>();
  for (const item of slice) {
    if (windowRefs.has(item.issueRef)) {
      throw new StoreError(
        "remote.input-invalid",
        `The window repeats issue ${item.issueRef}; one admission names each issue once. Nothing was admitted.`,
        { issueRef: item.issueRef },
      );
    }
    windowRefs.add(item.issueRef);
  }
  const observedRefs = new Set(
    scope.snapshot.issues.flatMap((issue) => (issue.mstar === null ? [] : [issue.mstar.issueRef])),
  );
  const observedMilestones = new Set(scope.snapshot.project.milestones.map((entry) => entry.milestoneId));
  const suppliedMilestones = manifest.milestones.map((entry, offset) =>
    milestone(entry, `manifest.milestones[${offset}]`),
  );
  const suppliedMilestoneIds = new Set<string>();
  for (const entry of suppliedMilestones) {
    if (suppliedMilestoneIds.has(entry.milestoneId)) {
      throw new StoreError(
        "remote.input-invalid",
        `manifest.milestones repeats milestone ${entry.milestoneId}; a migration manifest names each milestone once. ` +
          "Nothing was admitted.",
        { milestoneId: entry.milestoneId },
      );
    }
    suppliedMilestoneIds.add(entry.milestoneId);
  }
  const head = scope.snapshot.project.head ?? [];
  const guard = proveSampledBase("the repository binding", scope.observationRevision, undefined);
  const keyOf = (part: string): string => `${manifest.migrationId}:${part}`;
  const windowKeys = [...slice.map((item) => keyOf(item.issueRef)), ...(milestoneWindow ? [keyOf("milestones")] : [])];
  const originJson = canonicalJson({ migrationId: manifest.migrationId });
  const manifestDigest = manifestDigestOf(manifestSource);

  return withRemoteCacheWrite(context, (handle) => {
    const db = handle.db;
    const generation = scope.binding.generation;

    assertScopeCurrent(
      scopeRow(db, generation, handle.authority.schemaVersion),
      scope.binding,
      (detail): never => {
        throw new StoreError(
          "collaboration.observation-stale",
          `${detail} The observation this admission sampled is no longer current inside its own write transaction, so ` +
            "its dedupe and gate decisions cannot authorize the window. Re-observe the whole scope and re-run the same " +
            "window; nothing was admitted.",
          { migrationId: manifest.migrationId, from: index },
        );
      },
    );
    const recordedRows = (
      db
        .prepare(
          "select operation_id, migration_key, state, attempt_id, request_hash, request_json, batch_id, created_at " +
            `from remote_outbox where migration_key in (${windowKeys.map(() => "?").join(", ")}) ` +
            "order by created_at, operation_id",
        )
        .all(...windowKeys) as Array<Record<string, unknown>>
    ).map((row): MigrationOutboxRow => {
      const state = row.state;
      if (
        typeof row.operation_id !== "string" ||
        typeof row.migration_key !== "string" ||
        typeof row.request_hash !== "string" ||
        typeof row.request_json !== "string" ||
        typeof row.created_at !== "string" ||
        typeof state !== "string" ||
        !INTENT_STATES.includes(state as RemoteIntentState)
      ) {
        throw new StoreError(
          "collaboration.unreadable",
          "A recorded migration intent is unreadable, so this window cannot be classified. Nothing was admitted.",
        );
      }
      return {
        operationId: row.operation_id,
        migrationKey: row.migration_key,
        state: state as RemoteIntentState,
        attemptId: typeof row.attempt_id === "string" ? row.attempt_id : null,
        requestHash: row.request_hash,
        requestJson: row.request_json,
        batchId: typeof row.batch_id === "string" ? row.batch_id : null,
        createdAt: row.created_at,
      };
    });
    const byKey = new Map<string, MigrationOutboxRow[]>();
    for (const row of recordedRows) {
      const history = byKey.get(row.migrationKey);
      if (history === undefined) byKey.set(row.migrationKey, [row]);
      else history.push(row);
    }
    const historyOf = (key: string): ReadonlyArray<Readonly<{ row: MigrationOutboxRow; attempt: number }>> =>
      (byKey.get(key) ?? []).map((row) => ({ row, attempt: recordedMigrationAttempt(row) }));
    const currentOf = (
      history: ReadonlyArray<Readonly<{ row: MigrationOutboxRow; attempt: number }>>,
    ): Readonly<{ row: MigrationOutboxRow; attempt: number }> | undefined =>
      history.reduce<Readonly<{ row: MigrationOutboxRow; attempt: number }> | undefined>(
        (best, entry) => (best === undefined || entry.attempt > best.attempt ? entry : best),
        undefined,
      );
    const nextAttemptOf = (history: ReadonlyArray<Readonly<{ row: MigrationOutboxRow; attempt: number }>>): number =>
      history.reduce((max, entry) => (entry.attempt > max ? entry.attempt : max), 0) + 1;

    const candidateEvent = (
      operationId: string,
      issueRef: IssueRef | null,
      position: number,
    ): Readonly<{ event: RemoteEvent; target: string | null; expectedHeads: readonly string[] }> => {
      if (issueRef === null) {
        const event = remoteEvent(
          {
            version: 1,
            repoKey: scope.location.repoKey,
            operationId,
            parents: head,
            change: {
              kind: "repository-replace",
              milestones: [...scope.snapshot.project.milestones, ...suppliedMilestones],
            },
          },
          scope.binding,
          undefined,
          "manifest.milestones",
        );
        return { event, target: intentTarget(scope.binding.journalIssueId, event.change, scope.binding), expectedHeads: head };
      }
      const item = slice[position - index];
      if (item === undefined) {
        throw new StoreError("store.corrupt", "The admitted window lost one of its issues; nothing was admitted.");
      }
      const event = remoteEvent(
        {
          version: 1,
          repoKey: scope.location.repoKey,
          operationId,
          parents: [],
          change: { kind: "issue-create", issueRef, mstar: item.subject },
        },
        scope.binding,
        undefined,
        `manifest.issues[${String(position)}]`,
      );
      return { event, target: intentTarget(null, event.change, scope.binding), expectedHeads: [] };
    };
    const assertRecordedContent = (
      key: string,
      current: Readonly<{ row: MigrationOutboxRow; attempt: number }>,
      fresh: RemoteEvent,
    ): void => {
      const stored = storedRequest(intentRow(db, current.row.operationId));
      if (sameIssueContent(stored.request.event, fresh)) return;
      throw new StoreError(
        "remote.operation-conflict",
        `Migration item ${key} is already recorded as operation ${current.row.operationId} (attempt ` +
          `${String(current.attempt)}) with different content. Recorded content never changes under the same migration id: ` +
          "only a provably-unsent abandoned attempt is re-admitted, under attempt + 1 with a new operation id. Restore the " +
          "recorded content or export under a new --migration-id. Nothing was admitted.",
        { operationId: current.row.operationId, migrationKey: key, attempt: current.attempt },
      );
    };

    assertNoBlockingUnsettledIntents(
      db,
      generation,
      scope.snapshot,
      manifest.migrationId,
      { migrationId: manifest.migrationId },
      "migration batch",
    );

    const confirmedOwner = (issueRef: IssueRef): ObservedBindingOwner | null => {
      const candidates = db
        .prepare(
          "select operation_id, request_json from remote_outbox where generation = ? " +
            "and state = 'confirmed' and request_json like ? order by created_at, operation_id",
        )
        .all(generation, `%${issueRef}%`) as Array<{ operation_id?: unknown; request_json?: unknown }>;
      for (const candidate of candidates) {
        if (typeof candidate.operation_id !== "string" || typeof candidate.request_json !== "string") continue;
        try {
          const body = record(JSON.parse(candidate.request_json), "request");
          const event = record(body.event, "request.event");
          const change = record(event.change, "request.event.change");
          if (change.issueRef !== issueRef) continue;
          return {
            operationId: candidate.operation_id,
            kind: typeof change.kind === "string" ? change.kind : "unknown",
            origin: body.origin === undefined ? null : (body.origin as RemoteWriteOrigin),
          };
        } catch {
          continue;
        }
      }
      return null;
    };

    const batchOrigin = (batchId: string): Readonly<{ revision: number; asOf: string | null }> | undefined => {
      const row = db
        .prepare("select observation_revision, as_of from remote_outbox_batches where batch_id = ?")
        .get(batchId) as { observation_revision?: unknown; as_of?: unknown } | undefined;
      if (row === undefined || typeof row.observation_revision !== "number") return undefined;
      return { revision: row.observation_revision, asOf: typeof row.as_of === "string" ? row.as_of : null };
    };
    const frozenUnderObservation = (batchId: string | null): boolean => {
      if (batchId === null) return false;
      const origin = batchOrigin(batchId);
      return origin !== undefined && origin.revision === scope.observationRevision && origin.asOf === scope.asOf;
    };
    const reboundOrReplayed = (
      issueRef: IssueRef | null,
      operationId: string,
      batchId: string | null,
    ): MigrationWindowPlan => {
      if (batchId === null) {
        throw new StoreError(
          "collaboration.unreadable",
          `Migration item ${operationId} is enqueued outside any batch, so this window cannot rebind it. Nothing was ` +
            "admitted.",
          { operationId },
        );
      }
      if (batchOrigin(batchId) === undefined) {
        throw new StoreError(
          "collaboration.unreadable",
          `Migration item ${operationId} names batch ${batchId}, which this cache does not record. Nothing was admitted.`,
          { operationId, batchId },
        );
      }
      return frozenUnderObservation(batchId)
        ? { kind: "replayed", issueRef, operationId, batchId }
        : { kind: "rebound", issueRef, operationId, previousBatchId: batchId };
    };
    const assertMilestonesAbsent = (): void => {
      for (const entry of suppliedMilestones) {
        if (!observedMilestones.has(entry.milestoneId)) continue;
        throw new StoreError(
          "remote.scope-mismatch",
          `Milestone ${entry.milestoneId} already exists in the observed project journal, so a repository-replace would ` +
            "repeat its identity. Nothing was admitted.",
          { milestoneId: entry.milestoneId },
        );
      }
    };
    const journalForked = head.length > 1;
    const forkItem = (
      existing: Readonly<{ operationId: string; state: RemoteIntentState; attemptId: string | null }> | null,
    ): MigrationWindowPlan => ({ kind: "journal-fork", existing, heads: head });

    const windowPlan: MigrationWindowPlan[] = [];
    for (const [offset, item] of slice.entries()) {
      const key = keyOf(item.issueRef);
      const history = historyOf(key);
      const current = currentOf(history);
      const observedHere = observedRefs.has(item.issueRef);
      const owner = observedHere ? confirmedOwner(item.issueRef) : null;
      if (current === undefined) {
        if (observedHere) {
          windowPlan.push({
            kind: "observed-binding",
            issueRef: item.issueRef,
            migrationKey: key,
            previousOperationId: null,
            previousState: null,
            previousAttemptId: null,
            owner: owner ?? undefined,
            ownerProven: owner !== null,
          });
          continue;
        }
        windowPlan.push({
          kind: "outstanding",
          issueRef: item.issueRef,
          keyPart: item.issueRef,
          position: index + offset,
          attempt: 1,
        });
        continue;
      }
      const row = current.row;
      if (row.state === "confirmed") {
        const fresh = candidateEvent(row.operationId, item.issueRef, index + offset);
        assertRecordedContent(key, current, fresh.event);
        windowPlan.push({ kind: "replayed", issueRef: item.issueRef, operationId: row.operationId, batchId: row.batchId });
        continue;
      }
      if (observedHere) {
        windowPlan.push({
          kind: "observed-binding",
          issueRef: item.issueRef,
          migrationKey: key,
          previousOperationId: row.operationId,
          previousState: row.state,
          previousAttemptId: row.attemptId,
          owner: owner ?? undefined,
          ownerProven: owner !== null,
        });
        continue;
      }
      if (row.state === "unconfirmed" || row.state === "conflict") {
        windowPlan.push({
          kind: "left-behind",
          issueRef: item.issueRef,
          operationId: row.operationId,
          state: row.state,
          batchId: row.batchId,
        });
        continue;
      }
      if (row.state === "abandoned") {
        windowPlan.push({
          kind: "outstanding",
          issueRef: item.issueRef,
          keyPart: item.issueRef,
          position: index + offset,
          attempt: nextAttemptOf(history),
        });
        continue;
      }
      const fresh = candidateEvent(row.operationId, item.issueRef, index + offset);
      const unchanged = sameIssueContent(storedRequest(intentRow(db, row.operationId)).request.event, fresh.event);
      windowPlan.push(
        unchanged
          ? reboundOrReplayed(item.issueRef, row.operationId, row.batchId)
          : {
              kind: "content-changed",
              issueRef: item.issueRef,
              keyPart: item.issueRef,
              position: index + offset,
              attempt: nextAttemptOf(history),
              previousOperationId: row.operationId,
            },
      );
    }
    const milestoneConflict = (
      key: string,
      current: Readonly<{ row: MigrationOutboxRow; attempt: number }>,
      recorded: readonly RemoteMilestone[] | null,
    ): StoreError =>
      new StoreError(
        "remote.operation-conflict",
        `The milestone set recorded by operation ${current.row.operationId} (attempt ${String(current.attempt)}) carries ` +
          `[${(recorded ?? []).map((entry) => entry.milestoneId).join(", ") || "no milestones"}], but this manifest ` +
          `supplies [${suppliedMilestones.map((entry) => entry.milestoneId).join(", ") || "no milestones"}]. A recorded ` +
          "source set never changes, including by removing a milestone: restore the recorded set or export under a new " +
          "--migration-id. Nothing was admitted.",
        {
          operationId: current.row.operationId,
          migrationKey: key,
          recorded: recorded === null ? null : recorded.map((entry) => entry.milestoneId),
          supplied: suppliedMilestones.map((entry) => entry.milestoneId),
        },
      );
    if (milestoneWindow) {
      const key = keyOf("milestones");
      const history = historyOf(key);
      const current = currentOf(history);
      if (current === undefined) {
        if (suppliedMilestones.length > 0) {
          if (journalForked) {
            windowPlan.push(forkItem(null));
          } else {
            assertMilestonesAbsent();
            windowPlan.push({ kind: "outstanding", issueRef: null, keyPart: "milestones", position: 0, attempt: 1 });
          }
        }
      } else {
        const row = current.row;
        const recorded = recordedSourceMilestones(row);
        const same = sameMilestoneSet(recorded, suppliedMilestones);
        if (row.state === "unconfirmed" || row.state === "conflict") {
          windowPlan.push({
            kind: "left-behind",
            issueRef: null,
            operationId: row.operationId,
            state: row.state,
            batchId: row.batchId,
          });
        } else if (row.state === "confirmed") {
          if (!same) throw milestoneConflict(key, current, recorded);
          windowPlan.push({ kind: "replayed", issueRef: null, operationId: row.operationId, batchId: row.batchId });
        } else if (row.state === "abandoned") {
          if (suppliedMilestones.length === 0) {
            if (!same) throw milestoneConflict(key, current, recorded);
            windowPlan.push({ kind: "replayed", issueRef: null, operationId: row.operationId, batchId: row.batchId });
          } else if (journalForked) {
            windowPlan.push(forkItem(row));
          } else {
            assertMilestonesAbsent();
            windowPlan.push({
              kind: "outstanding",
              issueRef: null,
              keyPart: "milestones",
              position: 0,
              attempt: nextAttemptOf(history),
            });
          }
        } else if (!same) {
          if (journalForked) {
            windowPlan.push(forkItem(row));
          } else {
            assertMilestonesAbsent();
            windowPlan.push({
              kind: "content-changed",
              issueRef: null,
              keyPart: "milestones",
              position: 0,
              attempt: nextAttemptOf(history),
              previousOperationId: row.operationId,
            });
          }
        } else if (frozenUnderObservation(row.batchId)) {
          windowPlan.push({ kind: "replayed", issueRef: null, operationId: row.operationId, batchId: row.batchId });
        } else if (journalForked) {
          windowPlan.push(forkItem(row));
        } else {
          const frozen = storedRequest(intentRow(db, row.operationId)).request;
          if (sameHeads(frozen.expectedHeads, head)) {
            windowPlan.push(reboundOrReplayed(null, row.operationId, row.batchId));
          } else if (head.length === 1) {
            assertMilestonesAbsent();
            windowPlan.push({
              kind: "rebased",
              issueRef: null,
              keyPart: "milestones",
              position: 0,
              attempt: nextAttemptOf(history),
              previousOperationId: row.operationId,
            });
          } else {
            windowPlan.push(forkItem(row));
          }
        }
      }
    }

    if (windowPlan.length === 0) {
      throw new StoreError(
        "remote.input-invalid",
        `--from ${String(index)} selects no issue and this manifest carries no milestone set, so this admission carries ` +
          "nothing. Inspect the manifest; nothing was admitted.",
      );
    }

    const recordedBatch = (): Readonly<{ batchId: string; attemptId: string }> => {
      const batch = db
        .prepare(
          "select batch_id, attempt_id from remote_outbox_batches where kind = 'migration' and generation = ? " +
            "and from_index = ? and origin_json = ? order by admitted_at desc, batch_id desc limit 1",
        )
        .get(generation, index, originJson) as { batch_id?: unknown; attempt_id?: unknown } | undefined;
      if (batch === undefined || typeof batch.batch_id !== "string" || typeof batch.attempt_id !== "string") {
        throw new StoreError(
          "remote.dispatch-refused",
          "Every item of this window already holds a recorded outcome, and no batch record names them. Inspect each with " +
            "`mstar store collaboration remote outbox-show --harness <abs> --operation <uuid>`; nothing was admitted.",
          { migrationId: manifest.migrationId, from: index },
        );
      }
      return { batchId: batch.batch_id, attemptId: batch.attempt_id };
    };
    const attach = windowPlan.some(
      (plan) =>
        plan.kind === "outstanding" ||
        plan.kind === "content-changed" ||
        plan.kind === "rebased" ||
        plan.kind === "rebound",
    );
    let admitted: Readonly<{ batchId: string; attemptId: string }>;
    if (attach) {
      const batchId = randomUUID();
      const attemptId = randomUUID();
      const at = nowRfc3339();
      const members = windowPlan.filter(
        (plan) =>
          plan.kind === "outstanding" ||
          plan.kind === "content-changed" ||
          plan.kind === "rebased" ||
          plan.kind === "rebound",
      ).length;
      db.prepare(
        "insert into remote_outbox_batches(batch_id, attempt_id, kind, generation, origin_json, " +
          "observation_revision, as_of, item_count, from_index, admitted_at) " +
          "values (?, ?, 'migration', ?, ?, ?, ?, ?, ?, ?)",
      ).run(
        batchId,
        attemptId,
        generation,
        originJson,
        scope.observationRevision,
        scope.asOf ?? at,
        members,
        index,
        at,
      );
      admitted = { batchId, attemptId };
    } else {
      try {
        admitted = recordedBatch();
      } catch (error) {
        const onlyObservations = windowPlan.every(
          (plan) => plan.kind === "observed-binding" || plan.kind === "journal-fork",
        );
        if (!onlyObservations) throw error;
        admitted = { batchId: "", attemptId: "" };
      }
    }

    const at = nowRfc3339();
    const attachRow = db.prepare(
      "update remote_outbox set batch_id = ? where operation_id = ? and state = 'enqueued'",
    );
    const abandonRow = db.prepare(
      "update remote_outbox set state = 'abandoned', abandon_reason = ?, updated_at = ? " +
        "where operation_id = ? and state = 'enqueued'",
    );
    const abandon = (operationId: string, reason: string): void => {
      const changed = abandonRow.run(reason, at, operationId) as { changes?: number };
      if (changed.changes !== 1) {
        throw new StoreError(
          "remote.dispatch-refused",
          `Operation ${operationId} changed state while this window replaced it; nothing was admitted.`,
          { operationId },
        );
      }
    };
    const items: RemoteBatchAdmissionItem[] = [];
    const leftBehind: RemoteBatchLeftBehindItem[] = [];
    for (const plan of windowPlan) {
      if (plan.kind === "left-behind") {
        leftBehind.push({
          operationId: plan.operationId,
          issueRef: plan.issueRef,
          state: plan.state,
          attemptId: intentRow(db, plan.operationId).attemptId,
        });
        continue;
      }
      if (plan.kind === "replayed") {
        const row = intentRow(db, plan.operationId);
        items.push({
          operationId: plan.operationId,
          issueRef: plan.issueRef,
          state: "replayed",
          intentState: row.state,
          attemptId: row.attemptId,
        });
        continue;
      }
      if (plan.kind === "observed-binding") {
        db.prepare(
          "update remote_outbox set state = 'abandoned', abandon_reason = 'observed-binding', updated_at = ? " +
            "where generation = ? and migration_key = ? and state = 'enqueued'",
        ).run(at, generation, plan.migrationKey);
        const stillUnsent = plan.previousState === null || plan.previousState === "enqueued";
        items.push({
          operationId: plan.previousOperationId,
          issueRef: plan.issueRef,
          state: "observed-binding",
          intentState: stillUnsent ? "abandoned" : plan.previousState!,
          attemptId: stillUnsent ? null : plan.previousAttemptId,
          alreadyPresent: true,
          ownerProven: plan.ownerProven,
          ...(plan.owner === undefined ? {} : { owner: plan.owner }),
        });
        continue;
      }
      if (plan.kind === "journal-fork") {
        items.push({
          operationId: plan.existing?.operationId ?? null,
          issueRef: null,
          state: "journal-fork",
          intentState: plan.existing?.state ?? "enqueued",
          attemptId: plan.existing?.attemptId ?? null,
          heads: plan.heads,
        });
        continue;
      }
      if (plan.kind === "rebound") {
        const changed = attachRow.run(admitted.batchId, plan.operationId) as { changes?: number };
        if (changed.changes !== 1) {
          throw new StoreError(
            "remote.dispatch-refused",
            `Operation ${plan.operationId} changed state while this window rebound it; nothing was admitted.`,
            { operationId: plan.operationId },
          );
        }
        items.push({
          operationId: plan.operationId,
          issueRef: plan.issueRef,
          state: "rebound",
          intentState: "enqueued",
          attemptId: null,
        });
        continue;
      }
      if (plan.kind === "content-changed") abandon(plan.previousOperationId, "content-changed");
      if (plan.kind === "rebased") abandon(plan.previousOperationId, "journal-head-moved");
      const operationId = derivedOperationUuid(
        `migrate:${manifest.migrationId}:${plan.keyPart}:${String(plan.attempt)}`,
      );
      const origin: RemoteWriteOrigin = {
        verb: "remote-migrate",
        request: {
          migrationId: manifest.migrationId,
          issueRef: plan.issueRef,
          attempt: plan.attempt,
          manifestDigest,
          ...(plan.issueRef === null ? { sourceMilestones: suppliedMilestones } : {}),
        },
      };
      const candidate = candidateEvent(operationId, plan.issueRef, plan.position);
      const freezePlan = freezePlanOf(
        scope.binding,
        candidate.event,
        candidate.target,
        candidate.expectedHeads,
        guard,
        origin,
        keyOf(plan.keyPart),
      );
      const intent = freezeIntentOn(handle, freezePlan);
      const attached = attachRow.run(admitted.batchId, intent.operationId) as { changes?: number };
      if (attached.changes !== 1) {
        throw new StoreError(
          "remote.dispatch-refused",
          `Operation ${intent.operationId} changed state while its batch was admitted; nothing was admitted.`,
          { operationId: intent.operationId },
        );
      }
      items.push({
        operationId: intent.operationId,
        issueRef: plan.issueRef,
        state:
          plan.kind === "content-changed" ? "content-changed" : plan.kind === "rebased" ? "rebased" : "outstanding",
        intentState: "enqueued",
        attemptId: null,
      });
    }

    const prior = new Set<string>();
    for (const row of recordedRows) if (row.batchId !== null && row.batchId !== admitted.batchId) prior.add(row.batchId);
    const supersede = db.prepare(
      "update remote_outbox_batches set state = 'superseded' where batch_id = ? and state = 'admitted'",
    );
    for (const batchId of prior) {
      const enqueued = db
        .prepare("select 1 as found from remote_outbox where batch_id = ? and state = 'enqueued' limit 1")
        .get(batchId);
      if (enqueued === undefined) supersede.run(batchId);
    }

    return {
      kind: "admitted",
      batchId: admitted.batchId,
      attemptId: admitted.attemptId,
      from: index,
      total: manifest.issues.length,
      items,
      leftBehind,
    } satisfies RemoteBatchAdmission;
  });
}

/**
 * `migrate-dispatch` / `dispatchRemoteBatch`: dispatch ONE enqueued item of an admitted batch,
 * atomically marking only that item `unconfirmed` under its own attempt id. The rest of the window
 * stays `enqueued`, so a crash loses at most the one item whose permit the host already holds; the
 * host appends every item it dispatched and submits one `migrate-receipt` after the last append.
 * Each dispatch and each replay re-proves the admission observation (revision, window and current
 * access) before it returns anything, and a refusal changes no row.
 */
export async function dispatchRemoteBatch(
  context: StoreContext,
  target: RemoteBatchDispatchTarget,
): Promise<RemoteBatchDispatch> {
  const byOperation = "operationId" in target;
  const operationId = byOperation ? linearId(target.operationId, "operationId") : null;
  const requestedBatch = byOperation ? null : linearId(target.batchId, "batchId");
  const selection = remoteSelection(resolveCollaborationLocation(context));
  if (selection.phase !== "active") {
    throw new StoreError(
      "remote.dispatch-refused",
      `The checked selector generation ${String(selection.generation)} is draining, so no batch dispatch is admitted. ` +
        "Reconcile the outstanding intents under the previous binding and complete the reviewed transition; nothing was sent.",
    );
  }
  const binding = readCollaborationBinding(context);
  if (binding === null || binding.version !== 3 || binding.state !== "active") {
    throw new StoreError(
      "collaboration.stale-binding",
      "This checkout holds no finalized remote binding, so no batch of it can be dispatched. Run the reviewed remote " +
        "bind first; nothing was sent.",
    );
  }
  return withRemoteCacheWrite(context, (handle) => {
    const db = handle.db;
    let batchId: string;
    let addressed: OutboxIntentRow | null;
    if (operationId !== null) {
      addressed = intentRow(db, operationId);
      const owner = batchIdOf(db, operationId, handle.authority.schemaVersion);
      if (owner === null) {
        throw new StoreError(
          "remote.dispatch-refused",
          `Operation ${operationId} is not an item of a migration batch; dispatch it through ` +
            "`mstar store collaboration remote outbox-dispatch --operation <uuid>`. Nothing was sent.",
          { operationId, reason: "not-a-batch-item" },
        );
      }
      batchId = owner;
    } else {
      batchId = requestedBatch!;
      addressed = null;
    }
    const batch = db
      .prepare(
        "select batch_id, attempt_id, generation, observation_revision, as_of " +
          "from remote_outbox_batches where batch_id = ? and kind = 'migration'",
      )
      .get(batchId) as Record<string, unknown> | undefined;
    if (
      batch === undefined ||
      typeof batch.attempt_id !== "string" ||
      typeof batch.generation !== "number" ||
      typeof batch.observation_revision !== "number"
    ) {
      throw new StoreError(
        "remote.intent-not-found",
        `No migration batch ${batchId} is recorded in this cache; admit the window first and dispatch the batch id it ` +
          "returns. Nothing was sent.",
        { batchId },
      );
    }
    const generation = batch.generation;
    if (generation !== selection.generation) {
      throw new StoreError(
        "collaboration.stale-binding",
        `Batch ${batchId} belongs to generation ${String(generation)}, not the checked generation ` +
          `${String(selection.generation)}; a dispatch of another generation is never admitted. Nothing was sent.`,
        { batchId },
      );
    }
    const memberRows = () =>
      (db
        .prepare(
          "select operation_id, state, attempt_id from remote_outbox where batch_id = ? order by rowid",
        )
        .all(batchId) as Array<Record<string, unknown>>).map((row) => {
        const state = row.state;
        if (
          typeof row.operation_id !== "string" ||
          typeof state !== "string" ||
          !INTENT_STATES.includes(state as RemoteIntentState)
        ) {
          throw new StoreError(
            "collaboration.unreadable",
            `A recorded item of batch ${batchId} is unreadable, so no permit can be issued for it. Nothing was sent.`,
            { batchId },
          );
        }
        return {
          operationId: row.operation_id,
          state: state as RemoteIntentState,
          attemptId: typeof row.attempt_id === "string" ? row.attempt_id : null,
        };
      });
    const remainingCount = () =>
      (db
        .prepare("select count(*) as n from remote_outbox where batch_id = ? and state = 'enqueued'")
        .get(batchId) as { n?: unknown }).n as number;
    const emptyState = (): RemoteBatchDispatch => ({
      kind: "state",
      batchId,
      operationId: null,
      attemptId: null,
      state: null,
      requestHash: null,
      remaining: 0,
    });
    if (addressed === null) {
      const next = db
        .prepare(
          "select operation_id from remote_outbox where batch_id = ? and state = 'enqueued' " +
            "order by rowid limit 1",
        )
        .get(batchId) as { operation_id?: unknown } | undefined;
      if (typeof next?.operation_id !== "string") return emptyState();
      addressed = intentRow(db, next.operation_id);
    }
    const item = addressed;
    const ownedBatch = batchIdOf(db, item.operationId, handle.authority.schemaVersion);
    if (ownedBatch !== batchId) {
      throw new StoreError(
        "remote.dispatch-refused",
        `Batch ${batchId} does not contain operation ${item.operationId} (its batch is ${String(ownedBatch)}); ` +
          "a non-member dispatch is never admitted. Nothing was sent.",
        { batchId, operationId: item.operationId, reason: "not-a-member" },
      );
    }
    if (item.state !== "enqueued") {
      return {
        kind: "state",
        batchId,
          operationId: item.operationId,
        attemptId: item.attemptId,
        state: item.state,
        requestHash: item.requestHash,
        remaining: remainingCount(),
      } satisfies RemoteBatchDispatch;
    }
    const stored = storedRequest(item);
    assertFrozenBinding(db, stored.request.binding, item.operationId, handle.authority.schemaVersion);
    const asOf = typeof batch.as_of === "string" ? batch.as_of : null;
    const observation = {
      generation,
      revision: batch.observation_revision,
      asOf,
    };
    const expiresAtMs = asOf === null ? Number.NaN : Date.parse(asOf) + REMOTE_SCOPE_TTL_MS;
    const expiresAt = Number.isFinite(expiresAtMs) ? new Date(expiresAtMs).toISOString() : null;
    const assertWindow = (): void => {
      const current = observationRevisionOf(db, generation);
      if (current !== observation.revision) {
        throw new StoreError(
          "collaboration.observation-stale",
          `The repository observation moved since batch ${batchId} was admitted (revision ` +
            `${String(observation.revision)} at admission, ${String(current)} now), so its items can no longer be ` +
            "dispatched. Observe the whole scope again and re-admit the window; no permit was issued and nothing changed.",
          { batchId, observation, currentRevision: current },
        );
      }
      if (expiresAt === null || Date.now() > Date.parse(expiresAt)) {
        throw new StoreError(
          "remote.dispatch-refused",
          `The permit window of batch ${batchId} closed at ${expiresAt ?? "an unrecorded time"}: the observation that ` +
            "authorized it began its provider traversal at " +
            `${asOf ?? "an unrecorded time"}, outside the ${String(REMOTE_SCOPE_TTL_MS / 1000)}-second freshness ` +
            "window. No permit is issued and nothing changed; record the observed outcomes of the items you dispatched " +
            "(a provably unsent one takes a `not-sent` receipt), abandon them, then re-observe and re-admit the window.",
          {
            reason: "permit-expired",
            batchId,
            observation,
            expiresAt,
            items: memberRows().filter((member) => member.state === "unconfirmed"),
          },
        );
      }
      const writerId = (() => {
        const scope = scopeRow(db, generation, handle.authority.schemaVersion);
        return typeof scope?.writer_id === "string" ? scope.writer_id : null;
      })();
      if (
        readPermission(db, generation, handle.authority.schemaVersion) !== "full" ||
        stored.request.binding.writerId === null ||
        writerId !== stored.request.binding.writerId
      ) {
        throw new StoreError(
          "remote.revoked",
          `This checkout's access to the repository binding is revoked or no longer current, so batch ${batchId} ` +
            `cannot be dispatched. Reverify the scope and resubmit an observation; no permit was issued and nothing changed.`,
          { batchId, operationId: item.operationId, reason: "access-revoked" },
        );
      }
    };
    const permitAnswer = (attemptId: string): RemoteBatchDispatch => ({
      kind: "permit",
      version: 1,
      batchId,
      operationId: item.operationId,
      attemptId,
      binding: stored.request.binding,
      observation,
      expiresAt: expiresAt!,
      requestHash: item.requestHash,
      frozenRequest: stored.request,
      remaining: remainingCount(),
    });
    assertWindow();
    const attemptId = randomUUID();
    const changed = db
      .prepare(
        "update remote_outbox set state = 'unconfirmed', attempt_id = ?, updated_at = ? " +
          "where operation_id = ? and state = 'enqueued'",
      )
      .run(attemptId, nowRfc3339(), item.operationId) as { changes?: number };
    if (changed.changes !== 1) {
      throw new StoreError(
        "remote.dispatch-refused",
        `Operation ${item.operationId} changed state while its permit was issued; no permit was returned and nothing ` +
          "changed.",
        { batchId, operationId: item.operationId },
      );
    }
    return permitAnswer(attemptId);
  });
}

type BatchReceiptDocument = Readonly<{
  batchId: string;
  attemptId: string;
  receipts: readonly RemoteReceiptEnvelope[];
}>;

function batchReceiptDocument(raw: unknown): BatchReceiptDocument {
  const body = record(raw, "receipt");
  allowOnly(body, "receipt", ["version", "batchId", "attemptId", "receipts"]);
  if (body.version !== 1) invalid("receipt.version", "must be 1");
  const batchId = linearId(body.batchId, "receipt.batchId");
  const attemptId = linearId(body.attemptId, "receipt.attemptId");
  const entries = list(body.receipts, "receipt.receipts");
  if (entries.length === 0) invalid("receipt.receipts", "must carry at least one per-item receipt");
  return {
    batchId,
    attemptId,
    receipts: entries.map((entry, index) => {
      try {
        return receiptEnvelope(entry, "receipt");
      } catch (error) {
        if (!(error instanceof StoreError)) throw error;
        const detail = error.message.replace(/^\[[^\]]+\]\s*/, "");
        throw new StoreError("remote.input-invalid", `receipt.receipts[${String(index)}]: ${detail}`, error.details);
      }
    }),
  };
}

/**
 * `migrate-receipt` / `recordRemoteBatchReceipt`: settle every per-item outcome of one admitted batch
 * in ONE transaction. Membership is proved against the batch record, each item keeps the exact
 * single-item settlement rules, and the observation base is invalidated at most once for the whole
 * batch. A partial receipt is legal: unsettled items stay recoverable through the outbox verbs.
 */
export async function recordRemoteBatchReceipt(context: StoreContext, raw: unknown): Promise<RemoteBatchReceiptResult> {
  const document = batchReceiptDocument(raw);
  return withRemoteCacheRecoveryWrite(context, (handle) => {
    const db = handle.db;
    const batch = db
      .prepare("select batch_id, attempt_id, generation from remote_outbox_batches where batch_id = ?")
      .get(document.batchId) as
      | { batch_id?: unknown; attempt_id?: unknown; generation?: unknown }
      | undefined;
    if (batch === undefined) {
      throw new StoreError(
        "remote.intent-not-found",
        `No batch ${document.batchId} is recorded in this cache, so this receipt addresses nothing. List the pending ` +
          "intents with `mstar store collaboration remote outbox-pending --harness <abs>`; nothing was changed.",
        { batchId: document.batchId },
      );
    }
    if (batch.attempt_id !== document.attemptId) {
      throw new StoreError(
        "remote.input-invalid",
        `The receipt names batch attempt ${document.attemptId}, but batch ${document.batchId} holds attempt ` +
          `${String(batch.attempt_id)}; a receipt answers the admission permit it was issued for. Nothing was changed.`,
      );
    }
    const lane = admittedLane(context);
    const items: RemoteBatchReceiptItem[] = [];
    let invalidated = false;
    let conflicted = false;
    for (const envelope of document.receipts) {
      const member = db
        .prepare("select batch_id from remote_outbox where operation_id = ?")
        .get(envelope.operationId) as { batch_id?: unknown } | undefined;
      if (member === undefined) {
        throw new StoreError(
          "remote.intent-not-found",
          `Operation ${envelope.operationId} is not recorded in this cache, so it cannot settle a batch receipt. Nothing ` +
            "was changed.",
          { operationId: envelope.operationId },
        );
      }
      if (member.batch_id !== document.batchId) {
        throw new StoreError(
          "remote.input-invalid",
          `Operation ${envelope.operationId} does not belong to batch ${document.batchId}; a batch receipt settles only ` +
            "the items that admission froze. Nothing was changed.",
          {
            operationId: envelope.operationId,
            batchId: document.batchId,
            reason: "not-a-member",
          },
        );
      }
      const settled = settleReceiptOn(db, envelope, "receipt", lane, handle.authority.schemaVersion);
      if (settled.invalidate !== null) invalidated = true;
      if (settled.invalidate === "conflict") conflicted = true;
      items.push({
        operationId: envelope.operationId,
        issueRef: settled.issueRef,
        state: settled.read.state,
        recordId: envelope.outcome.kind === "confirmed" ? envelope.outcome.recordId : null,
      });
    }
    if (invalidated) {
      invalidateConfirmedBase(
        db,
        Number(batch.generation),
        conflicted ? "remote.effect-conflict" : "remote.effect-confirmed",
      );
    }
    return {
      batchId: document.batchId,
      items,
      baseInvalidated: invalidated,
    } satisfies RemoteBatchReceiptResult;
  }, { settleOutbox: true });
}

function intentRead(
  db: StoreDb,
  row: OutboxIntentRow,
  stored: StoredRequest,
  disclosure: "full" | "metadata",
): RemoteIntentRead {
  const full = disclosure === "full";
  return {
    version: 1,
    operationId: row.operationId,

    generation: row.generation,
    state: row.state,
    attemptId: row.attemptId,
    requestHash: row.requestHash,
    binding: stored.request.binding,
    disclosure,
    confirmed: full ? confirmedEffectOf(db, row.operationId) : null,
    event: full ? stored.request.event : null,
    settled: null,
    target: full ? stored.request.target : null,
    expectedHeads: full ? stored.request.expectedHeads : [],
    executionKey: full ? (stored.request.executionKey ?? null) : null,
    origin: full ? stored.origin : null,
    result: full ? stored.result : null,
    operator: full ? stored.operator : null,
    reason: full ? stored.reason : null,
    resolves: row.resolves,
    resolvedBy: row.resolvedBy,
    abandonReason: full ? row.abandonReason : null,
    receipts: full ? receiptRows(db, row.operationId) : [],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function claimIntentRead(
  db: StoreDb,
  row: OutboxIntentRow,
  claim: SettledClaim,
  disclosure: "full" | "metadata",
): RemoteIntentRead {
  const full = disclosure === "full";
  return {
    version: 1,
    operationId: row.operationId,

    generation: row.generation,
    state: row.state,
    attemptId: row.attemptId,
    requestHash: row.requestHash,
    binding: claim.binding,
    disclosure,
    confirmed: null,
    event: null,
    settled: full ? { kind: claim.kind, issueRef: claim.issueRef } : null,
    target: full ? claim.target : null,
    expectedHeads: [],
    executionKey: full ? claim.executionKey : null,
    origin: full ? claim.origin : null,
    result: full ? { noChange: claim.answer } : null,
    operator: null,
    reason: null,
    resolves: row.resolves,
    resolvedBy: row.resolvedBy,
    abandonReason: full ? row.abandonReason : null,
    receipts: full ? receiptRows(db, row.operationId) : [],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function readPermission(db: StoreDb, generation: number, schemaVersion: number): "full" | "metadata" {
  const scope = scopeRow(db, generation, schemaVersion);
  if (
    scope === undefined ||
    typeof scope.verification_json !== "string" ||
    outcomeLabel(scope.verification_json) !== "verified"
  ) {
    return "metadata";
  }
  const verifiedAt = typeof scope.verified_at === "string" ? scope.verified_at : "";
  return Math.abs(Date.now() - Date.parse(verifiedAt)) > REMOTE_SCOPE_TTL_MS ? "metadata" : "full";
}

/**
 * note: `outbox-show`: one intent under the binding it was frozen under, including a draining
 * generation's pinned previous binding, never a send permit. Frozen content is disclosed only
 * while the project's current read permission holds AND the admitted pair still authorizes this
 * row: the sample read once here is the pair the cache open admits.
 */
export async function readRemoteIntent(context: StoreContext, operationId: string): Promise<RemoteIntentRead> {
  const target = linearId(operationId, "operationId");
  const lane = admittedLane(context);
  await remoteIntentSampleGapForTest?.();
  const handle = await openRemoteCacheRecovery(context, "read", { location: lane.location, binding: lane.binding }, {
    previousDuringDraining: true,
    settleOutbox: true,
  });
  try {
    const row = intentRow(handle.db, target);
    const claim = settledClaim(row);
    const stored = claim === null ? storedRequest(row) : null;
    const frozenBinding = claim === null ? stored!.request.binding : claim.binding;
    assertFrozenBinding(handle.db, frozenBinding, target, handle.authority.schemaVersion);
    const admitted =
      row.generation === lane.generation &&
      frozenBinding.selectorCommit === lane.selectorCommit &&
      laneStillRecorded(context, lane) &&
      laneStillPublished(context, lane);
    const disclosure = admitted ? readPermission(handle.db, row.generation, handle.authority.schemaVersion) : "metadata";
    return claim === null
      ? intentRead(handle.db, row, stored!, disclosure)
      : claimIntentRead(handle.db, row, claim, disclosure);
  } finally {
    handle.close();
  }
}

function scopeRow(db: StoreDb, generation: number, schemaVersion: number): Record<string, unknown> | undefined {
  const columns = schemaVersion < 13
    ? "b.selector_commit, b.provider, b.workspace_id, b.team_id, b.provider_project_id, b.journal_issue_id, " +
      "b.writer_id, b.verified_at, b.verification_json, o.revision, o.as_of, o.completeness, o.snapshot_json"
    : "b.selector_commit, b.provider, b.workspace_id, b.team_id, b.provider_project_id, " +
      "b.github_owner, b.github_repo, b.github_repository_id, b.journal_issue_id, " +
      "b.writer_id, b.audience_policy, b.verified_at, b.verification_json, o.revision, o.as_of, o.completeness, o.snapshot_json";
  return (db
    .prepare(
      `select ${columns} from remote_bindings b left join remote_observations o ` +
        "on o.generation = b.generation " +
        "where b.generation = ?",
    )
    .get(generation)) as Record<string, unknown> | undefined;
}

function observedHeads(snapshot: RemoteSnapshot, event: RemoteEvent, target: string | null): readonly string[] {
  if (event.change.kind === "repository-replace") return snapshot.project.head ?? [];
  const native = snapshot.issues.find((issue) => issue.identity.issueId === target);
  if (native === undefined || native.mstar === null) return [];
  return native.mstar.head;
}

function recordedFork(db: StoreDb, conflicted: string): Extract<RemoteReceiptOutcome, { kind: "conflict" }> {
  const row = intentRow(db, conflicted);
  const stored = storedRequest(row);
  const conflicts = receiptRows(db, conflicted).filter(
    (receipt): receipt is RemoteReceiptRecord & { outcome: Extract<RemoteReceiptOutcome, { kind: "conflict" }> } =>
      receipt.outcome.kind === "conflict",
  );
  const recorded = conflicts.at(-1);
  if (recorded === undefined) {
    throw new StoreError(
      "remote.operation-conflict",
      `Operation ${conflicted} holds no recorded fork evidence, so no reviewed resolution can cite the heads it ` +
        `replaces. Reconcile the fork first; nothing was sent or enqueued.`,
      { operationId: conflicted },
    );
  }
  assertConflictEvidence(recorded.outcome, stored, conflicted);
  return recorded.outcome;
}

function observationRevisionOf(db: StoreDb, generation: number): number {
  const row = db
    .prepare("select revision from remote_observations where generation = ?")
    .get(generation) as { revision?: unknown } | undefined;
  return typeof row?.revision === "number" && Number.isSafeInteger(row.revision) ? row.revision : 0;
}

function conflictEvidenceRecordedAt(db: StoreDb, conflicted: string): string | null {
  const row = db
    .prepare(
      "select recorded_at from remote_outbox_receipts where operation_id = ? and outcome = 'conflict' " +
        "order by recorded_at desc, receipt_hash desc limit 1",
    )
    .get(conflicted) as { recorded_at?: unknown } | undefined;
  return typeof row?.recorded_at === "string" ? row.recorded_at : null;
}

function forkObservationOf(raw: unknown, operationId?: string): ForkObservation {
  // A malformed or absent host observation is repaired by supplying a correct one, so the
  // refusal carries the operation and the reviewed intent fact; the recipe then publishes the
  // dispatch step WITH --input instead of a dataless retry.
  // see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch)
  const refuse = (detail: string, details: Record<string, unknown> = {}): never => {
    throw new StoreError(
      "remote.dispatch-refused",
      `The fork observation ${detail}; a reviewed resolution needs a complete host-attested traversal that began ` +
        `after the conflict evidence. Nothing was sent.`,
      { ...(operationId === undefined ? {} : { operationId }), reviewed_resolution: true, input_required: true, ...details },
    );
  };
  if (!isRecord(raw)) return refuse("is missing or not an object");
  if (raw.version !== 1) return refuse("names an unsupported version");
  if (typeof raw.selectorCommit !== "string" || !GIT_OBJECT_ID.test(raw.selectorCommit)) {
    return refuse("does not name a selector commit");
  }
  if (typeof raw.generation !== "number" || !Number.isSafeInteger(raw.generation) || raw.generation <= 0) {
    return refuse("does not name a generation");
  }
  if (typeof raw.conflictOperationId !== "string" || !LINEAR_ID.test(raw.conflictOperationId)) {
    return refuse("does not name the conflicted operation");
  }
  if (typeof raw.asOf !== "string" || !RCF3339.test(raw.asOf) || !Number.isFinite(Date.parse(raw.asOf))) {
    return refuse("carries no provider traversal start (asOf)");
  }
  if (raw.coverage !== "complete") return refuse("is not a complete traversal");
  if (!Array.isArray(raw.heads) || raw.heads.length === 0) return refuse("names no fork head");
  const heads = raw.heads.map((entry, index) => {
    if (!isRecord(entry)) return refuse(`has an unreadable head at index ${String(index)}`);
    if (typeof entry.recordId !== "string" || (!LINEAR_ID.test(entry.recordId) && !isGitHubId(entry.recordId))) {
      return refuse(`has no provider record id at index ${String(index)}`);
    }
    if (typeof entry.issueRef !== "string" || !ISSUE_REF_PATTERN.test(entry.issueRef)) {
      return refuse(`has no portable issue reference at index ${String(index)}`);
    }
    if (typeof entry.head !== "string" || !SHA256.test(entry.head)) {
      return refuse(`has no canonical content digest at index ${String(index)}`);
    }
    return { recordId: entry.recordId, issueRef: entry.issueRef, head: entry.head };
  });
  if (new Set(heads.map((entry) => entry.recordId)).size !== heads.length) {
    return refuse("names one immutable record id for two heads");
  }
  const digests = heads.map((entry) => entry.head);
  if (new Set(digests).size !== digests.length) return refuse("repeats one fork head");
  if (digests.some((digest, index) => index > 0 && digests[index - 1]! > digest)) return refuse("is not sorted by head");
  return {
    version: 1,
    selectorCommit: raw.selectorCommit,
    generation: raw.generation,
    conflictOperationId: raw.conflictOperationId,
    asOf: raw.asOf,
    coverage: "complete",
    heads,
  };
}

function assertDispatchBase(
  db: StoreDb,
  row: OutboxIntentRow,
  stored: StoredRequest,
  observation: ForkObservation | null,
  schemaVersion: number,
): void {
  const scope = scopeRow(db, row.generation, schemaVersion);
  const refuse = (detail: string, facts: Record<string, unknown> = {}): never => {
    throw new StoreError(
      "remote.dispatch-refused",
      `${detail} Operation ${row.operationId} is not dispatched; re-observe the scope and prepare a fresh base, or ` +
        `abandon the intent while it is provably unsent.`,
      { operationId: row.operationId, reviewed_resolution: row.resolves !== null, ...facts },
    );
  };
  const event = stored.request.event;
  const target = stored.request.target;
  const expected = stored.request.expectedHeads;
  if (!sameHeads(expected, event.parents)) {
    return refuse(`The frozen base and the frozen parents of ${row.operationId} disagree.`, { base_unrecoverable: true });
  }
  if (row.resolves !== null) {
    let recorded: Extract<RemoteReceiptOutcome, { kind: "conflict" }>;
    try {
      recorded = recordedFork(db, row.resolves);
    } catch {
      return refuse(`The resolution of ${row.resolves} has no readable fork evidence to prove its base against.`, { base_unrecoverable: true });
    }
    if (!sameHeads(recorded.observedHeads, event.parents)) {
      return refuse(`The resolution's parents are not the fork heads ${row.resolves} recorded.`, { base_unrecoverable: true });
    }
    if (observation === null) {
      return refuse(
        `The reviewed resolution of ${row.resolves} carries no ForkObservation; a complete traversal that began ` +
          `after the conflict evidence is the only proof of its base.`,
        { input_required: true },
      );
    }
    assertForkObservation(db, row, stored, observation, recorded);
    return;
  }
  let snapshot: RemoteSnapshot | null = null;
  if (scope !== undefined && typeof scope.snapshot_json === "string") {
    try {
      snapshot = JSON.parse(scope.snapshot_json) as RemoteSnapshot;
    } catch {
      return refuse(`The stored observation of the repository binding is unreadable.`, { requires_fresh_observation: true });
    }
  }
  if (snapshot === null || scope?.completeness !== "complete") {
    return refuse(`The current observation of the repository binding is not complete, so no base can be proven for it.`, { requires_fresh_observation: true });
  }
  if (event.change.kind === "issue-create") {
    const created = event.change.issueRef;
    if (snapshot.issues.some((issue) => issue.mstar !== null && issue.mstar.issueRef === created)) {
      return refuse(`The reference of the create is already bound in the observed project, so it would duplicate a record.`, { base_unrecoverable: true });
    }
    if (expected.length !== 0) return refuse("A create starts from an empty base.", { base_unrecoverable: true });
    return;
  }
  if (event.change.kind === "issue-adopt") {
    const native = snapshot.issues.find((issue) => issue.identity.issueId === target);
    if (native === undefined) return refuse(`Provider issue ${String(target)} is not observed in the repository binding.`, { base_unrecoverable: true });
    if (native.mstar !== null) return refuse(`Provider issue ${String(target)} already carries the MStar marker ${native.mstar.issueRef}.`, { base_unrecoverable: true });
    if (expected.length !== 0) return refuse("An adoption starts from an empty base.", { base_unrecoverable: true });
    return;
  }
  if (!sameHeads(observedHeads(snapshot, event, target), expected)) {
    return refuse(
      `The observed head of the addressed record is not the frozen base of ${row.operationId}; the provider base moved ` +
        `since the intent was prepared.`,
      { base_unrecoverable: true },
    );
  }
}

function assertForkObservation(
  db: StoreDb,
  row: OutboxIntentRow,
  stored: StoredRequest,
  observation: ForkObservation,
  recorded: Extract<RemoteReceiptOutcome, { kind: "conflict" }>,
): void {
  const refuse = (detail: string, details: Record<string, unknown> = {}): never => {
    throw new StoreError(
      "remote.dispatch-refused",
      `${detail} The reviewed resolution ${row.operationId} is not dispatched and no send permit was issued.`,
      // This helper only runs for a reviewed resolution whose failure is repaired by supplying a
      // correct host observation, so both facts are constant here; a base_unrecoverable detail
      // still overrides the repair. see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch)
      { operationId: row.operationId, reviewed_resolution: true, input_required: true, ...details },
    );
  };
  const binding = stored.request.binding;
  if (
    observation.selectorCommit !== binding.selectorCommit ||
    observation.generation !== row.generation ||
    observation.conflictOperationId !== row.resolves
  ) {
    return refuse(
      `The fork observation of ${row.operationId} does not name its binding, generation, project and conflict; evidence of ` +
        `another scope proves nothing.`,
      { observedConflict: observation.conflictOperationId, conflict: row.resolves },
    );
  }
  const fork = recorded.observedHeads;
  const heads = observation.heads.map((entry) => entry.head);
  if (!sameHeads(heads, fork)) {
    return refuse(
      `The fork observation of ${row.operationId} does not carry exactly the fork heads ${String(row.resolves)} recorded; ` +
        `a changed provider base is never permission to send a resolution.`,
      { observedHeads: heads, fork },
    );
  }
  const bound = new Map(
    recorded.observedRecords.map((entry) => [
      entry.recordId,
      {
        head: remoteEventHead(entry.event),
        issueRef: entry.event.change.kind === "repository-replace" ? null : entry.event.change.issueRef,
      },
    ]),
  );
  for (const entry of observation.heads) {
    const record = bound.get(entry.recordId);
    if (record === undefined || record.head !== entry.head) {
      return refuse(
        `The fork observation of ${row.operationId} names immutable record ${entry.recordId}, which the recorded fork ` +
          `does not bind to that digest; only the records ${String(row.resolves)} recorded prove its base.`,
        { recordId: entry.recordId },
      );
    }
    if (record.issueRef !== null && record.issueRef !== entry.issueRef) {
      return refuse(
        `The fork observation of ${row.operationId} names record ${entry.recordId} under portable issue ` +
          `${entry.issueRef}, not the recorded ${record.issueRef}; evidence of another issue proves nothing.`,
        { recordId: entry.recordId, observedIssueRef: entry.issueRef, issueRef: record.issueRef },
      );
    }
  }
  const conflictAt = conflictEvidenceRecordedAt(db, row.resolves!);
  if (conflictAt === null) {
    return refuse(`The conflict of ${row.operationId} carries no recorded evidence time to prove the observation is newer.`, { base_unrecoverable: true });
  }
  if (Date.parse(observation.asOf) <= Date.parse(conflictAt)) {
    return refuse(
      `The fork observation of ${row.operationId} began at ${observation.asOf}, at or before the conflict evidence ` +
        `(${conflictAt}); a traversal that may have started before the conflict proves nothing.`,
    );
  }
}

function assertScopeCurrent(
  scope: Record<string, unknown> | undefined,
  binding: RemoteIntentBinding,
  refuse: (detail: string, facts?: Record<string, unknown>) => never,
  traversal = true,
): void {
  if (scope === undefined) {
    return refuse(`The cache records no binding for the repository binding at generation ${String(binding.generation)}.`, { requires_fresh_observation: true });
  }
  const writerId = typeof scope.writer_id === "string" ? scope.writer_id : null;
  if (binding.writerId === null) {
    // see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch) — the frozen binding
    // names no writer at all, so no observation can supply one and only abandoning is lawful.
    return refuse(
      `The binding records no writer, so there is no sender this generation authorizes.`,
      { base_unrecoverable: true },
    );
  }
  if (writerId !== binding.writerId) {
    // The cached scope had its writer nulled by a denied observation; a fresh verified
    // observation restores it, so this cause is repairable by re-observing.
    // see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch)
    return refuse(
      `The binding records no verified writer equal to ${String(binding.writerId)}, so there is no sender ` +
        `this generation authorizes.`,
      { requires_fresh_observation: true },
    );
  }
  if (typeof scope.verification_json !== "string" || outcomeLabel(scope.verification_json) !== "verified") {
    return refuse(`The latest access check of the repository binding is not a verified scope.`, { requires_fresh_observation: true });
  }
  const verifiedAt = typeof scope.verified_at === "string" ? scope.verified_at : "";
  if (Math.abs(Date.now() - Date.parse(verifiedAt)) > REMOTE_SCOPE_TTL_MS) {
    return refuse(`The verified access check of the repository binding is no longer current.`, { requires_fresh_observation: true });
  }
  if (traversal && !traversalCurrent(scope.as_of)) {
    return refuse(
      `The stored observation of the repository binding began its provider traversal at ` +
        `${String(scope.as_of ?? "an unrecorded time")}, outside the ${String(REMOTE_SCOPE_TTL_MS / 1000)}-second freshness ` +
        `window, so its snapshot cannot prove the base even though the access check is current.`,
      { requires_fresh_observation: true },
    );
  }
}

function assertDispatchScope(
  scope: Record<string, unknown>,
  stored: StoredRequest,
  operationId: string,
  resolution: boolean,
): void {
  const refuse = (detail: string, facts: Record<string, unknown> = {}): never => {
    throw new StoreError(
      "remote.dispatch-refused",
      `${detail} Operation ${operationId} is not dispatched and no send permit was issued.`,
      { operationId, reviewed_resolution: resolution, ...facts },
    );
  };
  assertScopeCurrent(scope, stored.request.binding, refuse, !resolution);
  if (!resolution && typeof scope.snapshot_json !== "string") {
    return refuse(`No complete observation exists to prove the base for the repository binding.`, { requires_fresh_observation: true });
  }
}

function repairedForks(db: StoreDb, operationId: string): Set<string> {
  const forks = new Set<string>();
  const visited = new Set<string>();
  let cursor: string | null = operationId;
  while (cursor !== null && !visited.has(cursor)) {
    visited.add(cursor);
    const row = db
      .prepare("select resolves from remote_outbox where operation_id = ?")
      .get(cursor) as { resolves?: unknown } | undefined;
    cursor = typeof row?.resolves === "string" ? row.resolves : null;
    if (cursor !== null) forks.add(cursor);
  }
  return forks;
}

type ResolutionLink = Readonly<{ state: string; resolvedBy: string | null }>;

type ChainTail =
  | Readonly<{ kind: "settled"; repair: string }>
  | Readonly<{ kind: "actionable"; operationId: string; state: string }>
  | Readonly<{ kind: "damaged" }>;

function chainTail(chain: ReadonlyMap<string, ResolutionLink>, operationId: string): ChainTail {
  const visited = new Set<string>();
  let cursor: string | null = operationId;
  let parent = operationId;
  while (cursor !== null && !visited.has(cursor)) {
    visited.add(cursor);
    const link = chain.get(cursor);
    if (link === undefined) return { kind: "damaged" };
    if (link.state === "confirmed") return { kind: "settled", repair: cursor };
    if (link.state === "conflict") {
      if (link.resolvedBy === null) return { kind: "actionable", operationId: cursor, state: link.state };
      parent = cursor;
      cursor = link.resolvedBy;
      continue;
    }
    if (link.state === "abandoned") return { kind: "actionable", operationId: parent, state: "conflict" };
    return { kind: "actionable", operationId: cursor, state: link.state };
  }
  return { kind: "damaged" };
}

function settledRepair(chain: ReadonlyMap<string, ResolutionLink>, operationId: string): string | null {
  const tail = chainTail(chain, operationId);
  return tail.kind === "settled" ? tail.repair : null;
}

function repairContinued(
  db: StoreDb,
  binding: RemoteIntentBinding,
  repairHead: string,
  observed: string,
): boolean {
  if (observed === repairHead) return true;
  const rows = db
    .prepare(
      "select operation_id from remote_outbox where generation = ? and state = 'confirmed'",
    )
    .all(binding.generation) as Array<{ operation_id?: unknown }>;
  const lineage = new Map<string, RemoteEvent>();
  for (const row of rows) {
    if (typeof row.operation_id !== "string") continue;
    try {
      const event = storedRequest(intentRow(db, row.operation_id)).request.event;
      lineage.set(remoteEventHead(event), event);
    } catch {
      continue;
    }
  }
  const seen = new Set<string>();
  let frontier = [observed];
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const head of frontier) {
      if (seen.has(head)) continue;
      seen.add(head);
      const event = lineage.get(head);
      if (event === undefined) continue;
      for (const parent of event.parents) {
        if (parent === repairHead) return true;
        next.push(parent);
      }
    }
    frontier = next;
  }
  return false;
}

/**
 * note: Whether a recorded conflict reopens admission: its live `resolved_by` chain reaches a
 * confirmed terminal repair AND the observation carries that repair — or a confirmed descendant of
 * it — as its single current head. One rule for every change kind - an issue head is that issue's
 * event digests, a project head is the provider journal's head set - so no record kind gets a
 * weaker proof.
 *
 * The migration's own later window publishes a confirmed child of the repair, so the truthful tip
 * after a receipt is no longer the repair exactly; the confirmed-event chain proves that step
 * without accepting a stale branch. A provider journal that reports several heads after a repair is
 * the one shape this cannot express; it stays blocked, and a fresh `remote bind` is its recovery.
 */
export function conflictMerged(
  db: StoreDb,
  chain: ReadonlyMap<string, ResolutionLink>,
  operationId: string,
  snapshot: RemoteSnapshot | null,
): boolean {
  const terminal = settledRepair(chain, operationId);
  if (terminal === null || snapshot === null) return false;
  let repair: StoredRequest;
  try {
    repair = storedRequest(intentRow(db, terminal));
  } catch {
    return false;
  }
  const heads = observedHeads(snapshot, repair.request.event, repair.request.target);
  if (heads.length !== 1 || heads[0] === undefined) return false;
  return repairContinued(db, repair.request.binding, remoteEventHead(repair.request.event), heads[0]);
}

function storedSnapshot(db: StoreDb, generation: number, schemaVersion: number): RemoteSnapshot | null {
  const scope = scopeRow(db, generation, schemaVersion);
  if (scope === undefined || typeof scope.snapshot_json !== "string") return null;
  try {
    return JSON.parse(scope.snapshot_json) as RemoteSnapshot;
  } catch {
    return null;
  }
}

function outboxChain(db: StoreDb, generation: number): Map<string, ResolutionLink> {
  const rows = db
    .prepare("select operation_id, state, resolved_by from remote_outbox where generation = ?")
    .all(generation) as Array<{ operation_id?: unknown; state?: unknown; resolved_by?: unknown }>;
  const chain = new Map<string, ResolutionLink>();
  for (const entry of rows) {
    if (typeof entry.operation_id !== "string" || typeof entry.state !== "string") continue;
    chain.set(entry.operation_id, {
      state: entry.state,
      resolvedBy: typeof entry.resolved_by === "string" ? entry.resolved_by : null,
    });
  }
  return chain;
}

/**
 * `dispatchRemoteIntent` / `outbox-dispatch`: issue the ONE send permit for the oldest enqueued
 * intent of its binding, atomically marking it `unconfirmed` before returning it. The frozen
 * base is re-checked against the persisted current head; a lost permit response is never a
 * second permit, and an unresolved send, conflict or foreign older intent refuses first. A
 * reviewed resolution must carry the `ForkObservation` that proves its fork, and the permit
 * binds that observation's generation, traversal start and cache revision.
 */
export async function dispatchRemoteIntent(
  context: StoreContext,
  operationId: string,
  forkObservation?: unknown,
): Promise<RemoteDispatchResult> {
  const target = linearId(operationId, "operationId");
  const location = resolveCollaborationLocation(context);
  const selection = remoteSelection(location);
  if (selection.phase !== "active") {
    // The refusal still publishes the intent's own nature, read under the same handle the
    // dispatch would use; a draining selector admits the previous generation's rows for the
    // read, exactly as the other recovery writes do.
    // see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch)
    const drained = await withRemoteCacheRecoveryWrite(
      context,
      (handle) => intentRow(handle.db, target).resolves !== null,
      { previousDuringDraining: true },
    );
    throw new StoreError(
      "remote.dispatch-refused",
      `The checked selector generation ${String(selection.generation)} is draining, so no dispatch is admitted. ` +
        `Reconcile the outstanding intents under the previous binding and complete the reviewed transition; nothing was sent.`,
      { operationId: target, reviewed_resolution: drained, reason: "selector-draining" },
    );
  }
  const binding = readCollaborationBinding(context);
  if (binding === null || binding.version !== 3 || binding.state !== "active") {
    throw new StoreError(
      "collaboration.stale-binding",
      "This checkout holds no finalized remote binding, so no intent of it can be dispatched. Run the reviewed remote " +
        "bind first; nothing was sent.",
    );
  }
  return withRemoteCacheRecoveryWrite(context, (handle) => {
    const db = handle.db;
    const row = intentRow(db, target);
    // One computation for every dispatch refusal below: the intent's own resolution nature.
    // see packages/commands/src/refusal-recovery.ts (remote.observe-dispatch)
    const reviewedIntent = row.resolves !== null;
    const batchId = batchIdOf(db, target, handle.authority.schemaVersion);
    if (batchId !== null) {
      throw new StoreError(
        "remote.dispatch-refused",
        `Operation ${target} belongs to migration batch ${batchId}; a batch item is dispatched only through ` +
          `\`mstar store collaboration remote migrate-dispatch --harness <abs> --operation ${target}\` ` +
          `(or its batch's next item with \`--batch ${batchId} --next\`). Nothing was sent.`,
        { operationId: target, reason: "batch-item", batchId },
      );
    }
    noSettledClaim(row, "Only an enqueued intent is dispatched, and this claim was already carried by the observation.");
    const stored = storedRequest(row);
    assertFrozenBinding(db, stored.request.binding, target, handle.authority.schemaVersion);
    if (row.generation !== selection.generation) {
      throw new StoreError(
        "collaboration.stale-binding",
        `Operation ${target} belongs to generation ${String(row.generation)}, not the checked generation ` +
          `${String(selection.generation)}; a dispatch of another generation is never admitted. Nothing was sent.`,
        { operationId: target },
      );
    }
    if (row.state === "unconfirmed") {
      return { kind: "state", operationId: target, state: row.state, requestHash: row.requestHash } satisfies RemoteDispatchResult;
    }
    if (row.state !== "enqueued") {
      throw new StoreError(
        "remote.dispatch-refused",
        `Operation ${target} is ${row.state}; only an enqueued intent is dispatched. Inspect it with ` +
          `\`mstar store collaboration remote outbox-show --harness <abs> --operation <uuid>\` and reconcile an ` +
          `uncertain attempt with \`mstar store collaboration remote outbox-reconcile --harness <abs> --input ` +
          `<file|->\`. Nothing was sent.`,
        { operationId: target, state: row.state, reviewed_resolution: reviewedIntent },
      );
    }
    let executionKey: RemoteIntentExecutionKey | null = null;
    if (row.executionKeyJson !== null) {
      let recordedKey: unknown;
      try {
        recordedKey = JSON.parse(row.executionKeyJson);
      } catch {
        throw malformedIntent(target, "carries no readable execution key");
      }
      executionKey = intentExecutionKey(recordedKey, target);
    }
    if (executionKey !== null) assertReservationDispatchable(context, executionKey);
    const resolution = row.resolves !== null;
    if (!resolution && forkObservation !== undefined && forkObservation !== null) {
      throw new StoreError(
        "remote.dispatch-refused",
        `Operation ${target} is not a reviewed resolution, so a fork observation is not its dispatch evidence; only an ` +
          `ordinary base re-check admits it. Nothing was sent.`,
        { operationId: target, reviewed_resolution: false, dispatch_without_input: true },
      );
    }
    const observation =
      resolution && forkObservation !== undefined && forkObservation !== null ? forkObservationOf(forkObservation, target) : null;
    const chain = outboxChain(db, row.generation);
    const snapshot = storedSnapshot(db, row.generation, handle.authority.schemaVersion);
    const blocking = db
      .prepare(
        "select operation_id, state from remote_outbox where generation = ? " +
          "and operation_id <> ? and state in ('unconfirmed','conflict') order by created_at, operation_id",
      )
      .all(row.generation, target) as Array<{ operation_id?: unknown; state?: unknown }>;
    const repaired = repairedForks(db, target);
    const unresolved = blocking.find((entry) => {
      if (entry.state === "unconfirmed") return true;
      if (typeof entry.operation_id !== "string") return true;
      if (repaired.has(entry.operation_id)) return false;
      return !conflictMerged(db, chain, entry.operation_id, snapshot);
    });
    if (unresolved !== undefined) {
      const aheadId = typeof unresolved.operation_id === "string" ? unresolved.operation_id : "?";
      const aheadState = typeof unresolved.state === "string" ? unresolved.state : "?";
      throw new StoreError(
        "remote.dispatch-refused",
        `Operation ${aheadId} is ${aheadState}, so no further send is admitted until it is reconciled or resolved. ` +
          `Nothing was sent.`,
        { operationId: target, ahead: aheadId, aheadState, reviewed_resolution: reviewedIntent },
      );
    }
    if (row.resolves === null) {
      const oldest = db
        .prepare(
          "select operation_id from remote_outbox where generation = ? and state = 'enqueued' " +
            "order by created_at, operation_id limit 1",
        )
        .get(row.generation) as { operation_id?: unknown } | undefined;
      if (typeof oldest?.operation_id === "string" && oldest.operation_id !== target) {
        throw new StoreError(
          "remote.dispatch-refused",
          `Operation ${oldest.operation_id} was enqueued before ${target} and is still pending; sends are serialized in ` +
            `FIFO order per binding, so this intent waits. Nothing was sent.`,
          { operationId: target, ahead: oldest.operation_id, aheadState: "enqueued" },
        );
      }
    }
    const scope = scopeRow(db, row.generation, handle.authority.schemaVersion);
    if (scope === undefined) {
      throw new StoreError(
        "collaboration.stale-binding",
        `The cache records no binding for the repository binding at generation ${String(row.generation)}; nothing was sent.`,
        { operationId: target, requires_fresh_observation: true },
      );
    }
    assertDispatchScope(scope, stored, target, row.resolves !== null);
    assertDispatchBase(db, row, stored, observation, handle.authority.schemaVersion);
    const attemptId = randomUUID();
    const at = nowRfc3339();
    const changed = db
      .prepare(
        "update remote_outbox set state = 'unconfirmed', attempt_id = ?, updated_at = ? " +
          "where operation_id = ? and state = 'enqueued'",
      )
      .run(attemptId, at, target) as { changes?: number };
    if (changed.changes !== 1) {
      throw new StoreError(
        "remote.dispatch-refused",
        `Operation ${target} changed state while its permit was issued; no permit was returned. Inspect it with ` +
          `\`mstar store collaboration remote outbox-show --harness <abs> --operation <uuid>\` before retrying. ` +
          `Nothing was sent.`,
        { operationId: target, reviewed_resolution: reviewedIntent },
      );
    }
    return {
      kind: "permit",
      permit: {
        version: 1,
        attemptId,
        binding: stored.request.binding,
        operationId: target,
        requestHash: row.requestHash,
        frozenRequest: stored.request,
        observation: {
          generation: observation === null ? row.generation : observation.generation,
          revision: typeof scope.revision === "number" ? scope.revision : 0,
          asOf: observation === null ? (typeof scope.as_of === "string" ? scope.as_of : null) : observation.asOf,
        },
      },
    } satisfies RemoteDispatchResult;
  }, { settleOutbox: true });
}

const ISSUE_HISTORY_KEYS = ["occurrences", "transitions", "relations", "provenance"] as const;

function assertResolutionHistory(
  frozen: RemoteEvent,
  recorded: Extract<RemoteReceiptOutcome, { kind: "conflict" }>,
  replacement: RemoteEvent,
  conflicted: string,
): void {
  if (replacement.change.kind !== "issue-replace") return;
  const merged = replacement.change.mstar;
  for (const branch of [frozen, ...recorded.observedRecords.map((entry) => entry.event)]) {
    if (branch.change.kind === "repository-replace") continue;
    for (const key of ISSUE_HISTORY_KEYS) {
      const mergedRows = merged[key];
      const kept = new Set((Array.isArray(mergedRows) ? mergedRows : []).map((row) => canonicalJson(row)));
      const branchRows = branch.change.mstar[key];
      for (const row of Array.isArray(branchRows) ? branchRows : []) {
        if (kept.has(canonicalJson(row))) continue;
        throw new StoreError(
          "remote.operation-conflict",
          `The reviewed resolution of ${conflicted} drops a ${key} row that branch ${branch.operationId} carries; ` +
            `a merge preserves both branches' history. Nothing was enqueued.`,
          { operationId: conflicted, history: key, branch: branch.operationId },
        );
      }
    }
  }
}

/**
 * `prepareRemoteResolution` / `outbox-resolve`: freeze a reviewed replacement event for one
 * conflicted intent. The replacement carries its own operation id, the SAME target and binding,
 * and the freshly observed complete fork-head set as parents; the original event is never
 * rewritten and its conflict proof is retained.
 */
export async function prepareRemoteResolution(
  context: StoreContext,
  conflictedOperationId: string,
  resolution: RemoteResolution,
): Promise<RemoteIntent> {
  const conflicted = linearId(conflictedOperationId, "conflictedOperationId");
  const operationId = linearId(resolution?.operationId, "operationId");
  const operator = text(resolution?.operator, "operator");
  const reason = text(resolution?.reason, "reason");
  if (operationId === conflicted) {
    throw new StoreError(
      "remote.operation-conflict",
      `A resolution is a new operation id; ${operationId} names the conflicted intent itself. Nothing was enqueued.`,
    );
  }
  const location = resolveCollaborationLocation(context);
  const selection = remoteSelection(location);
  if (selection.phase !== "active") {
    throw new StoreError(
      "collaboration.stale-binding",
      `The checked selector generation ${String(selection.generation)} is draining, so no resolution is prepared. ` +
        `Nothing was enqueued.`,
    );
  }
  return withRemoteCacheRecoveryWrite(context, (handle) => {
    const db = handle.db;
    const original = intentRow(db, conflicted);
    noSettledClaim(original, "A reviewed resolution needs a conflicted fork, and a settled claim has no fork.");
    const stored = storedRequest(original);
    assertFrozenBinding(db, stored.request.binding, conflicted, handle.authority.schemaVersion);
    assertAdmittedLane(admittedLane(context), original, stored.request.binding, conflicted, "a reviewed resolution");
    const binding = stored.request.binding;
    const event = remoteEvent(resolution.event, binding, undefined, "resolution.event");
    if (event.operationId !== operationId) {
      invalid("resolution.event.operationId", "must name the resolution's own operation id");
    }
    if (event.repoKey !== stored.request.event.repoKey) {
      invalid("resolution.event.repoKey", "must be the conflicted intent's repository");
    }
    const target = intentTarget(stored.request.target, event.change, binding);
    if (target !== stored.request.target) {
      invalid("resolution.event.change.kind", "a resolution keeps the conflicted intent's target");
    }
    const intentChange = stored.request.event.change;
    if (intentChange.kind === "repository-replace") {
      if (event.change.kind !== "repository-replace") {
        invalid("resolution.event.change.kind", "a project-journal conflict is resolved by a project replacement");
      }
    } else if (event.change.kind !== "issue-replace") {
      invalid("resolution.event.change.kind", `a ${intentChange.kind} conflict is resolved by an issue replacement`);
    } else if (event.change.issueRef !== intentChange.issueRef) {
      invalid("resolution.event.change.issueRef", "must keep the conflicted issue's portable reference");
    }
    const parents = event.parents;
    const existing = db
      .prepare("select generation, request_hash, state, created_at, updated_at from remote_outbox where operation_id = ?")
      .get(operationId) as Record<string, unknown> | undefined;
    if (existing !== undefined) {
      const recorded = intentRow(db, operationId);
      if (settledClaim(recorded) !== null) {
        throw new StoreError(
          "remote.operation-conflict",
          `Operation ${operationId} is already recorded as a settled no-change claim; a resolution is a new, unused ` +
            `operation id. Nothing was enqueued.`,
          { operationId },
        );
      }
      const recordedRequest = storedRequest(recorded);
      if (
        recorded.resolves === conflicted &&
        recordedRequest.operator === operator &&
        recordedRequest.reason === reason &&
        remoteEventHead(recordedRequest.request.event) === remoteEventHead(event)
      ) {
        return {
          version: 1,
          operationId,
          generation: recorded.generation,
          state: recorded.state,
          requestHash: recorded.requestHash,
          target: recordedRequest.request.target,
          executionKey: recordedRequest.request.executionKey ?? null,
          confirmed: confirmedEffectOf(db, operationId),
          result: recordedResult(recorded.requestJson, operationId),
          replayed: true,
          createdAt: recorded.createdAt,
          updatedAt: recorded.updatedAt,
        } satisfies RemoteIntent;
      }
      throw new StoreError(
        "remote.operation-conflict",
        `Operation ${operationId} is already recorded under another request; a resolution is a new, unused operation id. ` +
          `Nothing was enqueued.`,
        { operationId },
      );
    }
    if (original.state !== "conflict") {
      throw new StoreError(
        "remote.operation-conflict",
        `Operation ${conflicted} is ${original.state}, not conflicted, so there is no fork a resolution may replace. ` +
          `Nothing was enqueued.`,
        { operationId: conflicted, state: original.state },
      );
    }
    if (original.resolvedBy !== null) {
      const linkedState = (() => {
        try {
          return intentRow(db, original.resolvedBy).state;
        } catch {
          return "missing";
        }
      })();
      if (linkedState !== "abandoned") {
        const tail = chainTail(outboxChain(db, original.generation), conflicted);
        const step =
          tail.kind === "actionable"
            ? tail.state === "conflict"
              ? `record a reviewed replacement of THAT row with \`mstar store collaboration remote outbox-resolve ` +
                `--harness <abs> --operation ${tail.operationId} --input <file|->\` - a resolve only enqueues the repair - ` +
                `then dispatch it with \`mstar store collaboration remote outbox-dispatch --harness <abs> --operation ` +
                `<new-uuid> --input <file|->\` and record its confirming receipt`
              : tail.state === "enqueued"
                ? `dispatch it with \`mstar store collaboration remote outbox-dispatch --harness <abs> --operation ` +
                  `${tail.operationId} --input <file|->\` (or withdraw it with \`mstar store collaboration remote ` +
                  `outbox-abandon --harness <abs> --operation ${tail.operationId} --reason <text>\`)`
                : `inspect it with \`mstar store collaboration remote outbox-show --harness <abs> --operation ` +
                  `${tail.operationId}\`, then record that attempt's evidence with \`mstar store collaboration remote ` +
                  `outbox-receipt --harness <abs> --input <file|->\` or \`mstar store collaboration remote ` +
                  `outbox-reconcile --harness <abs> --input <file|->\``
            : tail.kind === "settled"
              ? `its chain ends at the confirmed repair ${tail.repair}, which holds the fork; inspect it with ` +
                `\`mstar store collaboration remote outbox-show --harness <abs> --operation ${tail.repair}\``
              : `its chain is damaged - a cycle or a missing link - so no row it names is settleable in place and ` +
                `the cache rebuild is the route: ${REMOTE_CACHE_REBUILD_ROUTE}`;
        const named =
          tail.kind === "actionable"
            ? `its live resolution chain (each conflicted row's own resolvedBy link) reaches ${tail.operationId}, which ` +
              `is ${tail.state}, and that is the row an operator can settle now - not ${conflicted} this command ` +
              `addressed: ${step}. `
            : `${step}. `;
        throw new StoreError(
          "remote.operation-conflict",
          `Operation ${conflicted} is already taken over: ${named}One live reviewed resolution per fork is admitted. ` +
            `Nothing was enqueued.`,
          tail.kind === "actionable"
            ? { operationId: conflicted, resolvedBy: original.resolvedBy, actionable: tail.operationId, actionableState: tail.state }
            : { operationId: conflicted, resolvedBy: original.resolvedBy },
        );
      }
    }
    const recorded = recordedFork(db, conflicted);
    if (!sameHeads(parents, recorded.observedHeads)) {
      throw new StoreError(
        "remote.operation-conflict",
        `The resolution's parents must be the complete fork-head set ${conflicted} recorded; a partial fork never ` +
          `authorizes a replacement. Nothing was enqueued.`,
        { operationId: conflicted, fork: recorded.observedHeads },
      );
    }
    assertResolutionHistory(stored.request.event, recorded, event, conflicted);
    const requestJson = canonicalJson({
      binding,
      event,
      target,
      expectedHeads: parents,
      operator,
      reason,
    });
    const requestHash = createHash("sha256").update(requestJson, "utf8").digest("hex");
    const at = nowRfc3339();
    if (handle.authority.schemaVersion < 12) {
      db.prepare(
        "insert into remote_outbox(operation_id, generation, project_key, request_hash, request_json, execution_key_json, " +
          "state, created_at, updated_at, resolves) values (?, ?, ?, ?, ?, null, 'enqueued', ?, ?, ?)",
      ).run(
        operationId,
        original.generation,
        settlementProjectKey(db, original.generation),
        requestHash,
        requestJson,
        at,
        at,
        conflicted,
      );
    } else {
      db.prepare(
        "insert into remote_outbox(operation_id, generation, request_hash, request_json, execution_key_json, " +
          "state, created_at, updated_at, resolves) values (?, ?, ?, ?, null, 'enqueued', ?, ?, ?)",
      ).run(operationId, original.generation, requestHash, requestJson, at, at, conflicted);
    }
    db.prepare("update remote_outbox set resolved_by = ?, updated_at = ? where operation_id = ?").run(
      operationId,
      at,
      conflicted,
    );
    return {
      version: 1,
      operationId,
      generation: original.generation,
      state: "enqueued",
      requestHash,
      target,
      executionKey: null,
      confirmed: null,
      result: null,
      replayed: false,
      createdAt: at,
      updatedAt: at,
    } satisfies RemoteIntent;
  }, { settleOutbox: true });
}

/**
 * `abandonRemoteIntent` / `outbox-abandon`: explicit abandonment, only before dispatch, or after
 * durable evidence that nothing was sent. An ambiguous effect is never abandoned as absent; the
 * reason and the attempt history are retained.
 */
export async function abandonRemoteIntent(
  context: StoreContext,
  input: Readonly<{ operationId: string; reason: string }>,
): Promise<RemoteIntentRead> {
  const operationId = linearId(input?.operationId, "operationId");
  const reason = text(input?.reason, "reason");
  return withRemoteCacheRecoveryWrite(context, (handle) => {
    const db = handle.db;
    const row = intentRow(db, operationId);
    noSettledClaim(row, "An abandonment names an unpublished request, and this claim was already settled by the observation.");
    const stored = storedRequest(row);
    assertAdmittedLane(admittedLane(context), row, stored.request.binding, operationId, "an abandonment");
    const disclosure = readPermission(db, row.generation, handle.authority.schemaVersion);
    if (row.state === "abandoned") {
      const retained = disclosure === "full" ? ` (${String(row.abandonReason)})` : "";
      throw new StoreError(
        "remote.dispatch-refused",
        `Operation ${operationId} is already abandoned${retained}; an abandonment replays through ` +
          `\`mstar store collaboration remote outbox-show --harness <abs> --operation <uuid>\` and is never ` +
          `rewritten.` +
          (disclosure === "full" ? "" : " Its retained reason stays withheld while this scope's read permission does not hold."),
        { operationId, state: row.state },
      );
    }
    if (row.state === "confirmed" || row.state === "conflict") {
      throw new StoreError(
        "remote.dispatch-refused",
        `Operation ${operationId} is ${row.state}; a confirmed or conflicted effect is resolved under its original ` +
          `binding, never abandoned. Nothing was changed.`,
        { operationId, state: row.state },
      );
    }
    if (row.state === "unconfirmed") {
      const notSent = db
        .prepare(
          "select 1 as found from remote_outbox_receipts where operation_id = ? and outcome = 'not-sent' " +
            "and source = 'receipt' limit 1",
        )
        .get(operationId) as { found?: number } | undefined;
      if (notSent === undefined) {
        throw new StoreError(
          "remote.dispatch-refused",
          `Operation ${operationId} was dispatched and holds no proof that nothing was sent; an ambiguous effect is never ` +
            `abandoned as absent. Reconcile it under its original binding, then resolve or abandon it with evidence. ` +
            `Nothing was changed.`,
          { operationId, state: row.state },
        );
      }
    }
    const at = nowRfc3339();
    db.prepare("update remote_outbox set state = 'abandoned', abandon_reason = ?, updated_at = ? where operation_id = ?").run(
      reason,
      at,
      operationId,
    );
    return intentRead(db, intentRow(db, operationId), stored, disclosure);
  }, { settleOutbox: true });
}

type ObservedScope = Readonly<{
  location: CollaborationLocation;
  selection: CollaborationSelection;
  binding: RemoteIntentBinding;
  snapshot: RemoteSnapshot;
  observationRevision: number;
  asOf: string | null;
}>;

function materializedIntentBinding(scope: Record<string, unknown>): RemoteIntentBinding {
  const text_ = (value: unknown, what: string): string => {
    if (typeof value !== "string" || value === "") {
      throw new StoreError("collaboration.unreadable", `The cache's repository binding has no readable ${what}; nothing was enqueued.`);
    }
    return value;
  };
  const provider = scope.provider;
  if (provider === "github") {
    return {
      generation: 0,
      selectorCommit: text_(scope.selector_commit, "selector commit"),
      provider: "github",
      owner: text_(scope.github_owner, "GitHub owner"),
      repo: text_(scope.github_repo, "GitHub repo"),
      repositoryId: text_(scope.github_repository_id, "GitHub repository id"),
      journalIssueId: text_(scope.journal_issue_id, "journal issue id"),
      writerId: typeof scope.writer_id === "string" ? scope.writer_id : null,
      audiencePolicy: audiencePolicyFromRow(scope.audience_policy),
    };
  }
  if (provider === "linear") {
    return {
      generation: 0,
      selectorCommit: text_(scope.selector_commit, "selector commit"),
      provider: "linear",
      workspaceId: text_(scope.workspace_id, "workspace id"),
      teamId: text_(scope.team_id, "team id"),
      projectId: text_(scope.provider_project_id, "provider project id"),
      journalIssueId: text_(scope.journal_issue_id, "journal issue id"),
      writerId: typeof scope.writer_id === "string" ? scope.writer_id : null,
    };
  }
  throw new StoreError(
    "collaboration.unreadable",
    `The cache's repository binding carries unsupported provider '${String(provider)}'; nothing was enqueued.`,
  );
}

function traversalCurrent(asOf: unknown): boolean {
  return (
    typeof asOf === "string" &&
    Number.isFinite(Date.parse(asOf)) &&
    Math.abs(Date.now() - Date.parse(asOf)) <= REMOTE_SCOPE_TTL_MS
  );
}

async function readWriteScope(context: StoreContext): Promise<ObservedScope> {
  const location = resolveCollaborationLocation(context);
  const selection = remoteSelection(location);
  if (selection.phase !== "active") {
    throw new StoreError(
      "collaboration.stale-binding",
      `The checked selector generation ${String(selection.generation)} is draining, so no new remote intent is prepared. ` +
        `Nothing was enqueued.`,
    );
  }
  selectedBinding(selection);
  const binding = readCollaborationBinding(context);
  if (binding === null || binding.version !== 3 || binding.state !== "active") {
    throw new StoreError(
      "collaboration.stale-binding",
      "This checkout holds no finalized remote binding, so a remote write cannot address its observed scope. Run the " +
        "reviewed remote bind first; nothing was enqueued.",
    );
  }
  const handle = await openRemoteCache(context, "read", { location, binding });
  try {
    const scope = scopeRow(handle.db, binding.generation, handle.authority.schemaVersion);
    if (scope === undefined) {
      throw new StoreError(
        "remote.scope-mismatch",
        `The repository is not bound at generation ${String(binding.generation)} in this cache; nothing was enqueued.`,
      );
    }
    if (scope.completeness !== "complete" || typeof scope.snapshot_json !== "string") {
      throw new StoreError(
        "remote.unavailable",
        `A remote write to the repository binding requires a complete, current observation. Run \`remote observe\` with the ` +
          `whole scope, then retry; nothing was enqueued.`,
      );
    }
    const verifiedAt = typeof scope.verified_at === "string" ? scope.verified_at : "";
    if (outcomeLabel(typeof scope.verification_json === "string" ? scope.verification_json : "{}") !== "verified") {
      throw new StoreError(
        "remote.unavailable",
        `A remote write to the repository binding requires a verified access check. Reverify the scope and resubmit the ` +
          `observation; nothing was enqueued.`,
      );
    }
    if (Math.abs(Date.now() - Date.parse(verifiedAt)) > REMOTE_SCOPE_TTL_MS) {
      throw new StoreError(
        "collaboration.observation-stale",
        `The repository access check is no longer current, so no base can be frozen for it. Reverify the ` +
          `scope and resubmit the observation; nothing was enqueued.`,
      );
    }
    if (!traversalCurrent(scope.as_of)) {
      throw new StoreError(
        "collaboration.observation-stale",
        `The repository provider traversal began at ${String(scope.as_of ?? "an unrecorded time")}, outside the ` +
          `${String(REMOTE_SCOPE_TTL_MS / 1000)}-second freshness window, so no base can be frozen from it even though its ` +
          `access check is current. Re-observe the whole scope; nothing was enqueued.`,
      );
    }
    let snapshot: RemoteSnapshot;
    try {
      // see packages/engine/src/domains/collaboration/collaboration-remote.ts - // invariant: The write path parses the SAME admitted evidence the read path does, so it takes the
      // same normalization: a cache admitted before the retirement must not make this process refuse its
      // own repository-replace over a kind it no longer knows.
      snapshot = JSON.parse(scope.snapshot_json) as RemoteSnapshot;
    } catch {
      throw new StoreError(
        "collaboration.unreadable",
        `The stored repository observation is unreadable; nothing was enqueued.`,
      );
    }
    await remoteWriteScopeGapForTest?.();
    return {
      location,
      selection,
      binding: { ...materializedIntentBinding(scope), generation: binding.generation },
      snapshot,
      observationRevision: typeof scope.revision === "number" && Number.isSafeInteger(scope.revision) ? scope.revision : 0,
      asOf: typeof scope.as_of === "string" ? scope.as_of : null,
    };
  } finally {
    handle.close();
  }
}

type MoveFence = (db: StoreDb) => void;

async function moveFenceOf(
  context: StoreContext,
  issueRef: IssueRef | null,
  origin: RemoteWriteOrigin,
): Promise<MoveFence | undefined> {
  if (issueRef === null) return undefined;
  if (origin.verb === "issue-move") return undefined;
  if (resolveCollaborationLocation(context).mode !== "remote") return undefined;
  return (db) => {
    const frozen = blockingMoveForRef(db, issueRef);
    if (frozen === null) return;
    throw new StoreError(
      "issue.move-in-progress",
      `${issueRef} is frozen by move ${frozen.operationId} in phase ${frozen.phase}, so no provider write addresses it until ` +
        `that move publishes or is discarded. Nothing was enqueued.`,
      {
        issue_ref: issueRef,
        operation_id: frozen.operationId,
        phase: frozen.phase,
        recovery:
          `Finish the move with the same operation id, or discard it with \`--discard\` before the destination admits the ` +
          `record; then retry this write.`,
      },
    );
  };
}

function freezeGuards(
  base: ((observed: { observationRevision: number }, db: StoreDb) => void) | undefined,
  fence: MoveFence | undefined,
): ((observed: { observationRevision: number }, db: StoreDb) => void) | undefined {
  if (fence === undefined) return base;
  return (observed, db) => {
    base?.(observed, db);
    fence(db);
  };
}

type ObservedIssue = Readonly<{
  scope: ObservedScope;
  native: RemoteIssue;
}>;

/**
 * note: The observed issues one remote capture dedupes against, read under the same
 * complete-and-current scope proof a write freezes under. A capture needs the
 * authority's established occurrences BEFORE it chooses create versus append, so it
 * reads this instead of guessing from nothing.
 */
export async function readRemoteObservedIssues(context: StoreContext): Promise<readonly RemoteIssue[]> {
  return (await readWriteScope(context)).snapshot.issues;
}

async function resolveObservedIssue(context: StoreContext, addressed: string): Promise<ObservedIssue> {
  const scope = await readWriteScope(context);
  const native = ISSUE_REF_PATTERN.test(addressed)
    ? scope.snapshot.issues.find((issue) => issue.mstar !== null && issue.mstar.issueRef === addressed)
    : scope.snapshot.issues.find((issue) => issue.identity.issueId === addressed);
  if (native === undefined) {
    throw new IssueError("issue.not-found", `Issue ${addressed} is not observed in the repository binding; nothing was enqueued.`);
  }
  return { scope, native };
}

/** note: The observed scope one remote issue write derives its subject and referenced entities from. */
export type RemoteObservedSubject = Readonly<{
  project: RemoteSnapshotProject,
  issues: readonly RemoteIssue[];
}>;

/**
 * note: A write the observed authority ALREADY carries: the domain's own idempotent outcome, with
 * nothing frozen. The local verb returns the established receipt for the same observation; freezing
 * a second event for it would append duplicate history.
 */
export type RemoteNoChange = Readonly<{ noChange: unknown }>;

async function recordEstablishedNoOp(
  context: StoreContext,
  claim: {
    operationId: string;
    binding: RemoteIntentBinding;
    sampledRevision: number;
    identity: Readonly<{
      kind: RemoteEventChange["kind"];
      issueRef: IssueRef;
      target: string;
      executionKey: RemoteIntentExecutionKey | null;
      origin: RemoteWriteOrigin;
    }>;
    result: unknown;
    fence?: MoveFence;
  },
): Promise<"durable" | "recorded"> {
  return withRemoteCacheWrite(context, (handle) => {
    const row = handle.db
      .prepare("select 1 as found from remote_outbox where operation_id = ?")
      .get(claim.operationId) as { found?: number } | undefined;
    if (row !== undefined) return "durable" as const;
    claim.fence?.(handle.db);
    const current = observationRevisionOf(handle.db, claim.binding.generation);
    if (current !== claim.sampledRevision) {
      throw new StoreError(
        "collaboration.observation-stale",
        `The observed repository scope moved under this write's sampled base (observation ` +
          `revision ${String(claim.sampledRevision)} at read, ${String(current)} at the established answer), so its ` +
          `no-op decision cannot answer on it. Re-run \`mstar store collaboration remote observe\` and reissue the ` +
          `SAME verb with the SAME operation id; nothing was enqueued.`,
        {

          sampledRevision: claim.sampledRevision,
          freezeRevision: current,
          recovery:
            "Re-run `mstar store collaboration remote observe --harness <abs> --input <file|->` for this project, then reissue the SAME verb with the SAME operation id.",
        },
      );
    }
    const identity = {
      settled: 1,
      binding: claim.binding,
      kind: claim.identity.kind,
      issueRef: claim.identity.issueRef,
      target: claim.identity.target,
      origin: claim.identity.origin,
    };
    const requestHash = createHash("sha256").update(canonicalJson(identity), "utf8").digest("hex");
    const at = nowRfc3339();
    handle.db
      .prepare(
        "insert into remote_outbox(operation_id, generation, request_hash, request_json, execution_key_json, " +
          "state, created_at, updated_at, abandon_reason) values (?, ?, ?, ?, ?, 'abandoned', ?, ?, ?)",
      )
      .run(
        claim.operationId,
        claim.binding.generation,
        requestHash,
        canonicalJson({ ...identity, result: { noChange: claim.result } }),
        claim.identity.executionKey === null ? null : canonicalJson(claim.identity.executionKey),
        at,
        at,
        NO_CHANGE_REASON,
      );
    return "recorded" as const;
  });
}

const NO_CHANGE_REASON =
  "no-change: the observed authority already carried this request, so no provider effect was needed and nothing was sent";

function recordedNoChange(result: unknown): { answer: unknown } | null {
  if (!isRecord(result) || Object.keys(result).length !== 1 || !("noChange" in result)) return null;
  return { answer: result.noChange };
}

export type RemoteIssueWrite = Readonly<{
  operationId: string,
  kind: "issue-create" | "issue-adopt" | "issue-replace";
  issueRef?: string;
  issueId?: string;
  next(current: Record<string, unknown> | null, observed: RemoteObservedSubject): Record<string, unknown>;
  occurrenceKey?: string;
  origin: RemoteWriteOrigin;
  unchanged?(
    current: Record<string, unknown> | null,
    observed: RemoteObservedSubject,
  ): unknown | null;
  guard?: (observed: { observationRevision: number }, db: StoreDb) => void;
  executionKey?: RemoteIntentExecutionKey | null;
  reservation?: RemoteReservationKey | null;
}>;

/**
 * note: A create's stable reference, derived from its operation id: one operation mints exactly
 * one reference, and a replay of that operation freezes the identical event instead of minting a
 * second identity for the same write.
 */
export function issueRefForOperation(operationId: string): string {
  const bytes = createHash("sha256").update(`issue-ref:${operationId}`, "utf8").digest();
  return `mstar:issue:${derivedUuid(bytes)}`;
}

function derivedUuid(bytes: Buffer): string {
  const hex = Buffer.from(bytes.subarray(0, 16)).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function proveSampledBase(
  sampledProjectId: string,
  sampledRevision: number,
  callerGuard: ((observed: { observationRevision: number }, db: StoreDb) => void) | undefined,
): (observed: { observationRevision: number }, db: StoreDb) => void {
  return (observed, db) => {
    if (observed.observationRevision !== sampledRevision) {
      throw new StoreError(
        "collaboration.observation-stale",
        `The observed scope of project ${sampledProjectId} moved under this write's sampled base (observation ` +
          `revision ${String(sampledRevision)} at read, ${String(observed.observationRevision)} at freeze), so its ` +
          `dedupe and gate decisions cannot freeze on it. Re-run \`mstar store collaboration remote observe\` and ` +
          `reissue the SAME verb with the SAME operation id; nothing was enqueued.`,
        {
          projectId: sampledProjectId,
          sampledRevision,
          freezeRevision: observed.observationRevision,
          recovery:
            "Re-run `mstar store collaboration remote observe --harness <abs> --input <file|->` for this project, then reissue the SAME verb with the SAME operation id.",
        },
      );
    }
    callerGuard?.(observed, db);
  };
}

function sameExecutionKey(left: RemoteIntentExecutionKey | null, right: RemoteIntentExecutionKey | null): boolean {
  if (left === null || right === null) return left === right;
  return (
    left.executionStoreId === right.executionStoreId &&
    left.executionEpoch === right.executionEpoch &&
    left.operationId === right.operationId
  );
}

async function replayedIntent(
  context: StoreContext,
  operationId: string,
  kind: RemoteEventChange["kind"],
  target: string | null | undefined,
  issueRef: string | null,
  executionKey: RemoteIntentExecutionKey | null,
  origin: RemoteWriteOrigin,
): Promise<RemoteIntent | RemoteNoChange | null> {
  let read: RemoteIntentRead;
  try {
    read = await readRemoteIntent(context, operationId);
  } catch (error) {
    if (error instanceof StoreError && error.code === "remote.intent-not-found") return null;
    throw error;
  }
  if (read.disclosure !== "full" || (read.event === null && read.settled === null)) {
    throw new StoreError(
      "remote.unavailable",
      `Operation ${operationId} cannot be replayed: the project's current read access is denied or expired, so its frozen ` +
        `request stays withheld. Reverify the scope with \`remote observe\` and retry; nothing was enqueued.`,
      { operationId, state: read.state },
    );
  }
  const selection = remoteSelection(resolveCollaborationLocation(context));
  const conflict = (detail: string, details: Record<string, unknown> = {}): never => {
    throw new StoreError(
      "remote.operation-conflict",
      `Operation ${operationId} ${detail}; an operation id is reused only for the identical binding, target, request and ` +
        `execution key. Inspect it with ` +
        `\`mstar store collaboration remote outbox-show --harness <abs> --operation <uuid>\` and submit a new id for ` +
        `the corrected write. Nothing was enqueued.`,
      { operationId, state: read.state, durable_intent: true, ...details },
    );
  };
  const event = read.event;
  const settled = read.settled;
  if (read.generation !== selection.generation) {
    return conflict(`was frozen under generation ${String(read.generation)}, not the checked ${String(selection.generation)}`);
  }
  const frozenKind = settled === null ? event!.change.kind : settled.kind;
  if (frozenKind !== kind) return conflict(`is already frozen as a ${frozenKind} intent`);
  const frozenRef =
    settled !== null ? settled.issueRef : event!.change.kind === "repository-replace" ? null : event!.change.issueRef;
  if (issueRef !== null && frozenRef !== issueRef) {
    return conflict(`addresses portable issue ${String(frozenRef)}, not ${issueRef}`);
  }
  if (target !== undefined && read.target !== target) {
    return conflict(`addresses provider record ${String(read.target)}, not ${String(target)}`);
  }
  if (!sameExecutionKey(read.executionKey, executionKey)) {
    return conflict("was frozen under another execution reservation");
  }
  if (read.origin === null || read.origin.verb !== origin.verb || !isDeepStrictEqual(read.origin.request, origin.request)) {
    return conflict(`is frozen under the business request ${read.origin === null ? "of no recorded verb" : `"${read.origin.verb}"`}`);
  }
  if (settled !== null) {
    const recorded = recordedNoChange(read.result);
    if (recorded === null) {
      throw new StoreError(
        "store.corrupt",
        `Operation ${operationId} holds a settled no-change claim with no recorded answer; nothing was enqueued.`,
        { operationId },
      );
    }
    return { noChange: recorded.answer };
  }
  return {
    version: 1,
    operationId: read.operationId,

    generation: read.generation,
    state: read.state,
    requestHash: read.requestHash,
    target: read.target,
    executionKey: read.executionKey,
    confirmed: read.confirmed,
    result: read.result,
    replayed: true,
    createdAt: read.createdAt,
    updatedAt: read.updatedAt,
  };
}

/**
 * Freeze one ordinary ISSUE change as a durable remote intent: the caller supplies the
 * normalized subject it derived from the observed one, and this boundary proves the base,
 * the project and the binding before anything is enqueued. The caller then refuses with
 * `remote.effect-pending`: a durable enqueue is never business success.
 */
export async function prepareRemoteIssueWrite(
  context: StoreContext,
  write: RemoteIssueWrite,
): Promise<RemoteIntent | RemoteNoChange> {
  const operationId = linearId(write?.operationId, "operationId");
  const kind = oneOf(write?.kind, ["issue-create", "issue-adopt", "issue-replace"] as const, "kind");
  const origin = writeOrigin(write?.origin, "origin");
  const executionKey = write?.executionKey ?? null;
  const declaredRef = write?.issueRef === undefined ? null : assertIssueRef(write.issueRef);
  const addressedIssue = write?.issueId;
  const replayRef =
    declaredRef ??
    (kind === "issue-replace"
      ? addressedIssue !== undefined && ISSUE_REF_PATTERN.test(addressedIssue)
        ? addressedIssue
        : null
      : issueRefForOperation(operationId));
  const replayTarget =
    addressedIssue === undefined || (!UUID.test(addressedIssue) && !isGitHubId(addressedIssue))
      ? undefined
      : anyProviderRecordId(addressedIssue, "issueId");

  const replay = await replayedIntent(
    context,
    operationId,
    kind,
    replayTarget,
    replayRef,
    executionKey,
    origin,
  );
  if (replay !== null) return replay;
  await remoteReplayAdmissionGapForTest?.();
  if (kind === "issue-create") {
    const issueRef = declaredRef ?? issueRefForOperation(operationId);
    const fence = await moveFenceOf(context, issueRef, origin);
    if (write?.issueId !== undefined && write.issueId !== null) invalid("issueId", "must be absent for a create");

    const scope = await readWriteScope(context);
    if (scope.snapshot.issues.some((issue) => issue.mstar !== null && issue.mstar.issueRef === issueRef)) {
      throw new StoreError(
        "remote.scope-mismatch",
        `Reference ${issueRef} is already bound in the repository binding; a create never duplicates an observed subject. Nothing was enqueued.`,
        { issueRef },
      );
    }
    const observed = { project: scope.snapshot.project, issues: scope.snapshot.issues };
    return prepareRemoteIntent(context, {
      binding: scope.binding,
      event: {
        version: 1,
        repoKey: scope.location.repoKey,
        operationId,
        parents: [],
        change: { kind, issueRef, mstar: write.next(null, observed) },
      },
      target: null,
      expectedHeads: [],
      executionKey,
      origin,
    }, freezeGuards(proveSampledBase("the repository binding", scope.observationRevision, write.guard), fence), write.reservation ?? null);
  }
  const addressed = text(write?.issueId, "issueId");
  const { scope, native } = await resolveObservedIssue(context, addressed);
  if (kind === "issue-adopt" && native.mstar !== null) {
    throw new StoreError(
      "remote.scope-mismatch",
      `Provider issue ${native.identity.issueId} already carries the MStar marker ${native.mstar.issueRef}; an adoption ` +
        `addresses only an observed unmarked native issue. Nothing was enqueued.`,
      { issueId: native.identity.issueId },
    );
  }
  if (kind === "issue-replace" && native.mstar === null) {
    throw new IssueError(
      "issue.not-found",
      `Provider issue ${native.identity.issueId} carries no MStar subject, so no replacement addresses it; nothing was enqueued.`,
    );
  }
  const issueRef = assertIssueRef(write?.issueRef ?? native.mstar?.issueRef);
  if (native.mstar !== null && native.mstar.issueRef !== issueRef) {
    throw new StoreError(
      "remote.scope-mismatch",
      `Provider issue ${native.identity.issueId} carries reference ${native.mstar.issueRef}, not ${issueRef}; ` +
        `nothing was enqueued.`,
      { issueId: native.identity.issueId },
    );
  }
  const parents = native.mstar === null ? [] : native.mstar.head;
  const observed = { project: scope.snapshot.project, issues: scope.snapshot.issues };
  const current = native.mstar === null ? null : currentIssueSubject(native.mstar);
  const fence = await moveFenceOf(context, issueRef, origin);
  const established = write.unchanged?.(current, observed) ?? null;
  if (established !== null) {
    const proof = await recordEstablishedNoOp(context, {
      operationId,
      binding: scope.binding,
      sampledRevision: scope.observationRevision,
      identity: { kind, issueRef, target: native.identity.issueId, executionKey, origin },
      result: established,
      ...(fence === undefined ? {} : { fence }),
    });
    if (proof === "durable") {
      const durable = await replayedIntent(context, operationId, kind, replayTarget, replayRef, executionKey, origin);
      if (durable === null) {
        throw new StoreError(
          "store.corrupt",
          `Operation ${operationId} holds a durable outbox row that no longer replays; nothing was enqueued.`,
          { operationId },
        );
      }
      return durable;
    }
    return { noChange: established };
  }
  return prepareRemoteIntent(context, {
    binding: scope.binding,
    event: {
      version: 1,
      repoKey: scope.location.repoKey,
      operationId,
      parents,
      change: {
        kind,
        issueRef,
        mstar: write.next(current, observed),
      },
    },
    target: native.identity.issueId,
    expectedHeads: parents,
    executionKey,
    origin,
  }, freezeGuards(proveSampledBase("the repository binding", scope.observationRevision, write.guard), fence), write.reservation ?? null);
}

/**
 * note: The intent a prepare froze. Only a write that declared a no-change callback can answer
 * otherwise, so a caller that admits no such outcome refuses instead of mapping it to a success.
 */
export function frozenIntent(outcome: RemoteIntent | RemoteNoChange): RemoteIntent {
  if ("noChange" in outcome) {
    throw new StoreError(
      "store.corrupt",
      "A write the observed authority already carries reached a caller that admits no no-change outcome; nothing was " +
        "enqueued and nothing was changed.",
    );
  }
  return outcome;
}

function currentIssueSubject(mstar: RemoteMstarIssue): Record<string, unknown> {
  return {
    fields: mstar.fields,
    occurrences: mstar.occurrences,
    transitions: mstar.transitions,
    relations: mstar.relations,
    provenance: mstar.provenance,
  };
}

export type RemoteProjectWrite = Readonly<{
  operationId: string,
  next(current: Record<string, unknown>, issues: readonly RemoteIssue[]): Record<string, unknown>;
  origin: RemoteWriteOrigin;
  result?(current: Record<string, unknown>, subject: Record<string, unknown>): unknown;
  executionKey?: RemoteIntentExecutionKey | null;
  reservation?: RemoteReservationKey | null;
  guard?: (observed: { observationRevision: number }) => void;
}>;

/**
 * Freeze one ordinary PROJECT-JOURNAL change (milestones) as a durable remote
 * intent against the observed journal head. Never a local SQL effect, and never
 * a local document row: Git holds document identity in every mode.
 */
export async function prepareRemoteProjectWrite(context: StoreContext, write: RemoteProjectWrite): Promise<RemoteIntent> {
  const operationId = linearId(write?.operationId, "operationId");
  const origin = writeOrigin(write?.origin, "origin");
  const replay = await replayedIntent(
    context,
    operationId,
    "repository-replace",
    undefined,
    null,
    write.executionKey ?? null,
    origin,
  );
  if (replay !== null) return replayedOnly(replay, operationId);
  const scope = await readWriteScope(context);
  const parents = scope.snapshot.project.head ?? [];
  const current = {
    milestones: scope.snapshot.project.milestones,
  };
  const subject = write.next(current, scope.snapshot.issues);
  return prepareRemoteIntent(context, {
    binding: scope.binding,
    event: {
      version: 1,
      repoKey: scope.location.repoKey,
      operationId,
      parents,
      change: { kind: "repository-replace", ...subject },
    },
    target: scope.binding.journalIssueId,
    expectedHeads: parents,
    executionKey: write.executionKey ?? null,
    origin,
    ...(write.result === undefined ? {} : { result: write.result(current, subject) }),
  }, write.guard, write.reservation ?? null);
}

/**
 * invariant: The ordinary business verbs' outcome of a remote write. A durable enqueue is never
 * mapped to business success: the caller returns this refusal with the actual outbox state. A
 * CONFIRMED intent never reaches this function - the verb derives its recorded business result
 * from `intent.confirmed` instead (Q2: a replay of the confirmed verb returns its recorded result).
 */
export function pendingRemoteEffect(intent: RemoteIntent): StoreError {
  if (intent.state === "confirmed") {
    throw new StoreError(
      "store.corrupt",
      `Operation ${intent.operationId} is confirmed, so it is reported by its recorded business result, never as a ` +
        `pending refusal. This is an internal inconsistency; nothing was changed.`,
      { operationId: intent.operationId, state: intent.state },
    );
  }
  return new StoreError(
    "remote.effect-pending",
    `The write is durably enqueued as operation ${intent.operationId} in state ${intent.state}. It is not a business ` +
      `success yet: dispatch it with \`mstar store collaboration remote outbox-dispatch --harness <abs> --operation ` +
      `<uuid>\`, then record the provider result with \`mstar store collaboration remote outbox-receipt --harness ` +
      `<abs> --input <file|->\`. Inspect it with \`mstar store collaboration remote outbox-show --harness <abs> ` +
      `--operation <uuid>\`.`,
    {
      operationId: intent.operationId,
      state: intent.state,
      confirmedComponents: [],
      recovery:
        "`mstar store collaboration remote outbox-show --harness <abs> --operation <uuid>` for the state, " +
        "`mstar store collaboration remote outbox-dispatch --harness <abs> --operation <uuid>` for the one send permit, " +
        "`mstar store collaboration remote outbox-receipt --harness <abs> --input <file|->` for the result, then " +
        "reissue this same verb with the same operation id to receive the recorded business result.",
    },
  );
}
