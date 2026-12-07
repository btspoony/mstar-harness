import { readFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { randomUUID } from "node:crypto";
import {
  PLAN_PARALLELISM_VALUES,
  WORKFLOW_COMPOUND_OUTCOMES, WORKFLOW_DELIVERY_KINDS, WORKFLOW_LIFECYCLE_STATUSES,
  adoptTerminalWorkflow, createFsStore, decodeExecutionSessionRef, derivePlanRegistration,
  discardExecutionWorkflow, executionContextFor, mutateExecutionWorkflow, readExecutionAuthority, readInactiveCoordinatorSessions,
  promotionGapDisposition, registerShippedExecution,
  repairTerminalDeliveryEvidence,
  reopenExecutionWorkflow, resolveProcessHarnessDir, setArtifactStore,
  type ActivationAttestation,
  type ExecutionIdentity, type ExecutionToken, type RegistrationWorkflow, type WorkflowCompoundOutcome,
  type WorkflowDeliveryEvidence, type WorkflowExecutionOperation, type WorkflowExecutionPolicy,
} from "@mstar-harness/engine";
import { redactSecrets } from "@mstar-harness/engine/src/audit";
import { activationAttestationDocumentConstraints, activationAttestationDocumentSchema } from "../activation-attestation.js";
import { commandEnvelopeSchema, shellWord } from "../envelope.js";
import { unexpectedThrowFailure } from "./family-refusal.js";
import { refusalEnvelope } from "../envelope.js";
import { IDENTITY_SUPPLIES, SESSION_REF_SUPPLIES, TOKEN_SUPPLIES, withLeafSeat } from "../identity-supplies.js";
import { closedReplacementFacts, registerArgv, replacementRegistrationArgv, type RegisterFacts, type ReplacementFacts } from "../replacement-registration.js";
import { bindArgv, recoverArgv, scopedNext, statusRead, statusReadThen, terminalRepairStep, type NavigationScope } from "./navigation.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";

const transitions = [
  { name: "phase", effect: "write" as const }, { name: "lifecycle", effect: "write" as const },
  { name: "execution-policy", effect: "write" as const }, { name: "delivery-worktree", effect: "write" as const },
];
type Call = Readonly<{
  context: InvocationContext;
  harness: string | undefined;
  register?: RegisterFacts;
  /** The absolute document the caller supplied on an adoption; its retry re-presents it.
   * see packages/engine/src/execution-store.ts (adoptTerminalWorkflow) */
  attestation?: string;
  /** The caller selected the terminal `workflow evidence --reason` repair; its retry keeps the route.
   * see packages/engine/src/execution-discard.ts (repairTerminalDeliveryEvidence) */
  terminalEvidence?: boolean;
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
 * see packages/engine/src/workflow.ts (derivePlanRegistration) */
function canonicalTitle(facts: RegisterFacts | undefined): string | undefined {
  if (facts?.planFile === undefined) return undefined;
  try {
    // see packages/engine/src/workflow.ts (derivePlanRegistration: the declared title is a constraint, the heading the authority)
    return derivePlanRegistration({
      harnessDir: facts.harnessDir,
      plan: { ...(facts.planId === undefined ? {} : { id: facts.planId }), file: facts.planFile },
    }).plan.title;
  } catch {
    return undefined;
  }
}

/**
 * The recorded coordinator row a reopen left unusable: adoption revokes the
 * former holder WITHOUT deleting its row, and neither the ordinary bind nor the
 * creator fence can install a later caller — only the recovery naming it can.
 * see packages/engine/src/execution-store.ts (bindExecutionSession, adoptTerminalWorkflow)
 */
async function recordedHolder(call: Call, workflow: string): Promise<string | undefined> {
  if (workflow.startsWith("<")) return undefined;
  const root = resolveProcessHarnessDir(call.context.cwd, call.harness);
  if (root === null) return undefined;
  try {
    return (await readInactiveCoordinatorSessions({ harnessDir: root }, workflow)).at(-1);
  } catch {
    // see packages/engine/src/execution-store.ts (readInactiveCoordinatorSessions): the reopen just committed against this root, so an unreadable row set leaves the bind fallback.
    return undefined;
  }
}

/** The seat a running lifecycle projects: a caller who is not the holder can only
 * replace it through the recovery naming that holder, a free seat takes the bind,
 * and an unreadable authority proves neither — it is never read as free.
 * see packages/engine/src/execution-store.ts (readWorkflowView: coordinator is the ACTIVE session row) */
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
    // see packages/engine/src/execution-read.ts (readExecutionAuthority)
    return "unreadable";
  }
}

// see packages/engine/src/execution-workflow.ts (applyWorkflowOperation): the step is the one the resulting lifecycle reaches
async function workflowNext(id: string, workflowId: unknown, data: unknown, call: Call): Promise<string[][] | undefined> {
  const scope = scopeOf(call);
  const workflow = typeof workflowId === "string" && workflowId !== "" ? workflowId : "<workflow-id>";
  // Registration and reopen leave a running lifecycle whose seat may already be
  // held: the bind is lawful only for an identified caller the store does not
  // already bind elsewhere.
  // see packages/engine/src/execution-store.ts (bindExecutionSession)
  if (id === "workflow.register" || id === "workflow.reopen") {
    // A different LIVE holder keeps the seat across a reopen: only recovery replaces it.
    // see packages/engine/src/execution-workflow.ts (reopenExecutionWorkflow preserves the coordinator binding)
    const held = (data as { data?: { workflows?: Array<{ state?: { id?: unknown }; coordinator?: { sessionId?: unknown } | null }> } } | null)
      ?.data?.workflows?.find((entry) => entry.state?.id === workflowId)?.coordinator?.sessionId;
    if (typeof held === "string" && held !== "" && held !== call.context.sessionId) return scopedNext([recoverArgv(workflow, held)], scope);
    // No projection means no live seat: adoption kept the former holder's
    // revoked row, which the bind and the creator fence both refuse.
    // see packages/engine/src/execution-store.ts (adoptTerminalWorkflow revokes the holder row)
    const revoked = id === "workflow.reopen" && (held === undefined || held === "")
      ? await recordedHolder(call, workflow)
      : undefined;
    // Lawful from a distinct replacement identity, states a NEW --session-id.
    // see packages/engine/src/execution-workflow.ts (recoverExecutionCoordinator: self-settlement)
    if (revoked !== undefined) return scopedNext([recoverArgv(workflow, revoked)], scope);
    // An anonymous caller has no identity to bind with, and the bind refuses
    // without one; the identity step comes first.
    // see packages/commands/src/families/plan.ts (plan.bind requires an acquired identity)
    if (call.context.sessionId === undefined) return scopedNext([bindArgv(workflow, "<session-id>")], scope);
    return scopedNext([bindArgv(workflow)], scope);
  }
  // A terminal close leaves the registry, so its status comes from the terminal projection.
  // see packages/engine/src/execution-store.ts (ExecutionState: the receipt carries the resulting lifecycle)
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
  // see packages/engine/src/execution-store.ts (adoptTerminalWorkflow)
  if (id === "workflow.adopt-terminal") {
    return scopedNext([status === "failed" || status === "stopped"
      ? ["mstar", "workflow", "reopen", "--workflow", workflow, "--reason", "<text>"]
      : ["mstar", "status", "workflow-close", "--workflow", workflow, "--reason", "<text>"]], scope);
  }
  switch (status) {
    case "running":
      return scopedNext([["mstar", "plan", "show", "--workflow", workflow, "--plan", "<plan-id>"]], scope);
    case "paused":
      // A paused lifecycle is resumed; a plan read on it is refused anyway.
      // see packages/engine/src/execution-workflow.ts (assertRunningWorkflow)
      return scopedNext([["mstar", "workflow", "lifecycle", "--workflow", workflow, "--status", "running", "--reason", "<text>"]], scope);
    case "failed":
    case "stopped":
      return scopedNext([["mstar", "workflow", "reopen", "--workflow", workflow, "--reason", "<text>"]], scope);
    case "completed": {
      // The closed header's own kind and anchors decide what its replacement
      // must restate; a bare register refuses an incomplete declaration.
      // see packages/engine/src/workflow.ts (assertDeliveryRegistrationCoherence)
      const facts = await closedReplacementFacts(call.context.cwd, call.harness, workflow === "<workflow-id>" ? undefined : workflow);
      return scopedNext([replacementRegistrationArgv("<new-workflow-id>", facts)], scope);
    }
    default:
      return undefined;
  }
}

// see packages/engine/src/execution-workflow.ts (reopenExecutionWorkflow guards): the continuation keys on the structured cause, and undefined means the repair is not argv — the recovery states it.
async function workflowRefusedNext(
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
  // see packages/engine/src/execution-discard.ts (discardRefusal)
  if (code === "workflow.discard-not-terminal") {
    return scopedNext([["mstar", "status", "workflow-close", "--workflow", workflow, "--reason", "<text>"]], scope);
  }
  if (code === "workflow.discard-promotion-missing") {
    const missing = Array.isArray(details?.missing) ? details.missing.filter((entry): entry is string => typeof entry === "string") : [];
    // Only a missing development delivery block is repairable on the terminal
    // header; a row, kind or registration gap has no mutating route at all.
    // see packages/engine/src/execution-discard.ts (promotionGapDisposition)
    if (promotionGapDisposition(missing) !== "delivery-block") return undefined;
    return scopedNext([["mstar", "workflow", "evidence", "--workflow", workflow, "--reason", "<text>",
      "--file", "<absolute-json>"]], scope);
  }
  if (code === "workflow.evidence-terminal-refused") {
    // Each refusal cause names its own route: a still-ACTIVE header continues
    // through the ordinary evidence route, a failed or stopped one is discarded,
    // and only payload errors replay the same terminal repair.
    // see packages/engine/src/execution-discard.ts
    const cause = details?.cause;
    if (cause === "not-terminal") {
      return scopedNext([["mstar", "workflow", "evidence", "--workflow", workflow, "--file", "<absolute-json>"]], scope);
    }
    // A failed or stopped lifecycle promoted nothing, so it is discarded directly.
    // see packages/engine/src/execution-discard.ts (terminalEvidenceRefusal not-completed)
    if (cause === "not-completed") {
      return scopedNext([["mstar", "workflow", "discard", "--workflow", workflow, "--reason", "<text>"]], scope);
    }
    if (cause === "already-recorded") {
      // see packages/commands/src/families/navigation.ts (terminalRepairStep):
      // absent promotion-gap facts are unknown, never a reason to advertise a write.
      const step = terminalRepairStep(details);
      if (step === "discard") {
        return scopedNext([["mstar", "workflow", "discard", "--workflow", workflow, "--reason", "<text>"]], scope);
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
  const executionPolicyArgv = (): string[][] =>
    [["mstar", "workflow", "execution-policy", "--workflow", workflow, "--file", "<absolute-json>"]];
  if (code === "workflow.reopen-completed") {
    return scopedNext([replacementRegistrationArgv("<new-workflow-id>", replacement)], scope);
  }
  // A retired integration anchor is never resurrected; further work registers
  // a replacement under the current shape.
  // see packages/engine/src/execution-workflow.ts (workflow.reopen-retired-anchor)
  if (code === "workflow.reopen-retired-anchor") {
    return scopedNext([replacementRegistrationArgv("<new-workflow-id>", replacement)], scope);
  }
  if (code === "workflow.reopen-not-terminal") {
    if (details?.status === "paused") return scopedNext([["mstar", "workflow", "lifecycle", "--workflow", workflow, "--status", "running", "--reason", "<text>"]], scope);
    if (details?.status !== "running") return undefined;
    // A running lifecycle needs no reopen, and the seat decides the step: this
    // caller's own held seat takes the bind (which resolves the root this call
    // named — `status validate` now names the resolved harness), a different live
    // holder can only be replaced by the audited recovery naming it, and a bind
    // from this identity would be refused.
    // see packages/engine/src/execution-store.ts (bindExecutionSession: a live holder is never replaced by a bind)
    const seat = await coordinatorSeat(call, workflow);
    if (seat === "unreadable") return undefined;
    if (seat !== "free") {
      // see packages/engine/src/execution-store.ts (readWorkflowView: the ACTIVE session row is the seat):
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
    // see packages/engine/src/execution-store.ts (adoptTerminalWorkflow revokes the holder row)
    const revoked = await recordedHolder(call, workflow);
    if (revoked !== undefined) return scopedNext([recoverArgv(workflow, revoked)], scope);
    // An anonymous caller has no identity to bind with.
    // see packages/commands/src/families/plan.ts (plan.bind requires an acquired identity)
    if (call.context.sessionId === undefined) return scopedNext([bindArgv(workflow, "<session-id>")], scope);
    return scopedNext([bindArgv(workflow)], scope);
  }
  // The selected document's H1 is the title authority; the correction restates it
  // on the same registration, which is why the retry reads that document.
  // see packages/engine/src/workflow.ts (derivePlanRegistration)
  if (code === "workflow.register.title-constraint") {
    const title = canonicalTitle(call.register);
    if (title === undefined) return undefined;
    return scopedNext([registerArgv(workflow, call.register, title)], scope);
  }
  // The delivery-evidence consultation is the workflow close's own gate. Each
  // member the refusal names has its own repair: a registered anchor is
  // recorded, the compound disposition is evidence, and a completion policy is
  // fixed at registration, so it closes as failed and re-registers.
  // see packages/engine/src/workflow.ts (consultDeliveryEvidence)
  if (code === "coordination.invalid-transition" && typeof details?.code === "string" && details.code.startsWith("PHASE6_")) {
    if (details.code === "PHASE6_DELIVERY_EVIDENCE_INCOMPLETE") {
      const missing = Array.isArray(details.missing) ? details.missing.filter((entry): entry is string => typeof entry === "string") : [];
      if (missing.some((entry) => entry.startsWith("completion_policy"))) {
        return scopedNext([["mstar", "workflow", "lifecycle", "--workflow", workflow, "--status", "failed", "--reason", "<text>"]], scope);
      }
      // see packages/commands/src/families/navigation.ts (scopedNext): the anchors are
      // emitted at the use site so the continuation is a direct literal.
      if (missing.includes("branch.work") || missing.includes("branch.target")) {
        return scopedNext([["mstar", "workflow", "delivery-anchors", "--workflow", workflow,
          ...(missing.includes("branch.work") ? ["--branch-work", "<branch>"] : []),
          ...(missing.includes("branch.target") ? ["--branch-target", "<branch>"] : []),
          "--reason", "<text>"]], scope);
      }
      return scopedNext(evidenceArgv(), scope);
    }
    if (details.code === "PHASE6_DELIVERY_KIND_UNREGISTERED") {
      return scopedNext([["mstar", "workflow", "lifecycle", "--workflow", workflow, "--status", "failed", "--reason", "<text>"]], scope);
    }
    return undefined;
  }
  // A close before its rows are Done continues at the row read the refusal names.
  // see packages/engine/src/execution-workflow.ts (applyLifecycleTransition)
  if (code === "coordination.invalid-transition" && Array.isArray(details?.not_done)) {
    return scopedNext([["mstar", "plan", "show", "--workflow", workflow, "--plan", "<plan-id>"]], scope);
  }
  // A recovery naming a revoked predecessor is refused while a DIFFERENT live
  // holder owns the workflow: the holder's own reference or an audited recovery
  // naming THAT holder is the way back, never this row.
  // see packages/engine/src/execution-workflow.ts (recoverExecutionCoordinator)
  if (code === "coordination.invalid-transition" && typeof details?.holder === "string" && details.holder !== "") {
    return scopedNext([recoverArgv(workflow, details.holder)], scope);
  }
  // The caller's own coordinator row is suspended, revoked or absent.
  // see packages/engine/src/execution-store.ts (liveSession)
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
  if (code === "workflow.execution-policy.file-malformed" || (readFailure && id === "workflow.execution-policy")) return scopedNext(executionPolicyArgv(), scope);
  // The engine refused the SUPPLIED attestation or blocked the activation on
  // it; the same verb without --attestation lets the engine generate the
  // document from its own recorded facts.
  // see packages/engine/src/execution-store.ts (adoptTerminalWorkflow) and
  // packages/engine/src/store-activation.ts (attestationRefusal)
  if (code === "store.attestation-invalid" || code === "store.activation-blocked") {
    return id === "workflow.reopen"
      ? scopedNext([["mstar", "workflow", "reopen", "--workflow", workflow, "--reason", "<text>"]], scope)
      : id === "workflow.adopt-terminal"
        ? scopedNext([["mstar", "workflow", "adopt-terminal", "--workflow", workflow, "--reason", "<text>"]], scope)
        : undefined;
  }
  const attestationRefused = code === `${id}.attestation-unreadable` || code === `${id}.attestation-malformed` || readFailure;
  if (attestationRefused) {
    return id === "workflow.reopen"
      ? scopedNext([["mstar", "workflow", "reopen", "--workflow", workflow, "--reason", "<text>"]], scope)
      : id === "workflow.adopt-terminal"
        ? scopedNext([["mstar", "workflow", "adopt-terminal", "--workflow", workflow, "--reason", "<text>"]], scope)
        : undefined;
  }
  // see packages/engine/src/execution-store.ts (adoptTerminalWorkflow: omitted --expect derives the revision)
  if (code === "execution.adoption-refused" && details?.adoption_refusal === "active-session-proof-incomplete") {
    // The supplied document is the caller's own evidence: the retry re-presents
    // THAT file and extends its stop list, never an unsigned one the engine would
    // then generate for it.
    // see packages/engine/src/store-activation.ts (attestationRefusal)
    return scopedNext([["mstar", "workflow", "adopt-terminal", "--workflow", workflow, "--reason", "<text>",
      ...(call.attestation === undefined ? [] : ["--attestation", call.attestation])]], scope);
  }
  if (code === "execution.header-revision-conflict") {
    // Terminal-header revisions are shared by discard, adoption and the
    // terminal evidence repair; the retry is the verb that was attempted.
    // see packages/engine/src/execution-discard.ts
    if (id === "workflow.evidence") {
      // The re-read and the retry it makes runnable both address the store this
      // call resolved; a root that cannot be resolved publishes no continuation.
      // see packages/commands/src/families/navigation.ts (statusReadThen)
      return statusReadThen(scope, ["mstar", "workflow", "evidence", "--workflow", workflow, "--reason", "<text>", "--file", "<absolute-json>"]);
    }
    return scopedNext([id === "workflow.discard"
      ? ["mstar", "workflow", "discard", "--workflow", workflow, "--reason", "<text>"]
      : ["mstar", "workflow", "adopt-terminal", "--workflow", workflow, "--reason", "<text>"]], scope);
  }
  if (code === "collaboration.mode-unavailable") return undefined;
  // A running lifecycle's token is published; a terminal header's is not, so the
  // reopen's own omitted expectation is the only repair.
  // see packages/engine/src/execution-store.ts (assertExecutionToken)
  if (code === "execution.stale-token") {
    if (id === "workflow.reopen") return scopedNext([["mstar", "workflow", "reopen", "--workflow", workflow, "--reason", "<text>"]], scope);
    // The current token is published by `status validate`, which now names the
    // addressed root; a foreign invocation reads that store through --harness.
    // see packages/commands/src/families/navigation.ts (statusRead)
    const read = statusRead(scope, ["mstar", "status", "validate"]);
    return read.length === 0 ? undefined : scopedNext(read, scope);
  }
  return undefined;
}

function ok<T>(id: string, data: T, next?: string[][]): CommandEnvelope<T> {
  return { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data, ...(next === undefined ? {} : { next }) };
}
const IDENTITY_RECOVERY =
  "launch `mstar session run --workflow <id> --role coordinator -- <argv>` for a minted identity, or pass an explicit acquired `--session-id`; a launch does not bind, so first establish the binding with `mstar plan bind --workflow <id>`";
const attestationRules = activationAttestationDocumentConstraints
  .map(({ path: rulePath, rule }) => `${rulePath}: ${rule}`)
  .join(" ");



class WorkflowInputError extends Error {}
async function engineRefusal(id: string, error: unknown, call: Call, workflow?: unknown): Promise<CommandEnvelope<never>> {
  if (error instanceof WorkflowInputError) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: error.message });
  const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : undefined;
  const message = error instanceof Error ? error.message : String(error);
  // The engine's shared path-component guard throws a plain Error for a hostile
  // workflow id. That is a caller-input refusal with a repair, not an internal
  // fault, so it keeps the register refusal contract instead of the classifier.
  // see packages/engine/src/kernel/path.ts (assertSafePathComponent)
  if (code === undefined && id === "workflow.register" && message.includes("single safe path component")) {
    return refusalEnvelope({
      command: id,
      status: "refused",
      code: "workflow.invalid-id",
      exitCode: 1,
      message,
      recovery: "Pass --workflow with a single safe path component ([A-Za-z0-9._-]+, never `..` or a path separator), then rerun `mstar workflow register --workflow <id>`.",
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
  // The structured facts of one settled-adoption refusal, when the engine
  // carries them: which ACTIVE holders it addressed and which settlement rule
  // refused. Keying the recovery on these facts (not on refusal wording) lets
  // the supported recovery name real targets.
  const adoptionRefusal = code === "execution.adoption-refused" && details !== undefined && typeof details.adoption_refusal === "string"
    ? details.adoption_refusal
    : undefined;
  const holders = details !== undefined && Array.isArray(details.active_holder_sessions)
    ? details.active_holder_sessions.filter((value): value is string => typeof value === "string")
    : [];
  const holderList = holders.map((sessionId) => JSON.stringify(sessionId)).join(", ");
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
  // The addressed root, resolved once: recovery prose that tells the operator to
  // read the status names the store this call actually addressed.
  // see packages/engine/src/coordination.ts (resolveProcessHarnessDir)
  let controlRoot: string | null = null;
  try {
    controlRoot = resolveProcessHarnessDir(call.context.cwd, call.harness);
  } catch {
    controlRoot = null;
  }
  const quotedControlRoot = controlRoot === null ? null : shellWord(controlRoot);
  const statusValidateCommand = quotedControlRoot === null
    ? "mstar status validate"
    : `mstar status validate --harness ${quotedControlRoot}`;
  const recovery = proofIncomplete
    ? `Omit --attestation and the engine GENERATES the settlement document from the addressed holder rows itself, naming the listed ACTIVE ` +
      `coordinator session(s) ${holderList}, and records it with the adoption — that is the supported default. Alternatively, add each listed ` +
      `session to the supplied document's stoppedSessions with state "stopped" or "reloaded" and retry. The refusal details include the full ` +
      `attestationContract schema and constraints; rows outside the addressed workflow are never settled.`
    : adoptionRefusal === "self-settlement"
        ? "Run the adoption from a distinct operator identity — an acquired session id other than the ACTIVE holder row this " +
          "adoption settles; the settlement must come from an observer other than the identity being settled."
        : code.startsWith("workflow.discard-")
          ? code === "workflow.discard-not-terminal"
            ? "Finish the lifecycle through `mstar status workflow-close --workflow <id> --reason <text>`, then retry the discard once the header is terminal and unregistered."
            : code === "workflow.discard-promotion-missing"
              ? promotionBlockIsRepairable
                ? "Record the missing development delivery block with `mstar workflow evidence --workflow <id> --reason <text> --file <absolute-json>` (positive header revision CAS), then retry the discard."
                : "No mutating repair exists for a terminal lifecycle's row, delivery-kind or registration gap: its rows are history and are never reopened or completed after the fact. Preserve the execution store as evidence and escalate to the operator or PM; the discard stays refused."
              : code === "workflow.discard-composite-open"
                ? "Abandon each listed prepared composite operation through `mstar store composite-abandon --operation <id> --operator <name> --reason <text>`, then retry the discard."
                : "No execution header remains under that id: an identical retry of a committed discard replays its recorded receipt, and a different operation id has nothing to remove. Confirm the id with `" + statusValidateCommand + "`."
          : code === "workflow.evidence-terminal-refused"
            ? details?.cause === "not-terminal"
              ? "This header is still running or still registered: omit --reason to record delivery evidence through the ordinary ACTIVE coordinator route, or close the lifecycle first."
              : details?.cause === "already-recorded"
                ? !Array.isArray(details.promotionGaps)
                  ? "The refusal published no promotion-gap facts, so a terminal repair cannot be proven admissible and no write is advertised. Re-read `" + statusValidateCommand + "`, preserve the execution store as evidence, and escalate to the operator or PM if no admissible repair appears."
                  : terminalRepairStep(details) === "escalate"
                    ? "The recorded evidence cannot be repaired into a promotion: non-delivery facts (a row status, completion record or registration anchor) still block it, and a terminal header never rewrites them. Preserve the execution store as evidence and escalate to the operator or PM; the repair and the discard stay refused."
                    : terminalRepairStep(details) === "discard"
                      ? "This terminal header already records `compound`, which is the whole development delivery rule; no replacement document is admissible, so the repair is spent. Proceed with `mstar workflow discard --workflow <id> --reason <text>`, which consumes the recorded evidence."
                      : "Remove the recorded optional `merge` from the --file payload and retry the same `mstar workflow evidence --workflow <id> --reason <text> --file <absolute-json>` supplying the missing `compound`; recorded evidence is preserved."
                : details?.cause === "unexpected-member" || details?.cause === "missing-compound"
                  ? "Correct the --file payload and retry the same `mstar workflow evidence --workflow <id> --reason <text> --file <absolute-json>`: only `compound` (and the optional `merge`) is accepted, and `compound` is required."
                  : "Preserve the execution store as evidence and escalate to the operator or PM. A terminal header's row, delivery-kind or registration gap has no mutating repair, and the discard stays refused."
          : code === "workflow.register.title-constraint"
          ? "Use the title in the selected plan document's H1, or correct that document before registering."
          : code === "execution.header-revision-conflict"
            ? id === "workflow.evidence"
              ? "Re-read `" + statusValidateCommand + "` for the current header revision and retry the same `mstar workflow evidence --workflow <id> --reason <text> --file <absolute-json>`, or omit --expect so the engine derives the locked revision."
              : "Run `" + statusValidateCommand + "` and retry with its current header revision, or omit --expect to derive the current revision inside the guarded transaction."
            : code === "execution.adoption-refused" && message.includes("has no header to adopt")
              ? "The missing header cannot be adopted; create/register a new workflow through `mstar workflow register` with a plan document it can read."
              : code === "execution.adoption-refused" && message.includes("already registered")
                ? "Run `mstar status workflow-close --workflow <id> --reason <text>` through the existing registered-workflow close path under the ACTIVE coordinator holder's binding."
                : code === "execution.adoption-refused" && message.includes("already has a terminal-adoption record")
                  ? "Read `" + statusValidateCommand + "`; the existing terminal-adoption record is already the close receipt, so no further adoption is needed."
                  : (id === "workflow.adopt-terminal" || id === "workflow.reopen") &&
                      (code === `${id}.attestation-unreadable` ||
                        code === `${id}.attestation-malformed` || posixReadFailure)
                      ? id === "workflow.reopen"
                        ? "Correct the --attestation override path, or omit --attestation and let the reopen generate the recovery-scope document from its own recorded facts (operator = the calling session, authorizationRef = the replay id). A supplied document carries version, attestedAt, operator.actor, operator.authorizationRef and a stoppedSessions array (possibly empty); consumers is optional and ignored."
                        : "Correct the --attestation override path, or omit --attestation and let the adoption generate the settlement document from the addressed ACTIVE holder rows; `mstar schema --command workflow.adopt-terminal` (payload contract adoptionAttestation) publishes the supplied document's structure and semantic constraints."
                    : (id === "workflow.evidence" || id === "workflow.execution-policy") &&
                      (code === `${id}.file-malformed` || posixReadFailure)
                      ? (id === "workflow.evidence"
                        ? call.terminalEvidence
                          ? "Correct the absolute JSON path supplied with --file, then retry the same terminal repair: `mstar workflow evidence --workflow <id> --reason <text> --file <absolute-json>` (positive header revision CAS)."
                          : "Correct the absolute JSON path supplied with --file, then retry mstar workflow evidence --workflow <id> --file <absolute-json>."
                        : "Correct the absolute JSON path supplied with --file, then retry mstar workflow execution-policy --workflow <id> --file <absolute-json>.")
                      : code === "store.attestation-invalid" || code === "store.activation-blocked"
                        ? "The engine refused this supplied attestation. Omit --attestation to use the document the verb generates from its own recorded facts, or correct the file: `mstar schema --command workflow.adopt-terminal` publishes the structural contract and semantic rules; the engine validator remains authoritative. Do not invent operator, consumer-readiness, or stop facts."
                        : code.startsWith("execution.adoption")
                          ? "Preserve the header and resolve the stated cause; re-read `" + statusValidateCommand + "` before retrying."
                          : undefined;
  const refusalDetails = details === undefined
    ? undefined
    : {
        ...details,
        ...(proofIncomplete ? {
          attestationContract: {
            schema: activationAttestationDocumentSchema.toJSONSchema(),
            constraints: activationAttestationDocumentConstraints,
          },
        } : {}),
      };
  const supportedRecovery = recovery ?? (code === "workflow.reopen-completed"
    ? "A completed lifecycle is never reopened and this route has no override: keep its recorded history and register a new lifecycle for further work (mstar workflow register)."
    : code === "workflow.reopen-not-terminal"
      ? "Read `" + statusValidateCommand + "`: only a failed or stopped lifecycle is reopened, and a running or paused one is already active."
      : statusValidateCommand + ".");
  // The completed-lifecycle case is the one refusal whose continuation needs the
  // closed header's own registration facts, so they are read once here and the
  // continuation receives them instead of re-deriving them.
  // see packages/commands/src/replacement-registration.ts
  const replacement = code === "workflow.reopen-completed" || code === "workflow.reopen-retired-anchor"
    ? await closedReplacementFacts(call.context.cwd, call.harness, typeof workflow === "string" ? workflow : undefined)
    : undefined;
  return refusalEnvelope({
    command: id, status: "refused", code, exitCode: 1,
    message,
    details: refusalDetails ?? {},
    recovery: supportedRecovery,
    next: await workflowRefusedNext(id, code, details, workflow, call, replacement),
  });
}
function absolute(value: string | undefined, field: string): string {
  if (value === undefined || !path.isAbsolute(value)) throw new WorkflowInputError(`${field} must be an absolute path`);
  return value;
}


/**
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
 * (`packages/engine/src/workflow.ts`). `policy` is parsed AND published through
 * this one schema, so `mstar schema --command workflow.execution-policy` states
 * the shape the `--file` route accepts — including the `plan_parallelism` set
 * the engine refuses anything outside of, taken from the engine's own
 * `PLAN_PARALLELISM_VALUES` so the accepted values have one authority and
 * cannot drift. `worktree_mode` / `push_policy` stay
 * accepted-but-opaque, and `passthrough` keeps the engine's own
 * `coordination.forbidden-field` guard as the authority on unknown keys: the
 * transport must not refuse them with a weaker message first.
 */
const workflowExecutionPolicySchema = z.object({
  plan_parallelism: z.enum(PLAN_PARALLELISM_VALUES).optional().describe("Concurrency contract: serial or parallel. Any other value is refused."),
  worktree_mode: z.unknown().optional().describe("Accepted-but-opaque worktree mode value; copied into the policy block unchanged."),
  push_policy: z.unknown().optional().describe("Accepted-but-opaque push policy value; copied into the policy block unchanged."),
}).passthrough();

function parseWorkflowExecutionPolicy(text: string): WorkflowExecutionPolicy {
  const parsed = workflowExecutionPolicySchema.safeParse(
    parseWorkflowJson<unknown>(text, "execution policy file", "workflow.execution-policy.file-malformed"),
  );
  if (!parsed.success) {
    // The refusal names the offending member(s) as the file spells them; a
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
    // The document excerpt Node appends before `is not valid JSON` (a truncated
    // excerpt carries an embedded `...`). The clause carries raw document bytes,
    // so the marker and everything from its opening double quote onward is
    // dropped together.
    .replace(/[:,]?\s*"[\s\S]*is not valid JSON\s*$/i, "")
    .replace(/[,\s]+is not valid JSON\s*$/i, "")
    .replace(/\s+in JSON at position \d+(?:\s*\(line \d+ column \d+\))?/gi, "")
    .replace(/\s+at position \d+(?:\s*\(line \d+ column \d+\))?/gi, "")
    .replace(/\s*\(line \d+ column \d+\)/gi, "")
    // The operand a runtime quotes after `Unexpected token` / `Unexpected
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

function schema() {
  return z.object({
    workflow: z.string().min(1).optional(), harness: z.string().optional(), planId: z.string().min(1).optional(),
    planTitle: z.string().min(1).optional(), planFile: z.string().min(1).optional(), deliveryKind: z.enum(WORKFLOW_DELIVERY_KINDS).optional(),
    project: z.union([z.string().min(1), z.array(z.string().min(1))]).optional(), branchWork: z.string().min(1).optional(), branchSource: z.string().min(1).optional(), branchTarget: z.string().min(1).optional(),
    completionPolicy: z.string().min(1).optional(), startedAt: z.string().min(1).optional(), expect: z.string().min(1).optional(),
    operation: z.string().min(1).optional(), file: z.string().min(1).optional(),
    sessionRef: z.string().min(1).optional(), sessionId: z.string().min(1).optional(), priorSession: z.string().min(1).optional(),
    reason: z.string().min(1).optional(), stopped: z.array(z.string()).optional(), attestation: z.string().min(1).optional(),
    operationId: z.string().min(1).optional(), authorizationRef: z.string().min(1).optional(), input: z.unknown().optional(),
    phase: z.string().min(1).optional(), status: z.string().min(1).optional(), path: z.string().min(1).optional(),
    compass: z.string().min(1).optional(), policy: z.unknown().optional(), json: z.boolean().optional(),
    row: z.array(z.unknown()).optional(), branchBase: z.string().min(1).optional(),
    branchTargetIteration: z.string().min(1).optional(), compassRef: z.string().min(1).optional(),
  });
}

function makeDefinition(
  id: string,
  description: string,
  effect: "read" | "write",
  keys: readonly string[],
  execute: (input: z.infer<ReturnType<typeof schema>>, context: InvocationContext) => Promise<CommandEnvelope<unknown>>,
  contextOptions: readonly { key: string; context: "sessionId" }[] = [],
  optionHelp: Readonly<Record<string, string>> = {},
  payloadOverride: Readonly<Record<string, z.ZodType>> = {},
): CommandDefinition {
  const input = schema().pick(Object.fromEntries(keys.map((key) => [key, true])) as never);
  const optionNames = [...keys, ...contextOptions.map(({ key }) => key)];
  return {
    id,
    ...(id === "workflow.register" ? {
      requirements: [
        { name: "workflow", ownership: "caller" as const, route: "cli" as const, required: true },
        { name: "planId", ownership: "caller" as const, route: "cli" as const, required: true, constraint: "must equal the plan_id declared in the selected plan document front matter (canonical form: plan_id: <id> inside the front matter fence)" },
        { name: "planTitle", ownership: "caller" as const, route: "cli" as const, required: true, constraint: "must equal the selected plan document's H1 title" },
        { name: "planFile", ownership: "caller" as const, route: "cli" as const, required: true, constraint: "must identify the selected plan document under the canonical plans directory" },
        { name: "deliveryKind", ownership: "caller" as const, route: "cli" as const, required: true, constraint: `must be one of ${WORKFLOW_DELIVERY_KINDS.join(" | ")}` },
        { name: "expect", ownership: "caller" as const, route: "cli" as const, required: false, tokenKind: "root" as const, constraint: "optional checked constraint on the current root execution token" },
        { name: "operation", ownership: "caller" as const, route: "cli" as const, required: false, constraint: "optional pinned replay id" },
        { name: "workflow", ownership: "caller" as const, route: "mcp" as const, required: true },
        { name: "planId", ownership: "caller" as const, route: "mcp" as const, required: true, constraint: "must equal the plan_id declared in the selected plan document front matter (canonical form: plan_id: <id> inside the front matter fence)" },
        { name: "planTitle", ownership: "caller" as const, route: "mcp" as const, required: true, constraint: "must equal the selected plan document's H1 title" },
        { name: "planFile", ownership: "caller" as const, route: "mcp" as const, required: true, constraint: "must identify the selected plan document under the canonical plans directory" },
        { name: "deliveryKind", ownership: "caller" as const, route: "mcp" as const, required: true, constraint: `must be one of ${WORKFLOW_DELIVERY_KINDS.join(" | ")}` },
        { name: "expect", ownership: "caller" as const, route: "mcp" as const, required: false, tokenKind: "root" as const, constraint: "optional checked constraint on the current root execution token" },
        { name: "operation", ownership: "caller" as const, route: "mcp" as const, required: false, constraint: "optional pinned replay id" },
      ],
    } : {}),
    ...(id === "iteration.register" ? {
      requirements: (["cli", "mcp"] as const).flatMap((route) => [
        { name: "expect", ownership: "caller" as const, route, required: false, tokenKind: "root" as const, constraint: "optional checked constraint on the current root execution token" },
        { name: "operation", ownership: "caller" as const, route, required: false, constraint: "optional pinned replay id" },
      ]),
    } : {}),
    ...(id === "workflow.evidence" ? {
      requirements: [
        { name: "workflow", ownership: "caller" as const, route: "cli" as const, required: true },
        { name: "file", ownership: "caller" as const, route: "cli" as const, required: true, constraint: "absolute path to UTF-8 JSON file containing delivery evidence" },
        { name: "workflow", ownership: "caller" as const, route: "mcp" as const, required: true },
        { name: "file", ownership: "caller" as const, route: "mcp" as const, required: true, constraint: "absolute path to UTF-8 JSON file containing delivery evidence" },
        ...(["cli", "mcp"] as const).flatMap((route) => [
          { name: "sessionRef", ownership: "caller" as const, route, required: false, tokenKind: "workflow" as const, constraint: "when supplied, exec-session-v1 coordinator reference for this workflow; ACTIVE writes always require the acquired current operator identity" },
          { name: "expect", ownership: "caller" as const, route, required: false, constraint: "optional CAS: the ACTIVE workflow token on the running route; a positive header revision on the terminal delivery repair (`--reason`). Omit it to let the engine derive the locked revision" },
          { name: "operation", ownership: "caller" as const, route, required: false, constraint: "ACTIVE write replay id; omitted creates one fresh id for this invocation; explicit values are preserved" },
          { name: "reason", ownership: "caller" as const, route, required: false, constraint: "required to repair a completed terminal workflow's missing development delivery block; selects that narrow route and records the operator decision. Omitted for the ordinary ACTIVE evidence route" },
        ]),
      ],
    } : {}),
    ...(id === "workflow.adopt-terminal" ? {
      requirements: [
        ...(["expect", "operation"] as const).flatMap((name) => [
          {
            name,
            ownership: "caller" as const,
            route: "cli" as const,
            required: false,
            // The explicit entry overrides the route-derived `expect` hint, so
            // it is also the entry that must publish the CAS token kind.
            ...(name === "expect" ? { tokenKind: "revision" as const } : {}),
            constraint: name === "expect"
              ? "optional positive header revision CAS; when omitted, the current addressed revision is derived inside the adoption transaction"
              : "optional replay identifier; when omitted, one operation id is generated for this invocation",
          },
          {
            name,
            ownership: "caller" as const,
            route: "mcp" as const,
            required: false,
            ...(name === "expect" ? { tokenKind: "revision" as const } : {}),
            constraint: name === "expect"
              ? "optional positive header revision CAS; when omitted, the current addressed revision is derived inside the adoption transaction"
              : "optional replay identifier; when omitted, one operation id is generated for this invocation",
          },
        ]),
        {
          name: "attestation",
          ownership: "caller" as const,
          route: "cli" as const,
          required: false,
          constraint: `optional explicit override: when omitted the engine generates the settlement document from the addressed ACTIVE holder rows and records it. A supplied document is an absolute JSON file path whose stoppedSessions must name every exact target as stopped/reloaded. The engine refuses undeclared/credential-bearing fields and self-settlement. ${attestationRules}`,
        },
        {
          name: "attestation",
          ownership: "caller" as const,
          route: "mcp" as const,
          required: false,
          constraint: `optional explicit override: the same absolute JSON path string (same-host paths remain usable), replacing the generated document 1:1. The structure is adoptionAttestation in the command schema, and engine-semantic constraints are: ${attestationRules}`,
        },
      ],
    } : {}),
    ...(id === "workflow.reopen" ? {
      requirements: (["cli", "mcp"] as const).flatMap((route) => [
        {
          name: "expect",
          ownership: "caller" as const,
          route,
          required: false,
          tokenKind: "workflow" as const,
          constraint:
            "checked CAS on the closed header's current terminal token; `mstar status validate` publishes that header as an identity row " +
            "(id, status, revision) only, and when omitted this verb reads the token itself and passes it explicitly, so the transition " +
            "is always CAS-guarded",
        },
        { name: "operation", ownership: "caller" as const, route, required: false, constraint: "optional replay id; omitted creates one fresh id for this invocation" },
        { name: "reason", ownership: "caller" as const, route, required: true, constraint: "recorded with the transition: the operator-facing justification, never generated from the request" },
        {
          name: "attestation",
          ownership: "caller" as const,
          route,
          required: false,
          constraint:
            "optional explicit override: an absolute JSON path to the operator's recovery-scope document (version, attestedAt, " +
            "operator.actor, operator.authorizationRef and a stoppedSessions array, possibly empty; consumers is optional and ignored). " +
            "When omitted the reopen generates the document from its own recorded facts (operator = the calling session, " +
            "authorizationRef = the replay id, empty stops because nothing is revoked). A supplied document is SELF-REPORTED " +
            "operator authorization — structure is validated, host liveness is not",
        },
      ]),
    } : {}),
    ...(id === "workflow.discard" ? {
      requirements: (["cli", "mcp"] as const).flatMap((route) => [
        {
          name: "expect",
          ownership: "caller" as const,
          route,
          required: false,
          tokenKind: "revision" as const,
          constraint:
            "optional positive terminal header revision CAS; `mstar status validate` lists that closed header as an identity row " +
            "(id, status, revision), and when omitted the engine derives the current addressed revision inside the discard transaction",
        },
        { name: "operation", ownership: "caller" as const, route, required: false, constraint: "optional replay identifier; when omitted, one operation id is generated for this invocation" },
        { name: "reason", ownership: "caller" as const, route, required: true, constraint: "recorded with the discard: the operator-facing justification for the irreversible delete, never generated from the request" },
      ]),
    } : {}),
    cli: {
      path: id.split("."),
      aliases: [],
      arguments: [],
      options: optionNames.map((key) => {
        const field = input.shape[key as keyof typeof input.shape];
        const variadic = key === "stopped" || field instanceof z.ZodArray || (field instanceof z.ZodOptional && field.unwrap() instanceof z.ZodArray) ||
          // Only `iteration.register` takes a repeatable `--project` (C4); the
          // plan registration keeps its single-value flag.
          (id === "iteration.register" && key === "project");
        return {
          key,
          flags: `--${key.replace(/[A-Z]/g, (x) => `-${x.toLowerCase()}`)} <value${variadic ? "..." : ""}>`,
          required: false,
          ...(variadic ? { variadic: true } : {}),
          ...(optionHelp[key] === undefined ? {} : { help: optionHelp[key] }),
          ...(contextOptions.find((option) => option.key === key) ?? {}),
        };
      }),
    },
    input,
    payloads: Object.fromEntries([
      ...keys.flatMap((key): [string, { schema: z.ZodType }][] => {
        if (key === "row") return [[key, { schema: z.array(z.unknown()) }]];
        const override = payloadOverride[key];
        return override === undefined ? [] : [[key, { schema: override }]];
      }),
      // An independent payload key whose option counterpart is a path (the
      // adapter reads the document), never an inline JSON field.
      ...Object.entries(payloadOverride)
        .filter(([key]) => !keys.includes(key))
        .map(([key, schema]): [string, { schema: z.ZodType }] => [key, { schema }]),
    ]),
    output: commandEnvelopeSchema,
    effects: [effect],
    description,
    execute,
  };
}

/**
 * Structural discovery shape for the engine-owned WorkflowDeliveryEvidence.
 * `mutateExecutionWorkflow` validates delivery evidence; the
 * `WorkflowDeliveryEvidence` type and deliveryEvidenceViolations are the
 * contract authorities for members, partial updates, lifecycle kind and the
 * merge/fulfilment invariants.
 */
const nonBlankEvidenceText = z.string().regex(/\S/, "must be non-empty");
const nonSkippedCompoundOutcomes = WORKFLOW_COMPOUND_OUTCOMES.filter(
  (outcome): outcome is Exclude<WorkflowCompoundOutcome, "skipped"> => outcome !== "skipped",
) as [Exclude<WorkflowCompoundOutcome, "skipped">, ...Exclude<WorkflowCompoundOutcome, "skipped">[]];
const compoundEvidenceSchema = z.union([
  z.object({ outcome: z.literal("skipped"), reason: nonBlankEvidenceText }).strict(),
  z.object({ outcome: z.enum(nonSkippedCompoundOutcomes), reason: nonBlankEvidenceText.optional() }).strict(),
]);
const mergeEvidenceSchema = z.object({ commit: z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/) }).strict();
const deliveryEvidenceFields = {
  compound: compoundEvidenceSchema.optional(),
  merge: mergeEvidenceSchema.optional(),
};
const deliveryCloseSchema = z.object({
  base_sha: z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/),
  result_sha: z.string().regex(/^[0-9a-f]{40}(?:[0-9a-f]{24})?$/),
  layer_ref: z.string().regex(/\S/),
}).strict();
const deliveryEvidenceSchema: z.ZodType<WorkflowDeliveryEvidence> = z.union([
  z.object({ ...deliveryEvidenceFields, compound: compoundEvidenceSchema }).strict(),
  z.object({ ...deliveryEvidenceFields, merge: mergeEvidenceSchema }).strict(),
  z.object({ delivery_close: deliveryCloseSchema }).strict(),
]);

/**
 * Non-blocking advisory for a `development` registration whose anchors cannot
 * describe a delivery: `work === target` names no delivery PR, and
 * `base === work` makes the delivery branch the source of its own change. The
 * registration still succeeds - the warning rides in the ok envelope's
 * `data.warnings` and never refuses.
 *
 * Both conditions are symmetric while the repair is not: either anchor may be
 * the mis-recorded one, and `delivery-anchors` accepts a re-recorded anchor
 * that is already correct. Each arm therefore names both corrections, so no
 * accepted repair leaves the collision in place.
 *
 * One triple can trip both arms (`base === work === target`), and each match is
 * its own sentence: reporting only the first would leave the second collision
 * unmentioned on the registration that recorded both.
 */
function deliveryAnchorWarnings(deliveryKind: string, base: string | undefined, work: string | undefined, target: string | undefined): string[] {
  if (deliveryKind !== "development" || work === undefined) return [];
  const warnings: string[] = [];
  if (work === target) {
    warnings.push(
      `--branch-work/--branch-target: both were recorded as ${JSON.stringify(work)}, so branch.work === branch.target and the anchors name no delivery PR. ` +
      "--branch-work is the branch the delivery PR comes from, normally the plan's own feature branch; " +
      "`mstar plan complete` compares it with the plan row's recorded working branch. " +
      "Either anchor may be the wrong one: if branch.work is the real delivery branch, record the branch it merges into with `mstar workflow delivery-anchors --workflow <id> --branch-target <branch> --reason <text>`; " +
      "if branch.target is right, record the delivery branch instead with `mstar workflow delivery-anchors --workflow <id> --branch-work <branch> --reason <text>`.",
    );
  }
  if (base === work) {
    warnings.push(
      `--branch-base/--branch-work: both were recorded as ${JSON.stringify(work)}, so branch.base === branch.work and the delivery branch is the source of the change. ` +
      "--branch-base is the protected branch the work was created from, not the delivery branch; " +
      "`mstar plan complete` compares branch.work with the plan row's recorded working branch. " +
      "Either anchor may be the wrong one: if branch.work is the real delivery branch, record its creation base with `mstar workflow delivery-anchors --workflow <id> --branch-base <branch> --reason <text>`; " +
      "if branch.base is the real creation base, record the delivery branch instead with `mstar workflow delivery-anchors --workflow <id> --branch-work <branch> --reason <text>`.",
    );
  }
  return warnings;
}

export function getWorkflowCommandDefinitions(): readonly CommandDefinition[] {
  const commonRegister = ["workflow", "planId", "planTitle", "planFile", "deliveryKind", "project", "branchBase", "branchWork", "branchSource", "branchTarget", "completionPolicy", "startedAt", "harness", "expect", "operation", "json"] as const;
  const defs: CommandDefinition[] = [
    makeDefinition("workflow.register", "Register a standalone plan workflow on the ACTIVE execution authority.", "write", commonRegister, async (input, context) => {
      // The registration inputs are the request a title repair restates: the
      // selected document is re-read for the canonical H1, never edited.
      // see packages/engine/src/workflow.ts (derivePlanRegistration)
      const call: Call = {
        context, harness: input.harness,
        register: {
          harnessDir: resolveProcessHarnessDir(context.cwd, input.harness) ?? "",
          ...(input.planId === undefined ? {} : { planId: input.planId }),
          ...(input.planFile === undefined ? {} : { planFile: input.planFile }),
          ...(input.deliveryKind === undefined ? {} : { deliveryKind: input.deliveryKind }),
          ...(typeof input.project === "string" ? { project: input.project } : {}),
          ...(input.branchBase === undefined ? {} : { branchBase: input.branchBase }),
          ...((input.branchWork ?? input.branchSource) === undefined ? {} : { branchWork: input.branchWork ?? input.branchSource }),
          ...(input.branchTarget === undefined ? {} : { branchTarget: input.branchTarget }),
          ...(input.completionPolicy === undefined ? {} : { completionPolicy: input.completionPolicy }),
          ...(input.startedAt === undefined ? {} : { startedAt: input.startedAt }),
          ...(typeof input.expect === "string" ? { expect: input.expect } : {}),
          ...(input.operation === undefined ? {} : { operation: input.operation }),
        },
      };
      try {
        const required = [input.workflow, input.planId, input.planTitle, input.planFile, input.deliveryKind];
        if (required.some((value) => value === undefined || value.trim() === "")) return refusalEnvelope({ command: "workflow.register", status: "usage", code: "command.invalid-input", exitCode: 2, message: "workflow, planId, planTitle, planFile and deliveryKind are required" });
        if (!(WORKFLOW_DELIVERY_KINDS as readonly string[]).includes(input.deliveryKind!)) return refusalEnvelope({ command: "workflow.register", status: "usage", code: "command.invalid-input", exitCode: 2, message: `deliveryKind must be one of ${WORKFLOW_DELIVERY_KINDS.join(" | ")}` });
        // The shared schema admits the repeatable form for `iteration.register`,
        // so an array reaching this handler is a caller mistake that must be
        // refused, never dropped: a plan workflow records ONE project id.
        if (Array.isArray(input.project)) {
          return refusalEnvelope({
            command: "workflow.register",
            status: "usage",
            code: "command.invalid-input",
            exitCode: 2,
            message: `project takes one value on this command; a plan workflow records one project register id (received ${JSON.stringify(input.project)})`,
            recovery: "Pass the single project id once (--project <projectId>). Multi-project membership is an iteration surface: register it with repeated `mstar iteration register --project <projectId>`.",
          });
        }
        const harnessDir = resolveProcessHarnessDir(context.cwd, input.harness);
        if (harnessDir === null) return refusalEnvelope({ command: "workflow.register", status: "usage", code: "command.invalid-input", exitCode: 2, message: "harness dir not found; supply harness" });
        // `--branch-source` is the deprecated alias of `--branch-work`: the two
        // flags write the one delivery branch, and the current name wins when
        // both are supplied.
        const branchWork = input.branchWork ?? input.branchSource;
        const workflow: RegistrationWorkflow = { kind: "plan", workflowId: input.workflow!, options: { harnessDir, plan: { id: input.planId!, title: input.planTitle!, file: input.planFile! }, deliveryKind: input.deliveryKind as never, ...(input.project === undefined ? {} : { project: input.project }), ...(input.branchBase === undefined ? {} : { branchBase: input.branchBase }), ...(branchWork === undefined ? {} : { branchWork }), ...(input.branchTarget === undefined ? {} : { branchTarget: input.branchTarget }), ...(input.completionPolicy === undefined ? {} : { completionPolicy: input.completionPolicy }), ...(input.startedAt === undefined ? {} : { startedAt: input.startedAt }) } };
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
        return ok("workflow.register", warnings.length === 0 ? result : { ...result, warnings }, await workflowNext("workflow.register", input.workflow, result, call).catch(() => undefined));
      } catch (error) {
        return await engineRefusal("workflow.register", error, call, input.workflow);
      }
    }, [{ key: "sessionId", context: "sessionId" }], {
      expect: `Optional checked CAS constraint: ${TOKEN_SUPPLIES.root}`,
      planTitle: "Must match the selected plan document's H1; that document is the registration authority.",
      branchWork: "The delivery branch recorded as branch.work: the branch the delivery PR comes from, normally the plan's own feature branch. `mstar plan complete` compares it with the plan row's recorded working branch, so a default/protected branch name here is normally wrong — and a wrong value is repairable on a running workflow with mstar workflow delivery-anchors.",
      branchBase: "The branch this workflow was created from, recorded as branch.base: the protected merge anchor. It is not the delivery branch, so recording the same branch as --branch-work is advised against; a wrong value is repairable on a running workflow with mstar workflow delivery-anchors.",
      branchSource: "Deprecated alias of --branch-work: it records the same delivery branch (branch.work).",
      branchTarget: "The delivery target anchor recorded as branch.target: the branch the delivery merges into. A wrong value is repairable on a running workflow with mstar workflow delivery-anchors.",
    }),
    makeDefinition("workflow.evidence", "Record delivery evidence through the ACTIVE coordinator operation. `--file` is a pathname (never inline JSON): it must be absolute and name a UTF-8 JSON file containing a non-empty object with at least one member. For `development`, members are any subset of compound {outcome: created|updated|skipped, reason?: non-empty string; reason is required for skipped} and merge {commit: full lowercase 40- or 64-hex provider merge/squash commit}. The merge member is OPTIONAL, but a supplied one must record its commit: omit it when the delivery's commits are already patch-equivalent upstream, because the close proves the merge from local Git. A `verification/report-only` workflow records no delivery evidence: its registered completion_policy is a registration-time declaration, so any member is refused. Omit untouched members; supplied members are complete blocks, not sub-field patches. The PR identity is the registered branch.work/branch.target pair and is never recorded here; a `completed` close proves the merge by local Git association in the plan worktree (delivery tip contained in the target, every delivery commit patch-equivalent upstream, or the recorded commit carrying the delivery's own diff) and refuses an unmerged delivery with the fetch/record recovery. The registered delivery kind selects permitted members. An iteration advances its delivery line with ONE `delivery_close: {base_sha, result_sha, layer_ref}` member instead (accepted only after every plan is Done): base_sha is the delivery line's CURRENT tip — the accepted head ref's current commit, which may sit above the last accepted floor `delivery.head_sha` by later compound commits — result_sha is a forward commit on that tip, and layer_ref is the workflow's owned local layer ref (`iteration-stack/<workflow-id>/sNN`) that already publishes result_sha. A close delta publishes on a SUCCESSOR ref: keep the accepted head ref at its current pre-close tip and name a new workflow-owned layer ref above it; never advance the accepted head ref onto the result. `--expect` and `--operation` optionally constrain this ACTIVE write.", "write", ["workflow", "file", "sessionRef", "expect", "operation", "reason", "harness"], async (input, context) => {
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
          // see packages/engine/src/execution-discard.ts (repairTerminalDeliveryEvidence)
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
          return ok("workflow.evidence", repaired, scopedNext([["mstar", "workflow", "discard", "--workflow", input.workflow, "--reason", "<text>"]], scopeOf({ context, harness: input.harness })));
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
    }, [{ key: "sessionId", context: "sessionId" }], {
      expect: `Optional CAS expectation: ${TOKEN_SUPPLIES.workflow}; on the terminal delivery repair (\`--reason\`) a positive header revision instead.`,
      sessionRef: `session transport: ${SESSION_REF_SUPPLIES}`,
      file: "Path-only wire: absolute path to a UTF-8 JSON file; inline JSON text is not accepted.",
      reason: "Required only to repair a completed terminal workflow's missing development delivery block: selects that narrow route, records the operator decision, and may fill only `compound` (plus the optional `merge`). Never reopens the workflow or touches a plan row.",
    }, { delivery: deliveryEvidenceSchema }),
    makeDefinition("workflow.delivery-anchors", "Repair a RUNNING workflow's delivery anchors (`branch.base` / `branch.work` / `branch.target`) under the workflow CAS token. Name the anchor(s) to record with `--branch-base`, `--branch-work` and/or `--branch-target`: an anchor you do not name keeps the value the workflow already registers, and the named values are written in one transaction. Each anchor you do name must be a non-empty branch name. `--reason` is required, and the correction is revisable and repeatable for as long as the workflow keeps running. A closed lifecycle is refused by the pre-existing workflow-wide amend guard.", "write", ["workflow", "branchBase", "branchWork", "branchSource", "branchTarget", "reason", "sessionRef", "expect", "operation", "harness"], async (input, context) => {
      const id = "workflow.delivery-anchors";
      try {
        // Every flag this verb requires is reported in ONE usage refusal: an
        // agent that omitted two of them must not have to guess its way to the
        // second on a retry.
        // One anchor is enough: the operator who mistyped only the delivery
        // branch must not restate a correct --branch-target. `--branch-source`
        // is the deprecated alias of `--branch-work`: both write one field, and
        // the current name wins when both are supplied.
        const work = input.branchWork ?? input.branchSource;
        const reason = input.reason ?? "";
        const missing = [
          ...(input.workflow === undefined ? ["workflow is required; inspect registered workflows with mstar status validate."] : []),
          ...(work === undefined && input.branchBase === undefined && input.branchTarget === undefined
            ? ["at least one delivery anchor is required; name the anchor being recorded, and an anchor you do not name keeps its registered value."]
            : []),
          ...(reason.trim() === "" ? ["a non-empty reason is required: state why the delivery anchors are being corrected, so the repair is auditable."] : []),
        ];
        // The row address is re-tested in the condition because a reported
        // workflow sentence does not narrow `input.workflow` for the checks
        // below; `missing` already carries it, so the two disjuncts agree.
        if (input.workflow === undefined || missing.length > 0) {
          return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: missing.join(" ") });
        }
        if (context.sessionId === undefined) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: `active anchor repair requires an acquired coordinator identity: ${IDENTITY_RECOVERY} (${IDENTITY_SUPPLIES}).` });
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
          kind: "delivery-anchors",
          branch: {
            ...(input.branchBase === undefined ? {} : { base: input.branchBase }),
            ...(work === undefined ? {} : { work }),
            ...(input.branchTarget === undefined ? {} : { target: input.branchTarget }),
          },
          reason,
        };
        const applied = await mutateExecutionWorkflow(executionContextFor({ harnessDir: root }, identity), {
          workflowId: input.workflow,
          ...(ref === undefined ? {} : { session: ref }),
          ...(input.expect === undefined ? {} : { expected: input.expect as never }),
          operationId: input.operation ?? randomUUID(),
          operation,
        });
        // The ok envelope's advisory payload, in the shape `workflow register`
        // already uses: an advisory rides `data.warnings` and never fails the
        // operation. The engine decides it on the anchors THIS transaction
        // stored (the result's `recovery.warnings`), so a repair that leaves the
        // header disagreeing with an already-recorded PR identity still
        // succeeds and says so here.
        const warnings = (applied.recovery?.warnings ?? []).map((warning) => warning.message);
        return ok(id, warnings.length === 0 ? applied : { ...applied, warnings }, await workflowNext(id, input.workflow, applied, { context, harness: input.harness }));
      } catch (error) { return await engineRefusal(id, error, { context, harness: input.harness }); }
    }, [{ key: "sessionId", context: "sessionId" }], {
      branchWork: "The delivery branch to record, as branch.work: the branch the delivery PR comes from, normally the plan's own feature branch. Omit it to keep the registered branch.work.",
      branchBase: "The creation/merge anchor to record, as branch.base: the branch the workflow was created from. Omit it to keep the registered branch.base.",
      branchSource: "Deprecated alias of --branch-work: it records the same delivery branch (branch.work).",
      branchTarget: "The delivery target anchor to record, as branch.target: the branch the delivery merges into. Omit it to keep the registered branch.target.",
      reason: "Required. Why the registered delivery anchors are being corrected; recorded with the operation so the repair is auditable.",
      expect: `CAS expectation: ${TOKEN_SUPPLIES.workflow}`,
      sessionRef: `session transport: ${SESSION_REF_SUPPLIES}`,
      harness: "Control harness root whose store owns the addressed workflow.",
    }),
    makeDefinition(
      "workflow.compass-ref",
      "Repair a RUNNING iteration workflow's registered reviewed-compass pointer (`compass_ref`) under the workflow CAS token. `--compass` names the reviewed delivery compass as an absolute path inside the harness root or as a harness-relative pointer; it must exist, be a non-empty valid compass frontmatter for THIS iteration, and the stored value is its canonical harness-relative form. `--reason` is required and recorded with the operation. The correction preserves the workflow/session/plan identities and their rows and is revisable and repeatable for as long as the workflow keeps running; a closed lifecycle is refused by the pre-existing amend guard.",
      "write",
      ["workflow", "compass", "reason", "sessionRef", "expect", "operation", "harness"],
      async (input, context) => {
        const id = "workflow.compass-ref";
        try {
          const missing = [
            ...(input.workflow === undefined ? ["workflow is required; inspect registered workflows with mstar status validate."] : []),
            ...(input.compass === undefined || input.compass.trim() === ""
              ? ["a compass is required: name the reviewed delivery compass as an absolute path inside the harness root or as a harness-relative pointer."]
              : []),
            ...((input.reason ?? "").trim() === ""
              ? ["a non-empty reason is required: state why the registered compass pointer is being corrected, so the repair is auditable."]
              : []),
          ];
          if (input.workflow === undefined || missing.length > 0) {
            return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: missing.join(" ") });
          }
          if (context.sessionId === undefined) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: `active compass repair requires an acquired coordinator identity: ${IDENTITY_RECOVERY} (${IDENTITY_SUPPLIES}).` });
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
          const operation: WorkflowExecutionOperation = { kind: "compass-ref", compassPath: input.compass!, reason: input.reason! };
          const applied = await mutateExecutionWorkflow(executionContextFor({ harnessDir: root }, identity), {
            workflowId: input.workflow,
            ...(ref === undefined ? {} : { session: ref }),
            ...(input.expect === undefined ? {} : { expected: input.expect as never }),
            operationId: input.operation ?? randomUUID(),
            operation,
          });
          return ok(id, applied, await workflowNext(id, input.workflow, applied, { context, harness: input.harness }));
        } catch (error) { return await engineRefusal(id, error, { context, harness: input.harness }); }
      },
      [{ key: "sessionId", context: "sessionId" }],
      {
        compass: "The reviewed delivery compass to record: an absolute path inside the harness root, or its harness-relative pointer (e.g. iterations/<iteration-id>/delivery-compass.md). A repository-relative `.mstar/...` pointer is not a compass_ref — it is joined under the harness root and would name `.mstar/.mstar/...`.",
        reason: "Required. Why the registered compass pointer is being corrected; recorded with the operation so the repair is auditable.",
        expect: `CAS expectation: ${TOKEN_SUPPLIES.workflow}`,
        sessionRef: `session transport: ${SESSION_REF_SUPPLIES}`,
        harness: "Control harness root whose store owns the addressed workflow.",
      },
    ),
    makeDefinition(
      "workflow.adopt-terminal",
      "Adopt a header that has no ACTIVE registry membership. An optional --expect is a positive header-revision CAS; if omitted, the engine derives the current revision inside the guarded transaction. An omitted --operation gets one generated id for this invocation. A header that never closed is terminalized to stopped in the same transaction as its adoption record, so the committed state never carries an adoption on a still-running header; an already-terminal header keeps its recorded status and ended_at. If the eligible header holds current-epoch ACTIVE coordinator session(s), the same transaction settles them and RECORDS the recovery-scope document it generates from those rows (one stop per settled holder). --attestation <absolute-json> is an optional 1:1 override; a supplied document must name every addressed holder stopped/reloaded. The engine refuses self-settlement (the caller may not be one of the settled holders), invalid or uncovered proof, and changed proof under a committed operation id. The stop list attests row disposal, never observed process death.",
      "write",
      ["workflow", "harness", "expect", "operation", "reason", "attestation"],
      async (input, context) => {
        const id = "workflow.adopt-terminal";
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
          // see packages/engine/src/execution-store.ts (adoptTerminalWorkflow)
          const call: Call = { context, harness: input.harness, ...(input.attestation === undefined ? {} : { attestation: input.attestation }) };
          return ok(id, adopted, await workflowNext(id, workflowId, adopted, call));
        } catch (error) {
          return await engineRefusal(id, error, {
            context, harness: input.harness,
            ...(input.attestation === undefined ? {} : { attestation: input.attestation }),
          }, input.workflow);
        }
      },
      [{ key: "sessionId", context: "sessionId" }],
      {
        expect: "Optional positive header-revision CAS; when omitted the engine derives the current addressed revision inside the guarded adoption transaction.",
        operation: "Optional idempotency/replay id; when omitted one id is generated for this invocation.",
        attestation: `optional absolute JSON file path for an explicit operator-proof override; when omitted the engine generates the settlement document from the addressed ACTIVE holder rows and records it. A supplied document must name every addressed holder stopped/reloaded. Exact structure is payload adoptionAttestation; shared semantic constraints: ${attestationRules}`,
      },
      { adoptionAttestation: activationAttestationDocumentSchema },
    ),
    makeDefinition(
      "workflow.reopen",
      "Return a failed or stopped workflow to running on the SAME id. The header keeps its identity anchors, plan rows, session rows and retained operation receipts; the lifecycle simply re-enters the ACTIVE registry, and the ordinary bind/recover routes resume ownership afterwards. Reopening a terminal workflow takes an EXPLICIT operator authorization: a coordinator identity addressing this workflow and a non-empty --reason. The authorization document is GENERATED automatically from the reopen's own recorded facts (operator = the calling session, authorizationRef = the replay id, an empty stoppedSessions because a reopen revokes no session row); --attestation <absolute-json> is an optional 1:1 override of that generated recovery-scope document. A supplied document is SELF-REPORTED operator evidence: its structure is validated, the operator's authorization is never verified against host liveness. --expect is the closed header's current terminal token; `mstar status validate` publishes the header itself as an identity row (id, status, revision) in data.authority.terminalUnregistered[] (or data.authority.terminalAdoptions[] for an adopted close), never its token, and when --expect is omitted this verb derives that token from the authority and passes it explicitly, so the transition is always CAS-guarded. `completed` is never reopened and this route has no override — register a new lifecycle instead. An omitted --operation gets one generated id for this invocation.",
      "write",
      ["workflow", "harness", "expect", "operation", "reason", "attestation"],
      async (input, context) => {
        const id = "workflow.reopen";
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
          // The caller's own token (or its absence) is what the engine sees: the
          // omitted form resolves the current terminal revision inside the
          // guarded transaction, which keeps the replay fingerprint stable after
          // a committed reopen. A derived out-of-transaction token would enter
          // that fingerprint and turn an identical retry into a conflict.
          const identity = withLeafSeat((acquired ?? { source: context.host === undefined ? "local" : "host", sessionId: context.sessionId, workflowId, role: "coordinator" as const }), context);
          const reopened = await reopenExecutionWorkflow(executionContextFor({ harnessDir }, identity), {
            workflowId,
            reason: input.reason,
            // The file is an optional override; omitted, the engine generates the
            // recovery-scope document from the reopen's own recorded facts.
            ...(attestation === undefined ? {} : { attestation }),
            ...(input.expect === undefined ? {} : { expected: input.expect as ExecutionToken }),
            operationId: input.operation ?? randomUUID(),
          });
          // The receipt carries the PRESERVED coordinator binding, which decides
          // whether this caller may bind or must recover over that holder.
          // see packages/engine/src/execution-workflow.ts (reopenExecutionWorkflow)
          return ok(id, reopened, await workflowNext(id, workflowId, reopened, { context, harness: input.harness }));
        } catch (error) {
          // see packages/commands/src/families/workflow.ts (workflowRefusedNext: an undefined selector falls back to its placeholder)
          return await engineRefusal(id, error, { context, harness: input.harness }, input.workflow);
        }
      },
      [{ key: "sessionId", context: "sessionId" }],
      {
        expect: `Optional checked CAS on the closed header's current terminal token. \`mstar status validate\` publishes that header as an identity row (id, status, revision) and never its token, so the token is not published anywhere: when omitted the engine resolves the current terminal header revision inside the guarded transaction and checks it there. Only a token you pass explicitly enters the request fingerprint, so repeating the same --operation without --expect replays the committed reopen.`,
        operation: "Optional idempotency/replay id; when omitted one id is generated for this invocation.",
        reason: "Required. Why the terminal lifecycle is reopened; recorded with the transition as the operator-facing justification.",
        attestation: "Optional explicit override: an absolute JSON path to the operator's recovery-scope document (version, attestedAt, operator.actor, operator.authorizationRef and a stoppedSessions array, possibly empty; consumers is optional and ignored). When omitted the reopen generates that document from its own recorded facts. A supplied document is SELF-REPORTED operator authorization — the structure is validated, host liveness is never verified.",
      },
    ),
    makeDefinition(
      "workflow.discard",
      "Discard one terminal workflow's execution rows. The header must be completed, failed or stopped and must have left the ACTIVE registry; a completed lifecycle is deleted only after the promotion its kind requires is re-read from the store (the close's own delivery evidence; the four authority lanes keep the deletion inside disposable execution, so Git documents, collaboration/provider work items and the planboard queue are untouched). A failed or stopped lifecycle needs no promotion. The delete and the discard's own replay receipt commit in one transaction: an identical retry replays that receipt, and a different operation id answers workflow.discard-unknown once the header is gone. An optional --expect is a positive terminal-header revision CAS; if omitted, the engine derives the current revision inside the transaction. --operation is the replay id and --reason records the operator decision.",
      "write",
      ["workflow", "harness", "expect", "operation", "reason"],
      async (input, context) => {
        const id = "workflow.discard";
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
      },
      [{ key: "sessionId", context: "sessionId" }],
      {
        expect: "Optional positive terminal-header revision CAS, as `mstar status validate` lists that identity row; when omitted the engine derives the current revision inside the discard transaction.",
        operation: "Optional idempotency/replay id; when omitted one id is generated for this invocation. An identical retry replays the recorded discard receipt.",
        reason: "Required. Why the terminal lifecycle's execution rows are discarded; recorded with the operation as the operator-facing justification for an irreversible delete.",
      },
    ),
  ];
  for (const transition of transitions) {
    const id = `workflow.${transition.name}`;
    const description = transition.name === "delivery-worktree"
      ? "Record the workflow's dedicated DETACHED delivery checkout as `delivery_worktree_path` and pin `delivery.base_sha` from its HEAD. The checkout must belong to this repository, be distinct from the control/main checkout, and never be branch-attached. A first selection also requires its HEAD to be the registered `branch.base` commit; a later path-only reselection records the new path and keeps the existing pin. A delivery checkout must be clean before entry and use (`mstar worktree check --workflow <id> --entry` verifies that); this verb does not check cleanliness."
      : `Apply the existing active workflow ${transition.name} transition under coordinator scope.`;
    defs.push(makeDefinition(id, description, transition.effect, ["workflow", "sessionRef", "expect", "operation", "harness", "phase", "compass", "status", "reason", "file", "path"], async (input, context) => {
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
              : { kind: "delivery-worktree", path: absolute(input.path, "path") };
        const identity = withLeafSeat((acquired ?? { source: context.host === undefined ? "local" : "host", sessionId: context.sessionId, workflowId, role: "coordinator" }), context);
        setArtifactStore(createFsStore(root));
        const applied = await mutateExecutionWorkflow(executionContextFor({ harnessDir: root }, identity), {
          workflowId,
          ...(ref === undefined ? {} : { session: ref }),
          ...(input.expect === undefined ? {} : { expected: input.expect as never }),
          operationId: input.operation ?? randomUUID(),
          operation,
        });
        return ok(id, applied, await workflowNext(id, workflowId, applied, { context, harness: input.harness }));
      } catch (error) { return await engineRefusal(id, error, { context, harness: input.harness }); }
    }, [{ key: "sessionId", context: "sessionId" }], {
      expect: `CAS expectation: ${TOKEN_SUPPLIES.workflow}`,
      sessionRef: `session transport: ${SESSION_REF_SUPPLIES}`,
      ...(transition.name === "execution-policy" ? {
        file: "Absolute path to a UTF-8 JSON execution-policy object; read its fields with mstar schema --command workflow.execution-policy",
      } : {}),
      ...(transition.name === "delivery-worktree" ? {
        path: "Absolute path to the dedicated detached delivery checkout. Create it at the commit the recorded state names — the recorded delivery line (`delivery.head_ref`) if a layer has landed, else the pinned `delivery.base_sha`, else the registered branch.base commit — as ONE argument: `git worktree add --detach <fresh-path> '<commit>'`. Never add a worktree over an existing path: detach an existing clean checkout there instead (`git -C '<path>' checkout --detach '<commit>'`). The first selection pins delivery.base_sha from this checkout's HEAD; a later selection records the new path and keeps that pin. Cleanliness is a requirement for entry and use, not something this verb validates.",
      } : {}),
    }, transition.name === "execution-policy" ? { policy: workflowExecutionPolicySchema } : {}));
  }
  defs.push(makeDefinition("iteration.register", "Register a create-only iteration workflow with its branch anchors and Todo rows.", "write", ["workflow", "compassRef", "branchBase", "branchTargetIteration", "row", "project", "startedAt", "harness", "expect", "operation"], async (input, context) => {
    try {
      if (input.workflow === undefined || input.workflow.trim() === "" || input.compassRef === undefined || input.compassRef.trim() === "" || input.branchBase === undefined || input.branchBase.trim() === "" || input.branchTargetIteration === undefined || input.branchTargetIteration.trim() === "" || input.row === undefined || input.row.length === 0) {
        return refusalEnvelope({ command: "iteration.register", status: "usage", code: "command.invalid-input", exitCode: 2, message: "workflow, compassRef, both branch anchors (base, target) and rows are required" });
      }
      const rows = input.row.map((value) => {
        if (typeof value !== "string") return value;
        try { return JSON.parse(value); } catch { return undefined; }
      });
      if (rows.some((row) => row === null || typeof row !== "object" || Array.isArray(row))) {
        return refusalEnvelope({ command: "iteration.register", status: "usage", code: "command.invalid-input", exitCode: 2, message: "each row must be a JSON object" });
      }
      const harnessDir = resolveProcessHarnessDir(context.cwd, input.harness);
      if (harnessDir === null) return refusalEnvelope({ command: "iteration.register", status: "usage", code: "command.invalid-input", exitCode: 2, message: "harness dir not found; supply harness" });
      const projects = input.project === undefined ? undefined : Array.isArray(input.project) ? input.project : [input.project];
      const workflow: RegistrationWorkflow = { kind: "iteration", workflowId: input.workflow, options: { harnessDir, compassRef: input.compassRef, branch: { base: input.branchBase, target: input.branchTargetIteration }, rows: rows as never[], ...(projects === undefined ? {} : { projects }), ...(input.startedAt === undefined ? {} : { startedAt: input.startedAt }) } };
      const identity = withLeafSeat(
        (context.executionIdentity ?? {
          source: context.host === undefined ? "local" : "host",
          sessionId: context.sessionId ?? "",
          workflowId: input.workflow,
          role: "coordinator",
        }) satisfies ExecutionIdentity,
        context,
      );
      return ok("iteration.register", await registerShippedExecution(
        executionContextFor({ harnessDir }, identity, { allowUnsetSessionId: true }),
        {
          actor: "mcp:iteration-register",
          workflow,
          ...(input.expect === undefined ? {} : { expected: input.expect as never }),
          ...(input.operation === undefined ? {} : { operationId: input.operation }),
        },
      ));
    } catch (error) {
      return await engineRefusal("iteration.register", error, { context, harness: input.harness });
    }
  }, [{ key: "sessionId", context: "sessionId" }], { expect: `Optional checked CAS constraint: ${TOKEN_SUPPLIES.root}` }));
  return defs;
}
