import { randomUUID } from "node:crypto";
import { mutateExecutionPlan } from "@mstar-harness/engine/application";
import { findingsCleanupGate } from "@mstar-harness/engine/collaboration";
import { resolveProcessHarnessDir, TERMINAL_DISPOSITIONS, issuePayloadSchema } from "@mstar-harness/engine/kernel";
import type { ExecutionIdentity, ExecutionToken, PlanCoordinationOperation } from "@mstar-harness/engine/kernel";
import { bindExecutionSession, createFsStore, readExecutionAuthority, decodeExecutionSessionRef, executionContextFor, readExecutionPlan, readExecutionPlanAdmission, resumeExecutionSession, setArtifactStore } from "@mstar-harness/engine/workflow";
import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { refusalEnvelope } from "../envelope.js";
import { commandEnvelopeSchema } from "../envelope.js";
import { IDENTITY_SUPPLIES, SESSION_REF_SUPPLIES, TOKEN_SUPPLIES, withLeafSeat } from "../identity-supplies.js";
import { actsThroughBinding } from "../coordinator-seat.js";
import { closedReplacementFacts, replacementRegistrationArgv, type ReplacementFacts } from "../replacement-registration.js";
import { engineErrorFacts, unexpectedThrowFailure } from "./family-refusal.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";
import { bindArgv, issueCloseArgvs, recoverArgv, scopedNext, statusRead, type NavigationScope } from "./navigation.js";

const progressPayloadSchema = z.record(z.string(), z.unknown());
/**
 * One `plan issue-add` entry is a plan-scoped capture: the published item shape
 * is the repository-scoped `CaptureInput` registry. Every field, its enum values
 * and its requiredness come from the registry — never a second copy here.
 *
 * see packages/engine/src/kernel/contracts.ts
 */
const entriesPayloadSchema = z.array(issuePayloadSchema("CaptureInput"));
const evidencePayloadSchema = z.record(z.string(), z.unknown());
const inputSchema = z.object({
  sessionRef: z.string().min(1).optional(),
  resumeRef: z.string().min(1).optional(),
  workflow: z.string().min(1).optional(),
  plan: z.string().min(1).optional(),
  file: z.string().min(1).optional(),
  harness: z.string().optional(),
  expect: z.union([z.string().min(1), z.number().int().nonnegative()]).optional(),
  operation: z.string().min(1).optional(),
  reason: z.string().min(1).optional(),
  worktreePath: z.string().min(1).optional(),
  workingBranch: z.string().min(1).optional(),
  findingsCleanup: z.enum(["zero-residual", "allow-residual"]).optional(),
  protectWorktreePath: z.string().min(1).optional().describe("Add one absolute worktree path to this row's metadata.cleanup_protective_worktree_paths keep-claim; this is its own prepare call, and it never travels with the configuration members."),
  unprotectWorktreePath: z.string().min(1).optional().describe("Remove one absolute worktree path from this row's metadata.cleanup_protective_worktree_paths keep-claim, releasing the cleanup retention it causes; this is its own prepare call, and it never travels with the configuration members."),
  progress: progressPayloadSchema.optional(),
  entries: entriesPayloadSchema.optional(),
  issue: z.string().min(1).optional(),
  disposition: z.enum(TERMINAL_DISPOSITIONS).optional(),
  evidence: evidencePayloadSchema.optional(),
  deliveryBaseSha: z.string().min(1).optional(),
  deliveryResultSha: z.string().min(1).optional(),
  deliveryLayerRef: z.string().min(1).optional(),
  expectIssue: z.number().int().nonnegative().optional(),
});
type PlanInput = z.infer<typeof inputSchema>;


class PlanInputError extends Error {}

// The row statuses a plan admits are the engine's own progress set.
// see packages/engine/src/domains/workflow/coordination-transitions.ts
function rowNext(workflowId: string, planId: string, status: unknown, delivery: boolean): string[][] | undefined {
  const address = ["mstar", "plan"];
  switch (status) {
    case "InReview":
      // The integration route's completion also states the performed serial merge and its layer ref.
      // see packages/engine/src/application/execution-coordination.ts (captureCompletionWitnesses)
      return [[...address, "done", "--workflow", workflowId, "--plan", planId, "--file", "<absolute-evidence.json>",
        ...(delivery ? ["--delivery-base-sha", "<delivery-base-sha>", "--delivery-result-sha", "<delivery-result-sha>", "--delivery-layer-ref", "<delivery-layer-ref>"] : [])]];
    case "Done":
      return undefined;
    default:
      return [[...address, "progress", "--workflow", workflowId, "--plan", planId, "--progress", "<json-progress-object>"]];
  }
}

function showNext(workflowId: unknown): string[][] {
  const workflow = typeof workflowId === "string" && workflowId !== "" ? workflowId : "<workflow-id>";
  return [["mstar", "plan", "status", "--workflow", workflow, "--plan", "<plan-id>"]];
}

/** `delivery` is the route a receipt-less plan.complete refusal could not read itself;
 * `workflowId` is the workflow this call resolved from its reference, its minted
 * identity or --workflow, so a continuation never has to re-derive it.
 * see packages/engine/src/application/execution-coordination.ts (deliveryRouteOf) */
type Call = { context: InvocationContext; input: PlanInput; delivery?: boolean; workflowId?: string };

/** The invocation facts every continuation is scoped with; see packages/commands/src/families/navigation.ts (NavigationScope). */
function scopeOf(call: Call): NavigationScope {
  return {
    cwd: call.context.cwd,
    sessionId: call.context.sessionId,
    sessionIdSource: call.context.sessionIdSource,
    harness: call.input.harness,
  };
}

// see packages/engine/src/domains/workflow/coordination-transitions.ts (PROGRESS_TRANSITIONS: the receipt's own row decides the verb)
function planOkNext(id: string, data: unknown, call: Call): string[][] | undefined {
  const view = (data as { data?: { workflowId?: unknown; workflow?: { id?: unknown }; plan?: { id?: unknown; status?: unknown }; deliveryRoute?: unknown } } | null)?.data;
  if (view === undefined) return undefined;
  const scope = scopeOf(call);
  if (id === "workflow.resume.bind") return scopedNext(showNext(view.workflowId), scope);
  const workflowId = typeof view.workflow?.id === "string" ? view.workflow.id : "<workflow-id>";
  const planId = typeof view.plan?.id === "string" ? view.plan.id : "<plan-id>";
  return scopedNext(rowNext(workflowId, planId, view.plan?.status, view.deliveryRoute === "integration"), scope);
}

/**
 * The route a `plan done` reaches, read from the authority when the refusal
 * carried no receipt: on the integration route the performed merge must be
 * restated by any retry, and the caller's own request is not the authority.
 * see packages/engine/src/application/execution-coordination.ts (deliveryRouteOf)
 */
async function completionIsDeliveryRoute(call: Call): Promise<boolean> {
  const root = resolveProcessHarnessDir(call.context.cwd, call.input.harness);
  const workflowId = call.workflowId ?? call.input.workflow;
  if (root === null || workflowId === undefined) return false;
  try {
    const authority = await readExecutionAuthority({ harnessDir: root }, { workflowId });
    const rows = "workflows" in authority.data ? authority.data.workflows : [];
    return rows.some((entry) => entry.state.id === workflowId
      && entry.plans.some((row) => row.plan.id === call.input.plan && row.deliveryRoute === "integration"));
  } catch {
    return false;
  }
}

// see packages/engine/src/domains/workflow/execution-store.ts (sessionBindRefusal, liveSession, readCommittedOperation, assertExecutionToken) and packages/engine/src/domains/workflow/coordination-transitions.ts: the continuation keys on the structured cause, and undefined means the repair is not argv — the refusal's recovery states it.
function planRefusedNext(
  id: string,
  code: string,
  details: Record<string, unknown> | undefined,
  call: Call,
  replacement: ReplacementFacts | undefined,
): string[][] | undefined {
  const scope = scopeOf(call);
  const workflow = typeof details?.workflow_id === "string" && details.workflow_id !== ""
    ? details.workflow_id
    : call.workflowId ?? call.input.workflow ?? "<workflow-id>";
  const plan = call.input.plan ?? "<plan-id>";
  // see docs/adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md:
  // both selectors are already resolved, so only a genuinely unknown fact stays
  // a placeholder the operator fills.
  // One recovery shape for every cause that replaces or installs a coordinator:
  // --prior-session names a RECORDED row, and --unowned is lawful only when none exists.
  // see packages/engine/src/application/execution-workflow.ts (recoverExecutionCoordinator)
  // The operator's own stop/reload document is the trust boundary: naming the
  // file keeps the engine from generating the proof the gate requires.
  // see packages/engine/src/application/execution-workflow.ts (recoverExecutionCoordinator)
  const recover = (prior: string | undefined): string[][] => [prior === undefined
    ? ["mstar", "workflow", "resume", "--workflow", workflow, "--recover", "--unowned",
      "--reason", "<text>", "--operation", "<id>",
      "--attestation", "<absolute-attestation.json>"]
    : recoverArgv(workflow, prior)];
  // The operation-conflict retry selects one argv per verb: command and flag positions are
  // literal per arm, and delivery operands are caller values in proven value slots.
  // see packages/engine/src/application/execution-coordination.ts (captureCompletionWitnesses)
  const retryOperationNext = (): string[][] | undefined => {
    switch (id) {
      case "plan.status.read":
        return [["mstar", "plan", "status", "--workflow", workflow, "--plan", plan]];
      case "plan.prepare":
        return [["mstar", "plan", "prepare", "--workflow", workflow, "--plan", plan, "--worktree-path", "<absolute-path>", "--working-branch", "<branch>", "--operation", "<new-operation-id>"]];
      case "plan.issue-add":
        return [["mstar", "plan", "issue-add", "--workflow", workflow, "--plan", plan, "--entries", "<json-array>", "--operation", "<new-operation-id>"]];
      case "plan.issue-close":
        return [["mstar", "plan", "issue-close", "--workflow", workflow, "--plan", plan, "--issue", "<issue-id>", "--disposition", "<disposition>", "--expect-issue", "<issue-revision>", "--file", "<absolute-evidence.json>", "--operation", "<new-operation-id>"]];
      case "plan.done.record":
        return [["mstar", "plan", "done", "--workflow", workflow, "--plan", plan, "--file", "<absolute-evidence.json>", "--operation", "<new-operation-id>",
          ...(deliveryArgs(call.input).length > 0
            ? deliveryArgs(call.input)
            : call.delivery === true
              ? ["--delivery-base-sha", "<delivery-base-sha>", "--delivery-result-sha", "<delivery-result-sha>", "--delivery-layer-ref", "<delivery-layer-ref>"]
              : [])]];
      case "plan.progress":
        return [["mstar", "plan", "progress", "--workflow", workflow, "--plan", plan, "--progress", "<json-progress-object>", "--operation", "<new-operation-id>"]];
      default:
        return undefined;
    }
  };
  // A recovery naming a revoked predecessor is refused while a DIFFERENT live
  // holder owns the workflow: that holder's own audited recovery is the way back,
  // and no bind replays here.
  // see packages/engine/src/application/execution-workflow.ts (recoverExecutionCoordinator)
  if (typeof details?.holder === "string" && details.holder !== "") return scopedNext(recover(details.holder), scope);
  if (id === "workflow.resume.bind") {
    if (code === "execution.session-unavailable") {
      // A revoked predecessor names its own row here: the workflow's live holder,
      // when one exists, was answered above and is never rebound.
      // see packages/engine/src/domains/workflow/execution-store.ts (liveSession)
      const prior = typeof details?.row_state === "string" && typeof details?.session_id === "string" ? details.session_id : undefined;
      if (prior !== undefined) return scopedNext(recover(prior), scope);
      // A creator-recorded workflow with no coordinator row is the one ownerless case.
      // see packages/engine/src/domains/workflow/execution-store.ts (sessionBindRefusal)
      if (typeof details?.creator_session_id === "string" && details?.recorded_coordinator_rows === 0) return scopedNext(recover(undefined), scope);
      return scopedNext([bindArgv(workflow)], scope);
    }
    // Only a running lifecycle binds; a completed one is superseded, never bound.
    // see packages/engine/src/application/execution-workflow.ts (the reopen guard)
    if (code === "coordination.invalid-transition") {
      switch (details?.status) {
        case "completed":
          // The kind and its required evidence are registration-fixed, so the
          // replacement restates the closed header's own route.
          // see packages/engine/src/domains/workflow/workflow.ts (assertDeliveryRegistrationCoherence)
          return scopedNext([replacementRegistrationArgv(replacement)], scope);
        case "failed":
        case "stopped":
          return scopedNext([["mstar", "workflow", "resume", "--workflow", workflow, "--reason", "<text>"]], scope);
        case "paused":
          return scopedNext([["mstar", "workflow", "resume", "--workflow", workflow, "--reason", "<text>"]], scope);
        default:
          return undefined;
      }
    }
    if (code === "execution.stale-token") return scopedNext([["mstar", "workflow", "resume", "--workflow", workflow, "--operation", "<operation-id>"]], scope);
    // see packages/engine/src/domains/workflow/execution-store.ts (assertExecutionToken)
    if (code === "execution.token-kind") {
      return scopedNext([["mstar", "status", "validate"],
        ["mstar", "workflow", "resume", "--workflow", workflow, "--operation", "<operation-id>"]], scope);
    }
    if (code === "execution.operation-conflict") return scopedNext([["mstar", "workflow", "resume", "--workflow", workflow, "--operation", "<new-operation-id>"]], scope);
    return undefined;
  }
  // The named id matches no row, so re-reading it refuses again: the repair is the read
  // that lists the rows this store holds, from which the operator selects one. It names the
  // root the refused call resolved, so an explicit --harness keeps addressing that store.
  // see packages/commands/src/families/status.ts (status.validate --harness)
  if (code === "coordination.plan-not-found") {
    const read = statusRead(scope, ["mstar", "status", "validate"]);
    // see packages/commands/src/families/navigation.ts (scopedNext) — an unresolved named root yields undefined.
    return read?.length === 0 ? undefined : scopedNext(read, scope);
  }
  // Every plan read/write resolves the caller's own live row first.
  // see packages/engine/src/domains/workflow/execution-store.ts (liveSession)
  if (code === "execution.session-unavailable") {
    const prior = typeof details?.row_state === "string" && typeof details?.session_id === "string" ? details.session_id : undefined;
    return scopedNext(prior === undefined ? [bindArgv(workflow)] : recover(prior), scope);
  }
  // see packages/engine/src/domains/workflow/execution-store.ts (assertExecutionToken, readCommittedOperation)
  if (code === "execution.stale-token") return scopedNext([["mstar", "plan", "status", "--workflow", workflow, "--plan", plan]], scope);
  // A token from another address names no current plan revision; the read is the repair.
  // see packages/engine/src/domains/workflow/execution-store.ts (assertExecutionToken)
  if (code === "execution.token-kind") return scopedNext([["mstar", "plan", "status", "--workflow", workflow, "--plan", plan]], scope);
  if (code === "execution.operation-conflict") return scopedNext(retryOperationNext(), scope);
  if (code === "coordination.progress-transition") return scopedNext([["mstar", "plan", "status", "--workflow", workflow, "--plan", plan]], scope);
  // A plan write lands only while the lifecycle runs; the refusal's own status names the way back.
  // see packages/engine/src/application/execution-coordination.ts (assertRunningWorkflow)
  if (code === "coordination.workflow-not-running") {
    switch (details?.status) {
      case "failed":
      case "stopped":
        return scopedNext([["mstar", "workflow", "resume", "--workflow", workflow, "--reason", "<text>"]], scope);
      case "paused":
        return scopedNext([["mstar", "workflow", "resume", "--workflow", workflow, "--reason", "<text>"]], scope);
      default:
        // A completed lifecycle is superseded, never resumed: reading the row is the only lawful step.
        // see packages/engine/src/application/execution-coordination.ts (assertRunningWorkflow)
        return scopedNext([["mstar", "plan", "status", "--workflow", workflow, "--plan", plan]], scope);
    }
  }
  // A completion needs the reviewed state; the row's own status names the verb that reaches it.
  // see packages/engine/src/application/execution-coordination.ts (requireCompletableStatus)
  if (id === "plan.done.record" && code === "coordination.plan-status") {
    return details?.status === "Done"
      ? scopedNext([["mstar", "plan", "status", "--workflow", workflow, "--plan", plan]], scope)
      : scopedNext([["mstar", "plan", "progress", "--workflow", workflow, "--plan", plan, "--progress", "<json-progress-object>"]], scope);
  }
  if (code === "coordination.prepare-status") {
    const read = statusRead(scope, ["mstar", "plan", "status", "--workflow", workflow, "--plan", plan]);
    // see packages/commands/src/families/navigation.ts (scopedNext) — an unresolved named root yields undefined.
    return read?.length === 0 ? undefined : scopedNext(read, scope);
  }
  // see packages/engine/src/application/execution-coordination.ts (planScopeOf)
  if (code === "coordination.scope-mismatch") {
    return details !== undefined && "expected" in details && "actual" in details
      ? scopedNext([["mstar", "workflow", "config", "--workflow", workflow, "--branch-work", "<branch>", "--reason", "<text>"]], scope)
      : scopedNext([["mstar", "plan", "prepare", "--workflow", workflow, "--plan", plan,
        "--worktree-path", "<absolute-path>", "--working-branch", "<branch>"]], scope);
  }
  // The integration route refuses a completion that does not state the merge it performed.
  // see packages/engine/src/application/execution-coordination.ts (captureCompletionWitnesses)
  if (id === "plan.done.record" && code === "coordination.invalid-input" && details?.missing === "delivery") {
    return scopedNext([["mstar", "plan", "done", "--workflow", workflow, "--plan", plan, "--file", "<absolute-evidence.json>",
      "--delivery-base-sha", "<delivery-base-sha>", "--delivery-result-sha", "<delivery-result-sha>", "--delivery-layer-ref", "<delivery-layer-ref>"]], scope);
  }
  // The delivery-evidence consultation gates the workflow close, never a plan
  // verb, so its PHASE6 details are the workflow family's continuations.
  // see packages/engine/src/application/execution-workflow.ts (applyLifecycleTransition)
  if (id === "plan.done.record" && code === "coordination.invalid-transition") {
    if (typeof details?.required === "string") {
      return scopedNext([["mstar", "plan", "prepare", "--workflow", workflow, "--plan", plan,
        "--worktree-path", "<absolute-path>", "--working-branch", "<branch>"]], scope);
    }
    return undefined;
  }
  // Open findings block a completion until each is closed; the refusal names the issues to close.
  // see packages/engine/src/application/execution-coordination.ts (findingsOpenRefusal)
  if (id === "plan.done.record" && code === "coordination.findings-open") {
    const findings = Array.isArray(details?.findings)
      ? details.findings.filter((finding): finding is string => typeof finding === "string" && finding !== "")
      : [];
    // One close argv per open finding, in the engine's order; the imported builder keeps
    // both the runtime issue ids and the collection's cardinality outside the single-file proof.
    // see packages/commands/src/families/navigation.ts (issueCloseArgvs)
    return scopedNext(issueCloseArgvs(workflow, plan, findings.length === 0 ? ["<issue-id>"] : findings), scope);
  }
  if (id === "plan.done.record" && code === "coordination.steering-unresolved") {
    return scopedNext([["mstar", "verify", "resolve-memo", "--workflow", workflow, "--memo", "<memo-id>", "--disposition", "<disposition>"]], scope);
  }
  // A stale issue revision is repaired by the issue read that carries the current one.
  // see packages/commands/src/families/issue.ts (issue.revision-conflict recovery)
  if (code === "issue.revision-conflict") return scopedNext([["mstar", "issue", "show", "--id", call.input.issue ?? "<issue-id>"]], scope);
  // The reachable state already carries an execution store, which the initializer refuses;
  // the upgrade publishes the missing collaboration lane for this scope.
  // see packages/commands/src/families/store.ts (store.upgrade: create the collaboration authority when this scope has none)
  if (code === "collaboration.not-initialized") return scopedNext([["mstar", "store", "upgrade", "--operator", "<name>"]], scope);
  if (code === "collaboration.not-active") {
    // scopedNext owns named-root resolution and drops an unresolvable root.
    // see packages/commands/src/families/navigation.ts (scopedNext, namedHarness)
    let root: string | null = null;
    try {
      root = resolveProcessHarnessDir(call.context.cwd, call.input.harness);
    } catch {
      // see packages/commands/src/families/navigation.ts (namedHarness): an unresolvable named root publishes no rootless continuation.
      root = null;
    }
    if (root === null && call.input.harness === undefined) return undefined;
    return scopedNext([["mstar", "store", "collaboration", "activate",
      "--manifest", "<absolute-manifest.json>", "--operator", "<name>", "--attestation", "<absolute-attestation.json>",
      ...(root === null ? [] : ["--harness", root])]], scopeOf({ ...call, input: { ...call.input, harness: root ?? call.input.harness } }));
  }
  // The provider lane settles the effect; no plan argv repeats it.
  // see packages/engine/src/application/execution-coordination.ts (runCollaborationComposite)
  if (code.startsWith("collaboration.")) return undefined;
  return undefined;
}

function ok<T>(id: string, data: T, next?: string[][]): CommandEnvelope<T> {
  return { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data, ...(next === undefined ? {} : { next }) };
}
/**
 * Payload members whose value the engine resolves as an evidence PATH. A
 * `coordination.invalid-input` refusal also carries `field` for a Git object id
 * (`source_sha` / `review_base` / `review_head`), which is not a path, so the
 * transport's recovery branches on the member rather than on the detail's
 * presence.
 */
const EVIDENCE_PATH_FIELDS: Record<string, true> = { "qc.consolidated": true, "acceptance.report": true };
function isEvidencePathField(field: unknown): boolean {
  if (typeof field !== "string") return false;
  return EVIDENCE_PATH_FIELDS[field] === true ||
    field.startsWith("qc.reports[") ||
    field.startsWith("evidence_paths[") ||
    field.startsWith("progress.evidence_paths[");
}
export const PROGRESS_RECOVERY = "The progress value must be the JSON progress object (status, summary, evidence_paths) and the plan revision must be current. Run mstar plan progress --workflow <workflow-id> --plan <plan-id> --progress '<json-progress-object>'.";
/** The one recovery a refused bind input states: the retired ceremony flags are not inputs. */
async function failure(id: string, error: unknown, call: Call): Promise<CommandEnvelope<never>> {
  if (error instanceof PlanInputError) {
    return refusalEnvelope({
      command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: error.message,
      ...(id === "plan.progress" ? { recovery: PROGRESS_RECOVERY } : {}),
    });
  }
  const message = error instanceof Error ? error.message : String(error);
  const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string"
    ? error.code
    : undefined;
  // An uncoded throw carries no family code: the shared classifier owns the
  // failure facts and the abort fact.
  // see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
  if (code === undefined) return unexpectedThrowFailure(id, error, call.context);
  const details = error !== null && typeof error === "object" && "details" in error
    && error.details !== null && typeof error.details === "object" && !Array.isArray(error.details)
    ? error.details as Record<string, unknown>
    : undefined;
  // Only the completed-lifecycle bind needs the closed header's facts; reading
  // them here keeps this builder synchronous, so its literal argv stays checkable.
  // see packages/commands/src/replacement-registration.ts
  const replacement = id === "workflow.resume.bind" && code === "coordination.invalid-transition" && details?.status === "completed"
    ? await closedReplacementFacts(call.context.cwd, call.input.harness, call.workflowId ?? call.input.workflow)
    : undefined;
  return refusalEnvelope({
    command: id, status: "refused", code, exitCode: 1, message,
    ...(details === undefined ? {} : { details }),
    next: planRefusedNext(id, code, details, call, replacement),
    // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — Rule #341 class 3 requires a statically provable recovery per refusal
    // branch, so this stays an inline chain of literal sentences rather than a
    // helper call. `coordination.invalid-transition` covers several causes on
    // plan.complete, so each branch below keys on the detail the engine attaches
    // for that cause: `details.code` is consultDeliveryEvidence's own violation
    // code, `details.required` is the row's configured acceptance gate. Re-running
    // `plan done` only helps when the payload was the problem.
    recovery: id === "plan.done.record" && code === "coordination.steering-unresolved"
        ? "Inspect open memos with mstar verify status --workflow <workflow-id>, then resolve each open Steering Memo with mstar verify resolve-memo --workflow <workflow-id> --memo <memo-id> --disposition <fixed-and-reverified|plan-reopened|owner-waived> (optionally add --recovery-attempt <attempt-id> or --reason <text>), and retry mstar plan done --workflow <workflow-id> --plan <plan-id>."
      : id === "plan.done.record" && code === "coordination.invalid-transition" && details?.code === "PLAN_DELIVERY_KIND_UNREGISTERED"
        ? "The plan workflow declares no delivery kind, and the kind is fixed at registration. Close it honestly with mstar workflow close --workflow <workflow-id> --outcome failed --reason <text>, then register a replacement workflow with the correct declared delivery kind."
        : id === "plan.done.record" && code === "coordination.invalid-transition" && details?.code === "PLAN_DELIVERY_EVIDENCE_INCOMPLETE"
        // see packages/engine/src/domains/workflow/workflow.ts (consultDeliveryEvidence)
        ? "Record the missing branch anchor(s) named by the refusal with mstar workflow config --workflow <workflow-id> --branch-work <branch> --branch-target <branch> --reason <text>, then retry plan done. A missing report-only completion policy cannot be added after registration; close that workflow as failed and register a replacement with --completion-policy."
        : id === "plan.done.record" && code === "coordination.invalid-transition" && typeof details?.required === "string"
          ? "The plan retains a retired mandatory gate. Run mstar plan prepare --workflow <workflow-id> --plan <plan-id>, which records pm-acceptance, then retry plan done with PM acceptance evidence."
          : (id === "plan.done.record" || id === "plan.progress") && isEvidencePathField(details?.field)
            // The refusal names which payload field carried the bad VALUE; the
            // plan's own area is what that value must sit inside. A Git object id
            // refusal carries `field` too, and a path rule never fixes it.
            ? "Correct the evidence values named by the refusal's field details: each must be an absolute path to an existing file inside the plan area. Read the plan's area with mstar plan status, then retry."
            : id === "plan.done.record" && code === "coordination.scope-mismatch"
              ? details !== undefined && "expected" in details && "actual" in details
                ? "The recorded working branch does not match the workflow's registered delivery source. Correct the registered anchor with mstar workflow config --workflow <workflow-id> --branch-work <branch> --reason <text>, or re-record the row scope with mstar plan prepare."
                // No recorded scope at all: there is no anchor to compare, so the repair
                // is to record the row's worktree and branch, not to re-register one.
                : "The plan records no worktree/branch scope. Record the plan worktree and feature branch with mstar plan prepare --workflow <workflow-id> --plan <plan-id> --worktree-path <absolute-path> --working-branch <branch>, then retry."
              : id === "workflow.resume.bind" && code === "coordination.invalid-transition"
                // see packages/engine/src/domains/workflow/execution-store.ts (the running-lifecycle guard)
                ? details?.status === "completed"
                  ? "A completed lifecycle is never reopened or bound. Register a new workflow for further work with mstar plan run --plan-file <absolute-plan.md>, then bind the new workflow."
                  : details?.status === "failed"
                    ? "The workflow is failed, and only a running lifecycle binds. Reopen it with mstar workflow resume --workflow <workflow-id> --reason <text>, then retry the same bind."
                    : details?.status === "stopped"
                    ? "The workflow is stopped, and only a running lifecycle binds. Reopen it with mstar workflow resume --workflow <workflow-id> --reason <text>, then retry the same bind."
                    : "The workflow is paused, and only a running lifecycle binds. Return it to running with mstar workflow resume --workflow <workflow-id> --reason <text>, then retry the same bind."
                : id === "workflow.resume.bind" && code === "execution.session-unavailable"
                // The engine throws this one code for every bind refusal and puts
                // the cause in `details`; see packages/engine/src/domains/workflow/execution-store.ts.
                // Every recovery that replaces a holder first requires that holder
                // stopped or reloaded: the audited recovery records the operator
                // attestation naming it gone, which is the trust boundary the engine
                // cannot observe itself (packages/engine/src/application/execution-workflow.ts).
                ? typeof details?.holder === "string" && typeof details?.row_state === "string" && details.holder !== details?.session_id
                  // A revoked/preceding row named alongside a DIFFERENT live
                  // holder: the recovery names that live holder, because
                  // recoverExecutionCoordinator replaces only the holder it names.
                  // see packages/engine/src/domains/workflow/execution-store.ts (coordinatorRecoveryWork)
                  ? `The reference you supplied names a coordinator row that is no longer live, while the ACTIVE coordinator session <holder-session-id> now holds the workflow; recovering over your row is refused because the recovery replaces only the holder it names. First stop or reload the live holder session <holder-session-id> so nothing of it outlives the recovery, then from a distinct acquired replacement session under explicit operator authorization run mstar workflow resume --workflow <workflow-id> --prior-session <holder-session-id> --reason <text> --operation <id> --session-id <new-session-id> --attestation <absolute-attestation.json>; your attestation document is that authorization and the recovery records it and installs the replacement as the coordinator, so continue with mstar plan status --workflow <workflow-id> --plan <plan-id>.`
                : typeof details?.creator_session_id === "string"
                  ? typeof details?.holder === "string"
                    ? `There is no bind that is lawful for this caller: the workflow was created by another session, and a workflow whose creator is recorded is never adopted by a bind. First stop or reload the recorded prior holder session <holder-session-id> so nothing of it outlives this recovery, then from a distinct acquired replacement session under explicit operator authorization run mstar workflow resume --workflow <workflow-id> --prior-session <holder-session-id> --reason <text> --operation <id> --session-id <new-session-id> --attestation <absolute-attestation.json>; your attestation document is that authorization and the recovery records it and installs the replacement as the coordinator, so continue with mstar plan status --workflow <workflow-id> --plan <plan-id>.`
                    : "There is no bind that is lawful for this caller: the workflow was created by a session that recorded no coordinator row, and a workflow whose creator is recorded is never adopted by a bind. From a distinct acquired replacement session under explicit operator authorization run mstar workflow resume --workflow <workflow-id> --unowned --reason <text> --operation <id> --session-id <new-session-id>; your --attestation document authorizes it (no prior holder row exists to attest) and installs the replacement as the coordinator, so continue with mstar plan status --workflow <workflow-id> --plan <plan-id>."
                  : typeof details?.row_state === "string"
                    ? `This session's own row for the workflow is in a non-live state rather than a current live binding, and a normal bind never revives it. First stop or reload this session <this-session-id> so nothing of it outlives the recovery, then from a distinct acquired replacement session under explicit operator authorization run mstar workflow resume --workflow <workflow-id> --prior-session <this-session-id> --reason <text> --operation <id> --session-id <new-session-id> --attestation <absolute-attestation.json>; your attestation document is that authorization and the recovery records it and installs the replacement as the coordinator, so continue with mstar plan status --workflow <workflow-id> --plan <plan-id>.`
                    : typeof details?.coordinator_rows === "number"
                      ? typeof details?.holder === "string"
                        ? `The workflow's creator identity is unset while coordinator rows are recorded, so first-bind adoption is unavailable. First stop or reload the recorded prior holder session <holder-session-id> so nothing of it outlives the recovery, then from a distinct acquired replacement session under explicit operator authorization run mstar workflow resume --workflow <workflow-id> --prior-session <holder-session-id> --reason <text> --operation <id> --session-id <new-session-id> --attestation <absolute-attestation.json>; your attestation document is that authorization and the recovery records it and installs the replacement as the coordinator, so continue with mstar plan status --workflow <workflow-id> --plan <plan-id>.`
                        : "The workflow's creator identity is unset and no coordinator row is recorded, so first-bind adoption is unavailable. From a distinct acquired replacement session under explicit operator authorization run mstar workflow resume --workflow <workflow-id> --unowned --reason <text> --operation <id> --session-id <new-session-id>; your --attestation document authorizes it (no prior holder row exists to attest) and installs the replacement as the coordinator, so continue with mstar plan status --workflow <workflow-id> --plan <plan-id>."
                      : typeof details?.holder === "string"
                        ? `A live coordinator session already holds this workflow, and a second bind never replaces it. Keep that holder's own binding, or first stop or reload session <holder-session-id> so nothing of it outlives the recovery and then from a distinct acquired replacement session under explicit operator authorization run mstar workflow resume --workflow <workflow-id> --prior-session <holder-session-id> --reason <text> --operation <id> --session-id <new-session-id> --attestation <absolute-attestation.json>; your attestation document is that authorization and the recovery records it and installs the replacement as the coordinator, so continue with mstar plan status --workflow <workflow-id> --plan <plan-id>.`
                        : "The registered workflow and current coordinator identity must match; a first bind is mstar workflow resume --workflow <workflow-id>, and an existing binding is resumed through its active session reference with mstar workflow resume --resume-ref <session-ref>."
                : id === "workflow.resume.bind" && code === "execution.operation-conflict"
                  // The id is committed on this store epoch with a different request
                  // fingerprint; see packages/engine/src/domains/workflow/execution-store.ts (readCommittedOperation).
                  ? "This operation id is already committed on this store epoch for a different request, so nothing was bound. An operation id is an idempotency key: repeat the committed request unchanged, or express the new effect under a fresh id with mstar workflow resume --workflow <workflow-id> --operation <new-operation-id>."
                : id === "workflow.resume.bind" && code === "execution.stale-token"
                  // The supplied --operation is not the workflow header's CURRENT token;
                  // see packages/engine/src/domains/workflow/execution-store.ts (assertExecutionToken).
                  ? "The presented --expect token is not the workflow header's current token, so nothing was bound. Read the current token with mstar status validate and retry mstar workflow resume --workflow <workflow-id> --operation <id>."
                : id === "workflow.resume.bind" && code === "execution.token-kind"
                  // The supplied --expect names another address, so no session
                  // exists to resume yet; the repair is this workflow's own token.
                  // see packages/engine/src/domains/workflow/execution-store.ts (assertExecutionToken)
                  ? "The presented --expect token belongs to a different address, so nothing was bound and no session reference exists yet. Read this workflow's current token with mstar status validate, then retry mstar workflow resume --workflow <workflow-id> --operation <id>."
                : id === "workflow.resume.bind"
                  ? "The registered workflow and current coordinator identity must match; a first bind is mstar workflow resume --workflow <workflow-id>, and an existing binding is resumed through its active session reference with mstar workflow resume --resume-ref <session-ref>."
                : id === "plan.status.read"
                  ? "Select a registered workflow and plan id from the execution authority. Run mstar plan status --workflow <workflow-id> --plan <plan-id>."
                  : id === "plan.prepare"
                    ? "Correct the source checkout and branch, then retry mstar plan prepare --workflow <workflow-id> --plan <plan-id> --worktree-path <absolute-path> --working-branch <branch>."
                    : id === "plan.progress"
                      ? PROGRESS_RECOVERY
                      : (id === "plan.issue-add" || id === "plan.issue-close") && code === "collaboration.not-active"
                        ? "Bring this checkout's collaboration lane to ACTIVE before repeating the residual: finish its reviewed activation sequence, then run mstar store upgrade --operator <name>. Reissue this same verb with the same --operation id and payload; never retry under a new operation id."
                      : (id === "plan.issue-add" || id === "plan.issue-close") && code.startsWith("collaboration.")
                        ? "The residual's collaboration effect or its plan finalization is incomplete. In a read-only provider observation cache, edit the issue directly in GitHub or Linear and run mstar issue-sync ingest --records <file|-> from a local or mirror checkout (a remote checkout only reads the observation cache), then reissue this same verb with the same --operation id and payload; never retry under a new operation id."
                        : id === "plan.issue-add"
                          ? "Valid issue entries and the current revision for the addressed plan are required. Run mstar plan issue-add --workflow <workflow-id> --plan <plan-id> --entries '<json-array>'."
                          : id === "plan.issue-close"
                            ? "The addressed plan issue needs its current revision and a supported disposition. Run mstar plan issue-close --workflow <workflow-id> --plan <plan-id> --issue <issue-id> --disposition <disposition> --expect-issue <issue-revision> --file <absolute-evidence.json>."
                            : "Delivery-route evidence and QC plus acceptance proof for this plan are required. Run mstar plan done --workflow <workflow-id> --plan <plan-id> --file <absolute-evidence.json>.",
  });
}
function command<I, O>(definition: CommandDefinition<I, O>): CommandDefinition<I, O> {
  return definition;
}
function absolutePath(value: string | undefined, key: string): string {
  if (value === undefined || !path.isAbsolute(value)) throw new PlanInputError(`${key} must be an absolute path`);
  return value;
}
function jsonObject(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new PlanInputError(`${field} must be an object`);
  return value as Record<string, unknown>;
}
function payloadFromFile(file: string | undefined, field: string): unknown {
  const absolute = absolutePath(file, field);
  try {
    return JSON.parse(readFileSync(absolute, "utf8"));
  } catch (error) {
    throw new PlanInputError(error instanceof SyntaxError ? `${field} is not valid JSON` : `${field} payload file not found`);
  }
}
/**
 * see packages/engine/src/application/execution-coordination.ts (protectionEdit) — the ordinary revisable execution
 * configuration of `plan prepare`. Each member is optional and falls back to the row's recorded metadata; the engine
 * applies its own defaults (`pm-acceptance`, `allow-residual`) and validates the actual supplied checkout/branch rather
 * than comparing against a prior sealed value. A protection-member edit is the same operation with ONE membership
 * change; its own-call and absolute-path rules are the engine's, so the refusal an operator reads is the one that
 * decides the write.
 */
function prepareConfig(input: PlanInput): PlanCoordinationOperation {
  const config: {
    worktreePath?: string;
    workingBranch?: string;
    findingsCleanup?: "zero-residual" | "allow-residual";
    protectWorktreePath?: string;
    unprotectWorktreePath?: string;
  } = {};
  if (input.worktreePath !== undefined) config.worktreePath = input.worktreePath;
  if (input.workingBranch !== undefined) config.workingBranch = input.workingBranch;
  if (input.findingsCleanup !== undefined) config.findingsCleanup = input.findingsCleanup;
  if (input.protectWorktreePath !== undefined) config.protectWorktreePath = input.protectWorktreePath;
  if (input.unprotectWorktreePath !== undefined) config.unprotectWorktreePath = input.unprotectWorktreePath;
  return Object.keys(config).length === 0 ? { kind: "prepare" } : { kind: "prepare", config };
}
function deliveryArgs(input: PlanInput): string[] {
  return input.deliveryBaseSha === undefined || input.deliveryResultSha === undefined || input.deliveryLayerRef === undefined
    ? []
    : ["--delivery-base-sha", input.deliveryBaseSha, "--delivery-result-sha", input.deliveryResultSha, "--delivery-layer-ref", input.deliveryLayerRef];
}
export function completeOperation(input: PlanInput): PlanCoordinationOperation {
  if (input.evidence !== undefined && input.file !== undefined) {
    throw new PlanInputError("--evidence and --file are two completion sources: supply exactly one");
  }
  const inline = input.evidence !== undefined;
  const evidence = jsonObject(inline ? input.evidence : payloadFromFile(input.file, "file"), "evidence");
  const supplied = [input.deliveryBaseSha, input.deliveryResultSha, input.deliveryLayerRef].filter((value) => value !== undefined);
  if (supplied.length !== 0 && supplied.length !== 3) {
    throw new PlanInputError("--delivery-base-sha, --delivery-result-sha and --delivery-layer-ref are one group: supply all three, or none");
  }
  const evidenceFile = inline || input.file === undefined ? {} : { evidence_file: input.file };
  return supplied.length === 0
    ? { kind: "complete", evidence: evidence as never, ...evidenceFile }
    : {
        kind: "complete",
        evidence: evidence as never,
        ...evidenceFile,
        delivery: { base_sha: input.deliveryBaseSha!, result_sha: input.deliveryResultSha!, layer_ref: input.deliveryLayerRef! },
      };
}
function fileOperation(id: string, input: PlanInput): PlanCoordinationOperation {
  switch (id) {
    case "plan.prepare":
      return prepareConfig(input);
    case "plan.progress":
      return { kind: "progress", progress: jsonObject(input.progress ?? payloadFromFile(input.file, "file"), "progress") as never };
    case "plan.issue-add": {
      const entries = input.entries ?? payloadFromFile(input.file, "file");
      if (!Array.isArray(entries)) throw new PlanInputError("entries must be a JSON array");
      return { kind: "residual-add", entries: entries as never[] };
    }
    case "plan.issue-close":
      if (input.issue === undefined || input.disposition === undefined || input.expectIssue === undefined) {
        throw new PlanInputError("issue, disposition and expectIssue are required");
      }
      return {
        kind: "residual-close",
        issueId: input.issue,
        disposition: input.disposition,
        expectedIssueRevision: input.expectIssue,
        evidence: jsonObject(input.evidence ?? payloadFromFile(input.file, "file"), "file") as never,
      };
    case "plan.done.record":
      return completeOperation(input);
    default:
      throw new PlanInputError(`unsupported plan operation ${id}`);
  }
}
export async function executePlan(id: string, input: PlanInput, context: InvocationContext): Promise<CommandEnvelope<unknown>> {
  const call: Call = { context, input };
  try {
    // see packages/engine/src/application/execution-coordination.ts (protectionEdit) — the keep-claim edit belongs to
    // `prepare` alone, so a verb that would otherwise ignore it refuses it and names the call that consumes it.
    if (id !== "plan.prepare" && (input.protectWorktreePath !== undefined || input.unprotectWorktreePath !== undefined)) {
      const keep = input.protectWorktreePath !== undefined;
      return refusalEnvelope({
        command: id,
        status: "usage",
        code: "command.invalid-input",
        exitCode: 2,
        message: `${keep ? "--protect-worktree-path" : "--unprotect-worktree-path"} edits the addressed row's cleanup keep-claim and only plan prepare consumes it; this verb refused it rather than ignoring it.`,
        recovery: keep
          ? "The keep-claim edit is consumed by prepare alone: `mstar plan prepare --workflow <workflow-id> --plan <plan-id> --protect-worktree-path <absolute-path>`."
          : "The keep-claim release is consumed by prepare alone: `mstar plan prepare --workflow <workflow-id> --plan <plan-id> --unprotect-worktree-path <absolute-path>`.",
      });
    }
    if (id === "workflow.resume.bind") {
      if (input.plan !== undefined) {
        return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "coordinator bind accepts no plan" });
      }
      const cwd = context.cwd;
      if (input.resumeRef !== undefined) {
        if (context.sessionId === undefined) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: `active resume requires runtime session identity (${IDENTITY_SUPPLIES}).`, recovery: "Put the caller's runtime session identity on the call (the identity routes are stated in this refusal's message), then retry: mstar workflow resume --resume-ref <session-ref>." });
        const ref = decodeExecutionSessionRef(input.resumeRef);
        const root = resolveProcessHarnessDir(cwd, input.harness);
        if (root === null) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "no control harness resolved; supply an absolute harness" });
        setArtifactStore(createFsStore(root));
        const identity = withLeafSeat(
          {
            source: context.host === undefined ? "local" : "host",
            sessionId: context.sessionId,
            workflowId: ref.workflowId,
            role: "coordinator",
          } satisfies ExecutionIdentity,
          context,
        );
        return ok(id, await resumeExecutionSession(executionContextFor({ harnessDir: root }, identity), ref), planOkNext(id, { data: { workflowId: ref.workflowId } }, call));
      }
      // The ACTIVE bind carries the workflow's coordinator seat only: every
      // per-workflow resume arm existed for the removed scoped-PM seat, so `--workflow`
      // is the whole bind.
      // see docs/adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md (one intent is one command)
      if (context.sessionId === undefined || input.workflow === undefined) {
        return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: `active bind requires runtime session identity and workflow (identity ${IDENTITY_SUPPLIES}).`, recovery: "Put the caller's runtime session identity on the call (the identity routes are stated in this refusal's message), then retry: mstar workflow resume --resume-ref <session-ref>." });
      }
      if (input.expect !== undefined && typeof input.expect !== "string") return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "active bind requires a full execution token" });
      const acquired = context.executionIdentity;
      if (acquired !== undefined && (
        acquired.workflowId !== input.workflow || acquired.role !== "coordinator"
      )) {
        return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "bind selectors do not match the acquired caller identity" });
      }
      const root = resolveProcessHarnessDir(cwd, input.harness);
      if (root === null) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "no control harness resolved; supply an absolute harness" });
      setArtifactStore(createFsStore(root));
      const identity = withLeafSeat(
        (acquired ?? {
          source: context.host === undefined ? "local" : "host",
          sessionId: context.sessionId,
          workflowId: input.workflow,
          role: "coordinator",
        }) satisfies ExecutionIdentity,
        context,
      );
      // see packages/engine/src/domains/workflow/execution-store.ts (bindSessionRequestHash: omitted freshness stays omitted)
      const receipt = await bindExecutionSession(executionContextFor({ harnessDir: root }, identity), {
        workflowId: input.workflow,
        ...(input.expect === undefined ? {} : { expected: input.expect as ExecutionToken }),
        operationId: input.operation ?? randomUUID(),
        ...(input.reason === undefined ? {} : { reason: input.reason }),
      });
      return ok(id, receipt, planOkNext(id, receipt, call));
    }
    if (id === "plan.status.read") {
      // The coordinator reads any row of its own workflow: the addressed plan is
      // an explicit fact (`--plan`), never inferred from "the only" row, and the
      // caller's own coordinator binding is derived from its trusted identity
      // when no session reference is supplied.
      if (input.plan === undefined) {
        return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "plan status requires --plan; the coordinator states which row it reads" });
      }
      if (context.sessionId === undefined) {
        return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: `active plan status requires runtime session identity (${IDENTITY_SUPPLIES}).` });
      }
      const root = resolveProcessHarnessDir(context.cwd, input.harness);
      if (root === null) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "no control harness resolved; supply an absolute harness" });
      setArtifactStore(createFsStore(root));
      const ref = input.sessionRef === undefined ? undefined : decodeExecutionSessionRef(input.sessionRef);
      const workflowId = ref?.workflowId ?? input.workflow ?? context.executionIdentity?.workflowId;
      if (workflowId === undefined) {
        return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "plan status needs the addressed workflow: bind the coordinator, pass --workflow, or launch the child with its verified binding" });
      }
      if (input.workflow !== undefined && ref !== undefined && input.workflow !== ref.workflowId) {
        return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "workflow selector does not match the supplied session reference" });
      }
      const identity = withLeafSeat(
        {
          source: context.host === undefined ? "local" : "host",
          sessionId: context.sessionId,
          workflowId,
          role: "coordinator",
        } satisfies ExecutionIdentity,
        context,
      );
      const contextForCaller = executionContextFor({ harnessDir: root }, identity);
      const result = ref === undefined
        ? await readExecutionPlan(contextForCaller, input.plan)
        : await readExecutionPlan(contextForCaller, ref, input.plan);
      return ok(id, result, planOkNext(id, result, call));
    }
    // A coordinator intent reaches the ACTIVE operation by ANY of the three
    // supported transports: an explicit `--workflow` (with `--plan`, the same
    // default `show` applies), a minted launch identity, or a session
    // reference. `plan.prepare` additionally auto-resolves an unambiguous
    // `--workflow` from `--plan` when omitted.
    // see docs/adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md (one intent is one command)
    let resolvedPrepareWorkflow: string | undefined;
    if (
      id === "plan.prepare"
      && input.sessionRef === undefined
      && context.executionIdentity === undefined
      && input.workflow === undefined
      && input.plan !== undefined
    ) {
      const lookupRoot = resolveProcessHarnessDir(context.cwd, input.harness);
      if (lookupRoot === null) {
        return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "no control harness resolved; supply an absolute harness" });
      }
      const admission = await readExecutionPlanAdmission({ harnessDir: lookupRoot }, input.plan);
      if (admission.kind === "absent") {
        return refusalEnvelope({
          command: id,
          status: "refused",
          code: "coordination.plan-not-found",
          exitCode: 1,
          message: `plan ${input.plan} is not an ACTIVE plan row`,
          details: { plan_id: input.plan },
          recovery: "Read registered workflows with mstar status validate, then pass the owning --workflow and --plan.",
        });
      }
      if (admission.kind === "ambiguous") {
        return refusalEnvelope({
          command: id,
          status: "refused",
          code: "plan.prepare-ambiguous",
          exitCode: 1,
          message: `plan ${input.plan} resolves to ${admission.workflowIds.length} workflows`,
          details: { plan_id: input.plan, workflows: admission.workflowIds },
          recovery: "Pass the owning --workflow explicitly with mstar plan prepare --workflow <workflow-id> --plan <plan-id>.",
        });
      }
      resolvedPrepareWorkflow = admission.workflowId;
    }
    const activeRoute = input.sessionRef !== undefined ||
      context.executionIdentity !== undefined ||
      input.workflow !== undefined ||
      resolvedPrepareWorkflow !== undefined;
    if (!activeRoute) {
      return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "operation requires the addressed workflow: bind the coordinator, pass --workflow, or launch the child with its verified binding" });
    }
    if (context.sessionId === undefined) {
      return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: `active operation requires an acquired runtime session identity (${IDENTITY_SUPPLIES}).` });
    }
    if (input.expect !== undefined && typeof input.expect !== "string") return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "active operation requires a full execution token" });
    if (input.plan === undefined) {
      return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: `active plan operation requires --plan; the coordinator states which row it addresses` });
    }
    const operation = fileOperation(id, input);
    const operationId = input.operation ?? randomUUID();
    const ref = input.sessionRef === undefined ? undefined : decodeExecutionSessionRef(input.sessionRef);
    const root = resolveProcessHarnessDir(context.cwd, input.harness);
    if (root === null) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "no control harness resolved; supply an absolute harness" });
    setArtifactStore(createFsStore(root));
    const acquired = context.executionIdentity;
    const workflowId = ref?.workflowId ?? acquired?.workflowId ?? input.workflow ?? resolvedPrepareWorkflow;
    if (workflowId === undefined) {
      return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "active plan operation needs the addressed workflow: bind the coordinator, pass --workflow, or launch the child with its verified binding" });
    }
    if (input.workflow !== undefined && input.workflow !== workflowId) {
      return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "workflow selector does not match the caller's workflow" });
    }
    if (acquired !== undefined && (workflowId !== acquired.workflowId || acquired.role !== "coordinator")) {
      return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "selected workflow does not match the acquired coordinator identity" });
    }
    const baseIdentity = {
      source: acquired?.source ?? (context.host === undefined ? "local" : "host"),
      sessionId: context.sessionId,
      workflowId,
      role: "coordinator",
    } satisfies ExecutionIdentity;
    const identity = actsThroughBinding(id) ? baseIdentity : withLeafSeat(baseIdentity, context);
    call.workflowId = workflowId;
    const receipt = await mutateExecutionPlan(executionContextFor({ harnessDir: root }, identity), {
      operationId,
      ...(ref === undefined ? {} : { session: ref }),
      ...(input.expect === undefined ? {} : { expected: input.expect as ExecutionToken }),
      planId: input.plan,
      operation: operation as never,
    });
    return ok(id, receipt, planOkNext(id, receipt, call));
  } catch (error) {
    const routeLess = id === "plan.done.record"
      && error !== null && typeof error === "object" && "code" in error && error.code === "execution.operation-conflict";
    return await failure(id, error, routeLess ? { ...call, delivery: await completionIsDeliveryRoute(call) } : call);
  }
}

const writeCommands: Record<string, true> = {
  prepare: true,
  progress: true,
  "issue-add": true,
  "issue-close": true,
};
const commandNames = ["prepare", "progress", "issue-add", "issue-close"] as const;
type PlanVerb = (typeof commandNames)[number];
/**
 * The declared payload per verb. The descriptors are what both transports
 * validate against — CLI inline values and MCP tool inputs — so the published
 * contract and the enforced one stay one schema.
 */
const payloadByVerb: Partial<Record<PlanVerb, readonly (keyof typeof inputSchema.shape)[]>> = {
  progress: ["progress"],
  "issue-add": ["entries"],
  "issue-close": ["evidence"],
};
const payloadSchemaFor = (field: keyof typeof inputSchema.shape) => inputSchema.shape[field];
/**
 * see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — per-verb supply disclosure for the shared `--expect` / `--session-ref`
 * options, stated only where the ACTIVE route consumes them.
 */
const PLAN_EXPECT_HELP = `CAS expectation: ${TOKEN_SUPPLIES.plan}`;
const PLAN_SHARED_OPTION_HELP: Readonly<Record<string, string>> = {
  workflow: "Addressed workflow id owning the plan row.",
  plan: "Plan id to update within the addressed workflow.",
  worktreePath: "Absolute path to the task worktree for the plan row.",
  workingBranch: "Git branch checked out in the task worktree.",
  findingsCleanup: "Findings-cleanup policy for the plan row (zero-residual | allow-residual).",
  operation: "Optional replay identity for idempotent execution writes.",
  harness: "Control harness root directory containing store.db and plans.",
  file: "Absolute path to a UTF-8 JSON payload file.",
  issue: "Issue id within the addressed plan row.",
  disposition: "Closure disposition for the addressed issue.",
  expectIssue: "Expected current issue revision for optimistic concurrency.",
  evidence: "Inline JSON closure evidence payload (alternative to --file).",
};

function optionHelpFor(verb: PlanVerb): Partial<Record<string, string>> {
  if (verb === "prepare") return {
    ...PLAN_SHARED_OPTION_HELP,
    // see packages/commands/src/families/process.ts (cleanupWorktrees) — the keep-claim and its clear path are one pair:
    // a protective-path retention in `mstar worktree cleanup` names this flag, and repeating it is a no-op.
    protectWorktreePath: "Absolute worktree path to keep even when ownership would release it; write it as its own prepare call, separate from --worktree-path, --working-branch and --findings-cleanup.",
    unprotectWorktreePath: "Absolute worktree path to stop keeping; this is the recovery for a cleanup that retained that checkout for this row's protection. Its own prepare call, and repeating it is already-satisfied.",
    expect: PLAN_EXPECT_HELP,
    sessionRef: `optional session transport: ${SESSION_REF_SUPPLIES}`,
  };
  if (verb === "progress") return {
    ...PLAN_SHARED_OPTION_HELP,
    // The value is the JSON progress object, not a bare status word: the accepted
    // shape is the engine's `validatePlanProgress` contract, published as PlanProgress.
    progress: "JSON progress object with status (InProgress|InReview|Blocked), summary and evidence_paths; read the shape with mstar schema PlanProgress",
    expect: PLAN_EXPECT_HELP,
    sessionRef: `optional session transport: ${SESSION_REF_SUPPLIES}`,
  };
  if (verb === "issue-add") return {
    ...PLAN_SHARED_OPTION_HELP,
    // The item contract is the engine's CaptureInput registry, which the schema see packages/engine/src/kernel/contracts.ts
    // command already publishes.
    entries: "JSON array of repository-scoped capture entries, one object per finding; read the entry fields with mstar schema CaptureInput",
    file: "Absolute path to a JSON file holding that entries array",
    expect: PLAN_EXPECT_HELP,
    sessionRef: `optional session transport: ${SESSION_REF_SUPPLIES}`,
  };
  return {
    ...PLAN_SHARED_OPTION_HELP,
    expect: PLAN_EXPECT_HELP,
    sessionRef: `optional session transport: ${SESSION_REF_SUPPLIES}`,
  };
}
export function getPlanCommandDefinitions(): readonly CommandDefinition[] {
  // P1 input narrowing: each verb publishes exactly the fields its handler
  // consumes. A sibling's field is refused by admission, never stripped.
  // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md
  const prepareSchema = inputSchema.pick({
    workflow: true, plan: true, worktreePath: true, workingBranch: true,
    findingsCleanup: true, protectWorktreePath: true, unprotectWorktreePath: true,
    expect: true, operation: true, harness: true, sessionRef: true,
  });
  const progressSchema = inputSchema.pick({
    workflow: true, plan: true, progress: true, file: true, expect: true, operation: true, harness: true, sessionRef: true,
  });
  const issueAddSchema = inputSchema.pick({
    workflow: true, plan: true, entries: true, file: true, expect: true, operation: true, sessionRef: true, harness: true,
  });
  const issueCloseSchema = inputSchema.pick({
    workflow: true, plan: true, issue: true, disposition: true, expectIssue: true, evidence: true, file: true, expect: true,
    operation: true, sessionRef: true, harness: true,
  });
  const findingsCleanup = command<PlanInput, unknown>({
    id: "plan.findings-cleanup",
    cli: {
      path: ["plan", "findings-cleanup"],
      arguments: [{ key: "planId", required: true, variadic: false }],
      options: [
        { key: "harness", flags: "--harness <path>", required: false, help: "Control harness root directory containing store.db and issues." },
        { key: "mode", flags: "--mode <mode>", required: false, help: "Gate mode override (zero-residual | allow-residual)." },
      ],
    },
    input: z.object({ planId: z.string().min(1), harness: z.string().optional(), mode: z.enum(["zero-residual", "allow-residual"]).optional() }),
    output: commandEnvelopeSchema,
    effects: ["read", "validate"],
    description: "Enforce the findings-cleanup gate against the issue store.",
    async execute(input, context) {
      const parsed = z.object({ planId: z.string().min(1), harness: z.string().optional(), mode: z.enum(["zero-residual", "allow-residual"]).optional() }).safeParse(input);
      if (!parsed.success) {
        return refusalEnvelope({ command: "plan.findings-cleanup", status: "usage", code: "command.invalid-input", exitCode: 2, message: "Invalid input.", diagnostics: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), code: issue.code, message: issue.message })) });
      }
      try {
        const harnessDir = resolveProcessHarnessDir(context.cwd, parsed.data.harness) ?? context.cwd;
        const gate = await findingsCleanupGate({ harnessDir }, parsed.data.planId, parsed.data.mode ? { mode: parsed.data.mode } : undefined);
        return gate.ok
          ? ok("plan.findings-cleanup", { planId: parsed.data.planId, violations: [], collaboration: gate.collaboration })
          : refusalEnvelope({
              command: "plan.findings-cleanup",
              status: "refused",
              code: gate.violations[0]?.code ?? "findings.cleanup-refused",
              exitCode: 1,
              message: "Findings cleanup gate failed",
              details: { violations: gate.violations, collaboration: gate.collaboration },
              recovery: "Resolve each reported findings-cleanup violation, then rerun mstar plan findings-cleanup <plan-id>.",
            });
      } catch (error) {
        const facts = engineErrorFacts(error);
        if (facts.code === undefined) return unexpectedThrowFailure("plan.findings-cleanup", error, context);
        return refusalEnvelope({
          command: "plan.findings-cleanup",
          status: "refused",
          code: facts.code,
          exitCode: 1,
          message: error instanceof Error ? error.message : String(error),
          details: facts.details ?? {},
          recovery: "Correct the reported findings-cleanup problem, then rerun mstar plan findings-cleanup <plan-id>.",
        });
      }
    },
  });
  return [...commandNames.map((verb) => {
    const id = `plan.${verb}`;
    const help = optionHelpFor(verb);
    const verbSchema = verb === "prepare" ? prepareSchema
      : verb === "progress" ? progressSchema
        : verb === "issue-add" ? issueAddSchema : issueCloseSchema;
    const verbKeys = Object.keys(verbSchema.shape);
    return command<PlanInput, unknown>({
      id,
      cli: {
        path: ["plan", verb],
        arguments: [],
        options: [
          ...verbKeys.map((key) => {
            const optionHelp = help[key];
            return {
              key,
              flags: `--${key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)} <value>`,
              required: false,
              ...(optionHelp === undefined ? {} : { help: optionHelp }),
            };
          }),
          { key: "sessionId", flags: "--session-id <value>", required: false, context: "sessionId" as const, help: "Acquired coordinator session identity override (defaults to inherited env)." },
        ],
      },
      input: verbSchema,
      payloads: Object.fromEntries(
        (payloadByVerb[verb] ?? []).map((field) => [field, {
          schema: payloadSchemaFor(field),
          ...(verb === "progress" ? { registryName: "PlanProgress" } : {}),
        }]),
      ),
      output: commandEnvelopeSchema,
      effects: writeCommands[verb] === true ? ["write"] : ["read"],
      // see packages/commands/src/admission.ts (admitCommandInput): the usage refusal
      // states the family's own recovery for this verb.
      ...(verb === "progress" ? { usageRecovery: PROGRESS_RECOVERY } : {}),
      description: verb === "prepare"
        ? "Prepare ordinary revisable plan execution configuration: source worktree/branch, acceptance gate and findings cleanup for one plan row; --protect-worktree-path and --unprotect-worktree-path edit that row's cleanup keep-claim in a call of their own."
        : `Coordinator plan ${verb} operation; the engine enforces workflow/plan addressing, state and concurrency guards.`,
      execute: (input, context) => executePlan(id, input, context),
    });
  }), findingsCleanup];
}
