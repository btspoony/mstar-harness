import path from "node:path";
import { LanguageConfigError, PROCESS_LANGUAGES, resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import type { ProcessLanguage } from "@mstar-harness/engine/kernel";
import {
  BASE_STATUSES,
  JOURNEY_COMMAND_TIMEOUT_MS,
  JOURNEY_OUTCOMES,
  MEMO_DISPOSITIONS,
  VERIFICATION_SURFACES,
  VERIFICATION_VERDICTS,
  VerificationError,
  bootstrapVerification,
  buildHermeticJourneyEnv,
  buildVerificationPacket,
  doctorVerification,
  initVerification,
  inspectVerification,
  lockVerificationTests,
  prepareJourneyExecution,
  recordVerification,
  recordVerificationJourney,
  resolveSteeringMemo,
  unlockVerificationTests,
} from "@mstar-harness/engine/run";
import type { BaseStatus, DoctorVerificationResult, JourneyCommandResult, JourneyOutcome, MemoDisposition, VerificationVerdict } from "@mstar-harness/engine/run";
import { z } from "zod";
import { commandEnvelopeSchema, refusalEnvelope } from "../envelope.js";
import { decodeInputDiagnostics } from "../input-diagnostics.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";
import { engineErrorFacts, unexpectedThrowFailure } from "./family-refusal.js";

const nonBlank = z.string().refine((value) => value.trim() !== "", "must be a non-empty string");
const absolutePath = z.string().superRefine((value, ctx) => {
  const trimmed = value.trim();
  if (trimmed === "") ctx.addIssue("must be a non-empty string");
  else if (!path.isAbsolute(trimmed)) ctx.addIssue("must be an absolute path");
});

const verbs = [
  "init",
  "packet",
  "record",
  "resolve-memo",
  "status",
  "lock-tests",
  "unlock-tests",
  "bootstrap",
  "doctor",
  "journey",
] as const;
type VerifyVerb = (typeof verbs)[number];

type VerifyInput = {
  run?: string;
  plan?: string;
  planFile?: string;
  goal?: string;
  goalFile?: string;
  prototypeRevision?: string;
  prototypeFile?: string;
  surface?: (typeof VERIFICATION_SURFACES)[number];
  fixtureFile?: string;
  ownerWaiverReceipt?: string;
  ownerDecisionFile?: string;
  baseSha?: string;
  baseStatus?: BaseStatus;
  baseReason?: string;
  cp?: string;
  observation?: string;
  observationText?: string;
  baseObservation?: string;
  cpObservation?: string;
  inSlice?: string;
  deferred?: string;
  liveInvariants?: string;
  attemptId?: string;
  cpSha?: string;
  verdict?: VerificationVerdict;
  report?: string;
  summary?: string;
  packet?: string;
  scorecardFile?: string;
  minConfidence?: string | number;
  counterexample?: string;
  gap?: string;
  scope?: string;
  memo?: string;
  disposition?: MemoDisposition;
  recoveryAttempt?: string;
  reason?: string;
  paths?: string;
  path?: string[];
  all?: boolean;
  actor?: string;
  abilityToFail?: string;
  projectDir?: string;
  app?: string;
  force?: boolean;
  coveredPaths?: string;
  advisory?: boolean;
  failOnDrift?: boolean;
  scenario?: string;
  command?: string;
  outcome?: JourneyOutcome;
  evidenceDir?: string;
  lang?: ProcessLanguage;
  harness?: string;
};

// see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md §1 — each verb publishes only the fields it consumes; a sibling verb's field is refused by admission.
const inputSchemas: Record<VerifyVerb, z.ZodType<VerifyInput>> = {
  init: z.object({
    run: nonBlank,
    plan: nonBlank.optional(),
    planFile: absolutePath.optional(),
    goal: nonBlank.optional(),
    goalFile: absolutePath.optional(),
    prototypeRevision: nonBlank.optional(),
    prototypeFile: absolutePath.optional(),
    surface: z.enum(VERIFICATION_SURFACES).optional(),
    fixtureFile: absolutePath.optional(),
    baseSha: nonBlank.optional(),
    baseStatus: z.enum(BASE_STATUSES).optional(),
    baseReason: z.string().optional(),
    lang: z.enum(PROCESS_LANGUAGES).optional(),
    harness: z.string().optional(),
  }).strict() as z.ZodType<VerifyInput>,
  packet: z.object({
    run: nonBlank,
    plan: nonBlank.optional(),
    cp: nonBlank,
    observation: absolutePath.optional(),
    observationText: z.string().optional(),
    baseObservation: absolutePath.optional(),
    cpObservation: absolutePath.optional(),
    baseStatus: z.enum(BASE_STATUSES).optional(),
    baseReason: z.string().optional(),
    inSlice: z.string().optional(),
    deferred: z.string().optional(),
    liveInvariants: z.string().optional(),
    attemptId: nonBlank.optional(),
    goal: nonBlank.optional(),
    goalFile: absolutePath.optional(),
    prototypeRevision: nonBlank.optional(),
    prototypeFile: absolutePath.optional(),
    surface: z.enum(VERIFICATION_SURFACES).optional(),
    fixtureFile: absolutePath.optional(),
    ownerWaiverReceipt: nonBlank.optional(),
    ownerDecisionFile: absolutePath.optional(),
    lang: z.enum(PROCESS_LANGUAGES).optional(),
    harness: z.string().optional(),
  }).strict() as z.ZodType<VerifyInput>,
  record: z.object({
    run: nonBlank,
    plan: nonBlank.optional(),
    cp: nonBlank,
    cpSha: nonBlank.optional(),
    verdict: z.enum(VERIFICATION_VERDICTS),
    goal: nonBlank.optional(),
    goalFile: absolutePath.optional(),
    prototypeRevision: nonBlank.optional(),
    prototypeFile: absolutePath.optional(),
    fixtureFile: absolutePath.optional(),
    report: absolutePath.optional(),
    summary: z.string().optional(),
    packet: absolutePath.optional(),
    scorecardFile: absolutePath.optional(),
    minConfidence: z.union([z.string(), z.number()]).optional(),
    baseObservation: absolutePath.optional(),
    cpObservation: absolutePath.optional(),
    baseStatus: z.enum(BASE_STATUSES).optional(),
    baseReason: z.string().optional(),
    attemptId: nonBlank.optional(),
    counterexample: z.string().optional(),
    gap: z.string().optional(),
    scope: z.string().optional(),
    abilityToFail: z.string().optional(),
    lang: z.enum(PROCESS_LANGUAGES).optional(),
    harness: z.string().optional(),
  }).strict() as z.ZodType<VerifyInput>,
  "resolve-memo": z.object({
    run: nonBlank,
    plan: nonBlank.optional(),
    memo: nonBlank,
    disposition: z.enum(MEMO_DISPOSITIONS),
    recoveryAttempt: nonBlank.optional(),
    reason: z.string().optional(),
    ownerWaiverReceipt: nonBlank.optional(),
    ownerDecisionFile: absolutePath.optional(),
    lang: z.enum(PROCESS_LANGUAGES).optional(),
    harness: z.string().optional(),
  }).strict() as z.ZodType<VerifyInput>,
  status: z.object({
    run: nonBlank,
    plan: nonBlank.optional(),
    planFile: absolutePath.optional(),
    harness: z.string().optional(),
  }).strict() as z.ZodType<VerifyInput>,
  "lock-tests": z.object({
    paths: z.string().optional(),
    path: z.array(nonBlank).optional(),
    reason: z.string().optional(),
    harness: z.string().optional(),
  }).strict() as z.ZodType<VerifyInput>,
  "unlock-tests": z.object({
    paths: z.string().optional(),
    path: z.array(nonBlank).optional(),
    all: z.boolean().optional(),
    reason: z.string().optional(),
    actor: nonBlank.optional(),
    harness: z.string().optional(),
  }).strict() as z.ZodType<VerifyInput>,
  bootstrap: z.object({
    projectDir: absolutePath.optional(),
    app: nonBlank.optional(),
    force: z.boolean().optional(),
    harness: z.string().optional(),
  }).strict() as z.ZodType<VerifyInput>,
  doctor: z.object({
    projectDir: absolutePath.optional(),
    app: nonBlank.optional(),
    coveredPaths: z.string().optional(),
    advisory: z.boolean().optional(),
    failOnDrift: z.boolean().optional(),
    harness: z.string().optional(),
  }).strict() as z.ZodType<VerifyInput>,
  journey: z.object({
    run: nonBlank,
    plan: nonBlank.optional(),
    scenario: nonBlank,
    command: nonBlank.optional(),
    outcome: z.enum(JOURNEY_OUTCOMES).optional(),
    abilityToFail: z.string().optional(),
    evidenceDir: absolutePath.optional(),
    summary: z.string().optional(),
    counterexample: z.string().optional(),
    cpSha: nonBlank.optional(),
    lang: z.enum(PROCESS_LANGUAGES).optional(),
    harness: z.string().optional(),
  }).strict() as z.ZodType<VerifyInput>,
};

export const JOURNEY_STREAM_TAIL_BYTES = 256 * 1024;

function splitCsvPaths(raw: string | undefined): string[] {
  if (raw === undefined) return [];
  return raw
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "");
}

function ok(id: string, data: unknown): CommandEnvelope {
  return { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data };
}

/** see packages/engine/src/domains/run/verification-cockpit.ts (doctorVerification) - checks whose failure means files are absent, so non-forced bootstrap creates them without overwriting existing checks. */
const MISSING_FILE_CHECKS: Readonly<Record<string, true>> = {
  "features-dir": true,
  "skill-dir": true,
  "skill-md": true,
};

function doctorEnvelope(id: string, result: DoctorVerificationResult, advisory: boolean, failOnDrift: boolean): CommandEnvelope {
  const staleDrift = result.drifted_files.length > 0 && result.checks.some((check) => check.id === "drift" && !check.ok);
  const structuralFailure = result.checks.some((check) => {
    if (check.ok) return false;
    // see packages/engine/src/domains/run/verification-cockpit.ts (doctorVerification) - a failed drift check without drifted files is a diff-error, not stale drift.
    if (check.id === "drift") return result.drifted_files.length === 0;
    return true;
  });
  if (advisory || (!structuralFailure && !(staleDrift && failOnDrift))) return ok(id, result);
  if (structuralFailure) {
    const unpinnedSyncCommit = result.checks.some((check) => check.id === "sync-commit" && !check.ok && check.detail.includes("unpinned"));
    if (unpinnedSyncCommit) {
      return refusalEnvelope({
        command: id,
        status: "refused",
        code: "verify.doctor-failed",
        exitCode: 1,
        message: `Verification doctor found unpinned sync_commit for ${result.root}`,
        details: result,
        next: [["mstar", "verify", "bootstrap", "--project-dir", result.root, ...(result.app === null ? [] : ["--app", result.app]), "--force"]],
        recovery: "Make an initial commit in this repository, then rerun mstar verify bootstrap --project-dir <abs-path> --force. After that, rerun mstar verify doctor --project-dir <abs-path>.",
      });
    }
    const structuralChecks = result.checks.filter((check) => !check.ok && (check.id !== "drift" || result.drifted_files.length === 0));
    const failedIds = structuralChecks.map((check) => check.id).join(", ");
    if (structuralChecks.every((check) => MISSING_FILE_CHECKS[check.id] === true)) {
      return refusalEnvelope({
        command: id,
        status: "refused",
        code: "verify.doctor-failed",
        exitCode: 1,
        message: `Verification doctor found missing verification file(s): ${failedIds}`,
        details: result,
        next: [["mstar", "verify", "bootstrap", "--project-dir", result.root, ...(result.app === null ? [] : ["--app", result.app])]],
        recovery: "Run mstar verify bootstrap --project-dir <abs-path>. Repeat with --app <name> when the verify skill is not auto-discovered, then rerun mstar verify doctor --project-dir <abs-path>. Pass --advisory to report without refusing.",
      });
    }
    return refusalEnvelope({
      command: id,
      status: "refused",
      code: "verify.doctor-failed",
      exitCode: 1,
      message: `Verification doctor found structural failure(s): ${failedIds}`,
      details: result,
      recovery: "Fix the reported check in place in .agents/skills/verify-<app>/SKILL.md or features/README.md (for example pin sync_commit to a valid commit SHA, repair frontmatter, update covered_paths, or make git history available), then rerun mstar verify doctor --project-dir <abs-path>. Use mstar verify bootstrap --project-dir <abs-path> --force; it overwrites SKILL.md and features/README.md and is only for an intentional reset.",
    });
  }
  return refusalEnvelope({
    command: id,
    status: "refused",
    code: "verify.doctor-failed",
    exitCode: 1,
    message: `${result.drifted_files.length} covered file(s) changed since sync_commit ${result.sync_commit ?? ""}`.trimEnd(),
    details: result,
    recovery: "Review the covered file(s) changed since sync_commit and update SKILL.md and features/README.md, then rerun mstar verify doctor --project-dir <abs-path>. Omit --fail-on-drift to keep drift advisory.",
  });
}

function invalidInput(id: string, error: z.ZodError, input: unknown): CommandEnvelope<never> {
  return refusalEnvelope({
    command: id,
    status: "usage",
    code: "command.invalid-input",
    exitCode: 2,
    message: "Invalid command input",
    diagnostics: decodeInputDiagnostics(error, input),
  });
}

function resolveVerifyHarness(context: InvocationContext, override?: string): string | null {
  const selector = override !== undefined && override.trim() !== ""
    ? override
    : context.controlRoot ?? undefined;
  return resolveProcessHarnessDir(context.cwd, selector);
}

type VerifyRefusalContext = Readonly<{ run?: string; plan?: string; cp?: string; memo?: string; harness?: string }>;

function withVerifyContext(
  details: Record<string, unknown> | undefined,
  refusalContext: VerifyRefusalContext | undefined,
): Record<string, unknown> | undefined {
  if (refusalContext === undefined) return details;
  const runId = refusalContext.run !== undefined && refusalContext.run.trim() !== ""
    ? refusalContext.run
    : undefined;
  const planId = refusalContext.plan !== undefined && refusalContext.plan.trim() !== ""
    ? refusalContext.plan
    : undefined;
  const cp = refusalContext.cp !== undefined && refusalContext.cp.trim() !== ""
    ? refusalContext.cp
    : undefined;
  const memoId = refusalContext.memo !== undefined && refusalContext.memo.trim() !== ""
    ? refusalContext.memo
    : undefined;
  const harness = refusalContext.harness !== undefined && refusalContext.harness.trim() !== ""
    ? refusalContext.harness
    : undefined;
  if (runId === undefined && planId === undefined && cp === undefined && memoId === undefined && harness === undefined) return details;
  const merged: Record<string, unknown> = { ...(details ?? {}) };
  if (merged.run_id === undefined && runId !== undefined) merged.run_id = runId;
  if (merged.plan_id === undefined && planId !== undefined) merged.plan_id = planId;
  if (merged.cp === undefined && cp !== undefined) merged.cp = cp;
  if (merged.memo_id === undefined && memoId !== undefined) merged.memo_id = memoId;
  if (merged.harness === undefined && harness !== undefined) merged.harness = harness;
  return merged;
}

function failed(
  id: string,
  error: unknown,
  context: InvocationContext,
  refusalContext?: VerifyRefusalContext,
): CommandEnvelope<never> {
  if (error instanceof LanguageConfigError) {
    const mergedDetails = withVerifyContext(undefined, refusalContext);
    return refusalEnvelope({
      command: id,
      status: "refused",
      code: error.code,
      exitCode: 1,
      message: error.message,
      ...(mergedDetails === undefined ? {} : { details: mergedDetails }),
      recovery: "Fix the invalid language setting in --lang <auto|zh|en>, MSTAR_PROCESS_LANG, {HARNESS_DIR}/config.ini, ~/.mstar/config.ini, or .mstarc [language], or run mstar harness config --process-lang <auto|zh|en> to inspect or update it.",
    });
  }
  if (!(error instanceof VerificationError)) {
    const { code, details } = engineErrorFacts(error);
    if (code === undefined) return unexpectedThrowFailure(id, error, context);
    const mergedDetails = withVerifyContext(details, refusalContext);
    return refusalEnvelope({
      command: id,
      status: "refused",
      code,
      exitCode: 1,
      message: error instanceof Error ? error.message : String(error),
      ...(mergedDetails === undefined ? {} : { details: mergedDetails }),
      recovery: "Inspect the reported error and current verification state with mstar verify status --run=<id> --plan <plan-id> --harness <dir> (omit --plan when both match, or verify the control root with mstar harness paths).",
    });
  }
  // reachability: manual — each VerificationError code names the exact verb recovery matching the live verify --help flags.
  return refusalEnvelope({
    command: id,
    status: "refused",
    code: error.code,
    exitCode: 1,
    message: error.message,
    details: withVerifyContext(error.details, refusalContext),
    recovery: error.code === "verify.manifest-not-found"
      ? "Initialize verification state with mstar verify init --run <id> --plan <plan-id> (scoping evidence to <run-id>/<plan-id> when distinct), then retry."
      : error.code === "verify.manifest-conflict"
        ? "Inspect the existing manifest with mstar verify status --run <id> --plan <plan-id>. For goal-contract or prototype revision drift, advance the manifest with mstar verify init --run <id> --plan <plan-id> using the current revisions; otherwise rerun with matching flags or use a distinct --run id."
        : error.code === "verify.packet-contaminated"
          ? id === "verify.packet"
            ? "Remove prior verdict/score lines and any source files, diff headers, or review reports from the observation, then retry mstar verify packet --run <id> [--plan <plan-id>] --cp <CPk> --observation <abs-path> (or --observation-text <text>, or --base-observation <abs-path> --cp-observation <abs-path> for async-sidecar)."
            : "Capture a clean observation without source files, diff headers, or review reports, then retry mstar verify packet --run <id> [--plan <plan-id>] --cp <CPk> --observation <abs-path> (or --observation-text <text>, or --base-observation <abs-path> --cp-observation <abs-path> for async-sidecar)."
          : error.code === "verify.base-missing"
            ? 'Capture Base at <base_sha> into <harness>/evidence/<run-id>/base/<attempt>/ (or <harness>/evidence/<run-id>/<plan-id>/base/<attempt>/ when --plan differs from --run) and pass mstar verify packet --run <id> [--plan <plan-id>] --cp <CPk> --base-observation <abs-path> --cp-observation <abs-path>; OR pass mstar verify packet --run <id> [--plan <plan-id>] --cp <CPk> --observation <abs-path> --base-status feature-absent --base-reason "<proof>".'
            : error.code === "verify.visual-captures-missing"
              ? 'Capture rendered screenshots (.png|.jpg|.jpeg|.webp) into <harness>/evidence/<run-id>[/<plan-id>]/<cp-dir>/<attempt>/captures/ and (when --prototype-file is set) prototype/<attempt>/captures/, per mstar-verification/references/execution/browser.md, then retry mstar verify packet --run <id> [--plan <plan-id>] --cp <CPk> --surface visual; for a non-visual/pre-impl check start a separate workspace or run with --surface behavioral.'
              : error.code === "verify.fixture-not-tracked"
                ? "Store the derived fixture as a tracked repository file (not under {HARNESS_DIR} or .mstar/) and retry with --fixture-file <tracked-path> on verify init/packet/record."
                : error.code === "verify.prototype-waiver-unattested"
                  ? "Record an active Owner decision receipt via mstar view serve / mstar view decide (owner-decisions.md), then retry mstar verify packet --run <id> [--plan <plan-id>] --cp <CPk> --owner-waiver-receipt <OD-NNN|dec-...> [--owner-decision-file <abs-path>], or remove the waiver claim from --in-slice / --deferred."
                  : error.code === "verify.design-metrics-failed"
                    ? "Fix the reported overflow, missing card border, or control height delta (> +/-2px), recapture design-metrics.json per mstar-verification/references/execution/browser.md, then retry mstar verify packet --run <id> [--plan <plan-id>] --cp <CPk> --surface visual."
                    : error.code === "verify.attempt-duplicate"
            ? "Inspect recorded attempts with mstar verify status --run <id> [--plan <plan-id>], then retry with a fresh --attempt-id or omit --attempt-id to auto-allocate the next sequence id."
            : error.code === "verify.memo-not-found"
              ? "Inspect recorded Steering Memos with mstar verify status --run <id> [--plan <plan-id>], then retry mstar verify resolve-memo --run <id> [--plan <plan-id>] --memo <memo-id> --disposition <fixed-and-reverified|plan-reopened|owner-waived>."
              : error.code === "verify.memo-already-resolved"
                ? "Inspect the resolved memo with mstar verify status --run <id> [--plan <plan-id>]; resolved memos are immutable, so record a new attempt with mstar verify record --run <id> [--plan <plan-id>] --cp <CPk> --verdict <verdict> if verification changed."
                : error.code === "verify.recovery-invalid"
                  ? "For fixed-and-reverified, record a post-failure on-track attempt for the same CP (optionally pass --recovery-attempt <attempt-id>), then retry mstar verify resolve-memo --run <id> [--plan <plan-id>] --memo <memo-id> --disposition fixed-and-reverified; for owner-waived, pass a non-empty --reason <text> and record a matching active Owner decision receipt via mstar view decide (owner-decisions.md) or --owner-waiver-receipt <OD-NNN|dec-...> first."
                  : error.code === "verify.scorecard-invalid"
                    ? "Fix the scorecard JSON file (no computed fields, unknown enums, duplicate claim ids, symlinks, or conflicting signals), then retry mstar verify record --run <id> [--plan <plan-id>] --cp <CPk> --verdict <verdict> --scorecard-file <abs-path>."
                    : error.code === "verify.confidence-below-floor"
                      ? "Record the actual non-on-track verdict, raise scorecard confidence to meet the floor, or remove --min-confidence, then retry mstar verify record --run <id> [--plan <plan-id>] --cp <CPk> --verdict <verdict> --scorecard-file <abs-path> [--min-confidence <0..100>]."
                      : id === "verify.init"
                    ? "Correct the inputs and rerun mstar verify init --run <id> --plan <plan-id>."
                    : id === "verify.packet"
                      ? error.code === "verify.invalid-input" && error.details.field === "designMetrics"
                        ? "Fix or regenerate design-metrics.json as a valid JSON object per mstar-verification/references/execution/browser.md, then retry mstar verify packet --run <id> [--plan <plan-id>] --cp <CPk> --surface visual."
                        : "Correct the inputs and rerun mstar verify packet --run <id> [--plan <plan-id>] --cp <CPk> --observation <abs-path> (or --observation-text <text>, or --base-observation <abs-path> --cp-observation <abs-path> for async-sidecar)."
                      : id === "verify.record"
                        ? "Correct the inputs and rerun mstar verify record --run <id> [--plan <plan-id>] --cp <CPk> --verdict <on-track|impl-drift|prototype-drift|goal-or-assumption-break|evidence-missing>."
                        : id === "verify.resolve-memo"
                          ? "Correct the inputs and rerun mstar verify resolve-memo --run <id> [--plan <plan-id>] --memo <memo-id> --disposition <fixed-and-reverified|plan-reopened|owner-waived>."
                          : id === "verify.lock-tests"
                            ? 'Correct the inputs and rerun mstar verify lock-tests --paths <p1,p2,...> --reason "<why>" (or repeat --path <path>).'
                            : id === "verify.unlock-tests"
                              ? 'Correct the inputs and rerun mstar verify unlock-tests --paths <path> --reason "<why>" (or repeat --path <path>, or --all --reason "<why>").'
                              : id === "verify.bootstrap"
                                ? "Correct the inputs and rerun mstar verify bootstrap --project-dir <abs-path> [--app <name>] [--force]."
                                : id === "verify.doctor"
                                  ? "Correct the inputs and rerun mstar verify doctor --project-dir <abs-path> [--app <name>] [--covered-paths <p1,p2,...>]."
                                  : id === "verify.journey"
                                    ? 'Correct the inputs and rerun mstar verify journey --run <id> --scenario <id> --command "<hermetic-cmd>" (or --outcome <passed|failed|blocked>).'
                                    : "Correct the inputs and rerun mstar verify status --run <id> [--plan <plan-id>].",
  });
}

async function execute(id: string, input: VerifyInput, context: InvocationContext): Promise<CommandEnvelope> {
  const verb = id.slice("verify.".length) as VerifyVerb;
  const schema = inputSchemas[verb];
  if (schema === undefined) {
    return refusalEnvelope({
      command: id,
      status: "usage",
      code: "command.invalid-input",
      exitCode: 2,
      message: `Unsupported verify command: ${id}`,
    });
  }
  const parsed = schema.safeParse(input);
  if (!parsed.success) return invalidInput(id, parsed.error, input);
  // see packages/cli/src/command-adapter.ts (resolveCliSessionIdentity): the CLI stamps leafSeat only when a command declares a session selector, so these families also read the same trusted shell markers.
  if ((verb === "resolve-memo" || verb === "unlock-tests")
    && (context.leafSeat === true || process.env.MSTAR_LEAF_SEAT === "1" || process.env.DSH_MSTAR_LEAF_SEAT === "1")) {
    // reachability: manual — the action-word scanner reads `--run <id>` as a second command; leaf-seat-cli-authority.test.ts pins the executable recovery.
    return refusalEnvelope({
      command: id,
      status: "refused",
      code: "verify.leaf-seat-forbidden",
      exitCode: 1,
      message: `Leaf-seat sessions cannot run ${id}: resolving Steering Memos and unlocking locked tests require the coordinator seat.`,
      recovery: verb === "resolve-memo"
        ? "Run mstar verify resolve-memo --run <id> --plan <plan-id> --memo <memo-id> --disposition fixed-and-reverified --recovery-attempt <attempt-id> from the non-leaf coordinator/PM session."
        : 'Run mstar verify unlock-tests --paths <path> --reason "<why>" from the non-leaf coordinator/PM session.',
    });
  }
  const trimOpt = (value: string | undefined): string | undefined =>
    value === undefined ? undefined : value.trim();
  const data = {
    ...parsed.data,
    ...(parsed.data.planFile === undefined ? {} : { planFile: trimOpt(parsed.data.planFile) }),
    ...(parsed.data.goalFile === undefined ? {} : { goalFile: trimOpt(parsed.data.goalFile) }),
    ...(parsed.data.prototypeFile === undefined ? {} : { prototypeFile: trimOpt(parsed.data.prototypeFile) }),
    ...(parsed.data.fixtureFile === undefined ? {} : { fixtureFile: trimOpt(parsed.data.fixtureFile) }),
    ...(parsed.data.ownerDecisionFile === undefined ? {} : { ownerDecisionFile: trimOpt(parsed.data.ownerDecisionFile) }),
    ...(parsed.data.observation === undefined ? {} : { observation: trimOpt(parsed.data.observation) }),
    ...(parsed.data.baseObservation === undefined ? {} : { baseObservation: trimOpt(parsed.data.baseObservation) }),
    ...(parsed.data.cpObservation === undefined ? {} : { cpObservation: trimOpt(parsed.data.cpObservation) }),
    ...(parsed.data.report === undefined ? {} : { report: trimOpt(parsed.data.report) }),
    ...(parsed.data.packet === undefined ? {} : { packet: trimOpt(parsed.data.packet) }),
    ...(parsed.data.projectDir === undefined ? {} : { projectDir: trimOpt(parsed.data.projectDir) }),
    ...(parsed.data.evidenceDir === undefined ? {} : { evidenceDir: trimOpt(parsed.data.evidenceDir) }),
  };
  let resolvedHarness: string | undefined;
  try {
    if (verb === "bootstrap") {
      return ok(id, bootstrapVerification({
        harnessRoot: resolveVerifyHarness(context, data.harness) ?? "",
        ...(data.projectDir === undefined ? {} : { projectDir: data.projectDir }),
        ...(data.app === undefined ? {} : { app: data.app }),
        ...(data.force === undefined ? {} : { force: data.force }),
        cwd: context.cwd,
      }));
    }
    if (verb === "doctor") {
      const doctorResult = doctorVerification({
        harnessRoot: resolveVerifyHarness(context, data.harness) ?? "",
        ...(data.projectDir === undefined ? {} : { projectDir: data.projectDir }),
        ...(data.app === undefined ? {} : { app: data.app }),
        ...(data.coveredPaths === undefined ? {} : { coveredPaths: splitCsvPaths(data.coveredPaths) }),
        cwd: context.cwd,
      });
      return doctorEnvelope(id, doctorResult, data.advisory === true, data.failOnDrift === true);
    }
    const harnessRoot = resolveVerifyHarness(context, data.harness);
    if (harnessRoot === null) {
      return refusalEnvelope({
        command: id,
        status: "refused",
        code: "verify.harness-unresolved",
        exitCode: 1,
        message: "Could not resolve a harness directory for verification state.",
        details: { cwd: context.cwd },
        recovery: "Pass --harness <dir> pointing to the control root directory, or inspect registered paths with mstar harness paths, then retry.",
      });
    }
    resolvedHarness = harnessRoot;
    if (verb === "init") {
      return ok(id, initVerification({
        harnessRoot,
        runId: data.run ?? "",
        ...(data.plan === undefined ? {} : { planId: data.plan }),
        ...(data.planFile === undefined ? {} : { planFilePath: data.planFile }),
        ...(data.goal === undefined ? {} : { goal: data.goal }),
        ...(data.goalFile === undefined ? {} : { goalFile: data.goalFile }),
        ...(data.prototypeRevision === undefined ? {} : { prototypeRevision: data.prototypeRevision }),
        ...(data.prototypeFile === undefined ? {} : { prototypeFile: data.prototypeFile }),
        ...(data.surface === undefined ? {} : { surface: data.surface }),
        ...(data.fixtureFile === undefined ? {} : { fixtureFile: data.fixtureFile }),
        ...(data.baseSha === undefined ? {} : { baseSha: data.baseSha }),
        ...(data.baseStatus === undefined ? {} : { baseStatus: data.baseStatus }),
        ...(data.baseReason === undefined ? {} : { baseReason: data.baseReason }),
        ...(data.lang === undefined ? {} : { lang: data.lang }),
        cwd: context.cwd,
      }));
    }
    if (verb === "packet") {
      return ok(id, buildVerificationPacket({
        harnessRoot,
        runId: data.run ?? "",
        ...(data.plan === undefined ? {} : { planId: data.plan }),
        cp: data.cp ?? "",
        ...(data.observation === undefined ? {} : { observationPath: data.observation }),
        ...(data.observationText === undefined ? {} : { observationText: data.observationText }),
        ...(data.baseObservation === undefined ? {} : { baseObservationPath: data.baseObservation }),
        ...(data.cpObservation === undefined ? {} : { cpObservationPath: data.cpObservation }),
        ...(data.baseStatus === undefined ? {} : { baseStatus: data.baseStatus }),
        ...(data.baseReason === undefined ? {} : { baseReason: data.baseReason }),
        ...(data.inSlice === undefined ? {} : { inSliceClaims: data.inSlice }),
        ...(data.deferred === undefined ? {} : { deferredExclusions: data.deferred }),
        ...(data.liveInvariants === undefined ? {} : { liveFeatureInvariants: data.liveInvariants }),
        ...(data.attemptId === undefined ? {} : { attemptId: data.attemptId }),
        ...(data.goal === undefined ? {} : { goal: data.goal }),
        ...(data.goalFile === undefined ? {} : { goalFile: data.goalFile }),
        ...(data.prototypeRevision === undefined ? {} : { prototypeRevision: data.prototypeRevision }),
        ...(data.prototypeFile === undefined ? {} : { prototypeFile: data.prototypeFile }),
        ...(data.surface === undefined ? {} : { surface: data.surface }),
        ...(data.fixtureFile === undefined ? {} : { fixtureFile: data.fixtureFile }),
        ...(data.ownerWaiverReceipt === undefined ? {} : { ownerWaiverReceipt: data.ownerWaiverReceipt }),
        ...(data.ownerDecisionFile === undefined ? {} : { ownerDecisionFile: data.ownerDecisionFile }),
        ...(data.lang === undefined ? {} : { lang: data.lang }),
      }));
    }
    if (verb === "record") {
      return ok(id, recordVerification({
        harnessRoot,
        runId: data.run ?? "",
        ...(data.plan === undefined ? {} : { planId: data.plan }),
        cp: data.cp ?? "",
        verdict: data.verdict as VerificationVerdict,
        ...(data.goal === undefined ? {} : { goal: data.goal }),
        ...(data.goalFile === undefined ? {} : { goalFile: data.goalFile }),
        ...(data.prototypeRevision === undefined ? {} : { prototypeRevision: data.prototypeRevision }),
        ...(data.prototypeFile === undefined ? {} : { prototypeFile: data.prototypeFile }),
        ...(data.fixtureFile === undefined ? {} : { fixtureFile: data.fixtureFile }),
        ...(data.cpSha === undefined ? {} : { cpSha: data.cpSha }),
        ...(data.report === undefined ? {} : { reportPath: data.report }),
        ...(data.summary === undefined ? {} : { summary: data.summary }),
        ...(data.packet === undefined ? {} : { packetPath: data.packet }),
        ...(data.scorecardFile === undefined ? {} : { scorecardFile: data.scorecardFile.trim() }),
        ...(data.minConfidence === undefined
          ? {}
          : {
              minConfidence:
                typeof data.minConfidence === "number"
                  ? data.minConfidence
                  : data.minConfidence.trim() === ""
                    ? Number.NaN
                    : Number(data.minConfidence.trim()),
            }),
        ...(data.baseObservation === undefined ? {} : { baseObservationPath: data.baseObservation }),
        ...(data.cpObservation === undefined ? {} : { cpObservationPath: data.cpObservation }),
        ...(data.baseStatus === undefined ? {} : { baseStatus: data.baseStatus }),
        ...(data.baseReason === undefined ? {} : { baseReason: data.baseReason }),
        ...(data.attemptId === undefined ? {} : { attemptId: data.attemptId }),
        ...(data.counterexample === undefined ? {} : { counterexample: data.counterexample }),
        ...(data.gap === undefined ? {} : { gap: data.gap }),
        ...(data.scope === undefined ? {} : { scope: data.scope }),
        ...(data.abilityToFail === undefined ? {} : { abilityToFail: data.abilityToFail }),
        ...(data.lang === undefined ? {} : { lang: data.lang }),
        cwd: context.cwd,
      }));
    }
    if (verb === "resolve-memo") {
      return ok(id, resolveSteeringMemo({
        harnessRoot,
        runId: data.run ?? "",
        ...(data.plan === undefined ? {} : { planId: data.plan }),
        memoId: data.memo ?? "",
        disposition: data.disposition as MemoDisposition,
        ...(data.recoveryAttempt === undefined ? {} : { recoveryAttemptId: data.recoveryAttempt }),
        ...(data.reason === undefined ? {} : { reason: data.reason }),
        ...(data.ownerWaiverReceipt === undefined ? {} : { ownerWaiverReceipt: data.ownerWaiverReceipt.trim() }),
        ...(data.ownerDecisionFile === undefined ? {} : { ownerDecisionFile: data.ownerDecisionFile }),
        ...(data.lang === undefined ? {} : { lang: data.lang }),
      }));
    }
    if (verb === "lock-tests") {
      const requestedPaths = [...splitCsvPaths(data.paths), ...(data.path ?? [])];
      return ok(id, lockVerificationTests({
        harnessRoot,
        paths: requestedPaths,
        ...(data.reason === undefined ? {} : { reason: data.reason }),
        cwd: context.cwd,
      }));
    }
    if (verb === "unlock-tests") {
      const requestedPaths = [...splitCsvPaths(data.paths), ...(data.path ?? [])];
      return ok(id, unlockVerificationTests({
        harnessRoot,
        ...(requestedPaths.length === 0 ? {} : { paths: requestedPaths }),
        ...(data.all === undefined ? {} : { all: data.all }),
        reason: data.reason ?? "",
        ...(data.actor === undefined ? {} : { actor: data.actor }),
        cwd: context.cwd,
      }));
    }
    if (verb === "journey") {
      let commandResult: JourneyCommandResult | undefined;
      if (data.command !== undefined && data.command.trim() !== "") {
        const prepared = prepareJourneyExecution({
          harnessRoot,
          runId: data.run ?? "",
          ...(data.plan === undefined ? {} : { planId: data.plan }),
          scenario: data.scenario ?? "",
          command: data.command,
          ...(data.outcome === undefined ? {} : { outcome: data.outcome }),
          ...(data.evidenceDir === undefined ? {} : { evidenceDir: data.evidenceDir }),
        });
        if (prepared.trimmedCommand !== null) {
          const timeoutController = new AbortController();
          let timedOut = false;
          let callerAborted = false;
          let timer: NodeJS.Timeout | undefined;
          const onCallerAbort = () => {
            callerAborted = true;
            if (timer !== undefined) {
              clearTimeout(timer);
              timer = undefined;
            }
            timeoutController.abort(context.signal.reason);
          };
          if (context.signal.aborted) {
            callerAborted = true;
            timeoutController.abort(context.signal.reason);
          } else {
            context.signal.addEventListener("abort", onCallerAbort, { once: true });
            timer = setTimeout(() => {
              timedOut = true;
              timeoutController.abort(new Error(`journey command timed out after ${JOURNEY_COMMAND_TIMEOUT_MS}ms`));
            }, JOURNEY_COMMAND_TIMEOUT_MS);
            timer.unref();
          }
          try {
            const spawned = await context.effects.spawn({
              argv: ["sh", "-c", prepared.trimmedCommand],
              cwd: context.cwd,
              env: buildHermeticJourneyEnv(process.env),
              stdinMode: "ignore",
              signal: timeoutController.signal,
              processGroup: true,
              maxTailBytes: JOURNEY_STREAM_TAIL_BYTES,
            });
            if (callerAborted && !timedOut) {
              throw Object.assign(new Error("process admission cancelled"), { code: "command.cancelled" });
            }
            const isTimedOut = timedOut || spawned.timeout !== undefined;
            commandResult = {
              exitCode: isTimedOut ? null : spawned.exitCode,
              signal: spawned.signal,
              stdout: spawned.stdout,
              stderr: spawned.stderr,
              timedOut: isTimedOut,
              ...(isTimedOut ? { errorMessage: `Command timed out after ${JOURNEY_COMMAND_TIMEOUT_MS}ms` } : {}),
            };
          } catch (error) {
            if (timedOut) {
              commandResult = {
                exitCode: null,
                signal: null,
                stdout: "",
                stderr: "",
                timedOut: true,
                errorMessage: `Command timed out after ${JOURNEY_COMMAND_TIMEOUT_MS}ms`,
              };
            } else {
              const err = error as { code?: string };
              if (err?.code === "command.cancelled") throw error;
              if (callerAborted) {
                throw Object.assign(new Error("process admission cancelled"), { code: "command.cancelled" });
              }
              commandResult = {
                exitCode: null,
                signal: null,
                stdout: "",
                stderr: "",
                errorMessage: error instanceof Error ? error.message : String(error),
              };
            }
          } finally {
            if (timer !== undefined) clearTimeout(timer);
            context.signal.removeEventListener("abort", onCallerAbort);
          }
        }
      }
      return ok(id, recordVerificationJourney({
        harnessRoot,
        runId: data.run ?? "",
        ...(data.plan === undefined ? {} : { planId: data.plan }),
        scenario: data.scenario ?? "",
        ...(data.command === undefined ? {} : { command: data.command }),
        ...(data.outcome === undefined ? {} : { outcome: data.outcome }),
        ...(data.abilityToFail === undefined ? {} : { abilityToFail: data.abilityToFail }),
        ...(data.evidenceDir === undefined ? {} : { evidenceDir: data.evidenceDir }),
        ...(data.summary === undefined ? {} : { summary: data.summary }),
        ...(data.counterexample === undefined ? {} : { counterexample: data.counterexample }),
        ...(data.cpSha === undefined ? {} : { cpSha: data.cpSha }),
        ...(data.lang === undefined ? {} : { lang: data.lang }),
        ...(commandResult === undefined ? {} : { commandResult }),
        cwd: context.cwd,
      }));
    }
    return ok(id, inspectVerification({
      harnessRoot,
      runId: data.run ?? "",
      ...(data.plan === undefined ? {} : { planId: data.plan }),
      ...(data.planFile === undefined ? {} : { planFilePath: data.planFile }),
    }));
  } catch (error) {
    return failed(id, error, context, {
      ...(data.run === undefined ? {} : { run: data.run }),
      ...(data.plan === undefined ? {} : { plan: data.plan }),
      ...(data.cp === undefined ? {} : { cp: data.cp }),
      ...(data.memo === undefined ? {} : { memo: data.memo }),
      ...(resolvedHarness === undefined ? {} : { harness: resolvedHarness }),
    });
  }
}

const contract: Record<VerifyVerb, {
  path: string[];
  options: { key: string; flags: string; required: boolean; variadic?: boolean; help?: string }[];
  effects: CommandDefinition["effects"];
  description: string;
}> = {
  init: {
    path: ["verify", "init"],
    options: [
      { key: "run", flags: "--run <id>", required: true, help: "Run id owning the verification evidence directory; works for Direct Contract runs with no run ledger and no prior mstar run init." },
      { key: "plan", flags: "--plan <id>", required: false, help: "Optional; when --plan-file is omitted, reads <harness>/plans/<plan>.md if it exists, otherwise initializes an ad-hoc workspace." },
      { key: "planFile", flags: "--plan-file <abs-path>", required: false, help: "Optional; explicit plan path override. Without it, --plan reads <harness>/plans/<plan>.md when that file exists, otherwise initializes ad-hoc." },
      { key: "goal", flags: "--goal <text>", required: false, help: "Inline Goal Contract; without a plan file the workspace initializes as ad-hoc." },
      { key: "goalFile", flags: "--goal-file <abs-path>", required: false, help: "Goal Contract file; --goal takes precedence when both are given." },
      { key: "prototypeRevision", flags: "--prototype-revision <rev>", required: false, help: "Prototype baseline revision; defaults to ad-hoc when --prototype-file is given without a plan." },
      { key: "prototypeFile", flags: "--prototype-file <abs-path>", required: false, help: "Absolute path to an existing readable prototype baseline file (pointer only, never inlined into blind packets)." },
      { key: "surface", flags: `--surface <${VERIFICATION_SURFACES.join("|")}>`, required: false, help: "Verification surface persisted on the manifest; refuses a conflict with plan verification_surface; ad-hoc defaults to unspecified." },
      { key: "fixtureFile", flags: "--fixture-file <abs-path>", required: false, help: "Tracked machine-readable fixture path derived from the confirmed prototype (never under {HARNESS_DIR} or .mstar/)." },
      { key: "baseSha", flags: "--base-sha <sha>", required: false, help: "Defaults to plan ## Async Verification base_sha, git rev-parse HEAD, or unpinned." },
      { key: "baseStatus", flags: `--base-status <${BASE_STATUSES.join("|")}>`, required: false, help: "Baseline capture status (captured | feature-absent | not-applicable); feature-absent requires --base-reason." },
      { key: "baseReason", flags: "--base-reason <text>", required: false, help: "Required proof when --base-status is feature-absent; optional rationale otherwise." },
      { key: "lang", flags: `--lang <${PROCESS_LANGUAGES.join("|")}>`, required: false, help: "Process language for generated verification artifacts (auto | zh | en)." },
      { key: "harness", flags: "--harness <dir>", required: false, help: "Control harness root directory containing evidence storage." },
    ],
    effects: ["read", "write"],
    description: "Initialize or refresh verification state under <harness>/evidence/<run-id>/ (or <harness>/evidence/<run-id>/<plan-id>/ when --plan differs from --run); loads <harness>/plans/<plan>.md for --plan when --plan-file is omitted and the file exists, otherwise initializes ad-hoc, and soft-lands final/none/unset cadences as ad-hoc.",
  },
  packet: {
    path: ["verify", "packet"],
    options: [
      { key: "run", flags: "--run <id>", required: true, help: "Run id owning the verification evidence directory; works for Direct Contract runs with no run ledger and no prior mstar run init." },
      { key: "plan", flags: "--plan <id>", required: false, help: "Optional; scopes evidence to <harness>/evidence/<run-id>/<plan-id>/ when distinct from --run." },
      { key: "cp", flags: "--cp <CPk>", required: true, help: "Verification checkpoint id (for example CP1)." },
      { key: "observation", flags: "--observation <abs-path>", required: false, help: "Observation file for non-visual/ad-hoc verification, or visual with --base-status feature-absent." },
      { key: "observationText", flags: "--observation-text <text>", required: false, help: "Inline observation text alternative to --observation." },
      { key: "baseObservation", flags: "--base-observation <abs-path>", required: false, help: "Baseline observation file for paired visual (sync-checkpoint or async-sidecar) or async-sidecar verification." },
      { key: "cpObservation", flags: "--cp-observation <abs-path>", required: false, help: "Checkpoint observation file for paired visual (sync-checkpoint or async-sidecar) or async-sidecar verification." },
      { key: "baseStatus", flags: `--base-status <${BASE_STATUSES.join("|")}>`, required: false, help: "Baseline capture status (captured | feature-absent | not-applicable); feature-absent requires --base-reason." },
      { key: "baseReason", flags: "--base-reason <text>", required: false, help: "Required proof when --base-status is feature-absent; optional rationale otherwise." },
      { key: "inSlice", flags: "--in-slice <text>", required: false, help: "Auto-extracted from the matching CP line in the plan when omitted." },
      { key: "deferred", flags: "--deferred <text>", required: false, help: "Auto-extracted from the matching CP line in the plan when omitted." },
      { key: "liveInvariants", flags: "--live-invariants <text>", required: false, help: "Optional extra R-FUNC live feature invariants appended under ## Live Feature Invariants (Preserve Over Mock Data)." },
      { key: "attemptId", flags: "--attempt-id <id>", required: false, help: "Optional explicit attempt id for the generated blind packet." },
      { key: "goal", flags: "--goal <text>", required: false, help: "Goal Contract for a lazy-init ad-hoc workspace when no plan exists." },
      { key: "goalFile", flags: "--goal-file <abs-path>", required: false, help: "Goal Contract file for a lazy-init ad-hoc workspace; --goal takes precedence." },
      { key: "prototypeRevision", flags: "--prototype-revision <rev>", required: false, help: "Prototype baseline revision for packet/lazy-init; defaults to ad-hoc when --prototype-file is given without a plan." },
      { key: "prototypeFile", flags: "--prototype-file <abs-path>", required: false, help: "Absolute path to an existing readable prototype baseline file (pointer only, never inlined into blind packets)." },
      { key: "surface", flags: `--surface <${VERIFICATION_SURFACES.join("|")}>`, required: false, help: "Verification surface for packet/lazy-init; visual enforces rendered prototype/CP captures; refuses conflicts with plan verification_surface." },
      { key: "fixtureFile", flags: "--fixture-file <abs-path>", required: false, help: "Tracked machine-readable fixture path derived from the confirmed prototype (never under {HARNESS_DIR} or .mstar/)." },
      { key: "ownerWaiverReceipt", flags: "--owner-waiver-receipt <OD-NNN|dec-...>", required: false, help: "Active Owner decision receipt id (receipt_id or decision_id) required when in-slice claims waive or deviate from the confirmed prototype." },
      { key: "ownerDecisionFile", flags: "--owner-decision-file <abs-path>", required: false, help: "Owner decisions file (owner-decisions.md) used to verify the waiver receipt instead of scanning {HARNESS_DIR}/{notes,evidence}/**." },
      { key: "lang", flags: `--lang <${PROCESS_LANGUAGES.join("|")}>`, required: false, help: "Process language for generated verification artifacts (auto | zh | en)." },
      { key: "harness", flags: "--harness <dir>", required: false, help: "Control harness root directory containing evidence storage." },
    ],
    effects: ["read", "write"],
    description: "Build an isolated blind verification packet containing only the Goal Contract and observations, returning soft-lint warnings on borderline markers.",
  },
  record: {
    path: ["verify", "record"],
    options: [
      { key: "run", flags: "--run <id>", required: true, help: "Run id owning the verification evidence directory; works for Direct Contract runs with no run ledger and no prior mstar run init." },
      { key: "plan", flags: "--plan <id>", required: false, help: "Optional; scopes evidence to <harness>/evidence/<run-id>/<plan-id>/ when distinct from --run." },
      { key: "cp", flags: "--cp <CPk>", required: true, help: "Verification checkpoint id (for example CP1)." },
      { key: "cpSha", flags: "--cp-sha <sha>", required: false, help: "Defaults to git rev-parse HEAD or unpinned." },
      { key: "verdict", flags: `--verdict <${VERIFICATION_VERDICTS.join("|")}>`, required: true, help: "Use prototype-drift for pre-implementation prototype baseline issues instead of impl-drift." },
      { key: "report", flags: "--report <abs-path>", required: false, help: "Optional report file path; inline --summary can be used instead." },
      { key: "summary", flags: "--summary <text>", required: false, help: "Short attempt summary rendered in digest.md." },
      { key: "packet", flags: "--packet <abs-path>", required: false, help: "Path to the blind verification packet inside the evidence packets directory." },
      { key: "scorecardFile", flags: "--scorecard-file <abs-path>", required: false, help: "Optional absolute path to a Verification Scorecard JSON file; validated, cross-checked against recorded signals, fused with design-metrics.json, and persisted on the attempt." },
      { key: "minConfidence", flags: "--min-confidence <0..100>", required: false, help: "Optional integer confidence floor (0-100) for on-track records; fails closed with verify.confidence-below-floor when the scorecard is missing, below the floor, or has a blocker mismatch, and names the executable retry command." },
      { key: "goal", flags: "--goal <text>", required: false, help: "Goal Contract for a lazy-init ad-hoc workspace when no plan exists." },
      { key: "goalFile", flags: "--goal-file <abs-path>", required: false, help: "Goal Contract file for a lazy-init ad-hoc workspace; --goal takes precedence." },
      { key: "prototypeRevision", flags: "--prototype-revision <rev>", required: false, help: "Prototype baseline revision for lazy-init or conflict checking; defaults to ad-hoc when --prototype-file is given without a plan." },
      { key: "prototypeFile", flags: "--prototype-file <abs-path>", required: false, help: "Absolute path to an existing readable prototype baseline file (pointer only, never inlined into blind packets)." },
      { key: "fixtureFile", flags: "--fixture-file <abs-path>", required: false, help: "Tracked machine-readable fixture path persisted on the manifest (never under {HARNESS_DIR} or .mstar/)." },
      { key: "baseObservation", flags: "--base-observation <abs-path>", required: false, help: "Baseline observation file recorded with the attempt (checked for contamination)." },
      { key: "cpObservation", flags: "--cp-observation <abs-path>", required: false, help: "Checkpoint observation file recorded with the attempt (checked for contamination)." },
      { key: "baseStatus", flags: `--base-status <${BASE_STATUSES.join("|")}>`, required: false, help: "Baseline capture status (captured | feature-absent | not-applicable); feature-absent requires --base-reason." },
      { key: "baseReason", flags: "--base-reason <text>", required: false, help: "Required proof when --base-status is feature-absent; optional rationale otherwise." },
      { key: "attemptId", flags: "--attempt-id <id>", required: false, help: "Optional unique attempt id; generated when omitted." },
      { key: "counterexample", flags: "--counterexample <text>", required: false, help: "Observed counterexample recorded on a Steering Memo when drifting." },
      { key: "gap", flags: "--gap <text>", required: false, help: "Observed gap between expected and actual behavior." },
      { key: "scope", flags: "--scope <text>", required: false, help: "Affected slice or scope description recorded with the attempt." },
      { key: "abilityToFail", flags: "--ability-to-fail <text>", required: false, help: "Falsifiable proof explaining how this verification check would fail on regression." },
      { key: "lang", flags: `--lang <${PROCESS_LANGUAGES.join("|")}>`, required: false, help: "Process language for generated verification artifacts (auto | zh | en)." },
      { key: "harness", flags: "--harness <dir>", required: false, help: "Control harness root directory containing evidence storage." },
    ],
    effects: ["read", "write"],
    description: "Record an immutable verification attempt, emit a Steering Memo on drift or assumption break, and refresh digest artifacts.",
  },
  "resolve-memo": {
    path: ["verify", "resolve-memo"],
    options: [
      { key: "run", flags: "--run <id>", required: true, help: "Run id owning the verification evidence directory; works for Direct Contract runs with no run ledger and no prior mstar run init." },
      { key: "plan", flags: "--plan <id>", required: false, help: "Optional; scopes evidence to <harness>/evidence/<run-id>/<plan-id>/ when distinct from --run." },
      { key: "memo", flags: "--memo <memo-id>", required: true, help: "Open Steering Memo id to resolve." },
      { key: "disposition", flags: "--disposition <fixed-and-reverified|plan-reopened|owner-waived>", required: true, help: "Resolution disposition (fixed-and-reverified | plan-reopened | owner-waived)." },
      { key: "recoveryAttempt", flags: "--recovery-attempt <attempt-id>", required: false, help: "Optional for fixed-and-reverified; auto-binds latest post-failure on-track attempt for the same CP when omitted." },
      { key: "reason", flags: "--reason <text>", required: false, help: "Required rationale for owner-waived; recommended rationale for plan-reopened." },
      { key: "ownerWaiverReceipt", flags: "--owner-waiver-receipt <OD-NNN|dec-...>", required: false, help: "Active Owner decision receipt id bound to the memo for owner-waived; optional when an active owner-decisions.md receipt already matches." },
      { key: "ownerDecisionFile", flags: "--owner-decision-file <abs-path>", required: false, help: "Owner decisions file (owner-decisions.md) used to verify the owner-waived receipt instead of scanning {HARNESS_DIR}/{notes,evidence}/**." },
      { key: "lang", flags: `--lang <${PROCESS_LANGUAGES.join("|")}>`, required: false, help: "Process language for generated verification artifacts (auto | zh | en)." },
      { key: "harness", flags: "--harness <dir>", required: false, help: "Control harness root directory containing evidence storage." },
    ],
    effects: ["read", "write"],
    description: "Resolve an open Steering Memo with auto-bound or explicit recovery proof, or rationale, while keeping failing attempts immutable.",
  },
  status: {
    path: ["verify", "status"],
    options: [
      { key: "run", flags: "--run <id>", required: true, help: "Run id owning the verification evidence directory; works for Direct Contract runs with no run ledger and no prior mstar run init." },
      { key: "plan", flags: "--plan <id>", required: false, help: "Optional; scopes evidence to <harness>/evidence/<run-id>/<plan-id>/ when distinct from --run." },
      { key: "planFile", flags: "--plan-file <abs-path>", required: false, help: "Optional plan document path used to evaluate applicability and gate status." },
      { key: "harness", flags: "--harness <dir>", required: false, help: "Control harness root directory containing evidence storage." },
    ],
    effects: ["read"],
    description: "Inspect verification manifest state, disk-scanned open Steering Memos, soft-lint warnings, and next command hints.",
  },
  "lock-tests": {
    path: ["verify", "lock-tests"],
    options: [
      { key: "paths", flags: "--paths <p1,p2,...>", required: false, help: "Comma-separated repository-relative or absolute paths to lock in .mstar/locked-paths.json." },
      { key: "path", flags: "--path <path>", required: false, variadic: true, help: "Repeatable single path to lock in .mstar/locked-paths.json (can be combined with --paths)." },
      { key: "reason", flags: "--reason <text>", required: false, help: "Reason recorded in .mstar/locked-paths.json for the tamper-lock." },
      { key: "harness", flags: "--harness <dir>", required: false, help: "Control harness root directory containing locked-paths.json." },
    ],
    effects: ["read", "write"],
    description: "Add validated repo-contained paths to <harness>/locked-paths.json to protect acceptance tests and contracts under tamper-lock.",
  },
  "unlock-tests": {
    path: ["verify", "unlock-tests"],
    options: [
      { key: "paths", flags: "--paths <p1,p2,...>", required: false, help: "Comma-separated locked paths to remove from .mstar/locked-paths.json." },
      { key: "path", flags: "--path <path>", required: false, variadic: true, help: "Repeatable single path to unlock in .mstar/locked-paths.json (can be combined with --paths)." },
      { key: "all", flags: "--all", required: false, help: "Unlock all currently locked paths in .mstar/locked-paths.json." },
      { key: "reason", flags: "--reason <text>", required: false, help: "Required audit rationale appended to unlocked_records[] for each unlocked path." },
      { key: "actor", flags: "--actor <name>", required: false, help: "Actor recorded in unlocked_records[]; defaults to MSTAR_ACTOR, MSTAR_HOST_SESSION_ID, or operator." },
      { key: "harness", flags: "--harness <dir>", required: false, help: "Control harness root directory containing locked-paths.json." },
    ],
    effects: ["read", "write"],
    description: "Remove specified or all locked paths from <harness>/locked-paths.json and append an audit entry to unlocked_records[].",
  },
  bootstrap: {
    path: ["verify", "bootstrap"],
    options: [
      { key: "projectDir", flags: "--project-dir <abs-path>", required: false, help: "Absolute path to the target project root (defaults to cwd or harness parent)." },
      { key: "app", flags: "--app <name>", required: false, help: "Optional lowercase app slug for .agents/skills/verify-<app>/ (defaults to project directory basename)." },
      { key: "force", flags: "--force", required: false, help: "Overwrite existing SKILL.md or features/README.md files when present." },
      { key: "harness", flags: "--harness <dir>", required: false, help: "Control harness root directory." },
    ],
    effects: ["read", "write"],
    description: "Scaffold a project-local .agents/skills/verify-<app>/ hermetic behavioral verification checklist and feature map without overwriting existing files unless --force is passed.",
  },
  doctor: {
    path: ["verify", "doctor"],
    options: [
      { key: "projectDir", flags: "--project-dir <abs-path>", required: false, help: "Absolute path to the target project root (defaults to cwd or harness parent)." },
      { key: "app", flags: "--app <name>", required: false, help: "Optional app slug under .agents/skills/verify-<app>/ (auto-discovers first verify-* directory when omitted)." },
      { key: "coveredPaths", flags: "--covered-paths <p1,p2,...>", required: false, help: "Comma-separated repository paths to check for drift since sync_commit." },
      { key: "advisory", flags: "--advisory", required: false, help: "Report structural failures as an ok envelope (exit 0) instead of refusing." },
      { key: "failOnDrift", flags: "--fail-on-drift", required: false, help: "Refuse with exit 1 when covered files changed since sync_commit (default keeps drift advisory)." },
      { key: "harness", flags: "--harness <dir>", required: false, help: "Control harness root directory." },
    ],
    effects: ["read"],
    description: "Run a read-only health check on .agents/skills/verify-<app>/ validating structure, sync_commit drift, and hermetic isolation cues; structural failures refuse unless --advisory is passed.",
  },
  journey: {
    path: ["verify", "journey"],
    options: [
      { key: "run", flags: "--run <id>", required: true, help: "Run id owning the verification evidence directory; works for Direct Contract runs with no run ledger and no prior mstar run init." },
      { key: "plan", flags: "--plan <id>", required: false, help: "Optional; scopes evidence to <harness>/evidence/<run-id>/<plan-id>/ when distinct from --run." },
      { key: "scenario", flags: "--scenario <id>", required: true, help: "Journey scenario id recorded as the verification checkpoint." },
      { key: "command", flags: "--command <cmd>", required: false, help: "Hermetic behavioral command to execute (refuses pure unit-test runners targeting src/)." },
      { key: "outcome", flags: `--outcome <${JOURNEY_OUTCOMES.join("|")}>`, required: false, help: "Explicit journey outcome (passed | failed | blocked); derived from --command exit status when omitted." },
      { key: "abilityToFail", flags: "--ability-to-fail <text>", required: false, help: "Falsifiable proof explaining how this journey probe would fail on regression." },
      { key: "evidenceDir", flags: "--evidence-dir <abs-path>", required: false, help: "Optional evidence directory outside sdd/ referenced in the recorded summary." },
      { key: "summary", flags: "--summary <text>", required: false, help: "Optional short journey summary rendered in digest.md." },
      { key: "counterexample", flags: "--counterexample <text>", required: false, help: "Observed counterexample recorded on the Steering Memo when failing." },
      { key: "cpSha", flags: "--cp-sha <sha>", required: false, help: "Commit SHA verified by the journey; defaults to git rev-parse HEAD or unpinned." },
      { key: "lang", flags: `--lang <${PROCESS_LANGUAGES.join("|")}>`, required: false, help: "Process language for generated verification artifacts (auto | zh | en)." },
      { key: "harness", flags: "--harness <dir>", required: false, help: "Control harness root directory containing evidence storage." },
    ],
    effects: ["read", "write", "process"],
    description: "Execute or record a hermetic journey scenario into the canonical verification manifest, rejecting unit-only probes and emitting a Steering Memo on failure.",
  },
};

export function getVerifyCommandDefinitions(): readonly CommandDefinition[] {
  return verbs.map((verb): CommandDefinition<VerifyInput, unknown> => {
    const id = `verify.${verb}`;
    const shape = contract[verb];
    return {
      id,
      cli: { path: shape.path, arguments: [], options: shape.options },
      input: inputSchemas[verb],
      rootInputs: ["harness"],
      output: commandEnvelopeSchema,
      effects: shape.effects,
      description: shape.description,
      execute: (input, context) => execute(id, input, context),
    };
  });
}
