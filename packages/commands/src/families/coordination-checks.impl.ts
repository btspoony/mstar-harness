import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import { lintIterationCompass } from "@mstar-harness/engine/lint";
import { evaluatePhaseGate, evaluatePostMergeCloseFromExecutionAuthority, parseCompassFrontmatterText, pushCadenceProbe, readExecutionState, readRegisteredWorkflowFromExecutionAuthority } from "@mstar-harness/engine/workflow";
import type { PhaseGateResult, WorkflowSnapshot } from "@mstar-harness/engine/workflow";
import { z } from "zod";
import { refusalEnvelope } from "../envelope.js";
import { resolveCliPath } from "../host-health.js";
import type { CommandEnvelope, InvocationContext } from "../types.js";

/**
 * see docs/knowledge/architecture-patterns/active-authority-projection-capture.md
 * The engine-reading half of the coordination-check family. Only
 * `./coordination-checks.js` reaches it, inside the asynchronous `execute`
 * boundary, so publishing the catalog never initializes `workflow` or `lint`.
 */
import type { CoordinationCheckVerb } from "./coordination-checks.js";

function ok<T>(command: string, data: T, next?: string[][]): CommandEnvelope<T> {
  return { version: 1, command, status: "ok", code: `${command}.ok`, exitCode: 0, data, ...(next === undefined ? {} : { next }) };
}
function engineFailure(command: string, error: unknown, fallback: string): CommandEnvelope<never> {
  if (error instanceof z.ZodError) return refusalEnvelope({ command, status: "usage", code: "command.invalid-input", exitCode: 2, message: error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; ") });
  const code = errorCode(error, fallback);
  const message = messageOf(error);
  const details = error !== null && typeof error === "object" && "details" in error
    && error.details !== null && typeof error.details === "object" && !Array.isArray(error.details)
    ? error.details as Record<string, unknown>
    : undefined;
  return refusalEnvelope({ command, status: "refused", code: "coordination.check-refused", exitCode: 1, message, details: { ...(details ?? {}), underlyingCode: code }, recovery: "Correct the reported authority, snapshot, or compass facts, then run mstar status validate." });
}
function messageOf(error: unknown): string { return error instanceof Error ? error.message : String(error); }
function errorCode(error: unknown, fallback: string): string {
  return error !== null && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : fallback;
}
function harnessDir(context: InvocationContext, override?: string): string {
  const resolved = resolveProcessHarnessDir(context.cwd, override);
  if (!resolved) throw new Error(`harness dir not found from ${context.cwd} — run \`mstar path resolve\` and pass its \`controlHarnessDir\``);
  return resolved;
}
function assertWorkflowId(id: string): void {
  if (id === "" || id === "." || id === ".." || id.includes("/") || id.includes("\\")) throw new Error(`invalid workflow id ${JSON.stringify(id)}`);
}

export async function executeCoordinationCheck(
  verb: CoordinationCheckVerb,
  input: unknown,
  context: InvocationContext,
): Promise<CommandEnvelope> {
  if (verb === "iteration.push-check") {
    const id = "iteration.push-check";
    const parsed = input as { iteration: string; ciRunning?: boolean; reviewWave?: boolean };
    const gate = pushCadenceProbe(parsed.ciRunning === true, parsed.reviewWave === true);
    return gate.ok
      ? ok(id, { iteration: parsed.iteration, allowed: true, blockers: [] })
      : refusalEnvelope({
        command: id, status: "refused", code: gate.violations[0]?.code ?? "iteration.push-check.blocked", exitCode: 1,
        message: "push blocked by active CI or review wave", details: { iteration: parsed.iteration, blockers: gate.violations },
        recovery: "Wait for the reported CI/review wave to settle, then rerun mstar iteration push-check --iteration <id>.",
      });
  }
  if (verb === "iteration.status" || verb === "iteration.next") {
    const id = verb;
    const parsed = input as { iteration: string; target?: string; deliveryHead?: string; harness?: string };
    try {
      const root = harnessDir(context, parsed.harness);
      assertWorkflowId(parsed.iteration);
      const read = await readExecutionState({ harnessDir: root });
      const held = read.data.workflows.find((entry) => entry.state.id === parsed.iteration);
      if (held === undefined) {
        const terminal = read.data.terminalUnregistered?.find((entry) => entry.id === parsed.iteration)
          ?? read.data.terminalAdoptions?.find((entry) => entry.id === parsed.iteration);
        return refusalEnvelope({
          command: id, status: "refused", code: `${id}.not-active`, exitCode: 1,
          message: `iteration '${parsed.iteration}' is not an ACTIVE execution row${terminal === undefined ? "" : ` (recorded terminal status: ${terminal.status})`}`,
          details: { iteration: parsed.iteration, ...(terminal === undefined ? {} : { terminalStatus: terminal.status }) },
          recovery: "Run mstar status validate to inspect the registered iteration ids, then retry with the exact id.",
        });
      }
      if (held.state.type !== "iteration") {
        return refusalEnvelope({
          command: id, status: "refused", code: `${id}.wrong-kind`, exitCode: 1,
          message: `'${parsed.iteration}' is a ${String(held.state.type)} workflow, not an iteration`,
          details: { iteration: parsed.iteration, kind: held.state.type },
          recovery: "Select an iteration workflow id. Run mstar status validate to list the registered workflows and their kinds.",
        });
      }
      if (verb === "iteration.status") {
        const compassRef = held.state.compass_ref;
        const authored = authoredCompassOf(root, compassRef);
        const phase = held.state.phase;
        return ok(id, {
          iteration: parsed.iteration,
          authored: authored.value,
          ...(authored.error === undefined ? {} : { authoredError: authored.error }),
          execution: {
            status: held.state.status,
            phase,
            startedAt: held.state.started_at,
          },
          plans: held.plans.map(({ plan: row }) => ({ id: row.id, title: row.title, file: row.file, status: row.status })),
        }, phase === "phase-3-close"
          ? [["mstar", "status", "workflow-close", "--workflow", parsed.iteration, "--reason", "<text>", "--harness", root]]
          : scopedIterationNext(root, parsed.iteration));
      }
      const evaluated = await evaluateRegisteredPhaseGate(root, parsed.iteration, { target: parsed.target, deliveryHead: parsed.deliveryHead });
      if (!evaluated.ok) {
        return refusalEnvelope({
          command: id, status: "refused", code: evaluated.failure.code, exitCode: 1,
          message: evaluated.failure.message,
          details: { ...(evaluated.failure.details ?? {}), recovery: evaluated.failure.recovery },
          recovery: "Correct the reported iteration compass or execution fact, then rerun mstar iteration next --iteration <id>.",
        });
      }
      // `blocked` is the same applicability rule iteration run applies: the
      // execute window needs an unblocked gate, while the close window defers
      // only the exit checklist and keeps the entry checklist hard.
      // see packages/commands/src/families/workflow.impl.ts (executeIterationRun)
      const blocked = evaluated.facts.gate.transition === "phase-2-execute"
        ? !evaluated.facts.gate.ok
        : !evaluated.facts.gate.entry.ok;
      return ok(id, {
        iteration: parsed.iteration,
        phase: evaluated.facts.snapshot.phase,
        transition: evaluated.facts.gate.transition,
        blocked,
        gate: evaluated.facts.gate,
      }, phaseTransitionNext(root, parsed.iteration, evaluated.facts.compassPath, evaluated.facts.gate.transition, blocked, evaluated.facts.snapshot.phase));
    } catch (error) {
      return engineFailure(id, error, `${id}.refused`);
    }
  }
  if (verb === "iteration.push-cadence") {
    const id = "iteration.push-cadence";
    const parsed = input as { ciRunning?: boolean; reviewWave?: boolean };
    const gate = pushCadenceProbe(parsed.ciRunning === true, parsed.reviewWave === true);
    return gate.ok ? ok(id, { allowed: true, violations: [] }) : refusalEnvelope({ command: id, status: "refused", code: gate.violations[0]?.code ?? "iteration.push-cadence.blocked", exitCode: 1, message: "push blocked by active CI or review wave", details: { violations: gate.violations }, recovery: "Wait for the reported CI/review wave to settle, then run mstar iteration push-cadence." });
  }
  const id = "iteration.gate";
  const parsed = input as { workflow: string; compass?: string; phase?: string; harness?: string; deliveryHead?: string; target?: string };
  try {
    const phase6 = parsed.phase !== undefined && Number(parsed.phase) === 6;
    if (parsed.phase !== undefined && !phase6) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: `usage: iteration gate --phase only supports 6 (got ${JSON.stringify(parsed.phase)})` });
    if (!phase6 && (!parsed.compass || parsed.compass.trim() === "")) return refusalEnvelope({ command: id, status: "usage", code: "command.invalid-input", exitCode: 2, message: "usage: iteration gate requires --compass <path> (or --phase 6 for the post-merge close form)" });
    const root = harnessDir(context, parsed.harness);
    assertWorkflowId(parsed.workflow);
    // see docs/knowledge/architecture-patterns/active-authority-projection-capture.md — The ACTIVE execution authority is the only source (issue #428): a
    // control root without one refuses out of the engine read instead of
    // falling back to snapshot/status JSON.
    if (phase6) {
      // see docs/knowledge/architecture-patterns/active-authority-projection-capture.md — Phase-6 close facts are evaluated by the authority-specific engine
      // form; it reads the addressed workflow regardless of registration.
      const gate = await evaluatePostMergeCloseFromExecutionAuthority({ harnessDir: root }, parsed.workflow);
      return gate.ok
        ? ok(id, { phase: 6, gate })
        : refusalEnvelope({ command: id, status: "refused", code: gate.violations[0]?.code ?? "iteration.gate.blocked", exitCode: 1, message: "phase 6 post-merge close gate is blocked", details: { gate }, recovery: "Resolve the reported post-merge blockers, then run mstar iteration gate --workflow <workflow-id> --phase 6." });
    }
    const snapshot = await readRegisteredWorkflowFromExecutionAuthority({ harnessDir: root }, parsed.workflow);
    if (snapshot === null) {
      return refusalEnvelope({ command: id, status: "refused", code: "iteration.gate.workflow-not-found", exitCode: 1, message: `workflow '${parsed.workflow}' not found in the registered execution authority`, recovery: "Run mstar status validate to inspect registered workflow IDs, select the intended workflow, then run mstar iteration gate --workflow <workflow-id> --compass <compass-path>." });
    }
    const compassPath = resolveCliPath(parsed.compass!, context.cwd);
    if (!existsSync(compassPath)) return refusalEnvelope({ command: id, status: "refused", code: "iteration.gate.compass-not-found", exitCode: 1, message: `compass file not found: ${compassPath}`, recovery: "The compass must exist at the reported path before mstar iteration gate --workflow <workflow-id> --compass <compass-path>." });
    const compassText = readFileSync(compassPath, "utf8");
    // The layer reminder joins this gate's entry findings rather than opening a
    // second verdict; only an iteration has layers, and the owed window is the
    // store's `Done` rows.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    const { gate, layerViolations } = phaseGateFor(snapshot, compassText, compassPath, {
      deliveryHead: parsed.deliveryHead, target: parsed.target,
    });
    // The layer finding is the more actionable refusal: a plan-level entry code says one plan is
    // unfinished, while a missing row or an unreadable `## Plans` header says the layer record
    // itself is unpaid or unreadable.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    const layerCode = layerViolations.find((item) => gate.violations.includes(item))?.code;
    return gate.ok
      ? ok(id, { transition: gate.transition, entry: gate.entry, exit: gate.exit })
      : refusalEnvelope({ command: id, status: "refused", code: layerCode ?? gate.violations[0]?.code ?? "iteration.gate.blocked", exitCode: 1, message: "iteration phase gate is blocked", details: { gate }, recovery: "Resolve the reported phase blockers, then run mstar status validate and mstar iteration gate --workflow <workflow-id> --compass <compass-path>." });
  } catch (error) { return engineFailure(id, error, "iteration.gate.refused"); }
}

/** see skills/mstar-iteration/SKILL.md — the one gate evaluation both `iteration.gate` and `iteration.next` read. */
function phaseGateFor(
  snapshot: WorkflowSnapshot,
  compassText: string,
  compassPath: string,
  probes: { deliveryHead?: string; target?: string } = {},
): { gate: PhaseGateResult; layerViolations: ReturnType<typeof lintIterationCompass>["violations"] } {
  const storedDonePlanIds = snapshot.plans.flatMap((row) => {
    const storedId = typeof row.id === "string" ? row.id : row.plan_id;
    return row.status === "Done" && typeof storedId === "string" && storedId !== "" ? [storedId] : [];
  });
  const layerViolations = snapshot.type === "iteration"
    ? lintIterationCompass(compassText, { storedDonePlanIds }).violations
    : [];
  // A `## Plans` header the rule cannot read verifies nothing at all, so it refuses in every
  // window: a reminder is an obligation not yet met, while an unreadable table is an obligation
  // that cannot be stated.
  // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
  const unverifiable = layerViolations.some((item) => item.code === "lint.iteration.plans-header-missing");
  const gate = evaluatePhaseGate(snapshot, parseCompassFrontmatterText(compassText, compassPath), {
    deliveryHeadRef: probes.deliveryHead,
    prBaseBranch: probes.target,
    entryFindings: { violations: layerViolations, unverifiable },
  });
  return { gate, layerViolations };
}

export type RegisteredPhaseGate =
  | { ok: true; facts: { snapshot: WorkflowSnapshot; compassPath: string; gate: PhaseGateResult } }
  | { ok: false; failure: { code: string; message: string; details?: Record<string, unknown>; recovery: string } };

/**
 * Evaluate one ACTIVE iteration's phase gate against the compass the workflow
 * registered: the gate never trusts a caller-supplied verdict or compass. Both
 * `iteration.next` and `iteration.run`'s existing-iteration arm read it, so the
 * two cannot disagree about which transition the current state proves.
 */
export async function evaluateRegisteredPhaseGate(
  root: string,
  iteration: string,
  probes: { target?: string; deliveryHead?: string } = {},
): Promise<RegisteredPhaseGate> {
  const snapshot = await readRegisteredWorkflowFromExecutionAuthority({ harnessDir: root }, iteration);
  if (snapshot === null) {
    return { ok: false, failure: {
      code: "iteration.gate.workflow-not-found",
      message: `iteration '${iteration}' is not an ACTIVE execution row`,
      recovery: `Run mstar status validate --harness ${root} to inspect the registered iteration ids, then retry with the exact id.`,
    } };
  }
  if (snapshot.type !== "iteration") {
    return { ok: false, failure: {
      code: "iteration.wrong-kind",
      message: `workflow '${iteration}' is a ${String(snapshot.type)} workflow, not an iteration`,
      details: { iteration, kind: snapshot.type },
      recovery: "Select an iteration workflow id. Run mstar status validate to list the registered workflows and their kinds.",
    } };
  }
  const compassRef = snapshot.compass_ref;
  if (typeof compassRef !== "string" || compassRef.trim() === "") {
    return { ok: false, failure: {
      code: "iteration.gate.compass-ref-missing",
      message: `iteration '${iteration}' records no compass_ref, so no phase gate can be evaluated`,
      details: { iteration },
      recovery: `Repair the registered compass pointer with mstar workflow compass-ref --workflow ${iteration} --compass <path> --reason <text>, then retry mstar iteration next --iteration ${iteration}.`,
    } };
  }
  const compassPath = resolve(root, compassRef);
  if (!existsSync(compassPath)) {
    return { ok: false, failure: {
      code: "iteration.gate.compass-not-found",
      message: `registered compass file not found: ${compassPath}`,
      details: { iteration, compass: compassPath },
      recovery: `Restore the reviewed compass at the registered pointer, then retry mstar iteration next --iteration ${iteration}.`,
    } };
  }
  if (snapshot.type !== "iteration") {
    return { ok: false, failure: {
      code: "iteration.wrong-kind",
      message: `workflow '${iteration}' is a ${String(snapshot.type)} workflow, not an iteration`,
      details: { iteration, kind: snapshot.type },
      recovery: "Select an iteration workflow id. Run mstar status validate to list the registered workflows and their kinds.",
    } };
  }
  const { gate } = phaseGateFor(snapshot, readFileSync(compassPath, "utf8"), compassPath, {
    target: probes.target,
    deliveryHead: probes.deliveryHead,
  });
  return { ok: true, facts: { snapshot, compassPath, gate } };
}

function authoredCompassOf(root: string, compassRef: unknown): { value: Record<string, unknown> | null; error?: { code: string; message: string } } {
  if (typeof compassRef !== "string" || compassRef.trim() === "") return { value: null };
  const path = resolve(root, compassRef);
  try {
    const doc = parseCompassFrontmatterText(readFileSync(path, "utf8"), path);
    return { value: { path: compassRef, status: doc.status, startDate: doc.start_date, endDate: doc.end_date, plans: doc.plans } };
  } catch (error) {
    return {
      value: null,
      error: { code: "iteration.status.compass-unreadable", message: `the registered compass ${compassRef} could not be read or parsed: ${error instanceof Error ? error.message : String(error)}` },
    };
  }
}

function scopedIterationNext(root: string, iteration: string): string[][] {
  return [["mstar", "iteration", "next", "--iteration", iteration, "--harness", root]];
}

function phaseTransitionNext(root: string, iteration: string, compassPath: string, transition: string, blocked: boolean, phase: unknown): string[][] {
  // see skills/mstar-iteration/SKILL.md — close entry is a run, terminal close is the
  // close write only once the phase is recorded; a blocked window recommends no mutation.
  if (blocked) return [["mstar", "iteration", "status", "--iteration", iteration, "--harness", root]];
  if (transition === "phase-3-close") {
    return phase === "phase-3-close"
      ? [["mstar", "status", "workflow-close", "--workflow", iteration, "--reason", "<text>", "--harness", root]]
      : [["mstar", "iteration", "run", "--compass", compassPath, "--harness", root]];
  }
  return [["mstar", "iteration", "run", "--compass", compassPath, "--harness", root]];
}
