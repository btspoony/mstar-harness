import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import { lintIterationCompass } from "@mstar-harness/engine/lint";
import { evaluatePhaseGate, parseCompassFrontmatterText, pushCadenceProbe, pushCheckInspectorBlockers, readExecutionState, readRegisteredWorkflowFromExecutionAuthority } from "@mstar-harness/engine/workflow";
import type { PhaseGateResult, PushCheckCheckRun, PushCheckCommit, WorkflowSnapshot } from "@mstar-harness/engine/workflow";
import { z } from "zod";
import { refusalEnvelope } from "../envelope.js";
import type { CommandEnvelope, InvocationContext } from "../types.js";
import { launchDirectoryRefusal } from "./launch-workspace.js";
import { spawn } from "./pr-providers.js";

/**
 * see docs/knowledge/architecture-patterns/active-authority-projection-capture.md
 * The engine-reading half of the coordination-check family. Only
 * `./coordination-checks.js` reaches it, inside the asynchronous `execute`
 * boundary, so publishing the catalog never initializes `workflow` or `lint`.
 */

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
  if (!resolved) throw new Error(`harness dir not found from ${context.cwd} — run \`mstar harness paths\` and pass its \`controlHarnessDir\``);
  return resolved;
}
function assertWorkflowId(id: string): void {
  if (id === "" || id === "." || id === ".." || id.includes("/") || id.includes("\\")) throw new Error(`invalid workflow id ${JSON.stringify(id)}`);
}

export type CoordinationCheckVerb = "iteration.status" | "iteration.next" | "iteration.push-check";

export async function executeCoordinationCheck(
  verb: CoordinationCheckVerb,
  input: unknown,
  context: InvocationContext,
): Promise<CommandEnvelope> {
  if (verb === "iteration.push-check") {
    const id = "iteration.push-check";
    const parsed = input as { iteration: string; ciRunning?: boolean; reviewWave?: boolean; pr?: number };
    if (parsed.pr !== undefined) {
      const unnamedRepository = launchDirectoryRefusal(id, context, { subject: "the repository that resolves the pull request (via gh)" });
      if (unnamedRepository !== undefined) return unnamedRepository;
    }
    const gate = pushCadenceProbe(parsed.ciRunning === true, parsed.reviewWave === true);
    if (!gate.ok) {
      return refusalEnvelope({
        command: id, status: "refused", code: gate.violations[0]?.code ?? "iteration.push-check.blocked", exitCode: 1,
        message: "push blocked by active CI or review wave", details: { iteration: parsed.iteration, blockers: gate.violations },
        recovery: "Wait for the reported CI/review wave to settle, then rerun mstar iteration push-check --iteration <id>.",
      });
    }
    if (parsed.pr === undefined) return ok(id, { iteration: parsed.iteration, allowed: true, blockers: [] });
    const scanned = await scanPushCheckPr(parsed.pr, context);
    if (!scanned.ok) {
      return refusalEnvelope({
        command: id, status: "refused", code: `${id}.pr-unreadable`, exitCode: 1,
        message: `push-check cannot read PR #${parsed.pr}: ${scanned.cause}`,
        details: { iteration: parsed.iteration, pr: parsed.pr, cause: scanned.cause },
        recovery: "Confirm gh is installed and authenticated (gh auth status) and that --pr <n> names a readable pull request of the current repository, then rerun mstar iteration push-check --iteration <id> --pr <n>. Without --pr the command keeps its caller-supplied boolean verdict.",
      });
    }
    const blockers = pushCheckInspectorBlockers(scanned.commits);
    if (blockers.length > 0) {
      return refusalEnvelope({
        command: id, status: "refused", code: `${id}.inspector-active`, exitCode: 1,
        message: `push blocked by active mstar-inspector check-runs on PR #${parsed.pr}`,
        details: { iteration: parsed.iteration, pr: parsed.pr, blockers },
        recovery: "Wait for every listed mstar-inspector check to complete (gh pr checks <n> --watch), then rerun mstar iteration push-check --iteration <id> --pr <n>. The command never waits or retries by itself.",
      });
    }
    return ok(id, { iteration: parsed.iteration, allowed: true, blockers: [], pr: parsed.pr, scannedCommits: scanned.commits.length });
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
        }, phase === "phase-3-close" ? undefined : scopedIterationNext(root, parsed.iteration));
      }
      const evaluated = await evaluateRegisteredPhaseGate(root, parsed.iteration, { target: parsed.target, deliveryHead: parsed.deliveryHead });
      if (!evaluated.ok) {
        return refusalEnvelope({
          command: id, status: "refused", code: evaluated.failure.code, exitCode: 1,
          message: evaluated.failure.message,
          details: { ...(evaluated.failure.details ?? {}), recovery: evaluated.failure.recovery },
          recovery: "Correct the reported iteration compass or execution fact, then rerun mstar iteration next --iteration <iteration-id>.",
        });
      }
      // `blocked` is the same applicability rule iteration run applies: the
      // execute window needs an unblocked gate, while the close window defers
      // only the exit checklist and keeps the entry checklist hard.
      // see packages/commands/src/families/workflow.impl.ts (executeIterationRun)
      const blocked = evaluated.facts.gate.transition === "phase-2-execute"
        ? !evaluated.facts.gate.ok
        : !evaluated.facts.gate.entry.ok;
      const next = phaseTransitionNext(root, evaluated.facts.compassPath, evaluated.facts.gate.transition, blocked, evaluated.facts.snapshot.phase);
      return ok(id, {
        iteration: parsed.iteration,
        phase: evaluated.facts.snapshot.phase,
        transition: evaluated.facts.gate.transition,
        blocked,
        gate: evaluated.facts.gate,
      }, next.length === 0 ? undefined : next);
    } catch (error) {
      return engineFailure(id, error, `${id}.refused`);
    }
  }
  throw new Error(`unhandled coordination check ${String(verb)}`);
}

const PUSH_CHECK_PAGE_SIZE = 100;
const PUSH_CHECK_MAX_PAGES = 100;

type PushCheckGhResult = { ok: true; stdout: string } | { ok: false; cause: string };
type PushCheckScan = { ok: true; commits: PushCheckCommit[] } | { ok: false; cause: string };

function pushCheckSpawnCause(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const detail = error.message.trim();
  if (error.name !== "" && error.name !== "Error") return detail === "" ? error.name : `${error.name}: ${detail}`;
  return detail !== "" ? detail : error.name !== "" ? error.name : "spawn failed";
}

async function pushCheckGh(
  context: InvocationContext,
  argv: string[],
  label: string,
  env?: Readonly<Record<string, string>>,
): Promise<PushCheckGhResult> {
  let result;
  try {
    result = await spawn(context, argv, env === undefined ? {} : { env });
  } catch (error) {
    return { ok: false, cause: `${label}: ${pushCheckSpawnCause(error)}` };
  }
  if (result.exitCode !== 0 || result.signal !== null) {
    const firstLine = result.stderr.split(/\r?\n/).map((line) => line.trim()).find((line) => line !== "");
    if (firstLine !== undefined) return { ok: false, cause: `${label}: ${firstLine}` };
    if (result.signal !== null) return { ok: false, cause: `${label}: gh terminated by signal ${result.signal}` };
    return { ok: false, cause: `${label}: gh exited ${result.exitCode === null ? "without a status" : String(result.exitCode)}` };
  }
  return { ok: true, stdout: result.stdout };
}

async function pushCheckGhJson(
  context: InvocationContext,
  argv: string[],
  label: string,
  env?: Readonly<Record<string, string>>,
): Promise<{ ok: true; value: unknown } | { ok: false; cause: string }> {
  const result = await pushCheckGh(context, argv, label, env);
  if (!result.ok) return result;
  try {
    return { ok: true, value: JSON.parse(result.stdout) };
  } catch {
    return { ok: false, cause: `${label} returned non-JSON` };
  }
}

function checkRunsPage(value: unknown): unknown[] | undefined {
  // see skills/mstar-roles/references/project-manager/pr-delivery.md (Push cadence)
  if (Array.isArray(value)) return value;
  if (value === null || typeof value !== "object" || !("check_runs" in value)) return undefined;
  const runs = value.check_runs;
  return Array.isArray(runs) ? runs : undefined;
}

async function scanPushCheckPr(pr: number, context: InvocationContext): Promise<PushCheckScan> {
  const view = await pushCheckGhJson(context, ["gh", "pr", "view", String(pr), "--json", "url,headRefOid"], "gh pr view");
  if (!view.ok) return view;
  if (view.value === null || typeof view.value !== "object" || Array.isArray(view.value)) {
    return { ok: false, cause: "gh pr view returned no resolvable repository url/head" };
  }
  const viewRecord = view.value;
  const url = "url" in viewRecord && typeof viewRecord.url === "string" ? viewRecord.url : "";
  const head = "headRefOid" in viewRecord && typeof viewRecord.headRefOid === "string" ? viewRecord.headRefOid : "";
  const target = /^https?:\/\/([^/]+)\/([^/]+)\/([^/]+)\/pull\/(\d+)\/?$/.exec(url);
  if (target === null || head === "") return { ok: false, cause: "gh pr view returned no resolvable repository url/head" };
  if (Number(target[4]) !== pr) return { ok: false, cause: `gh pr view resolved PR #${target[4]}, expected #${pr}` };
  const host = target[1]!;
  const owner = target[2]!;
  const repo = target[3]!;
  const env = { GH_HOST: host };
  const commits: Array<{ sha: string }> = [];
  for (let page = 1; page <= PUSH_CHECK_MAX_PAGES; page += 1) {
    const result = await pushCheckGhJson(
      context,
      ["gh", "api", `repos/${owner}/${repo}/pulls/${pr}/commits?per_page=${PUSH_CHECK_PAGE_SIZE}&page=${page}`],
      `commits page ${page}`,
      env,
    );
    if (!result.ok) return result;
    if (!Array.isArray(result.value)) return { ok: false, cause: `commits page ${page} is not a list` };
    for (const entry of result.value) {
      if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
        return { ok: false, cause: `commits page ${page} entry has no string sha` };
      }
      const sha = "sha" in entry ? entry.sha : undefined;
      if (typeof sha !== "string" || sha === "") {
        return { ok: false, cause: `commits page ${page} entry has no string sha` };
      }
      commits.push({ sha });
    }
    if (result.value.length < PUSH_CHECK_PAGE_SIZE) break;
    if (page === PUSH_CHECK_MAX_PAGES) return { ok: false, cause: `commit list exceeds ${PUSH_CHECK_MAX_PAGES} pages` };
  }
  if (commits.length === 0 || commits[commits.length - 1]!.sha !== head) {
    return { ok: false, cause: `PR head ${head} is not the last commit` };
  }
  const scanned: PushCheckCommit[] = [];
  for (const { sha } of commits) {
    const checkRuns: PushCheckCheckRun[] = [];
    for (let page = 1; page <= PUSH_CHECK_MAX_PAGES; page += 1) {
      const result = await pushCheckGhJson(
        context,
        ["gh", "api", `repos/${owner}/${repo}/commits/${sha}/check-runs?per_page=${PUSH_CHECK_PAGE_SIZE}&page=${page}`],
        `check-runs page ${page} for ${sha}`,
        env,
      );
      if (!result.ok) return result;
      const list = checkRunsPage(result.value);
      if (list === undefined) return { ok: false, cause: `check-runs page ${page} for ${sha} is not a list` };
      for (const run of list) {
        if (run === null || typeof run !== "object" || Array.isArray(run)) {
          return { ok: false, cause: `check-runs page ${page} for ${sha} entry is malformed` };
        }
        const name = "name" in run ? run.name : undefined;
        const status = "status" in run ? run.status : undefined;
        if (typeof name !== "string" || typeof status !== "string") {
          return { ok: false, cause: `check-runs page ${page} for ${sha} entry is malformed` };
        }
        checkRuns.push({ name, status });
      }
      if (list.length < PUSH_CHECK_PAGE_SIZE) break;
      if (page === PUSH_CHECK_MAX_PAGES) return { ok: false, cause: `check-runs pages for ${sha} exceed ${PUSH_CHECK_MAX_PAGES} pages` };
    }
    scanned.push({ sha, checkRuns });
  }
  return { ok: true, commits: scanned };
}

/** see skills/mstar-iteration/SKILL.md — the one gate evaluation `iteration.next` reads. */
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
      recovery: `Repair the registered compass pointer with mstar workflow compass-ref --workflow ${iteration} --compass <path> --reason <text>, then retry mstar iteration next --iteration <iteration-id>.`,
    } };
  }
  const compassPath = resolve(root, compassRef);
  if (!existsSync(compassPath)) {
    return { ok: false, failure: {
      code: "iteration.gate.compass-not-found",
      message: `registered compass file not found: ${compassPath}`,
      details: { iteration, compass: compassPath },
      recovery: `Restore the reviewed compass at the registered pointer, then retry mstar iteration next --iteration <iteration-id>.`,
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

function phaseTransitionNext(root: string, compassPath: string, transition: string, blocked: boolean, phase: unknown): string[][] {
  // see skills/mstar-iteration/SKILL.md — phase entry and terminal close are separate commands under separate
  // prerequisites: an un-entered close window still takes the run that records the proved entry, while an entered
  // close window publishes no terminal write, because only whole-chain delivery proof may authorize it.
  if (blocked) return [];
  if (transition === "phase-2-execute" || phase !== transition) {
    // see skills/mstar-iteration/SKILL.md — a phase mutation carries its own replayable operation id, so the same follow-up
    // either transitions once or replays that transition; without it the run would only read the registration receipt.
    return [["mstar", "iteration", "run", "--compass", compassPath, "--operation", randomUUID(), "--harness", root]];
  }
  return [];
}
