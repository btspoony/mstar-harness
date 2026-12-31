/**
 * see skills/mstar-conventions/SKILL.md — pure harness directory resolution,
 * spec/plan/sdd/iteration/workflow/notes/review path composition,
 * `resolveProcessHarnessDir`, canonical `.gitignore` snippet,
 * and plan-writing path gate.
 */
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import type { ValidationResult } from "./core.js";
import type { StoreContext } from "./contracts.js";
import { CoordinationError, isNonEmptyString } from "./coordination-primitives.js";
import {
  checkoutRootOrFailure,
  gitIgnored,
  gitProbeTimeoutMs,
  mainWorktreeRoot,
  readMainWorktree,
  realpathNearest,
  type MainWorktreeInfo,
} from "./git-probe.js";
import { loadMstarc, type MstarcStringKey } from "./mstarc.js";

/** Options for `resolveHarnessDir`. */
export type ResolveHarnessDirOptions = {
  harnessDir?: string;
  workspaceRoot?: string;
  localProbe?: boolean;
};

/**
 * Resolve `{HARNESS_DIR}` per the fixed-root contract (`<git main worktree>/.mstar/`).
 */
export function resolveHarnessDir(
  startDir: string = process.cwd(),
  opts: ResolveHarnessDirOptions = {},
): string | null {
  const start = canonicalizeNearestExisting(resolve(startDir));
  if (opts.harnessDir !== undefined) return resolve(start, opts.harnessDir);
  if (opts.localProbe === true) return localHarnessProbe(start, opts.workspaceRoot);
  const gitStart = nearestExistingAncestor(start);
  const probe = checkoutRootOrFailure(gitStart);
  if (probe.failed) return null;
  if (probe.root === null) return null;
  const main = mainWorktreeRoot(gitStart);
  if (main === null) return null;
  return resolveFixedHarnessDir(main);
}

function nearestExistingAncestor(target: string): string {
  let dir = resolve(target);
  for (;;) {
    if (existsSync(dir)) return dir;
    const parent = dirname(dir);
    if (parent === dir) return dir;
    dir = parent;
  }
}

/** The one harness location: `<checkout>/.mstar` when it is an existing directory, else `null`. */
export function resolveFixedHarnessDir(checkout: string): string | null {
  const fixed = join(checkout, ".mstar");
  return isDirectory(fixed) ? fixed : null;
}

function localHarnessProbe(start: string, workspaceRoot?: string): string | null {
  const boundary = canonicalizeNearestExisting(resolve(start, workspaceRoot ?? defaultWorkspaceRoot(start)));
  let dir = start;
  for (;;) {
    if (!isAtOrBelow(dir, boundary)) return null;
    const fixed = join(dir, ".mstar");
    if (isDirectory(fixed)) return fixed;
    if (dir === boundary) return null;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Raised when a supplied scaffold root does not match the fixed location. */
export class HarnessRootRetiredError extends Error {
  readonly code = "harness.root-retired";
  constructor(
    message: string,
    readonly details: Record<string, string>,
  ) {
    super(message);
    this.name = "HarnessRootRetiredError";
  }
}

function defaultWorkspaceRoot(startDir: string): string {
  try {
    const cdup = execFileSync("git", ["rev-parse", "--show-cdup"], {
      cwd: startDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: gitProbeTimeoutMs(),
    }).trim();
    if (!cdup) return startDir;
    let boundary = startDir;
    for (const segment of cdup.split(/[\\/]/)) {
      if (segment && segment !== ".") boundary = dirname(boundary);
    }
    return resolve(boundary);
  } catch {
    // see packages/engine/src/kernel/path.ts — non-git start falls back to startDir
  }
  return startDir;
}

function isAtOrBelow(dir: string, root: string): boolean {
  const rel = relative(root, dir);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

function errorCode(error: unknown): string | undefined {
  if (error !== null && typeof error === "object" && "code" in error) {
    const code = error.code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

/**
 * The process-wide harness root: resolved from the main worktree's root,
 * never from a linked checkout's own directory.
 */
export function resolveProcessHarnessDir(cwd: string = process.cwd(), harnessDir?: string): string | null {
  if (isNonEmptyString(harnessDir)) return resolve(cwd, harnessDir);
  const start = resolve(cwd);
  const main: MainWorktreeInfo | null = readMainWorktree(start);
  if (main !== null) return resolveHarnessDir(main.root);
  for (let dir = start; ;) {
    let linked = false;
    try {
      const marker = statSync(join(dir, ".git"));
      if (marker.isDirectory()) return resolveHarnessDir(start, { localProbe: true, workspaceRoot: dir });
      linked = marker.isFile();
    } catch (error) {
      const code = errorCode(error);
      if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
    }
    if (linked) {
      throw new CoordinationError(
        "coordination.not-in-git",
        "`mstar harness paths`; pass its `controlHarnessDir` where the command takes a control root. The linked checkout's main worktree cannot be read.",
        { cwd: start, marker: join(dir, ".git") },
      );
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return resolveHarnessDir(start);
}

/**
 * `.mstarc` sub-directory override for `{X}_DIR` resolvers.
 */
export function mstarcDirOverride(harnessDir: string, key: MstarcStringKey, configRoot?: string): string | null {
  const dir = resolve(harnessDir);
  const rc = configRoot === undefined
    ? loadMstarc(dir, dirname(dir), { ignoreLanguage: true })
    : loadMstarc(join(resolve(configRoot), ".mstar"), resolve(configRoot), { ignoreLanguage: true });
  const declared = rc?.config[key];
  return declared ? resolve(rc.dir, declared) : null;
}

/** The corpus keys a tracked-dir resolver acts on. */
export type TrackedDirKey = "specsDir" | "knowledgeDir" | "adrDir" | "decisionsDir";

/** The `.mstarc` declaration and candidate chain one corpus resolution acts on. */
export type TrackedDirFact = { declared: string | null; candidates: readonly string[] };

/** Options for `resolveSpecsDir` / `resolveKnowledgeDir` / `resolveAdrDir`. */
export type ResolveSpecsDirOptions = {
  create?: boolean;
  repoRoot?: string;
  configRoot?: string;
  /**
   * see packages/engine/src/kernel/path.ts `trackedDirCandidates` — the fact the
   * caller already read, so one resolution opens `.mstarc` once; omitted means
   * this call reads it.
   */
  fact?: TrackedDirFact;
};

/**
 * Read-only candidate list a corpus resolver tests, in order.
 */
export function trackedDirCandidates(
  harnessDir: string,
  key: TrackedDirKey,
  repoRoot?: string,
  configRoot?: string,
): TrackedDirFact {
  const declared = mstarcDirOverride(harnessDir, key, configRoot);
  if (declared !== null) return { declared, candidates: [declared] };
  const root = repoRoot === undefined ? dirname(resolve(harnessDir)) : resolve(repoRoot);
  const chain =
    key === "specsDir"
      ? [[".agents", "specs"], ["docs", "specs"], ["specs"]]
      : key === "adrDir"
        ? [[".agents", "adr"], ["docs", "adr"]]
        : key === "decisionsDir"
          ? [[".agents", "decisions"], ["docs", "decisions"]]
          : [[".agents", "knowledge"]];
  return { declared: null, candidates: [...new Set(chain.map((segments) => join(root, ...segments)))] };
}

const CORPUS_DEFAULTS = { specsDir: "specs", knowledgeDir: "knowledge", adrDir: "adr", decisionsDir: "decisions" } as const;

/**
 * Resolve a corpus dir from a fact already read, so a caller that must also
 * report the candidates (a refusal) acts on the same read the resolution used.
 */
export function resolveTrackedDirFact(
  fact: TrackedDirFact,
  repoRoot: string,
  key: TrackedDirKey,
  create = true,
): string {
  const { declared, candidates } = fact;
  // see skills/mstar-conventions/references/path-resolution.md § Knowledge and ADR directories —
  // only the fallback and a declared specs dir are created; a declared knowledge/adr path is returned untouched.
  if (declared !== null) return key === "specsDir" && create ? ensureDir(declared) : declared;
  for (const candidate of candidates) {
    if (isDirectory(candidate) && hasFiles(candidate)) return candidate;
  }
  const fallback = join(repoRoot, ".agents", CORPUS_DEFAULTS[key]);
  return create ? ensureDir(fallback) : fallback;
}

/**
 * Resolve `{SPECS_DIR}` per `skills/mstar-conventions/SKILL.md`.
 */
export function resolveSpecsDir(harnessDir: string, opts: ResolveSpecsDirOptions = {}): string {
  const repoRoot = opts.repoRoot === undefined ? dirname(resolve(harnessDir)) : resolve(opts.repoRoot);
  const fact = opts.fact ?? trackedDirCandidates(harnessDir, "specsDir", repoRoot);
  return resolveTrackedDirFact(fact, repoRoot, "specsDir", opts.create !== false);
}

/** Compose `{PLAN_DIR}` from the harness dir. */
export function resolvePlanDir(harnessDir: string): string {
  const declared = mstarcDirOverride(harnessDir, "planDir");
  if (declared !== null) return declared;
  return join(resolve(harnessDir), "plans");
}

/**
 * Single safe path component for per-plan path composition (path traversal guard).
 */
export function assertSafePathComponent(value: string, what: string): void {
  if (value === "" || value === "." || value === ".." || !/^[A-Za-z0-9._-]+$/.test(value)) {
    throw new Error(
      `${what} must be a single safe path component ([A-Za-z0-9._-]+; not "", ".", "..", or containing "/" or "\\") \u2014 got ${JSON.stringify(value)}`,
    );
  }
}

/**
 * Return the first symlinked segment from `root` toward `target`, walking `..`
 * segments for configured paths outside `root`; `null` when none exists.
 */
export function findSymlinkOnPath(root: string, target: string): string | null {
  const absRoot = resolve(root);
  const absTarget = resolve(target);
  const rel = relative(absRoot, absTarget);
  if (rel === "") {
    try {
      return lstatSync(absTarget).isSymbolicLink() ? absTarget : null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR") return null;
      throw error;
    }
  }
  if (isAbsolute(rel)) {
    try {
      return lstatSync(absTarget).isSymbolicLink() ? absTarget : null;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR") return null;
      throw error;
    }
  }
  let current = absRoot;
  for (const segment of rel.split(sep).filter((part) => part !== "")) {
    if (segment === "..") {
      current = dirname(current);
      continue;
    }
    current = join(current, segment);
    try {
      if (lstatSync(current).isSymbolicLink()) return current;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR") return null;
      throw error;
    }
  }
  return null;
}

/**
 * Canonicalize `path` for containment checks when the leaf may not exist.
 */
export function canonicalizeNearestExisting(path: string): string {
  const abs = resolve(path);
  let dir = abs;
  const tail: string[] = [];
  for (;;) {
    if (existsSync(dir)) {
      try {
        return join(realpathSync(dir), ...tail);
      } catch {
        return abs;
      }
    }
    const parent = dirname(dir);
    if (parent === dir) return abs;
    tail.unshift(basename(dir));
    dir = parent;
  }
}

function sddBaseDir(harnessDir: string): string {
  const base = resolve(harnessDir);
  const declared = mstarcDirOverride(base, "sddDir");
  return declared !== null ? declared : join(base, "sdd");
}

/** Compose `{SDD_DIR}` = `{HARNESS_DIR}/sdd/<plan-id>/`. */
export function resolveSddDir(harnessDir: string, planId: string): string {
  assertSafePathComponent(planId, "planId");
  return join(sddBaseDir(harnessDir), planId);
}

/** Compose `{ITERATION_DIR}` = `{HARNESS_DIR}/iterations/`. */
export function resolveIterationDir(harnessDir: string): string {
  const declared = mstarcDirOverride(harnessDir, "iterationDir");
  if (declared !== null) return declared;
  return join(resolve(harnessDir), "iterations");
}

/** Options for `resolveKnowledgeDir` / `resolveAdrDir` / `resolveDecisionsDir`. */
export type ResolveTrackedDirOptions = ResolveSpecsDirOptions;

/** Resolve `{KNOWLEDGE_DIR}`. */
export function resolveKnowledgeDir(harnessDir: string, opts: ResolveTrackedDirOptions = {}): string {
  return resolveTrackedDir(harnessDir, opts, "knowledgeDir");
}

/** Resolve `{ADR_DIR}`. */
export function resolveAdrDir(harnessDir: string, opts: ResolveTrackedDirOptions = {}): string {
  return resolveTrackedDir(harnessDir, opts, "adrDir");
}

/** Resolve `{DECISIONS_DIR}`. */
export function resolveDecisionsDir(harnessDir: string, opts: ResolveTrackedDirOptions = {}): string {
  return resolveTrackedDir(harnessDir, opts, "decisionsDir");
}

/**
 * Resolve a tracked-result dir (`specs` / `knowledge` / `adr` / `decisions`) for a caller checkout.
 */
export function resolveTrackedResultDir(
  callerCheckoutRoot: string,
  harnessDir: string,
  key: TrackedDirKey,
): string {
  const harness = resolve(harnessDir);
  const mainRoot = mainWorktreeRoot(harness) ?? dirname(harness);
  const mainTarget = resolveTrackedDirFact(trackedDirCandidates(harness, key, mainRoot), mainRoot, key, false);
  const rel = relative(realpathNearest(mainRoot), realpathNearest(mainTarget));
  if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return mainTarget;
  const callerMainRoot = mainWorktreeRoot(callerCheckoutRoot);
  if (callerMainRoot === null || realpathNearest(callerMainRoot) !== realpathNearest(mainRoot)) return mainTarget;
  const candidate = join(callerCheckoutRoot, rel);
  return gitIgnored(callerCheckoutRoot, join(candidate, ".tracked-result-probe")) === false ? candidate : mainTarget;
}

function resolveTrackedDir(
  harnessDir: string,
  opts: ResolveTrackedDirOptions,
  key: TrackedDirKey,
): string {
  const repoRoot = opts.repoRoot === undefined ? dirname(resolve(harnessDir)) : resolve(opts.repoRoot);
  const fact = opts.fact ?? trackedDirCandidates(harnessDir, key, repoRoot, opts.configRoot);
  return resolveTrackedDirFact(fact, repoRoot, key, opts.create !== false);
}

function ensureDir(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

function resolveHarnessSubdir(
  startDir: string,
  opts: ResolveHarnessDirOptions,
  key: MstarcStringKey,
  fallback: string,
): string {
  const harness = resolveHarnessDir(startDir, opts);
  if (harness === null) {
    throw new Error(
      `harness dir not found from ${resolve(startDir)} \u2014 cannot resolve the ${fallback} dir (run \`mstar harness init\` from the repository's main worktree)`,
    );
  }
  const declared = mstarcDirOverride(harness, key);
  return declared !== null ? declared : join(resolve(harness), fallback);
}

/** Resolve `{RUNS_DIR}` — default `{HARNESS_DIR}/runs/`. */
export function resolveRunsDir(
  startDir: string = process.cwd(),
  opts: ResolveHarnessDirOptions = {},
): string {
  return resolveHarnessSubdir(startDir, opts, "runsDir", "runs");
}

/** Resolve `{NOTES_DIR}` — default `{HARNESS_DIR}/notes/` without creating it. */
export function resolveNotesDir(
  startDir: string = process.cwd(),
  opts: ResolveHarnessDirOptions = {},
): string {
  return resolveHarnessSubdir(startDir, opts, "notesDir", "notes");
}

/** Resolve `{REVIEW_DIR}` — default `{HARNESS_DIR}/reviews/`. */
export function resolveReviewDir(
  startDir: string = process.cwd(),
  opts: ResolveHarnessDirOptions = {},
): string {
  return resolveHarnessSubdir(startDir, opts, "reviewDir", "reviews");
}

/** Assignment source home descriptor. */
export type AssignmentSourceHome = {
  name: "sdd" | "iteration" | "run" | "harness";
  root: string;
  write: boolean;
};

/** Resolve the write home for assignment files of the given identity. */
export function resolveAssignmentDir(opts: {
  harnessDir: string;
  planId?: string;
  iterationId?: string;
  runId?: string;
}): string | null {
  let dir: string | null = null;
  if (opts.planId !== undefined) dir = join(resolveSddDir(opts.harnessDir, opts.planId), "assignments");
  else if (opts.iterationId !== undefined) {
    assertSafePathComponent(opts.iterationId, "iterationId");
    dir = join(resolveIterationDir(opts.harnessDir), opts.iterationId, "assignments");
  } else if (opts.runId !== undefined) {
    assertSafePathComponent(opts.runId, "runId");
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    dir = join(resolveRunsDir(opts.harnessDir, { harnessDir: opts.harnessDir }), opts.runId, "assignments");
  }
  if (dir === null) return null;
  const flatHome = join(resolve(opts.harnessDir), "assignments");
  if (canonicalizeNearestExisting(dir) === canonicalizeNearestExisting(flatHome)) {
    throw new Error(
      `assignment write home must not alias the read-only flat source ${flatHome} \u2014 got ${dir}`,
    );
  }
  return dir;
}

function assignmentWriteBases(harnessDir: string): Array<{ name: AssignmentSourceHome["name"]; root: string }> {
  const base = resolve(harnessDir);
  const rc = loadMstarc(base, dirname(base), { ignoreLanguage: true });
  const declared = (key: MstarcStringKey, fallback: string): string => {
    const value = rc?.config[key];
    return value ? resolve(rc!.dir, value) : join(base, fallback);
  };
  return [
    { name: "sdd", root: declared("sddDir", "sdd") },
    { name: "iteration", root: declared("iterationDir", "iterations") },
    { name: "run", root: declared("runsDir", "runs") },
  ];
}

/** Every assignment source home (the three write homes plus `{HARNESS_DIR}/assignments`). */
export function assignmentSourceHomes(harnessDir: string): AssignmentSourceHome[] {
  return [
    ...assignmentWriteBases(harnessDir).map((home) => ({ name: home.name, root: home.root, write: true })),
    { name: "harness", root: join(resolve(harnessDir), "assignments"), write: false },
  ];
}

/** Audit/review run depth. */
export const REVIEW_RUN_LEVELS = ["quick", "standard", "deep"] as const;
export type ReviewRunLevel = (typeof REVIEW_RUN_LEVELS)[number];

/** Fully resolved run spec. */
export type ReviewRunSpec =
  | { kind: "codebase"; level: ReviewRunLevel; round: number }
  | { kind: "pr"; n: number }
  | { kind: "branch"; slug: string }
  | { kind: "diff"; headSha?: string };

/** Request form of {@link ReviewRunSpec}. */
export type ReviewRunRequest =
  | { kind: "codebase"; level: ReviewRunLevel; round?: number }
  | { kind: "pr"; n: number }
  | { kind: "branch"; slug: string }
  | { kind: "diff"; headSha?: string };

const REVIEW_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const REVIEW_SHORT_SHA_WIDTH = 7;

export function reviewToday(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

function assertReviewDate(date: string): void {
  if (!REVIEW_DATE_RE.test(date)) {
    throw new Error(`review run dir: date must be YYYY-MM-DD \u2014 got ${JSON.stringify(date)}`);
  }
}

/** Pure run-directory name. */
export function reviewRunDirName(date: string, spec: ReviewRunSpec): string {
  assertReviewDate(date);
  switch (spec.kind) {
    case "codebase": {
      if (!REVIEW_RUN_LEVELS.includes(spec.level)) {
        throw new Error(`review run dir: level must be quick | standard | deep \u2014 got ${JSON.stringify(spec.level)}`);
      }
      if (!Number.isInteger(spec.round) || spec.round < 1) {
        throw new Error(`review run dir: codebase round must be a positive integer \u2014 got ${JSON.stringify(String(spec.round))}`);
      }
      return `${date}-codebase-${spec.level}-${spec.round}`;
    }
    case "pr":
      if (!Number.isInteger(spec.n) || spec.n < 1) {
        throw new Error(`review run dir: pr n must be a positive integer \u2014 got ${JSON.stringify(String(spec.n))}`);
      }
      return `${date}-pr${spec.n}`;
    case "branch":
      assertSafePathComponent(spec.slug, "review run dir branch slug");
      return `${date}-branch-${spec.slug}`;
    case "diff":
      if (!spec.headSha) return `${date}-diff`;
      assertSafePathComponent(spec.headSha, "review run dir diff head SHA");
      return `${date}-diff-${spec.headSha.slice(0, REVIEW_SHORT_SHA_WIDTH)}`;
  }
}

function nextCodebaseRound(reviewsDir: string, date: string, level: ReviewRunLevel): number {
  const name = new RegExp(`^${date}-codebase-${level}-(\\d+)$`);
  let entries: string[];
  try {
    entries = readdirSync(reviewsDir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") entries = [];
    else throw error;
  }
  return (
    entries.reduce((max, entry) => {
      const match = name.exec(entry);
      return match === null ? max : Math.max(max, Number(match[1]));
    }, 0) + 1
  );
}

/** Absolute run dir under `reviewsDir`. */
export function resolveReviewRunDir(opts: { reviewsDir: string; date?: string; spec: ReviewRunRequest }): string {
  const date = opts.date ?? reviewToday();
  assertReviewDate(date);
  const spec = opts.spec;
  const resolved: ReviewRunSpec =
    spec.kind === "codebase"
      ? { kind: "codebase", level: spec.level, round: spec.round ?? nextCodebaseRound(opts.reviewsDir, date, spec.level) }
      : spec;
  return join(opts.reviewsDir, reviewRunDirName(date, resolved));
}

/** Options for `resolveScaffoldDirs` / `scaffoldHarness`. */
export type ScaffoldOptions = {
  harnessDir?: string;
  decisions?: boolean;
};

/** Resolve the scaffold target dirs for `root`. */
export function resolveScaffoldDirs(
  root: string,
  options: ScaffoldOptions = {},
): { harnessDir: string; notesDir: string } {
  const start = resolve(root);
  const checkout = checkoutRootOrFailure(start);
  if (checkout.failed) {
    throw new Error(`harness.root-unresolved: Git could not answer from ${start}; refusing to scaffold a root the resolver would not adopt. Run it from the repository root after the checkout is readable.`);
  }
  const base = mainWorktreeRoot(start) ?? checkout.root ?? start;
  const harnessDir = join(base, ".mstar");
  const supplied = options.harnessDir === undefined ? undefined : canonicalizeNearestExisting(resolve(start, options.harnessDir));
  if (supplied !== undefined && supplied !== harnessDir) {
    throw new HarnessRootRetiredError(
      `The harness root is fixed at ${harnessDir}; the supplied value ${supplied} does not match. ` +
        `Recovery: drop the override \u2014 the scaffold always creates ${harnessDir}.`,
      { code: "harness-dir-override", actual: supplied, expected: harnessDir },
    );
  }
  const declaredNotesDir = mstarcDirOverride(harnessDir, "notesDir");
  const notesDir = declaredNotesDir !== null ? declaredNotesDir : join(harnessDir, "notes");
  return { harnessDir, notesDir };
}

const GITIGNORE_SNIPPET = `# Morning Star harness: the process root stays local.
# Tracked results live under .agents/ and .mstarc declares the layout.
.mstar/
`;

const GITIGNORE_PROCESS_ENTRIES: readonly string[] = GITIGNORE_SNIPPET.split("\n")
  .filter((line) => line.startsWith(".mstar/") || line.startsWith("!.mstar/"))
  .map((line) => line.trim());

/** Emit the canonical `.gitignore` snippet. */
export function emitGitignoreSnippet(): string {
  return GITIGNORE_SNIPPET;
}

const HARNESS_ROOT_DECLARATION = /^!?\/?\.mstar(?:\/|$)/;

/** Whether `content` states a harness-root declaration. */
export function hasHarnessRootDeclaration(content: string): boolean {
  return content
    .split(/\r?\n/)
    .some((line) => {
      const trimmed = line.trim();
      if (trimmed.length === 0 || trimmed.startsWith("#")) return false;
      return HARNESS_ROOT_DECLARATION.test(trimmed);
    });
}

/** Validate that `<root>/.gitignore` carries a harness ignore policy. */
export function validateGitignore(root: string): ValidationResult {
  const gitignorePath = join(resolve(root), ".gitignore");
  let content: string;
  try {
    content = readFileSync(gitignorePath, "utf8");
  } catch {
    return {
      ok: false,
      severity: "medium",
      code: "gitignore.missing",
      message: `no .gitignore found at ${gitignorePath}`,
      fix: `append the canonical snippet (emitGitignoreSnippet()) to ${gitignorePath}`,
    };
  }
  if (hasHarnessRootDeclaration(content)) {
    return {
      ok: true,
      severity: "low",
      code: "gitignore.author-declared",
      message: `.gitignore at ${gitignorePath} states a harness-root declaration \u2014 the file is author-owned and left untouched`,
    };
  }
  const lines = new Set(
    content
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0),
  );
  const missing = GITIGNORE_PROCESS_ENTRIES.filter((entry) => !lines.has(entry));
  return {
    ok: false,
    severity: "medium",
    code: "gitignore.missing-entries",
    message: `.gitignore at ${gitignorePath} is missing canonical harness ignore entries (.mstar/ set): ${missing.join(", ")}`,
    fix: `append the canonical snippet (emitGitignoreSnippet()) to ${gitignorePath}`,
  };
}

/** Plan-writing path gate: plans must live under `{PLAN_DIR}`. */
export function assertPlanWritingPath(planPath: string, harnessDir: string | null): ValidationResult {
  const planAbs = resolve(planPath);
  if (!harnessDir) {
    return {
      ok: false,
      severity: "high",
      code: "plan-path.no-harness",
      message: `persistent plan tracking is not enabled \u2014 cannot place plan ${planAbs} under {PLAN_DIR}`,
      fix: "initialize the harness (scaffoldHarness) so plans land in {PLAN_DIR}",
    };
  }
  const planDir = resolvePlanDir(harnessDir);
  const rel = relative(planDir, planAbs);
  const inside = rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
  if (!inside) {
    return {
      ok: false,
      severity: "high",
      code: "plan-path.outside-plan-dir",
      message: `plan file ${planAbs} is outside {PLAN_DIR} (${planDir})`,
      fix: `write the plan under ${planDir}`,
    };
  }
  if (existsSync(planAbs)) {
    try {
      const canonicalPlan = realpathSync(planAbs);
      const canonicalPlanDir = existsSync(planDir) ? realpathSync(planDir) : resolve(planDir);
      const canonicalRel = relative(canonicalPlanDir, canonicalPlan);
      const canonicalInside =
        canonicalRel === "" || (!canonicalRel.startsWith("..") && !isAbsolute(canonicalRel));
      if (!canonicalInside) {
        return {
          ok: false,
          severity: "high",
          code: "plan-path.symlink-escape",
          message: `plan file ${planAbs} resolves to ${canonicalPlan}, outside {PLAN_DIR} (${canonicalPlanDir})`,
          fix: `write the plan under ${planDir}`,
        };
      }
    } catch {
      // see packages/engine/src/kernel/path.ts — fallback to lexical verdict on stat race
    }
  }
  return {
    ok: true,
    severity: "low",
    code: "plan-path.ok",
    message: `plan file ${planAbs} lives under {PLAN_DIR} (${planDir})`,
  };
}

function isDirectory(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function hasFiles(dir: string): boolean {
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (hasFiles(join(dir, entry.name))) return true;
      } else if (entry.isFile()) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}
