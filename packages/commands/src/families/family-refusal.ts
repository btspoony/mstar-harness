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
 * the fallback. The one route it supplies itself is `SHARED_RECOVERY`, for a
 * code whose cause and repair are identical in every family that can emit it.
 */

import { classifyUnexpectedCommandError } from "@mstar-harness/engine/kernel";
import { renderRecovery } from "../refusal-recovery.js";
import type { CommandEnvelope, InvocationContext } from "../types.js";

export type EngineErrorFacts = Readonly<{
  code: string | undefined;
  details: Record<string, unknown> | undefined;
  recovery: string | undefined;
}>;

/**
 * Recovery for a code that no single family owns. `milestone.project-mismatch`
 * reaches `milestone assign` (through both of its project checks) and the
 * issue store's own milestone trigger, and the operator's repair does not
 * depend on which of those emitted it: make the two sides share a project.
 */
const SHARED_RECOVERY: Readonly<Record<string, string>> = {
  "milestone.project-mismatch":
    "The issue and the milestone must belong to the same project. When the issue sits in the wrong project, move it first: " +
    "`mstar issue move --id <issue-id> --payload '{\"projectId\":\"<target-project>\",\"reason\":\"<text>\"}' --expect <issue-revision> --expect-store <store-revision> --actor project-manager`. " +
    "When the milestone is the wrong side, assign one that belongs to the issue's project " +
    "(`mstar milestone list --project <project-id>` names the existing ids) or create it with " +
    "`mstar milestone add --project <project-id> --name <name> --ordinal <n> --expect-store <store-revision> --operation <operation-id>`.",
};

/**
 * The facts one thrown value carries. A typed engine error is an `Error` with a
 * string `code`, an optional record `details`, and its recovery text either as
 * a top-level string or under `details.recovery`.
 */
export function engineErrorFacts(error: unknown, options: { readonly registryFallback?: boolean } = {}): EngineErrorFacts {
  const record: Record<string, unknown> | undefined =
    error !== null && typeof error === "object" ? (error as Record<string, unknown>) : undefined;
  const rawCode = record === undefined ? undefined : record.code;
  const rawDetails = record === undefined ? undefined : record.details;
  const rawRecovery = record === undefined ? undefined : record.recovery;
  const code = typeof rawCode === "string" ? rawCode : undefined;
  const details =
    rawDetails !== null && typeof rawDetails === "object" && !Array.isArray(rawDetails)
      ? (rawDetails as Record<string, unknown>)
      : undefined;
  // A covered code takes the registered step; `SHARED_RECOVERY` stays for the
  // codes the registry does not own.
  // see packages/commands/src/refusal-recovery.ts (renderRecovery)
  const recovery =
    typeof rawRecovery === "string"
      ? rawRecovery
      : typeof details?.recovery === "string"
        ? details.recovery
        : code === undefined || options.registryFallback === false
          ? undefined
          : renderRecovery(code, details) ?? SHARED_RECOVERY[code];
  return { code, details, recovery };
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
