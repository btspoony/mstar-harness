import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import { constants } from "node:os";
import path from "node:path";
import { LanguageConfigError, PROCESS_LANGUAGES, resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import type { ProcessLanguage } from "@mstar-harness/engine/kernel";
import {
  BASE_STATUSES,
  JOURNEY_COMMAND_TIMEOUT_MS,
  JOURNEY_OUTCOMES,
  MEMO_DISPOSITIONS,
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
} from "@mstar-harness/engine/workflow";
import type { BaseStatus, JourneyCommandResult, JourneyOutcome, MemoDisposition, VerificationVerdict } from "@mstar-harness/engine/workflow";
import { z } from "zod";
import { spawnFailure, spawnProcess } from "../effects/process.js";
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
  workflow?: string;
  plan?: string;
  planFile?: string;
  goal?: string;
  goalFile?: string;
  prototypeRevision?: string;
  prototypeFile?: string;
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
  attemptId?: string;
  cpSha?: string;
  verdict?: VerificationVerdict;
  report?: string;
  summary?: string;
  packet?: string;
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
    workflow: nonBlank,
    plan: nonBlank.optional(),
    planFile: absolutePath.optional(),
    goal: nonBlank.optional(),
    goalFile: absolutePath.optional(),
    prototypeRevision: nonBlank.optional(),
    prototypeFile: absolutePath.optional(),
    baseSha: nonBlank.optional(),
    baseStatus: z.enum(BASE_STATUSES).optional(),
    baseReason: z.string().optional(),
    lang: z.enum(PROCESS_LANGUAGES).optional(),
    harness: z.string().optional(),
  }).strict() as z.ZodType<VerifyInput>,
  packet: z.object({
    workflow: nonBlank,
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
    attemptId: nonBlank.optional(),
    goal: nonBlank.optional(),
    goalFile: absolutePath.optional(),
    prototypeRevision: nonBlank.optional(),
    prototypeFile: absolutePath.optional(),
    lang: z.enum(PROCESS_LANGUAGES).optional(),
    harness: z.string().optional(),
  }).strict() as z.ZodType<VerifyInput>,
  record: z.object({
    workflow: nonBlank,
    plan: nonBlank.optional(),
    cp: nonBlank,
    cpSha: nonBlank.optional(),
    verdict: z.enum(VERIFICATION_VERDICTS),
    goal: nonBlank.optional(),
    goalFile: absolutePath.optional(),
    prototypeRevision: nonBlank.optional(),
    prototypeFile: absolutePath.optional(),
    report: absolutePath.optional(),
    summary: z.string().optional(),
    packet: absolutePath.optional(),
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
    workflow: nonBlank,
    plan: nonBlank.optional(),
    memo: nonBlank,
    disposition: z.enum(MEMO_DISPOSITIONS),
    recoveryAttempt: nonBlank.optional(),
    reason: z.string().optional(),
    lang: z.enum(PROCESS_LANGUAGES).optional(),
    harness: z.string().optional(),
  }).strict() as z.ZodType<VerifyInput>,
  status: z.object({
    workflow: nonBlank,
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
    harness: z.string().optional(),
  }).strict() as z.ZodType<VerifyInput>,
  journey: z.object({
    workflow: nonBlank,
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
const JOURNEY_KILL_GRACE_MS = 300;

class RollingTailBuffer {
  private chunks: Buffer[] = [];
  private totalBytes = 0;

  constructor(private readonly maxBytes: number) {}

  push(chunk: Buffer): void {
    if (chunk.length === 0) return;
    if (chunk.length >= this.maxBytes) {
      this.chunks = [Buffer.from(chunk.subarray(chunk.length - this.maxBytes))];
      this.totalBytes = this.maxBytes;
      return;
    }
    this.chunks.push(Buffer.from(chunk));
    this.totalBytes += chunk.length;
    while (this.totalBytes > this.maxBytes) {
      const overflow = this.totalBytes - this.maxBytes;
      const head = this.chunks[0]!;
      if (head.length <= overflow) {
        this.chunks.shift();
        this.totalBytes -= head.length;
      } else {
        this.chunks[0] = head.subarray(overflow);
        this.totalBytes -= overflow;
        break;
      }
    }
  }

  toUtf8(): string {
    if (this.chunks.length === 0) return "";
    return Buffer.concat(this.chunks, this.totalBytes).toString("utf8");
  }
}

function signalProcessGroup(child: ChildProcess, sig: NodeJS.Signals): void {
  const pid = child.pid;
  if (pid === undefined) return;
  if (process.platform !== "win32") {
    try {
      process.kill(-pid, sig);
      return;
    } catch {
      void 0;
    }
  }
  try {
    child.kill(sig);
  } catch {
    void 0;
  }
}

export type BoundedJourneyCommandOptions = {
  command: string;
  cwd: string;
  env: Readonly<Record<string, string>>;
  signal: AbortSignal;
  timeoutMs?: number;
  killGraceMs?: number;
  streamTailBytes?: number;
};

/** Spawn a journey command in its own process group with bounded tail buffers and group termination on abort/timeout. */
export function runBoundedJourneyCommand(options: BoundedJourneyCommandOptions): Promise<JourneyCommandResult> {
  const timeoutMs = options.timeoutMs ?? JOURNEY_COMMAND_TIMEOUT_MS;
  const killGraceMs = options.killGraceMs ?? JOURNEY_KILL_GRACE_MS;
  const streamTailBytes = options.streamTailBytes ?? JOURNEY_STREAM_TAIL_BYTES;
  if (options.signal.aborted) {
    return Promise.reject(Object.assign(new Error("process admission cancelled"), { code: "command.cancelled" }));
  }

  const { promise, resolve, reject } = Promise.withResolvers<JourneyCommandResult>();
  const stdoutBuf = new RollingTailBuffer(streamTailBytes);
  const stderrBuf = new RollingTailBuffer(streamTailBytes);
  let child: ChildProcess | undefined;
  let settled = false;
  let timedOut = false;
  let aborted = false;
  let lastSignal: string | null = null;
  let timeoutTimer: NodeJS.Timeout | undefined;
  let killTimer: NodeJS.Timeout | undefined;
  let resolveTimer: NodeJS.Timeout | undefined;

  const destroyStreams = () => {
    child?.stdout?.destroy();
    child?.stderr?.destroy();
  };

  const cleanup = () => {
    options.signal.removeEventListener("abort", onCallerAbort);
    if (timeoutTimer !== undefined) clearTimeout(timeoutTimer);
    if (killTimer !== undefined) clearTimeout(killTimer);
    if (resolveTimer !== undefined) clearTimeout(resolveTimer);
  };

  const finish = (result: JourneyCommandResult) => {
    if (settled) return;
    settled = true;
    cleanup();
    resolve(result);
  };

  const terminateGroup = (isTimeout: boolean) => {
    if (settled) return;
    if (isTimeout) timedOut = true;
    aborted = true;
    if (child === undefined || child.pid === undefined) return;
    signalProcessGroup(child, "SIGTERM");
    if (killTimer === undefined) {
      killTimer = setTimeout(() => {
        if (child !== undefined) signalProcessGroup(child, "SIGKILL");
        destroyStreams();
      }, killGraceMs);
      killTimer.unref();
    }
    if (resolveTimer === undefined) {
      resolveTimer = setTimeout(() => {
        destroyStreams();
        finish({
          exitCode: null,
          signal: lastSignal ?? "SIGKILL",
          stdout: stdoutBuf.toUtf8(),
          stderr: stderrBuf.toUtf8(),
          timedOut,
          ...(timedOut ? { errorMessage: `Command timed out after ${timeoutMs}ms` } : {}),
        });
      }, killGraceMs * 2 + 100);
      resolveTimer.unref();
    }
  };

  const onCallerAbort = () => {
    if (timeoutTimer !== undefined) {
      clearTimeout(timeoutTimer);
      timeoutTimer = undefined;
    }
    terminateGroup(false);
  };

  options.signal.addEventListener("abort", onCallerAbort, { once: true });
  timeoutTimer = setTimeout(() => {
    terminateGroup(true);
  }, timeoutMs);
  timeoutTimer.unref();

  try {
    child = nodeSpawn("sh", ["-c", options.command], {
      cwd: options.cwd,
      env: { ...options.env },
      shell: false,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    cleanup();
    reject(spawnFailure(error, { argv: ["sh", "-c", options.command], cwd: options.cwd }));
    return promise;
  }

  child.stdout?.on("data", (chunk: Buffer) => stdoutBuf.push(chunk));
  child.stderr?.on("data", (chunk: Buffer) => stderrBuf.push(chunk));
  child.once("error", (error) => {
    if (settled) return;
    cleanup();
    settled = true;
    reject(spawnFailure(error, { argv: ["sh", "-c", options.command], cwd: options.cwd }));
  });
  child.once("exit", (exitCode, signal) => {
    if (signal !== null) lastSignal = signal;
    if (aborted) {
      signalProcessGroup(child!, "SIGKILL");
      destroyStreams();
      finish({
        exitCode: timedOut ? null : exitCode,
        signal: lastSignal,
        stdout: stdoutBuf.toUtf8(),
        stderr: stderrBuf.toUtf8(),
        timedOut,
        ...(timedOut ? { errorMessage: `Command timed out after ${timeoutMs}ms` } : {}),
      });
    }
  });
  child.once("close", (exitCode, signal) => {
    const resolvedSignal = signal ?? lastSignal;
    const computedExit = exitCode ?? (resolvedSignal ? 128 + ((constants.signals as Record<string, number>)[resolvedSignal] ?? 0) : 1);
    finish({
      exitCode: timedOut ? null : computedExit,
      signal: resolvedSignal,
      stdout: stdoutBuf.toUtf8(),
      stderr: stderrBuf.toUtf8(),
      timedOut,
      ...(timedOut ? { errorMessage: `Command timed out after ${timeoutMs}ms` } : {}),
    });
  });

  if (options.signal.aborted) onCallerAbort();
  return promise;
}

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

type VerifyRefusalContext = Readonly<{ workflow?: string; plan?: string; cp?: string; memo?: string; harness?: string }>;

function withVerifyContext(
  details: Record<string, unknown> | undefined,
  refusalContext: VerifyRefusalContext | undefined,
): Record<string, unknown> | undefined {
  if (refusalContext === undefined) return details;
  const workflowId = refusalContext.workflow !== undefined && refusalContext.workflow.trim() !== ""
    ? refusalContext.workflow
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
  if (workflowId === undefined && planId === undefined && cp === undefined && memoId === undefined && harness === undefined) return details;
  const merged: Record<string, unknown> = { ...(details ?? {}) };
  if (merged.workflow_id === undefined && workflowId !== undefined) merged.workflow_id = workflowId;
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
      recovery: "Inspect the reported error and current verification state with mstar verify status --workflow <workflow-id> --plan <plan-id> --harness <dir> (omit --plan when workflow and plan match, or verify the control root with mstar harness paths).",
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
      ? "Initialize verification state with mstar verify init --workflow <workflow-id> --plan <plan-id> (scoping evidence to <workflow-id>/<plan-id> when distinct), then retry."
      : error.code === "verify.manifest-conflict"
        ? "Inspect the existing manifest with mstar verify status --workflow <workflow-id> [--plan <plan-id>], then rerun the same command with matching flags (for example matching --prototype-revision, or matching plan id and cadence on init), or use a distinct --workflow id."
        : error.code === "verify.packet-contaminated"
          ? "Capture a clean observation without source files, diff headers, or review reports, then retry mstar verify packet --workflow <workflow-id> [--plan <plan-id>] --cp <CPk> --observation <abs-path> (or --observation-text <text>, or --base-observation <abs-path> --cp-observation <abs-path> for async-sidecar)."
          : error.code === "verify.base-missing"
            ? 'Capture Base at <base_sha> into <harness>/evidence/<workflow-id>/base/<attempt>/ (or <harness>/evidence/<workflow-id>/<plan-id>/base/<attempt>/ when --plan differs from --workflow) and pass mstar verify packet --workflow <workflow-id> [--plan <plan-id>] --cp <CPk> --base-observation <abs-path> --cp-observation <abs-path>; OR pass mstar verify packet --workflow <workflow-id> [--plan <plan-id>] --cp <CPk> --observation <abs-path> --base-status feature-absent --base-reason "<proof>".'
            : error.code === "verify.attempt-duplicate"
            ? "Inspect recorded attempts with mstar verify status --workflow <workflow-id> [--plan <plan-id>], then retry with a fresh --attempt-id or omit --attempt-id to auto-allocate the next sequence id."
            : error.code === "verify.memo-not-found"
              ? "Inspect recorded Steering Memos with mstar verify status --workflow <workflow-id> [--plan <plan-id>], then retry mstar verify resolve-memo --workflow <workflow-id> [--plan <plan-id>] --memo <memo-id> --disposition <fixed-and-reverified|plan-reopened|owner-waived>."
              : error.code === "verify.memo-already-resolved"
                ? "Inspect the resolved memo with mstar verify status --workflow <workflow-id> [--plan <plan-id>]; resolved memos are immutable, so record a new attempt with mstar verify record --workflow <workflow-id> [--plan <plan-id>] --cp <CPk> --verdict <verdict> if verification changed."
                : error.code === "verify.recovery-invalid"
                  ? "For fixed-and-reverified, either record a post-failure on-track attempt for the same CP (optionally pass --recovery-attempt <attempt-id>) or pass a non-empty --reason <text>; then retry mstar verify resolve-memo --workflow <workflow-id> [--plan <plan-id>] --memo <memo-id> --disposition <fixed-and-reverified|plan-reopened|owner-waived>."
                  : id === "verify.init"
                    ? "Correct the inputs and rerun mstar verify init --workflow <workflow-id> --plan <plan-id>."
                    : id === "verify.packet"
                      ? "Correct the inputs and rerun mstar verify packet --workflow <workflow-id> [--plan <plan-id>] --cp <CPk> --observation <abs-path> (or --observation-text <text>, or --base-observation <abs-path> --cp-observation <abs-path> for async-sidecar)."
                      : id === "verify.record"
                        ? "Correct the inputs and rerun mstar verify record --workflow <workflow-id> [--plan <plan-id>] --cp <CPk> --verdict <on-track|impl-drift|prototype-drift|goal-or-assumption-break|evidence-missing>."
                        : id === "verify.resolve-memo"
                          ? "Correct the inputs and rerun mstar verify resolve-memo --workflow <workflow-id> [--plan <plan-id>] --memo <memo-id> --disposition <fixed-and-reverified|plan-reopened|owner-waived>."
                          : id === "verify.lock-tests"
                            ? 'Correct the inputs and rerun mstar verify lock-tests --paths <p1,p2,...> --reason "<why>" (or repeat --path <path>).'
                            : id === "verify.unlock-tests"
                              ? 'Correct the inputs and rerun mstar verify unlock-tests --paths <path> --reason "<why>" (or repeat --path <path>, or --all --reason "<why>").'
                              : id === "verify.bootstrap"
                                ? "Correct the inputs and rerun mstar verify bootstrap --project-dir <abs-path> [--app <name>] [--force]."
                                : id === "verify.doctor"
                                  ? "Correct the inputs and rerun mstar verify doctor --project-dir <abs-path> [--app <name>] [--covered-paths <p1,p2,...>]."
                                  : id === "verify.journey"
                                    ? 'Correct the inputs and rerun mstar verify journey --workflow <workflow-id> --scenario <id> --command "<hermetic-cmd>" (or --outcome <passed|failed|blocked>).'
                                    : "Correct the inputs and rerun mstar verify status --workflow <workflow-id> [--plan <plan-id>].",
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
  const trimOpt = (value: string | undefined): string | undefined =>
    value === undefined ? undefined : value.trim();
  const data = {
    ...parsed.data,
    ...(parsed.data.planFile === undefined ? {} : { planFile: trimOpt(parsed.data.planFile) }),
    ...(parsed.data.goalFile === undefined ? {} : { goalFile: trimOpt(parsed.data.goalFile) }),
    ...(parsed.data.prototypeFile === undefined ? {} : { prototypeFile: trimOpt(parsed.data.prototypeFile) }),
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
        workflowId: data.workflow ?? "",
        ...(data.plan === undefined ? {} : { planId: data.plan }),
        ...(data.planFile === undefined ? {} : { planFilePath: data.planFile }),
        ...(data.goal === undefined ? {} : { goal: data.goal }),
        ...(data.goalFile === undefined ? {} : { goalFile: data.goalFile }),
        ...(data.prototypeRevision === undefined ? {} : { prototypeRevision: data.prototypeRevision }),
        ...(data.prototypeFile === undefined ? {} : { prototypeFile: data.prototypeFile }),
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
        workflowId: data.workflow ?? "",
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
        ...(data.attemptId === undefined ? {} : { attemptId: data.attemptId }),
        ...(data.goal === undefined ? {} : { goal: data.goal }),
        ...(data.goalFile === undefined ? {} : { goalFile: data.goalFile }),
        ...(data.prototypeRevision === undefined ? {} : { prototypeRevision: data.prototypeRevision }),
        ...(data.prototypeFile === undefined ? {} : { prototypeFile: data.prototypeFile }),
        ...(data.lang === undefined ? {} : { lang: data.lang }),
      }));
    }
    if (verb === "record") {
      return ok(id, recordVerification({
        harnessRoot,
        workflowId: data.workflow ?? "",
        ...(data.plan === undefined ? {} : { planId: data.plan }),
        cp: data.cp ?? "",
        verdict: data.verdict as VerificationVerdict,
        ...(data.goal === undefined ? {} : { goal: data.goal }),
        ...(data.goalFile === undefined ? {} : { goalFile: data.goalFile }),
        ...(data.prototypeRevision === undefined ? {} : { prototypeRevision: data.prototypeRevision }),
        ...(data.prototypeFile === undefined ? {} : { prototypeFile: data.prototypeFile }),
        ...(data.cpSha === undefined ? {} : { cpSha: data.cpSha }),
        ...(data.report === undefined ? {} : { reportPath: data.report }),
        ...(data.summary === undefined ? {} : { summary: data.summary }),
        ...(data.packet === undefined ? {} : { packetPath: data.packet }),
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
        workflowId: data.workflow ?? "",
        ...(data.plan === undefined ? {} : { planId: data.plan }),
        memoId: data.memo ?? "",
        disposition: data.disposition as MemoDisposition,
        ...(data.recoveryAttempt === undefined ? {} : { recoveryAttemptId: data.recoveryAttempt }),
        ...(data.reason === undefined ? {} : { reason: data.reason }),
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
    if (verb === "bootstrap") {
      return ok(id, bootstrapVerification({
        harnessRoot,
        ...(data.projectDir === undefined ? {} : { projectDir: data.projectDir }),
        ...(data.app === undefined ? {} : { app: data.app }),
        ...(data.force === undefined ? {} : { force: data.force }),
        cwd: context.cwd,
      }));
    }
    if (verb === "doctor") {
      return ok(id, doctorVerification({
        harnessRoot,
        ...(data.projectDir === undefined ? {} : { projectDir: data.projectDir }),
        ...(data.app === undefined ? {} : { app: data.app }),
        ...(data.coveredPaths === undefined ? {} : { coveredPaths: splitCsvPaths(data.coveredPaths) }),
        cwd: context.cwd,
      }));
    }
    if (verb === "journey") {
      let commandResult: JourneyCommandResult | undefined;
      if (data.command !== undefined && data.command.trim() !== "") {
        const prepared = prepareJourneyExecution({
          harnessRoot,
          workflowId: data.workflow ?? "",
          ...(data.plan === undefined ? {} : { planId: data.plan }),
          scenario: data.scenario ?? "",
          command: data.command,
          ...(data.outcome === undefined ? {} : { outcome: data.outcome }),
          ...(data.evidenceDir === undefined ? {} : { evidenceDir: data.evidenceDir }),
        });
        if (prepared.trimmedCommand !== null) {
          if (context.effects.spawn === spawnProcess) {
            try {
              commandResult = await runBoundedJourneyCommand({
                command: prepared.trimmedCommand,
                cwd: context.cwd,
                env: buildHermeticJourneyEnv(process.env),
                signal: context.signal,
                timeoutMs: JOURNEY_COMMAND_TIMEOUT_MS,
              });
            } catch (error) {
              const err = error as { code?: string };
              if (err?.code === "command.cancelled") throw error;
              commandResult = {
                exitCode: null,
                signal: null,
                stdout: "",
                stderr: "",
                errorMessage: error instanceof Error ? error.message : String(error),
              };
            }
          } else {
            const timeoutController = new AbortController();
            let timedOut = false;
            let timer: NodeJS.Timeout | undefined;
            const onCallerAbort = () => {
              if (timer !== undefined) {
                clearTimeout(timer);
                timer = undefined;
              }
              timeoutController.abort(context.signal.reason);
            };
            if (context.signal.aborted) {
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
              });
              commandResult = {
                exitCode: spawned.exitCode,
                signal: spawned.signal,
                stdout: spawned.stdout,
                stderr: spawned.stderr,
                timedOut: timedOut || spawned.timeout !== undefined,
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
      }
      return ok(id, recordVerificationJourney({
        harnessRoot,
        workflowId: data.workflow ?? "",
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
      workflowId: data.workflow ?? "",
      ...(data.plan === undefined ? {} : { planId: data.plan }),
      ...(data.planFile === undefined ? {} : { planFilePath: data.planFile }),
    }));
  } catch (error) {
    return failed(id, error, context, {
      ...(data.workflow === undefined ? {} : { workflow: data.workflow }),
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
      { key: "workflow", flags: "--workflow <id>", required: true, help: "Workflow id owning the verification evidence directory." },
      { key: "plan", flags: "--plan <id>", required: false, help: "Optional; when --plan-file is omitted, reads <harness>/plans/<plan>.md if it exists, otherwise initializes an ad-hoc workspace." },
      { key: "planFile", flags: "--plan-file <abs-path>", required: false, help: "Optional; explicit plan path override. Without it, --plan reads <harness>/plans/<plan>.md when that file exists, otherwise initializes ad-hoc." },
      { key: "goal", flags: "--goal <text>", required: false, help: "Inline Goal Contract; without a plan file the workspace initializes as ad-hoc." },
      { key: "goalFile", flags: "--goal-file <abs-path>", required: false, help: "Goal Contract file; --goal takes precedence when both are given." },
      { key: "prototypeRevision", flags: "--prototype-revision <rev>", required: false, help: "Prototype baseline revision; defaults to ad-hoc when --prototype-file is given without a plan." },
      { key: "prototypeFile", flags: "--prototype-file <abs-path>", required: false, help: "Absolute path to an existing readable prototype baseline file (pointer only, never inlined into blind packets)." },
      { key: "baseSha", flags: "--base-sha <sha>", required: false, help: "Defaults to plan ## Async Verification base_sha, git rev-parse HEAD, or unpinned." },
      { key: "baseStatus", flags: `--base-status <${BASE_STATUSES.join("|")}>`, required: false, help: "Baseline capture status (captured | feature-absent | not-applicable); feature-absent requires --base-reason." },
      { key: "baseReason", flags: "--base-reason <text>", required: false, help: "Required proof when --base-status is feature-absent; optional rationale otherwise." },
      { key: "lang", flags: `--lang <${PROCESS_LANGUAGES.join("|")}>`, required: false, help: "Process language for generated verification artifacts (auto | zh | en)." },
      { key: "harness", flags: "--harness <dir>", required: false, help: "Control harness root directory containing evidence storage." },
    ],
    effects: ["read", "write"],
    description: "Initialize or refresh verification state under <harness>/evidence/<workflow-id>/ (or <harness>/evidence/<workflow-id>/<plan-id>/ when --plan differs from --workflow); loads <harness>/plans/<plan>.md for --plan when --plan-file is omitted and the file exists, otherwise initializes ad-hoc, and soft-lands final/none/unset cadences as ad-hoc.",
  },
  packet: {
    path: ["verify", "packet"],
    options: [
      { key: "workflow", flags: "--workflow <id>", required: true, help: "Workflow id owning the verification evidence directory." },
      { key: "plan", flags: "--plan <id>", required: false, help: "Optional; scopes evidence to <harness>/evidence/<workflow-id>/<plan-id>/ when distinct from --workflow." },
      { key: "cp", flags: "--cp <CPk>", required: true, help: "Verification checkpoint id (for example CP1)." },
      { key: "observation", flags: "--observation <abs-path>", required: false, help: "Observation file for non-visual/ad-hoc verification, or visual with --base-status feature-absent." },
      { key: "observationText", flags: "--observation-text <text>", required: false, help: "Inline observation text alternative to --observation." },
      { key: "baseObservation", flags: "--base-observation <abs-path>", required: false, help: "Baseline observation file for paired visual (sync-checkpoint or async-sidecar) or async-sidecar verification." },
      { key: "cpObservation", flags: "--cp-observation <abs-path>", required: false, help: "Checkpoint observation file for paired visual (sync-checkpoint or async-sidecar) or async-sidecar verification." },
      { key: "baseStatus", flags: `--base-status <${BASE_STATUSES.join("|")}>`, required: false, help: "Baseline capture status (captured | feature-absent | not-applicable); feature-absent requires --base-reason." },
      { key: "baseReason", flags: "--base-reason <text>", required: false, help: "Required proof when --base-status is feature-absent; optional rationale otherwise." },
      { key: "inSlice", flags: "--in-slice <text>", required: false, help: "Auto-extracted from the matching CP line in the plan when omitted." },
      { key: "deferred", flags: "--deferred <text>", required: false, help: "Auto-extracted from the matching CP line in the plan when omitted." },
      { key: "attemptId", flags: "--attempt-id <id>", required: false, help: "Optional explicit attempt id for the generated blind packet." },
      { key: "goal", flags: "--goal <text>", required: false, help: "Goal Contract for a lazy-init ad-hoc workspace when no plan exists." },
      { key: "goalFile", flags: "--goal-file <abs-path>", required: false, help: "Goal Contract file for a lazy-init ad-hoc workspace; --goal takes precedence." },
      { key: "prototypeRevision", flags: "--prototype-revision <rev>", required: false, help: "Prototype baseline revision for packet/lazy-init; defaults to ad-hoc when --prototype-file is given without a plan." },
      { key: "prototypeFile", flags: "--prototype-file <abs-path>", required: false, help: "Absolute path to an existing readable prototype baseline file (pointer only, never inlined into blind packets)." },
      { key: "lang", flags: `--lang <${PROCESS_LANGUAGES.join("|")}>`, required: false, help: "Process language for generated verification artifacts (auto | zh | en)." },
      { key: "harness", flags: "--harness <dir>", required: false, help: "Control harness root directory containing evidence storage." },
    ],
    effects: ["read", "write"],
    description: "Build an isolated blind verification packet containing only the Goal Contract and observations, returning soft-lint warnings on borderline markers.",
  },
  record: {
    path: ["verify", "record"],
    options: [
      { key: "workflow", flags: "--workflow <id>", required: true, help: "Workflow id owning the verification evidence directory." },
      { key: "plan", flags: "--plan <id>", required: false, help: "Optional; scopes evidence to <harness>/evidence/<workflow-id>/<plan-id>/ when distinct from --workflow." },
      { key: "cp", flags: "--cp <CPk>", required: true, help: "Verification checkpoint id (for example CP1)." },
      { key: "cpSha", flags: "--cp-sha <sha>", required: false, help: "Defaults to git rev-parse HEAD or unpinned." },
      { key: "verdict", flags: `--verdict <${VERIFICATION_VERDICTS.join("|")}>`, required: true, help: "Use prototype-drift for pre-implementation prototype baseline issues instead of impl-drift." },
      { key: "report", flags: "--report <abs-path>", required: false, help: "Optional report file path; inline --summary can be used instead." },
      { key: "summary", flags: "--summary <text>", required: false, help: "Short attempt summary rendered in digest.md." },
      { key: "packet", flags: "--packet <abs-path>", required: false, help: "Path to the blind verification packet inside the evidence packets directory." },
      { key: "goal", flags: "--goal <text>", required: false, help: "Goal Contract for a lazy-init ad-hoc workspace when no plan exists." },
      { key: "goalFile", flags: "--goal-file <abs-path>", required: false, help: "Goal Contract file for a lazy-init ad-hoc workspace; --goal takes precedence." },
      { key: "prototypeRevision", flags: "--prototype-revision <rev>", required: false, help: "Prototype baseline revision for lazy-init or conflict checking; defaults to ad-hoc when --prototype-file is given without a plan." },
      { key: "prototypeFile", flags: "--prototype-file <abs-path>", required: false, help: "Absolute path to an existing readable prototype baseline file (pointer only, never inlined into blind packets)." },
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
      { key: "workflow", flags: "--workflow <id>", required: true, help: "Workflow id owning the verification evidence directory." },
      { key: "plan", flags: "--plan <id>", required: false, help: "Optional; scopes evidence to <harness>/evidence/<workflow-id>/<plan-id>/ when distinct from --workflow." },
      { key: "memo", flags: "--memo <memo-id>", required: true, help: "Open Steering Memo id to resolve." },
      { key: "disposition", flags: "--disposition <fixed-and-reverified|plan-reopened|owner-waived>", required: true, help: "Resolution disposition (fixed-and-reverified | plan-reopened | owner-waived)." },
      { key: "recoveryAttempt", flags: "--recovery-attempt <attempt-id>", required: false, help: "Optional for fixed-and-reverified; auto-binds latest post-failure on-track attempt for the same CP when omitted." },
      { key: "reason", flags: "--reason <text>", required: false, help: "Recommended rationale for plan-reopened/owner-waived, or fallback note when fixed-and-reverified has no post-failure on-track attempt." },
      { key: "lang", flags: `--lang <${PROCESS_LANGUAGES.join("|")}>`, required: false, help: "Process language for generated verification artifacts (auto | zh | en)." },
      { key: "harness", flags: "--harness <dir>", required: false, help: "Control harness root directory containing evidence storage." },
    ],
    effects: ["read", "write"],
    description: "Resolve an open Steering Memo with auto-bound or explicit recovery proof, or rationale, while keeping failing attempts immutable.",
  },
  status: {
    path: ["verify", "status"],
    options: [
      { key: "workflow", flags: "--workflow <id>", required: true, help: "Workflow id owning the verification evidence directory." },
      { key: "plan", flags: "--plan <id>", required: false, help: "Optional; scopes evidence to <harness>/evidence/<workflow-id>/<plan-id>/ when distinct from --workflow." },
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
      { key: "harness", flags: "--harness <dir>", required: false, help: "Control harness root directory." },
    ],
    effects: ["read"],
    description: "Run a read-only health check on .agents/skills/verify-<app>/ validating structure, sync_commit drift, and hermetic isolation cues.",
  },
  journey: {
    path: ["verify", "journey"],
    options: [
      { key: "workflow", flags: "--workflow <id>", required: true, help: "Workflow id owning the verification evidence directory." },
      { key: "plan", flags: "--plan <id>", required: false, help: "Optional; scopes evidence to <harness>/evidence/<workflow-id>/<plan-id>/ when distinct from --workflow." },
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
