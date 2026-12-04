import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { gitRead } from "./coordination.js";
import { sha256Bytes } from "./coordination-write.js";
import {
  DocumentFrontmatterError,
  extractFrontmatterAndBody,
  parseDocumentFrontmatter,
  type JsonObject,
} from "./document-frontmatter.js";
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

/**
 * why: a compass states its own iteration, so `iterationId` comes from its
 * frontmatter and never from the directory the file sits in.
 */
export type DocumentSummary = {
  rootKind: DocumentRootKind;
  path: string;
  commit: string | null;
  sha256: string;
  title: string;
  description?: string;
  documentKind: DocumentKind;
  lifecycle?: DocumentLifecycle;
  iterationId?: string;
};

export type DocumentDetail = DocumentSummary & {
  frontmatterText: string;
  frontmatter: JsonObject;
  body: string;
};

export type DocumentErrorCode = "document.path-refused" | "document.missing" | "document.symlink-refused" | "document.unreadable";

/** why: `detail` repeats the message without the `[code]` prefix, for channels that carry the code themselves. */
export class DocumentError extends Error {
  readonly code: DocumentErrorCode;
  readonly detail: string;

  constructor(code: DocumentErrorCode, detail: string) {
    super(`[${code}] ${detail}`);
    this.name = "DocumentError";
    this.code = code;
    this.detail = detail;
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
  path: string;
  code: DocumentErrorCode;
  message: string;
};

export type ListDocumentsOptions = {
  rootKinds?: readonly DocumentRootKind[];
  onFailure?: (failure: DocumentFailure) => void;
};

/**
 * why: `path` is corpus-relative as a listing reports it, unless `declared` is
 * set -- then it is the harness-relative pointer a store recorded.
 */
export type DocumentRef = {
  rootKind: DocumentRootKind;
  path: string;
  declared?: true;
};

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
const PROCESS_ROOTS: Record<DocumentRootKind, boolean> = {
  knowledge: false,
  specs: false,
  adr: false,
  plans: true,
  iterations: true,
};
const COMPASS_FILE = "delivery-compass.md";

/** Largest document discovery loads; a bigger file is reported as unreadable, never hashed whole. */
export const MAX_DOCUMENT_BYTES = 1024 * 1024;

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
    const git = rootGit(root.path, rootKind, options.onFailure);
    for (const file of collectDocumentFiles(root.path, rootKind, "", git, options.onFailure)) {
      const absolute = join(root.path, file);
      const read = readDocumentFile(absolute, rootKind, root.path, git, options.onFailure);
      if (read === null) continue;
      let summary: DocumentSummary;
      try {
        summary = describe(rootKind, absolute, read, git).summary;
      } catch (error) {
        if (!(error instanceof DocumentError)) throw error;
        options.onFailure?.({ rootKind, path: documentPath(absolute, git), code: error.code, message: error.detail });
        continue;
      }
      documents.push(summary);
    }
  }
  return documents;
}

/**
 * Read one document in full: its summary plus parsed frontmatter and body.
 * A `declared` ref is the harness-relative pointer a store recorded, so it may
 * name a file outside the configured roots; the summary still reports its path
 * the way discovery does, so declared and discovered identities compare.
 * Frontmatter the reader refuses is an unreadable document, never a valid one
 * without metadata.
 */
export function getDocument(context: StoreContext, ref: DocumentRef): DocumentDetail {
  if (ref.declared === true) return readDeclaredDocument(context, ref);
  const configured = documentRoot(context, ref.rootKind);
  const root = corpusRoot(configured);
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
  const gitFailures: DocumentFailure[] = [];
  const git = rootGit(root.path, ref.rootKind, (failure) => gitFailures.push(failure));
  const [gitFailure] = gitFailures;
  if (gitFailure !== undefined) throw new DocumentError(gitFailure.code, `${ref.rootKind}: ${gitFailure.message}`);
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
  const failures: DocumentFailure[] = [];
  const read = readDocumentFile(target, ref.rootKind, root.path, git, (failure) => failures.push(failure));
  if (read === null) {
    const reason = failures[0]?.message ?? "is not a readable regular file; fix filesystem access and retry";
    throw new DocumentError("document.unreadable", `${ref.rootKind}:${ref.path}: ${reason}`);
  }
  const { summary, frontmatterText, frontmatter, body } = describe(ref.rootKind, target, read, git);
  return { ...summary, frontmatterText, frontmatter, body };
}

function readDeclaredDocument(context: StoreContext, ref: DocumentRef): DocumentDetail {
  const harness = resolve(context.harnessDir);
  let base: string;
  try {
    base = realpathSync(harness);
  } catch {
    base = harness;
  }
  const target = resolve(base, ref.path);
  if (!within(base, target)) {
    throw new DocumentError("document.path-refused", `${ref.rootKind}:${ref.path} is outside the harness root; pass the harness-relative pointer the store recorded`);
  }
  let info;
  try {
    info = lstatSync(target);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      throw new DocumentError("document.missing", `${ref.rootKind}:${ref.path} is not present; check the pointer against the document it records (nothing was written)`);
    }
    throw new DocumentError("document.unreadable", `${ref.rootKind}:${ref.path} could not be inspected (${code ?? "unknown error"}); fix filesystem access and retry`);
  }
  if (info.isSymbolicLink()) {
    throw new DocumentError("document.symlink-refused", `${ref.rootKind}:${ref.path} is a symlink; discovery never follows symlinks, so point the record at a regular file`);
  }
  if (!info.isFile()) {
    throw new DocumentError("document.path-refused", `${ref.rootKind}:${ref.path} is not a regular file; record a markdown document pointer`);
  }
  let canonical: string;
  try {
    canonical = realpathSync(target);
  } catch (error) {
    throw new DocumentError("document.unreadable", `${ref.rootKind}:${ref.path} could not be resolved (${(error as NodeJS.ErrnoException).code ?? "unknown error"}); fix filesystem access and retry`);
  }
  if (canonical !== target) {
    throw new DocumentError("document.symlink-refused", `${ref.rootKind}:${ref.path} is reached through a symlink; discovery never follows symlinks, so record a pointer that crosses none`);
  }
  const failures: DocumentFailure[] = [];
  const git = rootGit(dirname(target), ref.rootKind, (failure) => failures.push(failure));
  const read = readDocumentFile(target, ref.rootKind, base, git, (failure) => failures.push(failure));
  if (read === null) {
    const reason = failures[0]?.message ?? "is not a readable regular file; fix filesystem access and retry";
    throw new DocumentError("document.unreadable", `${ref.rootKind}:${ref.path}: ${reason}`);
  }
  const { summary, frontmatterText, frontmatter, body } = describe(ref.rootKind, target, read, git);
  return { ...summary, frontmatterText, frontmatter, body };
}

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

function rootGit(
  root: string,
  rootKind: DocumentRootKind,
  onFailure: ((failure: DocumentFailure) => void) | undefined,
): RootGit | null {
  const both = gitRead(root, ["rev-parse", "--show-toplevel", "HEAD"]);
  const [repoRoot, commit] = both === undefined ? [undefined, undefined] : both.split("\n");
  if (repoRoot === undefined) {
    const top = gitRead(root, ["rev-parse", "--show-toplevel"]);
    return top === undefined ? null : { repoRoot: top, commit: null, tracked: NO_PATHS, changed: NO_PATHS };
  }
  if (commit === undefined || PROCESS_ROOTS[rootKind]) {
    return { repoRoot, commit: null, tracked: NO_PATHS, changed: NO_PATHS };
  }
  const scope = relative(repoRoot, root);
  const pathspec = scope === "" ? "." : scope;
  const tracked = gitOutput(repoRoot, ["ls-tree", "-r", "-z", "--full-name", "--name-only", "HEAD", "--", pathspec]);
  const changed = gitOutput(repoRoot, ["diff", "--name-only", "-z", "HEAD", "--", pathspec]);
  if (tracked === undefined || changed === undefined) {
    onFailure?.({
      rootKind,
      path: root,
      code: "document.unreadable",
      message: "the tracked and clean state of this root could not be read (git ls-tree/diff failed); fix Git access and retry",
    });
    return { repoRoot, commit: null, tracked: NO_PATHS, changed: NO_PATHS };
  }
  return { repoRoot, commit, tracked: new Set(nulSeparated(tracked)), changed: new Set(nulSeparated(changed)) };
}

function nulSeparated(output: Buffer): string[] {
  const text = output.toString("utf8");
  return text === "" ? [] : text.split("\0").filter((path) => path !== "");
}

function documentTarget(root: string, git: RootGit | null, ref: DocumentRef): string {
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

function within(root: string, target: string): boolean {
  return target === root || target.startsWith(root + sep);
}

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

function collectDocumentFiles(
  root: string,
  rootKind: DocumentRootKind,
  relativeDir: string,
  git: RootGit | null,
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
    const child = relativeDir === "" ? entry.name : `${relativeDir}/${entry.name}`;
    if (entry.isSymbolicLink()) {
      onFailure?.({
        rootKind,
        path: documentPath(join(root, child), git),
        code: "document.symlink-refused",
        message: "the entry is a symlink; discovery never follows symlinks, so declare a real file",
      });
      continue;
    }
    if (entry.isDirectory()) files.push(...collectDocumentFiles(root, rootKind, child, git, onFailure));
    else if (entry.isFile()) {
      const lower = entry.name.toLowerCase();
      if (lower.endsWith(".md") && ORDINARY_FILES[lower] !== true) files.push(child);
    } else {
      onFailure?.({
        rootKind,
        path: documentPath(join(root, child), git),
        code: "document.unreadable",
        message: "the entry is not a regular file or directory; discovery reads neither",
      });
    }
  }
  return files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function readDocumentFile(
  absolute: string,
  rootKind: DocumentRootKind,
  root: string,
  git: RootGit | null,
  onFailure: ((failure: DocumentFailure) => void) | undefined,
): DocumentRead | null {
  const fail = (message: string): null => {
    onFailure?.({ rootKind, path: documentPath(absolute, git), code: "document.unreadable", message });
    return null;
  };
  let info;
  try {
    info = lstatSync(absolute);
  } catch (error) {
    return fail(`the document could not be read (${(error as NodeJS.ErrnoException).code ?? "unknown error"}); fix filesystem access and retry`);
  }
  if (!info.isFile()) return fail("the entry is not a regular file; discovery reads regular files only");
  if (info.size > MAX_DOCUMENT_BYTES) {
    return fail(`the document is larger than ${MAX_DOCUMENT_BYTES} bytes; split it or raise the bound before reading it`);
  }
  try {
    const bytes = readFileSync(absolute);
    if (bytes.length > MAX_DOCUMENT_BYTES) {
      return fail(`the document grew past ${MAX_DOCUMENT_BYTES} bytes while it was read; retry once it stops changing`);
    }
    return { bytes, text: bytes.toString("utf8") };
  } catch (error) {
    return fail(`the document could not be read (${(error as NodeJS.ErrnoException).code ?? "unknown error"}); fix filesystem access and retry`);
  }
}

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
  const iterationId = textOf(frontmatter, "iteration_id");
  if (iterationId !== null) summary.iterationId = iterationId;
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
  } catch (error) {
    const parser = error instanceof DocumentFrontmatterError;
    const reason = parser ? error.message : `${label}: ${error instanceof Error ? error.message : String(error)}`;
    throw new DocumentError("document.unreadable", `frontmatter is not parseable (${reason}); fix the frontmatter and retry`);
  }
}

function textOf(frontmatter: JsonObject, key: string): string | null {
  const value = frontmatter[key];
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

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

function titleOf(name: string, frontmatter: JsonObject, body: string): string {
  const declared = textOf(frontmatter, "title");
  if (declared !== null) return declared;
  const heading = firstHeading(body);
  if (heading !== null) return heading;
  return name.replace(/\.md$/i, "");
}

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
