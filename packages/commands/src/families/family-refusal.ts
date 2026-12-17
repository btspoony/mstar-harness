/**
 * family-refusal.ts — the shared reader from a thrown engine error to the
 * structured refusal facts a family wrapper must preserve.
 *
 * Each family keeps its own envelope construction (its command id, its routing
 * facts, its untyped-failure outcome). What is NOT family-specific is the facts
 * an engine-authored error carries: its `code`, its `details` record and its
 * `recovery` line. Re-simplifying any of them to a message-only wrapper is the
 * defect this module prevents, by giving every family the same reader.
 *
 * This is a reader, not a second refusal contract: it builds no envelope and
 * invents no fact. Absent facts come back `undefined` and the caller decides
 * the fallback.
 *
 * see docs/specs/architecture/refusal-recovery.md
 */

import { classifyUnexpectedCommandError } from "@mstar-harness/engine/kernel";
import type { CommandEnvelope, InvocationContext } from "../types.js";

export type EngineErrorFacts = Readonly<{
  code: string | undefined;
  details: Record<string, unknown> | undefined;
}>;

/**
 * The facts one thrown value carries: a typed engine error's `code` and
 * optional `details` record.
 * see docs/specs/architecture/refusal-recovery.md
 */
export function engineErrorFacts(error: unknown): EngineErrorFacts {
  const record: Record<string, unknown> | undefined =
    error !== null && typeof error === "object" ? (error as Record<string, unknown>) : undefined;
  const rawCode = record === undefined ? undefined : record.code;
  const rawDetails = record === undefined ? undefined : record.details;
  const code = typeof rawCode === "string" ? rawCode : undefined;
  const details =
    rawDetails !== null && typeof rawDetails === "object" && !Array.isArray(rawDetails)
      ? (rawDetails as Record<string, unknown>)
      : undefined;
  return { code, details };
}

/**
 * The envelope for a thrown value that carries no string `code`. The family
 * catch runs before `runAdmitted`, so it owns the classifier's contract: the
 * five failure facts, `command.internal` normally, and `command.cancelled` when
 * the invocation's signal is aborted. A signal alone does not place the write
 * boundary, so the carried state (or its own "unknown" default) is read without
 * the abort flag's "none".
 * see packages/commands/src/definitions.ts (runAdmitted catch)
 */
export function unexpectedThrowFailure(id: string, error: unknown, context: InvocationContext): CommandEnvelope<never> {
  const cancelled = context.signal?.aborted === true;
  const facts = classifyUnexpectedCommandError({ command: id, error, aborted: cancelled });
  const commitState = cancelled ? classifyUnexpectedCommandError({ command: id, error }).commitState : facts.commitState;
  return {
    version: 1, command: id, status: "error",
    code: cancelled ? "command.cancelled" : "command.internal", exitCode: 1,
    message: cancelled ? "cancelled" : error instanceof Error ? error.message : String(error),
    ...facts,
    commitState,
  };
}
