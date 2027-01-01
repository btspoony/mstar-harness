import { z } from "zod";
import { commandEnvelopeSchema } from "../envelope.js";
import { refusalEnvelope } from "../envelope.js";
import { decodeInputDiagnostics } from "../input-diagnostics.js";
import type { CommandDefinition, CommandEffect, CommandEnvelope, InvocationContext } from "../types.js";

export const verbs = ["scaffold", "secret-scan", "supply-chain"] as const;
export type Verb = (typeof verbs)[number];
export type Input = {
  findings?: string; dir?: string; level?: string; round?: string; reviewsDir?: string; sha?: string; date?: string; repo?: string;
  path?: string;
  harness?: string;
};
const inputSchema = z.object({
  findings: z.string().optional(), dir: z.string().optional(), level: z.string().optional(), round: z.string().optional(), reviewsDir: z.string().optional(),
  sha: z.string().optional(), date: z.string().optional(), repo: z.string().optional(),
  path: z.string().optional(),
  harness: z.string().min(1).optional(),
});
type ContractVerb = "scaffold";
const contracts: Record<ContractVerb, { args: { key: string; required: boolean; variadic: boolean }[]; options: { key: string; flags: string; required: boolean; help?: string; defaultValue?: unknown; context?: "sessionId" }[]; effects: readonly CommandEffect[]; description: string }> = {
  scaffold: { args: [{ key: "findings", required: true, variadic: false }], options: [
    { key: "level", flags: "--level <quick|standard|deep>", required: false, help: "Audit effort level; defaults to standard." },
    { key: "round", flags: "--round <n>", required: false, help: "Run round, an integer >= 1; omitted, one more than the highest round already recorded for the date and level." },
    { key: "reviewsDir", flags: "--reviews-dir <dir>", required: false, help: "Review root; defaults to {REVIEW_DIR} under the harness dir." },
    { key: "dir", flags: "--dir <out-dir>", required: false, help: "Whole run-dir override; --level, --round and --reviews-dir are then ignored." },
    { key: "sha", flags: "--sha <commit>", required: false, help: "Defaults to the current Git HEAD short SHA; uses unknown if Git cannot resolve it." },
    { key: "date", flags: "--date <YYYY-MM-DD>", required: false, help: "Defaults to the local calendar date." }, { key: "repo", flags: "--repo <name>", required: false },
  ], effects: ["read", "write"], description: "Scaffold the audit review report for one run under {REVIEW_DIR} from a JSON findings array or {findings:[...]}; each finding requires non-empty title and description plus valid priority, effort, risk and category. Confidence defaults to MED and evidence defaults to []." },
};
export function idFor(verb: Verb): string { return `audit.${verb}`; }

/**
 * The audit catalog: verbs, CLI syntax, input schemas, help and the published
 * requirements. Nothing here reads the engine, so publishing the catalog does
 * not initialize `review-qc` or `workflow`; execution lives in
 * `./audit.impl.js` behind the asynchronous `execute` boundary.
 */
export function makeAuditDefinition(
  verb: ContractVerb,
  execute: (verb: Verb, input: Input, context: InvocationContext) => Promise<CommandEnvelope>,
  published?: { id: string; path: string[]; withHarness?: boolean },
): CommandDefinition<Input, unknown> {
  const contract = contracts[verb];
  const id = published?.id ?? idFor(verb);
  const options = published?.withHarness === true
    ? [
        ...contract.options.map((option) => option.key === "dir" ? { ...option, help: "Whole run-dir override; exclusive with --level, --round and --reviews-dir." } : option),
        { key: "harness", flags: "--harness <path>", required: false, help: "Absolute harness root; defaults to the invocation workspace." },
      ]
    : contract.options;
  const fields = [...contract.args.map(({ key }) => key), ...options.filter(({ context }) => context === undefined).map(({ key }) => key)];
  const input = inputSchema.pick(Object.fromEntries(fields.map((field) => [field, true])) as never);
  const routes = ["cli", "mcp"] as const;
  const requirements = routes.flatMap((route) => [
    { name: "findings", ownership: "caller" as const, route, required: true, constraint: "JSON array or object with findings array; each finding needs title, description, priority, effort, risk and category; confidence defaults to MED and evidence to []" },
    { name: "date", ownership: "derivable" as const, route, required: false, constraint: "defaults to the local calendar date" },
    { name: "level", ownership: "derivable" as const, route, required: false, ...(published?.withHarness === true ? { alternatives: { cardinality: "at-most-one" as const, members: [{ name: "dir" }, { name: "level" }] } } : {}), constraint: "one of quick | standard | deep; defaults to standard" },
    { name: "round", ownership: "derivable" as const, route, required: false, ...(published?.withHarness === true ? { alternatives: { cardinality: "at-most-one" as const, members: [{ name: "dir" }, { name: "round" }] } } : {}), constraint: "integer >= 1; omitted, one more than the highest round already present for the date and level" },
    { name: "reviewsDir", ownership: "derivable" as const, route, required: false, ...(published?.withHarness === true ? { alternatives: { cardinality: "at-most-one" as const, members: [{ name: "dir" }, { name: "reviewsDir" }] } } : {}), constraint: "defaults to {REVIEW_DIR} under the harness dir" },
    { name: "dir", ownership: "derivable" as const, route, required: false, constraint: "whole run-dir override; the report action refuses --level, --round and --reviews-dir with it" },
    { name: "sha", ownership: "derivable" as const, route, required: false, constraint: "defaults to current Git HEAD short SHA or unknown if unavailable" },
    ...(published?.withHarness === true ? [{ name: "harness", ownership: "caller" as const, route, required: false, constraint: "absolute harness root; required by an unpinned MCP connection and defaults to the invocation workspace on the CLI" }] : []),
  ]);
  return {
    id,
    cli: { path: published?.path ?? ["audit", verb], arguments: contract.args, options },
    input, output: commandEnvelopeSchema, effects: contract.effects, description: contract.description,
    requirements,
    async execute(raw, context) {
      const parsed = input.safeParse(raw);
      return parsed.success
        ? execute(verb, parsed.data, context)
        : refusalEnvelope({
            command: id, status: "usage", code: "command.invalid-input", exitCode: 2,
            message: "Invalid input.",
            diagnostics: decodeInputDiagnostics(parsed.error, raw),
          });
    },
  };
}

const scanInputSchema = z.object({
  kind: z.enum(["secret-scan", "supply-chain"]),
  path: z.string().optional(),
}).strict();
type ScanInput = z.infer<typeof scanInputSchema>;

function makeScanDefinition(): CommandDefinition<ScanInput, unknown> {
  const id = "audit.scan";
  const input = scanInputSchema;
  return {
    id,
    cli: {
      path: ["audit", "scan"],
      arguments: [
        { key: "kind", required: true, variadic: false, choices: ["secret-scan", "supply-chain"] },
        { key: "path", required: false, variadic: false },
      ],
      options: [],
    },
    input, output: commandEnvelopeSchema, effects: ["read", "validate", "process"],
    description: "Scan a repository under one explicit kind: secret-scan checks tracked files for credentials; supply-chain runs the dependency and policy checks. The kind is required; path defaults to the current directory.",
    requirements: (["cli", "mcp"] as const).flatMap((route) => [
      { name: "kind", ownership: "caller" as const, route, required: true, constraint: "secret-scan | supply-chain" },
      { name: "path", ownership: "derivable" as const, route, required: false, constraint: "defaults to current working directory" },
    ]),
    async execute(raw, context) {
      const parsed = input.safeParse(raw);
      return parsed.success
        ? executeAudit(parsed.data.kind, { path: parsed.data.path }, context, id)
        : refusalEnvelope({
            command: id, status: "usage", code: "command.invalid-input", exitCode: 2,
            message: "Invalid input.",
            diagnostics: decodeInputDiagnostics(parsed.error, raw),
          });
    },
  };
}

const validateInputSchema = z.object({
  report: z.string().min(1),
  list: z.enum(["violations", "secrets"]).optional(),
  offset: z.number().int().min(0).optional(),
}).strict();
export type ValidateInput = z.infer<typeof validateInputSchema>;

function makeValidateDefinition(): CommandDefinition<ValidateInput, unknown> {
  const id = "audit.validate";
  const input = validateInputSchema;
  return {
    id,
    cli: {
      path: ["audit", "validate"],
      arguments: [{ key: "report", required: true, variadic: false }],
      options: [
        { key: "list", flags: "--list <violations|secrets>", required: false, help: "Which list to page; omit to return the first page of both lists." },
        { key: "offset", flags: "--offset <n>", required: false, help: "Zero-based row offset; pass page.nextOffset to fetch the next page." },
      ],
    },
    input, output: commandEnvelopeSchema, effects: ["read", "validate"],
    description: "Validate a review report for credentials (mstar-audit Hard Rule 4) without reproducing secret values; returns full counts and bounded pages of violations and {line, type} secret rows.",
    requirements: (["cli", "mcp"] as const).flatMap((route) => [
      { name: "report", ownership: "caller" as const, route, required: true, constraint: "path to one review report file" },
      { name: "list", ownership: "caller" as const, route, required: false, constraint: "violations | secrets; omitted returns the first page of both lists" },
      { name: "offset", ownership: "caller" as const, route, required: false, constraint: "zero-based row offset; pass page.nextOffset to fetch the next page" },
    ]),
    async execute(raw, context) {
      const parsed = input.safeParse(raw);
      return parsed.success
        ? executeAuditValidate(parsed.data, context, id)
        : refusalEnvelope({
            command: id, status: "usage", code: "command.invalid-input", exitCode: 2,
            message: "Invalid input.",
            diagnostics: decodeInputDiagnostics(parsed.error, raw),
          });
    },
  };
}

const driftInputSchema = z.object({
  prFindings: z.string().min(1).optional(),
  harness: z.string().optional(),
  includeCuratedKnowledge: z.boolean().optional(),
  includeDecisions: z.boolean().optional(),
}).strict();
export type DriftInput = z.infer<typeof driftInputSchema>;

function makeDriftDefinition(): CommandDefinition<DriftInput, unknown> {
  const id = "audit.drift";
  const input = driftInputSchema;
  return {
    id,
    cli: {
      path: ["audit", "drift"],
      arguments: [],
      options: [
        { key: "prFindings", flags: "--pr-findings <file>", required: false, help: "Optional operator-supplied PR findings JSON file: {findings:[{rootCauseKey, pr, source?, location?, observedBehavior?}]} or a bare array." },
        { key: "harness", flags: "--harness <path>", required: false, help: "Absolute harness root holding evidence/ and collaboration.db; defaults to the resolved control root or invocation workspace." },
        { key: "includeCuratedKnowledge", flags: "--include-curated-knowledge", required: false, help: "Also scan resolved {KNOWLEDGE_DIR} for Markdown docs with frontmatter promote_candidate: true and emit curatedCandidates[]." },
        { key: "includeDecisions", flags: "--include-decisions", required: false, help: "Also scan {HARNESS_DIR}/{notes,evidence} for active owner-decisions.md overrides, revisions, and sanitized notes and emit decisionOverrides[]; totals.decisionsScanned counts only active (non-superseded, newest per bundleId + decisionKey) decision receipts." },
      ],
    },
    input, output: commandEnvelopeSchema, effects: ["read"],
    description: "Read-only drift miner: clusters Steering Memos, issue-store occurrences, and an optional PR findings file by root-cause key; reports only clusters with at least 2 occurrences across 2 distinct sources with a constraint-ladder carrier (remove, test, lint, runtime, prose, skill) and target-path sketch, lists skipped clusters with reasons, and optionally scans {KNOWLEDGE_DIR} for promote_candidate: true entries or {HARNESS_DIR}/{notes,evidence} for active owner-decisions.md overrides (totals.decisionsScanned counts only active non-superseded decision receipts, newest per bundleId + decisionKey).",
    requirements: (["cli", "mcp"] as const).flatMap((route) => [
      { name: "prFindings", ownership: "caller" as const, route, required: false, constraint: "path to an operator-supplied PR findings JSON file; no network or child process is used to fetch findings" },
      { name: "harness", ownership: "caller" as const, route, required: false, constraint: "absolute harness root to mine; defaults to the resolved control root or invocation workspace" },
      { name: "includeCuratedKnowledge", ownership: "caller" as const, route, required: false, constraint: "optional boolean flag to include curatedCandidates[] from resolved {KNOWLEDGE_DIR}" },
      { name: "includeDecisions", ownership: "caller" as const, route, required: false, constraint: "optional boolean flag to include decisionOverrides[] and totals.decisionsScanned from owner-decisions.md; decisionsScanned counts only active (non-superseded, newest per bundleId + decisionKey) receipts" },
    ]),
    async execute(raw, context) {
      const parsed = input.safeParse(raw);
      return parsed.success
        ? executeAuditDrift(parsed.data, context, id)
        : refusalEnvelope({
            command: id, status: "usage", code: "command.invalid-input", exitCode: 2,
            message: "Invalid input.",
            diagnostics: decodeInputDiagnostics(parsed.error, raw),
          });
    },
  };
}

const healthInputSchema = z.object({
  projectDir: z.string().min(1).optional(),
  harness: z.string().optional(),
}).strict();
export type HealthInput = z.infer<typeof healthInputSchema>;

function makeHealthDefinition(): CommandDefinition<HealthInput, unknown> {
  const id = "audit.health";
  const input = healthInputSchema;
  return {
    id,
    cli: {
      path: ["audit", "health"],
      arguments: [],
      options: [
        { key: "projectDir", flags: "--project-dir <abs>", required: false, help: "Absolute project root holding {DECISIONS_DIR}/{principles.md,goals.md,autonomy.md} and .agents/skills/project-decision/SKILL.md; defaults to the invocation workspace." },
        { key: "harness", flags: "--harness <abs>", required: false, help: "Absolute harness root holding notes/, evidence/, and planboard.md; defaults to the resolved control root or <project-dir>/.mstar when present. decisionOverrideSummary.decisionsScanned counts only active (non-superseded, newest per bundleId + decisionKey) decision receipts. Settle reviewed receipts with mstar audit override-review (appends to decision-override-reviews.json); health stays read-only." },
      ],
    },
    input, output: commandEnvelopeSchema, effects: ["read"],
    description: "Read-only decision corpus health miner: checks {DECISIONS_DIR}/{principles.md,goals.md,autonomy.md} and active precedents/*.md for sync_commit drift, line budget, Autonomy Tiers, and subsystem goals, advises when the fixed .agents/skills/project-decision/SKILL.md router is missing, summarizes active owner-decisions.md overrides (decisionsScanned counts only active non-superseded decision receipts, newest per bundleId + decisionKey) and planboard.md counts, and emits zero-write mstar planboard add suggestions. Reviewed override/note signals are settled with mstar audit override-review, not by this read-only command.",
    requirements: (["cli", "mcp"] as const).flatMap((route) => [
      { name: "projectDir", ownership: "caller" as const, route, required: false, constraint: "absolute project root containing {DECISIONS_DIR}/{principles.md,goals.md,autonomy.md}; defaults to the invocation workspace on the CLI" },
      { name: "harness", ownership: "caller" as const, route, required: false, constraint: "optional absolute harness root containing notes/, evidence/, and planboard.md; decisionOverrideSummary.decisionsScanned counts only active (non-superseded, newest per bundleId + decisionKey) decision receipts" },
    ]),
    async execute(raw, context) {
      const parsed = input.safeParse(raw);
      return parsed.success
        ? executeAuditHealth(parsed.data, context, id)
        : refusalEnvelope({
            command: id, status: "usage", code: "command.invalid-input", exitCode: 2,
            message: "Invalid input.",
            diagnostics: decodeInputDiagnostics(parsed.error, raw),
          });
    },
  };
}

const overrideReviewInputSchema = z.object({
  decisionId: z.string().trim().min(1),
  receiptId: z.string().trim().min(1),
  targetRevision: z.string().trim().min(1),
  reviewer: z.string().trim().min(1),
  reason: z.string().trim().min(1),
  harness: z.string().trim().min(1).optional(),
}).strict();
export type OverrideReviewInput = z.infer<typeof overrideReviewInputSchema>;

function makeOverrideReviewDefinition(): CommandDefinition<OverrideReviewInput, unknown> {
  const id = "audit.override-review";
  const input = overrideReviewInputSchema;
  return {
    id,
    cli: {
      path: ["audit", "override-review"],
      arguments: [],
      options: [
        { key: "decisionId", flags: "--decision-id <id>", required: true, help: "Decision id of the active owner-decisions.md receipt to mark reviewed." },
        { key: "receiptId", flags: "--receipt-id <id>", required: true, help: "Receipt id of the active owner-decisions.md receipt to mark reviewed." },
        { key: "targetRevision", flags: "--target-revision <rev>", required: true, help: "Target revision recorded on the receipt; a revised receipt needs a new review." },
        { key: "reviewer", flags: "--reviewer <name>", required: true, help: "Reviewer name recorded on the settlement entry." },
        { key: "reason", flags: "--reason <text>", required: true, help: "Why this override/note signal was reviewed." },
        { key: "harness", flags: "--harness <path>", required: false, help: "Absolute harness root; defaults to the resolved control root or invocation workspace." },
      ],
    },
    input, output: commandEnvelopeSchema, effects: ["read", "write"],
    description: "Settle a reviewed owner-decisions.md override/note receipt by atomically appending one entry to {HARNESS_DIR}/decision-override-reviews.json. Settlement is idempotent for the same decisionId/receiptId/targetRevision triple; owner-decisions.md history is never edited and audit health counts only unsettled signals.",
    requirements: (["cli", "mcp"] as const).flatMap((route) => [
      { name: "decisionId", ownership: "caller" as const, route, required: true, constraint: "decision id of an active owner-decisions.md override/note receipt" },
      { name: "receiptId", ownership: "caller" as const, route, required: true, constraint: "receipt id of the active owner-decisions.md receipt" },
      { name: "targetRevision", ownership: "caller" as const, route, required: true, constraint: "target_revision recorded on the receipt" },
      { name: "reviewer", ownership: "caller" as const, route, required: true, constraint: "reviewer name recorded on the settlement entry" },
      { name: "reason", ownership: "caller" as const, route, required: true, constraint: "why the override/note signal was reviewed" },
      { name: "harness", ownership: "caller" as const, route, required: false, constraint: "absolute harness root; defaults to the resolved control root or invocation workspace" },
    ]),
    async execute(raw, context) {
      const parsed = input.safeParse(raw);
      return parsed.success
        ? executeAuditOverrideReview(parsed.data, context, id)
        : refusalEnvelope({
            command: id, status: "usage", code: "command.invalid-input", exitCode: 2,
            message: "Invalid input.",
            diagnostics: decodeInputDiagnostics(parsed.error, raw),
          });
    },
  };
}

const decisionEvalInputSchema = z.object({
  mode: z.enum(["init", "lint", "score"]),
  dir: z.string().min(1).optional(),
  harness: z.string().min(1).optional(),
  fromOverrides: z.boolean().optional(),
  force: z.boolean().optional(),
  armB: z.string().min(1).optional(),
  armA: z.string().min(1).optional(),
}).strict();
export type DecisionEvalInput = z.infer<typeof decisionEvalInputSchema>;

function makeDecisionEvalDefinition(): CommandDefinition<DecisionEvalInput, unknown> {
  const id = "audit.decision-eval";
  const input = decisionEvalInputSchema;
  return {
    id,
    cli: {
      path: ["audit", "decision-eval"],
      arguments: [{ key: "mode", required: true, variadic: false, choices: ["init", "lint", "score"] }],
      options: [
        { key: "dir", flags: "--dir <abs>", required: false, help: "Absolute eval directory holding packets/ and sealed/; defaults to {HARNESS_DIR}/evals/decisions." },
        { key: "harness", flags: "--harness <abs>", required: false, help: "Absolute harness root holding notes/ and evidence/; defaults to the resolved control root or <cwd>/.mstar." },
        { key: "fromOverrides", flags: "--from-overrides", required: false, help: "init only: seed redacted discriminating draft stubs from scanDecisionOverrides(harnessRoot)." },
        { key: "force", flags: "--force", required: false, help: "init only: overwrite existing packets/cases.json and sealed/ground-truth.json." },
        { key: "armB", flags: "--arm-b <file>", required: false, help: "score only (required): path to closecall-predictions/v1 JSON for Arm B." },
        { key: "armA", flags: "--arm-a <file>", required: false, help: "score only: optional path to closecall-predictions/v1 JSON for Arm A baseline." },
      ],
    },
    input, output: commandEnvelopeSchema, effects: ["read", "write"],
    description: "File-native close-call decision calibration evaluation (`init`, `lint`, `score`): scaffolds blind packets separated from sealed ground truth (optional `--from-overrides`), runs read-only leakage/schema/balance pre-flight checks, and scores Arm B (and optional Arm A) predictions with saturation and L1 eligibility.",
    requirements: (["cli", "mcp"] as const).flatMap((route) => [
      { name: "mode", ownership: "caller" as const, route, required: true, constraint: "init | lint | score" },
      { name: "dir", ownership: "derivable" as const, route, required: false, constraint: "absolute eval directory; defaults to {HARNESS_DIR}/evals/decisions" },
      { name: "harness", ownership: "caller" as const, route, required: false, constraint: "absolute harness root; used to resolve default eval dir and --from-overrides" },
      { name: "fromOverrides", ownership: "caller" as const, route, required: false, condition: { field: "mode", equals: "init" }, constraint: "init only: seed redacted discriminating drafts from owner decision overrides" },
      { name: "force", ownership: "caller" as const, route, required: false, condition: { field: "mode", equals: "init" }, constraint: "init only: allow overwriting existing scaffold files" },
      { name: "armB", ownership: "caller" as const, route, required: true, condition: { field: "mode", equals: "score" }, constraint: "score only (required): closecall-predictions/v1 JSON file for Arm B" },
      { name: "armA", ownership: "caller" as const, route, required: false, condition: { field: "mode", equals: "score" }, constraint: "score only: optional closecall-predictions/v1 JSON file for Arm A" },
    ]),
    async execute(raw, context) {
      const parsed = input.safeParse(raw);
      return parsed.success
        ? executeAuditDecisionEval(parsed.data, context, id)
        : refusalEnvelope({
            command: id, status: "usage", code: "command.invalid-input", exitCode: 2,
            message: "Invalid input.",
            diagnostics: decodeInputDiagnostics(parsed.error, raw),
          });
    },
  };
}

export function getAuditCommandDefinitions(): readonly CommandDefinition[] {
  return [
    makeAuditDefinition("scaffold", (verb, input, context) => executeAudit(verb, input, context, "audit.report"), {
      id: "audit.report",
      path: ["audit", "report"],
      withHarness: true,
    }),
    makeScanDefinition(),
    makeValidateDefinition(),
    makeDriftDefinition(),
    makeHealthDefinition(),
    makeOverrideReviewDefinition(),
    makeDecisionEvalDefinition(),
  ];
}

function executeAudit(verb: Verb, input: Input, context: InvocationContext, commandId?: string): Promise<CommandEnvelope> {
  return import("./audit.impl.js").then((module) => module.executeAudit(verb, input, context, commandId));
}

function executeAuditValidate(input: ValidateInput, context: InvocationContext, commandId?: string): Promise<CommandEnvelope> {
  return import("./audit.impl.js").then((module) => module.executeAuditValidate(input, context, commandId));
}

function executeAuditDrift(input: DriftInput, context: InvocationContext, commandId?: string): Promise<CommandEnvelope> {
  return import("./audit.impl.js").then((module) => module.executeAuditDrift(input, context, commandId));
}

function executeAuditHealth(input: HealthInput, context: InvocationContext, commandId?: string): Promise<CommandEnvelope> {
  return import("./audit.impl.js").then((module) => module.executeAuditHealth(input, context, commandId));
}

function executeAuditOverrideReview(input: OverrideReviewInput, context: InvocationContext, commandId?: string): Promise<CommandEnvelope> {
  return import("./audit.impl.js").then((module) => module.executeAuditOverrideReview(input, context, commandId));
}

function executeAuditDecisionEval(input: DecisionEvalInput, context: InvocationContext, commandId?: string): Promise<CommandEnvelope> {
  return import("./audit.impl.js").then((module) => module.executeAuditDecisionEval(input, context, commandId));
}
