import { quoteFrontmatterScalar } from "../../kernel/document-frontmatter.js";
import { redactSkillDraftText } from "./redact.js";
import { SkillDraftError, type SkillDraftRedactionCounts, type SkillDraftSample } from "./types.js";

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isValidSkillDraftName(name: string): boolean {
  return SLUG_RE.test(name);
}

function titleFromName(name: string): string {
  return name
    .split("-")
    .filter((part) => part !== "")
    .map((part) => part[0]!.toUpperCase() + part.slice(1))
    .join(" ");
}

function quoteExcerpt(text: string): string {
  return text
    .split("\n")
    .map((line) => (line.trim() === "" ? ">" : `> ${line}`))
    .join("\n");
}

export type RenderedSkillDraft = {
  content: string;
  redaction: SkillDraftRedactionCounts;
  sampleCount: number;
};

/**
 * Render the deterministic SKILL.md draft template: frontmatter name and
 * trigger-contract description, title, draft status naming the sample count and
 * human-review marker, and the five-question body with redacted excerpts.
 */
export function renderSkillDraft(input: { name: string; samples: readonly SkillDraftSample[] }): RenderedSkillDraft {
  if (!isValidSkillDraftName(input.name)) {
    throw new SkillDraftError(
      "skill-draft.invalid-name",
      `skill name "${input.name}" must be a lowercase-hyphen slug (e.g. release-notes-helper)`,
      { name: input.name },
    );
  }
  if (input.samples.length === 0) {
    throw new SkillDraftError("skill-draft.draft-invalid", "no prompt samples were loaded");
  }
  const redaction: SkillDraftRedactionCounts = { credentials: 0, personalPaths: 0 };
  const redact = (value: string): string => {
    const result = redactSkillDraftText(value);
    redaction.credentials += result.counts.credentials;
    redaction.personalPaths += result.counts.personalPaths;
    return result.text;
  };
  const samples = input.samples.map((sample) => ({
    ...sample,
    heading: redact(sample.heading).slice(0, 120),
    excerpt: redact(sample.excerpt),
  }));
  const count = samples.length;
  const title = titleFromName(input.name);
  const lines: string[] = [
    "---",
    `name: ${quoteFrontmatterScalar(input.name)}`,
    `description: Use when a repeated prompt workflow matches the trigger draft for ${input.name}; load it only after human review and promotion.`,
    "---",
    "",
    `# ${title} Skill Draft`,
    "",
    `Draft status: generated deterministically from ${count} source sample${count === 1 ? "" : "s"}; ${redaction.credentials} credential replacement${redaction.credentials === 1 ? "" : "s"}, ${redaction.personalPaths} personal path replacement${redaction.personalPaths === 1 ? "" : "s"}; needs human review before promotion.`,
    "",
    "## Load Order",
    "",
    "Use this draft when the operator confirms the trigger conditions extracted from the redacted source samples below.",
    "",
    ...samples.map((sample) => `- Sample ${sample.index} (\`${sample.source}\`): ${sample.heading}`),
    "",
    "## Workflow",
    "",
    "Review each redacted source sample excerpt and distill the repeated prompt steps into an ordered workflow.",
    "",
    ...samples.flatMap((sample) => [`### Sample ${sample.index} (\`${sample.source}\`)`, "", quoteExcerpt(sample.excerpt), ""]),
    "## Decision Rules",
    "",
    "- Confirm each constraint against the redacted samples before promotion.",
    "- Open question for human review: which rules must never be violated when this skill runs?",
    "",
    "## Evidence",
    "",
    `- Source samples reviewed: ${count}`,
    "- Open question for human review: what observable result proves the distilled workflow succeeded?",
    "",
    "## References",
    "",
    "- Open question for human review: which in-repo artifacts or skills should this draft reference?",
    "",
  ];
  return { content: lines.join("\n"), redaction, sampleCount: count };
}
