import { z } from "zod";
import { lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync, type Stats } from "node:fs";
import { join, resolve } from "node:path";
import { extractFrontmatterAndBody, parseDocumentFrontmatter, resolveKnowledgeDir, resolveTrackedResultDir, type ValidationResult } from "@mstar-harness/engine/kernel";
import { refreshAgentsRepoSkillsIndex } from "@mstar-harness/engine/application";
import { showIssueLocal } from "@mstar-harness/engine/application/issue";
import { KNOWLEDGE_CATEGORY_MAP, KNOWLEDGE_KNOWLEDGE_PROBLEM_TYPES, KNOWLEDGE_SEVERITIES, findEphemeralCitations, knowledgeProblemTypeForCategory, lintFiveQuestion, lintFrontmatter, stripFrontmatter } from "@mstar-harness/engine/lint";
import {
  SKILL_DRAFT_FILE,
  SkillDraftError,
  checkSkillDraftBudget,
  isValidSkillDraftName,
  loadSkillDraftFromDrift,
  loadSkillDraftFromIssues,
  loadSkillDraftFromKnowledge,
  loadSkillDraftInputs,
  promoteSkillDraft,
  readSkillDraft,
  redactSkillDraftText,
  renderKnowledgeFromDraft,
  renderPrecedentFromDraft,
  renderSkillDraft,
  writePromotedDocumentFile,
  resolveHeadCommitSha,
  resolveSkillDraftCheckoutRoot,
  resolveSkillDraftHarnessDir,
  resolveSkillDraftNotesDir,
  type RenderedSkillDraft,
  type SkillDraftInspection,
  type SkillDraftMetadata,
} from "@mstar-harness/engine/skill-draft";
import { commandEnvelopeSchema, refusalEnvelope } from "../envelope.js";
import { decodeInputDiagnostics } from "../input-diagnostics.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";

const GENERATE_ID = "skill-draft.generate";
const PROMOTE_ID = "skill-draft.promote";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function csvList(value: string | undefined): string[] {
  return (value ?? "").split(",").map((entry) => entry.trim()).filter((entry) => entry !== "");
}

function refreshRepoSkillsIndexSafe(root: string): { updated: boolean; reason: string; skills: string[]; error?: string } {
  try {
    return refreshAgentsRepoSkillsIndex(root);
  } catch (error) {
    return { updated: false, reason: "write-failed", skills: [], error: error instanceof Error ? error.message : String(error) };
  }
}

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
  input: z.array(z.string().min(1)).min(1).optional(),
  fromDrift: z.string().min(1).optional(),
  key: z.string().min(1).optional(),
  fromIssue: z.string().min(1).optional(),
  fromKnowledge: z.string().min(1).optional(),
  date: dateSchema.optional(),
  overwrite: z.boolean().default(false),
}).strict();
type GenerateInput = z.infer<typeof generateInputSchema>;

const promoteInputSchema = z.object({
  draft: z.string().min(1),
  target: z.string().min(1).optional(),
  to: z.enum(["precedent", "knowledge", "workflow-skill"]).optional(),
  principles: z.string().min(1).optional(),
  sourceType: z.enum(["owner-decision", "override", "adr", "pr-disagreement"]).optional(),
  reconsiderTrigger: z.string().min(1).optional(),
  subsystems: z.string().min(1).optional(),
  coveredPaths: z.string().min(1).optional(),
  affectedPaths: z.string().min(1).optional(),
  module: z.string().min(1).optional(),
  category: z.string().min(1).optional(),
  severity: z.string().min(1).optional(),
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

function nextDraftRevision(skillPath: string, savedDecisions: Buffer | null): string {
  let highest = 1;
  try {
    const { frontmatter, fenced } = extractFrontmatterAndBody(readFileSync(skillPath, "utf8"));
    if (fenced) {
      const parsed = parseDocumentFrontmatter(frontmatter, SKILL_DRAFT_FILE);
      const current = typeof parsed.revision === "string" ? /^r(\d+)$/i.exec(parsed.revision.trim()) : null;
      if (current) highest = Math.max(highest, Number(current[1]));
    }
  } catch {}
  if (savedDecisions !== null) {
    for (const match of savedDecisions.toString("utf8").matchAll(/target_revision:\s*["']?r(\d+)["']?/gi)) {
      highest = Math.max(highest, Number(match[1]));
    }
  }
  return `r${highest + 1}`;
}

async function executeGenerate(raw: GenerateInput, context: InvocationContext): Promise<CommandEnvelope> {
  const parsed = generateInputSchema.safeParse(raw);
  if (!parsed.success) return invalidInput(GENERATE_ID, parsed.error, raw);
  const { name, input, fromDrift, key, fromIssue, fromKnowledge, overwrite } = parsed.data;
  const activeModes = [
    input !== undefined ? "input" : null,
    fromDrift !== undefined ? "from-drift" : null,
    fromIssue !== undefined ? "from-issue" : null,
    fromKnowledge !== undefined ? "from-knowledge" : null,
  ].filter((mode): mode is string => mode !== null);
  if (activeModes.length !== 1) {
    return refusalEnvelope({
      command: GENERATE_ID,
      status: "usage",
      code: "command.invalid-input",
      exitCode: 2,
      message: activeModes.length === 0
        ? "exactly one input mode is required (--input, --from-drift, --from-issue, or --from-knowledge)"
        : `input modes are mutually exclusive; received: ${activeModes.map((m) => `--${m}`).join(", ")}`,
      recovery: "Rerun mstar skill-draft generate --name <slug> with exactly one of --input <file>, --from-drift <json-file> [--key <rootCauseKey>], --from-issue <id,id,...>, or --from-knowledge <doc-path>.",
    });
  }
  if (key !== undefined && fromDrift === undefined) {
    return refusalEnvelope({
      command: GENERATE_ID,
      status: "usage",
      code: "command.invalid-input",
      exitCode: 2,
      message: "--key is only valid together with --from-drift",
      recovery: "Rerun mstar skill-draft generate --name <slug> --from-drift <json-file> --key <rootCauseKey>, or omit --key.",
    });
  }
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
  let harnessDir: string | null = null;
  let resolutionError: unknown;
  try {
    notesDir = resolveSkillDraftNotesDir(context.cwd);
    harnessDir = resolveSkillDraftHarnessDir(context.cwd);
  } catch (error) {
    resolutionError = error;
  }
  if (notesDir === null || harnessDir === null) {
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
  const existingDecisionsFile = join(draftPath, "owner-decisions.md");
  const existingDecisionsStat = existing !== null ? existingEntry(existingDecisionsFile) : null;
  const savedDecisions =
    existingDecisionsStat !== null && !existingDecisionsStat.isSymbolicLink() && existingDecisionsStat.isFile()
      ? readFileSync(existingDecisionsFile)
      : null;
  const bumpedRevision = savedDecisions !== null ? nextDraftRevision(skillPath, savedDecisions) : undefined;
  let rendered: RenderedSkillDraft;
  let draftMetadata: SkillDraftMetadata | undefined;
  try {
    const syncCommit = resolveHeadCommitSha(context.cwd) ?? undefined;
    if (input !== undefined) {
      const loaded = loadSkillDraftInputs(input.map((file) => resolve(context.cwd, file)));
      draftMetadata = bumpedRevision !== undefined ? { revision: bumpedRevision } : undefined;
      rendered = renderSkillDraft({ name, samples: loaded.samples, ...(draftMetadata !== undefined ? { metadata: draftMetadata } : {}) });
    } else if (fromDrift !== undefined) {
      const loaded = loadSkillDraftFromDrift(resolve(context.cwd, fromDrift), key);
      draftMetadata = {
        ...loaded.metadata,
        ...(syncCommit !== undefined ? { syncCommit } : {}),
        ...(bumpedRevision !== undefined ? { revision: bumpedRevision } : {}),
      };
      rendered = renderSkillDraft({ name, samples: loaded.samples, metadata: draftMetadata });
    } else if (fromIssue !== undefined) {
      const ids = [...new Set(fromIssue.split(",").map((id) => id.trim()).filter((id) => id !== ""))];
      if (ids.length === 0) {
        throw new SkillDraftError("skill-draft.issue-not-found", "--from-issue must name at least one issue id");
      }
      const issues = [];
      for (const id of ids) {
        let shown;
        try {
          shown = await showIssueLocal({ harnessDir }, id);
        } catch (error) {
          throw new SkillDraftError(
            "skill-draft.issue-not-found",
            `issue "${id}" could not be read from collaboration store: ${error instanceof Error ? error.message : String(error)}`,
            { id, harnessDir },
          );
        }
        const record = shown as {
          title?: string;
          kind?: string;
          severity?: string;
          impact?: string;
          acceptance?: string;
          occurrences?: Array<{ location?: string; rootCauseKey?: string; observedBehavior?: string }>;
        };
        issues.push({
          id,
          title: record.title ?? id,
          ...(record.kind !== undefined ? { kind: record.kind } : {}),
          ...(record.severity !== undefined ? { severity: record.severity } : {}),
          ...(record.impact !== undefined ? { impact: record.impact } : {}),
          ...(record.acceptance !== undefined ? { acceptance: record.acceptance } : {}),
          ...(record.occurrences !== undefined ? { occurrences: record.occurrences } : {}),
        });
      }
      const loaded = loadSkillDraftFromIssues(issues);
      draftMetadata = {
        ...loaded.metadata,
        ...(syncCommit !== undefined ? { syncCommit } : {}),
        ...(bumpedRevision !== undefined ? { revision: bumpedRevision } : {}),
      };
      rendered = renderSkillDraft({ name, samples: loaded.samples, metadata: draftMetadata });
    } else {
      const knowledgeDir = resolveKnowledgeDir(harnessDir, { create: false });
      const loaded = loadSkillDraftFromKnowledge(resolve(context.cwd, fromKnowledge!), knowledgeDir);
      draftMetadata = {
        ...loaded.metadata,
        ...(syncCommit !== undefined ? { syncCommit } : {}),
        ...(bumpedRevision !== undefined ? { revision: bumpedRevision } : {}),
      };
      rendered = renderSkillDraft({ name, samples: loaded.samples, metadata: draftMetadata });
    }
  } catch (error) {
    if (!(error instanceof SkillDraftError)) throw error;
    return refusalEnvelope({
      command: GENERATE_ID,
      status: "refused",
      code: error.code,
      exitCode: 1,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
      recovery: error.code === "skill-draft.knowledge-path-invalid"
        ? "Pass --from-knowledge with a regular .md file located inside resolved {KNOWLEDGE_DIR}, then rerun mstar skill-draft generate --name <slug> --from-knowledge <doc-path>."
        : error.code === "skill-draft.issue-not-found"
          ? "Check the issue id(s) with mstar issue list and ensure collaboration.db is initialized, then rerun mstar skill-draft generate --name <slug> --from-issue <id,id,...>."
          : "Fix the input the message names so every --input is an explicit regular .md, .txt or .jsonl file, then rerun mstar skill-draft generate --name <slug> --input <file>.",
    });
  }
  if (existing !== null) {
    rmSync(draftPath, { recursive: true, force: true });
    mkdirSync(draftPath, { recursive: true });
    writeFileSync(skillPath, rendered.content, "utf8");
    if (savedDecisions !== null) writeFileSync(existingDecisionsFile, savedDecisions);
  } else {
    mkdirSync(draftPath, { recursive: true });
    writeFileSync(skillPath, rendered.content, "utf8");
  }
  const lintViolations = draftLintViolations(rendered.content);
  if (lintViolations.length > 0) {
    return refusalEnvelope({
      command: GENERATE_ID,
      status: "refused",
      code: "skill-draft.lint-failed",
      exitCode: 1,
      message: `draft written to ${skillPath} but skill lint reported ${lintViolations.length} violation(s): ${lintViolations[0]!.code}`,
      details: { draftPath, skillPath, violations: lintViolations },
      recovery: "Edit the draft SKILL.md to resolve the named lint violations, then run mstar skill-draft promote <draft-dir> --to workflow-skill to re-check and promote it; alternatively fix the source samples and rerun mstar skill-draft generate --name <slug> --input <file> --overwrite (this replaces draft edits).",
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
      recovery: "Edit the draft SKILL.md to stay within the budget, then run mstar skill-draft promote <draft-dir> --to workflow-skill to re-check and promote it; alternatively fix the source samples and rerun mstar skill-draft generate --name <slug> --input <file> --overwrite (this replaces draft edits).",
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
      ...(draftMetadata?.kind !== undefined ? { kind: draftMetadata.kind } : {}),
      ...(draftMetadata?.syncCommit !== undefined ? { syncCommit: draftMetadata.syncCommit } : {}),
      ...(draftMetadata?.ladderWarning !== undefined ? { ladderWarning: draftMetadata.ladderWarning } : {}),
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
      recovery: "Point the command at a directory holding a readable SKILL.md draft, then rerun mstar skill-draft promote <draft-dir> --to workflow-skill.",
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
      recovery: "Fix the draft SKILL.md to resolve the named lint violations, then rerun mstar skill-draft promote <draft-dir> --to workflow-skill.",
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
      recovery: "Trim the draft SKILL.md to stay within the budget, then rerun mstar skill-draft promote <draft-dir> --to workflow-skill.",
    });
  }
  if (parsed.data.target !== undefined && parsed.data.to !== undefined) {
    return refusalEnvelope({
      command: PROMOTE_ID,
      status: "usage",
      code: "command.invalid-input",
      exitCode: 2,
      message: "--target and --to are mutually exclusive",
      recovery: "Rerun mstar skill-draft promote <draft-dir> with either --target <dir> for a custom destination or --to <precedent|knowledge|workflow-skill> for a built-in destination.",
    });
  }
  const destination = parsed.data.to;
  if (destination === undefined && parsed.data.target === undefined) {
    return refusalEnvelope({
      command: PROMOTE_ID,
      status: "refused",
      code: "skill-draft.destination-required",
      exitCode: 1,
      message: `no promotion destination given; pass --to precedent ({DECISIONS_DIR}/precedents/), --to knowledge ({KNOWLEDGE_DIR}/), --to workflow-skill (.agents/skills/${draft.name}/), or an explicit --target <dir>`,
      details: {
        draftDir,
        destinations: {
          precedent: "{DECISIONS_DIR}/precedents/",
          knowledge: "{KNOWLEDGE_DIR}/",
          "workflow-skill": `.agents/skills/${draft.name}/`,
        },
      },
      recovery: "Rerun mstar skill-draft promote <draft-dir> --to precedent ({DECISIONS_DIR}/precedents/), --to knowledge ({KNOWLEDGE_DIR}/), or --to workflow-skill (.agents/skills/<slug>/).",
    });
  }
  const checkoutRoot = resolveSkillDraftCheckoutRoot(context.cwd) ?? context.cwd;
  const defaultTarget = join(checkoutRoot, ".agents", "skills", draft.name);
  const harnessDir = destination === "precedent" || destination === "knowledge"
    ? resolveSkillDraftHarnessDir(context.cwd)
    : null;
  let precedentFields: {
    principles: string[];
    sourceType: "owner-decision" | "override" | "adr" | "pr-disagreement";
    reconsiderTrigger?: string;
    subsystems?: string[];
    coveredPaths?: string[];
    syncCommit?: string;
  } | undefined;
  if (destination === "precedent") {
    const principles = (parsed.data.principles ?? "").split(",").map((entry) => entry.trim()).filter((entry) => entry !== "");
    const sourceType = parsed.data.sourceType;
    if (principles.length === 0 || principles.some((entry) => !/^P\d+$/.test(entry)) || sourceType === undefined) {
      return refusalEnvelope({
        command: PROMOTE_ID,
        status: "refused",
        code: "skill-draft.precedent-fields-required",
        exitCode: 1,
        message: "promoting to a precedent requires --principles <P1,P2> and --source-type <owner-decision|override|adr|pr-disagreement> so the precedent records real decision facts",
        details: { draftDir, principles, sourceType: sourceType ?? null },
        recovery: "Rerun mstar skill-draft promote <draft-dir> --to precedent --principles P1,P2 --source-type owner-decision (or override | adr | pr-disagreement).",
      });
    }
    const subsystems = csvList(parsed.data.subsystems);
    const coveredPaths = csvList(parsed.data.coveredPaths);
    const syncCommit = coveredPaths.length > 0 ? resolveHeadCommitSha(context.cwd) ?? resolveHeadCommitSha(checkoutRoot) : null;
    precedentFields = {
      principles,
      sourceType,
      ...(parsed.data.reconsiderTrigger !== undefined ? { reconsiderTrigger: parsed.data.reconsiderTrigger } : {}),
      ...(subsystems.length > 0 ? { subsystems } : {}),
      ...(coveredPaths.length > 0 ? { coveredPaths } : {}),
      ...(coveredPaths.length > 0 && syncCommit !== null ? { syncCommit } : {}),
    };
  }
  if ((destination === "precedent" || destination === "knowledge") && harnessDir === null) {
    return refusalEnvelope({
      command: PROMOTE_ID,
      status: "refused",
      code: "path.harness-not-found",
      exitCode: 1,
      message: `harness dir not found from ${context.cwd}`,
      details: { cwd: context.cwd },
      recovery: "Run mstar harness init --decisions to create the harness and decisions corpus, then rerun mstar skill-draft promote <draft-dir> --to precedent.",
    });
  }
  try {
    if (destination === "precedent" && harnessDir !== null && precedentFields !== undefined) {
      const decisionsDir = resolveTrackedResultDir(checkoutRoot, harnessDir, "decisionsDir");
      const rendered = renderPrecedentFromDraft(draft, precedentFields);
      const written = writePromotedDocumentFile({
        targetFile: join(decisionsDir, "precedents", rendered.fileName),
        content: rendered.content,
        force: parsed.data.force,
        rootDir: checkoutRoot,
      });
      return {
        version: 1,
        command: PROMOTE_ID,
        status: "ok",
        code: `${PROMOTE_ID}.ok`,
        exitCode: 0,
        data: { name: draft.name, destination: "precedent", targetFile: written.targetFile, files: [rendered.fileName] },
      };
    }
    if (destination === "knowledge" && harnessDir !== null) {
      const knowledgeDir = resolveTrackedResultDir(checkoutRoot, harnessDir, "knowledgeDir");
      const { frontmatter, fenced } = extractFrontmatterAndBody(draft.text);
      let draftFm: Record<string, unknown> = {};
      if (fenced) {
        try {
          draftFm = parseDocumentFrontmatter(frontmatter, SKILL_DRAFT_FILE);
        } catch {
          draftFm = {};
        }
      }
      const fmString = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined);
      const category = fmString(parsed.data.category) ?? fmString(draftFm.category) ?? "best-practices";
      const knownProblemType = knowledgeProblemTypeForCategory(category);
      const validCategories = KNOWLEDGE_KNOWLEDGE_PROBLEM_TYPES
        .map((problemType) => KNOWLEDGE_CATEGORY_MAP[problemType])
        .filter((value): value is string => value !== undefined)
        .sort();
      if (
        knownProblemType === null ||
        !(KNOWLEDGE_KNOWLEDGE_PROBLEM_TYPES as readonly string[]).includes(knownProblemType) ||
        !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(category)
      ) {
        return refusalEnvelope({
          command: PROMOTE_ID,
          status: "refused",
          code: "skill-draft.knowledge-path-invalid",
          exitCode: 1,
          message: `knowledge category "${category}" must be a knowledge-track category; valid categories: ${validCategories.join(", ")}`,
          details: { draftDir, category, categories: validCategories },
          recovery: "Rerun mstar skill-draft promote <draft-dir> --to knowledge with --category set to one of: api-design, architecture-patterns, best-practices, conventions, design-patterns, developer-experience, documentation, testing-patterns, tooling-decisions, workflow-patterns.",
        });
      }
      const severity = fmString(parsed.data.severity) ?? fmString(draftFm.severity) ?? "low";
      if (!(KNOWLEDGE_SEVERITIES as readonly string[]).includes(severity)) {
        return refusalEnvelope({
          command: PROMOTE_ID,
          status: "refused",
          code: "skill-draft.knowledge-path-invalid",
          exitCode: 1,
          message: `knowledge severity "${severity}" must be one of ${KNOWLEDGE_SEVERITIES.join(", ")}`,
          details: { draftDir, severity, severities: [...KNOWLEDGE_SEVERITIES] },
          recovery: "Rerun mstar skill-draft promote <draft-dir> --to knowledge --severity <critical|high|medium|low> after correcting the draft frontmatter severity.",
        });
      }
      const moduleName = fmString(parsed.data.module);
      const affectedPaths = [...new Set([...csvList(parsed.data.affectedPaths), ...csvList(parsed.data.coveredPaths)])];
      const syncCommit = affectedPaths.length > 0 ? resolveHeadCommitSha(context.cwd) ?? resolveHeadCommitSha(checkoutRoot) : null;
      const rendered = renderKnowledgeFromDraft(draft, {
        category,
        problemType: knownProblemType,
        severity,
        ...(moduleName !== undefined ? { module: moduleName } : {}),
        ...(affectedPaths.length > 0 ? { affectedPaths } : {}),
        ...(affectedPaths.length > 0 && syncCommit !== null ? { syncCommit } : {}),
      });
      const written = writePromotedDocumentFile({
        targetFile: join(knowledgeDir, rendered.category, rendered.fileName),
        content: rendered.content,
        force: parsed.data.force,
        rootDir: checkoutRoot,
      });
      return {
        version: 1,
        command: PROMOTE_ID,
        status: "ok",
        code: `${PROMOTE_ID}.ok`,
        exitCode: 0,
        data: { name: draft.name, destination: "knowledge", category: rendered.category, targetFile: written.targetFile, files: [rendered.fileName] },
      };
    }
    const targetDir = parsed.data.target !== undefined
      ? resolve(context.cwd, parsed.data.target)
      : defaultTarget;
    const promoted = promoteSkillDraft({ draftDir, targetDir, force: parsed.data.force, rootDir: checkoutRoot });
    const isRepoSkillTarget = resolve(targetDir) === resolve(defaultTarget);
    const agentsIndex = isRepoSkillTarget
      ? refreshRepoSkillsIndexSafe(checkoutRoot)
      : { updated: false as const, reason: "custom-target" as const, skills: [] as string[] };
    return {
      version: 1,
      command: PROMOTE_ID,
      status: "ok",
      code: `${PROMOTE_ID}.ok`,
      exitCode: 0,
      data: { ...promoted, ...(destination === undefined ? {} : { destination }), agentsIndex },
    };
  } catch (error) {
    if (!(error instanceof SkillDraftError)) throw error;
    if (error.code === "skill-draft.target-exists") {
      const recovery = destination === "precedent"
        ? "Rerun mstar skill-draft promote <draft-dir> --to precedent --principles P1,P2 --source-type owner-decision --force to overwrite the existing target."
        : destination === "knowledge"
          ? "Rerun mstar skill-draft promote <draft-dir> --to knowledge --force to overwrite the existing target."
          : destination === "workflow-skill"
            ? "Rerun mstar skill-draft promote <draft-dir> --to workflow-skill --force to overwrite the existing target."
            : "Choose a new --target directory, or rerun mstar skill-draft promote <draft-dir> --target <dir> --force to overwrite the existing target.";
      return refusalEnvelope({
        command: PROMOTE_ID,
        status: "refused",
        code: error.code,
        exitCode: 1,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
        recovery,
      });
    }
    if (error.code === "skill-draft.target-invalid") {
      const recovery = destination === "precedent"
        ? "Remove or relocate the conflicting entry, then rerun mstar skill-draft promote <draft-dir> --to precedent --principles P1,P2 --source-type owner-decision."
        : destination === "knowledge"
          ? "Remove or relocate the conflicting entry, then rerun mstar skill-draft promote <draft-dir> --to knowledge."
          : destination === "workflow-skill"
            ? "Remove or relocate the conflicting entry, then rerun mstar skill-draft promote <draft-dir> --to workflow-skill."
            : "Remove or relocate the conflicting entry, or choose another --target directory, then rerun mstar skill-draft promote <draft-dir> --target <dir>.";
      return refusalEnvelope({
        command: PROMOTE_ID,
        status: "refused",
        code: error.code,
        exitCode: 1,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
        recovery,
      });
    }
    if (error.code === "skill-draft.precedent-fields-required") {
      return refusalEnvelope({
        command: PROMOTE_ID,
        status: "refused",
        code: error.code,
        exitCode: 1,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
        recovery: "Rerun mstar skill-draft promote <draft-dir> --to precedent --principles P1,P2 --source-type owner-decision (or override | adr | pr-disagreement).",
      });
    }
    if (error.code === "skill-draft.lint-failed") {
      return refusalEnvelope({
        command: PROMOTE_ID,
        status: "refused",
        code: error.code,
        exitCode: 1,
        message: error.message,
        ...(error.details === undefined ? {} : { details: error.details }),
        recovery: "Fix the draft SKILL.md so it carries no local .mstar/ paths and balanced code fences, then rerun mstar skill-draft promote <draft-dir> --to precedent.",
      });
    }
    return refusalEnvelope({
      command: PROMOTE_ID,
      status: "refused",
      code: "skill-draft.draft-invalid",
      exitCode: 1,
      message: error.message,
      ...(error.details === undefined ? {} : { details: error.details }),
      recovery: "Remove the unsupported entry from the draft directory, then rerun mstar skill-draft promote <draft-dir> --to workflow-skill.",
    });
  }
}

const generateCli: CommandDefinition["cli"] = {
  path: ["skill-draft", "generate"],
  arguments: [],
  options: [
    { key: "name", flags: "--name <slug>", required: true, help: "Stable lowercase-hyphen skill name written to the draft frontmatter and directory." },
    { key: "input", flags: "--input <file>", required: false, variadic: true, help: "Repeatable explicit regular .md, .txt or .jsonl file holding prompt samples (mutually exclusive with --from-drift, --from-issue, --from-knowledge)." },
    { key: "fromDrift", flags: "--from-drift <json-file>", required: false, help: "Structured input: read a drift candidate from an audit drift JSON report (mutually exclusive with --input, --from-issue, --from-knowledge)." },
    { key: "key", flags: "--key <rootCauseKey>", required: false, help: "Select one candidate rootCauseKey from --from-drift when multiple candidates exist." },
    { key: "fromIssue", flags: "--from-issue <id,id,...>", required: false, help: "Structured input: comma-separated issue IDs read read-only from collaboration.db." },
    { key: "fromKnowledge", flags: "--from-knowledge <doc-path>", required: false, help: "Structured input: regular .md document verified inside resolved {KNOWLEDGE_DIR}." },
    { key: "date", flags: "--date <YYYY-MM-DD>", required: false, help: "Optional draft date directory under {NOTES_DIR}/<date>/skill-drafts/<slug>/; defaults to today (UTC)." },
    { key: "overwrite", flags: "--overwrite", required: false, help: "Replace an existing draft directory for the same name and date." },
  ],
};

const promoteCli: CommandDefinition["cli"] = {
  path: ["skill-draft", "promote"],
  arguments: [{ key: "draft", required: true, variadic: false }],
  options: [
    { key: "to", flags: "--to <precedent|knowledge|workflow-skill>", required: false, help: "Built-in promotion destination: precedent writes {DECISIONS_DIR}/precedents/<yyyy-mm-dd>-<slug>.md; knowledge writes {KNOWLEDGE_DIR}/<category>/<slug>.md; workflow-skill writes .agents/skills/<slug>/SKILL.md and refreshes AGENTS.md markers." },
    { key: "principles", flags: "--principles <P1,P2>", required: false, help: "Required with --to precedent: comma-separated P# principle ids recorded in the precedent frontmatter." },
    { key: "sourceType", flags: "--source-type <owner-decision|override|adr|pr-disagreement>", required: false, help: "Required with --to precedent: the real decision source type recorded in the precedent frontmatter." },
    { key: "reconsiderTrigger", flags: "--reconsider-trigger <text>", required: false, help: "Optional with --to precedent: observable condition that reopens the ruling." },
    { key: "subsystems", flags: "--subsystems <csv>", required: false, help: "Optional with --to precedent: comma-separated subsystem names recorded in the precedent frontmatter." },
    { key: "coveredPaths", flags: "--covered-paths <csv>", required: false, help: "Optional with --to precedent (covered_paths) or --to knowledge (affected_paths): comma-separated paths; auto-pins sync_commit to HEAD." },
    { key: "affectedPaths", flags: "--affected-paths <csv>", required: false, help: "Optional with --to knowledge: comma-separated affected paths recorded as affected_paths; auto-pins sync_commit to HEAD." },
    { key: "module", flags: "--module <name>", required: false, help: "Optional with --to knowledge: knowledge frontmatter module (defaults to draft metadata or workflow)." },
    { key: "category", flags: "--category <dir>", required: false, help: "Optional with --to knowledge: knowledge category directory and frontmatter value (defaults to draft metadata or best-practices)." },
    { key: "severity", flags: "--severity <critical|high|medium|low>", required: false, help: "Optional with --to knowledge: knowledge frontmatter severity (defaults to draft metadata or low)." },
    { key: "target", flags: "--target <dir>", required: false, help: "Explicit custom destination directory (mutually exclusive with --to; omitting both --to and --target refuses skill-draft.destination-required)." },
    { key: "force", flags: "--force", required: false, help: "Overwrite an existing destination skill directory or promoted file." },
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
      description: "Deterministically write a redacted, human-reviewable SKILL.md draft under {NOTES_DIR}/<date>/skill-drafts/<slug>/ from explicit --input files or structured --from-drift / --from-issue / --from-knowledge sources, then run skill lint and single-file budget checks without network, LLM or child processes.",
      execute: executeGenerate,
    },
    {
      id: PROMOTE_ID,
      cli: promoteCli,
      input: promoteInputSchema,
      output: commandEnvelopeSchema,
      effects: ["write"],
      description: "Re-lint and budget-check a draft SKILL.md, then promote it to an explicit destination: --to precedent ({DECISIONS_DIR}/precedents/), --to knowledge ({KNOWLEDGE_DIR}/), --to workflow-skill (<project>/.agents/skills/<name>/ plus AGENTS.md marker refresh), or an explicit --target directory, without following symlinks or touching host configuration.",
      execute: executePromote,
    },
  ];
}
