import { resolveProcessHarnessDir } from "@mstar-harness/engine";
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
  "plan issue-add": true, "plan issue-close": true, "plan complete": true,
  "session run": true, "session recover": true,
  "workflow register": true, "workflow evidence": true, "workflow delivery-anchors": true,
  "workflow compass-ref": true, "workflow adopt-terminal": true, "workflow reopen": true, "workflow discard": true,
  "workflow phase": true, "workflow lifecycle": true, "workflow execution-policy": true,
  "workflow delivery-worktree": true,
  "iteration register": true, "workflow-note append": true,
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
  // which accepts `--harness` like the rest of the surface.
  // see packages/commands/src/families/status.ts (status.validate --harness)
  if (scope.harness !== undefined && !argv.includes("--harness")) args.push("--harness", scope.harness);
  return args;
}

/**
 * The step a recorded-evidence refusal allows. `promotionGaps` is the engine's
 * admissibility fact: absent means the engine published none (an older producer,
 * or a command commit ahead of its engine), which is unknown and treated exactly
 * like a remaining gap — no terminal write is ever advertised on a guess.
 * see packages/engine/src/execution-discard.ts (already-recorded promotionGaps)
 */
export type TerminalRepairStep = "discard" | "retry" | "escalate";
export function terminalRepairStep(details: Record<string, unknown> | undefined): TerminalRepairStep {
  const gaps = details?.promotionGaps;
  if (!Array.isArray(gaps) || gaps.length > 0) return "escalate";
  const members = Array.isArray(details?.members)
    ? details.members.filter((entry): entry is string => typeof entry === "string")
    : [];
  // see packages/engine/src/execution-discard.ts (already-recorded recorded):
  // the stored block names compound even when the overwritten members do not, and a
  // recorded compound IS the development delivery rule, so only the discard remains.
  const recorded = Array.isArray(details?.recorded)
    ? details.recorded.filter((entry): entry is string => typeof entry === "string")
    : [];
  if (members.includes("compound") || recorded.includes("compound")) return "discard";
  const mergeOnly = members.includes("merge") || recorded.includes("merge");
  // see packages/engine/src/execution-discard.ts (already-recorded members):
  // a recorded optional merge with no recorded compound leaves the corrected document admissible.
  return mergeOnly ? "retry" : "escalate";
}

/** An absent continuation stays absent; only emitted argv is ever scoped. */
export function scopedNext(
  next: readonly (readonly string[])[] | undefined,
  scope: NavigationScope,
): string[][] | undefined {
  return next === undefined ? undefined : next.map((argv) => scopedArgv(argv, scope));
}

// see packages/commands/src/families/status.ts (status.validate --harness)
export function statusRead(scope: NavigationScope, rootRead?: readonly string[]): string[][] {
  const rootReadArgv = rootRead === undefined ? [] : [[...rootRead]];
  if (scope.harness === undefined) return [["mstar", "status", "validate"]];
  try {
    // A named harness is read at its resolved absolute root, so a foreign invocation
    // reads the addressed store instead of the process root.
    // see scripts/lint-refusal-quality.ts (tokenAlternatives value-slot operand)
    const named = resolveProcessHarnessDir(scope.cwd, scope.harness);
    if (named !== null) return [["mstar", "status", "validate", "--harness", named]];
  } catch {
    // an unresolvable named root keeps the caller's safe fallback
    // see packages/engine/src/coordination.ts (resolveProcessHarnessDir)
  }
  return rootReadArgv;
}

// see packages/commands/src/families/plan.ts (plan.bind requires an acquired identity; a recovery names the live holder it replaces)
export function bindArgv(workflow: string, identity?: string): string[] {
  return ["mstar", "plan", "bind", "--workflow", workflow, ...(identity === undefined ? [] : ["--session-id", identity])];
}

// One close argv per open finding: the refusal lists every issue, in order, and the
// builder is imported so its runtime operands stay outside the single-file token proof.
// see packages/engine/src/execution-coordination.ts (findingsOpenRefusal)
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
// see packages/engine/src/execution-workflow.ts (recoverExecutionCoordinator)
export function recoverArgv(workflow: string, prior: string): string[] {
  return ["mstar", "session", "recover", "--workflow", workflow,
    "--prior-session", prior, "--reason", "<text>", "--operation", "<id>", "--session-id", "<new-session-id>",
    "--attestation", "<absolute-attestation.json>"];
}
