import { randomUUID } from "node:crypto";
import { redactSessionIds } from "../session-redaction.js";
import { mutateExecutionWorkflow, queryOpenIssueRollup, withStoreRead } from "@mstar-harness/engine/application";
import { findingsCleanupGate } from "@mstar-harness/engine/collaboration";
import { resolveCurrentAuthority, resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import type { ExecutionToken, ExecutionIdentity } from "@mstar-harness/engine/kernel";
import { decodeExecutionSessionRef, executionContextFor, readExecutionAuthority } from "@mstar-harness/engine/workflow";
import { z } from "zod";
import { commandEnvelopeSchema } from "../envelope.js";
import { refusalEnvelope } from "../envelope.js";
import { SESSION_REF_SUPPLIES, TOKEN_SUPPLIES, withLeafSeat } from "../identity-supplies.js";
import { engineErrorFacts, unexpectedThrowFailure } from "./family-refusal.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";

const harnessInput = z.object({ harness: z.string().optional() });

function ok<T>(command: string, data: T): CommandEnvelope<T> {
  return { version: 1, command, status: "ok", code: "status.ok", exitCode: 0, data };
}

function refused(command: string, code: string, message: string, details?: Record<string, unknown>, recovery?: string): CommandEnvelope<never> {
  return refusalEnvelope({ command, status: "refused", code, exitCode: 1, message, details: details ?? {}, recovery: recovery ?? "Correct the reported status or workflow condition, then rerun the command." });
}

function invalid(command: string, error: z.ZodError): CommandEnvelope<never> {
  return refusalEnvelope({
    command, status: "usage", code: "command.invalid-input", exitCode: 2,
    message: error.issues.map((issue) => `${issue.path.join(".") || "input"}: ${issue.message}`).join("; "),
  });
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function engineCode(error: unknown, fallback: string): string {
  if (error !== null && typeof error === "object" && "code" in error && typeof error.code === "string") return error.code;
  if (error !== null && typeof error === "object" && "violations" in error && Array.isArray(error.violations)) {
    const first = error.violations[0];
    if (first !== null && typeof first === "object" && "code" in first && typeof first.code === "string") return first.code;
  }
  return fallback;
}
export function authorityRecoveryHint(code: string): string {
  if (code === "store.busy") return "Wait for the competing store writer to finish, then retry `status validate`.";
  if (code === "store.corrupt") return "The store cannot be read or cannot be verified, and that is the by-design no-hidden-data-loss boundary, not a retryable failure. The boundary is a store that cannot be inventoried: a file no reader can open, or a store that opens but fails its own verification. Preserve the store.db exactly where it is; its bytes are the evidence, and this text is the record. When work must continue, clone the same repository into a fresh directory and continue there: the harness root is fixed at <main worktree>/.mstar, so one checkout holds one process root and a second harness cannot sit beside .mstarc in the same checkout. In the new clone create <new-clone-root>/.mstar, adopt the published collaboration authority with mstar store collaboration adopt --harness <new-clone-root>/.mstar --expect-store <store-id> (adoption precedes init, which never adopts an active authority), then run mstar harness scaffold <new-clone-root> (the scaffold takes the repository root) and mstar store init --harness <new-clone-root>/.mstar; documents are read from Git directly, so no further import runs. Leave the original checkout and its store.db untouched. The rebuilt execution store recovers no original execution history; the preserved bytes stay evidence and later salvage is unverified.";
  if (code === "store.runtime-unsupported") return "Run this command with a runtime that provides native node:sqlite: the published CLI entrypoint needs Node.js >=24.18.0 on PATH, and a retry that does not change the executing runtime reproduces this refusal.";
  if (code === "store.schema-unsupported") return "The store's schema belongs to an execution generation this build cannot upgrade: preserve the file, and when the refusal says the store still holds collaboration rows, publish them with the release that wrote the store and verify that handoff, then initialize a fresh execution store and recover work items from Git and collaboration. Use a newer harness build only when the refusal names this build as older than the store.";
  if (code === "store.schema-drift") return "Use the harness build that owns the applied schema and retry `status validate`.";
  if (code === "execution.not-active") return "Create the ACTIVE execution authority with `mstar harness scaffold` then `mstar store init` (add `--discard-legacy` when file-era inputs must be retired), then retry `status validate`. Execution state is never imported.";
  return "Restore the store file, schema, or runtime capability indicated by the cause, then retry `status validate`.";
}

/**
 * The typed details a refusal carries (`error.details`: the field facts and the
 * `recovery` sidecar) are forwarded verbatim, so a command refusal is the same
 * contract as the engine's own — never reduced to its code and message.
 */
function isDetailsRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * The one recovery `status.workflow-close` appends to the engine's own message.
 *
 * Each Git refusal carries its own code, so the code alone selects the repair:
 * `coordination.git-scratch-unavailable` is the delivery-diff scratch write that
 * failed under `TMPDIR` and needs that setting moved, while
 * `coordination.git-unavailable` is a Git read the checkout could not answer and
 * keeps the control-root instruction. Answering either with the other's
 * recovery would tell an operator to repair something that is fine.
 *
 * The delivery proof is the exception: `PHASE6_DELIVERY_MERGE_UNPROVEN` is the one
 * refusal whose repair depends on what the proof found (a missing ref, an unlanded
 * commit, or a last landing that lacks changed paths), and its own violations state
 * one repair each in `details.recovery`. This sentence states that same set as the
 * one sequence an operator can run, so the printed recovery matches the cause the
 * refusal reported instead of the generic lifecycle line.
 */
export function workflowCloseRecovery(code: string, details: Record<string, unknown> | undefined): string {
  if (details?.code === "PHASE6_DELIVERY_MERGE_UNPROVEN") {
    return "Fetch the target branch, and refs/heads/<delivery branch> when the delivery ref is missing, into the recorded checkout and retry the close; if the delivery landed as a squash or as several, record them with mstar workflow evidence --workflow <workflow-id> --file <absolute-json> — {\"merge\":{\"commit\":\"<commit>\"}} for one landing, or {\"merge\":{\"commits\":[\"<first>\",\"<last>\"]}} in landing order for several, where the last one carries every path the delivery changed. A squash that resolved conflicts differently has no local proof, so record that outcome with mstar workflow lifecycle --workflow <workflow-id> --status stopped --reason <why>.";
  }
  if (code === "execution.not-active" || code === "store.not-initialized" || code === "store.not-active") {
    return "Select the control root that holds the workflow's ACTIVE execution authority, or create one with mstar harness scaffold then mstar store init (or mstar store init --discard-legacy to retire file-era inputs); the file close route is retired and never falls back.";
  }
  if (code === "coordination.git-scratch-unavailable") {
    return "Point TMPDIR at a writable directory so the delivery-diff scratch file can be written, then rerun mstar status workflow-close.";
  }
  if (code === "coordination.scope-mismatch" || code === "coordination.harness-not-found" || code === "coordination.git-unavailable") {
    return "Select the control root that holds the workflow, then rerun mstar status workflow-close.";
  }
  if (code === "coordination.invalid-input" || code === "coordination.workflow-not-found" || code === "coordination.plan-not-found") {
    return "Select a workflow and plan this control root's ACTIVE authority holds, then rerun mstar status workflow-close.";
  }
  return "Correct the reported workflow lifecycle problem, then rerun mstar status workflow-close.";
}

/**
 * The retained terminal header this control root recorded for a lifecycle it
 * closed and unregistered: the fact the idempotent close hop reports. An id
 * this authority never held (a foreign or malformed scope) has no such header
 * and keeps the not-found refusal it earned.
 */
async function retainedClosedLifecycle(harnessDir: string, workflowId: string): Promise<{ status: string; revision: number } | undefined> {
  const read = await readExecutionAuthority({ harnessDir });
  const data = read.data;
  const headers = [
    ...("terminalUnregistered" in data ? data.terminalUnregistered ?? [] : []),
    ...("terminalAdoptions" in data ? data.terminalAdoptions ?? [] : []),
  ];
  const header = headers.find((entry) => entry.id === workflowId);
  return header === undefined ? undefined : { status: header.status, revision: header.revision };
}

function executionHarness(context: InvocationContext, override?: string): string | null {
  return resolveProcessHarnessDir(context.cwd, override);
}

/**
 * The retired file close route's inputs stay RECOGNIZED so their use is a named
 * refusal that states the ACTIVE route, not commander's generic unknown-option
 * usage. The help text carries the same statement to `--help`.
 */
const RETIRED_FILE_CLOSE_HELP =
  "retired file-close transport: the terminal timestamp and coordinator envelope belong to the pre-activation route. " +
  "This verb closes through the ACTIVE execution authority; the authority records the terminal timestamp itself.";

/** The one recovery sentence every retired-file-input refusal carries. */
const ACTIVE_CLOSE_RECOVERY =
  "Close through the ACTIVE execution authority: bind the workflow's coordinator (mstar plan bind --workflow <id>), " +
  "then run mstar status workflow-close --workflow <id> --reason <text>. A control root with no ACTIVE authority is created with mstar harness scaffold then mstar store init (or mstar store init --discard-legacy to retire file-era inputs).";

function command<I, O>(definition: CommandDefinition<I, O>): CommandDefinition<I, O> {
  return definition;
}

export function getStatusCommandDefinitions(): readonly CommandDefinition[] {
  const output = commandEnvelopeSchema;
  return [
    command({
      id: "status.validate",
      cli: { path: ["status", "validate"], aliases: [], arguments: [], options: [
        { key: "path", flags: "--path <path>", required: false, help: "retired file-route input: naming a status.json/snapshot path is refused; the ACTIVE authority is read with no path" },
        { key: "harness", flags: "--harness <path>", required: false, help: "read this control root's ACTIVE authority instead of the root discovered from the working directory; a foreign root cannot be reached any other way" },
        // The read reports the caller, so it takes the same identity transport as the write verbs.
        // see packages/cli/src/command-adapter.ts (resolveCliSessionIdentity)
        { key: "sessionId", flags: "--session-id <value>", required: false, context: "sessionId" as const },
      ] },
      input: z.object({ path: z.string().min(1).optional(), harness: z.string().optional() }),
      // `--harness` is a read override, not a required root selector: an unpinned
      // MCP call that omits it must reach `mcp.control-root-unresolved`, while a
      // call that names it reads that store.
      // see packages/cli/src/mcp/register.ts (optionalRoot)
      rootInputs: ["harness"],
      optionalRoot: true,
      output,
      effects: ["read", "validate"],
      description: "Validate the control root's ACTIVE execution authority (the pre-activation status.json / snapshot file route is retired). The output carries the execution CAS tokens a caller records as --expect: the store's root token at data.token, each workflow's token at data.workflows[].token, and each plan's token at data.authority.workflows[].planTokens[<planId>]. Closed lifecycles are published as identity rows only — { id, status, revision } in data.authority.terminalUnregistered[] or data.authority.terminalAdoptions[], never their token, plan rows or session attribution: a CAS-guarded terminal transition (workflow reopen, workflow adopt-terminal, the session recover held-lease release) derives its own expectation when the explicit option is omitted. data.caller answers for the calling session itself: { sessionId, role, workflowId, bound, holder } where bound says the caller's sessionId holds that workflow's coordinator seat and holder repeats that session id; with no session identity every member is null/false.",
      async execute(input, context) {
        const parsed = z.object({ path: z.string().min(1).optional(), harness: z.string().optional() }).safeParse(input);
        if (!parsed.success) return invalid("status.validate", parsed.error);
        if (parsed.data.path !== undefined) {
          return refused(
            "status.validate",
            "status.file-route-retired",
            "status validate reads the ACTIVE execution authority only; the pre-activation status.json / snapshot file route is retired (issue #428). Nothing was read.",
            { path: parsed.data.path },
            "Run mstar status validate with no path to read the control root's ACTIVE execution authority; a control root with no ACTIVE store is created with mstar harness scaffold then mstar store init (or mstar store init --discard-legacy to retire file-era inputs).",
          );
        }
        try {
          const harnessDir = executionHarness(context, parsed.data.harness);
          if (harnessDir === null) return refused("status.validate", "status.harness-not-found", "Harness directory not found", undefined, "Run mstar harness scaffold then mstar store init to create an ACTIVE control root, then rerun mstar status validate.");
          try {
            const authority = await resolveCurrentAuthority({ harnessDir });
            const read = await readExecutionAuthority({ harnessDir });
            const callerSessionId = context.sessionId === undefined || context.sessionId.trim() === "" ? null : context.sessionId;
            const boundWorkflow = callerSessionId === null || !("workflows" in read.data)
              ? undefined
              : read.data.workflows.find((entry) => entry.coordinator?.sessionId === callerSessionId);
            const acquired = callerSessionId === null ? undefined : context.executionIdentity;
            const caller = callerSessionId === null
              ? { sessionId: null, role: null, workflowId: null, bound: false, holder: null }
              : {
                  sessionId: acquired?.sessionId ?? callerSessionId,
                  role: acquired?.role ?? "coordinator",
                  workflowId: acquired?.workflowId ?? boundWorkflow?.state.id ?? null,
                  bound: boundWorkflow !== undefined,
                  holder: boundWorkflow === undefined ? null : callerSessionId,
                };
            // The WHOLE envelope goes through the walker, not only `authority`:
            // an ACTIVE workflow's coordinator session id is a live session id
            // inside the subtree, and a per-key allow-list is what let one
            // through three times before.
            const redacted = redactSessionIds({
              // Terminal headers are identity rows only: their CAS token, plan
              // rows, reason and adoption attribution stay in the store read.
              authority: {
                ...read.data,
                ...("terminalUnregistered" in read.data ? { terminalUnregistered: (read.data.terminalUnregistered ?? []).map(({ id, status, revision }) => ({ id, status, revision })) } : {}),
                ...("terminalAdoptions" in read.data ? { terminalAdoptions: (read.data.terminalAdoptions ?? []).map(({ id, status, revision }) => ({ id, status, revision })) } : {}),
              },
              token: read.token,
              workflows: "workflows" in read.data ? read.data.workflows.map((entry) => ({ id: entry.state.id, token: entry.workflowToken })) : [],
              state: authority.route,
            }) as Record<string, unknown>;
            // see packages/commands/src/session-redaction.ts: the walker rewrites
            // `sessionId` and `holder`, and every `caller` value is the caller's
            // own id, so moving this block inside it would erase the answer.
            return ok("status.validate", { ...redacted, caller });
          } catch (error) {
            const code = engineCode(error, "status.authority-unreadable");
            const cause = messageOf(error);
            const originalDetails =
              error !== null && typeof error === "object" && "details" in error && isDetailsRecord(error.details)
                ? error.details
                : {};
            const engineRecovery = originalDetails.recovery;
            const recovery =
              typeof engineRecovery === "string" && engineRecovery !== "" ? engineRecovery : authorityRecoveryHint(code);
            return refused("status.validate", code || "status.authority-unreadable", `${cause} Self-check recovery: ${recovery}`, {
              ...originalDetails,
              state: "unreadable",
              selfCheck: { couldNotRead: cause, recovery },
            }, "Correct the store or runtime problem named in the self-check recovery, then run mstar status validate.");
          }
        } catch (error) {
          const { code, details, recovery } = engineErrorFacts(error);
          const failureMessage = recovery === undefined ? messageOf(error) : `${messageOf(error)}\nRecovery: ${recovery}`;
          const fallbackRecovery = recovery ?? "Correct the reported store or runtime condition, then run mstar status validate again.";
          return refusalEnvelope({
            command: "status.validate",
            status: "refused",
            code: code ?? "status.validation-failed",
            exitCode: 1,
            message: failureMessage,
            details: details ?? {},
            recovery: fallbackRecovery,
          });
        }
      },
    }),
    /**
     * Lifecycle close runs on the ACTIVE execution authority only: the close is
     * the workflow mutation API's terminal `lifecycle` transition, which
     * resolves the plan-row completion prerequisite, the terminal state and the
     * root unregister as one transaction. The pre-activation file route is
     * retired, so `closeFileWorkflow` and the file-route root/target resolution
     * are gone with it; a control root that holds no ACTIVE authority is refused
     * with the ACTIVE route's own recovery instead of falling back to files.
     */
    command({
      id: "status.workflow-close",
      cli: { path: ["status", "workflow-close"], aliases: [], arguments: [], options: [
        { key: "workflow", flags: "--workflow <id>", required: false },
        { key: "harness", flags: "--harness <path>", required: false },
        { key: "endedAt", flags: "--ended-at <date>", required: false, help: RETIRED_FILE_CLOSE_HELP },
        { key: "session", flags: "--session <path>", required: false, help: RETIRED_FILE_CLOSE_HELP },
        { key: "sessionRef", flags: "--session-ref <wire>", required: false, help: SESSION_REF_SUPPLIES },
        { key: "expect", flags: "--expect <token>", required: false, help: `CAS expectation: ${TOKEN_SUPPLIES.workflow}` },
        { key: "operation", flags: "--operation <id>", required: false },
        { key: "reason", flags: "--reason <text>", required: false },
        { key: "json", flags: "--json", required: false },
        { key: "sessionId", flags: "--session-id <value>", required: false, context: "sessionId" },
      ] },
      input: z.object({
        workflow: z.string().min(1).optional(), harness: z.string().optional(), endedAt: z.string().optional(), session: z.string().optional(),
        sessionRef: z.string().optional(), expect: z.string().optional(), operation: z.string().optional(), reason: z.string().optional(), json: z.boolean().optional(),
      }),
      output,
      effects: ["write"],
      description: "Close a workflow only after engine lifecycle and delivery guards pass.",
      async execute(input, context) {
        const schema = z.object({
          workflow: z.string().min(1).optional(), harness: z.string().optional(), endedAt: z.string().optional(), session: z.string().optional(),
          sessionRef: z.string().optional(), expect: z.string().optional(), operation: z.string().optional(), reason: z.string().optional(), json: z.boolean().optional(),
        });
        const parsed = schema.safeParse(input);
        if (!parsed.success) return invalid("status.workflow-close", parsed.error);
        const workflow = parsed.data.workflow ?? context.executionIdentity?.workflowId;
        if (workflow === undefined) {
          return refusalEnvelope({
            command: "status.workflow-close", status: "usage", code: "command.invalid-input", exitCode: 2,
            message: "workflow selector or acquired workflow identity is required",
          });
        }
        if (workflow === "." || workflow === ".." || workflow.includes("/") || workflow.includes("\\")) {
          return refused("status.workflow-close", "workflow.invalid-id", `invalid workflow id ${JSON.stringify(workflow)}`, undefined, "Rerun mstar status workflow-close with a valid registered workflow id.");
        }
        // The file-close transport is retired, so a caller that supplies one of
        // its inputs is told the cause and the ACTIVE route rather than being
        // answered by a fallback that no longer exists.
        const retiredInput = parsed.data.endedAt === undefined
          ? (parsed.data.session === undefined ? undefined : "--session")
          : "--ended-at";
        if (retiredInput !== undefined) {
          return refusalEnvelope({
            command: "status.workflow-close", status: "usage", code: "command.invalid-input", exitCode: 2,
            message:
              `workflow-close runs on the ACTIVE execution authority only: ${retiredInput} belongs to the retired file close route, ` +
              "and its terminal timestamp is the authority's own. Nothing was written.",
            recovery: ACTIVE_CLOSE_RECOVERY,
          });
        }
        const harnessDir = executionHarness(context, parsed.data.harness);
        if (harnessDir === null) return refused("status.workflow-close", "status.harness-not-found", "Harness directory not found", undefined, "Run mstar harness scaffold then mstar store init to create an ACTIVE control root, then rerun the close.");
        try {
          if (context.sessionId === undefined || context.sessionId.trim() === "") {
            return refused(
              "status.workflow-close",
              "coordination.identity-missing",
              "This close needs an acquired coordinator identity: launch `mstar session run --workflow <id> --role coordinator -- <argv>` for a minted identity, or pass an explicit acquired `--session-id`; a launch does not bind, so first establish the binding with `mstar plan bind --workflow <id>`.",
              undefined,
              "Acquire a coordinator identity for this workflow, then rerun mstar status workflow-close.",
            );
          }
          const acquired = context.executionIdentity;
          if (acquired !== undefined && (acquired.workflowId !== workflow || acquired.role !== "coordinator")) {
            return refused("status.workflow-close", "coordination.identity-mismatch", "acquired caller identity does not address this workflow's coordinator seat", undefined, "Rerun mstar status workflow-close after acquiring the coordinator identity that addresses this workflow.");
          }
          const executionContext = executionContextFor(
            { harnessDir },
            withLeafSeat(
              (acquired ?? { source: context.host === undefined ? "local" : "host", sessionId: context.sessionId, workflowId: workflow, role: "coordinator" }) satisfies ExecutionIdentity,
              context,
            ),
          );
          const ref = parsed.data.sessionRef === undefined ? undefined : decodeExecutionSessionRef(parsed.data.sessionRef);
          if (ref !== undefined && (ref.workflowId !== workflow || ref.role !== "coordinator")) {
            return refused("status.workflow-close", "coordination.identity-mismatch", "sessionRef must address this workflow's coordinator seat", undefined, "Rerun mstar status workflow-close after acquiring the coordinator identity that owns this sessionRef.");
          }
          const receipt = await mutateExecutionWorkflow(executionContext, {
            workflowId: workflow,
            ...(ref === undefined ? {} : { session: ref }),
            ...(parsed.data.expect === undefined ? {} : { expected: parsed.data.expect as ExecutionToken }),
            operationId: parsed.data.operation ?? randomUUID(),
            operation: { kind: "lifecycle", status: "completed", reason: parsed.data.reason ?? "closed through status workflow-close" },
          });
          return ok("status.workflow-close", receipt);
        } catch (error) {
          // A refused close reports the engine's own typed cause verbatim (code,
          // message and `details`), and the recovery names the ACTIVE route: the
          // file route is retired, so a store-less or pre-cutover control root is
          // a routing problem, never a reason to fall back to files.
          // see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
          if (engineErrorFacts(error).code === undefined) return unexpectedThrowFailure("status.workflow-close", error, context);
          const code = engineCode(error, "workflow.close-refused");
          // A re-run of the close against a lifecycle this control root already
          // recorded as `completed` and unregistered is the documented
          // idempotent re-run: the retained terminal header is reported back and
          // nothing is written a second time. An unregistered scope this
          // authority never closed, or one whose recorded outcome is not the
          // requested `completed` (a closed lifecycle is never amended), keeps
          // the engine's own refusal.
          if (code === "coordination.workflow-not-found") {
            const retained = await retainedClosedLifecycle(harnessDir, workflow).catch(() => undefined);
            if (retained !== undefined && retained.status === "completed") {
              return ok("status.workflow-close", {
                workflowId: workflow,
                status: retained.status,
                revision: retained.revision,
                alreadyClosed: true,
                applied: false,
                message: `workflow ${workflow} is already ${retained.status} and unregistered in this authority; nothing to close`,
              });
            }
          }
          const details =
            error !== null && typeof error === "object" && "details" in error && isDetailsRecord(error.details)
              ? error.details
              : undefined;
          const recovery = workflowCloseRecovery(code, details);
          return refused("status.workflow-close", code || "workflow.close-refused", messageOf(error), details, recovery);
        }
      },
    }),
    command({
      id: "status.archive-residuals",
      cli: { path: ["status", "archive-residuals"], aliases: [], arguments: [], options: [] },
      input: z.object({}), output, effects: [], description: "Retired command; refuses without mutation.",
      async execute() {
        return refused(
          "status.archive-residuals",
          "status.verb-retired",
          "status archive-residuals: removed — findings are issues in {HARNESS_DIR}/store.db; close one with `mstar plan issue-close` (plan-scoped) or `mstar issue close|waive|duplicate|supersede` (unscoped) instead",
          undefined,
          "Close the finding with mstar plan issue-close, then list what remains with mstar issue list.",
        );
      },
    }),
    command({
      id: "status.findings-cleanup",
      cli: { path: ["status", "findings-cleanup"], aliases: [], arguments: [{ key: "planId", required: true, variadic: false }], options: [
        { key: "harness", flags: "--harness <path>", required: false },
        { key: "mode", flags: "--mode <mode>", required: false },
      ] },
      input: z.object({ planId: z.string().min(1), harness: z.string().optional(), mode: z.enum(["zero-residual", "allow-residual"]).optional() }),
      output, effects: ["read", "validate"], description: "Enforce the findings-cleanup gate against the issue store.",
      async execute(input, context) {
        const schema = z.object({ planId: z.string().min(1), harness: z.string().optional(), mode: z.enum(["zero-residual", "allow-residual"]).optional() });
        const parsed = schema.safeParse(input);
        if (!parsed.success) return invalid("status.findings-cleanup", parsed.error);
        try {
          const harnessDir = executionHarness(context, parsed.data.harness) ?? context.cwd;
          const gate = await findingsCleanupGate({ harnessDir }, parsed.data.planId, parsed.data.mode ? { mode: parsed.data.mode } : undefined);
          return gate.ok
            ? ok("status.findings-cleanup", { planId: parsed.data.planId, violations: [], collaboration: gate.collaboration })
            : refused(
                "status.findings-cleanup",
                gate.violations[0]?.code ?? "findings.cleanup-refused",
                "Findings cleanup gate failed",
                { violations: gate.violations, collaboration: gate.collaboration },
                "Resolve each reported findings-cleanup violation, then rerun mstar status findings-cleanup <plan-id>.",
              );
        } catch (error) {
          const facts = engineErrorFacts(error);
          // see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
          if (facts.code === undefined) return unexpectedThrowFailure("status.findings-cleanup", error, context);
          return refused(
            "status.findings-cleanup",
            facts.code ?? "findings.cleanup-refused",
            messageOf(error),
            facts.details,
            facts.recovery ?? "Correct the reported findings-cleanup problem, then rerun mstar status findings-cleanup <plan-id>.",
          );
        }
      },
    }),
    command({
      id: "status.tech-debt",
      cli: { path: ["status", "tech-debt"], aliases: [], arguments: [], options: [{ key: "harness", flags: "--harness <path>", required: false }] },
      input: harnessInput, output, effects: ["read"], description: "Read the open issue rollup from the issue store.",
      async execute(input, context) {
        const parsed = harnessInput.safeParse(input);
        if (!parsed.success) return invalid("status.tech-debt", parsed.error);
        try {
          const harnessDir = executionHarness(context, parsed.data.harness) ?? context.cwd;
          const envelope = await withStoreRead({ harnessDir }, queryOpenIssueRollup());
          return ok("status.tech-debt", {
            total_open: envelope.data.totalOpen,
            by_severity: envelope.data.bySeverity,
            by_project: envelope.data.byProject,
            collaboration: envelope.collaboration,
          });
        } catch (error) {
          const facts = engineErrorFacts(error);
          // see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
          if (facts.code === undefined) return unexpectedThrowFailure("status.tech-debt", error, context);
          return refused(
            "status.tech-debt",
            facts.code ?? "issue.store-refused",
            messageOf(error),
            facts.details,
            facts.recovery ?? "Correct the reported issue-store problem, then run mstar status tech-debt.",
          );
        }
      },
    }),
    ...([["backlog-register", "plan issue-add"], ["backlog-close", "plan issue-close"]] as const).map(([verb, replacement]) => command({
      id: `status.${verb}`,
      cli: { path: ["status", verb], aliases: [], arguments: [], options: [] },
      input: z.object({}), output, effects: [], description: "Retired command; refuses without mutation.",
      async execute() {
        return refused(
          `status.${verb}`,
          "status.verb-retired",
          `status ${verb}: removed — project registers are migration history; findings are issues in {HARNESS_DIR}/store.db (capture/close via \`mstar ${replacement}\`, or the unscoped \`mstar issue add|close\`); this verb writes nothing`,
          undefined,
          "Use mstar plan issue-add to capture the finding and mstar plan issue-close to close it.",
        );
      },
    })),
  ];
}

export type StatusCommandId = "status.validate" | "status.workflow-close" | "status.archive-residuals" | "status.findings-cleanup" | "status.tech-debt" | "status.backlog-register" | "status.backlog-close";
