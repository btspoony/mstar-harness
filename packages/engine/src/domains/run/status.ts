import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { gitRead } from "../../kernel/git-probe.js";
import { deliveryRef, shortBranchName } from "./delivery-proof.js";
import { mergeLockState, type MergeLockState } from "./lock.js";
import { readRunLedger, runDirOf } from "./ledger.js";
import type { RunLedger } from "./types.js";
import { scanRunOpenSteeringMemos } from "./verification.js";

export type TrackLiveState = Readonly<{
  track: string;
  worktreePresent: boolean;
  head: string | null;
  branch: string | null;
  dirty: boolean | null;
  targetHead: string | null;
}>;

export type OpenVerificationMemo = Readonly<{
  memoId: string;
  cp: string;
  cpSha: string;
  verdict: string;
  memoPath: string;
}>;

export type RunStatus = Readonly<{
  run: RunLedger;
  lock: MergeLockState;
  live: Readonly<{ tracks: TrackLiveState[] }>;
  verification: Readonly<{ manifestPath: string; present: boolean; openMemos: OpenVerificationMemo[] }>;
}>;

function liveTrackState(trackId: string, worktree: string | null, targetBranch: string): TrackLiveState {
  if (worktree === null || !existsSync(worktree)) {
    return { track: trackId, worktreePresent: false, head: null, branch: null, dirty: null, targetHead: null };
  }
  const head = gitRead(worktree, ["rev-parse", "HEAD"]) ?? null;
  const branch = gitRead(worktree, ["symbolic-ref", "--quiet", "--short", "HEAD"]) ?? null;
  const porcelain = gitRead(worktree, ["status", "--porcelain"]);
  const targetHead = deliveryRef(worktree, shortBranchName(targetBranch), true)
    ?? deliveryRef(worktree, shortBranchName(targetBranch), false)
    ?? null;
  return { track: trackId, worktreePresent: true, head, branch, dirty: porcelain === undefined ? null : porcelain.length > 0, targetHead };
}

function verificationManifestPaths(harnessDir: string, runId: string): string[] {
  const evidenceDir = join(harnessDir, "evidence", runId);
  const paths: string[] = [];
  const runLevel = join(evidenceDir, "manifest.json");
  if (existsSync(runLevel)) paths.push(runLevel);
  if (existsSync(evidenceDir)) {
    for (const entry of readdirSync(evidenceDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const planLevel = join(evidenceDir, entry.name, "manifest.json");
      if (existsSync(planLevel)) paths.push(planLevel);
    }
  }
  return paths;
}

function openVerificationMemos(harnessDir: string, runId: string): RunStatus["verification"] {
  const fallbackPath = join(harnessDir, "evidence", runId, "manifest.json");
  const manifestPaths = verificationManifestPaths(harnessDir, runId);
  const openMemos: OpenVerificationMemo[] = [];
  const seen = new Set<string>();
  for (const manifestPath of manifestPaths) {
    try {
      const parsed = JSON.parse(readFileSync(manifestPath, "utf8")) as { memos?: unknown };
      const memos = Array.isArray(parsed.memos) ? parsed.memos : [];
      for (const entry of memos) {
        if (entry === null || typeof entry !== "object") continue;
        const memo = entry as Record<string, unknown>;
        if (memo.status !== "open") continue;
        const memoId = typeof memo.memo_id === "string" ? memo.memo_id : "";
        const scopeKey = `${manifestPath}\u0000${memoId}`;
        if (seen.has(scopeKey)) continue;
        seen.add(scopeKey);
        openMemos.push({
          memoId,
          cp: typeof memo.cp === "string" ? memo.cp : "",
          cpSha: typeof memo.cp_sha === "string" ? memo.cp_sha : "",
          verdict: typeof memo.verdict === "string" ? memo.verdict : "",
          memoPath: typeof memo.memo_path === "string" ? memo.memo_path : "",
        });
      }
    } catch {}
  }
  const seenScan = new Set<string>();
  for (const memoId of scanRunOpenSteeringMemos(harnessDir, runId)) {
    if (seenScan.has(memoId) || openMemos.some((memo) => memo.memoId === memoId)) continue;
    seenScan.add(memoId);
    openMemos.push({ memoId, cp: "", cpSha: "", verdict: "", memoPath: "" });
  }
  return { manifestPath: manifestPaths[0] ?? fallbackPath, present: manifestPaths.length > 0, openMemos };
}

/** One-command cold resume: ledger + live Git + open verification memos. */
export function runStatus(harnessDir: string, runId: string): RunStatus {
  const ledger = readRunLedger(harnessDir, runId);
  return {
    run: ledger,
    lock: mergeLockState(runDirOf(harnessDir, ledger.id)),
    live: {
      tracks: ledger.tracks.map((track) => liveTrackState(track.id, track.worktree, ledger.target)),
    },
    verification: openVerificationMemos(harnessDir, ledger.id),
  };
}
