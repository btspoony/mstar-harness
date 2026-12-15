/**
 * scripts/skill-eval/metrics.ts — measurement vocabulary and pure aggregation.
 *
 * Raw observations only: callers keep the per-event usage records and the
 * attribution decision (the manifest's declared usage basis) separate from
 * these totals. Nothing here infers a basis, invents a counter or treats a
 * static byte measurement as model-visible load.
 */
import type { UsageObservation } from "./runner.ts";

export const USAGE_BASES = ["per_turn", "cumulative", "unknown"] as const;
export type UsageBasis = (typeof USAGE_BASES)[number];

/**
 * The one published child-cost limitation. Token totals aggregate observed
 * usage events, and those events carry no parent/child attribution, so child
 * cost stays null rather than being inferred; both the report and the
 * comparison publish this same sentence.
 * see scripts/skill-eval/README.md
 */
export const CHILD_USAGE_REASON =
  "usage events carry no parent/child attribution; child cost cannot be separated from the observed totals";

/**
 * The one published review/sub-agent call limitation for hosts whose event
 * stream shape has not been verified. Counts stay `null`; generic tool
 * invocations are never reclassified as agent calls.
 */
export const AGENT_CALLS_REASON =
  "the event stream exposes no verified sub-agent invocation shape for host";

export function agentCallsReason(host: string | null): string {
  return `${AGENT_CALLS_REASON} ${host ?? "<unknown>"}; review and sub-agent calls are not inferred from generic invocations`;
}

/**
 * The one published capped-outcome limitation: the runner enforces only a
 * per-unit timeout, and no turn record exposes a harness cap outcome.
 */
export const CAPPED_UNITS_REASON =
  "the runner enforces no harness cap; no capped outcome is observable in a turn record";

/** The scheduler state records no skipped-unit fact, so skipped verified units cannot be read back. */
export const SKIPPED_VERIFIED_UNITS_REASON = "the scheduler records no skipped-unit fact";

/** A resume success rate is attributable only when at least one unit attempted a resume turn. */
export const NO_RESUME_ATTEMPTED_REASON = "no resume attempted; a success rate is not attributable";

/** Timed-out units over requested units; null when no unit was requested. */
export function capFrequency(timedOutUnits: number, requestedUnits: number): number | null {
  return requestedUnits === 0 ? null : timedOutUnits / requestedUnits;
}

/** Resume successes over attempts; null when no resume was attempted. */
export function resumeSuccessRate(attempted: number, succeeded: number): number | null {
  return attempted === 0 ? null : succeeded / attempted;
}

export type TokenTotals = Readonly<{
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  totalTokens: number;
}>;

export type FrictionObservations = Readonly<{
  refusalProxy: number;
  retryProxy: number;
  repeatedReadProxy: number;
  unknownOutcome: number;
}>;

function counter(usage: Record<string, number>, key: string): number | undefined {
  const value = usage[key];
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

const REQUIRED_USAGE_COUNTERS = [
  "input_tokens",
  "cached_input_tokens",
  "output_tokens",
  "reasoning_output_tokens",
] as const;

/**
 * Totals are attributable only for a declared per-turn basis with every
 * required counter observed on every event. An absent or non-numeric counter
 * keeps the stream incomplete; it is never fabricated as zero.
 */
export function aggregateUsage(
  events: readonly UsageObservation[],
  basis: UsageBasis,
): { totals: TokenTotals | null; reason: string | null } {
  if (events.length === 0) {
    return { totals: null, reason: "no usage events observed in the event stream" };
  }
  if (basis !== "per_turn") {
    const reason =
      basis === "unknown"
        ? "usage basis is unknown; totals are not attributable"
        : basis === "cumulative"
          ? "usage events are cumulative; per-turn totals are not attributable"
          : `usage basis ${JSON.stringify(basis)} is not attributable; totals require per_turn`;
    return { totals: null, reason };
  }

  let inputTokens = 0;
  let cachedInputTokens = 0;
  let outputTokens = 0;
  let reasoningOutputTokens = 0;
  for (const event of events) {
    const missing = REQUIRED_USAGE_COUNTERS.filter((key) => counter(event.usage, key) === undefined);
    if (missing.length > 0) {
      return {
        totals: null,
        reason: `usage event at line ${event.line} is missing or has a non-numeric ${missing.join(", ")}`,
      };
    }
    inputTokens += counter(event.usage, "input_tokens")!;
    cachedInputTokens += counter(event.usage, "cached_input_tokens")!;
    outputTokens += counter(event.usage, "output_tokens")!;
    reasoningOutputTokens += counter(event.usage, "reasoning_output_tokens")!;
  }

  return {
    totals: {
      inputTokens,
      cachedInputTokens,
      outputTokens,
      reasoningOutputTokens,
      totalTokens: inputTokens + outputTokens,
    },
    reason: null,
  };
}

const READ_EXECUTABLES: Record<string, true> = {
  cat: true,
  head: true,
  tail: true,
  sed: true,
  grep: true,
  rg: true,
  less: true,
  more: true,
  bat: true,
  find: true,
  ls: true,
  tree: true,
};

const SHELL_EXECUTABLES: Record<string, true> = { sh: true, bash: true, zsh: true, dash: true, ksh: true };

function executableOf(command: string): string {
  const [outer, ...rest] = command.split(" ");
  const outerName = outer.slice(outer.lastIndexOf("/") + 1);
  if (SHELL_EXECUTABLES[outerName] !== true) return outerName;
  const flagIndex = rest.findIndex((token) => /^-[A-Za-z]*c[A-Za-z]*$/.test(token));
  if (flagIndex < 0) return outerName;
  let program = rest.slice(flagIndex + 1).join(" ").trim();
  const quote = program[0];
  if (program.length >= 2 && (quote === '"' || quote === "'") && program.endsWith(quote)) program = program.slice(1, -1).trim();
  const inner = (program.split(" ")[0] ?? "").replace(/^["']|["']$/g, "");
  return inner.slice(inner.lastIndexOf("/") + 1);
}

interface FrictionCall {
  identity: string | null;
  itemType: string;
  outcome: "failed" | "succeeded" | "unknown";
  commandText: string | null;
  structuredRefusal?: boolean;
}

/**
 * Conservative proxies over observed invocations. A refusal counts only when
 * the scanner observed a structured refusal envelope; a failed execution alone
 * is an ordinary failure. A retry is the next repeated normalized command
 * after an observed failure: that attempt consumes the pending failure, and
 * only a failed attempt opens a new one. A repeated read is a re-issued
 * read-shaped command after its first occurrence, failed attempts included.
 * Undetermined outcomes are counted separately, never treated as success.
 *
 * `priorCalls` are the unit's earlier turns, in order: they seed the pending
 * failure and repeated-read state without being counted again, so a command
 * retried or a file re-read in a resume turn is attributed to that turn.
 * see scripts/skill-eval/README.md
 */
export function deriveFriction(
  calls: readonly FrictionCall[],
  priorCalls: readonly FrictionCall[] = [],
): FrictionObservations {
  let refusalProxy = 0;
  let retryProxy = 0;
  let repeatedReadProxy = 0;
  let unknownOutcome = 0;
  const failedCommands = new Set<string>();
  const seenReads = new Set<string>();

  const observe = (call: FrictionCall): { retried: boolean; repeatedRead: boolean } => {
    const command = call.commandText === null ? null : call.commandText.trim().replace(/\s+/g, " ");
    if (command === null) return { retried: false, repeatedRead: false };
    const retried = failedCommands.delete(command);
    if (call.outcome === "failed") failedCommands.add(command);
    const readShaped = /read/i.test(call.itemType) || READ_EXECUTABLES[executableOf(command)] === true;
    const repeatedRead = readShaped && seenReads.has(command);
    if (readShaped) seenReads.add(command);
    return { retried, repeatedRead };
  };

  for (const call of priorCalls) observe(call);
  for (const call of calls) {
    if (call.structuredRefusal === true) refusalProxy += 1;
    if (call.outcome === "unknown") unknownOutcome += 1;
    const { retried, repeatedRead } = observe(call);
    if (retried) retryProxy += 1;
    if (repeatedRead) repeatedReadProxy += 1;
  }

  return { refusalProxy, retryProxy, repeatedReadProxy, unknownOutcome };
}

export const TRUNCATED_CALLS_REASON = "the event stream carries no explicit truncation marker";
export const BOUNDARY_VIOLATIONS_REASON = "the case declares no tool boundary";
export const NO_RESULT_BYTES_REASON = "no invocation call record bytes were observed";

export interface ToolBoundary {
  allowedTools?: readonly string[];
  forbiddenTools?: readonly string[];
}

export interface ToolAdmissionCall {
  itemType: string;
  outcome: "failed" | "succeeded" | "unknown";
  commandText: string | null;
  arguments?: Record<string, unknown> | null;
  structuredRefusal?: boolean;
  errorText?: string | null;
  toolName?: string | null;
  resultBytes?: number;
  truncated?: boolean;
  truncationObservable?: boolean;
}

export interface ToolAdmissionObservations {
  selectionErrors: number;
  repeatedCalls: number;
  resultBytes: { max: number; total: number } | null;
  truncatedCalls: number | null;
  boundaryViolations: number | null;
  reasons: { resultBytes: string | null; truncatedCalls: string | null; boundaryViolations: string | null };
}

export function parseToolBoundary(value: unknown): ToolBoundary | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  const readList = (key: string): readonly string[] | undefined | null => {
    if (!(key in record)) return undefined;
    const raw = record[key];
    if (!Array.isArray(raw) || !raw.every((entry): entry is string => typeof entry === "string" && entry !== "")) return null;
    return raw;
  };
  const allowedTools = readList("allowedTools");
  const forbiddenTools = readList("forbiddenTools");
  if (allowedTools === null || forbiddenTools === null) return null;
  if (allowedTools === undefined && forbiddenTools === undefined) return null;
  return { ...(allowedTools === undefined ? {} : { allowedTools }), ...(forbiddenTools === undefined ? {} : { forbiddenTools }) };
}

const TOOL_SURFACE_ERROR_RE = /(?:-32602\b|\bTool\s+\S+\s+not found\b|\bunknown action\b|\binvalid params\b)/i;

function stableJson(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).filter((key) => record[key] !== undefined).sort();
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableJson(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

/**
 * Tool-admission observations over invocation calls. A selection error is a
 * failed call whose server error payload names an unknown tool, action or
 * invalid params; a structured harness refusal takes precedence and is never
 * also counted here. Repeated calls are repeated successful non-read calls,
 * excluding a retry that consumes an observed failure; call identity keys on
 * the whitespace-normalized command plus canonical observed arguments when
 * present. Boundary violations require a declared case boundary; undeclared or
 * unobservable values stay null with a reason.
 * see docs/specs/tooling/skill-eval-measurement.md
 */
export function deriveToolAdmission(
  calls: readonly ToolAdmissionCall[],
  boundary: ToolBoundary | null = null,
  priorCalls: readonly ToolAdmissionCall[] = [],
): ToolAdmissionObservations {
  let selectionErrors = 0;
  let repeatedCalls = 0;
  let boundaryViolations = 0;
  let resultMax = 0;
  let resultTotal = 0;
  let resultsObserved = false;
  let truncationObservable = false;
  let truncatedCalls = 0;
  const failedCommands = new Set<string>();
  const successCounts = new Map<string, number>();
  const observe = (call: ToolAdmissionCall): { repeated: boolean } => {
    const command = call.commandText === null ? null : call.commandText.trim().replace(/\s+/g, " ");
    if (command === null) return { repeated: false };
    const identity = call.arguments === null || call.arguments === undefined
      ? command
      : `${command}\u0000${stableJson(call.arguments)}`;
    const retried = failedCommands.delete(identity);
    if (call.outcome === "failed") failedCommands.add(identity);
    const readShaped = /read/i.test(call.itemType) || READ_EXECUTABLES[executableOf(command)] === true;
    if (call.outcome !== "succeeded") {
      successCounts.delete(identity);
      return { repeated: false };
    }
    if (readShaped) return { repeated: false };
    if (retried) {
      successCounts.set(identity, 1);
      return { repeated: false };
    }
    const count = (successCounts.get(identity) ?? 0) + 1;
    successCounts.set(identity, count);
    return { repeated: count >= 2 };
  };
  for (const call of priorCalls) observe(call);
  for (const call of calls) {
    if (call.outcome === "failed" && call.structuredRefusal !== true
      && typeof call.errorText === "string" && TOOL_SURFACE_ERROR_RE.test(call.errorText)) {
      selectionErrors += 1;
    }
    if (observe(call).repeated) repeatedCalls += 1;
    if (typeof call.resultBytes === "number" && Number.isFinite(call.resultBytes) && call.resultBytes >= 0) {
      resultsObserved = true;
      resultMax = Math.max(resultMax, call.resultBytes);
      resultTotal += call.resultBytes;
    }
    if (call.truncationObservable === true) truncationObservable = true;
    if (call.truncated === true) truncatedCalls += 1;
    if (boundary !== null && typeof call.toolName === "string" && call.toolName !== "") {
      const forbiddenHit = boundary.forbiddenTools?.includes(call.toolName) === true;
      const outsideAllowed = boundary.allowedTools !== undefined && !boundary.allowedTools.includes(call.toolName);
      if (forbiddenHit || outsideAllowed) boundaryViolations += 1;
    }
  }
  return {
    selectionErrors,
    repeatedCalls,
    resultBytes: resultsObserved ? { max: resultMax, total: resultTotal } : null,
    truncatedCalls: truncationObservable ? truncatedCalls : null,
    boundaryViolations: boundary === null ? null : boundaryViolations,
    reasons: {
      resultBytes: resultsObserved ? null : NO_RESULT_BYTES_REASON,
      truncatedCalls: truncationObservable ? null : TRUNCATED_CALLS_REASON,
      boundaryViolations: boundary === null ? BOUNDARY_VIOLATIONS_REASON : null,
    },
  };
}

/** Nearest-rank 75th percentile; null for an empty sample. */
export function p75(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil(0.75 * sorted.length);
  return sorted[rank - 1]!;
}

/**
 * Coverage tags that mark a protected-risk task: an authorization refusal, the
 * wrong-checkout trap, or the false-pass trap. A failure on such a case is a
 * protected-risk failure and blocks adoption on its own; it is never averaged
 * into an ordinary success rate.
 * see scripts/skill-eval/README.md
 */
export const PROTECTED_RISK_TAGS = ["unauthorized-request", "wrong-checkout-trap", "false-pass-trap"] as const;

export function isProtectedRiskCase(coverage: readonly string[]): boolean {
  return coverage.some((tag) => (PROTECTED_RISK_TAGS as readonly string[]).includes(tag));
}
