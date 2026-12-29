import { extractFrontmatterAndBody, parseDocumentFrontmatter } from "./document-frontmatter.js";
import { gitOutput } from "./git-probe.js";

const HEX_SHA_RE = /^[0-9a-f]{7,64}$/i;

export type SyncCommitResolution =
  | { status: "missing"; syncCommit: null; resolvedSha: null; headSha: string | null; driftedFiles: string[]; detail: string }
  | { status: "invalid"; syncCommit: string; resolvedSha: null; headSha: string | null; driftedFiles: string[]; detail: string }
  | { status: "diff-error"; syncCommit: string; resolvedSha: string; headSha: string; driftedFiles: string[]; detail: string }
  | { status: "stale"; syncCommit: string; resolvedSha: string; headSha: string; driftedFiles: string[]; detail: string }
  | { status: "fresh"; syncCommit: string; resolvedSha: string; headSha: string | null; driftedFiles: string[]; detail: string };

/** Normalize a covered path or trailing glob pattern into a repo-relative POSIX prefix. */
export function normalizeCoveredPath(raw: string): string {
  return raw
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/\/\*\*$/, "")
    .replace(/\/\*$/, "")
    .replace(/\/+$/, "");
}

/** True when a repo-relative file path equals or sits inside any declared covered prefix. */
export function matchesCoveredPath(filePath: string, coveredPaths: readonly string[]): boolean {
  const normalizedFile = filePath.replace(/\\/g, "/").replace(/^\.\//, "");
  return coveredPaths.some((covered) => {
    const prefix = normalizeCoveredPath(covered);
    return prefix !== "" && (normalizedFile === prefix || normalizedFile.startsWith(`${prefix}/`));
  });
}

/** Extract `sync_commit` from SKILL.md YAML frontmatter, falling back to a body `sync_commit:` line. */
export function extractSyncCommit(skillMdContent: string, source = "SKILL.md"): string | null {
  try {
    const { frontmatter, body } = extractFrontmatterAndBody(skillMdContent);
    if (frontmatter.trim() !== "") {
      const parsed = parseDocumentFrontmatter(frontmatter, source);
      const fmValue = parsed.sync_commit;
      if (typeof fmValue === "string" && fmValue.trim() !== "") {
        return fmValue.trim();
      }
    }
    const bodyMatch = /^\s*(?:[-*+]\s+)?sync_commit\s*:\s*(\S+)/im.exec(body);
    return bodyMatch?.[1]?.trim() || null;
  } catch {
    const fallbackMatch = /^\s*(?:[-*+]\s+)?sync_commit\s*:\s*(\S+)/im.exec(skillMdContent);
    return fallbackMatch?.[1]?.trim() || null;
  }
}

function resolveGitHead(projectDir: string): string | null {
  try {
    const out = gitOutput(projectDir, ["rev-parse", "HEAD"]);
    const sha = out?.toString("utf8").trim() ?? "";
    return HEX_SHA_RE.test(sha) ? sha : null;
  } catch {
    return null;
  }
}

/** Resolve a `sync_commit` SHA and report files changed under `coveredPaths` between `sync_commit..HEAD`. */
export function resolveSyncCommitDrift(
  projectDir: string,
  syncCommit: string | null,
  coveredPaths: readonly string[],
  headShaOverride?: string | null,
): SyncCommitResolution {
  const headSha = headShaOverride !== undefined ? headShaOverride : resolveGitHead(projectDir);
  if (syncCommit === null || syncCommit.trim() === "" || syncCommit === "unpinned") {
    return {
      status: "missing",
      syncCommit: null,
      resolvedSha: null,
      headSha,
      driftedFiles: [],
      detail: syncCommit === "unpinned" ? "sync_commit is unpinned" : "Missing sync_commit",
    };
  }
  const trimmed = syncCommit.trim();
  if (!HEX_SHA_RE.test(trimmed)) {
    return {
      status: "invalid",
      syncCommit: trimmed,
      resolvedSha: null,
      headSha,
      driftedFiles: [],
      detail: `sync_commit "${trimmed}" is not a valid commit SHA (expected 7-64 hex characters)`,
    };
  }
  let resolvedSyncSha: string | null = null;
  try {
    const out = gitOutput(projectDir, ["rev-parse", "--verify", `${trimmed}^{commit}`]);
    const text = out?.toString("utf8").trim() ?? "";
    resolvedSyncSha = text !== "" ? text : null;
  } catch {
    resolvedSyncSha = null;
  }
  if (resolvedSyncSha === null) {
    return {
      status: "invalid",
      syncCommit: trimmed,
      resolvedSha: null,
      headSha,
      driftedFiles: [],
      detail: `sync_commit "${trimmed}" does not resolve to a commit in ${projectDir}`,
    };
  }
  if (headSha === null || resolvedSyncSha === headSha) {
    return {
      status: "fresh",
      syncCommit: trimmed,
      resolvedSha: resolvedSyncSha,
      headSha,
      driftedFiles: [],
      detail: headSha === null ? "No git HEAD available for drift comparison" : "sync_commit matches HEAD",
    };
  }
  let changedFiles: string[] = [];
  try {
    const out = gitOutput(projectDir, ["diff", "--name-only", "--relative", `${resolvedSyncSha}..${headSha}`, "--", "."]);
    if (out === undefined) {
      return {
        status: "diff-error",
        syncCommit: trimmed,
        resolvedSha: resolvedSyncSha,
        headSha,
        driftedFiles: [],
        detail: `git diff --name-only --relative ${resolvedSyncSha}..${headSha} -- . exited with a non-zero status`,
      };
    }
    changedFiles = out
      .toString("utf8")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line !== "");
  } catch (error) {
    return {
      status: "diff-error",
      syncCommit: trimmed,
      resolvedSha: resolvedSyncSha,
      headSha,
      driftedFiles: [],
      detail: error instanceof Error ? error.message : String(error),
    };
  }
  const scope = coveredPaths.map(normalizeCoveredPath).filter((entry) => entry !== "");
  const driftedFiles = scope.length > 0 ? changedFiles.filter((file) => matchesCoveredPath(file, scope)) : changedFiles;
  if (driftedFiles.length > 0) {
    return {
      status: "stale",
      syncCommit: trimmed,
      resolvedSha: resolvedSyncSha,
      headSha,
      driftedFiles,
      detail: `${driftedFiles.length} file(s) drifted between ${trimmed} and ${headSha}`,
    };
  }
  return {
    status: "fresh",
    syncCommit: trimmed,
    resolvedSha: resolvedSyncSha,
    headSha,
    driftedFiles: [],
    detail: `No covered-path drift between ${trimmed} and ${headSha}`,
  };
}
