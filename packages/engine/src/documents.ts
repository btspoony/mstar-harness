/**
 * documents.ts -- Git-backed document discovery.
 *
 * The corpora (`{KNOWLEDGE_DIR}`, `{SPECS_DIR}`, `{ADR_DIR}`, `{PLAN_DIR}`,
 * `{ITERATION_DIR}`) are read directly from the roots the path resolvers
 * already own. Title, document kind, description and lifecycle come from the
 * document's path and frontmatter. `sha256` hashes the exact working-tree bytes
 * read; `commit` is HEAD only while the document is tracked at that commit and
 * unchanged in the worktree, and null otherwise (process-only roots, untracked
 * or dirty documents, no Git checkout). Nothing is registered and nothing is
 * cached, so an edit is visible on the next call.
 *
 * Identity is `rootKind` + `path`: the POSIX path of the document relative to
 * the repository that owns its root, or an absolute path when no repository
 * owns it (`commit` is then null). Symlinks are never followed: the configured
 * root itself and every component below it must be real (symlinked ancestors of
 * the root, such as a mount point or `/var` on macOS, are environment, not
 * document structure). A failed Git probe withholds the commit label instead of
 * assuming a clean tree.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { gitRead } from "./coordination.js";
import { sha256Bytes } from "./coordination-write.js";
import { extractFrontmatterAndBody, parseDocumentFrontmatter, type JsonObject } from "./document-frontmatter.js";
import { gitOutput, mainWorktreeRoot } from "./git-probe.js";
import {
  resolveAdrDir,
  resolveIterationDir,
  resolveKnowledgeDir,
  resolvePlanDir,
  resolveSpecsDir,
  resolveTrackedResultDir,
} from "./path.js";
import type { StoreContext } from "./store-db.js";

/** Configurable root a document was discovered under. */
export type DocumentRootKind = "knowledge" | "specs" | "adr" | "plans" | "iterations";

/** Document-kind vocabulary shared with the remote collaboration contract. */
export type DocumentKind = "spec" | "knowledge" | "guide" | "compass" | "plan" | "review" | "other";

/**
 * note: The ONE document-kind vocabulary: a wire shape that admits a value this
 * list omits would let a retired kind re-enter through a surface that never
 * learned it was retired.
 */
export const DOCUMENT_KIND_NAMES = ["spec", "knowledge", "guide", "compass", "plan", "review", "other"] as const;

/** Frontmatter-declared document lifecycle; a document without the key has none. */
export type DocumentLifecycle = "active" | "archived" | "superseded";

export type DocumentSummary = {
  rootKind: DocumentRootKind;
  /** POSIX path relative to the repository that owns the root; absolute when none owns it. */
  path: string;
  /** HEAD the bytes belong to: set only while tracked at HEAD and unchanged in the worktree. */
  commit: string | null;
  /** SHA-256 of the exact document bytes read. */
  sha256: string;
  title: string;
  description?: string;
  documentKind: DocumentKind;
  lifecycle?: DocumentLifecycle;
};

export type DocumentDetail = DocumentSummary & {
  /** The fenced frontmatter text as written; empty when the document has no fence. */
  frontmatterText: string;
  frontmatter: JsonObject;
  body: string;
};

export type DocumentErrorCode = "document.path-refused" | "document.missing" | "document.symlink-refused" | "document.unreadable";

export class DocumentError extends Error {
  readonly code: DocumentErrorCode;

  constructor(code: DocumentErrorCode, message: string) {
    super(`[${code}] ${message}`);
    this.name = "DocumentError";
    this.code = code;
  }
}

/**
 * One corpus location discovery could not read: an unavailable or symlinked
 * root, an unreadable directory, or a file that could not be read. A caller
 * that needs a complete corpus passes `onFailure`; discovery never decides on
 * the caller's behalf that a broken location is simply absent.
 */
export type DocumentFailure = {
  rootKind: DocumentRootKind;
  /** The path that could not be read, in the form the caller can act on. */
  path: string;
  code: DocumentErrorCode;
  message: string;
};

export type ListDocumentsOptions = {
  /** Root kinds to scan; every configured root by default. */
  rootKinds?: readonly DocumentRootKind[];
  /**
   * Receives every corpus location this listing could not read. Without it a
   * listing is best-effort (a display read lists what it can see); a validator
   * must pass it, because an unreadable corpus is not a complete one.
   */
  onFailure?: (failure: DocumentFailure) => void;
};

export type DocumentRef = {
  rootKind: DocumentRootKind;
  /** A path as `DocumentSummary.path` reports it. */
  path: string;
};

/** Root scan order; also the order of a listing with no `rootKinds` filter. */
const ROOT_ORDER: readonly DocumentRootKind[] = ["knowledge", "specs", "adr", "plans", "iterations"];
const ORDINARY_FILES: Record<string, true> = { "readme.md": true, "install.md": true, "index.md": true };
const DOCUMENT_KINDS: Record<string, true> = {
  spec: true,
  knowledge: true,
  guide: true,
  compass: true,
  plan: true,
  review: true,
  other: true,
};
const LIFECYCLES: Record<string, true> = { active: true, archived: true, superseded: true };
/** Roots that hold local execution state: never a Git document corpus. */
const PROCESS_ROOTS: Record<DocumentRootKind, boolean> = {
  knowledge: false,
  specs: false,
  adr: false,
  plans: true,
  iterations: true,
};
const COMPASS_FILE = "delivery-compass.md";

const NO_PATHS: ReadonlySet<string> = new Set();

type RootGit = { repoRoot: string; commit: string | null; tracked: ReadonlySet<string>; changed: ReadonlySet<string> };
type DocumentRead = { bytes: Buffer; text: string };

/**
 * List the documents currently under the configured roots, ordered by root kind
 * and then by path. A root that does not exist contributes nothing.
 */
export function listDocuments(context: StoreContext, options: ListDocumentsOptions = {}): DocumentSummary[] {
  const documents: DocumentSummary[] = [];
  for (const rootKind of options.rootKinds ?? ROOT_ORDER) {
    const configured = documentRoot(context, rootKind);
    const root = corpusRoot(configured);
    if (root.state === "absent") continue;
    if (root.state === "failed") {
      options.onFailure?.({ rootKind, path: configured, code: root.code, message: root.message });
      continue;
    }
    const git = rootGit(root.path, rootKind);
    for (const file of collectDocumentFiles(root.path, rootKind, "", options.onFailure)) {
      const absolute = join(root.path, file);
      const read = readDocumentFile(absolute, rootKind, root.path, git, options.onFailure);
      if (read === null) continue;
      documents.push(describe(rootKind, absolute, read, git).summary);
    }
  }
  return documents;
}

/** Read one document in full: its summary plus parsed frontmatter and body. */
export function getDocument(context: StoreContext, ref: DocumentRef): DocumentDetail {
  const configured = documentRoot(context, ref.rootKind);
  const root = corpusRoot(configured);
  // Containment is a property of the reference, not of the root's existence:
  // an ABSENT root must not turn an escaping reference into an absent document.
  // It is decided from the same repository base an existing Git-backed root
  // uses, so `../` traversal cannot hide behind a different resolution base.
  if (root.state === "absent") {
    const repoRoot = nearestRepoRoot(resolve(configured));
    documentTarget(
      resolve(configured),
      repoRoot === null ? null : { repoRoot, commit: null, tracked: NO_PATHS, changed: NO_PATHS },
      ref,
    );
  }
  if (root.state === "failed") {
    throw new DocumentError(root.code, `the ${ref.rootKind} root: ${root.message}`);
  }
  if (root.state === "absent") {
    throw new DocumentError("document.missing", `the ${ref.rootKind} root is not present; no document can be read there (nothing was written)`);
  }
  const git = rootGit(root.path, ref.rootKind);
  const target = documentTarget(root.path, git, ref);
  let info;
  try {
    info = lstatSync(target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      throw new DocumentError("document.missing", `${ref.rootKind}:${ref.path} is not present; check the path against a current listing (nothing was written)`);
    }
    throw new DocumentError("document.unreadable", `${ref.rootKind}:${ref.path} could not be inspected (${code ?? "unknown error"}); fix filesystem access and retry`);
  }
  if (info.isSymbolicLink()) {
    throw new DocumentError("document.symlink-refused", `${ref.rootKind}:${ref.path} is a symlink; discovery never follows symlinks, so point the reference at a regular file`);
  }
  if (!info.isFile()) {
    throw new DocumentError("document.path-refused", `${ref.rootKind}:${ref.path} is not a regular file; pass a markdown document path`);
  }
  // Every component between the root and the document must be a real
  // directory: a symlinked directory that stays inside the root is still a
  // followed symlink that listing never visits.
  const segments = relative(root.path, target).split(sep);
  let current = root.path;
  for (const segment of segments.slice(0, -1)) {
    current = join(current, segment);
    let linked: boolean;
    try {
      linked = lstatSync(current).isSymbolicLink();
    } catch (error) {
      throw new DocumentError("document.unreadable", `${ref.rootKind}:${ref.path} could not be inspected (${(error as NodeJS.ErrnoException).code ?? "unknown error"}); fix filesystem access and retry`);
    }
    if (linked) {
      throw new DocumentError("document.symlink-refused", `${ref.rootKind}:${ref.path} is reached through the symlink ${relative(root.path, current)}; discovery never follows symlinks, so pass a path that crosses none`);
    }
  }
  const read = readDocumentFile(target, ref.rootKind, root.path, git, undefined);
  if (read === null) {
    throw new DocumentError("document.unreadable", `${ref.rootKind}:${ref.path} is not a readable regular file; fix filesystem access and retry`);
  }
  const { summary, frontmatterText, frontmatter, body } = describe(ref.rootKind, target, read, git);
  return { ...summary, frontmatterText, frontmatter, body };
}

/** The already-resolved absolute root of one document corpus. */
function documentRoot(context: StoreContext, rootKind: DocumentRootKind): string {
  const harness = resolve(context.harnessDir);
  const repoRoot = mainWorktreeRoot(harness) ?? dirname(harness);
  const checkoutRoot = context.checkoutRoot;
  switch (rootKind) {
    case "knowledge":
      return checkoutRoot === undefined ? resolveKnowledgeDir(harness, { create: false, repoRoot }) : resolveTrackedResultDir(checkoutRoot, harness, "knowledgeDir");
    case "specs":
      return checkoutRoot === undefined ? resolveSpecsDir(harness, { create: false, repoRoot }) : resolveTrackedResultDir(checkoutRoot, harness, "specsDir");
    case "adr":
      return checkoutRoot === undefined ? resolveAdrDir(harness, { create: false, repoRoot }) : resolveTrackedResultDir(checkoutRoot, harness, "adrDir");
    case "plans":
      return resolvePlanDir(harness);
    case "iterations":
      return resolveIterationDir(harness);
  }
}

/** Repository facts of a root: its worktree top level and the commit a document may claim. */
function rootGit(root: string, rootKind: DocumentRootKind): RootGit | null {
  // One call for the common case: `rev-parse` prints the top level, then HEAD.
  const both = gitRead(root, ["rev-parse", "--show-toplevel", "HEAD"]);
  const [repoRoot, commit] = both === undefined ? [undefined, undefined] : both.split("\n");
  if (repoRoot === undefined) {
    // A checkout with no commit yet has no HEAD but still has a top level: paths
    // stay repository-relative, and the missing commit is reported as null.
    const top = gitRead(root, ["rev-parse", "--show-toplevel"]);
    return top === undefined ? null : { repoRoot: top, commit: null, tracked: NO_PATHS, changed: NO_PATHS };
  }
  // Process-only roots are local execution state even when a checkout happens
  // to track them, so they never claim a commit.
  if (commit === undefined || PROCESS_ROOTS[rootKind]) {
    return { repoRoot, commit: null, tracked: NO_PATHS, changed: NO_PATHS };
  }
  // `commit` labels a document only when HEAD holds it unchanged. Both probes
  // run from the repository root (a Git pathspec is cwd-relative, while their
  // output paths are repository-relative) and read raw `-z` bytes: trimming the
  // list would clip whitespace from a path and mislabel it.
  const scope = relative(repoRoot, root);
  const pathspec = scope === "" ? "." : scope;
  const tracked = gitOutput(repoRoot, ["ls-tree", "-r", "-z", "--full-name", "--name-only", "HEAD", "--", pathspec]);
  const changed = gitOutput(repoRoot, ["diff", "--name-only", "-z", "HEAD", "--", pathspec]);
  // A failed probe leaves the tree's cleanliness unknown; withholding the label
  // keeps dirty bytes from being paired with HEAD.
  if (tracked === undefined || changed === undefined) {
    return { repoRoot, commit: null, tracked: NO_PATHS, changed: NO_PATHS };
  }
  return { repoRoot, commit, tracked: new Set(nulSeparated(tracked)), changed: new Set(nulSeparated(changed)) };
}

/** NUL-delimited records as written; no trimming, so paths keep every character. */
function nulSeparated(output: Buffer): string[] {
  const text = output.toString("utf8");
  return text === "" ? [] : text.split("\0").filter((path) => path !== "");
}

function documentTarget(root: string, git: RootGit | null, ref: DocumentRef): string {
  // `path` is a filesystem identity: keep every character, including outer
  // whitespace a listing reported.
  const raw = ref.path;
  if (raw === "") {
    throw new DocumentError("document.path-refused", `a ${ref.rootKind} document path is required; pass the path a listing reports`);
  }
  const target = isAbsolute(raw) ? resolve(raw) : resolve(join(git === null ? root : git.repoRoot, raw));
  if (!within(resolve(root), target)) {
    throw new DocumentError("document.path-refused", `${ref.rootKind}:${raw} is outside the ${ref.rootKind} root; pass a path inside it`);
  }
  return target;
}

/** Root containment: the same path, or a path below it. */
function within(root: string, target: string): boolean {
  return target === root || target.startsWith(root + sep);
}

/**
/**
 * The repository that owns a path, probed from its nearest existing ancestor:
 * a corpus root that does not exist yet still has the repository identity an
 * existing root would report, so references resolve from the same base.
 */
function nearestRepoRoot(preferred: string): string | null {
  let current = resolve(preferred);
  while (true) {
    if (existsSync(current)) {
      const top = gitRead(current, ["rev-parse", "--show-toplevel"]);
      if (top !== undefined && top !== "") return top;
    }
    const parent = dirname(current);
    if (parent === current) return null;
    current = parent;
  }
}

/**
 * The configured root: a canonical directory, absent (`ENOENT`), or failed with
 * the refusal a reader would raise. An absent root contributes nothing; a root
 * that exists but cannot be read is reported, never read as empty.
 */
function corpusRoot(
  configured: string,
): { state: "ok"; path: string } | { state: "absent" } | { state: "failed"; code: DocumentErrorCode; message: string } {
  let info;
  try {
    info = lstatSync(configured);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return { state: "absent" };
    return { state: "failed", code: "document.unreadable", message: `the ${"root"} could not be inspected (${code ?? "unknown error"}); fix filesystem access and retry` };
  }
  if (info.isSymbolicLink()) {
    return { state: "failed", code: "document.symlink-refused", message: "the root is a symlink; discovery never follows symlinks, so declare a real directory" };
  }
  if (!info.isDirectory()) {
    return { state: "failed", code: "document.unreadable", message: "the root is not a directory; fix the corpus layout and retry" };
  }
  try {
    return { state: "ok", path: realpathSync(configured) };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    return { state: "failed", code: "document.unreadable", message: `the root could not be resolved (${code ?? "unknown error"}); fix filesystem access and retry` };
  }
}

/**
 * Every document path under `root`, root-relative and deterministic. A
 * directory that cannot be read is REPORTED, not skipped: a subtree the walk
 * could not enter is not an empty subtree.
 */
function collectDocumentFiles(
  root: string,
  rootKind: DocumentRootKind,
  relativeDir: string,
  onFailure: ((failure: DocumentFailure) => void) | undefined,
): string[] {
  const dir = relativeDir === "" ? root : join(root, relativeDir);
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    onFailure?.({
      rootKind,
      path: relativeDir === "" ? root : relativeDir,
      code: "document.unreadable",
      message: `the directory could not be listed (${code ?? "unknown error"}); fix filesystem access and retry`,
    });
    return [];
  }
  const files: string[] = [];
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const child = relativeDir === "" ? entry.name : `${relativeDir}/${entry.name}`;
    if (entry.isDirectory()) files.push(...collectDocumentFiles(root, rootKind, child, onFailure));
    else if (entry.isFile()) {
      const lower = entry.name.toLowerCase();
      if (lower.endsWith(".md") && ORDINARY_FILES[lower] !== true) files.push(child);
    }
  }
  return files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/** Read one regular file once: exact bytes for the hash, decoded text for metadata. */
function readDocumentFile(
  absolute: string,
  rootKind: DocumentRootKind,
  root: string,
  git: RootGit | null,
  onFailure: ((failure: DocumentFailure) => void) | undefined,
): DocumentRead | null {
  try {
    if (!lstatSync(absolute).isFile()) return null;
    const bytes = readFileSync(absolute);
    return { bytes, text: bytes.toString("utf8") };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    onFailure?.({
      rootKind,
      path: documentPath(absolute, git),
      code: "document.unreadable",
      message: `the document could not be read (${code ?? "unknown error"}); fix filesystem access and retry`,
    });
    return null;
  }
}

/** One read of a document: its listing summary plus the parsed document. */
function describe(
  rootKind: DocumentRootKind,
  absolute: string,
  read: DocumentRead,
  git: RootGit | null,
): { summary: DocumentSummary; frontmatterText: string; frontmatter: JsonObject; body: string } {
  const path = documentPath(absolute, git);
  const { frontmatterText, frontmatter, body } = parseDocument(read.text, path);
  const name = basename(absolute);
  const commit = git !== null && git.commit !== null && git.tracked.has(path) && !git.changed.has(path) ? git.commit : null;
  const summary: DocumentSummary = {
    rootKind,
    path,
    commit,
    sha256: sha256Bytes(read.bytes),
    title: titleOf(name, frontmatter, body),
    documentKind: kindOf(rootKind, name, frontmatter),
  };
  const description = textOf(frontmatter, "description");
  if (description !== null) summary.description = description;
  const lifecycle = lifecycleOf(frontmatter);
  if (lifecycle !== undefined) summary.lifecycle = lifecycle;
  return { summary, frontmatterText, frontmatter, body };
}

function documentPath(absolute: string, git: RootGit | null): string {
  const posix = absolute.split(sep).join("/");
  if (git === null) return posix;
  const rel = relative(git.repoRoot, absolute);
  return rel === "" || rel.startsWith("..") || isAbsolute(rel) ? posix : rel.split(sep).join("/");
}

function parseDocument(text: string, label: string): { frontmatterText: string; frontmatter: JsonObject; body: string } {
  const { frontmatter, body, fenced } = extractFrontmatterAndBody(text);
  if (!fenced) return { frontmatterText: "", frontmatter: {}, body };
  try {
    return { frontmatterText: frontmatter, frontmatter: parseDocumentFrontmatter(frontmatter, label), body };
  } catch {
    // A malformed block must not hide the document: its path and body still derive it.
    return { frontmatterText: frontmatter, frontmatter: {}, body };
  }
}

function textOf(frontmatter: JsonObject, key: string): string | null {
  const value = frontmatter[key];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** First level-1 heading outside a fenced code block. */
function firstHeading(body: string): string | null {
  let fenced = false;
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
      fenced = !fenced;
      continue;
    }
    if (fenced) continue;
    const match = /^#\s+(.+?)\s*$/.exec(line);
    if (match) return match[1]!;
  }
  return null;
}

/** Explicit title, else the body's own heading, else the file name. */
function titleOf(name: string, frontmatter: JsonObject, body: string): string {
  const declared = textOf(frontmatter, "title");
  if (declared !== null) return declared;
  const heading = firstHeading(body);
  if (heading !== null) return heading;
  return name.replace(/\.md$/i, "");
}

/** Declared `document_kind` wins; otherwise the path says what the document is. */
function kindOf(rootKind: DocumentRootKind, name: string, frontmatter: JsonObject): DocumentKind {
  const declared = textOf(frontmatter, "document_kind")?.toLowerCase() ?? null;
  if (declared !== null && Object.hasOwn(DOCUMENT_KINDS, declared)) return declared as DocumentKind;
  switch (rootKind) {
    case "knowledge":
      return "knowledge";
    case "specs":
      return "spec";
    case "plans":
      return "plan";
    case "adr":
      return "other";
    case "iterations":
      return name.toLowerCase() === COMPASS_FILE ? "compass" : "other";
  }
}

function lifecycleOf(frontmatter: JsonObject): DocumentLifecycle | undefined {
  const declared = textOf(frontmatter, "lifecycle")?.toLowerCase();
  return declared !== undefined && Object.hasOwn(LIFECYCLES, declared) ? (declared as DocumentLifecycle) : undefined;
}
