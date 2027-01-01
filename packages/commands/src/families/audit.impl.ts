import { execFileSync } from "node:child_process";
import { closeSync, constants, existsSync, lstatSync, openSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { pageAuditValidate, REVIEW_RUN_LEVELS, resolveKnowledgeDir, resolveReviewDir, validateAuditDoc, withFileLockSync } from "@mstar-harness/engine/kernel";
import { scanIssueOccurrencesLocal } from "@mstar-harness/engine/application/issue";
import { parsePlanboard, PLANBOARD_FILE } from "@mstar-harness/engine/collaboration";
import { AUDIT_CATEGORIES, AUDIT_CONFIDENCES, AUDIT_EFFORTS, AUDIT_PRIORITIES, AUDIT_RISKS, scanSecrets, scaffoldAuditReport, supplyChainChecks } from "@mstar-harness/engine/review-qc";
import type { AuditFinding } from "@mstar-harness/engine/review-qc";
import { checkCompassHealth, CompassHealthError, DecisionEvalError, DECISION_OVERRIDE_REVIEWS_FILE, DriftMinerError, initDecisionEval, lintDecisionEval, mineDriftCandidates, readDecisionOverrideReviewLedger, readPrFindings, scanDecisionOverrides, scoreDecisionEval, writeFileAtomic } from "@mstar-harness/engine/run";
import { SddScriptError } from "@mstar-harness/engine/kernel";
import type { CompassPlanboardSummary, DecisionOverrideReviewRecord, DriftIssueOccurrence, DriftPrFinding } from "@mstar-harness/engine/run";
import { resolveCliPath } from "../host-health.js";
import { refusalEnvelope, refusalMessageBody, refusalSuffix } from "../envelope.js";
import { engineErrorFacts, unexpectedThrowFailure } from "./family-refusal.js";
import { launchDirectoryRefusal } from "./launch-workspace.js";
import type { CommandEnvelope, InvocationContext } from "../types.js";
import { idFor, type DecisionEvalInput, type DriftInput, type HealthInput, type Input, type OverrideReviewInput, type ValidateInput, type Verb } from "./audit.js";

/**
 * see skills/mstar-audit/SKILL.md
 * The engine-reading half of the audit family: findings parsing, the review-qc
 * scaffold/scan/supply-chain calls. Only `./audit.js` reaches it, inside the
 * asynchronous `execute` boundary.
 */
function ok<T>(id: string, data: T): CommandEnvelope<T> { return { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data }; }
export function failure(id: string, error: unknown, domainId: string = id): CommandEnvelope<never> {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof SddScriptError && error.exitCode === 2) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message });
  const { code, details } = engineErrorFacts(error);
  return refusalEnvelope({
    command: id, status: "refused", code: code ?? `${domainId}.refused`, exitCode: 1, message,
    details: details ?? {},
    recovery: "Correct the reported audit input or source problem, then rerun mstar audit validate <report>.",
  });
}
function required(value: string | undefined, label: string): string {
  if (value === undefined || value.trim() === "") throw new SddScriptError(`${label} is required`, 2);
  return value;
}
function resolvePath(cwd: string, value: string): string { return resolveCliPath(value, cwd); }
function parseFindings(text: string): { findings: AuditFinding[]; needsVerification?: { lead: string; how: string; evidence?: string }[]; hardeningChecked?: { kind: "Hardening" | "Checked and clean"; text: string }[] } {
  let data: unknown;
  try { data = JSON.parse(text); } catch { throw new SddScriptError("findings file is not valid JSON", 2); }
  const doc = Array.isArray(data) ? { findings: data } : data;
  if (doc === null || typeof doc !== "object" || !Array.isArray((doc as Record<string, unknown>).findings)) throw new SddScriptError("findings file must be an array or an object with a findings array", 2);
  const raw = doc as Record<string, unknown>;
  // see skills/mstar-audit/SKILL.md — The report's "considered and rejected" section is author-written: the
  // scaffold has no input for it, so a key here would be silently dropped.
  if (raw.rejected !== undefined) throw new SddScriptError('findings file key "rejected" is not a scaffold input; write "## Findings considered and rejected" in the report after scaffold', 2);
  const findings = (raw.findings as unknown[]).map((value, index): AuditFinding => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) throw new SddScriptError(`findings[${index}] is not an object`, 2);
    const row = value as Record<string, unknown>;
    const enumValue = <T extends string>(field: string, values: readonly T[]): T => {
      const selected = row[field];
      if (typeof selected !== "string" || !values.includes(selected as T)) throw new SddScriptError(`findings[${index}].${field} must be one of ${values.join("|")}`, 2);
      return selected as T;
    };
    const title = typeof row.title === "string" ? row.title.trim() : "";
    const impact = typeof row.description === "string" ? row.description.trim() : "";
    if (!title || !impact) throw new SddScriptError(`findings[${index}] needs non-empty title and description`, 2);
    const priority = enumValue("priority", AUDIT_PRIORITIES);
    const effort = enumValue("effort", AUDIT_EFFORTS);
    const risk = enumValue("risk", AUDIT_RISKS);
    const category = enumValue("category", AUDIT_CATEGORIES);
    const confidence = row.confidence === undefined ? "MED" : enumValue("confidence", AUDIT_CONFIDENCES);
    const evidence = row.evidence === undefined ? [] : row.evidence;
    if (!Array.isArray(evidence)) throw new SddScriptError(`findings[${index}].evidence must be an array`, 2);
    const normalizedEvidence = evidence.map((entry, itemIndex) => {
      if (typeof entry === "string" && entry.trim() !== "") return entry;
      if (entry === null || typeof entry !== "object" || Array.isArray(entry)) throw new SddScriptError(`findings[${index}].evidence[${itemIndex}] must be a non-empty string or location object`, 2);
      const location = entry as Record<string, unknown>;
      if (typeof location.file !== "string" || location.file === "" || typeof location.description !== "string" || location.description.trim() === "") throw new SddScriptError(`findings[${index}].evidence[${itemIndex}] requires a repository-relative file and non-empty description`, 2);
      if (location.line !== undefined && (typeof location.line !== "number" || !Number.isSafeInteger(location.line) || location.line <= 0)) throw new SddScriptError(`findings[${index}].evidence[${itemIndex}].line must be a positive integer`, 2);
      return { file: location.file, ...(location.line !== undefined ? { line: location.line } : {}), description: location.description };
    });
    const fingerprint = row.fingerprint;
    if (fingerprint !== undefined && (typeof fingerprint !== "string" || fingerprint === "")) throw new SddScriptError(`findings[${index}].fingerprint must be a non-empty string`, 2);
    const optionalText = (key: string): string | undefined => {
      const v = row[key];
      if (v === undefined) return undefined;
      if (typeof v !== "string" || v.trim() === "") throw new SddScriptError(`findings[${index}].${key} must be a non-empty string`, 2);
      return v.trim();
    };
    const severity = row.severity as AuditFinding["severity"];
    if (severity !== undefined) {
      if (severity === null || typeof severity !== "object" || !["likelihood", "impact", "overall"].every((key) => ["informational", "low", "medium", "high", "critical"].includes(severity[key as keyof typeof severity] as string))) throw new SddScriptError(`findings[${index}].severity must contain likelihood, impact and overall ranks`, 2);
    }
    const trace = row.trace;
    if (trace !== undefined && !Array.isArray(trace)) throw new SddScriptError(`findings[${index}].trace must be an array`, 2);
    // see skills/mstar-audit/references/finding-format.md — proposedDiff keeps its whitespace/newlines, so only visible-non-empty validation applies.
    const proposedDiff = row.proposedDiff;
    if (proposedDiff !== undefined && (typeof proposedDiff !== "string" || proposedDiff.trim() === "")) {
      throw new SddScriptError(`findings[${index}].proposedDiff must be a non-empty string`, 2);
    }
    return {
      title, impact, priority, effort, risk, category, confidence, evidence: normalizedEvidence as AuditFinding["evidence"],
      ...(fingerprint !== undefined ? { fingerprint } : {}), ...(severity !== undefined ? { severity } : {}),
      ...(trace !== undefined ? { trace: trace as AuditFinding["trace"] } : {}),
      ...(optionalText("fixSketch") !== undefined ? { fixSketch: optionalText("fixSketch") } : {}),
      ...(optionalText("verification") !== undefined ? { verification: optionalText("verification") } : {}),
      ...(proposedDiff !== undefined ? { proposedDiff: proposedDiff as string } : {}),
    };
  });
  const needsVerification = raw.needsVerification;
  if (needsVerification !== undefined && !Array.isArray(needsVerification)) throw new SddScriptError("needsVerification must be an array of {lead, how, evidence?}", 2);
  const parsedVerification = needsVerification?.map((entry, index) => {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) throw new SddScriptError(`needsVerification[${index}] is not an object`, 2);
    const item = entry as Record<string, unknown>;
    const lead = typeof item.lead === "string" ? item.lead.trim() : "";
    const how = typeof item.how === "string" ? item.how.trim() : "";
    if (!lead || !how) throw new SddScriptError(`needsVerification[${index}] needs non-empty lead and how`, 2);
    const evidence = typeof item.evidence === "string" && item.evidence.trim() ? item.evidence.trim() : undefined;
    return { lead, how, ...(evidence !== undefined ? { evidence } : {}) };
  });
  const hardeningChecked = raw.hardeningChecked;
  if (hardeningChecked !== undefined && !Array.isArray(hardeningChecked)) throw new SddScriptError("hardeningChecked must be an array of {kind, text}", 2);
  const parsedHardening = hardeningChecked?.map((entry, index) => {
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) throw new SddScriptError(`hardeningChecked[${index}] is not an object`, 2);
    const item = entry as Record<string, unknown>;
    const kind = item.kind;
    const text = typeof item.text === "string" ? item.text.trim() : "";
    if (kind !== "Hardening" && kind !== "Checked and clean") throw new SddScriptError(`hardeningChecked[${index}].kind must be Hardening|Checked and clean`, 2);
    if (!text) throw new SddScriptError(`hardeningChecked[${index}] needs non-empty text`, 2);
    return { kind: kind as "Hardening" | "Checked and clean", text };
  });
  return {
    findings,
    ...(parsedVerification !== undefined ? { needsVerification: parsedVerification } : {}),
    ...(parsedHardening !== undefined ? { hardeningChecked: parsedHardening } : {}),
  };
}
export async function executeAuditValidate(
  input: ValidateInput,
  context: InvocationContext,
  commandId: string = "audit.validate",
): Promise<CommandEnvelope> {
  const id = commandId;
  const unnamedReport = launchDirectoryRefusal(id, context, {
    fields: [{ field: "report", subject: "the report file", value: input.report }],
  });
  if (unnamedReport !== undefined) return unnamedReport;
  const abs = resolvePath(context.cwd, input.report);
  if (!existsSync(abs)) {
    return refusalEnvelope({
      command: id,
      status: "refused",
      code: "audit.validate.report-missing",
      exitCode: 1,
      message: `report file not found: ${abs}`,
      recovery: "Confirm report_path is an absolute path to an existing review report; resolve {REVIEW_DIR} with `mstar harness paths`.",
    });
  }
  let text: string;
  try {
    text = readFileSync(abs, "utf8");
  } catch (error) {
    const reason = (error as NodeJS.ErrnoException).code ?? (error instanceof Error ? error.message : "read failed");
    return refusalEnvelope({
      command: id,
      status: "refused",
      code: "audit.validate.report-unreadable",
      exitCode: 1,
      message: `report file unreadable (${reason}): ${abs}`,
      recovery: "Confirm report_path names a readable regular file, not a directory or permission-denied path; resolve {REVIEW_DIR} with `mstar harness paths`.",
    });
  }
  const result = validateAuditDoc(text, abs);
  const paged = pageAuditValidate(result, {
    ...(input.list !== undefined ? { list: input.list } : {}),
    ...(input.offset !== undefined ? { offset: input.offset } : {}),
  });
  if (result.ok) return ok(id, paged);
  return refusalEnvelope({
    command: id,
    status: "refused",
    code: "audit.validate.secrets-found",
    exitCode: 1,
    message: `${paged.counts.secrets} credential finding(s) in ${abs} \u2014 mstar-audit Hard Rule 4`,
    details: { ...paged },
    recovery: "redact the value; reference the file:line and credential type only, then rerun mstar audit validate <report>",
  });
}

function typedErrorRecovery(error: unknown, details: Record<string, unknown> | undefined): string | undefined {
  if (typeof details?.recovery === "string" && details.recovery.trim() !== "") return details.recovery;
  if (error !== null && typeof error === "object" && "recovery" in error && typeof error.recovery === "string" && error.recovery.trim() !== "") {
    return error.recovery;
  }
  return undefined;
}

function withTypedRecovery(envelope: CommandEnvelope, typedRecovery: string | undefined): CommandEnvelope {
  if (typedRecovery === undefined || envelope.status === "ok") return envelope;
  const helpRoute = typeof envelope.details?.helpRoute === "string" ? envelope.details.helpRoute : undefined;
  const currentRecovery = typeof envelope.details?.recovery === "string" ? envelope.details.recovery : undefined;
  if (helpRoute === undefined || currentRecovery === typedRecovery) return envelope;
  return {
    ...envelope,
    message: `${refusalMessageBody(envelope.message, helpRoute, currentRecovery, envelope.next)}${refusalSuffix(helpRoute, typedRecovery, envelope.next)}`,
    details: { ...envelope.details, recovery: typedRecovery },
  };
}

async function loadIssueOccurrences(harnessRoot: string): Promise<DriftIssueOccurrence[]> {
  try {
    return await scanIssueOccurrencesLocal({ harnessDir: harnessRoot });
  } catch (error) {
    const code = engineErrorFacts(error).code;
    if (code === "collaboration.not-initialized" || code === "collaboration.repo-identity-unresolved") return [];
    throw error;
  }
}

export async function executeAuditDrift(
  input: DriftInput,
  context: InvocationContext,
  commandId: string = "audit.drift",
): Promise<CommandEnvelope> {
  const id = commandId;
  const explicitHarness = input.harness !== undefined && input.harness.trim() !== "" ? input.harness : undefined;
  const unnamedInputs = launchDirectoryRefusal(id, context, {
    fields: [
      { field: "harness", subject: "the harness root to mine", value: explicitHarness },
      { field: "prFindings", subject: "the PR findings file", value: input.prFindings, optional: true },
    ],
  });
  if (unnamedInputs !== undefined) return unnamedInputs;
  try {
    const harnessRoot = explicitHarness !== undefined
      ? resolvePath(context.cwd, explicitHarness)
      : context.controlRoot ?? context.cwd;
    if (!existsSync(harnessRoot) || !statSync(harnessRoot).isDirectory()) {
      return refusalEnvelope({
        command: id,
        status: "refused",
        code: "audit.drift.harness-missing",
        exitCode: 1,
        message: `harness root not found or not a directory: ${harnessRoot}`,
        recovery: "Pass --harness with an absolute path to an existing harness root, then rerun mstar audit drift --harness <path>.",
      });
    }
    let prFindings: DriftPrFinding[] | undefined;
    if (input.prFindings !== undefined) {
      const findingsPath = resolvePath(context.cwd, input.prFindings);
      try {
        prFindings = readPrFindings(findingsPath);
      } catch (error) {
        if (!(error instanceof DriftMinerError)) throw error;
        if (error.code === "audit.drift.pr-findings-missing") {
          return refusalEnvelope({
            command: id,
            status: "refused",
            code: "audit.drift.pr-findings-missing",
            exitCode: 1,
            message: error.message,
            recovery: "Pass --pr-findings with an absolute path to an existing JSON file of PR findings, then rerun mstar audit drift --pr-findings <file> --harness <path>.",
          });
        }
        return refusalEnvelope({
          command: id,
          status: "refused",
          code: "audit.drift.pr-findings-invalid",
          exitCode: 1,
          message: error.message,
          recovery: "Fix the --pr-findings JSON to an array or {findings:[{rootCauseKey, pr, source?, location?, observedBehavior?}]}, then rerun mstar audit drift --pr-findings <file> --harness <path>.",
        });
      }
    }
    const issueOccurrences = await loadIssueOccurrences(harnessRoot);
    const includeCuratedKnowledge = input.includeCuratedKnowledge === true;
    const includeDecisions = input.includeDecisions === true;
    const knowledgeDir = includeCuratedKnowledge
      ? resolveKnowledgeDir(harnessRoot, { create: false })
      : undefined;
    const result = mineDriftCandidates({
      harnessRoot,
      issueOccurrences,
      ...(prFindings !== undefined ? { prFindings } : {}),
      ...(includeCuratedKnowledge ? { includeCuratedKnowledge: true, knowledgeDir } : {}),
      ...(includeDecisions ? { includeDecisions: true } : {}),
    });
    return ok(id, result);
  } catch (error) {
    const facts = engineErrorFacts(error);
    if (facts.code === undefined) return unexpectedThrowFailure(id, error, context);
    const refusal = refusalEnvelope({
      command: id,
      status: "refused",
      code: facts.code,
      exitCode: 1,
      message: error instanceof Error ? error.message : String(error),
      details: facts.details ?? {},
      recovery: "Correct the reported issue-store condition or repair the named store, then rerun mstar audit drift --harness <path>.",
    });
    return withTypedRecovery(refusal, typedErrorRecovery(error, facts.details));
  }
}

function readPlanboardSummaryNoFollow(harnessRoot: string): CompassPlanboardSummary {
  const planboardPath = path.join(harnessRoot, PLANBOARD_FILE);
  let stat;
  try {
    stat = lstatSync(planboardPath);
  } catch {
    return { present: false, openCandidates: 0, capturedCount: 0, grammarFindingsCount: 0 };
  }
  if (!stat.isFile() || stat.isSymbolicLink()) {
    return { present: false, openCandidates: 0, capturedCount: 0, grammarFindingsCount: 0 };
  }
  let fd: number | undefined;
  try {
    fd = openSync(planboardPath, constants.O_RDONLY | constants.O_NOFOLLOW);
    const parsed = parsePlanboard(readFileSync(fd, "utf8"));
    return {
      present: true,
      openCandidates: parsed.candidates.length,
      capturedCount: parsed.issues.length,
      grammarFindingsCount: parsed.findings.length,
    };
  } catch {
    return { present: false, openCandidates: 0, capturedCount: 0, grammarFindingsCount: 0 };
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

function isRegularDirectoryNoFollow(dirPath: string): boolean {
  try {
    const stat = lstatSync(dirPath);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

export async function executeAuditHealth(
  input: HealthInput,
  context: InvocationContext,
  commandId: string = "audit.health",
): Promise<CommandEnvelope> {
  const id = commandId;
  const explicitHarnessInput = input.harness !== undefined && input.harness.trim() !== "" ? input.harness : undefined;
  const unnamedInputs = launchDirectoryRefusal(id, context, {
    fields: [
      { field: "projectDir", subject: "the project root to inspect", value: input.projectDir },
      { field: "harness", subject: "the harness root to inspect", value: explicitHarnessInput, optional: true },
    ],
  });
  if (unnamedInputs !== undefined) return unnamedInputs;
  try {
    const projectDir = input.projectDir !== undefined
      ? resolvePath(context.cwd, input.projectDir)
      : context.cwd;
    if (!existsSync(projectDir) || !statSync(projectDir).isDirectory()) {
      return refusalEnvelope({
        command: id,
        status: "refused",
        code: "audit.health.project-missing",
        exitCode: 1,
        message: `project directory not found or not a directory: ${projectDir}`,
        recovery: "Pass --project-dir with an absolute path to an existing project directory, then rerun mstar audit health --project-dir <abs>.",
      });
    }
    const explicitHarness = explicitHarnessInput !== undefined ? resolvePath(context.cwd, explicitHarnessInput) : undefined;
    if (explicitHarness !== undefined && !isRegularDirectoryNoFollow(explicitHarness)) {
      return refusalEnvelope({
        command: id,
        status: "refused",
        code: "audit.health.harness-missing",
        exitCode: 1,
        message: `harness root not found or not a regular directory: ${explicitHarness}`,
        recovery: "Pass --harness with an absolute path to an existing non-symlink harness root, then rerun mstar audit health --harness <abs>.",
      });
    }
    const fallbackHarness = context.controlRoot ?? path.join(projectDir, ".mstar");
    const harnessRoot = explicitHarness ?? (isRegularDirectoryNoFollow(fallbackHarness) ? fallbackHarness : undefined);
    const planboard = harnessRoot !== undefined ? readPlanboardSummaryNoFollow(harnessRoot) : undefined;
    const result = checkCompassHealth({
      projectDir,
      ...(harnessRoot !== undefined ? { harnessRoot } : {}),
      ...(planboard !== undefined ? { planboard } : {}),
    });
    return ok(id, result);
  } catch (error) {
    if (error instanceof CompassHealthError) {
      if (error.code === "audit.health.decisions-missing") {
        return refusalEnvelope({
          command: id,
          status: "refused",
          code: "audit.health.decisions-missing",
          exitCode: 1,
          message: error.message,
          recovery: "Run mstar harness init --decisions to scaffold .agents/skills/project-decision/SKILL.md and {DECISIONS_DIR}/, then rerun mstar audit health.",
        });
      }
      if (error.code === "audit.health.symlink-refused") {
        return refusalEnvelope({
          command: id,
          status: "refused",
          code: "audit.health.symlink-refused",
          exitCode: 1,
          message: error.message,
          recovery: "Replace the symlinked .agents or {DECISIONS_DIR} entry with a regular directory or file under the project root, then rerun mstar audit health.",
        });
      }
      return refusalEnvelope({
        command: id,
        status: "refused",
        code: error.code,
        exitCode: 1,
        message: error.message,
        recovery: "Restore read access to the decisions corpus under the project root, then rerun mstar audit health.",
      });
    }
    const facts = engineErrorFacts(error);
    if (facts.code === undefined) return unexpectedThrowFailure(id, error, context);
    return refusalEnvelope({
      command: id,
      status: "refused",
      code: facts.code,
      exitCode: 1,
      message: error instanceof Error ? error.message : String(error),
      details: facts.details ?? {},
      recovery: "Correct the reported decisions or harness condition, then rerun mstar audit health.",
    });
  }
}

class OverrideReviewLockedError extends Error {
  readonly code = "audit.override-review.locked";
  readonly details: Readonly<Record<string, unknown>>;

  constructor(lockPath: string, holder: string) {
    super(`Another writer holds the override-review ledger lock at ${lockPath} (${holder}). Nothing was written.`);
    this.name = "OverrideReviewLockedError";
    this.details = { lock_path: lockPath, holder };
  }
}

export async function executeAuditOverrideReview(
  input: OverrideReviewInput,
  context: InvocationContext,
  commandId: string = "audit.override-review",
): Promise<CommandEnvelope> {
  const id = commandId;
  const decisionId = input.decisionId.trim();
  const receiptId = input.receiptId.trim();
  const targetRevision = input.targetRevision.trim();
  const reviewer = input.reviewer.trim();
  const reason = input.reason.trim();
  if ([decisionId, receiptId, targetRevision, reviewer, reason].some((value) => value === "")) {
    return refusalEnvelope({
      command: id,
      status: "usage",
      code: "command.invalid-input",
      exitCode: 2,
      message: "decision-id, receipt-id, target-revision, reviewer and reason must be non-empty after trimming.",
    });
  }
  const explicitHarness = input.harness !== undefined && input.harness.trim() !== "" ? input.harness : undefined;
  const unnamedInputs = launchDirectoryRefusal(id, context, {
    fields: [{ field: "harness", subject: "the harness root to write the review ledger to", value: explicitHarness, optional: true }],
  });
  if (unnamedInputs !== undefined) return unnamedInputs;
  try {
    const harnessRoot = explicitHarness !== undefined ? resolvePath(context.cwd, explicitHarness) : context.controlRoot ?? context.cwd;
    let harnessStat;
    try {
      harnessStat = lstatSync(harnessRoot);
    } catch {
      harnessStat = undefined;
    }
    if (harnessStat === undefined || !harnessStat.isDirectory() || harnessStat.isSymbolicLink()) {
      return refusalEnvelope({
        command: id,
        status: "refused",
        code: "audit.override-review.harness-missing",
        exitCode: 1,
        message: `harness root not found or not a regular directory: ${harnessRoot}`,
        recovery: "Pass --harness <abs> with an existing non-symlink harness root, then rerun mstar audit override-review --decision-id <id> --receipt-id <id> --target-revision <rev> --reviewer <name> --reason \"<why>\" --harness <abs>.",
      });
    }
    const ledgerPath = path.join(harnessRoot, DECISION_OVERRIDE_REVIEWS_FILE);
    const lockPath = path.join(harnessRoot, ".decision-override-reviews.lock");
    const holderLabel = (owner: { pid: number; host: string; startedAt: string } | null): string =>
      owner === null ? "an unreadable lock owner" : `pid ${owner.pid} on ${owner.host}, started at ${owner.startedAt}`;
    return withFileLockSync(
      lockPath,
      {
        heldError: (lockedPath, owner) => new OverrideReviewLockedError(lockedPath, holderLabel(owner)),
        recoveryError: (_recoveryPath, owner) => new OverrideReviewLockedError(lockPath, holderLabel(owner)),
        wait: { maxAttempts: 20, minDelayMs: 10, maxDelayMs: 20 },
      },
      () => {
        const ledger = readDecisionOverrideReviewLedger(harnessRoot);
        if (ledger.status === "corrupt") {
          return refusalEnvelope({
            command: id,
            status: "refused",
            code: "audit.override-review.ledger-corrupt",
            exitCode: 1,
            message: `${DECISION_OVERRIDE_REVIEWS_FILE} under ${harnessRoot} is unreadable or malformed; refusing to overwrite unreadable settlement history.`,
            recovery: `Repair decision-override-reviews.json to {"version":1,"reviews":[...]} or view active receipts with mstar audit drift --include-decisions --harness <abs>, then rerun mstar audit override-review --decision-id <id> --receipt-id <id> --target-revision <rev> --reviewer <name> --reason "<why>".`,
          });
        }
        const matches = (record: { decisionId: string; receiptId: string; targetRevision: string }): boolean =>
          record.decisionId === decisionId
          && record.receiptId === receiptId
          && record.targetRevision === targetRevision;
        const existing = ledger.reviews.find(matches);
        if (existing !== undefined) {
          const pending = scanDecisionOverrides(harnessRoot).decisionOverrides.length;
          return ok(id, { settled: existing, pending });
        }
        const candidate = scanDecisionOverrides(harnessRoot).decisionOverrides.find(matches);
        if (candidate === undefined) {
          return refusalEnvelope({
            command: id,
            status: "refused",
            code: "audit.override-review.receipt-unknown",
            exitCode: 1,
            message: `No unsettled active owner-decisions.md override/note receipt matches decisionId=${decisionId}, receiptId=${receiptId}, targetRevision=${targetRevision}.`,
            recovery: "Run mstar audit drift --include-decisions --harness <abs> to list active owner-decisions.md receipts and their decisionId, receiptId and targetRevision, then rerun mstar audit override-review --decision-id <id> --receipt-id <id> --target-revision <rev> --reviewer <name> --reason \"<why>\".",
          });
        }
        const settled: DecisionOverrideReviewRecord = {
          decisionId: candidate.decisionId,
          receiptId: candidate.receiptId,
          bundleId: candidate.bundleId,
          decisionKey: candidate.decisionKey,
          targetRevision: candidate.targetRevision,
          reviewer,
          reason,
          reviewedAt: new Date().toISOString(),
        };
        const nextReviews = [...ledger.reviews, settled];
        writeFileAtomic(ledgerPath, `${JSON.stringify({ version: 1, reviews: nextReviews }, null, 2)}\n`);
        const pending = scanDecisionOverrides(harnessRoot).decisionOverrides.length;
        return ok(id, { settled, pending });
      },
    );
  } catch (error) {
    if (error instanceof OverrideReviewLockedError) {
      return refusalEnvelope({
        command: id,
        status: "refused",
        code: error.code,
        exitCode: 1,
        message: error.message,
        details: error.details,
        recovery: "Wait for the active audit override-review writer to finish, then rerun mstar audit override-review --decision-id <id> --receipt-id <id> --target-revision <rev> --reviewer <name> --reason \"<why>\" --harness <abs>; if no writer is active, remove the stale lock file named by details.lock_path and rerun.",
      });
    }
    const facts = engineErrorFacts(error);
    if (facts.code === undefined) return unexpectedThrowFailure(id, error, context);
    return refusalEnvelope({
      command: id,
      status: "refused",
      code: facts.code,
      exitCode: 1,
      message: error instanceof Error ? error.message : String(error),
      details: facts.details ?? {},
      recovery: "Correct the reported harness or ledger condition, then rerun mstar audit override-review --decision-id <id> --receipt-id <id> --target-revision <rev> --reviewer <name> --reason \"<why>\".",
    });
  }
}

export async function executeAuditDecisionEval(
  input: DecisionEvalInput,
  context: InvocationContext,
  commandId: string = "audit.decision-eval",
): Promise<CommandEnvelope> {
  const id = commandId;
  const foreignFlags: string[] = [];
  if (input.mode === "init") {
    if (input.armB !== undefined) foreignFlags.push("--arm-b");
    if (input.armA !== undefined) foreignFlags.push("--arm-a");
  } else if (input.mode === "lint") {
    if (input.fromOverrides !== undefined) foreignFlags.push("--from-overrides");
    if (input.force !== undefined) foreignFlags.push("--force");
    if (input.armB !== undefined) foreignFlags.push("--arm-b");
    if (input.armA !== undefined) foreignFlags.push("--arm-a");
  } else {
    if (input.fromOverrides !== undefined) foreignFlags.push("--from-overrides");
    if (input.force !== undefined) foreignFlags.push("--force");
  }
  if (foreignFlags.length > 0) {
    return refusalEnvelope({
      command: id,
      status: "usage",
      code: "command.invalid-input",
      exitCode: 2,
      message: `usage: audit decision-eval ${input.mode} does not accept ${foreignFlags.join(" / ")}`,
      recovery: input.mode === "init"
        ? "Remove score-only flags and rerun mstar audit decision-eval init --dir <abs>."
        : input.mode === "lint"
          ? "Remove mode-specific flags and rerun mstar audit decision-eval lint --dir <abs>."
          : "Remove init-only flags and rerun mstar audit decision-eval score --dir <abs> --arm-b <file>.",
    });
  }
  if (input.mode === "score" && (input.armB === undefined || input.armB.trim() === "")) {
    return refusalEnvelope({
      command: id,
      status: "usage",
      code: "command.invalid-input",
      exitCode: 2,
      message: "usage: --arm-b <file> is required for audit decision-eval score",
      recovery: "Pass --arm-b <file> pointing to a closecall-predictions/v1 JSON file, then rerun mstar audit decision-eval score --arm-b <file>.",
    });
  }

  const explicitHarnessInput = input.harness !== undefined && input.harness.trim() !== "" ? input.harness : undefined;
  const unnamedInputs = launchDirectoryRefusal(id, context, {
    fields: [
      { field: "dir", subject: "the decision-eval directory", value: input.dir },
      { field: "harness", subject: "the harness root", value: explicitHarnessInput, optional: true },
      ...(input.mode === "score"
        ? [
            { field: "armB", subject: "the Arm B predictions file", value: input.armB },
            { field: "armA", subject: "the Arm A predictions file", value: input.armA, optional: true },
          ]
        : []),
    ],
  });
  if (unnamedInputs !== undefined) return unnamedInputs;

  const explicitHarness = explicitHarnessInput !== undefined ? resolvePath(context.cwd, explicitHarnessInput) : undefined;
  const harnessRoot = explicitHarness ?? context.controlRoot ?? path.join(context.cwd, ".mstar");
  const evalDir = input.dir !== undefined
    ? resolvePath(context.cwd, input.dir)
    : path.join(harnessRoot, "evals", "decisions");

  try {
    if (input.mode === "init") {
      const result = initDecisionEval({
        evalDir,
        ...(input.fromOverrides === true ? { fromOverrides: true, harnessRoot } : {}),
        ...(input.force === true ? { force: true } : {}),
      });
      return ok(id, result);
    }
    if (input.mode === "lint") {
      const result = lintDecisionEval({ evalDir });
      if (result.ok) return ok(id, result);
      return refusalEnvelope({
        command: id,
        status: "refused",
        code: "audit.decision-eval.lint-failed",
        exitCode: 1,
        message: `${result.violations.length} decision-eval pre-flight violation(s) in ${evalDir}`,
        details: { ...result },
        recovery: "Fix the reported leakage, schema, ID parity, or length-skew violations in packets/ and sealed/, then rerun mstar audit decision-eval lint --dir <abs>.",
      });
    }
    const result = scoreDecisionEval({
      evalDir,
      armBFile: resolvePath(context.cwd, input.armB!),
      ...(input.armA !== undefined ? { armAFile: resolvePath(context.cwd, input.armA) } : {}),
    });
    return ok(id, result);
  } catch (error) {
    if (error instanceof DecisionEvalError) {
      if (error.code === "audit.decision-eval.exists") {
        return refusalEnvelope({
          command: id,
          status: "refused",
          code: "audit.decision-eval.exists",
          exitCode: 1,
          message: error.message,
          recovery: "Pass --force to overwrite existing scaffold files, or choose a fresh directory, then rerun mstar audit decision-eval init --dir <abs> --force.",
        });
      }
      if (error.code === "audit.decision-eval.locked") {
        return refusalEnvelope({
          command: id,
          status: "refused",
          code: "audit.decision-eval.locked",
          exitCode: 1,
          message: error.message,
          recovery: "Wait for any concurrent init to finish, or remove .decision-eval-init.lock only after confirming it is stale, then rerun mstar audit decision-eval init --dir <abs>.",
        });
      }
      if (error.code === "audit.decision-eval.symlink-refused") {
        const hasArmA = input.armA !== undefined;
        return refusalEnvelope({
          command: id,
          status: "refused",
          code: "audit.decision-eval.symlink-refused",
          exitCode: 1,
          message: error.message,
          recovery: input.mode === "init"
            ? "Replace the symlinked path with a regular file or directory, then rerun mstar audit decision-eval init --dir <abs>."
            : input.mode === "score"
              ? hasArmA
                ? "Replace the symlinked path with a regular file or directory, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file> --arm-a <file>."
                : "Replace the symlinked path with a regular file or directory, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file>."
              : "Replace the symlinked path with a regular file or directory, then rerun mstar audit decision-eval lint --dir <abs>.",
        });
      }
      if (error.code === "audit.decision-eval.harness-missing") {
        return refusalEnvelope({
          command: id,
          status: "refused",
          code: "audit.decision-eval.harness-missing",
          exitCode: 1,
          message: error.message,
          recovery: "Pass --harness <abs> with an existing non-symlink harness root, then rerun mstar audit decision-eval init --from-overrides --harness <abs>.",
        });
      }
      if (error.code === "audit.decision-eval.missing") {
        const isPredictionFile = error.message.includes("predictions file");
        const isArmA = error.message.includes("arm-a predictions file");
        const hasArmA = input.armA !== undefined;
        return refusalEnvelope({
          command: id,
          status: "refused",
          code: "audit.decision-eval.missing",
          exitCode: 1,
          message: error.message,
          recovery: isPredictionFile
            ? isArmA
              ? "Confirm the --arm-a predictions file path exists, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file> --arm-a <file>."
              : hasArmA
                ? "Confirm the --arm-b predictions file path exists, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file> --arm-a <file>."
                : "Confirm the --arm-b predictions file path exists, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file>."
            : input.mode === "score"
              ? hasArmA
                ? "Scaffold the cohort first with mstar audit decision-eval init --dir <abs>, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file> --arm-a <file>."
                : "Scaffold the cohort first with mstar audit decision-eval init --dir <abs>, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file>."
              : "Scaffold the cohort first with mstar audit decision-eval init --dir <abs>, then rerun mstar audit decision-eval lint --dir <abs>.",
        });
      }
      if (error.code === "audit.decision-eval.invalid-json") {
        const isPredictionFile = error.message.includes("predictions file");
        const isArmA = error.message.includes("arm-a predictions file");
        const hasArmA = input.armA !== undefined;
        return refusalEnvelope({
          command: id,
          status: "refused",
          code: "audit.decision-eval.invalid-json",
          exitCode: 1,
          message: error.message,
          recovery: isPredictionFile
            ? isArmA
              ? "Fix the JSON syntax errors in the --arm-a predictions file, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file> --arm-a <file>."
              : hasArmA
                ? "Fix the JSON syntax errors in the --arm-b predictions file, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file> --arm-a <file>."
                : "Fix the JSON syntax errors in the --arm-b predictions file, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file>."
            : input.mode === "score"
              ? hasArmA
                ? "Fix the JSON syntax errors in packets/ or sealed/, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file> --arm-a <file>."
                : "Fix the JSON syntax errors in packets/ or sealed/, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file>."
              : "Fix the JSON syntax errors in packets/ or sealed/, then rerun mstar audit decision-eval lint --dir <abs>.",
        });
      }
      if (error.code === "audit.decision-eval.invalid-file" || error.code === "audit.decision-eval.unreadable") {
        const isPredictionFile = error.message.includes("predictions file");
        const isArmA = error.message.includes("arm-a predictions file");
        const hasArmA = input.armA !== undefined;
        return refusalEnvelope({
          command: id,
          status: "refused",
          code: error.code,
          exitCode: 1,
          message: error.message,
          recovery: isPredictionFile
            ? isArmA
              ? "Confirm the --arm-a predictions file is a readable regular file, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file> --arm-a <file>."
              : hasArmA
                ? "Confirm the --arm-b predictions file is a readable regular file, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file> --arm-a <file>."
                : "Confirm the --arm-b predictions file is a readable regular file, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file>."
            : input.mode === "init"
              ? "Ensure the destination path is a writable regular file or directory, then rerun mstar audit decision-eval init --dir <abs>."
              : input.mode === "score"
                ? hasArmA
                  ? "Ensure packets/ and sealed/ contain readable regular JSON files, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file> --arm-a <file>."
                  : "Ensure packets/ and sealed/ contain readable regular JSON files, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file>."
                : "Ensure packets/ and sealed/ contain readable regular files, then rerun mstar audit decision-eval lint --dir <abs>.",
        });
      }
      if (error.code === "audit.decision-eval.invalid-predictions") {
        const hasArmA = input.armA !== undefined;
        return refusalEnvelope({
          command: id,
          status: "refused",
          code: "audit.decision-eval.invalid-predictions",
          exitCode: 1,
          message: error.message,
          recovery: hasArmA
            ? "Fix the closecall-predictions/v1 JSON to match sealed/ground-truth.json ids, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file> --arm-a <file>."
            : "Fix the closecall-predictions/v1 JSON to match sealed/ground-truth.json ids, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file>.",
        });
      }
      if (error.code === "audit.decision-eval.cohort-invalid") {
        return refusalEnvelope({
          command: id,
          status: "refused",
          code: "audit.decision-eval.cohort-invalid",
          exitCode: 1,
          message: error.message,
          recovery: "Fix the cohort schema, draft status, true_option membership, and ID parity violations with mstar audit decision-eval lint --dir <abs>, then rerun scoring.",
        });
      }
      const hasArmA = input.armA !== undefined;
      return refusalEnvelope({
        command: id,
        status: "refused",
        code: error.code,
        exitCode: 1,
        message: error.message,
        recovery: input.mode === "init"
          ? "Correct the reported decision-eval file or directory condition, then rerun mstar audit decision-eval init --dir <abs>."
          : input.mode === "score"
            ? hasArmA
              ? "Correct the reported decision-eval file or directory condition, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file> --arm-a <file>."
              : "Correct the reported decision-eval file or directory condition, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file>."
            : "Correct the reported decision-eval file or directory condition, then rerun mstar audit decision-eval lint --dir <abs>.",
      });
    }
    const facts = engineErrorFacts(error);
    if (facts.code === undefined) return unexpectedThrowFailure(id, error, context);
    const hasArmA = input.armA !== undefined;
    return refusalEnvelope({
      command: id,
      status: "refused",
      code: facts.code,
      exitCode: 1,
      message: error instanceof Error ? error.message : String(error),
      details: facts.details ?? {},
      recovery: input.mode === "init"
        ? "Correct the reported decision-eval input or directory condition, then rerun mstar audit decision-eval init --dir <abs>."
        : input.mode === "score"
          ? hasArmA
            ? "Correct the reported decision-eval input or directory condition, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file> --arm-a <file>."
            : "Correct the reported decision-eval input or directory condition, then rerun mstar audit decision-eval score --dir <abs> --arm-b <file>."
          : "Correct the reported decision-eval input or directory condition, then rerun mstar audit decision-eval lint --dir <abs>.",
    });
  }
}

export async function executeAudit(verb: Verb, input: Input, context: InvocationContext, commandId: string = idFor(verb)): Promise<CommandEnvelope> {
  const id = commandId;
  try {
    if (verb === "scaffold") {
      const findingsFile = resolvePath(context.cwd, required(input.findings, "findings"));
      if (!existsSync(findingsFile)) throw new Error(`findings file not found: ${findingsFile}`);
      if (input.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(input.date)) throw new SddScriptError("--date must be YYYY-MM-DD", 2);
      if (input.sha !== undefined && !/^[0-9a-f]{7,40}$/.test(input.sha)) throw new SddScriptError("--sha must be a 7-40 char hex commit SHA", 2);
      const harnessDir = input.harness === undefined
        ? context.controlRoot ?? undefined
        : resolvePath(context.cwd, input.harness);
      const dirOverride = input.dir === undefined ? undefined : resolvePath(context.cwd, input.dir);
      // see skills/mstar-audit/SKILL.md — --dir pins the run dir outright; the predecessor
      // ignored the derived-run selectors, while the successor refuses the unselected mode.
      const derived = dirOverride === undefined;
      if (id === "audit.report" && !derived) {
        const conflicting = [
          input.level === undefined ? undefined : "--level",
          input.round === undefined ? undefined : "--round",
          input.reviewsDir === undefined ? undefined : "--reviews-dir",
        ].filter((option): option is string => option !== undefined);
        if (conflicting.length > 0) {
          throw new SddScriptError(`usage: audit report --dir <out-dir> is exclusive with ${conflicting.join(" / ")}; pass --dir alone, or omit it to derive the run directory`, 2);
        }
      }
      const level = !derived || input.level === undefined ? undefined : REVIEW_RUN_LEVELS.find((candidate) => candidate === input.level);
      if (derived && input.level !== undefined && level === undefined) throw new SddScriptError(`--level must be one of ${REVIEW_RUN_LEVELS.join(" | ")}`, 2);
      if (derived && input.round !== undefined && !/^[1-9]\d*$/.test(input.round)) throw new SddScriptError("--round must be an integer >= 1", 2);
      const reviewsDir = input.reviewsDir !== undefined
        ? resolvePath(context.cwd, input.reviewsDir)
        : derived ? resolveReviewDir(harnessDir ?? context.cwd, harnessDir === undefined ? {} : { harnessDir }) : path.dirname(dirOverride);
      const payload = parseFindings(readFileSync(findingsFile, "utf8"));
      let sha = input.sha;
      if (sha === undefined) {
        const probe = (cwd: string): string => execFileSync("git", ["rev-parse", "--short", "HEAD"], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
        try {
          sha = probe(context.cwd);
        } catch {
          try { sha = harnessDir === undefined ? "unknown" : probe(harnessDir); } catch { sha = "unknown"; }
        }
      }
      let result;
      try {
        result = scaffoldAuditReport(payload.findings, {
          reviewsDir,
          ...(dirOverride !== undefined ? { dir: dirOverride } : {}),
          ...(level !== undefined ? { level } : {}),
          ...(derived && input.round !== undefined ? { round: Number(input.round) } : {}),
          ...(input.date !== undefined ? { date: input.date } : {}),
          ...(input.repo !== undefined ? { repoName: input.repo } : {}),
          repoShortSha: sha,
          ...(payload.needsVerification !== undefined ? { needsVerification: payload.needsVerification } : {}),
          ...(payload.hardeningChecked !== undefined ? { hardeningChecked: payload.hardeningChecked } : {}),
        });
      } catch (error) {
        if (error instanceof TypeError && error.message.includes("audit.finding.")) throw new SddScriptError(error.message, 2);
        throw error;
      }
      return ok(id, result);
    }
    // see skills/mstar-audit/SKILL.md — Both verbs take the checkout itself as their subject (`path` defaults to
    // the invocation directory). On a connection that declared no workspace
    // that directory is the MCP server's launch directory (the HOST's
    // checkout), so the repository is a required, absolute input: scanning or
    // checking the host's repository and reporting it as the caller's answer
    // would be a silent wrong answer.
    const unnamedRepository = launchDirectoryRefusal(id, context, {
      fields: [{ field: "path", subject: verb === "secret-scan" ? "the repository to scan" : "the repository to check", value: input.path }],
    });
    if (unnamedRepository !== undefined) return unnamedRepository;
    const root = resolvePath(context.cwd, input.path ?? ".");
    if (!existsSync(root) || !statSync(root).isDirectory()) throw new SddScriptError(`not a directory: ${root}`, 2);
    if (verb === "secret-scan") {
      const process = context.effects.spawn;
      if (process === undefined) throw new Error("secret scan process capability is unavailable");
      const listed = await process({ argv: ["git", "ls-files", "-z", "--", "."], cwd: root, env: {}, signal: context.signal });
      if (listed.exitCode !== 0 || listed.signal !== null) throw new SddScriptError("not a git repository or git unavailable \u2014 refusing to report an empty scan as clean", 2);
      const files = listed.stdout.split("\0").filter(Boolean).map((file) => path.join(root, file));
      const result = scanSecrets(files);
      return result.unreadableFiles > 0 || result.findings.length > 0
        ? refusalEnvelope({ command: id, status: "refused", code: result.unreadableFiles > 0 ? "audit.secret-scan.incomplete" : "audit.secret-scan.findings", exitCode: 1, message: result.unreadableFiles > 0 ? `failed to read ${result.unreadableFiles} tracked files; refusing to report clean` : `${result.findings.length} secret findings`, details: { findings: result.findings, unreadableFiles: result.unreadableFiles } , recovery: result.unreadableFiles > 0 && result.findings.length > 0
            ? "Restore access to each unreadable tracked file and rotate or revoke every reported credential before purging it from tracked content. Retry the same path you named (or `.` for the current directory) with mstar audit scan secret-scan <path>."
            : result.unreadableFiles > 0
              ? "Restore read access to every unreadable tracked file. Retry the same path you named (or `.` for the current directory) with mstar audit scan secret-scan <path>."
              : "Rotate or revoke every reported credential and purge it from tracked content. Retry the same path you named (or `.` for the current directory) with mstar audit scan secret-scan <path>."})
        : ok(id, { findings: [], unreadableFiles: 0, filesScanned: files.length });
    }
    const result = supplyChainChecks(root);
    return result.ok ? ok(id, result) : refusalEnvelope({ command: id, status: "refused", code: "audit.supply-chain.findings", exitCode: 1, message: `${result.findings.length} supply-chain findings`, details: { findings: result.findings, violations: result.violations } , recovery: "Resolve the listed dependency and policy violations. Retry the same path you named (or `.` for the current directory) with mstar audit scan supply-chain <path>."});
  } catch (error) {
    // A known input refusal keeps its usage contract, and so does an expected
    // filesystem failure (an unreadable/nonexistent findings path): both are
    // caller-repairable input problems, not internal faults. Only a genuinely
    // uncoded throw is classified.
    // see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
    const domainId = verb === "scaffold" && expectedScaffoldFileFailure(error) ? idFor("scaffold") : id;
    return error instanceof SddScriptError || engineErrorFacts(error).code !== undefined || expectedScaffoldFileFailure(error)
      ? failure(id, error, domainId)
      : unexpectedThrowFailure(id, error, context);
  }
}

// The findings path is read before the report is scaffolded, so its own read
// failure is an expected input refusal — POSIX read codes (ENOENT/EISDIR/...) or
// the existence precheck's message — and keeps the verb's audit.<verb>.refused
// contract. The code stays unset so `failure` publishes it.
// see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure owns only the uncoded case)
function expectedScaffoldFileFailure(error: unknown): boolean {
  const record = error !== null && typeof error === "object" ? (error as Record<string, unknown>) : undefined;
  const code = typeof record?.code === "string" ? record.code : undefined;
  return /^E[A-Z0-9]+$/.test(code ?? "") || (error instanceof Error && error.message.startsWith("findings file not found"));
}