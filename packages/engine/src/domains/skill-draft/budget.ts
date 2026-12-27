import {
  SKILL_DRAFT_MAX_CHARS,
  SKILL_DRAFT_MAX_LINES,
  SKILL_DRAFT_MAX_LINE_CHARS,
  type SkillDraftBudgetResult,
  type SkillDraftBudgetViolation,
} from "./types.js";

/**
 * Single-file draft budget checks: line ceiling, character ceiling and the
 * Guard 9 default line cap (600 Unicode code points).
 */
export function checkSkillDraftBudget(text: string): SkillDraftBudgetResult {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const lineCount = lines.length > 0 && lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
  const chars = [...text].length;
  const violations: SkillDraftBudgetViolation[] = [];
  if (lineCount > SKILL_DRAFT_MAX_LINES) {
    violations.push({
      code: "skill-draft.budget.lines",
      message: `draft has ${lineCount} lines, exceeding the ${SKILL_DRAFT_MAX_LINES}-line ceiling`,
      fix: `Reduce the draft to ${SKILL_DRAFT_MAX_LINES} lines or fewer by trimming source samples.`,
    });
  }
  if (chars > SKILL_DRAFT_MAX_CHARS) {
    violations.push({
      code: "skill-draft.budget.chars",
      message: `draft has ${chars} characters, exceeding the ${SKILL_DRAFT_MAX_CHARS}-character ceiling`,
      fix: `Reduce the draft to ${SKILL_DRAFT_MAX_CHARS} characters or fewer by trimming source samples.`,
    });
  }
  for (let index = 0; index < lines.length; index += 1) {
    const length = [...lines[index]!].length;
    if (length <= SKILL_DRAFT_MAX_LINE_CHARS) continue;
    violations.push({
      code: "skill-draft.budget.line-length",
      line: index + 1,
      message: `line ${index + 1} has ${length} characters, exceeding the ${SKILL_DRAFT_MAX_LINE_CHARS}-character line cap`,
      fix: `Split line ${index + 1} into lines of ${SKILL_DRAFT_MAX_LINE_CHARS} characters or fewer.`,
    });
    break;
  }
  return { ok: violations.length === 0, lines: lineCount, chars, violations };
}
