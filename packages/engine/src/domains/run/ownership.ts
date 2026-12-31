import { resolve } from "node:path";
import { normalizeRepoPath } from "../../kernel/repo-glob.js";
import { RunError } from "./errors.js";
import type { RunLedger, RunTrack } from "./types.js";

/** Repo-relative path normalization shared by ownership and land guards. */
export function normalizePath(value: string): string {
  const normalized = normalizeRepoPath(value.trim());
  return normalized === "/" ? "" : normalized;
}

function pathsOverlap(left: string, right: string): boolean {
  const a = normalizePath(left);
  const b = normalizePath(right);
  if (a === "" || b === "") return true;
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

type Conflict = Readonly<{ trackId: string; field: "worktree" | "branch" | "owned_paths"; value: string; other: string }>;

/**
 * Find the first active track that shares a worktree, branch or owned path
 * with `candidate`. Landed tracks release their claims.
 */
export function findOwnershipConflict(ledger: RunLedger, candidate: RunTrack): Conflict | null {
  for (const other of ledger.tracks) {
    if (other.id === candidate.id) continue;
    if (other.status === "landed") continue;
    if (candidate.worktree !== null && other.worktree !== null
      && resolve(candidate.worktree) === resolve(other.worktree)) {
      return { trackId: other.id, field: "worktree", value: candidate.worktree, other: other.worktree };
    }
    if (candidate.branch !== null && other.branch !== null && candidate.branch.trim() === other.branch.trim()) {
      return { trackId: other.id, field: "branch", value: candidate.branch, other: other.branch };
    }
    for (const owned of candidate.ownedPaths) {
      for (const existing of other.ownedPaths) {
        if (pathsOverlap(owned, existing)) {
          return { trackId: other.id, field: "owned_paths", value: owned, other: existing };
        }
      }
    }
  }
  return null;
}

/** Refuse an overlapping active track with the exact conflicting track and remediation. */
export function assertNoOwnershipConflict(ledger: RunLedger, candidate: RunTrack): void {
  const conflict = findOwnershipConflict(ledger, candidate);
  if (conflict === null) return;
  const flag = conflict.field === "owned_paths" ? "--paths" : `--${conflict.field}`;
  throw new RunError(
    "run.ownership-conflict",
    `Track '${candidate.id}' conflicts with active track '${conflict.trackId}' on ${conflict.field} ` +
      `('${conflict.value}' overlaps '${conflict.other}'). Nothing was written.`,
    {
      track: candidate.id,
      conflicting_track: conflict.trackId,
      field: conflict.field,
      value: conflict.value,
      conflicting_value: conflict.other,
      recovery:
        `Choose a distinct ${conflict.field} for track '${candidate.id}', or update track '${conflict.trackId}' ` +
        `with \`mstar run track --run ${ledger.id} --track ${conflict.trackId} ${flag} <value>\` / ` +
        `\`mstar run track --run ${ledger.id} --track ${conflict.trackId} --status landed\`, then retry.`,
    },
  );
}
