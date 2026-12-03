/**
 * git-input-pin.ts -- freeze plan inputs to Git facts.
 *
 * A pin names one commit and, for every input, its repository-relative path and
 * the SHA-256 of the exact `<commit>:<path>` blob. Reading the blob (never the
 * working tree, never trimmed text) is what makes a prepared execution
 * reproducible: an edited input is drift to report, not bytes to pick up.
 *
 * The module imports no store, catalog or execution module. Callers serialize
 * the pin into their own column and hand it back through `readGitInputPin`.
 */
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { sha256Bytes } from "./coordination-write.js";
import { checkoutRoot, gitOutput, realpathNearest } from "./git-probe.js";

/** One pinned input: repository-relative path plus the SHA-256 of its blob. */
export type GitInputRef = { path: string; sha256: string };

/** A prepared execution's frozen Git inputs, read at exactly one commit. */
export type GitInputPin = { commit: string; inputs: GitInputRef[] };

export type GitInputPinErrorCode =
  | "git-input-pin.commit-unavailable"
  | "git-input-pin.input-missing"
  | "git-input-pin.path-refused"
  | "git-input-pin.malformed";

/** Refusal of a freeze or of an unreadable stored pin; the code is the contract. */
export class GitInputPinError extends Error {
  readonly code: GitInputPinErrorCode;

  constructor(code: GitInputPinErrorCode, message: string) {
    super(message);
    this.name = "GitInputPinError";
    this.code = code;
  }
}

/** `ok`, a commit this checkout cannot resolve, or the inputs that no longer match. */
export type GitInputPinCheck =
  | { state: "ok" }
  | { state: "commit-unavailable"; commit: string }
  | { state: "changed"; changed: string[]; missing: string[] };

const COMMIT_PATTERN = /^[0-9a-f]{40,64}$/;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;

/** The canonical start directory plus the caller's spelling of the checkout root; both absolute. */
type RootSpelling = { start: string; checkoutAlias: string };

/**
 * An absolute input written under the caller's checkout alias maps onto the
 * canonical checkout; an absolute input already under the canonical checkout
 * is kept as written.
 */
function rebase(repoRoot: string, spelling: RootSpelling, path: string): string {
  const absolute = resolve(path);
  if (absolute === repoRoot || absolute.startsWith(repoRoot + sep)) return absolute;
  if (absolute !== spelling.checkoutAlias && !absolute.startsWith(spelling.checkoutAlias + sep)) return absolute;
  return join(repoRoot, relative(spelling.checkoutAlias, absolute));
}

/** A path resolved lexically against the checkout, or a refusal when it leaves `repoRoot`. */
function repositoryPath(repoRoot: string, spelling: RootSpelling, path: string): string {
  // Lexical only: a pin names the path Git stored. Rewriting the checkout's own
  // alias prefix is safe; following an input's working-tree symlink would pin
  // its target path and blob instead.
  const target = isAbsolute(path) ? rebase(repoRoot, spelling, path) : resolve(spelling.start, path);
  if (path === "" || (target !== repoRoot && !target.startsWith(repoRoot + sep))) {
    throw new GitInputPinError(
      "git-input-pin.path-refused",
      `${path} is outside the checkout at ${repoRoot}; pin repository-relative input paths`,
    );
  }
  return relative(repoRoot, target);
}

/**
 * The caller's spelling of the checkout root: the requested start directory
 * minus the canonical subdirectory it names relative to the checkout. A root
 * whose canonical form leaves the checkout keeps that canonical form.
 */
function rootSpelling(repoRoot: string, root: string): RootSpelling {
  const start = realpathNearest(root);
  const requested = resolve(root);
  const suffix = relative(repoRoot, start);
  if (suffix === "") return { start, checkoutAlias: requested };
  if (!requested.endsWith(sep + suffix)) return { start, checkoutAlias: start };
  return { start, checkoutAlias: requested.slice(0, requested.length - suffix.length - sep.length) };
}

/** The exact bytes of one path at one commit; `undefined` when the commit lacks it. */
function blobAt(repoRoot: string, commit: string, path: string): Buffer | undefined {
  return gitOutput(repoRoot, ["cat-file", "blob", `${commit}:${path}`]);
}

function headCommit(repoRoot: string): string {
  const output = gitOutput(repoRoot, ["rev-parse", "--verify", "HEAD^{commit}"]);
  const commit = output?.toString("utf8").trim() ?? "";
  if (!COMMIT_PATTERN.test(commit)) {
    throw new GitInputPinError(
      "git-input-pin.commit-unavailable",
      `${repoRoot} has no commit to pin; a checkout with no HEAD cannot freeze inputs`,
    );
  }
  return commit;
}

/**
 * Freeze `paths` at the checkout's HEAD commit. Paths are resolved lexically
 * against the checkout: relative paths from the canonical start directory, and
 * absolute paths either under the caller's (possibly symlinked) checkout alias
 * -- anywhere in the checkout, not only below `root` -- or already under the
 * canonical checkout. They are reduced to repository-relative form, deduped and
 * sorted. Every input must exist at that commit, and a committed symlink is
 * pinned by its own path and link blob -- never by the working-tree target.
 */
export function freezeGitInputs(root: string, paths: readonly string[]): GitInputPin {
  const repoRoot = checkoutRoot(root);
  if (repoRoot === null) {
    throw new GitInputPinError(
      "git-input-pin.commit-unavailable",
      `${root} is not a Git checkout; a pin needs the repository that holds the inputs`,
    );
  }
  const commit = headCommit(repoRoot);
  const spelling = rootSpelling(repoRoot, root);
  const inputs: GitInputRef[] = [];
  for (const path of [...new Set(paths.map((path) => repositoryPath(repoRoot, spelling, path)))].sort()) {
    const blob = blobAt(repoRoot, commit, path);
    if (blob === undefined) {
      throw new GitInputPinError(
        "git-input-pin.input-missing",
        `${path} is not in commit ${commit}; commit the input before freezing it`,
      );
    }
    inputs.push({ path, sha256: sha256Bytes(blob) });
  }
  return { commit, inputs };
}

/**
 * The pin a stored column holds: `null` when no pin was recorded, the pin when
 * it parses, a refusal when the value could not have been written by a freeze.
 */
export function readGitInputPin(json: string | null | undefined): GitInputPin | null {
  if (json === null || json === undefined || json.trim() === "") return null;
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new GitInputPinError("git-input-pin.malformed", "the stored input pin is not JSON");
  }
  if (typeof value !== "object" || value === null) {
    throw new GitInputPinError("git-input-pin.malformed", "the stored input pin is not an object");
  }
  const { commit, inputs } = value as { commit?: unknown; inputs?: unknown };
  if (typeof commit !== "string" || !COMMIT_PATTERN.test(commit) || !Array.isArray(inputs)) {
    throw new GitInputPinError("git-input-pin.malformed", "the stored input pin needs a commit and an input list");
  }
  const read: GitInputRef[] = [];
  for (const entry of inputs as unknown[]) {
    const input = entry as { path?: unknown; sha256?: unknown };
    if (
      typeof input?.path !== "string" ||
      input.path === "" ||
      typeof input.sha256 !== "string" ||
      !SHA256_PATTERN.test(input.sha256)
    ) {
      throw new GitInputPinError("git-input-pin.malformed", "every pinned input needs a path and a sha256");
    }
    // A stored path is repository-relative; an absolute or escaping path was
    // never produced by a freeze, so it is refused before any blob is read.
    if (input.path.startsWith("/") || input.path.split("/").includes("..")) {
      throw new GitInputPinError(
        "git-input-pin.path-refused",
        `${input.path} is outside the checkout; pinned inputs are repository-relative`,
      );
    }
    read.push({ path: input.path, sha256: input.sha256 });
  }
  return { commit, inputs: read };
}

/**
 * Check a pin against the checkout: the frozen commit must exist, and every
 * input must still hash to the pinned SHA-256 at that commit. The working tree
 * is never consulted, so later commits and edits do not invalidate a pin.
 */
export function verifyGitInputPin(root: string, pin: GitInputPin): GitInputPinCheck {
  const repoRoot = checkoutRoot(root);
  if (repoRoot === null || gitOutput(repoRoot, ["cat-file", "-e", `${pin.commit}^{commit}`]) === undefined) {
    return { state: "commit-unavailable", commit: pin.commit };
  }
  const changed: string[] = [];
  const missing: string[] = [];
  for (const input of pin.inputs) {
    const blob = blobAt(repoRoot, pin.commit, input.path);
    if (blob === undefined) missing.push(input.path);
    else if (sha256Bytes(blob) !== input.sha256) changed.push(input.path);
  }
  return changed.length === 0 && missing.length === 0 ? { state: "ok" } : { state: "changed", changed, missing };
}
