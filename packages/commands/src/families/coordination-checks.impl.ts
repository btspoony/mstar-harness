import { existsSync, readFileSync } from "node:fs";
import { resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import { lintIterationCompass } from "@mstar-harness/engine/lint";
import { evaluatePhaseGate, evaluatePostMergeCloseFromExecutionAuthority, parseCompassFrontmatterText, pushCadenceProbe, readRegisteredWorkflowFromExecutionAuthority } from "@mstar-harness/engine/workflow";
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

function ok<T>(command: string, data: T): CommandEnvelope<T> {
  return { version: 1, command, status: "ok", code: `${command}.ok`, exitCode: 0, data };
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
    const base = evaluatePhaseGate(snapshot, parseCompassFrontmatterText(compassText, compassPath), {
      deliveryHeadRef: parsed.deliveryHead,
      prBaseBranch: parsed.target,
    });
    // The layer-publication reminder joins this gate's checks rather than
    // opening a second one, and only an iteration has layers: a standalone
    // workflow's compass owes no `## PR stack` row. The reminder rides the
    // entry checklist, so the phase-2 window reports it without blocking
    // execution while the phase-3 window, whose verdict is entry+exit,
    // refuses on it. The owed window is the store's `Done` rows, because a
    // `Status` cell lagging behind the store would drop the last plan.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    const storedDonePlanIds = snapshot.plans.flatMap((row) => {
      const storedId = typeof row.id === "string" ? row.id : row.plan_id;
      return row.status === "Done" && typeof storedId === "string" && storedId !== "" ? [storedId] : [];
    });
    const layerViolations = snapshot.type === "iteration"
      ? lintIterationCompass(compassText, { storedDonePlanIds }).violations
      : [];
    const entryViolations = [...base.entry.violations, ...layerViolations];
    const entry = { ...base.entry, ok: entryViolations.length === 0, violations: entryViolations };
    // A `## Plans` header the rule cannot read verifies nothing at all, so
    // it refuses in every window: a reminder is an obligation not yet met,
    // while an unreadable table is an obligation that cannot be stated.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    const unverifiable = layerViolations.some((item) => item.code === "lint.iteration.plans-header-missing");
    const violations = base.allPlansDone || unverifiable ? [...entryViolations, ...base.exit.violations] : [];
    const gate = { ...base, entry, violations, ok: violations.length === 0 };
    // The layer finding is the more actionable refusal: a plan-level entry
    // code says one plan is unfinished, while a missing row or an unreadable
    // `## Plans` header says the layer record itself is unpaid or unreadable.
    // see docs/adr/implemented/process/2026-11-27-iteration-layer-publication-lint.md
    const layerCode = layerViolations.find((item) => violations.includes(item))?.code;
    return gate.ok
      ? ok(id, { transition: gate.transition, entry: gate.entry, exit: gate.exit })
      : refusalEnvelope({ command: id, status: "refused", code: layerCode ?? gate.violations[0]?.code ?? "iteration.gate.blocked", exitCode: 1, message: "iteration phase gate is blocked", details: { gate }, recovery: "Resolve the reported phase blockers, then run mstar status validate and mstar iteration gate --workflow <workflow-id> --compass <compass-path>." });
  } catch (error) { return engineFailure(id, error, "iteration.gate.refused"); }
}
