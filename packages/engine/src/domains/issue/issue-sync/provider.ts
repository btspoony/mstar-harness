/** Provider-neutral native records read from GitHub or Linear by the host. */
export type SyncProvider = "github" | "linear";

export type NativeIssueRecord = {
  kind?: "issue";
  provider?: SyncProvider;
  externalId: string;
  url?: string;
  title: string;
  body?: string;
  state: string;
  updatedAt: string;
  labels?: string[];
  milestoneId?: string | null;
};

export type NativeMilestoneRecord = {
  kind: "milestone";
  provider?: SyncProvider;
  externalId: string;
  url?: string;
  name: string;
  state: string;
  updatedAt: string;
};

export type NativeRecord = NativeIssueRecord | NativeMilestoneRecord;

/** Canonical open/closed state compared in push and ingest request hashes. */
export type ProviderIssueState = "open" | "closed";

/** The normalized payload one pending plan hands to the host's own provider tools. */
export type ProviderWritePayload = {
  title: string;
  body: string;
  state: ProviderIssueState;
};
