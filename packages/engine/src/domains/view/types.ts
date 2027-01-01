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
  latestAttempt?: ViewEvidenceAttempt;
  scorecard?: ViewEvidenceScorecard | null;
};

export type ViewEvidenceAttempt = {
  attempt_id: string;
  cp: string;
  cp_sha: string;
  verdict: string;
  recorded_at: string | null;
};

export type ViewEvidenceScorecard = {
  attempt_id: string;
  cp: string;
  cp_sha: string;
  verdict: string;
  recorded_at: string | null;
  score_version: string;
  calibration_status: string;
  health_pct: number;
  limiting_dimension: string | null;
  dimensions: Record<string, { status: string; score: number | null; weight: number }>;
  confidence: {
    pct: number;
    tier: string;
    weighted_pct: number;
    factors: Array<{ name: string; weight: number; raw_pct: number; weighted_points: number }>;
  };
  caps: Array<{ code: string; ceiling: number; detail: string }>;
  coverage: { owed: number; reached: number; compared: number; pct: number };
  diagnostics: {
    claim_count: number;
    missing_material_count: number;
    blocker_mismatch_count: number;
    has_abstained_dimension: boolean;
    weighted_mean_pct: number;
    min_active_scored_dim: number;
    sufficiency_ceiling: number;
  };
  input: {
    claims: Array<{
      id: string;
      goal_item: string | null;
      dimension: string;
      goal_result: string;
      prototype_result: string;
      severity: string;
      evidence_tier: string;
      pointer: string | null;
    }>;
    coverage: { owed: number; reached: number; compared: number };
    signals: {
      surface: string;
      verdict: string;
      packet_truncated: boolean;
      shell_less: boolean;
      visual_captures_paired: boolean | null;
      design_metrics_hard_failures: number;
      design_metrics_advisories: number;
      has_prototype: boolean;
    };
    over_design_findings: Array<{ severity: string; pointer: string | null; summary: string | null }>;
  };
  delta: { health_delta: number; confidence_delta: number } | null;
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
