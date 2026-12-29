import type {
  OwnerDecisionRecord,
  ViewPendingDecision,
  ViewRefusal,
  ViewRenderedDocument,
  ViewRoot,
} from "../../engine/src/domains/view/types";
import type { ClientPacket } from "../../commands/src/view/decisions";
import type { ProviderOnlyIssue } from "../../engine/src/kernel/contracts";
import type {
  DeeplinkRoute,
  IssueFilters,
  NavTab,
  PacketFilter,
  ProtoWidth,
  ReviewPin,
  ViewCapabilities,
  ViewScope,
} from "./state";
import type { ArtifactManifest } from "../../engine/src/domains/artifact/types";
import type { Locale } from "./locale";

export type { ProviderOnlyIssue };

export type PacketItem = ClientPacket & {
  approvedCount?: number;
  changesRequestedCount?: number;
};

export type DecisionItem = ViewPendingDecision & {
  id: string;
  rationale?: string;
};

export type KeyValueStore = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

export type Receipt = {
  id: string;
  recordId: string;
  decisionId: string;
  bundleId: string;
  targetRevision: string;
  action: string;
  selectedOption?: string;
  note: string;
  timestamp: string;
  status: "active" | "superseded";
};

export type EvidenceCapture = {
  checkpoint: string;
  scenario: string;
  relPath: string;
  attempt?: string;
};

export type RootFilter = PacketFilter["root"];

export type DecisionTone = "approved" | "changes_requested" | "pending";

type PacketDecisionState = "pending" | "changes_requested" | "approved" | "none";

export type PacketDecisionStats = {
  total: number;
  pending: number;
  changesRequested: number;
  approved: number;
  state: PacketDecisionState;
};

export type SplitMode = "single" | "doc-proto" | "compare";

export type SplitLayout = "single-p1" | "single-p2" | "doc-p1" | "doc-p2" | "compare";

type DockMode = "wide" | "bottom";

type StageViewMode = "proto" | "markdown" | "evidence" | "report" | "history" | "refusal";

export type EvidenceScenarioCategory = "all" | "prototype" | "base";

export type PinAnchor = {
  id: string;
  xPct: number;
  yPct: number;
  slot: "p1" | "p2";
};

type PinDraft = {
  target: string;
  xPct?: number;
  yPct?: number;
  slot?: "p1" | "p2";
  text: string;
};

export type PopoverId = "sse" | "tools" | "shortcuts" | null;

export type CollabIssue = {
  id: string;
  title: string;
  kind?: string;
  severity: string;
  disposition: string;
  milestoneId?: string | null;
  provider?: string;
  impact?: string;
  acceptance?: string;
  issueRef?: string;
  nativeStatus?: string;
};

export type CollabIssueDetail = CollabIssue & {
  impact: string;
  acceptance: string;
  provider: string;
};

export type CollabMilestone = {
  milestoneId: string;
  name: string;
  status?: string;
  effortSessions?: number | null;
  totalIssues: number;
  openIssues: number;
  resolvedIssues: number;
};

export type CollabMilestoneIssue = {
  id: string;
  title: string;
  milestoneId: string;
  disposition?: string;
};

export type CollabViewState = {
  navTab: NavTab;
  embedMode: "sidebar" | "panel" | null;
  lockedScope: boolean;
  capabilities: ViewCapabilities;
  collabIssues: CollabIssue[];
  providerIssues: ProviderOnlyIssue[];
  collabMilestones: CollabMilestone[];
  milestoneIssues: CollabMilestoneIssue[];
  unassignedIssues: number;
  issueFilters: IssueFilters;
  issuesLoaded: boolean;
  issuesLoadedKey: string | null;
  issuesLoading: boolean;
  issuesAvailable: boolean | null;
  issuesPartial?: boolean;
  issuesTruncated?: boolean;
  issuesTotal: number;
  milestonesLoaded: boolean;
  milestonesLoading: boolean;
  milestonesAvailable: boolean | null;
  issueDetail: Record<string, CollabIssueDetail>;
  expandedIssueId: string | null;
  issueDetailLoadingId: string | null;
  issueDetailFailedIds: Set<string>;
  bundleManifest: ArtifactManifest | null;
  bundleLoaded: boolean;
  bundleLoading: boolean;
  bundleLoadError: string | null;
};

export type AppState = {
  locale: Locale;
  theme: "light" | "dark";
  packets: PacketItem[];
  decisions: DecisionItem[];
  docs: Map<string, ViewRenderedDocument>;
  loadingDoc: boolean;
  loadError: string | null;
  refusal: ViewRefusal | null;
  activePacketId: string;
  activeFileRel: string;
  stageView: StageViewMode;
  splitMode: SplitMode;
  splitDocRel: string | null;
  activeProtoSlot: "p1" | "p2";
  slotP1Rel: string | null;
  slotP2Rel: string | null;
  protoWidth: ProtoWidth;
  oneToOne: boolean;
  pinModeArmed: boolean;
  root: RootFilter;
  pendingOnly: boolean;
  search: string;
  sidebarVisibleCount: number;
  sidebarOpen: boolean;
  zenMode: boolean;
  processGroupsOpen: Set<string>;
  dockMode: DockMode;
  compactTop: boolean;
  dockOpen: boolean;
  sheetOpen: boolean;
  openPopover: PopoverId;
  focusedDecisionId: string | null;
  lastSpotlightId: string | null;
  editing: Set<string>;
  selectedOption: Map<string, string>;
  selectedIntent: Map<string, string>;
  draftNote: Map<string, string>;
  receipts: Receipt[];
  pins: ReviewPin[];
  pinAnchors: Map<string, PinAnchor>;
  pinDraft: PinDraft | null;
  apiMode: boolean;
  readOnly: boolean;
  evidMode: "sbs" | "curtain";
  evidLeftSlot: string | null;
  activeCheckpoint: string | null;
  evidAttempts: Map<string, string>;
  curtainPct: number;
  evidScenario: string | null;
  evidScenarioQuery: string;
  evidScenarioCategory: EvidenceScenarioCategory;
  sseDirty: boolean;
  sseConnected: boolean;
  sseDisconnectedOnce: boolean;
  sseLastEventAt: string | null;
  autoRefresh: boolean;
  records: OwnerDecisionRecord[];
  serverPending: Set<string>;
  submitting: Set<string>;
  adhocDoc: { root: ViewRoot; relPath: string; doc: ViewRenderedDocument } | null;
  scope: ViewScope;
  route: DeeplinkRoute | null;
  scopeLocked: boolean;
  copyLinkActive: boolean;
  copyOrcheActive: boolean;
  toastMessage: string | null;
} & Partial<CollabViewState>;

export type WorkbenchAppState = AppState & CollabViewState;
