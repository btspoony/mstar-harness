/**
 * omp Phase-2 coordinator observation adapter. The host-facing `mstar_phase2`
 * tool binds only to the ACTIVE execution DB authority; workflow lifecycle,
 * coordinator identity and plan facts are re-read through that authority on
 * every probe. The adapter records only this host session's identity pointer
 * and checkpoint/reminder facts in its own hidden ledger.
 *
 * The host's async-job snapshot is session-local and may be unavailable. An
 * unavailable snapshot produces no observation, never an empty-job inference.
 * Notices are bounded, deduplicated by observation key and emitted only after
 * the corresponding ledger record is appended.
 *
 * No process spawn, screen parsing, plan launch, engine-row mutation, timer,
 * polling loop, fabricated job event or stop-loop continuation occurs here.
 */
import { createHash } from "node:crypto";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext, SessionEntry } from "@oh-my-pi/pi-coding-agent";
import {
  WORKFLOW_TERMINAL_STATUSES,
  canonicalizeNearestExisting,
  readExecution,
  readMainWorktree,
  resolveHarnessDir,
  resolveWorkflowDir,
} from "@mstar-harness/engine/kernel";
import {
  executionContextFor,
  probeCheckoutRoot,
  readExecutionAuthority,
  readExecutionCleanupState,
  resumeExecutionSession,
} from "@mstar-harness/engine/workflow";
import type { ExecutionIdentity } from "@mstar-harness/engine/kernel";
import type {
  ExecutionBinding,
  ExecutionPlanView,
  ExecutionRead,
  ExecutionState,
} from "@mstar-harness/engine/workflow";
import {
  decidePhase2Reminder,
  type CheckpointReason,
  type Phase2Observation,
  type Phase2Request,
  type ReminderState,
} from "../phase2-orchestration";
import { executionBindingOf } from "../coordinator-identity";
import { PHASE2_NOTICE_CUSTOM_TYPE, fallbackNotice, formatNotice, statusNotice } from "../notices";

/** Ledger `customType` of this feature's decision records (the only writer). */
export const PHASE2_CUSTOM_TYPE = "mstar:phase2";
/** `customType` of the bounded Phase-2 advisory (`agent_end`, triggerTurn+followUp). */
export const PHASE2_ADVISORY_CUSTOM_TYPE = "mstar:advisory";
/** `customType` of a bounded diagnostic notice — informational, never a continuation. */
export { PHASE2_NOTICE_CUSTOM_TYPE };
/** The exact accepted engine phase label for "this coordinator is executing Phase 2". */
export const PHASE2_PHASE = "phase-2-execute";
/** Record schema version of the decision records; bumped only by a deliberate migration. */
const RECORD_VERSION = 1;
/** Record schema version of the ACTIVE observation binding (the §3.1 `ExecutionBinding` generation). */
const BIND_RECORD_VERSION = 2;
/** The engine's exact refusal for a workflow id the ACTIVE registry does not serve. */
const NOT_FOUND_CODE = "coordination.workflow-not-found";
/** A retained terminal lifecycle: the binding is retired, not a Phase-2 authority failure. */
const PHASE2_RETIRED_CODE = "phase2.workflow-retired";

/** The advisory body: a pointer to the shared checkpoint, and nothing more. */
const ADVISORY_TEXT = [
  "Phase-2 opportunity reminder: run the shared rescheduling checkpoint",
  "(mstar-iteration/references/phase-2-worktree-lease.md §2.4) and honor any blocker before dispatching.",
  "This is an observation, not a dispatch: it asserts nothing about any plan being ready.",
].join(" ");

/* ------------------------------------------------------------------------- *
 * Durable records (session ledger only — never a second status register)
 * ------------------------------------------------------------------------- */

/**
 * The durable observation binding as this cutover writes it (§6): the session's
 * own `ExecutionBinding`, adopted from the DB session authority. It carries the
 * engine session reference and the canonical control root it was adopted from —
 * never a session envelope path, and never a caller-supplied identity.
 */
export type Phase2BindingRecord = Readonly<{
  version: 2;
  kind: "bind";
  workflowId: string;
  hostSessionId: string;
  executionBinding: ExecutionBinding;
}>;


export type Phase2CheckpointRecord = Readonly<{
  version: 1;
  kind: "checkpoint";
  hostSessionId: string;
  workflowId: string;
  reason: CheckpointReason;
  decision: "dispatched" | "wait" | "blocked";
  note: string;
  /** The runtime-attached key of the sample this checkpoint was taken against; `null` when no sample was available. */
  observationKey: string | null;
}>;

export type Phase2ReminderRecord = Readonly<{
  version: 1;
  kind: "reminder";
  hostSessionId: string;
  workflowId: string;
  observationKey: string;
}>;

/** An explicit user turn: the one thing besides a PM checkpoint that clears a recorded block. */
export type Phase2TurnRecord = Readonly<{
  version: 1;
  kind: "user-turn";
  hostSessionId: string;
  workflowId: string;
}>;

/**
 * A durable retirement of the current binding, written only when the engine
 * retained terminal evidence proves the observed lifecycle ended. It is the
 * observation's own latch: later probes stop reading the engine instead of
 * re-deriving the same end, and a later bind (a newer record) supersedes it.
 */
export type Phase2RetireRecord = Readonly<{
  version: 1;
  kind: "retire";
  hostSessionId: string;
  workflowId: string;
  status: string;
}>;

export type Phase2Record =
  | Phase2BindingRecord
  | Phase2CheckpointRecord
  | Phase2ReminderRecord
  | Phase2TurnRecord
  | Phase2RetireRecord;

export type Phase2SessionState = Readonly<{
  /** The session's own ACTIVE binding, or `null` when it never adopted one. */
  binding: Phase2BindingRecord | null;
  reminder: ReminderState;
  /** The observed lifecycle a retained terminal fact ended, or `null`. */
  retired: Readonly<{ workflowId: string; status: string }> | null;
}>;

const CHECKPOINT_REASONS: readonly CheckpointReason[] = [
  "before-wait",
  "result-settled",
  "dependency-changed",
  "ownership-changed",
  "capacity-changed",
];

const CHECKPOINT_DECISIONS = ["dispatched", "wait", "blocked"] as const;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value !== "";
}

/** The stable engine refusal code of a thrown error, or this adapter's own default. */
function engineCodeOf(error: unknown, fallback: string): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" && code.includes(".") ? code : fallback;
}

/**
 * Structural guard for the §3.1 binding value a record persists. Its rules are
 * the engine's own reference shape (`execution-session.ts` `assertRefShape`):
 * the workflow's coordinator seat — its role, and no per-plan scope at all — so
 * an "ACTIVE" binding this guard admits is one the engine could actually accept;
 * a record whose declared shape is impossible is history, not a binding. A
 * `planId` member is rejected outright rather than normalized away: silently
 * dropping it would re-home the removed scoped seat as coordinator history.
 */
function isExecutionBinding(value: unknown): value is ExecutionBinding {
  if (!isPlainObject(value) || value.version !== 1 || !isNonEmptyString(value.harnessRoot)) return false;
  const session = value.session;
  if (!isPlainObject(session)) return false;
  if (!isNonEmptyString(session.storeId) || !isNonEmptyString(session.sessionId) || !isNonEmptyString(session.workflowId)) return false;
  if (session.role !== "coordinator") return false;
  if ("planId" in session) return false;
  return typeof session.epoch === "number" && Number.isSafeInteger(session.epoch) && session.epoch > 0;
}

/**
 * The same adopted execution binding, compared on its real §3.1 fields rather
 * than a serialized envelope: version, the canonical control root, and the
 * session reference's store/epoch/workflow/role/session identity. Every field is
 * a value fact, so two bindings are equal exactly when they describe the same
 * stored row — the idempotent same-bind check needs no byte rendering.
 */
function sameExecutionBinding(a: ExecutionBinding, b: ExecutionBinding): boolean {
  return (
    a.version === b.version &&
    a.harnessRoot === b.harnessRoot &&
    a.session.storeId === b.session.storeId &&
    a.session.epoch === b.session.epoch &&
    a.session.workflowId === b.session.workflowId &&
    a.session.role === b.session.role &&
    a.session.sessionId === b.session.sessionId
  );
}

/** Structural guard for a record read back from the ledger (`data` is `unknown`). */
function isPhase2Record(value: unknown): value is Phase2Record {
  if (!isPlainObject(value)) return false;
  if (!isNonEmptyString(value.hostSessionId) || !isNonEmptyString(value.workflowId)) return false;
  switch (value.kind) {
    case "bind":
      return value.version === BIND_RECORD_VERSION && isExecutionBinding(value.executionBinding);
    case "checkpoint":
      return (
        value.version === RECORD_VERSION &&
        CHECKPOINT_REASONS.includes(value.reason as CheckpointReason) &&
        (CHECKPOINT_DECISIONS as readonly unknown[]).includes(value.decision) &&
        typeof value.note === "string" &&
        (value.observationKey === null || isNonEmptyString(value.observationKey))
      );
    case "reminder":
      return value.version === RECORD_VERSION && isNonEmptyString(value.observationKey);
    case "user-turn":
      return value.version === RECORD_VERSION;
    case "retire":
      return value.version === RECORD_VERSION && isNonEmptyString(value.status) && workflowIsTerminal({ status: value.status });
    default:
      return false;
  }
}

/**
 * Every durable record written for **this** session, in recorded ledger order.
 * The session-id filter is exact: a fork copies its parent's entries into a new
 * session file, and those records must not be mistaken for this session's
 * binding or latch.
 */
export function readPhase2Records(entries: readonly SessionEntry[], sessionId: string): readonly Phase2Record[] {
  const records: Phase2Record[] = [];
  for (const entry of entries) {
    if (entry.type !== "custom" || entry.customType !== PHASE2_CUSTOM_TYPE) continue;
    if (!isPhase2Record(entry.data)) continue;
    if (entry.data.hostSessionId !== sessionId) continue;
    records.push(entry.data);
  }
  return records;
}

/**
 * Replay this session's durable state: the newest binding plus the reminder
 * latch that belongs to it. Only records written **after** that binding are
 * counted — a rebind (a new coordinator envelope for the same workflow) starts a
 * fresh latch, so an earlier block or acknowledgment cannot suppress the new
 * binding's valid opportunities, and records for a different workflow cannot
 * either.
 */
export function derivePhase2State(entries: readonly SessionEntry[], sessionId: string): Phase2SessionState {
  const records = readPhase2Records(entries, sessionId);
  let bindingIndex = -1;
  for (const [index, record] of records.entries()) {
    if (record.kind === "bind") bindingIndex = index;
  }
  if (bindingIndex === -1) {
    return { binding: null, reminder: { acknowledgedKey: null, remindedKeys: [], blocked: false }, retired: null };
  }
  const binding = records[bindingIndex] as Phase2BindingRecord;
  let acknowledgedKey: string | null = null;
  let blocked = false;
  let retired: Readonly<{ workflowId: string; status: string }> | null = null;
  const remindedKeys: string[] = [];
  for (const record of records.slice(bindingIndex + 1)) {
    if (record.workflowId !== binding.workflowId) continue;
    if (record.kind === "checkpoint") {
      blocked = record.decision === "blocked";
      if (record.observationKey !== null) acknowledgedKey = record.observationKey;
    } else if (record.kind === "user-turn") {
      blocked = false;
    } else if (record.kind === "reminder") {
      remindedKeys.push(record.observationKey);
    } else if (record.kind === "retire") {
      retired = { workflowId: record.workflowId, status: record.status };
    }
  }
  return { binding, reminder: { acknowledgedKey, remindedKeys, blocked }, retired };
}

/* ------------------------------------------------------------------------- *
 * Observation projection (canonical, hashed — never a ready list)
 * ------------------------------------------------------------------------- */

/** One running async job, reduced to the fields the projection admits. */
export type Phase2RunningJob = Readonly<{ id: string; type: string; status: string }>;

/**
 * The canonical projection facts. Labels, timestamps, last-read times,
 * `updated_at`, result text and recent-job eviction are deliberately absent:
 * the key may change only when the *opportunity* changed.
 */
export type Phase2ObservationFacts = Readonly<{
  workflowId: string;
  hostSessionId: string;
  running: readonly Phase2RunningJob[];
  /** Engine plan facts, already reduced to `id/status/coordination-revision`. */
  planFacts: readonly string[];
}>;

/** Stable, sorted projection digest: the observation identity compared and latched. */
export function phase2ObservationKey(facts: Phase2ObservationFacts): string {
  const lines = [
    `workflow:${facts.workflowId}`,
    `session:${facts.hostSessionId}`,
    ...facts.running.map((job) => `job:${job.id}:${job.type}:${job.status}`).sort(),
    ...facts.planFacts.slice().sort()
  ];
  return createHash("sha256").update(lines.join("\n")).digest("hex");
}


/* ------------------------------------------------------------------------- *
 * Engine probes (read-only; ownership and phase are re-read every time)
 * ------------------------------------------------------------------------- */

/** The observed lifecycle a diagnostic may cite — only from a successfully read authority. */
type ObservedStatus = Readonly<{ workflowId: string; status: string }>;

/**
 * One successful ACTIVE DB ownership probe, with the lifecycle facts consumed
 * by the observation projection and the workflow directory that scopes it.
 */
type WorkflowProbe =
  | Readonly<{
      ok: true;
      workflowId: string;
      status: string;
      phase: string | null;
      workflowDir: string;
      planFacts: readonly string[];
      binding: ExecutionBinding;
    }>
  | ProbeRefusal;

/** One refused probe: the code, its sentence and the lifecycle facts a notice may cite. */
type ProbeRefusal = Readonly<{ ok: false; code: string; message: string; observed?: ObservedStatus }>;

type SamplingResult = Readonly<{
  /** The bound coordinator owns a live workflow in `phase-2-execute`. */
  ownedPhase2: boolean;
  /** The computed observation, or `null` when any required read failed (never a guessed key). */
  observation: Phase2Observation | null;
  /** The first refusal, for a bounded diagnostic; `null` when the sample was complete. */
  refusal: Readonly<{ code: string; message: string; observed?: ObservedStatus }> | null;
  /** Every terminal id **this sample** saw in `recent`; the decision consumes exactly these. */
  terminalIds: readonly string[];
}>;

/** `null` when an ACTIVE workflow status is terminal. */
function workflowIsTerminal(state: { status: string }): boolean {
  return (WORKFLOW_TERMINAL_STATUSES as readonly string[]).includes(state.status);
}

/**
 * The terminal status a successful `mstar workflow cleanup` left behind, or
 * `null`. The discard prunes the workflow's whole receipt set to its own, so
 * that receipt — `data.discarded` is the engine's own prune discriminator — is
 * the only store evidence a cleaned-up lifecycle keeps. A missing store, a
 * non-terminal or malformed row, or an unreadable authority answers `null`:
 * absence is never read as a terminal lifecycle.
 *
 * see packages/engine/src/domains/workflow/execution-store.ts (pruneWorkflowOperationReceipts)
 */
async function retainedDiscardStatus(harnessRoot: string, workflowId: string): Promise<string | null> {
  try {
    return await readExecution({ harnessDir: harnessRoot }, (tx) => {
      const row = tx.db
        .prepare(
          "select json_extract(result_json, '$.data.status') as status from execution_operations " +
            "where workflow_id = ? and epoch = ? and plan_id is null " +
            "and json_extract(result_json, '$.data.discarded') is not null order by rowid desc limit 1",
        )
        .get(workflowId, tx.epoch);
      if (!isPlainObject(row) || !isNonEmptyString(row.status)) return null;
      return workflowIsTerminal({ status: row.status }) ? row.status : null;
    });
  } catch {
    return null;
  }
}

/**
 * The retained terminal status of a workflow the ACTIVE registry no longer
 * serves, or `null` when this authority never retained a terminal lifecycle for
 * it. Close + unregister keeps the header, so the cleanup read is the only
 * header read independent of registry membership; a header still present (an
 * ACTIVE or retained terminal lifecycle) always decides, and only its
 * `coordination.workflow-not-found` absence falls through to the discard
 * receipt a cleaned-up lifecycle keeps. An unreadable store answers `null`.
 */
async function retainedTerminalStatus(harnessRoot: string, workflowId: string): Promise<string | null> {
  try {
    const { selected } = await readExecutionCleanupState({ harnessDir: harnessRoot }, workflowId);
    return workflowIsTerminal(selected) ? selected.status : null;
  } catch (error) {
    if (engineCodeOf(error, "phase2.authority-unreadable") !== NOT_FOUND_CODE) return null;
    return retainedDiscardStatus(harnessRoot, workflowId);
  }
}

/** Report the retired binding for a terminal status; the code is the single new vocabulary. */
function retiredProbe(workflowId: string, status: string): ProbeRefusal {
  return {
    ok: false,
    code: PHASE2_RETIRED_CODE,
    message: `workflow ${workflowId} ended (${status}); its binding is retired, not a Phase-2 authority failure`,
    observed: { workflowId, status },
  };
}

/** Per-plan stable facts from the DB view — the same terms, from the authoritative source. */
function planFactsOfView(views: readonly ExecutionPlanView[]): readonly string[] {
  const facts: string[] = [];
  for (const view of views) {
    const planId = isNonEmptyString(view.plan.id) ? view.plan.id : isNonEmptyString(view.plan.plan_id) ? view.plan.plan_id : "";
    if (planId === "") continue;
    const coordination = isPlainObject(view.coordination) ? view.coordination : null;
    facts.push(
      [
        `plan:${planId}`,
        isNonEmptyString(view.plan.status) ? view.plan.status : "",
        coordination !== null && typeof coordination.revision === "number" ? String(coordination.revision) : "",
      ].join(":"),
    );
  }
  return facts;
}

/**
 * The ACTIVE arm of the ownership probe: the session's own `ExecutionBinding` is
 * resumed against the CURRENT store (a stale epoch, a foreign root or a revoked
 * row refuses, and no envelope is consulted as a fallback), then the workflow's
 * DB authority answers with the lifecycle, the plan views and the session that
 * holds the coordinator seat. Ownership and phase are re-read on every probe.
 */
async function probeActiveWorkflow(
  ctx: ExtensionContext,
  binding: Phase2BindingRecord,
  requirePhase2: boolean,
): Promise<WorkflowProbe> {
  const adopted = binding.executionBinding;
  const identity: ExecutionIdentity = {
    source: "host",
    sessionId: adopted.session.sessionId,
    workflowId: adopted.session.workflowId,
    role: "coordinator",
  };
  try {
    await resumeExecutionSession(executionContextFor({ harnessDir: adopted.harnessRoot }, identity), adopted.session);
  } catch (error) {
    // A cleanup deletes the coordinator's session row, so the resume refuses
    // before the authority read can see the end. The engine's retained terminal
    // evidence decides: a lifecycle that ended is retired, while a stale row on
    // a still-ACTIVE (or unknown) workflow keeps the engine's own refusal.
    const status = await retainedTerminalStatus(adopted.harnessRoot, binding.workflowId);
    if (status !== null) return retiredProbe(binding.workflowId, status);
    return {
      ok: false,
      code: engineCodeOf(error, "phase2.binding-stale"),
      message: `the adopted execution binding of workflow ${binding.workflowId} no longer authorizes this session: ${String(error)}`,
    };
  }
  let read: ExecutionRead<ExecutionState | ExecutionPlanView>;
  try {
    read = await readExecutionAuthority({ harnessDir: adopted.harnessRoot }, { workflowId: binding.workflowId });
  } catch (error) {
    const code = engineCodeOf(error, "phase2.authority-unreadable");
    const refusal: ProbeRefusal = {
      ok: false,
      code,
      message: `the execution authority of ${adopted.harnessRoot} cannot serve workflow ${binding.workflowId}: ${String(error)}`,
    };
    if (code !== NOT_FOUND_CODE) return refusal;
    const status = await retainedTerminalStatus(adopted.harnessRoot, binding.workflowId);
    return status === null ? refusal : retiredProbe(binding.workflowId, status);
  }
  const workflow = "workflows" in read.data ? read.data.workflows[0] : undefined;
  if (workflow === undefined) {
    const status = await retainedTerminalStatus(adopted.harnessRoot, binding.workflowId);
    return status === null
      ? {
          ok: false,
          code: NOT_FOUND_CODE,
          message: `the execution authority read of workflow ${binding.workflowId} returned no active lifecycle`,
        }
      : retiredProbe(binding.workflowId, status);
  }
  let workflowDir: string;
  try {
    workflowDir = join(resolveWorkflowDir(ctx.cwd, { harnessDir: adopted.harnessRoot }), binding.workflowId);
  } catch (error) {
    return {
      ok: false,
      code: "phase2.harness-unresolvable",
      message: `the control harness root ${adopted.harnessRoot} does not resolve a workflow dir from ${ctx.cwd}: ${String(error)}`,
    };
  }
  if (workflow.coordinator === null || workflow.coordinator.sessionId !== identity.sessionId) {
    return {
      ok: false,
      code: "phase2.ownership-drift",
      message: `workflow ${binding.workflowId} is bound to coordinator session ${workflow.coordinator?.sessionId ?? "(none)"}, not to this session ${identity.sessionId}`,
      observed: { workflowId: binding.workflowId, status: workflow.state.status },
    };
  }
  if (workflowIsTerminal(workflow.state)) {
    return {
      ok: false,
      code: "phase2.workflow-terminal",
      message: `workflow ${binding.workflowId} is ${workflow.state.status}`,
      observed: { workflowId: binding.workflowId, status: workflow.state.status },
    };
  }
  if (requirePhase2 && (workflow.state.status !== "running" || workflow.state.phase !== PHASE2_PHASE)) {
    return {
      ok: false,
      code: "phase2.phase-inactive",
      message: `workflow ${binding.workflowId} is ${workflow.state.status} at phase ${JSON.stringify(workflow.state.phase ?? null)}; the Phase-2 observation requires "${PHASE2_PHASE}"`,
      observed: { workflowId: binding.workflowId, status: workflow.state.status },
    };
  }
  return {
    ok: true,
    workflowId: binding.workflowId,
    status: workflow.state.status,
    phase: workflow.state.phase ?? null,
    workflowDir,
    planFacts: planFactsOfView(workflow.plans),
    binding: adopted,
  };
}

/* ------------------------------------------------------------------------- *
 * Extension factory
 * ------------------------------------------------------------------------- */

/** Tool outcome shape every path returns (the host renders it in TUI/print/JSON/RPC alike). */
type ToolOutcome = Readonly<{ ok: boolean; isError: boolean; text: string; details: Record<string, unknown> }>;

function outcome(ok: boolean, isError: boolean, text: string, details: Record<string, unknown> = {}): ToolOutcome {
  return { ok, isError, text, details };
}

/** A refusal: the machine code is visible to the caller in the result details *and* in the text. */
function refuse(code: string, message: string): ToolOutcome {
  return outcome(false, true, `${message} (${code})`, { code });
}

/** An empty observation, used only together with `snapshotAvailable: false`. */
const NO_OBSERVATION: Phase2Observation = { key: "", hasRunningJobs: false, nativeDeliveryPending: false, recentTerminalIds: [] };

export default function phase2Orchestration(pi: ExtensionAPI): void {
  const z = pi.zod;
  /** Per-process state: a gate/fence and the coverage of native results already seen. */
  const gate = {
    /** Monotonic fence; every navigation/session step advances it. */
    generation: 0,
    navigationPending: false,
    /** An explicit user turn is the current continuation (cleared once it ends). */
    userTurn: false,
    /** Diagnostic codes already reported for the current generation — the "bounded" half. */
    reported: new Set<string>(),
    /** Set when a probe finds the binding no longer current (envelope gone or replaced). */
    stale: null as Readonly<{ code: string; message: string }> | null,
  };
  /** Recently settled job ids whose completion the host's own delivery already owns. */
  const consumedTerminalIds = new Set<string>();

  /** Durable, coordinator-visible notice. Never log-only, never throws into the host. */
  const notice = (text: string): void => {
    try {
      pi.sendMessage({ customType: PHASE2_NOTICE_CUSTOM_TYPE, content: text, display: true });
    } catch {
      // An unavailable notice channel at teardown must not break the caller.
    }
  };

  /**
   * One bounded diagnostic per code and generation: repeated identical refusals
   * stay silent. The title comes from the shared notice shape — a status title
   * only when a successfully read snapshot supplied the observed id/status,
   * otherwise a fallback that asserts no workflow status.
   */
  const diagnose = (code: string, message: string, observed?: ObservedStatus): void => {
    if (gate.reported.has(code)) return;
    gate.reported.add(code);
    const detail = `${message} (${code})`;
    notice(formatNotice(observed === undefined ? fallbackNotice({ subject: "the Phase-2 observation", detail }) : statusNotice({ ...observed, detail })));
  };

  const appendRecord = (record: Phase2Record): boolean => {
    try {
      pi.appendEntry(PHASE2_CUSTOM_TYPE, record);
      return true;
    } catch {
      return false;
    }
  };

  const STALE_CODES = [
    "store.stale-epoch",
    "execution.session-unavailable",
    "execution.scope-mismatch",
    "phase2.binding-stale",
  ];

  const bindingTermsOf = (
    state: Phase2SessionState,
  ): Readonly<{ workflowId: string; hostSessionId: string }> | null =>
    state.binding === null ? null : { workflowId: state.binding.workflowId, hostSessionId: state.binding.hostSessionId };

  const probeOwnership = async (
    ctx: ExtensionContext,
    state: Phase2SessionState,
    requirePhase2: boolean,
  ): Promise<WorkflowProbe> => {
    const probe =
      state.retired !== null
        ? retiredProbe(state.retired.workflowId, state.retired.status)
        : state.binding === null
          ? ({
              ok: false,
              code: "phase2.not-bound",
              message: "this session holds no Phase-2 observation binding",
            } as const)
          : await probeActiveWorkflow(ctx, state.binding, requirePhase2);
    // Record-before-silence: the first probe that proves the end latches it, so
    // later turns read no engine state; a newer bind is a later record and wins.
    if (!probe.ok && probe.code === PHASE2_RETIRED_CODE && state.retired === null && state.binding !== null) {
      const status = probe.observed?.status;
      if (isNonEmptyString(status)) {
        appendRecord({ version: RECORD_VERSION, kind: "retire", hostSessionId: state.binding.hostSessionId, workflowId: state.binding.workflowId, status });
      }
    }
    if (!probe.ok && STALE_CODES.includes(probe.code)) gate.stale = { code: probe.code, message: probe.message };
    return probe;
  };

  /** A refusal sentence a caller sees only while its binding is marked not-current. */
  const staleHint = (): string =>
    gate.stale === null
      ? ""
      : " The local binding is marked not-current; re-run {operation:\"bind\", workflowId} in this session before relying on it.";

  /** Reset per-process observation state; called on load and on every session navigation. */
  const resetGate = (): void => {
    gate.generation += 1;
    gate.navigationPending = false;
    gate.userTurn = false;
    gate.reported.clear();
    gate.stale = null;
    consumedTerminalIds.clear();
  };

  /* ------------------------------------------------------------ sampling --- */

  /**
   * Sample the current opportunity from an already-taken workflow probe: the
   * host snapshot and the engine facts the key is computed from. Every failure
   * yields `observation: null` — never a key derived from a partial read.
   */
  const sample = async (
    ctx: ExtensionContext,
    terms: Readonly<{ workflowId: string; hostSessionId: string }>,
    probe: WorkflowProbe,
  ): Promise<SamplingResult> => {
    if (!probe.ok)
      return {
        ownedPhase2: false,
        observation: null,
        refusal: { code: probe.code, message: probe.message, observed: probe.observed },
        terminalIds: [],
      };

    const observed: ObservedStatus = { workflowId: probe.workflowId, status: probe.status };
    const snapshot = ctx.getAsyncJobSnapshot();
    if (snapshot === null) {
      return {
        ownedPhase2: true,
        observation: null,
        refusal: {
          code: "phase2.snapshot-unavailable",
          message: "the host async-job snapshot is unavailable for this session; null is not \"no jobs\"",
          observed,
        },
        terminalIds: [],
      };
    }

    const running = snapshot.running.map((job) => ({ id: job.id, type: job.type, status: job.status }));
    const terminalIds = snapshot.recent.filter((job) => job.status !== "running").map((job) => job.id);
    const recentTerminalIds = terminalIds.filter((id) => !consumedTerminalIds.has(id));
    const key = phase2ObservationKey({
      workflowId: terms.workflowId,
      hostSessionId: terms.hostSessionId,
      running,
      planFacts: probe.planFacts,
    });
    return {
      ownedPhase2: true,
      observation: {
        key,
        hasRunningJobs: running.length > 0,
        nativeDeliveryPending:
          snapshot.delivery.queued > 0 || snapshot.delivery.delivering || snapshot.delivery.pendingJobIds.length > 0,
        recentTerminalIds,
      },
      refusal: null,
      terminalIds,
    };
  };

  /**
   * The sole emission point. At most one bounded advisory per changed
   * observation; the key is recorded **before** it is sent, and any
   * unavailable/foreign/drifted fact results in silence.
   */
  const emitAdvisory = async (ctx: ExtensionContext): Promise<void> => {
    const state = derivePhase2State(ctx.sessionManager.getEntries(), ctx.sessionManager.getSessionId());
    const terms = bindingTermsOf(state);
    if (terms === null) return;
    const generation = gate.generation;
    const probed = await probeOwnership(ctx, state, true);
    const sampled = await sample(ctx, terms, probed);
    if (generation !== gate.generation || gate.navigationPending) return;
    // A retained terminal lifecycle is the ordinary end of a workflow, not an
    // authority failure: it produces no notice at all.
    if (sampled.refusal !== null && sampled.refusal.code !== PHASE2_RETIRED_CODE) {
      diagnose(sampled.refusal.code, sampled.refusal.message, sampled.refusal.observed);
    }

    const observation = sampled.observation ?? NO_OBSERVATION;
    const decision = decidePhase2Reminder(state.reminder, observation, {
      boundPhase2: sampled.ownedPhase2,
      pendingMessages: ctx.hasPendingMessages(),
      userTurn: gate.userTurn,
      snapshotAvailable: sampled.observation !== null,
    });
    gate.userTurn = false;
    // Consume exactly the terminals the decision used — this sample's own ids,
    // never a second snapshot taken after the settings await. A job that settles
    // inside that window stays unconsumed: the decision saw it as running (so
    // this turn can still be nudged about the changed opportunity), and the next
    // turn sees a freshly delivered terminal, which stays silent rather than
    // nudging a second time.
    for (const id of sampled.terminalIds) consumedTerminalIds.add(id);
    if (decision === "silent") return;

    // Record-before-send: the latch is durable before the advisory can be seen.
    const recorded = appendRecord({
      version: RECORD_VERSION,
      kind: "reminder",
      hostSessionId: terms.hostSessionId,
      workflowId: terms.workflowId,
      observationKey: observation.key,
    });
    if (!recorded) return;
    try {
      pi.sendMessage(
        { customType: PHASE2_ADVISORY_CUSTOM_TYPE, content: ADVISORY_TEXT, display: true },
        { triggerTurn: true, deliverAs: "followUp" },
      );
    } catch {
      // The advisory channel was unavailable at teardown; nothing else changed.
    }
  };

  /* ---------------------------------------------------------- operations --- */

  const residencyRefusal = (ctx: ExtensionContext, deliveryWorktreePath: string | undefined): ToolOutcome | null => {
    const main = readMainWorktree(ctx.cwd);
    const allowed: string[] = [];
    if (main !== null) allowed.push(canonicalizeNearestExisting(main.root));
    if (isNonEmptyString(deliveryWorktreePath)) allowed.push(canonicalizeNearestExisting(deliveryWorktreePath));
    const checkout = probeCheckoutRoot(ctx.cwd);
    const here = checkout === null ? null : canonicalizeNearestExisting(checkout);
    if (here === null || !allowed.includes(here)) {
      return refuse(
        "phase2.scope-mismatch",
        `a coordinator session binds from the main worktree or the recorded delivery worktree; ${here ?? ctx.cwd} is neither (${allowed.join(", ") || "none resolvable"})`,
      );
    }
    return null;
  };

  /** `bind`'s refusal when the authority serves no ACTIVE lifecycle for the id. */
  const bindNotFound = async (harnessRoot: string, workflowId: string): Promise<ToolOutcome> => {
    const status = await retainedTerminalStatus(harnessRoot, workflowId);
    return status === null
      ? refuse(
          NOT_FOUND_CODE,
          `the execution authority holds no active lifecycle ${workflowId}; nothing was bound. List the ACTIVE lifecycles with \`mstar status validate\`.`,
        )
      : refuse(
          PHASE2_RETIRED_CODE,
          `workflow ${workflowId} has ended (${status}); there is no active lifecycle to bind in this session. List the ACTIVE lifecycles with \`mstar status validate\`; nothing was bound.`,
        );
  };

  /** The ACTIVE bind: adopt this session's own DB coordinator binding for one workflow. */
  const bindActive = async (
    workflowId: string,
    ctx: ExtensionContext,
    hostSessionId: string,
    harnessRoot: string,
  ): Promise<ToolOutcome> => {
    let read: ExecutionRead<ExecutionState | ExecutionPlanView>;
    try {
      read = await readExecutionAuthority({ harnessDir: harnessRoot }, { workflowId });
    } catch (error) {
      const code = engineCodeOf(error, "phase2.authority-unreadable");
      if (code === NOT_FOUND_CODE) return bindNotFound(harnessRoot, workflowId);
      return refuse(code, `the execution authority of ${harnessRoot} cannot serve workflow ${workflowId}: ${String(error)}`);
    }
    const workflow = "workflows" in read.data ? read.data.workflows[0] : undefined;
    if (workflow === undefined) return bindNotFound(harnessRoot, workflowId);
    const coordinator = workflow.coordinator;
    if (coordinator === null || coordinator.sessionId !== hostSessionId) {
      return refuse(
        "phase2.coordinator-mismatch",
        `workflow ${workflowId} is bound to coordinator session ${coordinator?.sessionId ?? "(none)"}, not to this host session ${hostSessionId}; nothing was bound.`,
      );
    }
    const residency = residencyRefusal(ctx, workflow.state.delivery_worktree_path);
    if (residency !== null) return residency;
    // The adopted reference is resumed against the current epoch/root before it
    // is recorded: a stale, revoked or foreign row is never persisted as a
    // binding (and no envelope stands in for it).
    const identity: ExecutionIdentity = { source: "host", sessionId: hostSessionId, workflowId, role: "coordinator" };
    try {
      await resumeExecutionSession(executionContextFor({ harnessDir: harnessRoot }, identity), coordinator);
    } catch (error) {
      return refuse(engineCodeOf(error, "phase2.binding-stale"), `the DB coordinator binding of workflow ${workflowId} is not current: ${String(error)}`);
    }
    const executionBinding = executionBindingOf(harnessRoot, coordinator);
    const existing = derivePhase2State(ctx.sessionManager.getEntries(), hostSessionId).binding;
    if (existing !== null && existing.workflowId === workflowId && sameExecutionBinding(existing.executionBinding, executionBinding)) {
      gate.stale = null;
      return outcome(true, false, `this session is already bound to ${workflowId}; the identity pointer is unchanged.`, {
        code: "already-bound",
        applied: false,
        workflowId,
        hostSessionId,
        storeId: coordinator.storeId,
        epoch: coordinator.epoch,
      });
    }
    const record: Phase2BindingRecord = { version: BIND_RECORD_VERSION, kind: "bind", workflowId, hostSessionId, executionBinding };
    if (!appendRecord(record)) {
      return refuse("phase2.record-failed", "the observation identity could not be recorded in this session; nothing was bound.");
    }
    gate.reported.clear();
    gate.stale = null;
    return outcome(true, false, `bound the Phase-2 observation of workflow ${workflowId} to this session's execution authority (store epoch ${coordinator.epoch}).`, {
      code: "bound",
      applied: true,
      workflowId,
      hostSessionId,
      storeId: coordinator.storeId,
      epoch: coordinator.epoch,
      phase: workflow.state.phase ?? null,
    });
  };

  /**
  /** `bind` adopts this session's ACTIVE DB coordinator identity for one workflow. */
  const bind = async (params: Extract<Phase2Request, { operation: "bind" }>, ctx: ExtensionContext): Promise<ToolOutcome> => {
    const hostSessionId = ctx.sessionManager.getSessionId();
    if (hostSessionId === "") {
      return refuse("phase2.task-session", "the host session has no id; no observation identity was recorded.");
    }
    if (ctx.sessionManager.getEntries().some((entry) => entry.type === "session_init")) {
      return refuse(
        "phase2.task-session",
        "this session is a leaf/subagent (task) session, not the iteration coordinator; no observation identity was recorded.",
      );
    }
    let ownHarness: string | null = null;
    try {
      const resolved = resolveHarnessDir(ctx.cwd);
      ownHarness = resolved === null ? null : canonicalizeNearestExisting(resolved);
    } catch {
      ownHarness = null;
    }
    if (ownHarness === null) {
      return refuse("phase2.harness-not-found", `no canonical control harness root is resolvable from ${ctx.cwd}; nothing was bound.`);
    }
    return bindActive(params.workflowId, ctx, hostSessionId, ownHarness);
  };

  /** `checkpoint` — acknowledge the scheduling spec against the sample taken now. */
  const checkpoint = async (
    params: Extract<Phase2Request, { operation: "checkpoint" }>,
    ctx: ExtensionContext,
  ): Promise<ToolOutcome> => {
    const state = derivePhase2State(ctx.sessionManager.getEntries(), ctx.sessionManager.getSessionId());
    const terms = bindingTermsOf(state);
    if (terms === null) {
      return refuse("phase2.not-bound", "this session holds no Phase-2 observation binding; call {operation:\"bind\", workflowId} first.");
    }
    const probe = await probeOwnership(ctx, state, true);
    if (!probe.ok) {
      if (probe.code === PHASE2_RETIRED_CODE) {
        return refuse(
          probe.code,
          `${probe.message}. Nothing remains to check in: the workflow this session observes has ended. The checkpoint was not recorded.`,
        );
      }
      return refuse(probe.code, `${probe.message}. The checkpoint was not recorded.${staleHint()}`);
    }
    const sampled = await sample(ctx, terms, probe);
    if (sampled.refusal !== null) diagnose(sampled.refusal.code, sampled.refusal.message, sampled.refusal.observed);
    const key = sampled.observation?.key ?? null;
    const blocked = params.decision === "blocked";
    if (
      !appendRecord({
        version: RECORD_VERSION,
        kind: "checkpoint",
        hostSessionId: terms.hostSessionId,
        workflowId: terms.workflowId,
        reason: params.reason,
        decision: params.decision,
        note: params.note,
        observationKey: key,
      })
    ) {
      return refuse("phase2.record-failed", "the checkpoint could not be recorded in this session; advisory state is unchanged.");
    }
    return outcome(true, false, `checkpoint recorded (${params.decision}, ${params.reason})${blocked ? "; advisory continuation is suppressed until a new user turn or a later checkpoint" : ""}.`, {
      code: "recorded",
      applied: true,
      decision: params.decision,
      reason: params.reason,
      observationKey: key,
      blocked,
      sampled: key !== null,
    });
  };

  /* ---------------------------------------------------------------- tool --- */

  const bindRequest = z.object({ operation: z.literal("bind"), workflowId: z.string() }).strict();
  const checkpointRequest = z
    .object({
      operation: z.literal("checkpoint"),
      reason: z.enum(["before-wait", "result-settled", "dependency-changed", "ownership-changed", "capacity-changed"]),
      decision: z.enum(["dispatched", "wait", "blocked"]),
      note: z.string(),
    })
    .strict();

  pi.registerTool({
    name: "mstar_phase2",
    label: "Phase-2 orchestration",
    description:
      'Morning Star Phase-2 host observation. Call it only in the coordinator session that already holds this workflow\'s ACTIVE DB coordinator binding: `{operation:"bind", workflowId}` adopts that binding as this session\'s observation identity, and `{operation:"checkpoint", reason, decision, note}` acknowledges a run of the shared rescheduling checkpoint and can assert a block. A leaf/task session, a foreign coordinator, or a session outside the main/delivery worktree is refused. Nothing is spawned, merged or written to engine lifecycle state, and no caller-named identity is accepted. A refusal leaves the advisory state unchanged and carries its stable code in the result details. The result is one bounded observation (identity key, decision, blocked); list ACTIVE lifecycles with `mstar status validate` and running jobs with the host job tools.',
    parameters: z.union([bindRequest, checkpointRequest]),
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      try {
        const request = params as unknown as Phase2Request;
        const result =
          request.operation === "bind"
            ? await bind(request, ctx)
            : await checkpoint(request, ctx);
        return {
          content: [{ type: "text", text: result.text }],
          details: { mstarPhase2: result.details, ok: result.ok },
          isError: result.isError,
        };
      } catch (error) {
        return {
          content: [{ type: "text", text: `the phase-2 tool failed without touching engine or model state: ${String(error)}` }],
          details: { mstarPhase2: { code: "tool-error" }, ok: false },
          isError: true,
        };
      }
    },
  });

  /* -------------------------------------------------------------- events --- */

  // Explicit steering only from a real user turn: another extension's injected
  // input is not the user taking over.
  pi.on("input", (event, ctx) => {
    const explicit = event.source === "interactive" || event.source === "rpc";
    if (!explicit) return;
    gate.userTurn = true;
    const state = derivePhase2State(ctx.sessionManager.getEntries(), ctx.sessionManager.getSessionId());
    const terms = bindingTermsOf(state);
    if (terms === null || !state.reminder.blocked) return;
    // A recorded block is cleared by a real user turn — durably, so a reload
    // cannot resurrect a blocker the user already overrode.
    appendRecord({
      version: RECORD_VERSION,
      kind: "user-turn",
      hostSessionId: terms.hostSessionId,
      workflowId: terms.workflowId,
    });
  });

  // The one emission point (native-result coverage is consumed inside it).
  pi.on("agent_end", async (_event, ctx) => {
    await emitAdvisory(ctx);
  });

  /**
   * Navigation and session reconstruction advance the fence and drop per-process
   * observation state; durable state is replayed from the ledger at every use,
   * so nothing has to be guessed away here. No navigation is ever cancelled:
   * this extension holds no invoked action to protect.
   */
  const beforeNavigation = (): void => {
    gate.navigationPending = true;
    gate.generation += 1;
    gate.reported.clear();
    consumedTerminalIds.clear();
  };

  pi.on("session_before_switch", () => beforeNavigation());
  pi.on("session_before_branch", () => beforeNavigation());
  pi.on("session_before_tree", () => beforeNavigation());
  pi.on("session_switch", () => resetGate());
  pi.on("session_branch", () => resetGate());
  pi.on("session_tree", () => resetGate());
  pi.on("session_start", () => resetGate());

  // Process exit: drop in-memory state only. No claim is made about process
  // termination, plugin unload or a half-written session file.
  pi.on("session_shutdown", () => {
    gate.navigationPending = true;
    gate.generation += 1;
    gate.userTurn = false;
    gate.reported.clear();
    consumedTerminalIds.clear();
  });
}
