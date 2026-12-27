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
  /** ISO-8601 timestamp. */
  updatedAt: string;
  labels?: string[];
  milestoneId?: string;
};

export type NativeMilestoneRecord = {
  kind: "milestone";
  provider?: SyncProvider;
  externalId: string;
  url?: string;
  name: string;
  state: string;
  /** ISO-8601 timestamp. */
  updatedAt: string;
};

export type NativeRecord = NativeIssueRecord | NativeMilestoneRecord;

/** The normalized payload one pending plan hands to the host's own provider tools. */
export type ProviderWritePayload = {
  title: string;
  body: string;
};
