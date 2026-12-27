import { z } from "zod";
import { lstatSync, mkdirSync, rmSync, writeFileSync, type Stats } from "node:fs";
import { join, resolve } from "node:path";
import type { ValidationResult } from "@mstar-harness/engine/kernel";
import { findEphemeralCitations, lintFiveQuestion, lintFrontmatter, stripFrontmatter } from "@mstar-harness/engine/lint";
import {
  SKILL_DRAFT_FILE,
  SkillDraftError,
  checkSkillDraftBudget,
  isValidSkillDraftName,
  loadSkillDraftInputs,
  promoteSkillDraft,
  readSkillDraft,
  redactSkillDraftText,
  renderSkillDraft,
  resolveSkillDraftCheckoutRoot,
  resolveSkillDraftNotesDir,
  type RenderedSkillDraft,
  type SkillDraftInspection,
} from "@mstar-harness/engine/skill-draft";
import { commandEnvelopeSchema, refusalEnvelope } from "../envelope.js";
import { decodeInputDiagnostics } from "../input-diagnostics.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";

const GENERATE_ID = "skill-draft.generate";
const PROMOTE_ID = "skill-draft.promote";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isCalendarDate(value: string): boolean {
  if (!DATE_RE.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

const dateSchema = z.string().refine(isCalendarDate, {
  error: () => "date must be a real calendar date formatted YYYY-MM-DD",
});

const generateInputSchema = z.object({
  name: z.string().min(1),
  input: z.array(z.string().min(1)).min(1),
  date: dateSchema.optional(),
  overwrite: z.boolean().default(false),
}).strict();
type GenerateInput = z.infer<typeof generateInputSchema>;

const promoteInputSchema = z.object({
  draft: z.string().min(1),
  target: z.string().min(1).optional(),
  force: z.boolean().default(false),
}).strict();
type PromoteInput = z.infer<typeof promoteInputSchema>;

function invalidInput(command: string, error: z.ZodError, input: unknown): CommandEnvelope<never> {
  return refusalEnvelope({
    command,
    status: "usage",
    code: "command.invalid-input",
    exitCode: 2,
    message: "Invalid input.",
    diagnostics: decodeInputDiagnostics(error, input),
  });
}

function draftLintViolations(text: string): ValidationResult[] {
  return [
    ...lintFrontmatter(text).violations,
    ...lintFiveQuestion(stripFrontmatter(text), "authoring").violations,
    ...findEphemeralCitations(text).map((citation) => ({
      ok: false,
      severity: "medium" as const,
      code: `skill.ephemeral.${citation.kind}`,
      message: `ephemeral ${citation.kind} citation at line ${citation.line}: "${citation.match}"`,
      fix: `rewrite "${citation.match}" as a placeholder form or cite a stable in-repo artifact instead`,
    })),
  ].map((violation) => ({
    ...violation,
    message: redactSkillDraftText(violation.message).text,
    ...(violation.fix === undefined ? {} : { fix: redactSkillDraftText(violation.fix).text }),
  }));
}

function existingEntry(target: string): Stats | null {
  try {
    return lstatSync(target);
  } catch {
    return null;
  }
}

async function executeGenerate(raw: GenerateInput, context: InvocationContext): Promise<CommandEnvelope> {
  const parsed = generateInputSchema.safeParse(raw);
  if (!parsed.success) return invalidInput(GENERATE_ID, parsed.error, raw);
  const { name, input, overwrite } = parsed.data;
  if (!isValidSkillDraftName(name)) {
    return refusalEnvelope({
      command: GENERATE_ID,
      status: "refused",
      code: "skill-draft.invalid-name",
      exitCode: 1,
      message: `skill name "${name}" must be a lowercase-hyphen slug (e.g. release-notes-helper)`,
      details: { name },
      recovery: "Rename the skill to a lowercase-hyphen slug, then rerun mstar skill-draft generate --name <slug> --input <file>.",
    });
  }
  const date = parsed.data.date ?? new Date().toISOString().slice(0, 10);
  let notesDir: string | null = null;
  let resolutionError: unknown;
  try {
    notesDir = resolveSkillDraftNotesDir(context.cwd);
  } catch (error) {
    resolutionError = error;
  }
  if (notesDir === null) {
    return refusalEnvelope({
      command: GENERATE_ID,
      status: "refused",
      code: "path.harness-not-found",
      exitCode: 1,
      message: resolutionError instanceof Error ? resolutionError.message : `harness dir not found from ${context.cwd}`,
      details: { cwd: context.cwd },
      recovery: "Run mstar harness init to create the harness under the main worktree, then rerun mstar skill-draft generate --name <slug> --input <file>.",
    });
  }
  const draftPath = join(notesDir, date, "skill-drafts", name);
  const skillPath = join(draftPath, SKILL_DRAFT_FILE);
  const existing = existingEntry(draftPath);
  if (existing !== null && !overwrite) {
    return refusalEnvelope({
      command: GENERATE_ID,
      status: "refused",
      code: "skill-draft.draft-exists",
      exitCode: 1,
      message: `draft already exists at ${draftPath}; rerun with --overwrite to replace it`,
      details: { draftPath, skillPath },
      recovery: "Rerun mstar skill-draft generate --name <slug> --input <file> --overwrite to replace the existing draft.",
    });
  }
  if (existing !== null && (existing.isSymbolicLink() || !existing.isDirectory())) {
    return refusalEnvelope({
      command: GENERATE_ID,
      status: "refused",
      code: "skill-draft.draft-invalid",
      exitCode: 1,
      message: `existing draft path is not a writable directory: ${draftPath}`,
      details: { draftPath },
      recovery: "Remove the unexpected existing draft path or choose a different --name, then rerun mstar skill-draft generate --name <slug> --input <file>.",
    });
  }
  let rendered: RenderedSkillDraft;
  try {
    const loaded = loadSkillDraftInputs(input.map((file) => resolve(context.cwd, file)));
    rendered = renderSkillDraft({ name, samples: loaded.samples });
  } catch (error) {
    if (!(error instanceof SkillDraftError)) throw error;
    return refusalEnvelope({
      command: GENERATE_ID,
      status: "refused",
      code: error.code,
      exitCode: 1,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
      recovery: "Fix the input the message names so every --input is an explicit regular .md, .txt or .jsonl file, then rerun mstar skill-draft generate --name <slug> --input <file>.",
    });
  }
  if (existing !== null) rmSync(draftPath, { recursive: true, force: true });
  mkdirSync(draftPath, { recursive: true });
  writeFileSync(skillPath, rendered.content, "utf8");
  const lintViolations = draftLintViolations(rendered.content);
  if (lintViolations.length > 0) {
    return refusalEnvelope({
      command: GENERATE_ID,
      status: "refused",
      code: "skill-draft.lint-failed",
      exitCode: 1,
      message: `draft written to ${skillPath} but skill lint reported ${lintViolations.length} violation(s): ${lintViolations[0]!.code}`,
      details: { draftPath, skillPath, violations: lintViolations },
      recovery: "Edit the draft SKILL.md to resolve the named lint violations, then run mstar skill-draft promote <draft-dir> to re-check and promote it; alternatively fix the source samples and rerun mstar skill-draft generate --name <slug> --input <file> --overwrite (this replaces draft edits).",
    });
  }
  const budget = checkSkillDraftBudget(rendered.content);
  if (!budget.ok) {
    const violations = budget.violations.map((violation) => ({
      ...violation,
      message: redactSkillDraftText(violation.message).text,
      fix: redactSkillDraftText(violation.fix).text,
    }));
    return refusalEnvelope({
      command: GENERATE_ID,
      status: "refused",
      code: "skill-draft.budget-failed",
      exitCode: 1,
      message: `draft written to ${skillPath} but exceeded the single-file budget: ${violations[0]!.message}`,
      details: { draftPath, skillPath, violations, budget: { lines: budget.lines, chars: budget.chars } },
      recovery: "Edit the draft SKILL.md to stay within the budget, then run mstar skill-draft promote <draft-dir> to re-check and promote it; alternatively fix the source samples and rerun mstar skill-draft generate --name <slug> --input <file> --overwrite (this replaces draft edits).",
    });
  }
  return {
    version: 1,
    command: GENERATE_ID,
    status: "ok",
    code: `${GENERATE_ID}.ok`,
    exitCode: 0,
    data: {
      draftPath,
      skillPath,
      name,
      date,
      sampleCount: rendered.sampleCount,
      redaction: rendered.redaction,
      budget,
    },
  };
}

async function executePromote(raw: PromoteInput, context: InvocationContext): Promise<CommandEnvelope> {
  const parsed = promoteInputSchema.safeParse(raw);
  if (!parsed.success) return invalidInput(PROMOTE_ID, parsed.error, raw);
  const draftDir = resolve(context.cwd, parsed.data.draft);
  let draft: SkillDraftInspection;
  try {
    draft = readSkillDraft(draftDir);
  } catch (error) {
    if (!(error instanceof SkillDraftError)) throw error;
    return refusalEnvelope({
      command: PROMOTE_ID,
      status: "refused",
      code: "skill-draft.draft-invalid",
      exitCode: 1,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
      recovery: "Point the command at a directory holding a readable SKILL.md draft, then rerun mstar skill-draft promote <draft-dir>.",
    });
  }
  const lintViolations = draftLintViolations(draft.text);
  if (lintViolations.length > 0) {
    return refusalEnvelope({
      command: PROMOTE_ID,
      status: "refused",
      code: "skill-draft.lint-failed",
      exitCode: 1,
      message: `draft ${draft.skillPath} failed skill lint with ${lintViolations.length} violation(s): ${lintViolations[0]!.code}`,
      details: { draftDir, skillPath: draft.skillPath, violations: lintViolations },
      recovery: "Fix the draft SKILL.md to resolve the named lint violations, then rerun mstar skill-draft promote <draft-dir>.",
    });
  }
  const budget = checkSkillDraftBudget(draft.text);
  if (!budget.ok) {
    const violations = budget.violations.map((violation) => ({
      ...violation,
      message: redactSkillDraftText(violation.message).text,
      fix: redactSkillDraftText(violation.fix).text,
    }));
    return refusalEnvelope({
      command: PROMOTE_ID,
      status: "refused",
      code: "skill-draft.budget-failed",
      exitCode: 1,
      message: `draft ${draft.skillPath} exceeded the single-file budget: ${violations[0]!.message}`,
      details: { draftDir, skillPath: draft.skillPath, violations, budget: { lines: budget.lines, chars: budget.chars } },
      recovery: "Trim the draft SKILL.md to stay within the budget, then rerun mstar skill-draft promote <draft-dir>.",
    });
  }
  const targetDir = parsed.data.target !== undefined
    ? resolve(context.cwd, parsed.data.target)
    : join(resolveSkillDraftCheckoutRoot(context.cwd) ?? context.cwd, ".agents", "skills", draft.name);
  try {
    const promoted = promoteSkillDraft({ draftDir, targetDir, force: parsed.data.force });
    return { version: 1, command: PROMOTE_ID, status: "ok", code: `${PROMOTE_ID}.ok`, exitCode: 0, data: promoted };
  } catch (error) {
    if (!(error instanceof SkillDraftError)) throw error;
    if (error.code === "skill-draft.target-exists") {
      return refusalEnvelope({
        command: PROMOTE_ID,
        status: "refused",
        code: error.code,
        exitCode: 1,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
        recovery: "Choose a new --target directory, or rerun mstar skill-draft promote <draft-dir> --force to overwrite the existing target.",
      });
    }
    if (error.code === "skill-draft.target-invalid") {
      return refusalEnvelope({
        command: PROMOTE_ID,
        status: "refused",
        code: error.code,
        exitCode: 1,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
        recovery: "Remove or relocate the conflicting entry, or choose another --target directory, then rerun mstar skill-draft promote <draft-dir>.",
      });
    }
    return refusalEnvelope({
      command: PROMOTE_ID,
      status: "refused",
      code: "skill-draft.draft-invalid",
      exitCode: 1,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
      recovery: "Remove the unsupported entry from the draft directory, then rerun mstar skill-draft promote <draft-dir>.",
    });
  }
}

const generateCli: CommandDefinition["cli"] = {
  path: ["skill-draft", "generate"],
  arguments: [],
  options: [
    { key: "name", flags: "--name <slug>", required: true, help: "Stable lowercase-hyphen skill name written to the draft frontmatter and directory." },
    { key: "input", flags: "--input <file>", required: true, variadic: true, help: "Repeatable explicit regular .md, .txt or .jsonl file holding prompt samples; directories, symlinks and other extensions are refused." },
    { key: "date", flags: "--date <YYYY-MM-DD>", required: false, help: "Optional draft date directory under {NOTES_DIR}/<date>/skill-drafts/<slug>/; defaults to today (UTC)." },
    { key: "overwrite", flags: "--overwrite", required: false, help: "Replace an existing draft directory for the same name and date." },
  ],
};

const promoteCli: CommandDefinition["cli"] = {
  path: ["skill-draft", "promote"],
  arguments: [{ key: "draft", required: true, variadic: false }],
  options: [
    { key: "target", flags: "--target <dir>", required: false, help: "Exact destination skill directory instead of the default <project>/.agents/skills/<name>/." },
    { key: "force", flags: "--force", required: false, help: "Overwrite an existing destination skill directory." },
  ],
};

export function getSkillDraftCommandDefinitions(): readonly CommandDefinition[] {
  return [
    {
      id: GENERATE_ID,
      cli: generateCli,
      input: generateInputSchema,
      output: commandEnvelopeSchema,
      effects: ["write"],
      description: "Deterministically write a redacted, human-reviewable SKILL.md draft under {NOTES_DIR}/<date>/skill-drafts/<slug>/ from explicit prompt sample files only, then run skill lint and single-file budget checks without network, LLM or child processes.",
      execute: executeGenerate,
    },
    {
      id: PROMOTE_ID,
      cli: promoteCli,
      input: promoteInputSchema,
      output: commandEnvelopeSchema,
      effects: ["write"],
      description: "Re-lint and budget-check a draft SKILL.md, then copy the draft directory into <project>/.agents/skills/<name>/ or an explicit --target directory without following symlinks or touching host configuration.",
      execute: executePromote,
    },
  ];
}
