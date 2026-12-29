import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, linkSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync, type Stats } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { exitStatusOf, gitProbeTimeoutMs, mainWorktreeRoot } from "./git-probe.js";
import { COLLABORATION_SECTION, MSTARC_FILE, parseMstarc } from "./mstarc.js";
import { nowRfc3339, type StoreContext, type StoreDb } from "./contracts.js";
import { busyTimeoutMs, connect, syncDirectoryEntry, tableNamesOn } from "./sqlite-runtime.js";

export type CollaborationMode = "local" | "mirror" | "remote";

/** note: The protected ref whose commit publishes the reviewed collaboration selector. */
export const AUTHORITY_REF = "refs/heads/mstar-collaboration-authority";
/** note: The selector payload's root file inside that commit's tree. */
export const AUTHORITY_FILE = "authority.json";
/**
 * note: The checkout's recorded binding beside its harness. The store owns its payload;
 * selection reads only whether a remote (v3) record exists, as evidence that the
 * repository once published a selector — never as authority.
 */
export const COLLABORATION_BINDING_FILE = "collaboration-binding.json";
const SELECTOR_OBSERVATION_FILE = "collaboration-selector-observation.json";

/** note: Whether a remote binding requires a private provider repository or opts into a public one. */
export type AudiencePolicy = "private-required" | "public-opt-in";

/** note: The repository's dedicated Linear project binding. */
export type LinearSelectorBinding = Readonly<{
  provider: "linear";
  workspaceId: string;
  teamId: string;
  projectId: string;
}>;

/** note: The repository's dedicated GitHub Issues repository binding. */
export type GitHubSelectorBinding = Readonly<{
  provider: "github";
  owner: string;
  repo: string;
  repositoryId: string;
  audiencePolicy?: AudiencePolicy;
}>;

/** note: The repository's optional dedicated remote provider binding. */
export type CollaborationSelectorBinding = LinearSelectorBinding | GitHubSelectorBinding;

/** note: The prior active generation a transition supersedes. */
export type CollaborationSelectorPrevious = Readonly<{
  selectorCommit: string;
  generation: number;
  mode: CollaborationMode;
}>;

/** note: The reviewed transition block of a published selector. */
export type CollaborationSelectorCutover = Readonly<{
  operator: string;
  reviewedAt: string;
  sourceFenced: boolean;
  pendingOperationIds: readonly string[];
  verifiedTargetDigest: string;
}>;

/** note: The reviewed `authority.json` payload published by one selector commit. */
export type CollaborationSelector = Readonly<{
  version: 2;
  repoKey: string;
  generation: number;
  mode: CollaborationMode;
  phase: "active" | "draining";
  binding: CollaborationSelectorBinding | null;
  previous: CollaborationSelectorPrevious | null;
  cutover: CollaborationSelectorCutover | null;
}>;

/**
 * invariant: What a checked selector commit selected: its object ID, generation, phase, binding,
 * and the validated predecessor/cutover evidence a draining or lineage consumer reconciles with.
 */
export type CollaborationSelection = Readonly<{
  commit: string;
  generation: number;
  phase: "active" | "draining";
  binding: CollaborationSelectorBinding | null;
  previous: CollaborationSelectorPrevious | null;
  cutover: CollaborationSelectorCutover | null;
}>;

export type CollaborationLocation = Readonly<{
  repoKey: string;
  mode: CollaborationMode;
  dbPath: string;
  selection?: CollaborationSelection;
}>;

export type CollaborationIdentityCode =
  | "collaboration.repo-identity-unresolved"
  | "collaboration.config-unreadable"
  | "collaboration.mode-required"
  | "collaboration.mode-invalid"
  | "collaboration.stale-binding"
  | "collaboration.withdrawal-refused"
  | "remote.selector-unavailable"
  | "remote.unsafe-fidelity";

/** Named refusal: a stable code plus the exact supported recovery. */
export class CollaborationIdentityError extends Error {
  readonly code: CollaborationIdentityCode;
  readonly recovery: string | undefined;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: CollaborationIdentityCode, message: string, recovery?: string, details?: Record<string, unknown>) {
    super(`[${code}] ${message}`);
    this.name = "CollaborationIdentityError";
    this.code = code;
    this.recovery = recovery;
    this.details = details;
  }
}

const SAFE_SEGMENT = /^[A-Za-z0-9._+-]+$/;
const SAFE_REPO_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/;
const DEFAULT_PORT: Record<string, string> = { "https:": "443", "http:": "80", "ssh:": "22" };
const SAFE_HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/;

function unresolved(cause: string): never {
  throw new CollaborationIdentityError(
    "collaboration.repo-identity-unresolved",
    `${cause}. Correct the origin or the Git probe, or add a valid [${COLLABORATION_SECTION}] repo_id to ${MSTARC_FILE} for a genuinely origin-less repository, then re-run`,
  );
}

function assertNoDotSegments(rawPath: string): void {
  for (const segment of rawPath.split("/")) {
    if (segment === "") continue;
    const decoded = segment.replace(/%2e/gi, ".");
    if (decoded === "." || decoded === "..") unresolved("The origin path contains a dot segment");
  }
}

function canonicalHost(raw: string): string {
  const host = raw.replace(/\.$/, "").toLowerCase();
  if (host === "") unresolved("The origin names no host");
  if (host.includes("~")) unresolved("The origin host uses the reserved '~' port delimiter");
  if (!SAFE_HOST.test(host)) unresolved("The origin host is not a safe DNS name");
  return host;
}

function splitOrigin(raw: string): { host: string; path: string } {
  const value = raw.trim();
  if (value === "") unresolved("The origin remote is empty");
  if (/[\u0000-\u001f\u007f]/.test(value)) unresolved("The origin contains an ASCII control character");
  if (value.includes("\\")) unresolved("The origin contains a backslash path separator");
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(value);
  if (scheme !== null) {
    const protocol = `${scheme[1]!.toLowerCase()}:`;
    if (protocol !== "https:" && protocol !== "http:" && protocol !== "ssh:") {
      unresolved(`The origin transport ${protocol} is not a portable Git remote`);
    }
    if (value.includes("?") || value.includes("#")) unresolved("The origin carries a query or fragment");
    const rawPath = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*(\/[^?#]*)?/i.exec(value)?.[1] ?? "";
    assertNoDotSegments(rawPath);
    let parsed: URL;
    try {
      parsed = new URL(value);
    } catch {
      unresolved("The origin is not a well-formed URL");
    }
    const hostname = canonicalHost(parsed.hostname);
    const port = parsed.port;
    const host = port === "" || port === DEFAULT_PORT[protocol] ? hostname : `${hostname}~${port}`;
    return { host, path: parsed.pathname };
  }
  const scp = /^(?:[^@/]+@)?([^:/]+):(.+)$/.exec(value);
  if (scp === null) unresolved("The origin is not a portable https, http, ssh or SCP SSH remote");
  return { host: canonicalHost(scp[1]!), path: scp[2]! };
}

function originPathSegments(path: string, host: string): string[] {
  const segments = path.split("/").filter((segment) => segment !== "");
  if (segments.length === 0) unresolved("The origin names no repository path");
  const last = segments[segments.length - 1]!;
  if (last.endsWith(".git")) segments[segments.length - 1] = last.slice(0, -".git".length);
  if (segments[segments.length - 1] === "") unresolved("The origin names no repository");
  if (segments.length < 2) unresolved("The origin does not name both an owner and a repository");
  for (const segment of segments) {
    if (segment === "." || segment === "..") unresolved("The origin path contains a dot segment");
    if (!SAFE_SEGMENT.test(segment)) unresolved("The origin path contains an unsafe segment");
  }
  return host === "github.com" ? segments.map((segment) => segment.toLowerCase()) : segments;
}

function readOrigin(mainRoot: string): string | null {
  let out: string;
  try {
    out = execFileSync("git", ["-C", mainRoot, "config", "--get-all", "remote.origin.url"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: gitProbeTimeoutMs(),
      env: { ...process.env, LC_ALL: "C", LANG: "C" },
    });
  } catch (error) {
    if (exitStatusOf(error) === 1) return null;
    unresolved("Git could not be read to determine the origin remote");
  }
  const lines = out.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  const values = lines.map((line) => line.trim());
  if (values.length === 0) unresolved("The origin remote is configured with no URL value");
  if (values.includes("")) unresolved("The origin remote is configured with an empty URL value");
  if (new Set(values).size > 1) unresolved("The origin remote has ambiguous multiple fetch origins");
  return values[0]!;
}

function configUnreadable(file: string, cause: string): never {
  throw new CollaborationIdentityError(
    "collaboration.config-unreadable",
    `${file} cannot be read because ${cause}; make it a readable regular file or remove it, then re-run`,
  );
}

function readConfig(mainRoot: string): { mode?: string; repoId?: string } {
  const file = join(resolve(mainRoot), MSTARC_FILE);
  let stats: Stats;
  try {
    stats = lstatSync(file);
  } catch (error) {
    const reason = (error as NodeJS.ErrnoException).code;
    if (reason === "ENOENT") return {};
    configUnreadable(
      file,
      reason === "ENOTDIR"
        ? "a parent path component is not a directory"
        : `it could not be inspected (${reason ?? "unknown error"})`,
    );
  }
  if (stats.isSymbolicLink()) configUnreadable(file, "it is a symbolic link");
  if (!stats.isFile()) configUnreadable(file, stats.isDirectory() ? "it is a directory" : "it is not a regular file");
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (error) {
    const reason = (error as NodeJS.ErrnoException).code;
    configUnreadable(
      file,
      reason === "EACCES" || reason === "EPERM"
        ? "it is not readable by this process"
        : `it could not be read (${reason ?? "unknown error"})`,
    );
  }
  return parseMstarc(text).collaboration ?? {};
}

function gitProbe(mainRoot: string, args: readonly string[]): string {
  return execFileSync("git", ["-C", mainRoot, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: gitProbeTimeoutMs(),
    env: { ...process.env, LC_ALL: "C", LANG: "C", GIT_TERMINAL_PROMPT: "0" },
  });
}

const SELECTOR_UNAVAILABLE_RECOVERY =
  `Restore Git access to the canonical origin and re-run; publish the reviewed ${AUTHORITY_REF} only when the origin ` +
  `genuinely publishes none, never as a substitute for a reachable origin. Any state an earlier stage committed stays ` +
  `as that stage's own receipt records`;

function selectorUnavailable(cause: string): never {
  throw new CollaborationIdentityError(
    "remote.selector-unavailable",
    `${cause}. A selector is authority only as read from a live lookup of ${AUTHORITY_REF} at the canonical origin, so ` +
      `no authority was selected: restore Git access to that origin (publishing the reviewed selector when it is ` +
      `genuinely missing), then re-run`,
    SELECTOR_UNAVAILABLE_RECOVERY,
  );
}

function defaultStaleBindingRecovery(context?: StoreContext): string {
  const hasBinding =
    context !== undefined && existsSync(join(context.harnessDir, COLLABORATION_BINDING_FILE));
  const bindingClause = hasBinding
    ? `, this checkout's recorded binding in ${COLLABORATION_BINDING_FILE} inside the control harness directory,`
    : "";
  return (
    `The selector facts this operation depends on cannot be confirmed: inspect the published selector at the canonical ` +
    `origin${bindingClause} and the declared [${COLLABORATION_SECTION}] mode; correct whichever is wrong, then re-run; ` +
    `the operation stopped instead of continuing under an unconfirmed selector`
  );
}

function selectorStale(cause: string, recovery?: string, context?: StoreContext): never {
  const supported = recovery ?? defaultStaleBindingRecovery(context);
  throw new CollaborationIdentityError("collaboration.stale-binding", `${cause}. ${supported}`, supported);
}

const SELECTOR_OBSERVED_ABSENT_RECOVERY =
  `Re-publish the reviewed ${AUTHORITY_REF} at the canonical origin, then re-run; this checkout keeps the observation ` +
  `it recorded, so a mode change alone does not clear the fence and the reviewed and observe verbs cannot bind a ref ` +
  `the origin does not publish; when the canonical origin genuinely no longer publishes it, clear that observation ` +
  `deliberately with mstar store collaboration withdraw --harness <abs> --operator <name> --reason <text> --out <abs>`;

const SELECTOR_BINDING_ABSENT_RECOVERY =
  `Re-publish the reviewed ${AUTHORITY_REF} at the canonical origin, then re-run; this checkout's recorded remote ` +
  `binding keeps the fence, so a mode change alone does not clear it and the reviewed and observe verbs cannot bind ` +
  `a ref the origin does not publish; when the canonical origin genuinely no longer publishes it, clear that ` +
  `observation deliberately with mstar store collaboration withdraw --harness <abs> --operator <name> --reason <text> --out <abs>`;

const SELECTOR_OBSERVED_UNAVAILABLE_RECOVERY =
  `Restore Git access to the canonical origin and re-run; this checkout keeps the observation it recorded, so a mode ` +
  `change alone does not clear the fence, and a publication is justified only once the origin is reachable and ` +
  `confirmed to publish no ${AUTHORITY_REF}`;

const SELECTOR_BINDING_UNAVAILABLE_RECOVERY =
  `Restore Git access to the canonical origin and re-run; this checkout's recorded remote binding keeps the fence, so ` +
  `a mode change alone does not clear it, and a publication is justified only once the origin is reachable and ` +
  `confirmed to publish no ${AUTHORITY_REF}`;

const SELECTOR_SELECTION_ABSENT_RECOVERY =
  `Re-publish the reviewed ${AUTHORITY_REF} at the canonical origin and re-run; the checked commit is the only ` +
  `selection this mutation was admitted under, so a mode change or a new bind does not re-admit it`;

type SelectorLookup =
  | Readonly<{ state: "found"; commit: string }>
  | Readonly<{ state: "absent" }>
  | Readonly<{ state: "unavailable"; cause: string }>;

function lookupSelector(mainRoot: string): SelectorLookup {
  let out: string;
  try {
    out = gitProbe(mainRoot, ["ls-remote", "origin", AUTHORITY_REF]);
  } catch {
    return { state: "unavailable", cause: "Git could not check the collaboration selector at the origin remote" };
  }
  const rows = out.split("\n").map((line) => line.trim()).filter((line) => line !== "");
  if (rows.length === 0) return { state: "absent" };
  const [sha, ref] = (rows[0] ?? "").split("\t");
  if (rows.length !== 1 || ref !== AUTHORITY_REF || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha ?? "")) {
    selectorUnavailable("The origin answered the selector lookup with an unreadable ref");
  }
  return { state: "found", commit: sha! };
}

function selectorPayload(mainRoot: string, commit: string): unknown {
  try {
    gitProbe(mainRoot, ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "origin", commit]);
  } catch {
    selectorUnavailable(`Git could not fetch selector commit ${commit} from the origin remote`);
  }
  let text: string;
  try {
    text = gitProbe(mainRoot, ["cat-file", "blob", `${commit}:${AUTHORITY_FILE}`]);
  } catch {
    selectorUnavailable(`Selector commit ${commit} has no readable root ${AUTHORITY_FILE}`);
  }
  try {
    return JSON.parse(text);
  } catch {
    selectorUnavailable(`The selector ${AUTHORITY_FILE} in commit ${commit} is not JSON`);
  }
}

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

const LINEAR_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** note: Canonical base-10 GitHub REST numeric `id` / GraphQL `databaseId` (rejects `#number`, leading zeros, and node IDs). */
export const GITHUB_ID = /^[1-9][0-9]{0,19}$/;
/** note: Normalized lowercase GitHub owner login slug. */
export const GITHUB_OWNER = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
/** note: Normalized lowercase GitHub repository name slug (rejecting `.`, `..`, and trailing `.git`). */
export const GITHUB_REPO = /^[a-z0-9._-]{1,100}$/;

const CANONICAL_SHA256 = /^[0-9a-f]{64}$/;

function providerId(value: unknown): value is string {
  return typeof value === "string" && LINEAR_ID.test(value);
}

/** Check whether a value is a canonical base-10 GitHub immutable numeric id. */
export function isGitHubId(value: unknown): value is string {
  return typeof value === "string" && GITHUB_ID.test(value);
}

/** Check whether a value is a normalized lowercase GitHub owner login slug. */
export function isGitHubOwner(value: unknown): value is string {
  return typeof value === "string" && GITHUB_OWNER.test(value);
}

/** Check whether a value is a normalized lowercase GitHub repository name slug. */
export function isGitHubRepo(value: unknown): value is string {
  return typeof value === "string" && GITHUB_REPO.test(value) && value !== "." && value !== ".." && !value.endsWith(".git");
}

const LINEAR_PUBLIC_OPT_IN_RECOVERY =
  `Remove audiencePolicy or set audiencePolicy to 'private-required' on the Linear selector binding in ` +
  `${AUTHORITY_FILE}, publish the reviewed ${AUTHORITY_REF}, and re-run; 'public-opt-in' applies only to GitHub bindings`;

/** Parse and validate `audiencePolicy` for the given provider (omission defaults to `"private-required"`). */
export function parseAudiencePolicy(raw: unknown, provider: "linear" | "github"): AudiencePolicy {
  if (raw === undefined) return "private-required";
  if (raw !== "private-required" && raw !== "public-opt-in") {
    selectorUnavailable(
      `The selector binding's audiencePolicy ${JSON.stringify(raw)} is not 'private-required' or 'public-opt-in'`,
    );
  }
  if (provider === "linear" && raw === "public-opt-in") {
    throw new CollaborationIdentityError(
      "remote.unsafe-fidelity",
      `The selector's Linear binding declares audiencePolicy 'public-opt-in', which applies only to GitHub bindings. ` +
        LINEAR_PUBLIC_OPT_IN_RECOVERY,
      LINEAR_PUBLIC_OPT_IN_RECOVERY,
    );
  }
  return raw;
}

function positiveInteger(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    selectorUnavailable(`The selector's ${name} is not a positive safe integer`);
  }
  return value;
}

function parseSelectorBinding(raw: unknown, mode: CollaborationMode): CollaborationSelectorBinding | null {
  if (mode !== "remote") {
    if (raw !== null) selectorUnavailable(`The selector's ${mode} mode must publish no binding`);
    return null;
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    selectorUnavailable("The selector's remote mode must publish exactly one binding object");
  }
  const binding = raw as Record<string, unknown>;
  if (Object.hasOwn(binding, "projects") || Object.hasOwn(binding, "binding")) {
    selectorUnavailable("The selector's binding repeats another binding list");
  }
  if (binding.provider === "linear") {
    for (const forbidden of ["owner", "repo", "repositoryId"]) {
      if (Object.hasOwn(binding, forbidden)) {
        selectorUnavailable(`The selector's Linear binding must not carry GitHub field ${forbidden}`);
      }
    }
    parseAudiencePolicy(binding.audiencePolicy, "linear");
    for (const key of ["workspaceId", "teamId", "projectId"]) {
      if (!providerId(binding[key])) selectorUnavailable(`The selector binding's ${key} is not an immutable provider id`);
    }
    return {
      provider: "linear",
      workspaceId: binding.workspaceId as string,
      teamId: binding.teamId as string,
      projectId: binding.projectId as string,
    };
  }
  if (binding.provider === "github") {
    for (const forbidden of ["workspaceId", "teamId", "projectId"]) {
      if (Object.hasOwn(binding, forbidden)) {
        selectorUnavailable(`The selector's GitHub binding must not carry Linear field ${forbidden}`);
      }
    }
    if (!isGitHubOwner(binding.owner)) {
      selectorUnavailable(
        "The selector binding's owner is not a normalized lowercase GitHub owner login",
      );
    }
    if (!isGitHubRepo(binding.repo)) {
      selectorUnavailable(
        "The selector binding's repo is not a normalized lowercase GitHub repository name (must not be '.', '..', or end with '.git')",
      );
    }
    if (!isGitHubId(binding.repositoryId)) {
      selectorUnavailable(
        "The selector binding's repositoryId is not a canonical base-10 GitHub numeric id (rejecting '#number', leading zeros, and node IDs)",
      );
    }
    const audiencePolicy = parseAudiencePolicy(binding.audiencePolicy, "github");
    return {
      provider: "github",
      owner: binding.owner,
      repo: binding.repo,
      repositoryId: binding.repositoryId as string,
      audiencePolicy,
    };
  }
  selectorUnavailable("The selector binding's provider must be 'linear' or 'github'");
}

function parseSelectorPrevious(raw: unknown, generation: number): CollaborationSelectorPrevious | null {
  if (raw === null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) selectorUnavailable("The selector's previous is not an object");
  const previous = raw as Record<string, unknown>;
  if (typeof previous.selectorCommit !== "string" || !GIT_OBJECT_ID.test(previous.selectorCommit)) {
    selectorUnavailable("The selector's previous selectorCommit is not a Git object ID");
  }
  const prior = positiveInteger(previous.generation, "previous generation");
  if (prior >= generation) selectorUnavailable("The selector's generation does not advance its previous generation");
  if (previous.mode !== "local" && previous.mode !== "mirror" && previous.mode !== "remote") {
    selectorUnavailable("The selector's previous mode is not supported");
  }
  return { selectorCommit: previous.selectorCommit, generation: prior, mode: previous.mode };
}

function parseSelectorCutover(
  raw: unknown,
  previous: CollaborationSelectorPrevious | null,
  phase: "active" | "draining",
  context?: StoreContext,
): CollaborationSelectorCutover | null {
  if (raw === null) {
    if (previous !== null) selectorUnavailable("The selector advances a generation without its cutover record");
    return null;
  }
  if (typeof raw !== "object" || Array.isArray(raw)) selectorUnavailable("The selector's cutover is not an object");
  const cutover = raw as Record<string, unknown>;
  if (previous === null) selectorUnavailable("The selector carries a cutover for an initial generation");
  if (!nonEmpty(cutover.operator)) selectorUnavailable("The selector's cutover names no operator");
  if (!nonEmpty(cutover.reviewedAt)) selectorUnavailable("The selector's cutover has no review time");
  if (typeof cutover.sourceFenced !== "boolean") selectorUnavailable("The selector's cutover sourceFenced is not a boolean");
  if (!Array.isArray(cutover.pendingOperationIds) || !cutover.pendingOperationIds.every(nonEmpty)) {
    selectorUnavailable("The selector's cutover pendingOperationIds is not a list of operation ids");
  }
  if (typeof cutover.verifiedTargetDigest !== "string" || !CANONICAL_SHA256.test(cutover.verifiedTargetDigest)) {
    selectorUnavailable("The selector's cutover verified target digest is not a canonical SHA-256");
  }
  if (phase === "active" && cutover.sourceFenced !== true) {
    selectorStale("The selector is active but its cutover is not source-fenced", undefined, context);
  }
  if (phase === "active" && cutover.pendingOperationIds.length !== 0) {
    selectorStale("The selector is active while its cutover still lists pending operations", undefined, context);
  }
  return {
    operator: cutover.operator,
    reviewedAt: cutover.reviewedAt,
    sourceFenced: cutover.sourceFenced,
    pendingOperationIds: cutover.pendingOperationIds as readonly string[],
    verifiedTargetDigest: cutover.verifiedTargetDigest,
  };
}

function parseSelector(
  raw: unknown,
  repoKey: string,
  mode: CollaborationMode,
  declaredMode: string | undefined,
  context?: StoreContext,
): CollaborationSelector {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) selectorUnavailable("The selector payload is not an object");
  const body = raw as Record<string, unknown>;
  if (body.version !== 2) {
    selectorUnavailable(
      "The selector payload version is unavailable; version 1 selectors are retired. Publish a reviewed version 2 " +
        "selector with mstar store collaboration remote bind, or withdraw and re-bind the repository through the " +
        "reviewed collaboration transition",
    );
  }
  if (body.repoKey !== repoKey) {
    selectorStale(
      `The published selector belongs to repository ${String(body.repoKey)}, not this checkout's ${repoKey}`,
      undefined,
      context,
    );
  }
  const generation = positiveInteger(body.generation, "generation");
  const selectorMode = body.mode;
  if (selectorMode !== "local" && selectorMode !== "mirror" && selectorMode !== "remote") {
    selectorUnavailable("The selector's mode is not supported");
  }
  if (selectorMode !== mode) {
    selectorStale(
      `The published selector selects ${selectorMode} while ${MSTARC_FILE} ` +
        (declaredMode === undefined ? `declares no mode, which defaults to ${mode}` : `selects ${mode}`),
      `Declare 'mode=${selectorMode}' in [${COLLABORATION_SECTION}] in ${MSTARC_FILE} to follow the published selector, ` +
        `then re-run`,
    );
  }
  if (body.phase !== "active" && body.phase !== "draining") {
    selectorUnavailable("The selector's phase is not active or draining");
  }
  const binding = parseSelectorBinding(body.binding, selectorMode);
  const previous = parseSelectorPrevious(body.previous, generation);
  const cutover = parseSelectorCutover(body.cutover, previous, body.phase, context);
  return {
    version: 2,
    repoKey,
    generation,
    mode: selectorMode,
    phase: body.phase,
    binding,
    previous,
    cutover,
  };
}

const GIT_OBJECT_ID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

type SelectorObservation = Readonly<{ repoKey: string; selectorCommit: string; generation?: number }>;

function observedSelector(context: StoreContext): SelectorObservation | null {
  const path = join(context.harnessDir, SELECTOR_OBSERVATION_FILE);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    const code = error !== null && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (code === "ENOENT") return null;
    selectorStale(`The selector observation at ${path} exists but cannot be read (${code || "unknown"})`, undefined, context);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    raw = null;
  }
  const body = raw !== null && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const generation = body.generation;
  const valid =
    typeof body.repoKey === "string" &&
    body.repoKey !== "" &&
    typeof body.selectorCommit === "string" &&
    GIT_OBJECT_ID.test(body.selectorCommit) &&
    (generation === undefined ||
      (typeof generation === "number" && Number.isSafeInteger(generation) && generation > 0));
  if (!valid) selectorStale(`The selector observation at ${path} is malformed`, undefined, context);
  return {
    repoKey: body.repoKey as string,
    selectorCommit: body.selectorCommit as string,
    ...(generation === undefined ? {} : { generation: generation as number }),
  };
}

/**
 * see docs/specs/architecture/collaboration-authority.md — the withdrawal boundary reads the observation
 * through the ordinary fence, but an unreadable or malformed file is THIS verb's own refusal: withdrawing
 * is the one supported action that resolves a stale observation, so its refusal must stay reachable
 * instead of dead-ending in the fence's generic `collaboration.stale-binding` with no recovery. The catch
 * is narrow by construction: `observedSelector` consults its own file and nothing else, and every other
 * error is rethrown untouched.
 */
function withdrawalObservation(context: StoreContext): SelectorObservation | null {
  try {
    return observedSelector(context);
  } catch (error) {
    if (error instanceof CollaborationIdentityError && error.code === "collaboration.stale-binding") {
      withdrawalRefused(
        `The selector observation at ${join(context.harnessDir, SELECTOR_OBSERVATION_FILE)} does not read as one recorded ` +
          `observation, so no withdrawal was admitted and nothing was modified`,
        `Repair that observation file so it records repoKey and selectorCommit, or move it aside; then re-run ` +
          `mstar store collaboration withdraw --harness <abs> --operator <name> --reason <text> --out <abs>`,
      );
    }
    throw error;
  }
}

function recordObservedSelector(context: StoreContext, seen: SelectorObservation): void {
  const path = join(context.harnessDir, SELECTOR_OBSERVATION_FILE);
  const tmp = `${path}.${process.pid}.${randomUUID()}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(tmp, `${JSON.stringify({ version: 1, ...seen }, null, 2)}\n`, { mode: 0o600 });
    renameSync(tmp, path);
  } catch {
    selectorUnavailable(
      `Git read selector commit ${seen.selectorCommit}, but this checkout could not record that observation beside its harness`,
    );
  } finally {
    rmSync(tmp, { force: true });
  }
}

function remoteBindingRecorded(context: StoreContext): boolean {
  try {
    const raw: unknown = JSON.parse(readFileSync(join(context.harnessDir, COLLABORATION_BINDING_FILE), "utf8"));
    return typeof raw === "object" && raw !== null && "version" in raw && raw.version === 3;
  } catch {
    return false;
  }
}

/**
 * see docs/specs/architecture/collaboration-authority.md for the observation evidence this
 * enforces: a checkout that already saw a selector, or recorded a remote binding, never reads a
 * ref it cannot see now as a fresh absence. The recovery follows `unseen`: only a confirmed
 * absence justifies re-publication.
 */
function assertSelectorNotGone(context: StoreContext, repoKey: string, unseen: "absent" | "unavailable"): void {
  const detail =
    unseen === "absent"
      ? `the origin now publishes no ${AUTHORITY_REF}`
      : `the origin could not be asked for ${AUTHORITY_REF}`;
  const seen = observedSelector(context);
  if (seen !== null && seen.repoKey === repoKey) {
    selectorStale(
      `This checkout observed selector ${seen.selectorCommit}` +
        `${seen.generation === undefined ? "" : ` (generation ${seen.generation})`}, but ${detail}`,
      unseen === "absent" ? SELECTOR_OBSERVED_ABSENT_RECOVERY : SELECTOR_OBSERVED_UNAVAILABLE_RECOVERY,
    );
  }
  if (remoteBindingRecorded(context)) {
    selectorStale(
      `This checkout is recorded as bound to a remote selector, but ${detail}`,
      unseen === "absent" ? SELECTOR_BINDING_ABSENT_RECOVERY : SELECTOR_BINDING_UNAVAILABLE_RECOVERY,
    );
  }
}

/** note: One explicit withdrawal: what this checkout held, what it proved about the origin, and what it removed. */
export type SelectorWithdrawalReceipt = Readonly<{
  version: 1;
  kind: "collaboration-selector-withdrawal";
  repoKey: string;
  operator: string;
  reason: string;
  recordedAt: string;
  origin: Readonly<{ authorityRef: string; state: "absent" }>;
  observation: Readonly<{
    state: "withdrawn" | "absent";
    selectorCommit: string | null;
    generation: number | null;
  }>;
  binding: Readonly<{
    state: "retired" | "absent" | "retained";
    storeId: string | null;
    epoch: number | null;
    selectorCommit: string | null;
    generation: number | null;
  }>;
  outbox: Readonly<{ unsettledIntents: number; proof: "zero-unsettled" | "no-remote-binding" }>;
  /** see docs/specs/architecture/collaboration-authority.md — the files this receipt retires, named before the first removal so the record outlives them. */
  removes: readonly string[];
}>;

function withdrawalRefused(cause: string, recovery: string, details?: Record<string, unknown>): never {
  throw new CollaborationIdentityError("collaboration.withdrawal-refused", cause, recovery, details);
}

/** see packages/engine/src/kernel/collaboration-store.ts (readCollaborationBinding) — the recorded checkout binding, validated to that same contract. */
type RecordedBinding = Readonly<{
  version: 2 | 3;
  repoKey: string;
  mode: "local" | "mirror" | "remote";
  storeId: string;
  epoch: number;
  selectorCommit: string | null;
  generation: number | null;
}>;

const BINDING_SELECTOR_COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;

/**
 * note: The newest collaboration generation THIS build declares — the same ceiling
 * `COLLABORATION_MIGRATIONS` owns. It is restated here because importing that module would close a
 * kernel cycle, and a parity test pins the two together (`collaboration-identity.test.ts`).
 */
export const DECLARED_COLLABORATION_SCHEMA_VERSION = 14;

function recordedBinding(context: StoreContext, repoKey: string): RecordedBinding | null {
  const path = join(context.harnessDir, COLLABORATION_BINDING_FILE);
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    const code = error !== null && typeof error === "object" && "code" in error ? String(error.code) : "";
    if (code === "ENOENT") return null;
    withdrawalRefused(
      `The collaboration binding at ${path} cannot be read (${code || "unknown"}), so this withdrawal cannot prove what it retires`,
      "Repair or move the named binding file aside, then re-run the same store collaboration withdraw command",
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    withdrawalRefused(
      `The collaboration binding at ${path} is not readable JSON, so this withdrawal cannot prove what it retires`,
      "Recover the binding with the supported authority verb (store init / store collaboration adopt), or move it aside, then re-run the same store collaboration withdraw command",
    );
  }
  const body = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  // see packages/engine/src/kernel/collaboration-store.ts (readCollaborationBinding) — this is that
  // module's accepted shape, restated because importing it here would close a kernel cycle.
  const common =
    typeof body.repoKey === "string" &&
    typeof body.storeId === "string" &&
    typeof body.epoch === "number" &&
    Number.isSafeInteger(body.epoch) &&
    body.epoch > 0;
  const validV2 =
    body.version === 2 && (body.state === "claimed" || body.state === "active") && (body.mode === "local" || body.mode === "mirror") && common;
  const validV3 =
    body.version === 3 &&
    body.state === "active" &&
    body.mode === "remote" &&
    typeof body.selectorCommit === "string" &&
    BINDING_SELECTOR_COMMIT.test(body.selectorCommit) &&
    typeof body.generation === "number" &&
    Number.isSafeInteger(body.generation) &&
    body.generation > 0 &&
    common;
  if (!validV2 && !validV3) {
    withdrawalRefused(
      `The collaboration binding at ${path} is malformed, so this withdrawal cannot prove what it retires`,
      "Re-record the binding with the supported authority verb (store init / store collaboration adopt), or move it aside, then re-run the same store collaboration withdraw command",
    );
  }
  const binding = body as Record<string, unknown> & { version: 2 | 3; repoKey: string; mode: "local" | "mirror" | "remote"; storeId: string; epoch: number };
  if (binding.repoKey !== repoKey) {
    withdrawalRefused(
      `The collaboration binding at ${path} belongs to repository ${binding.repoKey}, not ${repoKey}, so it is not this ` +
        `checkout's binding to retire`,
      "Withdraw under the checkout that recorded the binding, or resolve the scope again with mstar harness paths; nothing was modified",
    );
  }
  return {
    version: binding.version,
    repoKey: binding.repoKey,
    mode: binding.mode,
    storeId: binding.storeId,
    epoch: binding.epoch,
    selectorCommit: typeof body.selectorCommit === "string" ? body.selectorCommit : null,
    generation: typeof body.generation === "number" ? body.generation : null,
  };
}

/** see docs/specs/architecture/collaboration-authority.md — a verified remote cache at this build's declared schema, or the refusal naming what blocks the proof. */
async function assertRemoteCacheSettled(
  repoKey: string,
  binding: RecordedBinding,
  options: { userHome?: string },
): Promise<number> {
  const dbPath = collaborationLocationOfRepoKey(repoKey, "remote", options).dbPath;
  if (!existsSync(dbPath)) {
    withdrawalRefused(
      `This checkout holds a v3 remote binding for store ${binding.storeId} epoch ${String(binding.epoch)}, but its cache ` +
        `at ${dbPath} is absent`,
      "Restore the cache this checkout's binding names, or re-run the reviewed remote bind, then re-run the same store collaboration withdraw command",
    );
  }
  let db: StoreDb;
  try {
    db = await connect(dbPath, "read", busyTimeoutMs(), { noCreate: true });
  } catch (error) {
    withdrawalRefused(
      `The remote cache at ${dbPath} cannot be read (${error instanceof Error ? error.message : String(error)})`,
      "Resolve the named condition on the cache file, then re-run the same store collaboration withdraw command",
    );
  }
  try {
    // Every read below proves the same fact, so ONE guard owns them: a schema or meta row this
    // build cannot read proves nothing about the cache, and an error escaping here would otherwise
    // be reported as an unexpected internal failure instead of a refusal.
    // see packages/engine/src/kernel/collaboration-store.ts (assertRemoteCacheIdentity)
    try {
      const tables = tableNamesOn(db);
      const schema = ((): number | null => {
        if (!tables.has("schema_version")) return null;
        const row = db.prepare("select max(version) as n from schema_version").get() as { n?: unknown } | undefined;
        return typeof row?.n === "number" && Number.isSafeInteger(row.n) ? row.n : null;
      })();
      if (schema === null || schema !== DECLARED_COLLABORATION_SCHEMA_VERSION || tables.has("remote_outbox")) {
        withdrawalRefused(
          `The cache at ${dbPath} is not readable at this build's declared schema ` +
            `(${schema === null ? "no readable schema_version" : `schema ${String(schema)}`}; this build reads ` +
            `${String(DECLARED_COLLABORATION_SCHEMA_VERSION)})`,
          schema !== null && schema > DECLARED_COLLABORATION_SCHEMA_VERSION
            ? "Use the build that wrote this cache to retire it, or re-run the reviewed remote bind from that build; then re-run the same store collaboration withdraw command"
            : "Re-run the reviewed remote bind to replace the derived cache, or restore the cache its binding names, then re-run the same store collaboration withdraw command",
        );
      }
      const meta = db
        .prepare("select repository_key, mode, store_id, authority_epoch, authority_state from collaboration_meta where id = 1")
        .get() as
        | { repository_key?: unknown; mode?: unknown; store_id?: unknown; authority_epoch?: unknown; authority_state?: unknown }
        | undefined;
      if (
        meta === undefined ||
        meta.repository_key !== repoKey ||
        meta.mode !== "remote" ||
        meta.authority_state !== "active" ||
        meta.store_id !== binding.storeId ||
        meta.authority_epoch !== binding.epoch
      ) {
        withdrawalRefused(
          `The cache at ${dbPath} is not the ACTIVE remote lane this checkout's binding names ` +
            `(${repoKey}, store ${binding.storeId} epoch ${String(binding.epoch)}); its bytes are not this checkout's to retire`,
          "Re-bind this checkout with the reviewed remote bind, or restore the cache its binding names, then re-run the same store collaboration withdraw command",
        );
      }
      return 0;
    } catch (error) {
      // see docs/specs/architecture/collaboration-authority.md — a deliberate refusal keeps its own cause and recovery; anything else is the same unproven fact.
      if (error instanceof CollaborationIdentityError) throw error;
      withdrawalRefused(
        `The cache at ${dbPath} cannot be read as the ACTIVE remote lane this checkout's binding names ` +
          `(${repoKey}, store ${binding.storeId} epoch ${String(binding.epoch)}): ${error instanceof Error ? error.message : String(error)}`,
        "Re-run the reviewed remote bind to replace the derived cache, or restore the cache its binding names, then re-run the same store collaboration withdraw command",
      );
    }
  } finally {
    db.close();
  }
}

/** see docs/specs/architecture/collaboration-authority.md — publish the receipt create-only: an existing file is never replaced, so one withdrawal keeps one record. */
function publishWithdrawalReceipt(out: string, receipt: SelectorWithdrawalReceipt): void {
  const target = resolve(out);
  const dir = dirname(target);
  const tmp = join(dir, `.${basename(target)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(tmp, `${JSON.stringify(receipt, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
    syncDirectoryEntry(dir);
    linkSync(tmp, target);
    syncDirectoryEntry(dir);
  } catch (error) {
    const code = error !== null && typeof error === "object" && "code" in error ? String(error.code) : "";
    withdrawalRefused(
      code === "EEXIST"
        ? `A file already exists at ${target}; a withdrawal receipt is create-only and never overwrites an existing file. Nothing was removed`
        : `The withdrawal receipt could not be published at ${target} (${error instanceof Error ? error.message : String(error)}). Nothing was removed`,
      "Choose a new absolute --out path and re-run the same store collaboration withdraw command",
    );
  } finally {
    try {
      rmSync(tmp, { force: true });
    } catch {
    }
  }
}

/**
 * invariant: The one supported exit from a selector observation this checkout can no longer confirm.
 * A withdrawal is admitted only when the canonical origin is reachable and publishes no
 * `AUTHORITY_REF`, the recorded observation belongs to this repository, and any v3 remote binding
 * rests on a cache with zero unsettled outbox intents. The receipt publishes create-only BEFORE the
 * first removal, so the evidence outlives the files it describes; every unprovable state refuses.
 * see docs/specs/architecture/collaboration-authority.md
 */
export async function clearSelectorObservation(
  context: StoreContext,
  request: Readonly<{ operator: string; reason: string; out: string }>,
): Promise<SelectorWithdrawalReceipt> {
  const operator = request.operator.trim();
  const reason = request.reason.trim();
  if (operator === "" || reason === "") {
    withdrawalRefused(
      "A withdrawal records who performed it and why, so --operator and --reason are both required",
      "Re-run the same store collaboration withdraw command with --operator <name> and --reason <text>",
    );
  }
  const mainRoot = mainWorktreeRoot(context.checkoutRoot ?? context.harnessDir);
  if (mainRoot === null) unresolved("Git could not name the main checkout that owns this harness");
  const identity = canonicalIdentity(mainRoot, readConfig(mainRoot).repoId);
  if (identity.origin === null) {
    withdrawalRefused(
      "This repository has no origin remote, so no canonical origin can be confirmed to publish no selector",
      "Add the canonical origin remote this repository left, then re-run the same store collaboration withdraw command",
    );
  }
  const lookup = lookupSelector(mainRoot);
  if (lookup.state === "found") {
    withdrawalRefused(
      `The canonical origin still publishes ${AUTHORITY_REF} at ${lookup.commit}, so no observation of this repository is ` +
        `confirmed absent and nothing was withdrawn`,
      `Continue under that published selector and re-run; re-publish or repair the reviewed ${AUTHORITY_REF} instead of ` +
        `withdrawing, because a withdrawal is admitted only when the origin publishes none`,
    );
  }
  if (lookup.state === "unavailable") {
    withdrawalRefused(
      `${lookup.cause}, so an outage was never read as a withdrawal and nothing was withdrawn`,
      "Restore Git access to the canonical origin, confirm it publishes no such ref, then re-run the same store collaboration withdraw command",
    );
  }
  const seen = withdrawalObservation(context);
  if (seen !== null && seen.repoKey !== identity.repoKey) {
    withdrawalRefused(
      `The selector observation beside this harness belongs to repository ${seen.repoKey}, not ${identity.repoKey}, so it ` +
        `is not this checkout's evidence to withdraw`,
      "Inspect mstar harness paths and withdraw the observation under the checkout that recorded it; nothing was modified",
    );
  }
  const binding = recordedBinding(context, identity.repoKey);
  const unsettled = binding !== null && binding.version === 3 ? await assertRemoteCacheSettled(identity.repoKey, binding, {}) : 0;
  if (unsettled > 0) {
    withdrawalRefused(
      `This checkout's remote cache still holds ${String(unsettled)} unsettled outbox intent(s); an intent may already ` +
        `have taken effect at the provider, so neither the binding nor its cached evidence is retired and nothing was withdrawn`,
      "Settle every unsettled intent through the outbox verbs its own state line names, then re-run the same store collaboration withdraw command",
      { unsettledCount: unsettled },
    );
  }
  const receipt: SelectorWithdrawalReceipt = {
    version: 1,
    kind: "collaboration-selector-withdrawal",
    repoKey: identity.repoKey,
    operator,
    reason,
    recordedAt: nowRfc3339(),
    origin: { authorityRef: AUTHORITY_REF, state: "absent" },
    observation: {
      state: seen === null ? "absent" : "withdrawn",
      selectorCommit: seen === null ? null : seen.selectorCommit,
      generation: seen === null ? null : (seen.generation ?? null),
    },
    binding:
      binding === null
        ? { state: "absent", storeId: null, epoch: null, selectorCommit: null, generation: null }
        : {
            state: binding.version === 3 ? "retired" : "retained",
            storeId: binding.storeId,
            epoch: binding.epoch,
            selectorCommit: binding.selectorCommit,
            generation: binding.generation,
          },
    outbox: { unsettledIntents: unsettled, proof: binding === null || binding.version !== 3 ? "no-remote-binding" : "zero-unsettled" },
    removes: [
      ...(seen === null ? [] : [join(context.harnessDir, SELECTOR_OBSERVATION_FILE)]),
      ...(binding !== null && binding.version === 3 ? [join(context.harnessDir, COLLABORATION_BINDING_FILE)] : []),
    ],
  };
  // see docs/specs/architecture/collaboration-authority.md — the receipt lands first, so the evidence outlives the files
  // it names; a removal failure then refuses naming a record that already exists rather than leaving an unrecorded change.
  publishWithdrawalReceipt(request.out, receipt);
  for (const path of receipt.removes) {
    try {
      rmSync(path);
    } catch (error) {
      if ((error !== null && typeof error === "object" && "code" in error ? String(error.code) : "") === "ENOENT") continue;
      withdrawalRefused(
        `The withdrawal receipt is published at ${resolve(request.out)}, but ${path} could not be removed ` +
          `(${error instanceof Error ? error.message : String(error)})`,
        "Resolve the named filesystem condition, then re-run the same store collaboration withdraw command with a new --out path",
      );
    }
  }
  if (receipt.removes.length > 0) syncDirectoryEntry(context.harnessDir);
  return receipt;
}

/**
 * see docs/specs/architecture/collaboration-authority.md — a refused selection is recorded too, so a
 * confirmation that fails after the first probe still leaves the commit this checkout saw.
 */
function confirmSelector(context: StoreContext, mainRoot: string, repoKey: string, commit: string): void {
  let confirmed: SelectorLookup;
  try {
    confirmed = lookupSelector(mainRoot);
  } catch (error) {
    recordObservedSelector(context, { repoKey, selectorCommit: commit });
    throw error;
  }
  if (confirmed.state === "found" && confirmed.commit === commit) return;
  recordObservedSelector(context, { repoKey, selectorCommit: commit });
  selectorUnavailable(
    confirmed.state === "unavailable" ? confirmed.cause : `The origin's ${AUTHORITY_REF} changed while it was being read`,
  );
}

function resolvePublishedSelector(
  context: StoreContext,
  mainRoot: string,
  repoKey: string,
  mode: CollaborationMode,
  declaredMode: string | undefined,
): CollaborationSelection | null {
  const lookup = lookupSelector(mainRoot);
  if (lookup.state !== "found") {
    if (lookup.state === "unavailable" && mode === "remote") {
      selectorUnavailable(
        `${lookup.cause}, and this checkout declares remote collaboration, which has no local authority to fall back to`,
      );
    }
    assertSelectorNotGone(context, repoKey, lookup.state);
    return null;
  }
  const commit = lookup.commit;
  let payload: unknown;
  try {
    payload = selectorPayload(mainRoot, commit);
  } catch (error) {
    recordObservedSelector(context, { repoKey, selectorCommit: commit });
    throw error;
  }
  confirmSelector(context, mainRoot, repoKey, commit);
  let selector: CollaborationSelector;
  try {
    selector = parseSelector(payload, repoKey, mode, declaredMode, context);
  } catch (error) {
    recordObservedSelector(context, { repoKey, selectorCommit: commit });
    throw error;
  }
  recordObservedSelector(context, {
    repoKey,
    selectorCommit: commit,
    generation: selector.generation,
  });
  return {
    commit,
    generation: selector.generation,
    phase: selector.phase,
    binding: selector.binding,
    previous: selector.previous,
    cutover: selector.cutover,
  };
}

function resolveMode(raw: string | undefined): CollaborationMode {
  if (raw === undefined) return "local";
  if (raw === "") {
    throw new CollaborationIdentityError(
      "collaboration.mode-required",
      `An empty [${COLLABORATION_SECTION}] mode is configured in ${MSTARC_FILE}; ` +
        "remove the line to keep the local default, or write 'mode=local', 'mode=mirror' or 'mode=remote' and re-run",
    );
  }
  if (raw === "local" || raw === "mirror" || raw === "remote") return raw;
  throw new CollaborationIdentityError(
    "collaboration.mode-invalid",
    `The [${COLLABORATION_SECTION}] mode setting in ${MSTARC_FILE} is not supported; use 'mode=local', 'mode=mirror' ` +
      `or 'mode=remote' and re-run`,
  );
}

function canonicalIdentityFromOrigin(
  repoId: string | undefined,
  origin: string | null,
): { repoKey: string; dirs: string[]; origin: string | null } {
  if (origin === null) {
    if (repoId === undefined) {
      unresolved("This repository has no origin remote and no explicit [collaboration] repo_id");
    }
    if (!SAFE_REPO_ID.test(repoId)) {
      unresolved("The [collaboration] repo_id is not a safe lower-case identifier");
    }
    return { repoKey: `id:${repoId}`, dirs: ["_id", repoId], origin };
  }
  const { host, path } = splitOrigin(origin);
  const segments = originPathSegments(path, host);
  return { repoKey: [host, ...segments].join("/"), dirs: [host, ...segments], origin };
}

function canonicalIdentity(
  mainRoot: string,
  repoId: string | undefined,
): { repoKey: string; dirs: string[]; origin: string | null } {
  return canonicalIdentityFromOrigin(repoId, readOrigin(mainRoot));
}

type GitConfigLocation = Readonly<{ configPath: string; gitDir: string }>;
type GitConfigEntry = Readonly<{ section: string; subsection: string | null; key: string; value: string }>;

function gitLocationWithoutProbe(mainRoot: string): GitConfigLocation | null {
  const dotGit = join(resolve(mainRoot), ".git");
  let stats: Stats;
  try {
    stats = lstatSync(dotGit);
  } catch {
    return null;
  }
  if (stats.isDirectory()) {
    const gitDir = resolve(dotGit);
    return { configPath: join(gitDir, "config"), gitDir };
  }
  if (!stats.isFile()) return null;
  let pointer: string;
  try {
    pointer = readFileSync(dotGit, "utf8");
  } catch {
    return null;
  }
  const match = /^gitdir:\s*(.+?)\s*$/m.exec(pointer);
  if (match?.[1] === undefined) return null;
  const gitDir = resolve(mainRoot, match[1]);
  let commonDir = gitDir;
  try {
    commonDir = resolve(gitDir, readFileSync(join(gitDir, "commondir"), "utf8").trim());
  } catch {
  }
  return { configPath: join(commonDir, "config"), gitDir };
}

function stripGitConfigComment(line: string): string {
  let inQuotes = false;
  let escaped = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (char === "\\") {
      escaped = true;
      continue;
    }
    if (char === '"') {
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && (char === "#" || char === ";")) return line.slice(0, index);
  }
  return line;
}

function parseGitConfigEntries(text: string): GitConfigEntry[] {
  const entries: GitConfigEntry[] = [];
  let section = "";
  let subsection: string | null = null;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = stripGitConfigComment(rawLine).trim();
    if (line === "") continue;
    const sectionMatch = /^\[\s*([A-Za-z0-9.-]+)(?:\s+"((?:[^"\\]|\\.)*)")?\s*\]$/.exec(line);
    if (sectionMatch !== null) {
      section = sectionMatch[1]!.toLowerCase();
      subsection = sectionMatch[2] === undefined ? null : sectionMatch[2].replace(/\\(["\\])/g, "$1");
      continue;
    }
    const assignment = /^([A-Za-z][A-Za-z0-9-]*)\s*=\s*(.*)$/.exec(line);
    if (assignment === null || section === "") continue;
    const rawValue = assignment[2]!.trim();
    const value = rawValue.length >= 2 && rawValue.startsWith('"') && rawValue.endsWith('"')
      ? rawValue.slice(1, -1).replace(/\\(["\\])/g, "$1")
      : rawValue;
    entries.push({ section, subsection, key: assignment[1]!.toLowerCase(), value });
  }
  return entries;
}

function gitConfigIncludeTarget(rawPath: string, configDir: string): string {
  const value = rawPath.trim();
  if (value === "~") return homedir();
  if (value.startsWith("~/")) return join(homedir(), value.slice(2));
  return isAbsolute(value) ? value : resolve(configDir, value);
}

function compileIncludeGlob(pattern: string, insensitive: boolean): RegExp | null {
  let expression = "";
  for (let index = 0; index < pattern.length; index += 1) {
    const char = pattern[index]!;
    if (char === "*") {
      if (pattern[index + 1] === "*") {
        expression += ".*";
        index += 1;
      } else {
        expression += "[^/]*";
      }
    } else if (char === "?") {
      expression += "[^/]";
    } else {
      expression += char.replace(/[\\^$+.()|[\]{}]/g, "\\$&");
    }
  }
  try {
    return new RegExp(`^${expression}$`, insensitive ? "i" : "");
  } catch {
    return null;
  }
}

function includeIfMatches(
  subsection: string | null,
  gitDir: string,
  branch: string | null,
  configDir: string,
): boolean {
  if (subsection === null) return false;
  const lower = subsection.toLowerCase();
  if (lower.startsWith("onbranch/i:") || lower.startsWith("onbranch:")) {
    if (branch === null) return false;
    const insensitive = lower.startsWith("onbranch/i:");
    const rawPattern = subsection.slice(insensitive ? "onbranch/i:".length : "onbranch:".length);
    const withGlob = rawPattern.endsWith("/") ? `${rawPattern}**` : rawPattern;
    const matcher = compileIncludeGlob(withGlob, insensitive);
    return matcher?.test(branch) ?? false;
  }
  const insensitive = lower.startsWith("gitdir/i:");
  if (!insensitive && !lower.startsWith("gitdir:")) return false;
  let pattern = subsection.slice(insensitive ? "gitdir/i:".length : "gitdir:".length);
  if (pattern.startsWith("~/")) pattern = join(homedir(), pattern.slice(2));
  else if (pattern.startsWith("./")) pattern = resolve(configDir, pattern.slice(2));
  else if (!isAbsolute(pattern)) pattern = resolve(configDir, pattern);
  const normalized = pattern.replace(/\\/g, "/");
  const withGlob = normalized.endsWith("/") ? `${normalized}**` : normalized;
  const matcher = compileIncludeGlob(withGlob, insensitive);
  if (matcher === null) return false;
  let canonicalGitDir = gitDir;
  try {
    canonicalGitDir = realpathSync(gitDir);
  } catch {
  }
  const normalizedGitDir = canonicalGitDir.replace(/\\/g, "/");
  return matcher.test(normalizedGitDir) || matcher.test(`${normalizedGitDir}/`);
}

function checkoutBranchWithoutProbe(gitDir: string): string | null {
  try {
    const head = readFileSync(join(gitDir, "HEAD"), "utf8");
    const match = /^ref:\s*refs\/heads\/(.+?)\s*$/.exec(head);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

function readEffectiveGitConfig(
  configPath: string,
  gitDir: string,
  branch: string | null = null,
  seen: Set<string> = new Set(),
  depth = 0,
): GitConfigEntry[] {
  if (depth > 10) return [];
  const resolvedPath = resolve(configPath);
  if (seen.has(resolvedPath)) return [];
  seen.add(resolvedPath);
  let text: string;
  try {
    text = readFileSync(resolvedPath, "utf8");
  } catch {
    return [];
  }
  const configDir = dirname(resolvedPath);
  const entries: GitConfigEntry[] = [];
  for (const entry of parseGitConfigEntries(text)) {
    const include = entry.section === "include"
      || (entry.section === "includeif" && includeIfMatches(entry.subsection, gitDir, branch, configDir));
    if (include && entry.key === "path") {
      const target = gitConfigIncludeTarget(entry.value, configDir);
      entries.push(...readEffectiveGitConfig(target, gitDir, branch, seen, depth + 1));
      continue;
    }
    entries.push(entry);
  }
  return entries;
}

/** see docs/specs/architecture/collaboration-authority.md — resolve origin from the effective config (with include/includeIf) without launching git. */
function readOriginFromConfigFile(mainRoot: string): string | null {
  const location = gitLocationWithoutProbe(mainRoot);
  if (location === null) return null;
  const entries = readEffectiveGitConfig(location.configPath, location.gitDir, checkoutBranchWithoutProbe(location.gitDir));
  const urls = entries
    .filter((entry) => entry.section === "remote" && entry.subsection === "origin" && entry.key === "url")
    .map((entry) => entry.value.trim());
  if (urls.length === 0) return null;
  if (urls.some((value) => value === "")) unresolved("The origin remote is configured with an empty URL value");
  if (new Set(urls).size > 1) unresolved("The origin remote has ambiguous multiple fetch origins");
  return urls[0]!;
}

function checkoutRootWithoutProbe(startDir: string): string {
  const start = resolve(startDir);
  let mstarcRoot: string | null = null;
  const canonical = (target: string): string => {
    try {
      return realpathSync(target);
    } catch {
      return target;
    }
  };
  for (let current = start; ;) {
    try {
      const dotGit = join(current, ".git");
      const stats = lstatSync(dotGit);
      if (stats.isDirectory()) return canonical(current);
      if (stats.isFile()) {
        const pointer = readFileSync(dotGit, "utf8");
        const match = /^gitdir:\s*(.+?)\s*$/m.exec(pointer);
        if (match?.[1] !== undefined) {
          const gitDir = resolve(current, match[1]);
          let commonDir = gitDir;
          try {
            commonDir = resolve(gitDir, readFileSync(join(gitDir, "commondir"), "utf8").trim());
          } catch {
          }
          if (basename(commonDir) === ".git") return canonical(dirname(commonDir));
        }
        return canonical(current);
      }
    } catch {
    }
    if (mstarcRoot === null && existsSync(join(current, ".mstarc"))) mstarcRoot = current;
    const parent = dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return canonical(mstarcRoot ?? start);
}

const RESERVED_AUTHORITY_BASENAMES: Readonly<Record<string, true>> = {
  "collaboration.db": true,
  "collaboration.db-wal": true,
  "collaboration.db-shm": true,
  "collaboration.db-journal": true,
};

function encodeSegment(segment: string): string {
  const escaped = RESERVED_AUTHORITY_BASENAMES[segment.toLowerCase()] === true
    ? `%${segment.charCodeAt(0).toString(16).toUpperCase()}${segment.slice(1)}`
    : segment;
  return escaped.replace(/[A-Z]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

function laneDbPath(home: string, dirs: readonly string[]): string {
  return join(home, ".mstar", "repos", ...dirs.map(encodeSegment), "collaboration.db");
}

/** Base home for collaboration lanes; `MSTAR_COLLABORATION_HOME` isolates tests and sandboxes from the real home. */
export function collaborationHome(): string {
  const override = process.env.MSTAR_COLLABORATION_HOME?.trim();
  return override !== undefined && override !== "" ? override : homedir();
}

function laneDirsOf(repoKey: string): string[] {
  if (repoKey.startsWith("id:")) {
    const repoId = repoKey.slice("id:".length);
    if (!SAFE_REPO_ID.test(repoId)) {
      unresolved(`The repository key ${JSON.stringify(repoKey)} is not a canonical 'id:<repo_id>' key`);
    }
    return ["_id", repoId];
  }
  const segments = repoKey.split("/");
  if (segments.length < 3) {
    unresolved(`The repository key ${JSON.stringify(repoKey)} is not a canonical 'host/owner/repo' key`);
  }
  for (const segment of segments) {
    if (!SAFE_SEGMENT.test(segment)) {
      unresolved(`The repository key ${JSON.stringify(repoKey)} carries an unsafe path segment`);
    }
  }
  return segments;
}

/**
 * invariant: The lane one canonical repository key names, resolved WITHOUT a checkout. A
 * cross-authority destination is addressed by its `repoKey`, so its database path must derive
 * from the key alone; `mode` stays the caller's, because a key never carries one. A key that is
 * not a canonical spelling is refused rather than path-joined, so an operator-supplied authority
 * can never name a location outside the private storage tree.
 */
export function collaborationLocationOfRepoKey(
  repoKey: string,
  mode: CollaborationMode,
  options: { userHome?: string } = {},
): CollaborationLocation {
  return { repoKey, mode, dbPath: laneDbPath(options.userHome ?? collaborationHome(), laneDirsOf(repoKey)) };
}

/**
 * invariant: The commit-boundary selector fence for one mutation. The caller already
 * resolved a selection before it opened a writer; a Git ref can move while the
 * writer waits for the database lock, so the checked commit (and the configured
 * mode) are re-proved immediately before commit. A selector payload is immutable
 * at its commit, so one live ref lookup is the whole recheck; a moved, vanished
 * or newly published ref refuses instead of letting the mutation land under a
 * selection this process no longer holds. An unreachable origin refuses a
 * mutation holding a checked selection, while one without it refuses only in
 * remote mode: a local or mirror lane's declared authority does not depend on the
 * ref. This does not make Git and SQLite atomic: it only refuses the stale window
 * it can observe.
 */
export function assertSelectionUnchanged(context: StoreContext, location: CollaborationLocation): void {
  const mainRoot = mainWorktreeRoot(context.checkoutRoot ?? context.harnessDir);
  if (mainRoot === null) unresolved("Git could not name the main checkout that owns this harness");
  if (resolveMode(readConfig(mainRoot).mode) !== location.mode) {
    selectorStale(
      `The ${MSTARC_FILE} collaboration mode changed while this mutation was being prepared (resolved ${location.mode})`,
      undefined,
      context,
    );
  }
  if (readOrigin(mainRoot) === null) {
    if (location.selection !== undefined) {
      selectorStale("an origin-less scope cannot hold a checked selector", undefined, context);
    }
    return;
  }
  const live = lookupSelector(mainRoot);
  if (location.selection !== undefined) {
    if (live.state === "unavailable") {
      selectorUnavailable(
        `This ${location.mode} operation could not re-prove ${AUTHORITY_REF} at the canonical origin, so it stopped ` +
          `without publishing further state under that selector`,
      );
    }
    if (live.state === "absent") {
      selectorStale(
        `The origin's ${AUTHORITY_REF} no longer names the checked commit ${location.selection.commit} (the ref was deleted)`,
        SELECTOR_SELECTION_ABSENT_RECOVERY,
      );
    }
    if (live.commit !== location.selection.commit) {
      selectorStale(
        `The origin's ${AUTHORITY_REF} no longer names the checked commit ${location.selection.commit} ` +
          `(it now names ${live.commit})`,
        undefined,
        context,
      );
    }
    return;
  }
  if (live.state === "found") {
    recordObservedSelector(context, { repoKey: location.repoKey, selectorCommit: live.commit });
    selectorStale(
      `The origin's ${AUTHORITY_REF} now names ${live.commit}, but this mutation was admitted without a live selector`,
      undefined,
      context,
    );
  }
  if (live.state === "unavailable" && location.mode === "remote") {
    selectorUnavailable(
      `This checkout declares remote collaboration and Git could not re-check the collaboration selector at the origin ` +
        `remote`,
    );
  }
  assertSelectorNotGone(context, location.repoKey, live.state);
}

/**
 * Canonical collaboration identity, mode and user-level database path for
 * this control harness. An absent mode selects `local`; `mirror` and `remote`
 * are declared. Every origin-backed checkout proves its selection
 * from the origin's protected selector ref first: a local/mirror checkout keeps
 * its own lane only when that live lookup confirms no selector, or cannot reach
 * the origin while this checkout has neither observed a selector nor recorded a
 * remote binding. A `remote` mode
 * requires the checked selection; a local/mirror mode that admits beside an
 * ACTIVE local/mirror selector retains that exact commit for its write fence.
 * Throws `CollaborationIdentityError`
 * on an unresolved identity or mode, a selector a `remote` lane cannot prove, or
 * a selector that disagrees with this checkout.
 */
export function resolveCollaborationLocationNoProbe(
  context: StoreContext,
  options: { userHome?: string } = {},
): CollaborationLocation {
  const mainRoot = context.checkoutRoot !== undefined
    ? resolve(context.checkoutRoot)
    : checkoutRootWithoutProbe(context.harnessDir);
  const config = readConfig(mainRoot);
  const mode = resolveMode(config.mode);
  const identity = canonicalIdentityFromOrigin(config.repoId, readOriginFromConfigFile(mainRoot));
  if (identity.origin === null && mode === "remote") {
    selectorUnavailable("This repository has no origin remote, so it cannot enroll in remote collaboration");
  }
  const home = options.userHome ?? collaborationHome();
  return { repoKey: identity.repoKey, mode, dbPath: laneDbPath(home, identity.dirs) };
}

export function resolveCollaborationLocation(
  context: StoreContext,
  options: { userHome?: string } = {},
): CollaborationLocation {
  const mainRoot = mainWorktreeRoot(context.checkoutRoot ?? context.harnessDir);
  if (mainRoot === null) unresolved("Git could not name the main checkout that owns this harness");
  const config = readConfig(mainRoot);
  const identity = canonicalIdentity(mainRoot, config.repoId);
  const mode = resolveMode(config.mode);
  let selection: CollaborationSelection | undefined;
  if (identity.origin === null) {
    if (mode === "remote") {
      selectorUnavailable("This repository has no origin remote, so it cannot enroll in remote collaboration");
    }
  } else {
    const published = resolvePublishedSelector(context, mainRoot, identity.repoKey, mode, config.mode);
    if (mode === "remote") {
      if (published === null) selectorUnavailable(`The origin remote publishes no ${AUTHORITY_REF}`);
      selection = published;
    } else if (published !== null) {
      if (published.phase === "draining") {
        selectorStale(
          `The origin publishes a draining ${AUTHORITY_REF} for this repository, so no local or mirror authority is selected`,
          `Complete the reviewed transition that draining selector records, or have the origin publish an active ` +
            `${AUTHORITY_REF}, then re-run`,
        );
      }
      selection = published;
    }
  }
  const home = options.userHome ?? collaborationHome();
  return {
    repoKey: identity.repoKey,
    mode,
    dbPath: laneDbPath(home, identity.dirs),
    ...(selection === undefined ? {} : { selection }),
  };
}
