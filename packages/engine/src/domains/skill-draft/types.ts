export const SKILL_DRAFT_FILE = "SKILL.md";
export const SKILL_DRAFT_MAX_LINES = 200;
export const SKILL_DRAFT_MAX_CHARS = 12000;
export const SKILL_DRAFT_MAX_LINE_CHARS = 600;
export const SKILL_DRAFT_INPUT_EXTENSIONS = [".md", ".txt", ".jsonl"] as const;

export type SkillDraftInputKind = "markdown" | "text" | "jsonl";

export type SkillDraftSample = {
  source: string;
  index: number;
  heading: string;
  excerpt: string;
};

export type SkillDraftRedactionCounts = {
  credentials: number;
  personalPaths: number;
};

export type SkillDraftBudgetViolation = {
  code: string;
  message: string;
  fix: string;
  line?: number;
};

export type SkillDraftBudgetResult = {
  ok: boolean;
  lines: number;
  chars: number;
  violations: SkillDraftBudgetViolation[];
};

export type SkillDraftKind = "promoted-bug" | "promoted-knowledge";

export type SkillDraftPromoteDestination = "precedent" | "knowledge" | "workflow-skill";

export const PRECEDENT_SOURCE_TYPES = ["owner-decision", "override", "adr", "pr-disagreement"] as const;
export type PrecedentSourceType = (typeof PRECEDENT_SOURCE_TYPES)[number];

export type SkillDraftMetadata = {
  revision?: string;
  syncCommit?: string;
  kind?: SkillDraftKind;
  coveredPaths?: readonly string[];
  sourceRefs?: readonly string[];
  falsifierWithout?: string;
  falsifierWith?: string;
  ladderWarning?: string;
};

export type SkillDraftErrorCode =
  | "skill-draft.draft-invalid"
  | "skill-draft.invalid-name"
  | "skill-draft.target-exists"
  | "skill-draft.target-invalid"
  | "skill-draft.destination-required"
  | "skill-draft.precedent-fields-required"
  | "skill-draft.knowledge-path-invalid"
  | "skill-draft.issue-not-found"
  | "skill-draft.lint-failed";

export class SkillDraftError extends Error {
  readonly code: SkillDraftErrorCode;
  readonly details?: Record<string, unknown>;

  constructor(code: SkillDraftErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "SkillDraftError";
    this.code = code;
    this.details = details;
  }
}
