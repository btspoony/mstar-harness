export type ViewRoot = "notes" | "iterations" | "evidence";

export type ViewRoots = {
  notes: string;
  iterations: string;
  evidence: string;
};

export type ViewFileKind = "markdown" | "prototype" | "image" | "document" | "report";

export type ViewFile = {
  relPath: string;
  kind: ViewFileKind;
  revision?: string;
  mtimeMs?: number;
};

export type ViewEvidenceSummary = {
  verdict?: string;
  verificationSurface?: string;
  verificationCadence?: string;
  baseSha?: string;
  baseStatus?: string;
  baseReason?: string;
  checkpoints: string[];
  latestCheckpoint?: string;
  openMemoCount?: number;
  goalContractRevision?: string;
  prototypeRevision?: string;
  planPath?: string;
};

export type ViewPacket = {
  root: ViewRoot;
  bundleId: string;
  title: string;
  relPath: string;
  bundleDir: string;
  files: ViewFile[];
  kind?: "skill-draft";
  standalone?: true;
  evidence?: ViewEvidenceSummary;
  openMemoCount?: number;
  updatedAt?: string;
};

export type ViewRefusalCode =
  | "view.out-of-root"
  | "view.sensitive-path"
  | "view.raw-json"
  | "view.not-found";

export type ViewRefusal = {
  status: number;
  code: ViewRefusalCode;
  path: string;
  reason: string;
  recovery: string;
};

export type ViewResourceResult =
  | {
      ok: true;
      root: ViewRoot;
      relPath: string;
      absolutePath: string;
    }
  | {
      ok: false;
      refusal: ViewRefusal;
    };

export type ViewResourceRequest = {
  root: ViewRoot;
  relPath: string;
};

export type ViewTocEntry = {
  id: string;
  text: string;
  depth: number;
};

export type ViewLink = {
  raw: string;
  kind: "internal" | "blocked";
  root?: ViewRoot;
  relPath?: string;
};

export type ViewRenderedDocument = {
  frontmatter: Record<string, unknown>;
  html: string;
  toc: ViewTocEntry[];
  links: ViewLink[];
};

export type RenderViewMarkdownInput = {
  roots: ViewRoots;
  root: ViewRoot;
  relPath: string;
  source: string;
};

export type ViewDecisionOption = {
  id: string;
  label: string;
  recommended: boolean;
};

export type SkillPromotionPreview = {
  skillName: string;
  draftKind?: string;
  draftDir?: string;
  sourceRefs: string[];
  coveredPaths: string[];
  syncCommit?: string;
  summary?: string;
};

export type ViewPendingDecision = {
  bundleId: string;
  decisionKey: string;
  targetRevision: string;
  kind: "choice" | "approval" | "steering" | "lock" | "skill-promotion";
  approvalFile?: "goal-contract.md" | "delivery-compass.md";
  title: string;
  prompt: string;
  rationale?: string;
  options: ViewDecisionOption[];
  preview?: SkillPromotionPreview;
  supersedesDecisionId?: string;
  priorRevision?: string;
};

export type OwnerDecisionRecord = {
  decisionId: string;
  receiptId: string;
  bundleId: string;
  decisionKey: string;
  targetRevision: string;
  action: string;
  selectedOption?: string;
  note?: string;
  supersedes?: string;
  decidedAt: string;
};

export type OwnerDecisionState = {
  records: OwnerDecisionRecord[];
  active: OwnerDecisionRecord[];
};

export type AppendOwnerDecisionInput = {
  bundleId: string;
  decisionKey: string;
  targetRevision: string;
  action: string;
  selectedOption?: string;
  note?: string;
  supersedes?: string;
};
