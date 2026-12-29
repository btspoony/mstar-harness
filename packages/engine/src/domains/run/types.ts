export const RUN_MODES = ["single", "multi", "stack"] as const;
export type RunMode = (typeof RUN_MODES)[number];
export const TRACK_STATUSES = ["planned", "active", "blocked", "landed"] as const;
export type TrackStatus = (typeof TRACK_STATUSES)[number];
export const RUN_OUTCOMES = ["completed", "stopped", "failed"] as const;
export type RunOutcome = (typeof RUN_OUTCOMES)[number];

export type LandedRecord = Readonly<{
  mergeCommit: string;
  target: string;
  route: string;
  landedAt: string;
}>;

export type RunTrack = {
  id: string;
  worktree: string | null;
  branch: string | null;
  ownedPaths: string[];
  dependsOn: string[];
  status: TrackStatus;
  pr: number | null;
  head: string | null;
  landed: LandedRecord | null;
};

export type RunLedger = {
  version: 1;
  id: string;
  createdAt: string;
  updatedAt: string;
  base: string;
  target: string;
  mode: RunMode;
  plan: string | null;
  status: "active" | RunOutcome;
  archived: { outcome: RunOutcome; reason: string; archivedAt: string } | null;
  tracks: RunTrack[];
};
