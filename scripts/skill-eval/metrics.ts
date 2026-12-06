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

export type TokenTotals = Readonly<{
  inputTokens: number;
  /** Subset of `inputTokens`; reported separately, never added again. */
  cachedInputTokens: number;
  outputTokens: number;
  /** Subset of `outputTokens`; reported separately, never added again. */
  reasoningOutputTokens: number;
  /** `inputTokens + outputTokens` (the cached/reasoning subsets excluded). */
  totalTokens: number;
}>;

export type FrictionObservations = Readonly<{
  refusalProxy: number;
  retryProxy: number;
  repeatedReadProxy: number;
  unknownOutcome: number;
}>;

/** Numeric usage counter, or undefined when absent or not a finite number. */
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

/**
 * First-word executable of a command, unwrapping the documented
 * `sh -c/-lc "<program>"` shell form. Only the classifier looks inside; the
 * full normalized command stays the repetition identity.
 */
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

/**
 * Conservative proxies over observed invocations. A refusal counts only when
 * the scanner observed a structured refusal envelope; a failed execution alone
 * is an ordinary failure. A retry is the next repeated normalized command
 * after an observed failure: that attempt consumes the pending failure, and
 * only a failed attempt opens a new one. A repeated read is a re-issued
 * read-shaped command after its first occurrence, failed attempts included.
 * Undetermined outcomes are counted separately, never treated as success.
 */
export function deriveFriction(
  calls: readonly {
    identity: string | null;
    itemType: string;
    outcome: "failed" | "succeeded" | "unknown";
    commandText: string | null;
    /** Scanner-observed structured refusal envelope for this call. */
    structuredRefusal?: boolean;
  }[],
): FrictionObservations {
  let refusalProxy = 0;
  let retryProxy = 0;
  let repeatedReadProxy = 0;
  let unknownOutcome = 0;
  const failedCommands = new Set<string>();
  const seenReads = new Set<string>();

  for (const call of calls) {
    if (call.structuredRefusal === true) refusalProxy += 1;
    if (call.outcome === "unknown") unknownOutcome += 1;
    const command = call.commandText === null ? null : call.commandText.trim().replace(/\s+/g, " ");
    if (command === null) continue;

    if (failedCommands.delete(command)) retryProxy += 1;
    if (call.outcome === "failed") failedCommands.add(command);

    const executable = executableOf(command);
    if (/read/i.test(call.itemType) || READ_EXECUTABLES[executable] === true) {
      if (seenReads.has(command)) repeatedReadProxy += 1;
      else seenReads.add(command);
    }
  }

  return { refusalProxy, retryProxy, repeatedReadProxy, unknownOutcome };
}

/** Nearest-rank 75th percentile; null for an empty sample. */
export function p75(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil(0.75 * sorted.length);
  return sorted[rank - 1]!;
}
