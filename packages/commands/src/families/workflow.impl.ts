import { execFileSync } from "node:child_process";
import { lstatSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { mutateExecutionWorkflow, reopenExecutionWorkflow } from "@mstar-harness/engine/application";
import { WORKFLOW_DELIVERY_KINDS, WORKFLOW_LIFECYCLE_STATUSES, WORKFLOW_OPERATION_CHECKOUT_STATES, canonicalTarget, extractFrontmatterAndBody, parseDocumentFrontmatterEntries, resolveIterationDir, resolvePlanDir, resolveProcessHarnessDir, redactSecrets } from "@mstar-harness/engine/kernel";
import type { ActivationAttestation, ExecutionIdentity, ExecutionToken, WorkflowDeliveryEvidence, WorkflowExecutionOperation, WorkflowExecutionPolicy, WorkflowOperationCheckoutState } from "@mstar-harness/engine/kernel";
import { PREPARE_PHASE, adoptTerminalWorkflow, assertPlanAdmission, createFsStore, decodeExecutionSessionRef, derivePlanRegistration, discardExecutionWorkflow, executionContextFor, holdsLiveCoordinatorSession, isMissingPlanDocumentError, parseCompassFrontmatterText, readExecutionAuthority, readExecutionState, readInactiveCoordinatorSessions, readOperationReceipt, lookupRegistrationRetry, readRegistrationIntent, promotionGapDisposition, registerShippedExecution, registrationReceiptData, repairTerminalDeliveryEvidence, setArtifactStore, stableJson, validateCompassFrontmatter } from "@mstar-harness/engine/workflow";
import type { RegistrationWorkflow } from "@mstar-harness/engine/workflow";
import { activationAttestationDocumentConstraints, activationAttestationDocumentSchema } from "../activation-attestation.js";
import { unexpectedThrowFailure } from "./family-refusal.js";
import { refusalEnvelope } from "../envelope.js";
import { IDENTITY_SUPPLIES, withLeafSeat } from "../identity-supplies.js";
import { closedReplacementFacts, registerArgv, replacementRegistrationArgv, type RegisterFacts, type ReplacementFacts } from "../replacement-registration.js";
import { bindArgv, recoverArgv, scopedNext, statusRead, statusReadThen, terminalRepairStep, type NavigationScope } from "./navigation.js";
import { formatRecoveryArgv } from "../refusal-recovery.js";
import type { CommandEnvelope, InvocationContext } from "../types.js";
import {
  IDENTITY_RECOVERY,
  transitions,
  workflowExecutionPolicySchema,
  type WorkflowInput,
} from "./workflow.js";

/**
 * see docs/specs/architecture/store-authority.md
 * The execution half of the workflow family: every async verb body, the
 * coordinator navigation helpers and the refusal machinery. Only
 * `./workflow.js` reaches it, through the asynchronous `execute` boundary.
 */
type Call = Readonly<{
  context: InvocationContext;
  harness: string | undefined;
  register?: RegisterFacts;
  /** The absolute document the caller supplied on an adoption; its retry re-presents it.
   * see packages/engine/src/domains/workflow/execution-store.ts (adoptTerminalWorkflow) */
  attestation?: string;
  /** The caller selected the terminal `workflow evidence --reason` repair; its retry keeps the route.
   * see packages/engine/src/domains/workflow/execution-discard.ts (repairTerminalDeliveryEvidence) */
  terminalEvidence?: boolean;
  /** The caller selected `workflow resume --adopt` rather than reopen.
   * see packages/commands/src/families/workflow.impl.ts (workflow.resume.adopt) */
  adopt?: boolean;
}>;

/** The invocation facts every continuation is scoped with; see packages/commands/src/families/navigation.ts (NavigationScope). */
function scopeOf(call: Call): NavigationScope {
  return {
    cwd: call.context.cwd,
    sessionId: call.context.sessionId,
    sessionIdSource: call.context.sessionIdSource,
    harness: call.harness,
  };
}

/** The selected document's own H1, read through the registration resolver: no document edit is implied.
 * see packages/engine/src/domains/workflow/workflow.ts (derivePlanRegistration) */
function canonicalTitle(facts: RegisterFacts | undefined): string | undefined {
  if (facts?.planFile === undefined) return undefined;
  try {
    // see packages/engine/src/domains/workflow/workflow.ts (derivePlanRegistration: the declared title is a constraint, the heading the authority)
    return derivePlanRegistration({
      harnessDir: facts.harnessDir,
      plan: { ...(facts.planId === undefined ? {} : { id: facts.planId }), file: facts.planFile },
    }).plan.title;
  } catch {
    return undefined;
  }
}

async function recordedHolder(call: Call, workflow: string): Promise<string | undefined> {
  if (workflow.startsWith("<")) return undefined;
  const root = resolveProcessHarnessDir(call.context.cwd, call.harness);
  if (root === null) return undefined;
  try {
    return (await readInactiveCoordinatorSessions({ harnessDir: root }, workflow)).at(-1);
  } catch {
    // see packages/engine/src/domains/workflow/execution-store.ts (readInactiveCoordinatorSessions): the reopen just committed against this root, so an unreadable row set leaves the bind fallback.
    return undefined;
  }
}

/** The seat a running lifecycle projects: a caller who is not the holder can only
 * replace it through the recovery naming that holder, a free seat takes the bind,
 * and an unreadable authority proves neither — it is never read as free.
 * see packages/engine/src/domains/workflow/execution-store.ts (readWorkflowView: coordinator is the ACTIVE session row) */
type Seat = "free" | "unreadable" | Readonly<{ holder: string }>;

async function coordinatorSeat(call: Call, workflow: string): Promise<Seat> {
  if (workflow.startsWith("<")) return "unreadable";
  const root = resolveProcessHarnessDir(call.context.cwd, call.harness);
  if (root === null) return "unreadable";
  try {
    const authority = await readExecutionAuthority({ harnessDir: root }, { workflowId: workflow });
    const held = "workflows" in authority.data
      ? authority.data.workflows.find((entry) => entry.state.id === workflow)?.coordinator?.sessionId
      : undefined;
    return typeof held === "string" && held !== "" ? { holder: held } : "free";
  } catch {
    // A failed read is not an empty seat: one unrelated damaged row refuses the whole graph.
    // see packages/engine/src/domains/workflow/execution-read.ts (readExecutionAuthority)
    return "unreadable";
  }
}

async function workflowNext(id: string, workflowId: unknown, data: unknown, call: Call): Promise<string[][] | undefined> {
  const scope = scopeOf(call);
  const workflow = typeof workflowId === "string" && workflowId !== "" ? workflowId : "<workflow-id>";
  // Registration and reopen leave a running lifecycle whose seat may already be
  // held: the bind is lawful only for an identified caller the store does not
  // already bind elsewhere.
  // see packages/engine/src/domains/workflow/execution-store.ts (bindExecutionSession)
  if (id === "plan.run" || id === "workflow.resume.reopen") {
    // A different LIVE holder keeps the seat across a reopen: only recovery replaces it.
    // see packages/engine/src/application/execution-workflow.ts (reopenExecutionWorkflow preserves the coordinator binding)
    const held = (data as { data?: { workflows?: Array<{ state?: { id?: unknown }; coordinator?: { sessionId?: unknown } | null }> } } | null)
      ?.data?.workflows?.find((entry) => entry.state?.id === workflowId)?.coordinator?.sessionId;
    if (typeof held === "string" && held !== "" && held !== call.context.sessionId) return scopedNext([recoverArgv(workflow, held)], scope);
    // No projection means no live seat: adoption kept the former holder's
    // revoked row, which the bind and the creator fence both refuse.
    // see packages/engine/src/domains/workflow/execution-store.ts (adoptTerminalWorkflow revokes the holder row)
    const revoked = id === "workflow.resume.reopen" && (held === undefined || held === "")
      ? await recordedHolder(call, workflow)
      : undefined;
    // Lawful from a distinct replacement identity, states a NEW --session-id.
    // see packages/engine/src/application/execution-workflow.ts (recoverExecutionCoordinator: self-settlement)
    if (revoked !== undefined) return scopedNext([recoverArgv(workflow, revoked)], scope);
    // An anonymous caller has no identity to bind with, and the bind refuses
    // without one; the identity step comes first.
    // see packages/commands/src/families/plan.ts (plan.bind requires an acquired identity)
    if (call.context.sessionId === undefined) return scopedNext([bindArgv(workflow, "<session-id>")], scope);
    return scopedNext([bindArgv(workflow)], scope);
  }
  // A terminal close leaves the registry, so its status comes from the terminal projection.
  // see packages/engine/src/domains/workflow/execution-store.ts (ExecutionState: the receipt carries the resulting lifecycle)
  const state = (data as {
    data?: {
      workflows?: Array<{ state?: { id?: unknown; status?: unknown }; coordinator?: { sessionId?: unknown } | null }>;
      terminalUnregistered?: Array<{ id?: string; status?: string }>;
      terminalAdoptions?: Array<{ id?: string; status?: string }>;
    };
  } | null)?.data;
  const status = state?.workflows?.find((entry) => entry.state?.id === workflowId)?.state?.status
    ?? [...(state?.terminalUnregistered ?? []), ...(state?.terminalAdoptions ?? [])].find((entry) => entry.id === workflowId)?.status;
  // Adoption terminalizes a never-closed header to stopped, and only a completed
  // header admits the unregistered close replay.
  // see packages/engine/src/domains/workflow/execution-store.ts (adoptTerminalWorkflow)
  if (id === "workflow.resume.adopt") {
    return scopedNext([status === "failed" || status === "stopped"
      ? ["mstar", "workflow", "resume", "--workflow", workflow, "--reason", "<text>"]
      : ["mstar", "workflow", "close", "--workflow", workflow, "--reason", "<text>"]], scope);
  }
  switch (status) {
    case "running":
      return scopedNext([["mstar", "plan", "status", "--workflow", workflow, "--plan", "<plan-id>"]], scope);
    case "paused":
      // A paused lifecycle is resumed; a plan read on it is refused anyway.
      // see packages/engine/src/application/execution-workflow.ts (assertRunningWorkflow)
      return scopedNext([["mstar", "workflow", "resume", "--workflow", workflow, "--reason", "<text>"]], scope);
    case "failed":
    case "stopped":
      return scopedNext([["mstar", "workflow", "resume", "--workflow", workflow, "--reason", "<text>"]], scope);
    case "completed": {
      // The closed header's own kind and anchors decide what its replacement
      // must restate; a bare register refuses an incomplete declaration.
      // see packages/engine/src/domains/workflow/workflow.ts (assertDeliveryRegistrationCoherence)
      const facts = await closedReplacementFacts(call.context.cwd, call.harness, workflow === "<workflow-id>" ? undefined : workflow);
      return scopedNext([replacementRegistrationArgv(facts)], scope);
    }
    default:
      return undefined;
  }
}

// see packages/engine/src/application/execution-workflow.ts (reopenExecutionWorkflow guards): the continuation keys on the structured cause, and undefined means the repair is not argv — the recovery states it.
export async function workflowRefusedNext(
  id: string,
  code: string,
  details: Record<string, unknown> | undefined,
  addressedWorkflow: unknown,
  call: Call,
  replacement: ReplacementFacts | undefined,
): Promise<string[][] | undefined> {
  const scope = scopeOf(call);
  const workflow = typeof details?.workflow_id === "string" && details.workflow_id !== ""
    ? details.workflow_id
    : typeof addressedWorkflow === "string" && addressedWorkflow !== "" ? addressedWorkflow : "<workflow-id>";
  // The discard's own refusals: each names a different recovery surface, and
  // none of them is a generic retry of the same verb.
  // see packages/engine/src/domains/workflow/execution-discard.ts (discardRefusal)
  if (code === "workflow.discard-not-terminal" || code === "workflow.cleanup-not-terminal") {
    // A terminal header leaves only its registry row: the runnable repair is the
    // same terminal outcome replayed, which restates it and drops the row. A
    // non-terminal header still owes the lifecycle close itself.
    // see packages/engine/src/application/execution-workflow.ts (residueRepair)
    const status = details?.status;
    if (details?.registry_present === true && (status === "completed" || status === "failed" || status === "stopped")) {
      return scopedNext([status === "completed"
        ? ["mstar", "workflow", "close", "--workflow", workflow]
        : ["mstar", "workflow", "close", "--workflow", workflow, "--outcome", status, "--reason", "<text>"]], scope);
    }
    return scopedNext([["mstar", "workflow", "close", "--workflow", workflow, "--reason", "<text>"]], scope);
  }
  if (code === "workflow.discard-promotion-missing") {
    const missing = Array.isArray(details?.missing) ? details.missing.filter((entry): entry is string => typeof entry === "string") : [];
    // Only a missing development delivery block is repairable on the terminal
    // header; a row, kind or registration gap has no mutating route at all.
    // see packages/engine/src/domains/workflow/execution-discard.ts (promotionGapDisposition)
    if (promotionGapDisposition(missing) !== "delivery-block") return undefined;
    return scopedNext([["mstar", "workflow", "evidence", "--workflow", workflow, "--reason", "<text>",
      "--file", "<absolute-json>"]], scope);
  }
  if (code === "workflow.evidence-terminal-refused") {
    // Each refusal cause names its own route: a still-ACTIVE header continues
    // through the ordinary evidence route, a failed or stopped one is discarded,
    // and only payload errors replay the same terminal repair.
    // see packages/engine/src/domains/workflow/execution-discard.ts
    const cause = details?.cause;
    if (cause === "not-terminal") {
      return scopedNext([["mstar", "workflow", "evidence", "--workflow", workflow, "--file", "<absolute-json>"]], scope);
    }
    // A failed or stopped lifecycle promoted nothing, so it is discarded directly.
    // see packages/engine/src/domains/workflow/execution-discard.ts (terminalEvidenceRefusal not-completed)
    if (cause === "not-completed") {
      return scopedNext([["mstar", "workflow", "cleanup", "--workflow", workflow, "--reason", "<text>"]], scope);
    }
    if (cause === "already-recorded") {
      // see packages/commands/src/families/navigation.ts (terminalRepairStep):
      // absent promotion-gap facts are unknown, never a reason to advertise a write.
      const step = terminalRepairStep(details);
      if (step === "discard") {
        return scopedNext([["mstar", "workflow", "cleanup", "--workflow", workflow, "--reason", "<text>"]], scope);
      }
      return step === "retry"
        ? scopedNext([["mstar", "workflow", "evidence", "--workflow", workflow, "--reason", "<text>", "--file", "<absolute-json>"]], scope)
        : undefined;
    }
    if (cause === "unexpected-member" || cause === "missing-compound") {
      return scopedNext([["mstar", "workflow", "evidence", "--workflow", workflow, "--reason", "<text>", "--file", "<absolute-json>"]], scope);
    }
    return undefined;
  }
  if (code === "workflow.discard-composite-open") {
    const prepared = Array.isArray(details?.prepared_operations)
      ? details.prepared_operations.filter((entry): entry is string => typeof entry === "string")
      : [];
    return scopedNext([["mstar", "store", "composite-abandon", "--operation", prepared[0] ?? "<operation-id>",
      "--operator", "<name>", "--reason", "<text>"]], scope);
  }
  if (code === "workflow.discard-unknown") return undefined;
  // Each verb is its own literal arm: the command position is never a runtime value.
  // see scripts/lint-refusal-quality.ts (tokenAlternatives identifier arm)
  const evidenceArgv = (): string[][] =>
    [["mstar", "workflow", "evidence", "--workflow", workflow, "--file", "<absolute-json>"]];
  if (code === "workflow.reopen-completed") {
    return scopedNext([replacementRegistrationArgv(replacement)], scope);
  }
  // A retired integration anchor is never resurrected; further work registers
  // a replacement under the current shape.
  // see packages/engine/src/application/execution-workflow.ts (workflow.reopen-retired-anchor)
  if (code === "workflow.reopen-retired-anchor") {
    return scopedNext([replacementRegistrationArgv(replacement)], scope);
  }
  if (code === "workflow.reopen-not-terminal") {
    if (details?.status === "paused") return scopedNext([["mstar", "workflow", "resume", "--workflow", workflow, "--reason", "<text>"]], scope);
    if (details?.status !== "running") return undefined;
    // A running lifecycle needs no reopen, and the seat decides the step: this
    // caller's own held seat takes the bind (which resolves the root this call
    // named — `status validate` now names the resolved harness), a different live
    // holder can only be replaced by the audited recovery naming it, and a bind
    // from this identity would be refused.
    // see packages/engine/src/domains/workflow/execution-store.ts (bindExecutionSession: a live holder is never replaced by a bind)
    const seat = await coordinatorSeat(call, workflow);
    if (seat === "unreadable") return undefined;
    if (seat !== "free") {
      // see packages/engine/src/domains/workflow/execution-store.ts (readWorkflowView: the ACTIVE session row is the seat):
      // the live seat alone decides, so a revoked predecessor row is history once
      // a recovered holder owns it, never a second replacement this caller would
      // advertise against itself.
      return seat.holder === call.context.sessionId
        ? scopedNext([bindArgv(workflow)], scope)
        : scopedNext([recoverArgv(workflow, seat.holder)], scope);
    }
    // A FREE seat can still be an adopted workflow whose holder row was revoked:
    // neither the bind nor the creator fence can install a later caller, so the
    // refused reopen takes the same decision as a successful one instead of
    // advertising a bind that cannot run.
    // see packages/engine/src/domains/workflow/execution-store.ts (adoptTerminalWorkflow revokes the holder row)
    const revoked = await recordedHolder(call, workflow);
    if (revoked !== undefined) return scopedNext([recoverArgv(workflow, revoked)], scope);
    // An anonymous caller has no identity to bind with.
    // see packages/commands/src/families/plan.ts (plan.bind requires an acquired identity)
    if (call.context.sessionId === undefined) return scopedNext([bindArgv(workflow, "<session-id>")], scope);
    return scopedNext([bindArgv(workflow)], scope);
  }
  // The selected document's H1 is the title authority; the correction restates it
  // on the same registration, which is why the retry reads that document.
  // see packages/engine/src/domains/workflow/workflow.ts (derivePlanRegistration)
  if (code === "workflow.register.title-constraint") {
    const title = canonicalTitle(call.register);
    if (title === undefined) return undefined;
    return scopedNext([registerArgv(call.register)], scope);
  }
  // Standalone plan delivery checks are separate from iteration-only PHASE6_*
  // close checks: each missing member names its own standalone repair and never
  // advertises iteration delivery-snapshot commands.
  // see packages/engine/src/domains/workflow/workflow.ts (consultDeliveryEvidence)
  if (
    code === "coordination.invalid-transition"
    && typeof details?.code === "string"
    && (details.code.startsWith("PLAN_DELIVERY_") || details.code.startsWith("PHASE6_"))
  ) {
    if (details.code === "PLAN_DELIVERY_EVIDENCE_INCOMPLETE") {
      const missing = Array.isArray(details.missing) ? details.missing.filter((entry): entry is string => typeof entry === "string") : [];
      if (missing.some((entry) => entry.startsWith("completion_policy"))) {
        return scopedNext([["mstar", "workflow", "close", "--workflow", workflow, "--outcome", "failed", "--reason", "<text>"]], scope);
      }
      if (missing.includes("branch.work") || missing.includes("branch.target")) {
        return scopedNext([["mstar", "workflow", "config", "--workflow", workflow,
          ...(missing.includes("branch.work") ? ["--branch-work", "<branch>"] : []),
          ...(missing.includes("branch.target") ? ["--branch-target", "<branch>"] : []),
          "--reason", "<text>"]], scope);
      }
      return scopedNext(evidenceArgv(), scope);
    }
    if (details.code === "PLAN_DELIVERY_KIND_UNREGISTERED") {
      return scopedNext([["mstar", "workflow", "close", "--workflow", workflow, "--outcome", "failed", "--reason", "<text>"]], scope);
    }
    if (details.code === "PLAN_DELIVERY_MERGE_UNPROVEN") {
      return undefined;
    }
    // The accepted-snapshot repair applies only where the engine proved a running
    // iteration carries a replaceable floor; a rewritten landed layer advertises
    // the explicit recovery only when the engine proved that branch instead.
    // see packages/engine/src/domains/workflow/coordination.ts (snapshotRepairAdmissibility)
    if (details.code === "PHASE6_DELIVERY_MERGE_UNPROVEN") {
      if (details.snapshot_repair_supported === true) {
        return scopedNext([["mstar", "workflow", "delivery-snapshot", "--workflow", workflow,
          "--head-ref", "<ref>", "--head-sha", "<sha>", "--reason", "<text>"]], scope);
      }
      if (details.snapshot_rewrite_supported !== true) return undefined;
      return scopedNext([["mstar", "workflow", "delivery-snapshot", "--workflow", workflow,
        "--head-ref", "<ref>", "--head-sha", "<sha>", "--accept-rewritten", "--reason", "<text>"]], scope);
    }
    return undefined;
  }
  // A close before its rows are Done continues at the row read the refusal names.
  // see packages/engine/src/application/execution-workflow.ts (applyLifecycleTransition)
  if (code === "coordination.invalid-transition" && Array.isArray(details?.not_done)) {
    return scopedNext([["mstar", "plan", "status", "--workflow", workflow, "--plan", "<plan-id>"]], scope);
  }
  // A recovery naming a revoked predecessor is refused while a DIFFERENT live
  // holder owns the workflow: the holder's own reference or an audited recovery
  // naming THAT holder is the way back, never this row.
  // see packages/engine/src/application/execution-workflow.ts (recoverExecutionCoordinator)
  if (code === "coordination.invalid-transition" && typeof details?.holder === "string" && details.holder !== "") {
    return scopedNext([recoverArgv(workflow, details.holder)], scope);
  }
  // The caller's own coordinator row is suspended, revoked or absent.
  // see packages/engine/src/domains/workflow/execution-store.ts (liveSession)
  if (code === "execution.session-unavailable") {
    if (typeof details?.holder === "string" && details.holder !== "") return scopedNext([recoverArgv(workflow, details.holder)], scope);
    const prior = typeof details?.row_state === "string" && typeof details?.session_id === "string" ? details.session_id : undefined;
    // The union is at the list level: each arm is one direct imported builder entry,
    // the sanctioned opaque-boundary shape.
    // see scripts/lint-refusal-quality.ts (entry opacity)
    return scopedNext(prior === undefined ? [bindArgv(workflow)] : [recoverArgv(workflow, prior)], scope);
  }
  const readFailure = /^E[A-Z0-9]+$/.test(code);
  if (code === "workflow.evidence.file-malformed" || (readFailure && id === "workflow.evidence")) {
    return scopedNext(call.terminalEvidence
      ? [["mstar", "workflow", "evidence", "--workflow", workflow, "--reason", "<text>", "--file", "<absolute-json>"]]
      : evidenceArgv(), scope);
  }
  // The engine refused the SUPPLIED attestation or blocked the activation on
  // it; the same verb without --attestation lets the engine generate the
  // document from its own recorded facts.
  // see packages/engine/src/domains/workflow/execution-store.ts (adoptTerminalWorkflow) and
  // packages/engine/src/application/store-activation.ts (attestationRefusal)
  if (code === "store.attestation-invalid" || code === "store.activation-blocked") {
    return id === "workflow.resume"
      ? call.adopt === true
        ? scopedNext([["mstar", "workflow", "resume", "--adopt", "--workflow", workflow, "--reason", "<text>"]], scope)
        : scopedNext([["mstar", "workflow", "resume", "--workflow", workflow, "--reason", "<text>"]], scope)
      : undefined;
  }
  const attestationRefused = code === `${id}.attestation-unreadable` || code === `${id}.attestation-malformed` || readFailure;
  if (attestationRefused) {
    return id === "workflow.resume"
      ? call.adopt === true
        ? scopedNext([["mstar", "workflow", "resume", "--adopt", "--workflow", workflow, "--reason", "<text>"]], scope)
        : scopedNext([["mstar", "workflow", "resume", "--workflow", workflow, "--reason", "<text>"]], scope)
      : undefined;
  }
  // see packages/engine/src/domains/workflow/execution-store.ts (adoptTerminalWorkflow: omitted --expect derives the revision)
  if (code === "execution.adoption-refused" && details?.adoption_refusal === "active-session-proof-incomplete") {
    // The supplied document is the caller's own evidence: the retry re-presents
    // THAT file and extends its stop list, never an unsigned one the engine would
    // then generate for it.
    // see packages/engine/src/application/store-activation.ts (attestationRefusal)
    return scopedNext([["mstar", "workflow", "resume", "--adopt", "--workflow", workflow, "--reason", "<text>",
      ...(call.attestation === undefined ? [] : ["--attestation", call.attestation])]], scope);
  }
  if (code === "execution.header-revision-conflict") {
    // Terminal-header revisions are shared by discard, adoption and the
    // terminal evidence repair; the retry is the verb that was attempted.
    // see packages/engine/src/domains/workflow/execution-discard.ts
    if (id === "workflow.evidence") {
      // The re-read and the retry it makes runnable both address the store this
      // call resolved; a root that cannot be resolved publishes no continuation.
      // see packages/commands/src/families/navigation.ts (statusReadThen)
      return statusReadThen(scope, ["mstar", "workflow", "evidence", "--workflow", workflow, "--reason", "<text>", "--file", "<absolute-json>"]);
    }
    return scopedNext([id === "workflow.cleanup"
      ? ["mstar", "workflow", "cleanup", "--workflow", workflow, "--reason", "<text>"]
      : ["mstar", "workflow", "resume", "--adopt", "--workflow", workflow, "--reason", "<text>"]], scope);
  }
  if (code === "collaboration.mode-unavailable") return undefined;
  // A running lifecycle's token is published; a terminal header's is not, so the
  // reopen's own omitted expectation is the only repair.
  // see packages/engine/src/domains/workflow/execution-store.ts (assertExecutionToken)
  if (code === "execution.stale-token") {
    if (id === "workflow.resume") return scopedNext([["mstar", "workflow", "resume", "--workflow", workflow, "--reason", "<text>"]], scope);
    // The current token is published by `status validate`, which now names the
    // addressed root; a foreign invocation reads that store through --harness.
    // see packages/commands/src/families/navigation.ts (statusRead)
    const read = statusRead(scope, ["mstar", "status", "validate"]);
    // see packages/commands/src/families/navigation.ts (scopedNext) — an unresolved named root yields undefined.
    return read?.length === 0 ? undefined : scopedNext(read, scope);
  }
  return undefined;
}

function ok<T>(id: string, data: T, next?: string[][]): CommandEnvelope<T> {
  return { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data, ...(next === undefined ? {} : { next }) };
}

class WorkflowInputError extends Error {}
function engineRecoveryText(
  id: string,
  code: string,
  message: string,
  details: Record<string, unknown> | undefined,
  adoptionRefusal: string | undefined,
  proofIncomplete: boolean,
  promotionBlockIsRepairable: boolean,
  workflow: string,
  quotedControlRoot: string,
  posixReadFailure: boolean,
  terminalEvidence: boolean | undefined,
  adopt: boolean | undefined,
): string {
  const recovery = proofIncomplete
    ? `Omit --attestation and the engine GENERATES the settlement document from the addressed holder rows itself, naming the listed ACTIVE coordinator session(s) in details.active_holder_sessions, and records it with the adoption — that is the supported default. Alternatively, add each listed session to the supplied document's stoppedSessions with state "stopped" or "reloaded" and retry. The refusal details include the full attestationContract schema and constraints; rows outside the addressed workflow are never settled.`
    : adoptionRefusal === "self-settlement"
        ? "A supplied proof must never name the invoking session as stopped or reloaded. Omit --attestation and the engine generates the settlement document from the addressed holder rows itself — it relinquishes the invoking session's own ACTIVE row without a stop claim and attests any other ACTIVE holder(s); alternatively, remove the invoking session from the supplied document's stoppedSessions while covering any other ACTIVE holder(s) with stopped or reloaded evidence."
        : code.startsWith("workflow.discard-")
          ? code === "workflow.discard-not-terminal"
            ? details?.registry_present === true && (details?.status === "completed" || details?.status === "failed" || details?.status === "stopped")
              ? details.status === "completed"
                ? `The header is completed and only the ACTIVE execution_registry row still names it: replay its own close with \`mstar workflow close --workflow ${workflow}${quotedControlRoot}\` to drop that row, then retry the discard.`
                : `The header is already terminal and only the ACTIVE execution_registry row still names it: replay its own close with \`mstar workflow close --workflow ${workflow} --outcome <status> --reason <text>${quotedControlRoot}\` to drop that row, then retry the discard.`
              : `Finish the lifecycle through \`mstar workflow close --workflow ${workflow} --reason <text>${quotedControlRoot}\`, then retry the discard once the header is terminal, unregistered, and its delivery promotion is recorded without a prepared composite operation open.`
            : code === "workflow.discard-promotion-missing"
              ? promotionBlockIsRepairable
                ? `Record the missing development delivery block with \`mstar workflow evidence --workflow ${workflow} --reason <text> --file <absolute-json>${quotedControlRoot}\` (positive header revision CAS), then retry the discard; the discard requires a terminal unregistered header with no remaining promotion gap and no prepared composite operation open.`
                : "No mutating repair exists for a terminal lifecycle's row, delivery-kind or registration gap: its rows are history and are never reopened or completed after the fact. Preserve the execution store as evidence and escalate to the operator or PM; the discard stays refused."
              : code === "workflow.discard-composite-open"
                ? `Abandon each listed prepared composite operation through \`mstar store composite-abandon --operation <operation-id> --operator <name> --reason <text>${quotedControlRoot}\`, then retry the discard; the discard requires a terminal unregistered header with its delivery promotion recorded and no prepared composite operation open.`
                : "No execution header remains under that id: an identical retry of a committed discard replays its recorded receipt, and a different operation id has nothing to remove. Confirm the id with `mstar status validate` against the harness named in details.harness when present."
          : code === "workflow.evidence-terminal-refused"
            ? details?.cause === "not-terminal"
              ? `This header is still running or still registered: omit --reason to record delivery evidence through the ordinary ACTIVE coordinator route (\`mstar workflow evidence --workflow ${workflow} --file <absolute-json>${quotedControlRoot}\`), or close the lifecycle first.`
              : details?.cause === "not-completed"
                ? `This terminal header did not complete and promoted nothing: discard its execution rows with \`mstar workflow cleanup --workflow ${workflow} --reason <text>${quotedControlRoot}\`; the discard requires a terminal unregistered header with no prepared composite operation open.`
                : details?.cause === "already-recorded"
                ? !Array.isArray(details.promotionGaps)
                  ? "The refusal published no promotion-gap facts, so a terminal repair cannot be proven admissible and no write is advertised. Re-read `mstar status validate`, preserve the execution store as evidence, and escalate to the operator or PM if no admissible repair appears."
                  : terminalRepairStep(details) === "escalate"
                    ? "The recorded evidence cannot be repaired into a promotion: non-delivery facts (a row status, completion record or registration anchor) still block it, and a terminal header never rewrites them. Preserve the execution store as evidence and escalate to the operator or PM; the repair and the discard stay refused."
                    : terminalRepairStep(details) === "discard"
                      ? `This terminal header already records \`compound\`, which is the whole development delivery rule; no replacement document is admissible, so the repair is spent. Proceed with \`mstar workflow cleanup --workflow ${workflow} --reason <text>${quotedControlRoot}\`, which consumes the recorded evidence; the discard requires a terminal unregistered header with no prepared composite operation open.`
                      : `Remove the recorded optional \`merge\` from the --file payload and retry the same \`mstar workflow evidence --workflow ${workflow} --reason <text> --file <absolute-json>${quotedControlRoot}\` supplying the missing \`compound\`; recorded evidence is preserved.`
                : details?.cause === "unexpected-member" || details?.cause === "missing-compound"
                  ? `Correct the --file payload and retry the same \`mstar workflow evidence --workflow ${workflow} --reason <text> --file <absolute-json>${quotedControlRoot}\`: only \`compound\` (and the optional \`merge\`) is accepted, and \`compound\` is required.`
                  : "Preserve the execution store as evidence and escalate to the operator or PM. A terminal header's row, delivery-kind or registration gap has no mutating repair, and the discard stays refused."
          : code === "workflow.register.title-constraint"
          ? "Use the title in the selected plan document's H1, or correct that document before registering."
          : code === "execution.header-revision-conflict"
            ? id === "workflow.evidence"
              ? "Re-read `mstar status validate` for the current header revision and retry the same `mstar workflow evidence --workflow <id> --reason <text> --file <absolute-json>`, or omit --expect so the engine derives the locked revision."
              : "Run `mstar status validate` and retry with its current header revision, or omit --expect to derive the current revision inside the guarded transaction."
            : code === "execution.adoption-refused" && message.includes("has no header to adopt")
              ? "The missing header cannot be adopted; create/register a new workflow through `mstar plan run --plan-file <absolute-plan.md>` with a plan document it can read."
              : code === "execution.adoption-refused" && message.includes("already registered")
                ? "Run `mstar workflow close --workflow <id> --reason <text>` through the existing registered-workflow close path under the ACTIVE coordinator holder's binding."
                : code === "execution.adoption-refused" && message.includes("already has a terminal-adoption record")
                  ? "Read `mstar status validate`; the existing terminal-adoption record is already the close receipt, so no further adoption is needed."
                  : id === "workflow.resume" &&
                      (code === `${id}.attestation-unreadable` ||
                        code === `${id}.attestation-malformed` || posixReadFailure)
                      ? adopt === true
                        ? "Correct the --attestation override path, or omit --attestation and let the adoption generate the settlement document from the addressed ACTIVE holder rows; `mstar schema --command workflow.resume` (payload contract adoptionAttestation) publishes the supplied document's structure and semantic constraints."
                        : "Correct the --attestation override path, or omit --attestation and let the reopen generate the recovery-scope document from its own recorded facts (operator = the calling session, authorizationRef = the replay id). A supplied document carries version, attestedAt, operator.actor, operator.authorizationRef and a stoppedSessions array (possibly empty); consumers is optional and ignored."
                    : (id === "workflow.evidence" || id === "workflow.execution-policy") &&
                      (code === `${id}.file-malformed` || posixReadFailure)
                      ? (id === "workflow.evidence"
                        ? terminalEvidence
                          ? "Correct the absolute JSON path supplied with --file, then retry the same terminal repair: `mstar workflow evidence --workflow <id> --reason <text> --file <absolute-json>` (positive header revision CAS)."
                          : "Correct the absolute JSON path supplied with --file, then retry mstar workflow evidence --workflow <id> --file <absolute-json>."
                        : "Correct the absolute delivery configuration input, then retry mstar workflow config --workflow <id> --branch-base <branch> --reason <text>.")
                      : code === "store.attestation-invalid" || code === "store.activation-blocked"
                        ? "The engine refused this supplied attestation. Omit --attestation to use the document the verb generates from its own recorded facts, or correct the file: `mstar schema --command workflow.resume` publishes the structural contract and semantic rules; the engine validator remains authoritative. Do not invent operator, consumer-readiness, or stop facts."
                        : code.startsWith("execution.adoption")
                          ? "Preserve the header and resolve the stated cause; re-read `mstar status validate` before retrying."
                          : id === "worktree.register.checkout"
                            ? `Record a LINKED checkout of this repository that no other owner holds — never the control checkout, this workflow's delivery checkout, a plan row's own checkout or another workflow's active claim. Create one with \`git worktree add --detach <fresh-path> <commit>\` and retry \`mstar worktree register --workflow ${workflow} --path <path> --purpose <purpose> --reason <text>${quotedControlRoot}\`; to free a path an existing record holds, release it with \`mstar worktree register --workflow ${workflow} --path <path> --purpose <purpose> --status released --reason <text>${quotedControlRoot}\` first.`
                            : undefined;
  return recovery ?? (code === "workflow.reopen-completed"
    ? "A completed lifecycle is never reopened and this route has no override: keep its recorded history and register a new lifecycle for further work (mstar plan run --plan-file <absolute-plan.md>)."
    : code === "workflow.reopen-not-terminal"
      ? "Read `mstar status validate`: only a failed or stopped lifecycle is reopened, and a running or paused one is already active."
      : "Run mstar status validate against the harness named in details.harness when present.");
}
async function engineRefusal(id: string, error: unknown, call: Call, workflowArg?: unknown): Promise<CommandEnvelope<never>> {
  if (error instanceof WorkflowInputError) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: error.message });
  const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : undefined;
  const message = error instanceof Error ? error.message : String(error);
  // The engine's shared path-component guard throws a plain Error for a hostile
  // workflow id. That is a caller-input refusal with a repair, not an internal
  // fault, so it keeps the register refusal contract instead of the classifier.
  // see packages/engine/src/kernel/path.ts (assertSafePathComponent)
  if (code === undefined && id === "plan.run" && message.includes("single safe path component")) {
    return refusalEnvelope({
      command: id,
      status: "refused",
      code: "workflow.invalid-id",
      exitCode: 1,
      message,
      recovery: "Pass --workflow with a single safe path component ([A-Za-z0-9._-]+, never `..` or a path separator), then rerun `mstar plan run --plan-file <absolute-plan.md>`.",
    });
  }
  // An uncoded throw carries no family code: the shared classifier owns the
  // failure facts and the abort fact.
  // see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
  if (code === undefined) return unexpectedThrowFailure(id, error, call.context);
  const details = error !== null && typeof error === "object" && "details" in error
    && error.details !== null && typeof error.details === "object" && !Array.isArray(error.details)
    ? error.details as Record<string, unknown>
    : undefined;
  // see docs/specs/architecture/store-authority.md — The structured facts of one settled-adoption refusal, when the engine
  // carries them: which ACTIVE holders it addressed and which settlement rule
  // refused. Keying the recovery on these facts (not on refusal wording) lets
  // the supported recovery name real targets.
  const adoptionRefusal = code === "execution.adoption-refused" && details !== undefined && typeof details.adoption_refusal === "string"
    ? details.adoption_refusal
    : undefined;
  const holders = details !== undefined && Array.isArray(details.active_holder_sessions)
    ? details.active_holder_sessions.filter((value): value is string => typeof value === "string")
    : [];
  const posixReadFailure = /^E[A-Z0-9]+$/.test(code);
  const proofIncomplete = adoptionRefusal === "active-session-proof-incomplete";
  // The promotion-gap disposition is named here so the recovery chain stays a
  // pure conditional expression the refusal-quality prover can evaluate arm by
  // arm; an inline IIFE would make the whole chain unprovable.
  // see scripts/lint-refusal-quality.ts
  const promotionMissingFacts = Array.isArray(details?.missing)
    ? details.missing.filter((entry): entry is string => typeof entry === "string")
    : [];
  const promotionBlockIsRepairable = code === "workflow.discard-promotion-missing" && details !== undefined
    && promotionGapDisposition(promotionMissingFacts) === "delivery-block";
  let controlRoot: string | null = null;
  try {
    controlRoot = resolveProcessHarnessDir(call.context.cwd, call.harness);
  } catch {
    controlRoot = null;
  }
  // Recovery prose names the addressed workflow and root whenever the refusal supplies them;
  // every dynamic value is shell-quoted through the shared renderer. see packages/commands/src/refusal-recovery.ts (formatRecoveryArgv)
  const rawWorkflow = typeof details?.workflow_id === "string" && details.workflow_id !== ""
    ? details.workflow_id
    : typeof workflowArg === "string" && workflowArg !== ""
      ? workflowArg
      : "<workflow-id>";
  const workflow = formatRecoveryArgv([rawWorkflow]);
  const quotedControlRoot = controlRoot === null ? "" : ` --harness ${formatRecoveryArgv([controlRoot])}`;
  const refusalDetails = details === undefined
    ? (controlRoot === null ? undefined : { harness: controlRoot })
    : {
        ...details,
        ...(controlRoot === null ? {} : { harness: controlRoot }),
        ...(proofIncomplete ? {
          attestationContract: {
            schema: activationAttestationDocumentSchema.toJSONSchema(),
            constraints: activationAttestationDocumentConstraints,
          },
        } : {}),
      };
  const supportedRecovery = engineRecoveryText(
    id, code, message, details, adoptionRefusal, proofIncomplete, promotionBlockIsRepairable,
    workflow, quotedControlRoot, posixReadFailure, call.terminalEvidence, call.adopt,
  );
  // The completed-lifecycle case is the one refusal whose continuation needs the
  // closed header's own registration facts, so they are read once here and the
  // continuation receives them instead of re-deriving them.
  // see packages/commands/src/replacement-registration.ts
  const replacement = code === "workflow.reopen-completed" || code === "workflow.reopen-retired-anchor"
    ? await closedReplacementFacts(call.context.cwd, call.harness, typeof workflowArg === "string" ? workflowArg : undefined)
    : undefined;
  return refusalEnvelope({
    command: id, status: "refused", code, exitCode: 1,
    message,
    details: refusalDetails ?? {},
    recovery: supportedRecovery,
    next: await workflowRefusedNext(id, code, details, workflowArg, call, replacement),
  });
}
function checkoutState(value: string): WorkflowOperationCheckoutState {
  if (!(WORKFLOW_OPERATION_CHECKOUT_STATES as readonly string[]).includes(value)) {
    throw new WorkflowInputError(
      `status must be one of ${WORKFLOW_OPERATION_CHECKOUT_STATES.join(" | ")} for an operation checkout; omit it to record the checkout as active`,
    );
  }
  return value as WorkflowOperationCheckoutState;
}

function checkoutReason(value: string | undefined): string {
  if (value === undefined || value.trim() === "") {
    throw new WorkflowInputError(
      "an operation checkout record needs --reason: the coordinator-facing justification of the record, refresh or release",
    );
  }
  return value;
}

function absolute(value: string | undefined, field: string): string {
  if (value === undefined || !path.isAbsolute(value)) throw new WorkflowInputError(`${field} must be an absolute path`);
  return value;
}


/**
 * see docs/specs/architecture/store-authority.md
 * The document is read here but validated by the engine. A malformed document
 * is reported with the parser's own grammatical cause and, only when the
 * parser actually reports one, its location.
 *
 * Not every quoted span is grammar. A supported runtime quotes source-derived
 * content after an unexpected/unrecognized diagnostic — the offending operand
 * (`Unexpected token 'F'`, `Unrecognized token '@'`, `Unexpected identifier
 * "<token>"`), in either quote style, plus the document excerpt Node appends
 * before `is not valid JSON` — and those spans are removed. The parser's own
 * Expected-delimiter/keyword grammar (`Expected '}'`, `Expected property name
 * or '}'`, `("'")`) is never introduced by those roles and is preserved. No
 * offset is invented when the parser reports none.
 */
function parseWorkflowJson<T>(text: string, label: string, code: string): T {
  try {
    return JSON.parse(text) as T;
  } catch (error) {
    const diagnostic = jsonParseDiagnostic(error);
    throw Object.assign(
      new Error(`${label} is not valid JSON (${diagnostic.cause}${diagnostic.location === undefined ? "" : ` at ${diagnostic.location}`})`),
      { code, details: { parser: diagnostic } },
    );
  }
}
/**
 * The transport mirror of the engine's declared `WorkflowExecutionPolicy`
 * (`packages/engine/src/domains/workflow/workflow.ts`). `policy` is parsed AND published through
 * this one schema, so `mstar schema --command workflow.execution-policy` states
 * the shape the `--file` route accepts — including the `plan_parallelism` set
 * the engine refuses anything outside of, taken from the engine's own
 * `PLAN_PARALLELISM_VALUES` so the accepted values have one authority and
 * cannot drift. `worktree_mode` / `push_policy` stay
 * accepted-but-opaque, and `passthrough` keeps the engine's own
 * `coordination.forbidden-field` guard as the authority on unknown keys: the
 * transport must not refuse them with a weaker message first.
 */
function parseWorkflowExecutionPolicy(text: string): WorkflowExecutionPolicy {
  const parsed = workflowExecutionPolicySchema.safeParse(
    parseWorkflowJson<unknown>(text, "execution policy file", "workflow.execution-policy.file-malformed"),
  );
  if (!parsed.success) {
    // see docs/specs/architecture/store-authority.md — The refusal names the offending member(s) as the file spells them; a
    // bare "needs a policy object" would hide which value the engine's closed
    // set rejected.
    const problems = parsed.error.issues
      .map((issue) => `${issue.path.length === 0 ? "policy" : issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new WorkflowInputError(`an execution-policy operation needs a policy object: ${problems}`);
  }
  return parsed.data;
}
function jsonParseDiagnostic(error: unknown): { cause: string; location?: string } {
  const message = error instanceof Error ? error.message : "";
  const position = message.match(/\bposition\s+(\d+)\b/i)?.[1];
  const lineColumn = message.match(/\bline\s+(\d+)\s+column\s+(\d+)\b/i);
  const location = position !== undefined
    ? `position ${position}`
    : lineColumn === null || lineColumn === undefined
      ? undefined
      : `line ${lineColumn[1]} column ${lineColumn[2]}`;
  const cause = message
    .replace(/^JSON Parse error:\s*/i, "")
    .replace(/^SyntaxError:\s*/i, "")
    // see docs/specs/architecture/store-authority.md — The document excerpt Node appends before `is not valid JSON` (a truncated
    // excerpt carries an embedded `...`). The clause carries raw document bytes,
    // so the marker and everything from its opening double quote onward is
    // dropped together.
    .replace(/[:,]?\s*"[\s\S]*is not valid JSON\s*$/i, "")
    .replace(/[,\s]+is not valid JSON\s*$/i, "")
    .replace(/\s+in JSON at position \d+(?:\s*\(line \d+ column \d+\))?/gi, "")
    .replace(/\s+at position \d+(?:\s*\(line \d+ column \d+\))?/gi, "")
    .replace(/\s*\(line \d+ column \d+\)/gi, "")
    // see docs/specs/architecture/store-authority.md — The operand a runtime quotes after `Unexpected token` / `Unexpected
    // identifier` / `Unrecognized token` is source-derived in EITHER quote style:
    // `Unexpected token 'F'` quotes the submitted character and `Unexpected
    // identifier "<token>"` quotes the submitted token. Drop the operand, keep
    // the diagnostic's own words. Expected-delimiter grammar is not introduced
    // by those roles, so it is never touched here.
    .replace(/\b(Unexpected token|Unexpected identifier|Unrecognized token)\b\s*('[^']*'|"[^"]*")/gi, "$1")
    .replace(/\s+/g, " ")
    .replace(/[\s,:;]+$/, "")
    .trim();
  const scrubbed = redactSecrets(cause === "" ? "syntax error" : cause).text;
  return { cause: scrubbed, ...(location === undefined ? {} : { location }) };
}

function readOperatorAttestation(documentPath: string, id: string, label: string): ActivationAttestation {
  let text: string;
  try { text = readFileSync(documentPath, "utf8"); }
  catch (error) {
    const cause = error instanceof Error ? error.message : String(error);
    const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code : `${id}.attestation-unreadable`;
    throw Object.assign(new Error(`the attestation document ${documentPath} could not be read: ${cause}`), { code });
  }
  try { return JSON.parse(text) as ActivationAttestation; }
  catch (error) {
    const diagnostic = jsonParseDiagnostic(error);
    throw Object.assign(
      new Error(`the attestation document ${documentPath} is not valid JSON (${diagnostic.cause}${diagnostic.location === undefined ? "" : ` at ${diagnostic.location}`}); --attestation must point at the operator's ${label} object`),
      { code: `${id}.attestation-malformed`, details: { parser: diagnostic } },
    );
  }
}

function deliveryAnchorWarnings(deliveryKind: string, base: string | undefined, work: string | undefined, target: string | undefined): string[] {
  if (deliveryKind !== "development" || work === undefined) return [];
  const warnings: string[] = [];
  if (work === target) {
    warnings.push(
      `--branch-work/--branch-target: both were recorded as ${JSON.stringify(work)}, so branch.work === branch.target and the anchors name no delivery PR. ` +
      "--branch-work is the branch the delivery PR comes from, normally the plan's own feature branch; " +
      "`mstar plan done` compares it with the plan row's recorded working branch. " +
      "Either anchor may be the wrong one: if branch.work is the real delivery branch, record the branch it merges into with `mstar workflow config --workflow <workflow-id> --branch-target <branch> --reason <text>`; " +
      "if branch.target is right, record the delivery branch instead with `mstar workflow config --workflow <workflow-id> --branch-work <branch> --reason <text>`.",
    );
  }
  if (base === work) {
    warnings.push(
      `--branch-base/--branch-work: both were recorded as ${JSON.stringify(work)}, so branch.base === branch.work and the delivery branch is the source of the change. ` +
      "--branch-base is the protected branch the work was created from, not the delivery branch; " +
      "`mstar plan done` compares branch.work with the plan row's recorded working branch. " +
      "Either anchor may be the wrong one: if branch.work is the real delivery branch, record its creation base with `mstar workflow config --workflow <workflow-id> --branch-base <branch> --reason <text>`; " +
      "if branch.base is the real creation base, record the delivery branch instead with `mstar workflow config --workflow <workflow-id> --branch-work <branch> --reason <text>`.",
    );
  }
  return warnings;
}

async function executeTransitionBody(transition: (typeof transitions)[number], input: WorkflowInput, context: InvocationContext): Promise<CommandEnvelope> {
  const id = transition.id;
{
      try {
        if (context.sessionId === undefined) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: `active workflow transition requires an acquired coordinator identity: ${IDENTITY_RECOVERY} (${IDENTITY_SUPPLIES}).` });
        const ref = input.sessionRef === undefined ? undefined : decodeExecutionSessionRef(input.sessionRef);
        const acquired = context.executionIdentity;
        const workflowId = input.workflow ?? acquired?.workflowId ?? ref?.workflowId;
        if (workflowId === undefined) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "workflow selector or minted workflow identity is required" });
        if (ref !== undefined && (ref.workflowId !== workflowId || ref.role !== "coordinator")) {
          return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "sessionRef must address the selected workflow's coordinator seat" });
        }
        if (acquired !== undefined && (acquired.workflowId !== workflowId || acquired.role !== "coordinator")) {
          return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "acquired caller identity does not address the selected coordinator workflow" });
        }
        const root = resolveProcessHarnessDir(context.cwd, input.harness);
        if (root === null) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "no control harness resolved; supply an absolute harness" });
        const operation: WorkflowExecutionOperation = transition.name === "phase"
          ? input.phase === undefined || input.compass === undefined || !path.isAbsolute(input.compass) ? (() => { throw new Error("phase requires phase and absolute compass") })() : { kind: "phase", phase: input.phase, compassPath: input.compass }
          : transition.name === "lifecycle"
            ? input.status === undefined || input.reason === undefined || !(WORKFLOW_LIFECYCLE_STATUSES as readonly string[]).includes(input.status) ? (() => { throw new Error("lifecycle requires a supported status and reason") })() : { kind: "lifecycle", status: input.status as never, reason: input.reason }
            : transition.name === "execution-policy"
              ? { kind: "execution-policy", policy: parseWorkflowExecutionPolicy(
                readFileSync(absolute(input.file, "file"), "utf8"),
              ) }
              : transition.name === "checkout"
                ? {
                  kind: "checkout",
                  path: canonicalTarget(absolute(input.path, "path")),
                  ...(input.purpose === undefined ? {} : { purpose: input.purpose }),
                  state: checkoutState(input.status ?? "active"),
                  reason: checkoutReason(input.reason),
                }
                : { kind: "delivery-worktree", path: canonicalTarget(absolute(input.path, "path")), ...(input.reason === undefined ? {} : { reason: checkoutReason(input.reason) }) };
        const identity = withLeafSeat((acquired ?? { source: context.host === undefined ? "local" : "host", sessionId: context.sessionId, workflowId, role: "coordinator" }), context);
        setArtifactStore(createFsStore(root));
        const operationId = input.operation ?? (transition.name === "checkout" || transition.name === "delivery-worktree"
          ? derivedWorktreeOperationId({
            workflow: workflowId,
            mode: transition.name === "checkout" ? "checkout" : "delivery",
            path: absolute(input.path, "path"),
            ...(transition.name === "checkout" ? {
              ...(input.purpose === undefined ? {} : { purpose: input.purpose }),
              state: input.status ?? "active",
              ...(input.reason === undefined ? {} : { reason: input.reason }),
            } : (input.reason === undefined ? {} : { reason: input.reason })),
          })
          : randomUUID());
        const applied = await mutateExecutionWorkflow(executionContextFor({ harnessDir: root }, identity), {
          workflowId,
          ...(ref === undefined ? {} : { session: ref }),
          ...(input.expect === undefined ? {} : { expected: input.expect as never }),
          operationId,
          operation,
        });
        return ok(id, applied, await workflowNext(id, workflowId, applied, { context, harness: input.harness }));
      } catch (error) {
        return await engineRefusal(id, error, { context, harness: input.harness }, input.workflow);
      }
    }
}

export async function executeWorkflow(commandId: string, input: WorkflowInput, context: InvocationContext): Promise<CommandEnvelope> {
  const transition = transitions.find((candidate) => commandId === candidate.id);
  if (transition !== undefined) return executeTransitionBody(transition, input, context);
  switch (commandId) {
    case "plan.run.register": {
{
      // The registration inputs are the request a title repair restates: the
      // selected document is re-read for the canonical H1, never edited.
      // see packages/engine/src/domains/workflow/workflow.ts (derivePlanRegistration)
      const call: Call = {
        context, harness: input.harness,
        register: {
          harnessDir: resolveProcessHarnessDir(context.cwd, input.harness) ?? "",
          ...(input.planId === undefined ? {} : { planId: input.planId }),
          ...(input.planFile === undefined ? {} : { planFile: input.planFile }),
          ...(input.deliveryKind === undefined ? {} : { deliveryKind: input.deliveryKind }),
          ...(input.branchBase === undefined ? {} : { branchBase: input.branchBase }),
          ...(input.branchWork === undefined ? {} : { branchWork: input.branchWork }),
          ...(input.branchTarget === undefined ? {} : { branchTarget: input.branchTarget }),
          ...(input.completionPolicy === undefined ? {} : { completionPolicy: input.completionPolicy }),
          ...(input.startedAt === undefined ? {} : { startedAt: input.startedAt }),
          ...(typeof input.expect === "string" ? { expect: input.expect } : {}),
          ...(input.operation === undefined ? {} : { operation: input.operation }),
        },
      };
      try {
        const required = [input.workflow, input.planId, input.planTitle, input.planFile, input.deliveryKind];
        if (required.some((value) => value === undefined || value.trim() === "")) return refusalEnvelope({ command: "plan.run", status: "usage", code: "command.invalid-input", exitCode: 2, message: "workflow, planId, planTitle, planFile and deliveryKind are required" });
        if (!(WORKFLOW_DELIVERY_KINDS as readonly string[]).includes(input.deliveryKind!)) return refusalEnvelope({ command: "plan.run", status: "usage", code: "command.invalid-input", exitCode: 2, message: `deliveryKind must be one of ${WORKFLOW_DELIVERY_KINDS.join(" | ")}` });
        const harnessDir = resolveProcessHarnessDir(context.cwd, input.harness);
        if (harnessDir === null) return refusalEnvelope({ command: "plan.run", status: "usage", code: "command.invalid-input", exitCode: 2, message: "harness dir not found; supply harness" });
        const branchWork = input.branchWork;
        const workflow: RegistrationWorkflow = { kind: "plan", workflowId: input.workflow!, options: { harnessDir, plan: { id: input.planId!, title: input.planTitle!, file: input.planFile! }, deliveryKind: input.deliveryKind as never, ...(input.branchBase === undefined ? {} : { branchBase: input.branchBase }), ...(branchWork === undefined ? {} : { branchWork }), ...(input.branchTarget === undefined ? {} : { branchTarget: input.branchTarget }), ...(input.completionPolicy === undefined ? {} : { completionPolicy: input.completionPolicy }), ...(input.startedAt === undefined ? {} : { startedAt: input.startedAt }) } };
        const identity = withLeafSeat(
          (context.executionIdentity ?? {
            source: context.host === undefined ? "local" : "host",
            sessionId: context.sessionId ?? "",
            workflowId: input.workflow!,
            role: "coordinator",
          }) satisfies ExecutionIdentity,
          context,
        );
        const result = await registerShippedExecution(
          executionContextFor({ harnessDir }, identity, { allowUnsetSessionId: true }),
          {
            actor: "mcp:workflow-register",
            workflow,
            ...(input.expect === undefined ? {} : { expected: input.expect as never }),
            ...(input.operation === undefined ? {} : { operationId: input.operation }),
          },
        );
        const warnings = deliveryAnchorWarnings(input.deliveryKind!, input.branchBase, branchWork, input.branchTarget);
        return ok("plan.run", warnings.length === 0 ? result : { ...result, warnings }, await workflowNext("plan.run", input.workflow, result, call).catch(() => undefined));
      } catch (error) {
        return await engineRefusal("plan.run", error, call, input.workflow);
      }
    }
    }
    case "workflow.evidence": {
{
      try {
        if (input.workflow === undefined) return refusalEnvelope({ command: "workflow.evidence", status: "usage", code: "command.invalid-input", exitCode: 2, message: "workflow is required" });
        if (input.file === undefined) return refusalEnvelope({ command: "workflow.evidence", status: "usage", code: "command.invalid-input", exitCode: 2, message: "file is required" });
        const root = resolveProcessHarnessDir(context.cwd, input.harness);
        if (root === null) return refusalEnvelope({ command: "workflow.evidence", status: "usage", code: "command.invalid-input", exitCode: 2, message: "harness dir not found; supply harness" });
        const evidence = parseWorkflowJson<Record<string, unknown>>(
          readFileSync(absolute(input.file, "file"), "utf8"), "evidence file", "workflow.evidence.file-malformed",
        );
        if (context.sessionId === undefined) return refusalEnvelope({ command: "workflow.evidence", status: "usage", code: "command.invalid-input", exitCode: 2, message: `active evidence requires an acquired coordinator identity: ${IDENTITY_RECOVERY} (${IDENTITY_SUPPLIES}).` });
        const ref = input.sessionRef === undefined ? undefined : decodeExecutionSessionRef(input.sessionRef);
        const acquired = context.executionIdentity;
        if (ref !== undefined && (ref.workflowId !== input.workflow || ref.role !== "coordinator")) {
          return refusalEnvelope({ command: "workflow.evidence", status: "usage", code: "command.invalid-input", exitCode: 2, message: "sessionRef must address the selected workflow's coordinator seat" });
        }
        if (acquired !== undefined && (acquired.workflowId !== input.workflow || acquired.role !== "coordinator")) {
          return refusalEnvelope({ command: "workflow.evidence", status: "usage", code: "command.invalid-input", exitCode: 2, message: "acquired identity must address the selected workflow's coordinator seat" });
        }
        const identity = withLeafSeat((acquired ?? { source: context.host === undefined ? "local" : "host", sessionId: context.sessionId, workflowId: input.workflow, role: "coordinator" }), context);
        if (input.reason !== undefined) {
          // `--reason` selects the terminal-safe repair: only a completed
          // development header's missing delivery block can be recorded, under
          // the header revision CAS. A running lifecycle is refused here and
          // continues through the ACTIVE route below.
          // see packages/engine/src/domains/workflow/execution-discard.ts (repairTerminalDeliveryEvidence)
          if (ref !== undefined) {
            return refusalEnvelope({ command: "workflow.evidence", status: "usage", code: "command.invalid-input", exitCode: 2, message: "the terminal delivery repair takes no --session-ref: it uses the acquired coordinator identity and the header revision CAS; omit --session-ref and retry" });
          }
          if (input.expect !== undefined && (!/^[1-9]\d*$/.test(input.expect) || !Number.isSafeInteger(Number(input.expect)))) {
            return refusalEnvelope({ command: "workflow.evidence", status: "usage", code: "command.invalid-input", exitCode: 2, message: "--expect on a terminal delivery repair must be a positive header revision" });
          }
          const repaired = await repairTerminalDeliveryEvidence(executionContextFor({ harnessDir: root }, identity), {
            workflowId: input.workflow,
            ...(input.expect === undefined ? {} : { expectedRevision: Number(input.expect) }),
            reason: input.reason,
            operationId: input.operation ?? randomUUID(),
            delivery: evidence as WorkflowDeliveryEvidence,
          });
          return ok("workflow.evidence", repaired, scopedNext([["mstar", "workflow", "cleanup", "--workflow", input.workflow, "--reason", "<text>"]], scopeOf({ context, harness: input.harness })));
        }
        const applied = await mutateExecutionWorkflow(executionContextFor({ harnessDir: root }, identity), {
          workflowId: input.workflow,
          ...(ref === undefined ? {} : { session: ref }),
          ...(input.expect === undefined ? {} : { expected: input.expect as never }),
          operationId: input.operation ?? randomUUID(),
          operation: { kind: "delivery", delivery: evidence },
        });
        return ok("workflow.evidence", applied, await workflowNext("workflow.evidence", input.workflow, applied, { context, harness: input.harness }));
      } catch (error) { return await engineRefusal("workflow.evidence", error, { context, harness: input.harness, ...(input.reason === undefined ? {} : { terminalEvidence: true }) }, input.workflow); }
    }
    }
    case "workflow.config": {
{
      const id = "workflow.config";
      try {
        const hasAnchors = input.branchBase !== undefined || input.branchWork !== undefined || input.branchTarget !== undefined;
        const hasCompass = input.compass !== undefined;
        const reason = input.reason ?? "";
        const missing = [
          ...(input.workflow === undefined ? ["workflow is required; inspect registered workflows with mstar status validate."] : []),
          ...(!hasAnchors && !hasCompass
            ? ["at least one delivery configuration value is required; name --branch-base, --branch-work, --branch-target and/or --compass, and a value you do not name keeps its registered value."]
            : []),
          ...(hasCompass && input.compass!.trim() === ""
            ? ["--compass must be a non-empty path or harness-relative pointer."]
            : []),
          ...(reason.trim() === "" ? ["a non-empty reason is required: state why the delivery configuration is being corrected, so the repair is auditable."] : []),
        ];
        // see docs/specs/architecture/store-authority.md — The row address is re-tested in the condition because a reported
        // workflow sentence does not narrow `input.workflow` for the checks
        // below; `missing` already carries it, so the two disjuncts agree.
        if (input.workflow === undefined || missing.length > 0) {
          return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: missing.join(" ") });
        }
        if (context.sessionId === undefined) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: `active delivery configuration repair requires an acquired coordinator identity: ${IDENTITY_RECOVERY} (${IDENTITY_SUPPLIES}).` });
        const ref = input.sessionRef === undefined ? undefined : decodeExecutionSessionRef(input.sessionRef);
        const acquired = context.executionIdentity;
        if (ref !== undefined && (ref.workflowId !== input.workflow || ref.role !== "coordinator")) {
          return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "sessionRef must address the selected workflow's coordinator seat" });
        }
        if (acquired !== undefined && (acquired.workflowId !== input.workflow || acquired.role !== "coordinator")) {
          return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "acquired caller identity does not address the selected coordinator workflow" });
        }
        const root = resolveProcessHarnessDir(context.cwd, input.harness);
        if (root === null) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "no control harness resolved; supply an absolute harness" });
        const identity = withLeafSeat((acquired ?? { source: context.host === undefined ? "local" : "host", sessionId: context.sessionId, workflowId: input.workflow, role: "coordinator" }), context);
        const executionContext = executionContextFor({ harnessDir: root }, identity);
        const operation: WorkflowExecutionOperation = hasAnchors
          ? {
              kind: "delivery-anchors",
              branch: {
                ...(input.branchBase === undefined ? {} : { base: input.branchBase }),
                ...(input.branchWork === undefined ? {} : { work: input.branchWork }),
                ...(input.branchTarget === undefined ? {} : { target: input.branchTarget }),
              },
              ...(hasCompass ? { compassPath: input.compass! } : {}),
              reason,
            }
          : { kind: "compass-ref", compassPath: input.compass!, reason };
        // see packages/engine/src/application/execution-workflow.ts — One combined
        // repair is a single delivery-anchors operation carrying the optional
        // compassPath, so both components validate and commit in one transaction.
        const applied = await mutateExecutionWorkflow(executionContext, {
          workflowId: input.workflow,
          ...(ref === undefined ? {} : { session: ref }),
          ...(input.expect === undefined ? {} : { expected: input.expect as never }),
          operationId: input.operation ?? randomUUID(),
          operation,
        });
        // see docs/specs/architecture/store-authority.md — The ok envelope's advisory payload, in the shape `workflow register`
        // already uses: an advisory rides `data.warnings` and never fails the
        // operation. The engine decides it on the anchors THIS transaction
        // stored (the result's `recovery.warnings`), so a repair that leaves the
        // header disagreeing with an already-recorded PR identity still
        // succeeds and says so here.
        const warnings = (applied.recovery?.warnings ?? []).map((warning) => warning.message);
        return ok(id, warnings.length === 0 ? applied : { ...applied, warnings }, await workflowNext(id, input.workflow, applied, { context, harness: input.harness }));
      } catch (error) { return await engineRefusal(id, error, { context, harness: input.harness }); }
    }
    }
    case "workflow.delivery-snapshot": {
{
      const id = "workflow.delivery-snapshot";
      try {
        const missing = [
          ...(input.workflow === undefined ? ["workflow is required; inspect registered workflows with mstar status validate."] : []),
          ...((input.headRef ?? "").trim() === ""
            ? ["--head-ref is required: name the replacement workflow-owned layer ref (iteration-stack/<workflow-id>/sNN)."]
            : []),
          ...((input.headSha ?? "").trim() === ""
            ? ["--head-sha is required: name the replacement commit contained in the delivery line and target."]
            : []),
          ...((input.reason ?? "").trim() === ""
            ? [input.acceptRewritten === true
              ? "a non-empty --reason is required with --accept-rewritten: state why the rewritten landed layer is being accepted, so the recovery is auditable."
              : "a non-empty reason is required: state why the accepted close snapshot is being replaced, so the repair is auditable."]
            : []),
        ];
        if (input.workflow === undefined || missing.length > 0) {
          return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: missing.join(" ") });
        }
        if (context.sessionId === undefined) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: `active snapshot repair requires an acquired coordinator identity: ${IDENTITY_RECOVERY} (${IDENTITY_SUPPLIES}).` });
        const ref = input.sessionRef === undefined ? undefined : decodeExecutionSessionRef(input.sessionRef);
        const acquired = context.executionIdentity;
        if (ref !== undefined && (ref.workflowId !== input.workflow || ref.role !== "coordinator")) {
          return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "sessionRef must address the selected workflow's coordinator seat" });
        }
        if (acquired !== undefined && (acquired.workflowId !== input.workflow || acquired.role !== "coordinator")) {
          return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "acquired caller identity does not address the selected coordinator workflow" });
        }
        const root = resolveProcessHarnessDir(context.cwd, input.harness);
        if (root === null) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "no control harness resolved; supply an absolute harness" });
        const identity = withLeafSeat((acquired ?? { source: context.host === undefined ? "local" : "host", sessionId: context.sessionId, workflowId: input.workflow, role: "coordinator" }), context);
        const operation: WorkflowExecutionOperation = {
          kind: "delivery-snapshot",
          head_ref: input.headRef ?? "",
          head_sha: input.headSha ?? "",
          ...(input.acceptRewritten === true ? { accept_rewritten: true as const } : {}),
          reason: input.reason ?? "",
        };
        const applied = await mutateExecutionWorkflow(executionContextFor({ harnessDir: root }, identity), {
          workflowId: input.workflow,
          ...(ref === undefined ? {} : { session: ref }),
          ...(input.expect === undefined ? {} : { expected: input.expect as never }),
          operationId: input.operation ?? randomUUID(),
          operation,
        });
        return ok(id, applied, await workflowNext(id, input.workflow, applied, { context, harness: input.harness }));
      } catch (error) { return await engineRefusal(id, error, { context, harness: input.harness }); }
    }
    }
    case "workflow.resume.adopt": {
{
        const id = "workflow.resume";
        try {
          if (context.sessionId === undefined || context.sessionId.trim() === "") {
            return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: `terminal adoption requires an acquired coordinator identity (${IDENTITY_RECOVERY})` });
          }
          const acquired = context.executionIdentity;
          const workflowId = input.workflow ?? acquired?.workflowId;
          if (workflowId === undefined || input.reason === undefined) {
            return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "workflow and reason are required; expect and operation may be omitted safely" });
          }
          if (input.expect !== undefined && (!/^[1-9]\d*$/.test(input.expect) || !Number.isSafeInteger(Number(input.expect)))) {
            return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "--expect must be a positive integer header revision" });
          }
          if (acquired !== undefined && (acquired.workflowId !== workflowId || acquired.role !== "coordinator")) {
            return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "acquired caller identity does not address the selected coordinator workflow" });
          }
          const attestation = input.attestation === undefined
            ? undefined
            : readOperatorAttestation(absolute(input.attestation, "attestation"), id, "ActivationAttestation");
          const harnessDir = resolveProcessHarnessDir(context.cwd, input.harness);
          if (harnessDir === null) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "no control harness resolved; supply an absolute harness" });
          const identity = withLeafSeat((acquired ?? { source: context.host === undefined ? "local" : "host", sessionId: context.sessionId, workflowId, role: "coordinator" as const }), context);
          const adopted = await adoptTerminalWorkflow(executionContextFor({ harnessDir }, identity), {
            workflowId,
            ...(input.expect === undefined ? {} : { expectedRevision: Number(input.expect) }),
            reason: input.reason,
            operationId: input.operation ?? randomUUID(),
            ...(attestation === undefined ? {} : { attestation }),
          });
          // The retry re-presents the caller's own document: an omitted one would
          // let the engine generate the settlement proof instead.
          // see packages/engine/src/domains/workflow/execution-store.ts (adoptTerminalWorkflow)
          const call: Call = { context, harness: input.harness, ...(input.attestation === undefined ? {} : { attestation: input.attestation }) };
          return ok(id, adopted, await workflowNext("workflow.resume.adopt", workflowId, adopted, call));
        } catch (error) {
          return await engineRefusal(id, error, {
            context, harness: input.harness,
            adopt: true,
            ...(input.attestation === undefined ? {} : { attestation: input.attestation }),
          }, input.workflow);
        }
      }
    }
    case "workflow.resume.reopen": {
{
        const id = "workflow.resume";
        try {
          if (context.sessionId === undefined || context.sessionId.trim() === "") {
            return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: `reopening a workflow requires an acquired coordinator identity (${IDENTITY_RECOVERY})` });
          }
          const acquired = context.executionIdentity;
          const workflowId = input.workflow ?? acquired?.workflowId;
          if (workflowId === undefined || input.reason === undefined) {
            return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "workflow and reason are required; attestation, expect and operation may be omitted safely" });
          }
          if (acquired !== undefined && (acquired.workflowId !== workflowId || acquired.role !== "coordinator")) {
            return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "acquired caller identity does not address the selected coordinator workflow" });
          }
          const attestation = input.attestation === undefined
            ? undefined
            : readOperatorAttestation(absolute(input.attestation, "attestation"), id, "recovery-scope attestation");
          const harnessDir = resolveProcessHarnessDir(context.cwd, input.harness);
          if (harnessDir === null) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "no control harness resolved; supply an absolute harness" });
          // see docs/specs/architecture/store-authority.md — The caller's own token (or its absence) is what the engine sees: the
          // omitted form resolves the current terminal revision inside the
          // guarded transaction, which keeps the replay fingerprint stable after
          // a committed reopen. A derived out-of-transaction token would enter
          // that fingerprint and turn an identical retry into a conflict.
          const identity = withLeafSeat((acquired ?? { source: context.host === undefined ? "local" : "host", sessionId: context.sessionId, workflowId, role: "coordinator" as const }), context);
          const reopened = await reopenExecutionWorkflow(executionContextFor({ harnessDir }, identity), {
            workflowId,
            reason: input.reason,
            // see docs/specs/architecture/store-authority.md — The file is an optional override; omitted, the engine generates the
            // recovery-scope document from the reopen's own recorded facts.
            ...(attestation === undefined ? {} : { attestation }),
            ...(input.expect === undefined ? {} : { expected: input.expect as ExecutionToken }),
            operationId: input.operation ?? randomUUID(),
          });
          // The receipt carries the PRESERVED coordinator binding, which decides
          // whether this caller may bind or must recover over that holder.
          // see packages/engine/src/application/execution-workflow.ts (reopenExecutionWorkflow)
          return ok(id, reopened, await workflowNext("workflow.resume.reopen", workflowId, reopened, { context, harness: input.harness }));
        } catch (error) {
          // see packages/commands/src/families/workflow.ts (workflowRefusedNext: an undefined selector falls back to its placeholder)
          return await engineRefusal(id, error, { context, harness: input.harness }, input.workflow);
        }
      }
    }
    case "workflow.cleanup.discard": {
{
        const id = "workflow.cleanup";
        try {
          if (context.sessionId === undefined || context.sessionId.trim() === "") {
            return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: `discarding a workflow requires an acquired coordinator identity (${IDENTITY_RECOVERY})` });
          }
          const acquired = context.executionIdentity;
          const workflowId = input.workflow ?? acquired?.workflowId;
          if (workflowId === undefined || input.reason === undefined) {
            return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "workflow and reason are required; expect and operation may be omitted safely" });
          }
          if (input.expect !== undefined && (!/^[1-9]\d*$/.test(input.expect) || !Number.isSafeInteger(Number(input.expect)))) {
            return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "--expect must be a positive integer header revision" });
          }
          if (acquired !== undefined && (acquired.workflowId !== workflowId || acquired.role !== "coordinator")) {
            return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "acquired caller identity does not address the selected coordinator workflow" });
          }
          const harnessDir = resolveProcessHarnessDir(context.cwd, input.harness);
          if (harnessDir === null) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "no control harness resolved; supply an absolute harness" });
          const identity = withLeafSeat((acquired ?? { source: context.host === undefined ? "local" : "host", sessionId: context.sessionId, workflowId, role: "coordinator" as const }), context);
          const discarded = await discardExecutionWorkflow(executionContextFor({ harnessDir }, identity), {
            workflowId,
            ...(input.expect === undefined ? {} : { expectedRevision: Number(input.expect) }),
            reason: input.reason,
            operationId: input.operation ?? randomUUID(),
          });
          // Nothing addresses the deleted header; the lawful next step is the
          // store read, and only when this invocation's root is the store's own.
          // see packages/commands/src/families/navigation.ts (statusRead)
          const scope = scopeOf({ context, harness: input.harness });
          const rootRead = scopedNext(statusRead(scope, ["mstar", "status", "validate"]), scope) ?? [];
          return ok(id, discarded, rootRead.length === 0 ? undefined : rootRead);
        } catch (error) {
          return await engineRefusal(id, error, { context, harness: input.harness }, input.workflow);
        }
      }
    }
    case "iteration.run.register": {
{
    try {
      if (input.workflow === undefined || input.workflow.trim() === "" || input.compassRef === undefined || input.compassRef.trim() === "" || input.branchBase === undefined || input.branchBase.trim() === "" || input.branchTargetIteration === undefined || input.branchTargetIteration.trim() === "" || input.row === undefined || input.row.length === 0) {
        return refusalEnvelope({ command: "iteration.run", status: "usage", code: "command.invalid-input", exitCode: 2, message: "workflow, compassRef, both branch anchors (base, target) and rows are required" });
      }
      const rows = input.row.map((value) => {
        if (typeof value !== "string") return value;
        try { return JSON.parse(value); } catch { return undefined; }
      });
      if (rows.some((row) => row === null || typeof row !== "object" || Array.isArray(row))) {
        return refusalEnvelope({ command: "iteration.run", status: "usage", code: "command.invalid-input", exitCode: 2, message: "each row must be a JSON object" });
      }
      const harnessDir = resolveProcessHarnessDir(context.cwd, input.harness);
      if (harnessDir === null) return refusalEnvelope({ command: "iteration.run", status: "usage", code: "command.invalid-input", exitCode: 2, message: "harness dir not found; supply harness" });
      const workflow: RegistrationWorkflow = { kind: "iteration", workflowId: input.workflow, options: { harnessDir, compassRef: input.compassRef, branch: { base: input.branchBase, target: input.branchTargetIteration }, rows: rows as never[], ...(input.startedAt === undefined ? {} : { startedAt: input.startedAt }) } };
      const identity = withLeafSeat(
        (context.executionIdentity ?? {
          source: context.host === undefined ? "local" : "host",
          sessionId: context.sessionId ?? "",
          workflowId: input.workflow,
          role: "coordinator",
        }) satisfies ExecutionIdentity,
        context,
      );
      return ok("iteration.run", await registerShippedExecution(
        executionContextFor({ harnessDir }, identity, { allowUnsetSessionId: true }),
        {
          actor: "mcp:iteration-register",
          workflow,
          ...(input.expect === undefined ? {} : { expected: input.expect as never }),
          ...(input.operation === undefined ? {} : { operationId: input.operation }),
        },
      ));
    } catch (error) {
      return await engineRefusal("iteration.run", error, { context, harness: input.harness });
    }
  }
    }
  }
  throw new Error(`unknown workflow command ${commandId}`);
}

type IterationRunInput = {
  compass: string;
  branchBase?: string;
  branchTargetIteration?: string;
  deliveryHead?: string;
  mergePolicy?: string;
  operation?: string;
  harness?: string;
};

const ITERATION_MERGE_POLICIES = ["reviewed-auto", "reviewed-bot", "owner-gated"] as const;

/**
 * The three target states one compass spelling can be in; only a missing
 * state may answer a receipt.
 * see packages/engine/src/domains/workflow/plan-path.ts (isMissingPlanDocumentError)
 */
function compassTargetState(target: string): "file" | "missing" | "not-a-file" {
  try {
    lstatSync(target);
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? "missing" : "not-a-file";
  }
  try {
    return statSync(target).isFile() ? "file" : "not-a-file";
  } catch {
    // see packages/engine/src/domains/workflow/plan-path.ts (planDocumentAbsent) - a dangling alias has a
    // directory entry, so it is present-but-unreadable rather than deleted.
    return "not-a-file";
  }
}

/** see packages/commands/src/families/iteration.ts — the one compass spelling this entry accepts: absolute, harness-relative, or a bare iteration id. */
function resolveIterationCompass(input: string, root: string): { path: string } | { missing: boolean; failure: string } {
  const explicit = path.isAbsolute(input) ? input : path.resolve(root, input);
  const byId = path.join(resolveIterationDir(root), input, "delivery-compass.md");
  const bare = !path.isAbsolute(input) && !input.includes("/") && !input.includes("\\");
  const explicitState = compassTargetState(explicit);
  const byIdState = bare ? compassTargetState(byId) : "missing";
  if (explicitState === "file" && byIdState === "file") {
    return { missing: false, failure: `${JSON.stringify(input)} names both ${explicit} and the iteration compass ${byId}; pass the exact path you mean` };
  }
  if (explicitState === "file") return { path: explicit };
  // see packages/commands/src/families/iteration.ts - A bare id names its own iteration, so the readable canonical
  // compass wins over a same-named root-level entry that is not a file; only when no candidate is readable does a
  // present target refuse, because a non-file is not a deleted document.
  if (byIdState === "file") return { path: byId };
  if (byIdState === "not-a-file") return { missing: false, failure: `the compass target ${byId} exists but is not a readable file` };
  if (explicitState === "not-a-file") return { missing: false, failure: `the compass target ${explicit} exists but is not a readable file` };
  return { missing: true, failure: `no delivery compass at ${explicit}${bare ? ` or ${byId}` : ""}` };
}

/**
 * The compass path a selector names WITHOUT reading any document, and the
 * iteration id when the spelling itself states one: a bare id, or the canonical
 * compass path under the harness iterations directory. Any other spelling names
 * only its own path, so a document that is gone replays only the registration
 * recorded from that same path.
 * see packages/commands/src/families/iteration.ts (the accepted compass spellings)
 */
function selectedCompassTarget(input: string, root: string): { iteration?: string; compassPath: string } {
  if (!path.isAbsolute(input) && !input.includes("/") && !input.includes("\\")) {
    return { iteration: input, compassPath: path.join(resolveIterationDir(root), input, "delivery-compass.md") };
  }
  const target = path.isAbsolute(input) ? input : path.resolve(root, input);
  const parts = path.relative(resolveIterationDir(root), target).split(path.sep);
  return parts.length === 2 && parts[0] !== ".." && parts[1] === "delivery-compass.md"
    ? { iteration: parts[0], compassPath: target }
    : { compassPath: target };
}

function iterationCompassRefOf(root: string, compassPath: string): string {
  return path.relative(root, compassPath).split(path.sep).join("/");
}

/** The committed registration receipt an explicit operation id already committed, or `undefined` when the id is absent or belongs to another operation kind. */
export type CommittedRegistration = { operationId: string; workflowId: string };

/**
 * The registration receipt an explicit operation id already committed, or
 * `undefined` when the id is absent, belongs to another operation kind, or
 * addresses no live workflow in this store.
 *
 * A registration receipt names exactly its operation and workflow, and one
 * committed operation id is authoritative for one intent. That makes it the
 * answer for the exact operation after the documents its intent was derived
 * from are deleted: the intent cannot be re-derived, so the public entry asks
 * the engine whether the intent the caller still holds is the committed one
 * (see `lookupRegistrationRetry`). The receipt's own binding names the
 * workflow the replay must address, so a receipt for another target or kind
 * can never be presented as this selection's success.
 * see packages/engine/src/domains/workflow/execution-registration.ts (lookupRegistrationRetry)
 */
export async function committedRegistrationReceipt(harnessDir: string, operationId: string): Promise<CommittedRegistration | undefined> {
  const recorded = await readOperationReceipt({ harnessDir }, operationId).catch(() => null);
  // see packages/engine/src/domains/workflow/execution-registration.ts (registrationReceiptData) - a registration receipt carries exactly its operation and workflow; a phase receipt carries more.
  const data = registrationReceiptData(recorded?.result);
  if (data === null) return undefined;
  const { operationId: committed, workflowId } = data;
  if (committed !== operationId || typeof workflowId !== "string" || workflowId === "") return undefined;
  const read = await readExecutionState({ harnessDir }).catch(() => undefined);
  if (read?.data.workflows.some((entry) => entry.state.id === workflowId) !== true) return undefined;
  return { operationId, workflowId };
}

/** One compass plan row's derived registration facts.
 * see packages/engine/src/domains/workflow/execution-registration-request.ts */
type IterationRowFacts = { id: string; title: string; file: string };

/**
 * Every readable compass plan row, plus the derivation error of the first row
 * whose document is genuinely gone. A missing row is absent from the readable
 * facts, but every other row is still derived and its own error is propagated:
 * one absent document never hides a changed, invalid or different sibling.
 * see packages/engine/src/domains/workflow/plan-path.ts (isMissingPlanDocumentError)
 */
function scanIterationRows(doc: Record<string, unknown>, root: string): { rows: IterationRowFacts[]; absent?: unknown } {
  const plans = doc.plans;
  if (!Array.isArray(plans) || plans.length === 0) throw new WorkflowInputError("the compass declares no plans, so there is no execution to register");
  const planDir = resolvePlanDir(root);
  const rows: IterationRowFacts[] = [];
  let absent: unknown;
  for (const planId of plans) {
    if (typeof planId !== "string" || planId.trim() === "") throw new WorkflowInputError("the compass plans list must contain non-empty plan ids");
    try {
      const derived = derivePlanRegistration({ harnessDir: root, plan: { file: path.join(planDir, `${planId}.md`) } });
      rows.push({ id: derived.plan.id, title: derived.plan.title, file: derived.plan.file });
    } catch (error) {
      if (!isMissingPlanDocumentError(error)) throw error;
      absent ??= error;
    }
  }
  return { rows, ...(absent === undefined ? {} : { absent }) };
}

function iterationRegistrationWorkflow(input: {
  iteration: string;
  root: string;
  compassPath: string;
  branch: { base: string; target: string };
  rows: Array<{ id: string; title: string; file: string }>;
  mergePolicy: string;
}): RegistrationWorkflow {
  return {
    kind: "iteration",
    workflowId: input.iteration,
    options: {
      harnessDir: input.root,
      compassRef: iterationCompassRefOf(input.root, input.compassPath),
      branch: input.branch,
      rows: input.rows,
      executionPolicy: { pr_merge_policy: input.mergePolicy },
    },
  };
}

/** see packages/engine/src/kernel/path.ts (assertPlanWritingPath) — one containment owner for every compass spelling: the
 * canonical path (through any intermediate or terminal symlink) must stay inside the harness before the first write.
 */
function compassWriteTarget(compassPath: string, root: string): { target: string } | { failure: string } {
  let canonical: string;
  try { canonical = realpathSync(compassPath); } catch (error) {
    return { failure: `the compass ${compassPath} does not resolve: ${error instanceof Error ? error.message : String(error)}` };
  }
  let harness: string;
  try { harness = realpathSync(root); } catch (error) {
    return { failure: `the harness ${root} does not resolve: ${error instanceof Error ? error.message : String(error)}` };
  }
  const rel = path.relative(harness, canonical);
  if (rel !== "" && (rel.startsWith("..") || path.isAbsolute(rel))) {
    return { failure: `the compass ${compassPath} resolves outside the harness (${canonical}); refusing to author through it` };
  }
  return { target: canonical };
}

/** see docs/specs/architecture/store-authority.md — replace one document through a same-directory temporary and a rename. */
function writeCompassBytes(compassPath: string, text: string): void {
  const temporary = `${compassPath}.${process.pid}.mstar-author.tmp`;
  try {
    writeFileSync(temporary, text);
    renameSync(temporary, compassPath);
  } finally {
    rmSync(temporary, { force: true });
  }
}

/** see packages/commands/src/families/iteration.ts — author explicit facts into the compass frontmatter atomically, then
 * prove the authored document still validates; a document that stopped parsing is restored before the refusal.
 */
function authorCompassFacts(compassPath: string, updates: Record<string, string>, readPath: string = compassPath): { ok: true } | { failure: string } {
  if (Object.keys(updates).length === 0) return { ok: true };
  let text: string;
  try { text = readFileSync(compassPath, "utf8"); } catch (error) {
    return { failure: `the compass ${compassPath} is not readable: ${error instanceof Error ? error.message : String(error)}` };
  }
  const lines = text.split("\n");
  if (lines[0]?.trim() !== "---") return { failure: `the compass ${compassPath} has no frontmatter fence to author into` };
  let close = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  if (close < 0) return { failure: `the compass ${compassPath} has an unterminated frontmatter fence` };
  for (const [key, value] of Object.entries(updates)) {
    if (value.trim() === "" || /[\r\n]/.test(value)) return { failure: `the explicit ${key} value cannot be authored into the compass frontmatter` };
    const authored = `${key}: ${JSON.stringify(value)}`;
    const pattern = new RegExp(`^\\s*${key}\\s*:`);
    const index = lines.findIndex((line, at) => at > 0 && at < close && pattern.test(line));
    if (index >= 0) {
      lines[index] = authored;
      continue;
    }
    lines.splice(close, 0, authored);
    close += 1;
  }
  const next = lines.join("\n");
  try {
    writeCompassBytes(compassPath, next);
    const reparsed = parseCompassFrontmatterText(readFileSync(readPath, "utf8"), readPath);
    if (!validateCompassFrontmatter(reparsed).ok) {
      writeCompassBytes(compassPath, text);
      return { failure: `authoring the explicit facts left ${compassPath} invalid; the original compass was restored` };
    }
  } catch (error) {
    try { writeCompassBytes(compassPath, text); } catch { /* see packages/commands/src/families/workflow.impl.ts — the refusal below carries the authoring failure */ }
    return { failure: `authoring the explicit facts into ${compassPath} failed: ${error instanceof Error ? error.message : String(error)}` };
  }
  return { ok: true };
}

function stripTokens(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripTokens);
  if (value === null || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === "token" || key === "workflowToken" || key === "planTokens") continue;
    out[key] = stripTokens(entry);
  }
  return out;
}

const PROTECTED_BRANCHES = new Set(["main", "master", "develop", "dev"]);

/**
 * Derive a safe `{ worktreePath, workingBranch }` scope when `cwd` is a linked
 * Git feature checkout on a non-protected branch distinct from the control
 * checkout branch and any declared base or target branch. Returns `undefined`
 * for the control checkout, detached HEAD, protected branches, or non-Git dirs.
 */
export function deriveFeatureCheckoutScope(input: {
  cwd: string;
  harnessRoot: string;
  protectedBranches?: ReadonlyArray<string | undefined>;
}): { worktreePath: string; workingBranch: string } | undefined {
  const probe = (dir: string, args: string[]): string | undefined => {
    try {
      const out = execFileSync("git", ["-C", dir, "--no-optional-locks", ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 5_000,
        env: { ...process.env, LC_ALL: "C", LANG: "C" },
      }).trim();
      return out === "" ? undefined : out;
    } catch {
      return undefined;
    }
  };
  const routing = probe(input.cwd, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--absolute-git-dir", "--git-common-dir"])?.split("\n");
  if (routing === undefined || routing.length < 3) return undefined;
  const toplevel = canonicalTarget(routing[0]!);
  const gitDir = canonicalTarget(routing[1]!);
  const commonDir = canonicalTarget(routing[2]!);
  if (gitDir === commonDir) return undefined;
  const branch = probe(toplevel, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch === undefined || branch === "HEAD") return undefined;
  if (PROTECTED_BRANCHES.has(branch)) return undefined;
  if (input.protectedBranches?.includes(branch)) return undefined;
  const controlCommonDir = probe(input.harnessRoot, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (controlCommonDir === undefined || canonicalTarget(controlCommonDir) !== commonDir) return undefined;
  const controlBranch = probe(input.harnessRoot, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (controlBranch === undefined || controlBranch === "HEAD" || branch === controlBranch) return undefined;
  return { worktreePath: toplevel, workingBranch: branch };
}

/**
 * Derive `{ worktreePath, workingBranch }` for a standalone plan when `cwd` is
 * inside a checkout of the same repository (main or linked) currently checked
 * out on `expectedBranch`, excluding detached HEAD and protected branches.
 */
export function deriveMatchingBranchCheckoutScope(input: {
  cwd: string;
  harnessRoot: string;
  expectedBranch: string;
  protectedBranches?: ReadonlyArray<string | undefined>;
}): { worktreePath: string; workingBranch: string } | undefined {
  const probe = (dir: string, args: string[]): string | undefined => {
    try {
      const out = execFileSync("git", ["-C", dir, "--no-optional-locks", ...args], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 5_000,
        env: { ...process.env, LC_ALL: "C", LANG: "C" },
      }).trim();
      return out === "" ? undefined : out;
    } catch {
      return undefined;
    }
  };
  const routing = probe(input.cwd, ["rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir"])?.split("\n");
  if (routing === undefined || routing.length < 2) return undefined;
  const toplevel = canonicalTarget(routing[0]!);
  const commonDir = canonicalTarget(routing[1]!);
  const controlCommonDir = probe(input.harnessRoot, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
  if (controlCommonDir === undefined || canonicalTarget(controlCommonDir) !== commonDir) return undefined;
  const branch = probe(toplevel, ["rev-parse", "--abbrev-ref", "HEAD"]);
  if (branch === undefined || branch === "HEAD" || branch !== input.expectedBranch) return undefined;
  if (PROTECTED_BRANCHES.has(branch)) return undefined;
  if (input.protectedBranches?.includes(branch)) return undefined;
  return { worktreePath: toplevel, workingBranch: branch };
}

function rowDeclaredBranchWork(file: string): string | undefined {
  try {
    const extraction = extractFrontmatterAndBody(readFileSync(file, "utf8"));
    if (!extraction.fenced || extraction.frontmatter === "") return undefined;
    const entry = parseDocumentFrontmatterEntries(extraction.frontmatter, file).get("working_branch");
    if (entry === undefined || entry.kind !== "scalar" || entry.rawText === "") return undefined;
    const raw = entry.rawText;
    const value = raw.length >= 2 && (raw[0] === '"' || raw[0] === "'") && raw[raw.length - 1] === raw[0] ? raw.slice(1, -1) : raw;
    const directive = /^create\s+(\S+)\s+from\s+(\S+)$/i.exec(value);
    return directive?.[1] ?? (!/\s/.test(value) ? value : undefined);
  } catch {
    return undefined;
  }
}

/**
 * `iteration.run`: one compass in, one execution decision out. New-registration
 * retries replay the registration receipt before any phase intent; an existing
 * iteration then evaluates the registered gate and records only the transition
 * it proves. Neither arm writes `Done`, merges, publishes, deletes or captures.
 */
export async function executeIterationRun(input: IterationRunInput, context: InvocationContext): Promise<CommandEnvelope> {
  const id = "iteration.run";
  // see packages/cli/src/command-adapter.ts — the CLI shell leaf marker is fail-closed, before any arm.
  if (context.leafSeat === true) {
    return refusalEnvelope({
      command: id, status: "refused", code: "iteration.run.leaf-seat", exitCode: 1,
      message: "known leaf sessions cannot hold a workflow coordinator seat; iteration.run is coordinator-only",
      details: { leafSeat: true },
      recovery: "Run mstar iteration run --compass <path> from the non-leaf coordinating session, or let that session perform the phase transition.",
    });
  }
  try {
    const root = resolveProcessHarnessDir(context.cwd, input.harness);
    if (root === null) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "no control harness resolved; supply an absolute harness" });
    // see packages/engine/src/domains/workflow/execution-registration.ts — an explicit operation whose registration is already committed answers for that exact operation, so the compass and rows that produced its intent are not demanded again. The receipt is bound to the SELECTED iteration and kind and to every intent component still readable: a readable compass whose facts changed still conflicts, and another workflow's receipt never answers.
    const committed = input.operation === undefined ? undefined : await committedRegistrationReceipt(root, input.operation);
    const acquired = context.executionIdentity;
    const identityFor = (iteration: string) => withLeafSeat(
      (acquired ?? {
        source: context.host === undefined ? "local" : "host",
        sessionId: context.sessionId ?? "",
        workflowId: iteration,
        role: "coordinator",
      }) satisfies ExecutionIdentity,
      context,
    );
    const foreignIdentityRefusal = (iteration: string): CommandEnvelope | undefined =>
      acquired !== undefined && (acquired.workflowId !== iteration || acquired.role !== "coordinator")
        ? refusalEnvelope({
          command: id, status: "usage", code: "command.invalid-input", exitCode: 2,
          message: `iteration.run cannot address iteration "${iteration}" from an identity launched for workflow "${acquired.workflowId}".`,
          details: { iteration, declaredWorkflowId: acquired.workflowId },
          recovery: "Run mstar iteration run --compass <path> from the addressed iteration's coordinator, or let that coordinator call it without a launched child identity.",
        })
        : undefined;
    const registrationConflict = (workflowId: string, why?: string): CommandEnvelope => refusalEnvelope({
      command: id, status: "refused", code: "execution.operation-conflict", exitCode: 1,
      message: `operation '${String(input.operation)}' is committed for a different registration than the selected iteration '${workflowId}': ${why ?? "its recorded compass, caller, delivery anchors, merge policy or plan rows changed"}`,
      details: { operationId: input.operation, workflowId },
      recovery: "Rerun mstar iteration run --compass <path> --operation <operation-id> with the registration's original intent and caller session, or pass a new --operation id for a new intent.",
    });
    const committedView = async (workflowId: string) => {
      const read = await readExecutionState({ harnessDir: root }).catch(() => undefined);
      const view = read?.data.workflows.find((entry) => entry.state.id === workflowId);
      if (view === undefined) return undefined;
      const rows = view.plans.map(({ plan }) => ({ id: plan.id, title: plan.title, file: plan.file }));
      if (rows.some((row) => typeof row.id !== "string" || typeof row.title !== "string" || typeof row.file !== "string")) return undefined;
      return { view, rows: rows as IterationRowFacts[] };
    };
    /**
     * A degraded retry (a deleted compass or plan row) cannot re-derive the
     * intent its documents carried, so it presents the registration's own
     * recorded intent: the actor and workflow that receipt was committed under,
     * with the caller's explicit inputs presented as given and every omitted
     * fact taken from that record. The live header is never a source — a
     * repaired anchor must not stand in for the registration's own value — and
     * the engine compares the resulting fingerprint with the committed receipt,
     * so a changed explicit anchor still conflicts.
     * see packages/engine/src/domains/workflow/execution-registration.ts (readRegistrationIntent, lookupRegistrationRetry)
     */
    const replayedRegistration = async (selected: {
      workflowId: string;
      compassRefs: readonly string[];
      branch?: { base?: string; target?: string };
      mergePolicy?: string;
      rows?: readonly IterationRowFacts[];
      reason?: string;
    }): Promise<CommandEnvelope | undefined> => {
      if (committed === undefined || input.operation === undefined) return undefined;
      if (selected.workflowId !== committed.workflowId) return registrationConflict(selected.workflowId, selected.reason);
      const identityRefusal = foreignIdentityRefusal(selected.workflowId);
      if (identityRefusal !== undefined) return identityRefusal;
      const intent = await readRegistrationIntent({ harnessDir: root }, input.operation);
      if (intent === null || intent.workflow.kind !== "iteration") {
        return registrationConflict(selected.workflowId, "its receipt records no retained registration intent");
      }
      const recorded = await committedView(selected.workflowId);
      if (recorded === undefined) return undefined;
      const options = intent.workflow.options;
      const base = selected.branch?.base ?? options.branch.base;
      const target = selected.branch?.target ?? options.branch.target;
      const policy = selected.mergePolicy ?? options.executionPolicy?.pr_merge_policy;
      const rows = selected.rows ?? options.rows;
      if (base === undefined || target === undefined || policy === undefined || rows.length === 0) return undefined;
      let conflicted = false;
      for (const compassRef of new Set(selected.compassRefs)) {
        let retry;
        try {
          retry = await lookupRegistrationRetry(
            executionContextFor({ harnessDir: root }, identityFor(selected.workflowId), { allowUnsetSessionId: true }),
            {
              actor: intent.actor,
              operationId: input.operation,
              workflow: {
                kind: "iteration",
                workflowId: selected.workflowId,
                options: {
                  ...options,
                  compassRef,
                  branch: { base, target },
                  rows: [...rows],
                  executionPolicy: { pr_merge_policy: policy },
                },
              },
            },
          );
        } catch {
          // see packages/engine/src/domains/workflow/execution-registration.ts - an unreconstructable spelling proves no intent, so it never answers.
          continue;
        }
        if (retry.kind === "match") {
          return ok(id, {
            ...retry.receipt,
            iteration: selected.workflowId,
            phase: recorded.view.state.phase,
            created: false,
            replayed: true,
          }, iterationNextRead(root, selected.workflowId));
        }
        if (retry.kind === "conflict") conflicted = true;
      }
      return conflicted ? registrationConflict(selected.workflowId, selected.reason) : undefined;
    };
    // see packages/commands/src/families/iteration.ts — only a spelling with no root and no separator is a bare selector; any other spelling is the caller's own explicit path.
    const bareSelector = !path.isAbsolute(input.compass) && !input.compass.includes("/") && !input.compass.includes("\\");
    const compass = resolveIterationCompass(input.compass, root);
    if ("failure" in compass) {
      // A missing compass replays only the registration recorded from the SAME
      // reference and only when the caller presents the registered intent; an
      // ambiguous or non-file target is not a missing document, so it refuses.
      // see packages/commands/src/families/iteration.ts
      const target = compass.missing ? selectedCompassTarget(input.compass, root) : undefined;
      // see packages/commands/src/families/iteration.ts - a bare id selects an
      // iteration of its own name, so a receipt committed for another workflow
      // never answers it even when the registration's compass spelling was a
      // root-level file of that same name; an explicit path names the caller's
      // own document, so the RECEIPT's workflow answers it (a path that merely
      // looks like another iteration's canonical compass names no other workflow).
      // The registration fingerprint still keeps the caller's own spelling.
      // see packages/engine/src/domains/workflow/execution-registration-request.ts (canonicalRegistrationIdentity)
      const replay = target === undefined || committed === undefined
        ? undefined
        : await replayedRegistration({
          workflowId: bareSelector ? input.compass : committed.workflowId,
          compassRefs: bareSelector && target.iteration !== undefined
            ? [iterationCompassRefOf(root, target.compassPath), target.iteration]
            : [iterationCompassRefOf(root, target.compassPath)],
          branch: {
            ...(input.branchBase === undefined ? {} : { base: input.branchBase }),
            ...(input.branchTargetIteration === undefined ? {} : { target: input.branchTargetIteration }),
          },
          ...(input.mergePolicy === undefined ? {} : { mergePolicy: input.mergePolicy }),
        });
      if (replay !== undefined) return replay;
      return refusalEnvelope({
        command: id, status: "usage", code: "iteration.run.compass-not-found", exitCode: 2, message: compass.failure,
        recovery: "Pass the reviewed compass as an absolute path, a harness-relative pointer such as iterations/<id>/delivery-compass.md, or the bare iteration id. Run `mstar harness paths` to print the control root.",
      });
    }
    const doc = parseCompassFrontmatterText(readFileSync(compass.path, "utf8"), compass.path);
    if (typeof doc.iteration_id !== "string" || doc.iteration_id.trim() === "") {
      return refusalEnvelope({
        command: id, status: "refused", code: "iteration.run.invalid-compass", exitCode: 1,
        message: `the selected compass declares no iteration_id: ${compass.path}`,
        details: { compass: compass.path },
        recovery: "Correct the compass frontmatter iteration_id, then retry mstar iteration run --compass <path>.",
      });
    }
    const iteration = doc.iteration_id;
    // see packages/commands/src/families/iteration.ts — a bare id is a selector, so the selected document must declare it; an
    // explicit path is the caller's own authority and may name any iteration.
    if (bareSelector && iteration !== input.compass) {
      return refusalEnvelope({
        command: id, status: "refused", code: "iteration.run.compass-id-mismatch", exitCode: 1,
        message: `the compass selected as '${input.compass}' declares iteration_id '${iteration}'`,
        details: { selector: input.compass, iteration },
        recovery: "Pass the iteration id the document declares, or pass the compass path explicitly; rerun mstar iteration run --compass <path>.",
      });
    }
    // see packages/commands/src/families/iteration.ts — explicit input fills only a fact the compass omits, and the
    // filled value is authored into the compass before registration so every later consumer reads it.
    const rawBase = doc.iteration_base_branch;
    const rawTarget = doc.target_branch;
    const rawPolicy = doc.pr_merge_policy;
    const blank = (value: unknown): boolean => value === undefined || value === null || (typeof value === "string" && value.trim() === "");
    const declaredBase = typeof rawBase === "string" && rawBase.trim() !== "" ? rawBase : undefined;
    const declaredTarget = typeof rawTarget === "string" && rawTarget.trim() !== "" ? rawTarget : undefined;
    const declaredPolicy = typeof rawPolicy === "string" && rawPolicy.trim() !== "" ? rawPolicy : undefined;
    if (declaredBase !== undefined && input.branchBase !== undefined && input.branchBase !== declaredBase) {
      return refusalEnvelope({
        command: id, status: "usage", code: "iteration.run.declared-anchor-conflict", exitCode: 2,
        message: `the compass declares iteration_base_branch '${declaredBase}'; --branch-base cannot replace it`,
        details: { field: "branchBase", declared: declaredBase, supplied: input.branchBase },
        recovery: "Omit --branch-base, or correct the compass frontmatter; rerun mstar iteration run --compass <path>.",
      });
    }
    if (declaredTarget !== undefined && input.branchTargetIteration !== undefined && input.branchTargetIteration !== declaredTarget) {
      return refusalEnvelope({
        command: id, status: "usage", code: "iteration.run.declared-anchor-conflict", exitCode: 2,
        message: `the compass declares target_branch '${declaredTarget}'; --branch-target-iteration cannot replace it`,
        details: { field: "branchTargetIteration", declared: declaredTarget, supplied: input.branchTargetIteration },
        recovery: "Omit --branch-target-iteration, or correct the compass frontmatter; rerun mstar iteration run --compass <path>.",
      });
    }
    if (declaredPolicy !== undefined && input.mergePolicy !== undefined && input.mergePolicy !== declaredPolicy) {
      return refusalEnvelope({
        command: id, status: "usage", code: "iteration.run.declared-policy-conflict", exitCode: 2,
        message: `the compass declares pr_merge_policy '${declaredPolicy}'; --merge-policy cannot replace it`,
        details: { field: "mergePolicy", declared: declaredPolicy, supplied: input.mergePolicy },
        recovery: "Omit --merge-policy, or correct the compass frontmatter; rerun mstar iteration run --compass <path>.",
      });
    }
    if ((!blank(rawBase) && declaredBase === undefined) || (!blank(rawTarget) && declaredTarget === undefined) || (!blank(rawPolicy) && declaredPolicy === undefined)) {
      return refusalEnvelope({
        command: id, status: "refused", code: "iteration.run.invalid-compass", exitCode: 1,
        message: `the compass declares a non-string branch anchor or merge policy: ${compass.path}`,
        details: { compass: compass.path },
        recovery: "Correct the compass frontmatter value, then retry mstar iteration run --compass <path>.",
      });
    }
    const branchBase = declaredBase ?? (blank(rawBase) ? input.branchBase : undefined);
    const branchTarget = declaredTarget ?? (blank(rawTarget) ? input.branchTargetIteration : undefined);
    const mergePolicy = declaredPolicy ?? (blank(rawPolicy) ? input.mergePolicy : undefined);
    if (branchBase === undefined || branchTarget === undefined) {
      const missing = branchBase === undefined ? "iteration_base_branch" : "target_branch";
      return refusalEnvelope({
        command: id, status: "usage", code: "iteration.run.anchor-missing", exitCode: 2,
        message: `the compass declares no ${missing} and no explicit value supplied it`,
        details: { missing },
        recovery: "Pass the missing anchor with the documented flag or author it into the compass frontmatter, then rerun mstar iteration run --compass <path>.",
      });
    }
    if (mergePolicy === undefined) {
      return refusalEnvelope({
        command: id, status: "usage", code: "iteration.run.merge-policy-missing", exitCode: 2,
        message: "the compass declares no pr_merge_policy and no explicit value supplied it",
        recovery: "Pass --merge-policy or author pr_merge_policy into the compass frontmatter, then rerun mstar iteration run --compass <path>.",
      });
    }
    if (!(ITERATION_MERGE_POLICIES as readonly string[]).includes(mergePolicy)) {
      return refusalEnvelope({
        command: id, status: "usage", code: "iteration.run.invalid-merge-policy", exitCode: 2,
        message: `pr_merge_policy '${mergePolicy}' is not one of ${ITERATION_MERGE_POLICIES.join(" | ")}`,
        details: { mergePolicy, allowed: ITERATION_MERGE_POLICIES },
        recovery: "Correct the policy value; rerun mstar iteration run --compass <path>.",
      });
    }
    const validation = validateCompassFrontmatter({ ...doc, iteration_base_branch: branchBase, target_branch: branchTarget, pr_merge_policy: mergePolicy });
    if (!validation.ok) {
      return refusalEnvelope({
        command: id, status: "refused", code: "iteration.run.invalid-compass", exitCode: 1,
        message: `the selected compass is not a valid iteration compass: ${compass.path}`,
        details: { compass: compass.path, violations: validation.violations },
        recovery: "Correct the compass frontmatter (iteration_id, status, iteration_base_branch, target_branch), then retry mstar iteration run --compass <path>.",
      });
    }
    const compassUpdates: Record<string, string> = {
      ...(declaredBase === undefined && branchBase !== undefined ? { iteration_base_branch: branchBase } : {}),
      ...(declaredTarget === undefined && branchTarget !== undefined ? { target_branch: branchTarget } : {}),
      ...(declaredPolicy === undefined && mergePolicy !== undefined ? { pr_merge_policy: mergePolicy } : {}),
    };
    const identityRefusal = foreignIdentityRefusal(iteration);
    if (identityRefusal !== undefined) return identityRefusal;
    const identity = identityFor(iteration);
    const register = (rows: Array<{ id: string; title: string; file: string }>, operation?: string) => registerShippedExecution(
      executionContextFor({ harnessDir: root }, identity, { allowUnsetSessionId: true }),
      {
        actor: "mcp:iteration-run",
        workflow: iterationRegistrationWorkflow({
          iteration, root, compassPath: compass.path, branch: { base: branchBase, target: branchTarget }, rows, mergePolicy,
        }),
        ...(operation === undefined ? {} : { operationId: operation }),
      },
    );
    const read = await readExecutionState({ harnessDir: root });
    const held = read.data.workflows.find((entry) => entry.state.id === iteration);
    if (held === undefined) {
      const terminal = read.data.terminalUnregistered?.find((entry) => entry.id === iteration)
        ?? read.data.terminalAdoptions?.find((entry) => entry.id === iteration);
      if (terminal !== undefined) {
        return refusalEnvelope({
          command: id, status: "refused", code: "iteration.run.not-active", exitCode: 1,
          message: `iteration '${iteration}' is terminal (${terminal.status}) and is never run again`,
          details: { iteration, terminalStatus: terminal.status },
          recovery: "Register a new iteration id with mstar iteration run --compass <path>; a terminal lifecycle's identity, rows and receipts stay as history.",
        });
      }
      if (input.deliveryHead !== undefined) {
        return refusalEnvelope({
          command: id, status: "usage", code: "iteration.run.transition-only-input", exitCode: 2,
          message: "--delivery-head probes an existing iteration's close exit item; a new registration does not consume it",
          details: { field: "deliveryHead" },
          recovery: "Omit --delivery-head for registration; rerun mstar iteration run --compass <path>.",
        });
      }
      // see packages/commands/src/families/iteration.ts — every authorization and proof gates the document edit: the
      // rows are resolved and validated before the compass gains the explicit facts, and a refused request leaves it byte-identical.
      const scanned = scanIterationRows(doc, root);
      // A new registration needs every row document: only a retry has a receipt
      // to answer with. see packages/engine/src/domains/workflow/execution-registration.ts (lookupRegistrationRetry)
      if (scanned.absent !== undefined) throw scanned.absent;
      const rows = scanned.rows;
      // The shared admission is the write authority's own proof, taken here before the compass gains the
      // explicit facts: a refused contract leaves the document byte-identical and never renames it.
      // see packages/engine/src/domains/workflow/execution-registration-request.ts (assertRegisteredPlanDocuments)
      const admissionWarnings: Array<{ code: string; message: string }> = [];
      try {
        for (const row of rows) {
          const warnings = assertPlanAdmission(readFileSync(row.file, "utf8"), `plan row ${JSON.stringify(row.id)}`);
          for (const warning of warnings) {
            admissionWarnings.push({
              code: warning.code,
              message: warning.fix === undefined ? warning.message : `${warning.message} (fix: ${warning.fix})`,
            });
          }
        }
      } catch (error) {
        return await engineRefusal(id, error, { context, harness: input.harness }, iteration);
      }
      const needsAuthoring = Object.keys(compassUpdates).length > 0;
      const writeTarget = needsAuthoring ? compassWriteTarget(compass.path, root) : undefined;
      if (writeTarget !== undefined && "failure" in writeTarget) {
        return refusalEnvelope({
          command: id, status: "refused", code: "iteration.run.compass-not-authorable", exitCode: 1,
          message: writeTarget.failure,
          details: { compass: compass.path },
          recovery: "Author the missing fact into the compass frontmatter yourself, then rerun mstar iteration run --compass <path>.",
        });
      }
      const authoringTarget = writeTarget !== undefined && "target" in writeTarget ? writeTarget.target : undefined;
      const originalCompass = authoringTarget === undefined ? undefined : readFileSync(authoringTarget, "utf8");
      const authored = authorCompassFacts(authoringTarget ?? compass.path, compassUpdates, compass.path);
      if ("failure" in authored) {
        return refusalEnvelope({
          command: id, status: "refused", code: "iteration.run.compass-not-authorable", exitCode: 1,
          message: authored.failure,
          details: { compass: compass.path },
          recovery: "Author the missing fact into the compass frontmatter yourself, then rerun mstar iteration run --compass <path>.",
        });
      }
      let receipt;
      try {
        receipt = await register(rows, input.operation);
      } catch (error) {
        if (originalCompass !== undefined) {
          try {
            if (authoringTarget !== undefined) writeCompassBytes(authoringTarget, originalCompass);
          } catch (restoreError) {
            return refusalEnvelope({
              command: id, status: "refused", code: "iteration.run.compass-restore-failed", exitCode: 1,
              message: `registration refused after the compass was authored, and restoring ${compass.path} failed: ${restoreError instanceof Error ? restoreError.message : String(restoreError)}`,
              details: { compass: compass.path, registrationError: error instanceof Error ? error.message : String(error) },
              recovery: "The file's committed form is the recovery source; run mstar iteration run --compass <path>.",
            });
          }
        }
        return await engineRefusal(id, error, { context, harness: input.harness }, iteration);
      }
      let binding: unknown;
      const preparations: Array<{ planId: string; preparation: unknown }> = [];
      if (context.sessionId !== undefined && context.sessionId.trim() !== "") {
        const { executePlan } = await import("./plan.js");
        const bound = await executePlan("workflow.resume.bind", {
          workflow: iteration,
          operation: `${receipt.operationId}.bind`,
          ...(input.harness === undefined ? {} : { harness: input.harness }),
        }, context);
        if (bound.status === "ok") {
          binding = stripTokens(bound.data);
          const derivedScope = deriveFeatureCheckoutScope({
            cwd: context.cwd,
            harnessRoot: root,
            protectedBranches: [branchBase, branchTarget],
          });
          if (derivedScope !== undefined) {
            for (const row of rows) {
              const declaredWork = rowDeclaredBranchWork(row.file);
              if (declaredWork !== undefined && declaredWork !== derivedScope.workingBranch) continue;
              const digest = createHash("sha256").update(JSON.stringify({
                planId: row.id,
                worktreePath: derivedScope.worktreePath,
                workingBranch: derivedScope.workingBranch,
              }), "utf8").digest("hex").slice(0, 16);
              const prepared = await executePlan("plan.prepare", {
                workflow: iteration,
                plan: row.id,
                worktreePath: derivedScope.worktreePath,
                workingBranch: derivedScope.workingBranch,
                operation: `${receipt.operationId}.prepare.${digest}`,
                ...(input.harness === undefined ? {} : { harness: input.harness }),
              }, context);
              if (prepared.status === "ok") {
                preparations.push({ planId: row.id, preparation: stripTokens(prepared.data) });
              }
            }
          }
        }
      }
      return ok(id, {
        ...receipt,
        iteration,
        phase: PREPARE_PHASE,
        created: true,
        ...(binding === undefined ? {} : { binding }),
        ...(preparations.length === 0 ? {} : { preparations }),
        ...(admissionWarnings.length === 0 ? {} : { recovery: { warnings: admissionWarnings } }),
      }, iterationNextRead(root, iteration));
    }
    // see packages/engine/src/domains/workflow/execution-registration.ts — a registration retry only LOOKS UP the receipt
    // under the current intent's own fingerprint: a changed intent behind the same id is a conflict, not a replay.
    const scanned = scanIterationRows(doc, root);
    if (scanned.absent !== undefined) {
      // see packages/engine/src/domains/workflow/execution-registration.ts — a row document is the intent's own input,
      // so a DELETED row still replays the receipt of its own operation, presented against the intent this call can
      // still read: the compass, its declared rows and the derived facts of every row that is still readable. The
      // missing row's own facts come from the retained registration intent, so the fingerprint compares them
      // unchanged; a readable row that changed, or one this operation never registered, conflicts instead of
      // receiving an old success. The live projection is never a source: it is not the intent the receipt committed.
      const planIds = Array.isArray(doc.plans) ? doc.plans.filter((value): value is string => typeof value === "string") : [];
      const intent = committed === undefined || input.operation === undefined
        ? null
        : await readRegistrationIntent({ harnessDir: root }, input.operation);
      const committedOptions = intent?.workflow.kind === "iteration" ? intent.workflow.options : undefined;
      const committedRows = committedOptions?.rows;
      const rows = planIds.map((planId) => scanned.rows.find((row) => row.id === planId) ?? committedRows?.find((row) => row.id === planId));
      // see packages/engine/src/domains/workflow/execution-registration.ts - the readable document states the intent
      // this retry presents, so a conflict names the first fact it disagrees with while the fingerprint stays the
      // authority; every fact is compared with the retained intent, never the live projection an anchor repair moves.
      const readableDifference = (() => {
        for (const row of scanned.rows) {
          const committedRow = committedRows?.find((entry) => entry.id === row.id);
          if (committedRow === undefined) return `plan row '${row.id}' is not one this operation registered`;
          if (committedRow.title !== row.title) return `plan row '${row.id}' is committed with title '${committedRow.title}', not '${row.title}'`;
          if (committedRow.file !== row.file) return `plan row '${row.id}' is committed at '${committedRow.file}', not '${row.file}'`;
        }
        if (typeof doc.iteration_base_branch === "string" && doc.iteration_base_branch !== "" && committedOptions !== undefined && doc.iteration_base_branch !== committedOptions.branch.base) {
          return `the readable compass records branch base '${doc.iteration_base_branch}', not '${committedOptions.branch.base}'`;
        }
        if (typeof doc.target_branch === "string" && doc.target_branch !== "" && committedOptions !== undefined && doc.target_branch !== committedOptions.branch.target) {
          return `the readable compass records branch target '${doc.target_branch}', not '${committedOptions.branch.target}'`;
        }
        const committedPolicy = committedOptions?.executionPolicy?.pr_merge_policy;
        if (typeof doc.pr_merge_policy === "string" && typeof committedPolicy === "string" && doc.pr_merge_policy !== committedPolicy) {
          return `the readable compass records pr_merge_policy '${doc.pr_merge_policy}', not '${committedPolicy}'`;
        }
        return undefined;
      })();
      const replay = rows.some((row) => row === undefined)
        ? undefined
        : await replayedRegistration({
          workflowId: iteration,
          compassRefs: [iterationCompassRefOf(root, compass.path)],
          branch: { base: branchBase, target: branchTarget },
          mergePolicy,
          rows: rows as IterationRowFacts[],
          ...(readableDifference === undefined ? {} : { reason: readableDifference }),
        });
      if (replay !== undefined) return replay;
      throw scanned.absent;
    }
    const registrationIntent = iterationRegistrationWorkflow({
      iteration, root, compassPath: compass.path, branch: { base: branchBase, target: branchTarget }, rows: scanned.rows, mergePolicy,
    });
    // see skills/mstar-iteration/references/phase-1-prepare.md §1.5 (注册重试与 phase 写入) — an omitted id is a retry read only in Prepare.
    const retry = input.operation === undefined && held.state.phase !== PREPARE_PHASE
      ? { kind: "absent" as const }
      : await lookupRegistrationRetry(
        executionContextFor({ harnessDir: root }, identity, { allowUnsetSessionId: true }),
        { actor: "mcp:iteration-run", workflow: registrationIntent, ...(input.operation === undefined ? {} : { operationId: input.operation }) },
      );
    if (retry.kind === "match") {
      return ok(id, { ...retry.receipt, iteration, phase: held.state.phase, created: false, replayed: true }, iterationNextRead(root, iteration));
    }
    if (retry.kind === "conflict") {
      return refusalEnvelope({
        command: id, status: "refused", code: "execution.operation-conflict", exitCode: 1,
        message: `operation '${input.operation ?? "the derived registration id"}' is committed for a different registration intent of '${iteration}'`,
        details: { ...(input.operation === undefined ? {} : { operationId: input.operation }), workflowId: iteration },
        recovery: "Rerun mstar iteration run --compass <path> with the committed operation id and its original intent, or pass a new --operation id for a new intent.",
      });
    }
    if (input.operation === undefined) {
      return refusalEnvelope({
        command: id, status: "usage", code: "iteration.run.operation-required", exitCode: 2,
        message: "a phase transition needs an explicit operation id: only a retry of an existing registration intent may omit it",
        details: { iteration, phase: held.state.phase },
        recovery: "Rerun mstar iteration run --compass <path> --operation <id> with the operation id this transition is replayable under.",
      });
    }
    if (input.branchBase !== undefined || input.branchTargetIteration !== undefined || input.mergePolicy !== undefined) {
      return refusalEnvelope({
        command: id, status: "usage", code: "command.invalid-input", exitCode: 2,
        message: "branch anchors and merge policy are registration-only inputs; an existing iteration keeps its recorded facts",
        details: { iteration, fields: ["branchBase", "branchTargetIteration", "mergePolicy"] },
        recovery: "Repair a running iteration's anchors with mstar workflow config --workflow <workflow-id> --branch-base <branch> --branch-target <branch> --reason <text>, then retry mstar iteration run --compass <path>.",
      });
    }
    if (context.sessionId === undefined || context.sessionId.trim() === "") {
      return refusalEnvelope({
        command: id, status: "usage", code: "command.invalid-input", exitCode: 2,
        message: `applying an iteration phase transition requires an acquired coordinator identity: ${IDENTITY_RECOVERY}`,
      });
    }
    // see docs/specs/architecture/store-authority.md — registration is create-only, so the reviewed rows a compass GAINED reach an
    // ACTIVE iteration only through this reconciliation, which runs BEFORE the
    // gate reads the row set. The append is its own atomic transaction: a crash
    // leaves reviewed rows registered and the phase untouched.
    // A workflow of another kind carries no reviewed compass plan set: the gate's own wrong-kind refusal names that, so nothing is
    // reconciled here.
    const registeredPlanIds = new Set(held.plans.map(({ plan }) => plan.id));
    const unreconciled = held.state.type === "iteration" ? scanned.rows.filter((row) => !registeredPlanIds.has(row.id)) : [];
    const rowsAdded: string[] = [];
    const reconciliationWarnings: Array<{ code: string; path?: string; message: string }> = [];
    if (unreconciled.length > 0) {
      const registeredRef = held.state.compass_ref;
      const registeredCompassPath = typeof registeredRef === "string" && registeredRef.trim() !== ""
        ? canonicalTarget(path.join(root, registeredRef))
        : undefined;
      const selectedCompassPath = canonicalTarget(compass.path);
      if (registeredCompassPath === undefined || selectedCompassPath !== registeredCompassPath) {
        return refusalEnvelope({
          command: id, status: "refused", code: "coordination.scope-mismatch", exitCode: 1,
          message: `the compass ${compass.path} is not the document iteration '${iteration}' registered, so its plan rows cannot be reconciled`,
          details: { iteration, expected: registeredCompassPath ?? null, actual: selectedCompassPath },
          recovery: "Pass the registered compass document, or repair the pointer with mstar workflow config --workflow <workflow-id> --compass <path> --reason <text>, then rerun mstar iteration run --compass <path>.",
        });
      }
      // see docs/specs/architecture/store-authority.md — a committed operation id is an idempotency key, never a reusable slot: a
      // phase or registration id recorded against the smaller row set cannot also append the rows added since.
      const committedOperation = await readOperationReceipt({ harnessDir: root }, input.operation);
      if (committedOperation !== null) {
        const committedHere = committedOperation.workflowId === iteration;
        return refusalEnvelope({
          command: id, status: "refused", code: "execution.operation-conflict", exitCode: 1,
          message: committedHere
            ? `operation '${input.operation}' is already committed for iteration '${iteration}', so it cannot also append ${unreconciled.length} newly reviewed plan row(s)`
            : `operation '${input.operation}' is already committed for workflow '${committedOperation.workflowId}', so it cannot append the ${unreconciled.length} newly reviewed plan row(s) of iteration '${iteration}'`,
          details: { operationId: input.operation, workflowId: committedOperation.workflowId, iteration, unreconciled: unreconciled.map((row) => row.id) },
          recovery: "Rerun mstar iteration run --compass <path> with a new --operation id for the grown plan set.",
        });
      }
      // see docs/specs/architecture/store-authority.md - The derived id stays inside assertOperationId's bound while binding the
      // append to (workflow, caller operation): the same --operation with a changed row set conflicts instead of appending twice,
      // and tx 1 never collides with tx 2.
      const appendOperationId = `plan-rows:${createHash("sha256").update(stableJson({ workflowId: iteration, operationId: input.operation }), "utf8").digest("hex").slice(0, 24)}`;
      const appended = await mutateExecutionWorkflow(executionContextFor({ harnessDir: root }, identity), {
        workflowId: iteration,
        operationId: appendOperationId,
        operation: { kind: "plan-rows", rows: unreconciled },
      });
      rowsAdded.push(...unreconciled.map((row) => row.id));
      if (appended.recovery?.warnings !== undefined) {
        reconciliationWarnings.push(...appended.recovery.warnings);
      }
    }
    const { evaluateRegisteredPhaseGate } = await import("./coordination-checks.impl.js");
    const evaluated = await evaluateRegisteredPhaseGate(root, iteration, { deliveryHead: input.deliveryHead });
    if (!evaluated.ok) {
      return refusalEnvelope({
        command: id, status: "refused", code: evaluated.failure.code, exitCode: 1,
        message: evaluated.failure.message,
        details: {
          ...(evaluated.failure.details ?? {}),
          ...(rowsAdded.length === 0 ? {} : { rowsAdded }),
          ...(reconciliationWarnings.length === 0 ? {} : { warnings: reconciliationWarnings }),
          recovery: evaluated.failure.recovery,
        },
        recovery: "Correct the reported iteration compass or execution fact, then rerun mstar iteration run --compass <path>.",
      });
    }
    const { gate, snapshot, compassPath: registeredCompass } = evaluated.facts;
    const transition = gate.transition;
    // see packages/engine/src/domains/workflow/iteration.ts — in the close window only the exit
    // checklist is deferred; the entry checklist stays a hard gate.
    const blocked = transition === "phase-2-execute" ? gate : gate.entry;
    if (!blocked.ok) {
      return refusalEnvelope({
        command: id, status: "refused", code: blocked.violations[0]?.code ?? "iteration.run.gate-blocked", exitCode: 1,
        message: `iteration '${iteration}' cannot record ${transition}: the gate it proves is blocked`,
        details: {
          iteration,
          transition,
          gate,
          ...(rowsAdded.length === 0 ? {} : { rowsAdded }),
          ...(reconciliationWarnings.length === 0 ? {} : { warnings: reconciliationWarnings }),
        },
        recovery: "Resolve the reported blockers, then rerun mstar iteration run --compass <path>.",
      });
    }
    const recoveryField = reconciliationWarnings.length === 0 ? {} : { recovery: { warnings: reconciliationWarnings } };
    if (snapshot.phase === transition) {
      const holdsSeat = await holdsLiveCoordinatorSession({ harnessDir: root }, iteration, context.sessionId);
      if (!holdsSeat) {
        return refusalEnvelope({
          command: id, status: "refused", code: "coordination.session-not-found", exitCode: 1,
          message: `iteration '${iteration}' already records ${transition}, but this caller holds no live coordinator binding for it`,
          details: { iteration, transition, sessionId: context.sessionId },
          recovery: "Establish the coordinator binding with mstar workflow resume --workflow <id>, then retry mstar iteration run --compass <path>.",
        });
      }
      // see packages/commands/src/families/iteration.ts — a no-op response reports the current state; it never pretends to be a
      // registration receipt, which only registration retries return.
      return ok(id, { iteration, phase: snapshot.phase, transition, applied: false, gate, rowsAdded, ...recoveryField }, iterationNextRead(root, iteration));
    }
    const applied = await mutateExecutionWorkflow(executionContextFor({ harnessDir: root }, identity), {
      workflowId: iteration,
      operationId: input.operation ?? randomUUID(),
      operation: { kind: "phase", phase: transition, compassPath: registeredCompass },
    });
    return ok(id, { iteration, phase: transition, transition, applied: true, replayed: applied.replayed, gate, rowsAdded, ...recoveryField }, iterationNextRead(root, iteration));
  } catch (error) {
    return await engineRefusal(id, error, { context, harness: input.harness });
  }
}

function iterationNextRead(root: string, iteration: string): string[][] {
  return [["mstar", "iteration", "next", "--iteration", iteration, "--harness", root]];
}

/** see packages/commands/src/families/iteration.ts — the canonical operation id a defaulted worktree registration derives, shared by both entry points. */
function derivedWorktreeOperationId(intent: {
  workflow: string;
  mode: "delivery" | "checkout";
  path: string;
  purpose?: string;
  state?: string;
  reason?: string;
}): string {
  const canonical = {
    workflow: intent.workflow,
    mode: intent.mode,
    path: canonicalTarget(intent.path),
    purpose: intent.mode === "checkout" ? intent.purpose ?? null : null,
    state: intent.mode === "checkout" ? intent.state ?? "active" : null,
    reason: intent.reason ?? null,
  };
  return `worktree-register-${createHash("sha256").update(stableJson(canonical), "utf8").digest("hex").slice(0, 24)}`;
}

type WorktreeRegisterInput = {
  workflow: string;
  path: string;
  reason: string;
  delivery?: boolean;
  purpose?: string;
  status?: string;
  harness?: string;
  operation?: string;
};

/**
 * `worktree.register`: one mode-selected registration over the existing
 * delivery-worktree / checkout seams. The checkout's Git facts are read by the
 * engine; this entry never provisions, detaches or deletes a worktree.
 */
export async function executeWorktreeRegister(input: WorktreeRegisterInput, context: InvocationContext): Promise<CommandEnvelope> {
  const id = "worktree.register";
  try {
    if (input.delivery !== undefined && input.delivery !== true) {
      return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "--delivery only accepts true; omit the flag to register an operation checkout" });
    }
    const deliverySelected = input.delivery === true;
    if (deliverySelected === (input.purpose !== undefined)) {
      return refusalEnvelope({
        command: id, status: "usage", code: "command.invalid-input", exitCode: 2,
        message: "select exactly one registration mode: --delivery for the dedicated delivery checkout, or --purpose <purpose> for an operation checkout",
        details: { modes: ["delivery", "purpose"] },
      });
    }
    if (deliverySelected && input.status !== undefined) {
      return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "--status belongs to the operation-checkout mode; omit it with --delivery" });
    }
    if (input.reason === undefined || input.reason.trim() === "") {
      return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "an owned checkout registration needs --reason: the operator-facing justification is recorded with the operation" });
    }
    if (context.sessionId === undefined || context.sessionId.trim() === "") {
      return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: `registering a worktree requires an acquired coordinator identity: ${IDENTITY_RECOVERY}` });
    }
    const acquired = context.executionIdentity;
    if (acquired !== undefined && (acquired.workflowId !== input.workflow || acquired.role !== "coordinator")) {
      return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "acquired caller identity does not address the selected coordinator workflow" });
    }
    const root = resolveProcessHarnessDir(context.cwd, input.harness);
    if (root === null) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "no control harness resolved; supply an absolute harness" });
    const checkoutPath = canonicalTarget(absolute(input.path, "path"));
    const operation: WorkflowExecutionOperation = deliverySelected
      ? { kind: "delivery-worktree", path: checkoutPath, reason: input.reason }
      : { kind: "checkout", path: checkoutPath, purpose: input.purpose as never, state: checkoutState(input.status ?? "active"), reason: checkoutReason(input.reason) };
    // see packages/engine/src/domains/workflow/execution-store.ts — a retry of the same canonical intent reuses one receipt; a changed intent
    // (mode, path, purpose, state or reason) derives a different operation id.
    const operationId = input.operation ?? derivedWorktreeOperationId({
      workflow: input.workflow,
      mode: deliverySelected ? "delivery" : "checkout",
      path: checkoutPath,
      ...(deliverySelected ? {} : { purpose: input.purpose, state: input.status ?? "active" }),
      reason: input.reason,
    });
    const identity = withLeafSeat(
      (acquired ?? {
        source: context.host === undefined ? "local" : "host",
        sessionId: context.sessionId,
        workflowId: input.workflow,
        role: "coordinator",
      }) satisfies ExecutionIdentity,
      context,
    );
    const applied = await mutateExecutionWorkflow(executionContextFor({ harnessDir: root }, identity), {
      workflowId: input.workflow,
      operationId,
      operation,
    });
    // see packages/commands/src/families/iteration.ts — the action publishes this registration's receipt, never the token-bearing
    // execution graph the engine returns internally.
    const receipt = {
      workflowId: input.workflow,
      path: canonicalTarget(checkoutPath),
      mode: deliverySelected ? "delivery" as const : "checkout" as const,
      ...(deliverySelected ? {} : { purpose: input.purpose, state: input.status ?? "active" }),
      operationId: applied.operationId,
      replayed: applied.replayed,
    };
    // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — A delivery checkout continues with its verify read; an operation checkout record completes the request.
    const next = deliverySelected
      ? [["mstar", "worktree", "verify", "--workflow", input.workflow, "--entry", "--harness", root]]
      : undefined;
    return ok(id, receipt, next);
  } catch (error) {
    return await engineRefusal(id, error, { context, harness: input.harness }, input.workflow);
  }
}

/** Public-owner adapter: the migrated entries own their envelope, while the transition keeps the one recovery decision table. */
export async function workflowRefusalNext(
  code: string,
  details: Record<string, unknown> | undefined,
  workflow: unknown,
  input: Readonly<{ harness?: unknown }>,
  context: InvocationContext,
): Promise<string[][] | undefined> {
  return workflowRefusedNext("workflow.close", code, details, workflow, {
    context,
    harness: typeof input.harness === "string" ? input.harness : undefined,
  }, undefined);
}
