/**
 * The no-code unexpected-failure taxonomy.
 *
 * A thrown value without a string `code` is not an expected domain refusal, so
 * it must still name a stable category, cause, commit boundary, retry verdict
 * and diagnostic identity instead of collapsing to a message. Facts the thrown
 * value already carries (directly or under `details`) win when valid; the
 * commit-state vocabulary is the `RecoveryDetails` one.
 *
 * see docs/adr/implemented/architecture/2026-12-06-zero-ceremony-intent-kernel.md
 */
import { randomUUID } from "node:crypto";
import type { RecoveryDetails } from "./recovery-intent.js";

/** The stable failure categories an agent chooses its next action from. */
export type CommandErrorCategory = "input" | "authorization" | "state" | "conflict" | "unavailable" | "internal";

/** The known commit boundary of a failure, aliasing the recovery sidecar's union. */
export type CommandCommitState = RecoveryDetails["commitState"];

/** The five facts every no-code unexpected command failure reports. */
export type CommandFailureFacts = Readonly<{
  category: CommandErrorCategory;
  cause: string;
  commitState: CommandCommitState;
  retryable: boolean;
  diagnosticId: string;
}>;

const CATEGORIES: readonly CommandErrorCategory[] = [
  "input",
  "authorization",
  "state",
  "conflict",
  "unavailable",
  "internal",
];

const COMMIT_STATES: readonly CommandCommitState[] = ["none", "committed", "partial", "unknown"];

function factSources(error: unknown): readonly Record<string, unknown>[] {
  if (typeof error !== "object" || error === null) return [];
  const thrown = error as Record<string, unknown>;
  const details = thrown.details;
  return typeof details === "object" && details !== null ? [thrown, details as Record<string, unknown>] : [thrown];
}

function firstValid<T>(sources: readonly Record<string, unknown>[], read: (source: Record<string, unknown>) => T | undefined): T | undefined {
  for (const source of sources) {
    const value = read(source);
    if (value !== undefined) return value;
  }
  return undefined;
}

/** Classify a no-code unexpected handler failure, minting a diagnostic id when none was carried. */
export function classifyUnexpectedCommandError(input: {
  command: string;
  error: unknown;
  aborted?: boolean;
}): CommandFailureFacts {
  const sources = factSources(input.error);
  const aborted = input.aborted === true;
  return {
    category: firstValid(sources, (source) => CATEGORIES.find((entry) => entry === source.category)) ?? (aborted ? "state" : "internal"),
    cause:
      firstValid(sources, (source) => (typeof source.cause === "string" ? source.cause : undefined)) ??
      (aborted ? "command.cancelled" : "command.internal"),
    commitState: firstValid(sources, (source) => COMMIT_STATES.find((entry) => entry === source.commitState)) ?? (aborted ? "none" : "unknown"),
    retryable: firstValid(sources, (source) => (typeof source.retryable === "boolean" ? source.retryable : undefined)) ?? false,
    diagnosticId:
      firstValid(sources, (source) => (typeof source.diagnosticId === "string" && source.diagnosticId.length > 0 ? source.diagnosticId : undefined)) ??
      randomUUID(),
  };
}
