import { isAbsolute } from "node:path";
import { resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import type { InvocationContext } from "../types.js";

/**
 * The invocation facts a continuation is scoped with. `cwd` is the caller's own
 * checkout, not the process's: a continuation is run by an agent in its shell,
 * while an MCP server or a pinned CLI process may sit elsewhere. A builder
 * reads no command input and builds no envelope: it only turns a scope into the
 * flags a `next[]` argv must carry to survive into a new process.
 */
export type NavigationScope = Readonly<{
  cwd: string;
  sessionId?: string;
  sessionIdSource?: InvocationContext["sessionIdSource"];
  harness?: string;
}>;

/**
 * The CLI spellings whose definition declares the session selector. A
 * continuation names the caller's per-call identity only where the next process
 * can parse it; `definitions.ts` refuses to load when this set and the catalog
 * disagree in either direction.
 */
export const SESSION_SELECTOR_VERBS: Readonly<Record<string, true>> = {
  "status validate": true, "status workflow-close": true,
  "plan bind": true, "plan show": true, "plan prepare": true, "plan progress": true,
  "plan run": true, "plan done": true,
  "plan issue-add": true, "plan issue-close": true, "plan complete": true,
  "session run": true, "session recover": true,
  "workflow register": true, "workflow evidence": true, "workflow delivery-anchors": true,
  "workflow resume": true, "workflow close": true, "workflow cleanup": true,
  "workflow compass-ref": true, "workflow adopt-terminal": true, "workflow reopen": true, "workflow discard": true,
  "workflow phase": true, "workflow lifecycle": true, "workflow execution-policy": true,
  "workflow delivery-worktree": true, "workflow checkout": true,
  "iteration register": true, "iteration run": true, "worktree register": true, "workflow-note append": true,
};

// see packages/cli/src/command-adapter.ts (resolveCliSessionIdentity): a flag-supplied identity does not survive into the next process.
export function scopedArgv(argv: readonly string[], scope: NavigationScope): string[] {
  const args = [...argv];
  // A recovery names its own replacement identity; the caller's flag-supplied id
  // is never a second one.
  // see packages/commands/src/families/session.ts (session.recover --session-id)
  if (scope.sessionIdSource === "flag" && scope.sessionId !== undefined && !argv.includes("--session-id")
    && SESSION_SELECTOR_VERBS[argv.slice(1, 3).join(" ")] === true) {
    args.push("--session-id", scope.sessionId);
  }
  // Every continuation that addresses a store names it, including `status validate`,
  // which accepts `--harness` like the rest of the surface. The root is resolved for
  // the next process, and one that does not resolve is omitted rather than forwarded
  // rootless.
  // see packages/commands/src/families/status.ts (status.validate --harness)
  const harness = namedHarness(scope);
  if (typeof harness === "string" && !argv.includes("--harness")) args.push("--harness", harness);
  return args;
}

/**
 * The step a recorded-evidence refusal allows. `promotionGaps` is the engine's
 * admissibility fact: absent means the engine published none (an older producer,
 * or a command commit ahead of its engine), which is unknown and treated exactly
 * like a remaining gap — no terminal write is ever advertised on a guess.
 * see packages/engine/src/domains/workflow/execution-discard.ts (already-recorded promotionGaps)
 */
export type TerminalRepairStep = "discard" | "retry" | "escalate";
export function terminalRepairStep(details: Record<string, unknown> | undefined): TerminalRepairStep {
  const gaps = details?.promotionGaps;
  if (!Array.isArray(gaps) || gaps.length > 0) return "escalate";
  const members = Array.isArray(details?.members)
    ? details.members.filter((entry): entry is string => typeof entry === "string")
    : [];
  // see packages/engine/src/domains/workflow/execution-discard.ts (already-recorded recorded):
  // the stored block names compound even when the overwritten members do not, and a
  // recorded compound IS the development delivery rule, so only the discard remains.
  const recorded = Array.isArray(details?.recorded)
    ? details.recorded.filter((entry): entry is string => typeof entry === "string")
    : [];
  if (members.includes("compound") || recorded.includes("compound")) return "discard";
  const mergeOnly = members.includes("merge") || recorded.includes("merge");
  // see packages/engine/src/domains/workflow/execution-discard.ts (already-recorded members):
  // a recorded optional merge with no recorded compound leaves the corrected document admissible.
  return mergeOnly ? "retry" : "escalate";
}

/** An absent continuation stays absent; only emitted argv is ever scoped. A named root
 * that does not resolve publishes no continuation at all, because a rootless copy would
 * address whatever store the next shell discovers. */
export function scopedNext(
  next: readonly (readonly string[])[] | undefined,
  scope: NavigationScope,
): string[][] | undefined {
  if (next === undefined || namedHarness(scope) === null) return undefined;
  return next.map((argv) => scopedArgv(argv, scope));
}

/** The absolute harness of a named root: undefined when the call names none, null when it does not resolve.
 * An already-absolute root is returned byte-identical.
 * see packages/engine/src/kernel/path.ts (resolveProcessHarnessDir) */
function namedHarness(scope: NavigationScope): string | null | undefined {
  if (scope.harness === undefined) return undefined;
  if (isAbsolute(scope.harness)) return scope.harness;
  try {
    return resolveProcessHarnessDir(scope.cwd, scope.harness);
  } catch {
    // see packages/engine/src/domains/workflow/coordination.ts (resolveProcessHarnessDir)
    return null;
  }
}

/**
 * The store re-read a refusal publishes, from the root the refused call addressed:
 * no named root publishes the caller's own fallback argv, a resolved root is read
 * at its absolute path, and a named root that does not resolve publishes nothing —
 * a rootless read could address a different store, so the caller decides.
 * The fallback is required so the no-root case is never an empty list.
 * see packages/commands/src/families/status.ts (status.validate --harness)
 */
export function statusRead(scope: NavigationScope, fallback: readonly string[]): string[][] {
  const named = namedHarness(scope);
  if (named === undefined) return [[...fallback]];
  // A named harness is read at its resolved absolute root, so a foreign invocation
  // reads the addressed store instead of the process root.
  // see scripts/lint-refusal-quality.ts (tokenAlternatives value-slot operand)
  if (named === null) return [];
  return [["mstar", "status", "validate", "--harness", named]];
}

/**
 * The status re-read that publishes a current header revision, followed by the
 * retry it makes runnable — both scoped to the store this call addressed. An
 * unresolvable named root publishes no continuation at all.
 * see packages/commands/src/families/navigation.ts (statusRead, scopedNext)
 */
export function statusReadThen(scope: NavigationScope, retry: readonly string[]): string[][] | undefined {
  const read = statusRead(scope, ["mstar", "status", "validate"]);
  return read.length === 0 ? undefined : scopedNext([...read, [...retry]], scope);
}

// see packages/commands/src/families/plan.ts (plan.bind requires an acquired identity; a recovery names the live holder it replaces)
export function bindArgv(workflow: string, identity?: string): string[] {
  return ["mstar", "plan", "bind", "--workflow", workflow, ...(identity === undefined ? [] : ["--session-id", identity])];
}

// One close argv per open finding: the refusal lists every issue, in order, and the
// builder is imported so its runtime operands stay outside the single-file token proof.
// see packages/engine/src/application/execution-coordination.ts (findingsOpenRefusal)
export function issueCloseArgv(workflow: string, plan: string, issue: string): string[] {
  return ["mstar", "plan", "issue-close", "--workflow", workflow, "--plan", plan,
    "--issue", issue, "--disposition", "<disposition>", "--expect-issue", "<issue-revision>",
    "--file", "<absolute-evidence.json>"];
}
// The per-finding list stays inside this imported builder: the single-file argv proof cannot
// establish a runtime collection's cardinality, so the map is not inferred in the caller.
// see packages/commands/src/families/plan.ts (coordination.findings-open)
export function issueCloseArgvs(workflow: string, plan: string, issues: readonly string[]): string[][] {
  return issues.map((issue) => issueCloseArgv(workflow, plan, issue));
}

// The stop/reload proof is the operator's own document: naming the file keeps the
// engine from generating the attestation this continuation is supposed to require.
// see packages/engine/src/application/execution-workflow.ts (recoverExecutionCoordinator)
export function recoverArgv(workflow: string, prior: string): string[] {
  return ["mstar", "session", "recover", "--workflow", workflow,
    "--prior-session", prior, "--reason", "<text>", "--operation", "<id>", "--session-id", "<new-session-id>",
    "--attestation", "<absolute-attestation.json>"];
}
