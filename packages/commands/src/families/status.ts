import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { redactSessionIds } from "../session-redaction.js";
import { mutateExecutionWorkflow } from "@mstar-harness/engine/application";
import { resolveCurrentAuthority, resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import type { ExecutionToken, ExecutionIdentity } from "@mstar-harness/engine/kernel";
import { resolveViewRoots } from "@mstar-harness/engine/view";
import { decodeExecutionSessionRef, executionContextFor, inspectVerification, readExecutionAuthority } from "@mstar-harness/engine/workflow";
import { buildPacketCatalog, projectViewBundleSummary } from "../view/decisions.js";
import { z } from "zod";
import { commandEnvelopeSchema } from "../envelope.js";
import { refusalEnvelope } from "../envelope.js";
import { withLeafSeat } from "../identity-supplies.js";
import { engineErrorFacts, unexpectedThrowFailure } from "./family-refusal.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";

function ok<T>(command: string, data: T): CommandEnvelope<T> {
  return { version: 1, command, status: "ok", code: `${command}.ok`, exitCode: 0, data };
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
function authorityRecoveryHint(code: string, retryCommand = "status validate"): string {
  if (code === "store.busy") return `Wait for the competing store writer to finish, then retry \`${retryCommand}\`.`;
  if (code === "store.corrupt") return "The store cannot be read or cannot be verified, and that is the by-design no-hidden-data-loss boundary, not a retryable failure. The boundary is a store that cannot be inventoried: a file no reader can open, or a store that opens but fails its own verification. Preserve the store.db exactly where it is; its bytes are the evidence, and this text is the record. When work must continue, clone the same repository into a fresh directory and continue there: the harness root is fixed at <main worktree>/.mstar, so one checkout holds one process root and a second harness cannot sit beside .mstarc in the same checkout. In the new clone create <new-clone-root>/.mstar, adopt the published collaboration authority with mstar store collaboration adopt --harness <new-clone-root>/.mstar --expect-store <store-id> (adoption precedes init, which never adopts an active authority), then run mstar harness init <new-clone-root> (the scaffold takes the repository root) and mstar store init --harness <new-clone-root>/.mstar; documents are read from Git directly, so no further import runs. Leave the original checkout and its store.db untouched. The rebuilt execution store recovers no original execution history; the preserved bytes stay evidence and later salvage is unverified.";
  if (code === "store.runtime-unsupported") return "Run this command with a runtime that provides native node:sqlite: the published CLI entrypoint needs Node.js >=24.18.0 on PATH, and a retry that does not change the executing runtime reproduces this refusal.";
  if (code === "store.schema-unsupported") return "The store's schema belongs to an execution generation this build cannot upgrade: preserve the file, and when the refusal says the store still holds collaboration rows, publish them with the release that wrote the store and verify that handoff, then initialize a fresh execution store and recover work items from Git and collaboration. Use a newer harness build only when the refusal names this build as older than the store.";
  if (code === "store.schema-drift") return `Use the harness build that owns the applied schema and retry \`${retryCommand}\`.`;
  if (code === "execution.not-active") return `Create the ACTIVE execution authority with \`mstar harness init\` then \`mstar store init\` (use the 5.x bridge in docs/migration-6.0.md to retire file-era inputs first), then retry \`${retryCommand}\`. Execution state is never imported.`;
  return `Restore the store file, schema, or runtime capability indicated by the cause, then retry \`${retryCommand}\`.`;
}

/**
 * The typed details a refusal carries (`error.details`: the field facts and the
 * `recovery` sidecar) are forwarded verbatim, so a command refusal is the same
 * contract as the engine's own — never reduced to its code and message.
 * see docs/specs/architecture/refusal-recovery.md
 */
function isDetailsRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * The one recovery `workflow.close` appends to the engine's own message.
 *
 * Each Git refusal carries its own code, so the code alone selects the repair:
 * `coordination.git-scratch-unavailable` is the delivery-diff scratch write that
 * failed under `TMPDIR` and needs that setting moved, while
 * `coordination.git-unavailable` is a Git read the checkout could not answer and
 * keeps the control-root instruction. Answering either with the other's
 * recovery would tell an operator to repair something that is fine.
 *
 * The delivery proof is the exception: for `PLAN_DELIVERY_MERGE_UNPROVEN` and
 * `PHASE6_DELIVERY_MERGE_UNPROVEN` (an unreadable checkout or unresolved target
 * ref), the recovery directs the operator to restore local Git readability or
 * close `--outcome stopped`; only iteration `PHASE6_DELIVERY_MERGE_UNPROVEN`
 * appends a `delivery-snapshot` instruction when the engine reports that repair
 * branch applies.
 */
export function workflowCloseRecovery(code: string, details: Record<string, unknown> | undefined): string {
  if (details?.code === "PLAN_DELIVERY_MERGE_UNPROVEN") {
    return "Verify the target branch and recorded checkout are readable in Git, then retry the close; if the close cannot be proven locally, record that outcome with mstar workflow close --workflow <workflow-id> --outcome stopped --reason <why>.";
  }
  if (details?.code === "PHASE6_DELIVERY_MERGE_UNPROVEN") {
    // see packages/engine/src/domains/workflow/coordination.ts (snapshotRepairAdmissibility) - each
    // recovery sentence is named only where the engine proved that branch applies.
    const snapshotRepair = details.snapshot_repair_supported === true
      ? " If the accepted close snapshot itself was replaced after acceptance, repair it first with mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --reason <text>, then retry the close."
      : details.snapshot_rewrite_supported === true
        ? " If the delivery line was rewritten after acceptance, recover it first with mstar workflow delivery-snapshot --workflow <workflow-id> --head-ref <ref> --head-sha <sha> --accept-rewritten --reason <text>, then retry the close."
        : "";
    return "Verify the target branch and recorded checkout are readable in Git, then retry the close; if the close cannot be proven locally, record that outcome with mstar workflow close --workflow <workflow-id> --outcome stopped --reason <why>." + snapshotRepair;
  }
  if (code === "execution.not-active" || code === "store.not-initialized" || code === "store.not-active") {
    return "Select the control root that holds the workflow's ACTIVE execution authority, or create one with mstar harness init then mstar store init (use the 5.x bridge in docs/migration-6.0.md to retire file-era inputs first); the file close route is retired and never falls back.";
  }
  if (code === "coordination.git-scratch-unavailable") {
    return "Point TMPDIR at a writable directory so the delivery-diff scratch file can be written, then rerun mstar workflow close.";
  }
  if (code === "coordination.scope-mismatch" || code === "coordination.harness-not-found" || code === "coordination.git-unavailable") {
    return "Select the control root that holds the workflow, then rerun mstar workflow close.";
  }
  if (code === "coordination.invalid-input" || code === "coordination.workflow-not-found" || code === "coordination.plan-not-found") {
    return "Select a workflow and plan this control root's ACTIVE authority holds, then rerun mstar workflow close.";
  }
  return "Correct the reported workflow terminal problem, then rerun mstar workflow close.";
}

/**
 * The retained terminal header this control root recorded for a lifecycle it
 * closed and unregistered: the fact the idempotent close hop reports. An id
 * this authority never held (a foreign or malformed scope) has no such header
 * and keeps the not-found refusal it earned.
 * see packages/cli/test/workflow-close.test.ts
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

/** The one recovery sentence every retired-file-input refusal carries. see packages/commands/test/status.test.ts */
const ACTIVE_CLOSE_RECOVERY =
  "Close through the ACTIVE execution authority: bind the workflow's coordinator (mstar workflow resume --workflow <id>), " +
  "then run mstar workflow close --workflow <id> --reason <text>. A control root with no ACTIVE authority is created with mstar harness init then mstar store init (use the 5.x bridge in docs/migration-6.0.md to retire file-era inputs first).";

function command<I, O>(definition: CommandDefinition<I, O>): CommandDefinition<I, O> {
  return definition;
}

const snapshotInputSchema = z.object({
  harness: z.string().optional(),
  root: z.enum(["notes", "iterations", "evidence"]).optional(),
  pending: z.boolean().default(false),
}).strict();

function isSafePathComponent(value: string): boolean {
  return value.length > 0
    && value !== "."
    && value !== ".."
    && !value.includes("/")
    && !value.includes("\\")
    && !value.includes("\0");
}

function deriveWorkflowVerificationStats(harnessDir: string, workflowId: string): { openMemos: number; attempts: number } {
  if (!isSafePathComponent(workflowId)) return { openMemos: 0, attempts: 0 };
  const wfEvidenceDir = join(harnessDir, "evidence", workflowId);
  if (!existsSync(wfEvidenceDir)) return { openMemos: 0, attempts: 0 };
  const memoIds = new Set<string>();
  let attempts = 0;
  try {
    if (existsSync(join(wfEvidenceDir, "manifest.json")) || existsSync(join(wfEvidenceDir, "steering"))) {
      const rootResult = inspectVerification({ harnessRoot: harnessDir, workflowId });
      for (const memo of rootResult.open_memos) memoIds.add(`root\0${memo}`);
      attempts += rootResult.attempts_count;
    }
  } catch {
    // see packages/commands/test/status.test.ts: isolate workflow-root reads so corrupt root state never drops sibling plan stats.
  }
  let entries;
  try {
    entries = readdirSync(wfEvidenceDir, { withFileTypes: true });
  } catch {
    return { openMemos: memoIds.size, attempts };
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const planId = entry.name;
    if (!isSafePathComponent(planId) || planId === workflowId || planId === "steering" || planId === "packets") continue;
    const planDir = join(wfEvidenceDir, planId);
    if (!existsSync(join(planDir, "manifest.json")) && !existsSync(join(planDir, "steering"))) continue;
    try {
      const planResult = inspectVerification({ harnessRoot: harnessDir, workflowId, planId });
      for (const memo of planResult.open_memos) memoIds.add(`${planId}\0${memo}`);
      attempts += planResult.attempts_count;
    } catch {
      // see packages/commands/test/status.test.ts: isolate each plan subdirectory so one corrupt manifest never drops healthy siblings.
    }
  }
  return { openMemos: memoIds.size, attempts };
}

function stringMeta(meta: unknown, key: string): string | null {
  if (meta === null || typeof meta !== "object" || Array.isArray(meta)) return null;
  const value = (meta as Record<string, unknown>)[key];
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function getStatusCommandDefinitions(): readonly CommandDefinition[] {
  const output = commandEnvelopeSchema;
  return [
    command({
      id: "status.validate",
      cli: { path: ["status", "validate"], arguments: [], options: [
        { key: "harness", flags: "--harness <path>", required: false, help: "read this control root's ACTIVE authority instead of the root discovered from the working directory; a foreign root cannot be reached any other way" },
        // The read reports the caller, so it takes the same identity transport as the write verbs.
        // see packages/cli/src/command-adapter.ts (resolveCliSessionIdentity)
        { key: "sessionId", flags: "--session-id <value>", required: false, context: "sessionId" as const },
      ] },
      input: z.object({ harness: z.string().optional() }),
      // `--harness` is a read override, not a required root selector: an unpinned
      // MCP call that omits it must reach `mcp.control-root-unresolved`, while a
      // call that names it reads that store.
      // see packages/cli/src/mcp/register.ts (optionalRoot)
      rootInputs: ["harness"],
      optionalRoot: true,
      output,
      effects: ["read", "validate"],
      description: "Validate the control root's ACTIVE execution authority (the pre-activation status.json / snapshot file route is retired). The output publishes state and workflow summaries only and never a CAS token: data.authority carries the ACTIVE register with workflow tokens and plan tokens removed, and data.workflows lists { id, type, status } per ACTIVE lifecycle. Closed lifecycles are published as identity rows only \u2014 { id, status, revision } in data.authority.terminalUnregistered[] or data.authority.terminalAdoptions[], never their plan rows or session attribution. data.caller answers for the calling session itself: { sessionId, role, workflowId, bound, holder } where bound says the caller's sessionId holds that workflow's coordinator seat and holder repeats that session id; with no session identity every member is null/false.",
      async execute(input, context) {
        const parsed = z.object({ harness: z.string().optional() }).safeParse(input);
        if (!parsed.success) return invalid("status.validate", parsed.error);
        try {
          const harnessDir = executionHarness(context, parsed.data.harness);
          if (harnessDir === null) return refused("status.validate", "status.harness-not-found", "Harness directory not found", undefined, "Run mstar harness init then mstar store init to create an ACTIVE control root, then rerun mstar status validate.");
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
            // see packages/commands/src/session-redaction.ts
            const redacted = redactSessionIds({
              // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — Tokens are transport-internal: the authority register keeps its
              // workflow summaries and plan rows but never workflowToken or planTokens.
              authority: {
                ...read.data,
                ...("workflows" in read.data
                  ? {
                      workflows: read.data.workflows.map(({ workflowToken: _workflowToken, planTokens: _planTokens, ...entry }) => entry),
                    }
                  : {}),
                // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md — Terminal headers are identity rows only: their CAS token, plan
                // rows, reason and adoption attribution stay in the store read.
                ...("terminalUnregistered" in read.data ? { terminalUnregistered: (read.data.terminalUnregistered ?? []).map(({ id, status, revision }) => ({ id, status, revision })) } : {}),
                ...("terminalAdoptions" in read.data ? { terminalAdoptions: (read.data.terminalAdoptions ?? []).map(({ id, status, revision }) => ({ id, status, revision })) } : {}),
              },
              workflows: "workflows" in read.data ? read.data.workflows.map((entry) => ({ id: entry.state.id, type: entry.state.type, status: entry.state.status })) : [],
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
          const { code, details } = engineErrorFacts(error);
          const fallbackRecovery = "Correct the reported store or runtime condition, then run mstar status validate.";
          return refusalEnvelope({
            command: "status.validate",
            status: "refused",
            code: code ?? "status.validation-failed",
            exitCode: 1,
            message: messageOf(error),
            details: details ?? {},
            recovery: fallbackRecovery,
          });
        }
      },
    }),
    command({
      id: "status.snapshot",
      cli: {
        path: ["status", "snapshot"],
        arguments: [],
        options: [
          { key: "harness", flags: "--harness <path>", required: false, help: "Read this control root instead of the root discovered from the working directory." },
          { key: "root", flags: "--root <root>", required: false, help: "Filter review bundles and pending decisions to one view root: notes, iterations, or evidence." },
          { key: "pending", flags: "--pending", required: false, defaultValue: false, help: "Filter review.bundles to bundles with pending owner decisions; defaults to false." },
        ],
      },
      input: snapshotInputSchema,
      rootInputs: ["harness"],
      optionalRoot: true,
      output,
      effects: ["read"],
      description: "Read-only control-plane snapshot combining bounded active execution workflows (gracefully degrading when store.db is unavailable) with store-free review bundles and pending owner decisions.",
      async execute(input, context) {
        const parsed = snapshotInputSchema.safeParse(input);
        if (!parsed.success) return invalid("status.snapshot", parsed.error);
        let harnessDir: string | null;
        try {
          harnessDir = executionHarness(context, parsed.data.harness);
        } catch (error) {
          const { code, details } = engineErrorFacts(error);
          return refusalEnvelope({
            command: "status.snapshot",
            status: "refused",
            code: code ?? "status.snapshot-failed",
            exitCode: 1,
            message: messageOf(error),
            details: details ?? {},
            recovery: "Correct the reported harness path or control-root condition, then run mstar status snapshot.",
          });
        }
        if (harnessDir === null || !existsSync(harnessDir) || !statSync(harnessDir).isDirectory()) {
          return refused(
            "status.snapshot",
            "status.harness-not-found",
            "Harness directory not found",
            undefined,
            "Run mstar harness init to create a control root, then rerun mstar status snapshot.",
          );
        }
        let execution: Record<string, unknown>;
        try {
          const authority = await resolveCurrentAuthority({ harnessDir });
          const read = await readExecutionAuthority({ harnessDir });
          const rawWorkflows = "workflows" in read.data ? read.data.workflows : [];
          const workflows = rawWorkflows.map((entry) => {
            const plans = entry.plans.map((planView) => {
              const id = typeof planView.plan.id === "string" ? planView.plan.id : null;
              const title = typeof planView.plan.title === "string" ? planView.plan.title : null;
              const status = typeof planView.plan.status === "string" ? planView.plan.status : null;
              const worktreePath = stringMeta(planView.plan.metadata, "worktree_path");
              const workingBranch = stringMeta(planView.plan.metadata, "working_branch");
              const rawProgress = planView.coordination?.progress;
              const progress = rawProgress
                ? { status: rawProgress.status, summary: rawProgress.summary }
                : null;
              return { id, title, status, worktreePath, workingBranch, progress };
            });
            const branch = entry.state.branch
              ? {
                  ...(entry.state.branch.base ? { base: entry.state.branch.base } : {}),
                  ...(entry.state.branch.work ? { work: entry.state.branch.work } : {}),
                  ...(entry.state.branch.target ? { target: entry.state.branch.target } : {}),
                }
              : null;
            return {
              id: entry.state.id,
              type: entry.state.type,
              status: entry.state.status,
              phase: entry.state.phase ?? null,
              deliveryKind: entry.state.delivery_kind ?? null,
              branch,
              plans,
              derived: deriveWorkflowVerificationStats(harnessDir, entry.state.id),
            };
          });
          execution = {
            available: true,
            state: authority.route,
            updatedAt: "root" in read.data ? read.data.root.updated_at : null,
            workflows,
          };
        } catch (error) {
          const code = engineCode(error, "status.authority-unreadable");
          const cause = messageOf(error);
          const originalDetails =
            error !== null && typeof error === "object" && "details" in error && isDetailsRecord(error.details)
              ? error.details
              : {};
          const engineRecovery = originalDetails.recovery;
          const recovery =
            typeof engineRecovery === "string" && engineRecovery !== "" ? engineRecovery : authorityRecoveryHint(code, "status snapshot");
          execution = { available: false, code, reason: cause, recovery };
        }
        const roots = resolveViewRoots(harnessDir);
        const catalog = buildPacketCatalog(roots, randomBytes(32).toString("hex"));
        const rootPackets = catalog.packets.filter(
          (packet) => parsed.data.root === undefined || packet.root === parsed.data.root,
        );
        const allowedBundleIds = new Set(rootPackets.map((packet) => packet.bundleId));
        const bundles = rootPackets
          .filter((packet) => !parsed.data.pending || packet.pendingCount > 0)
          .map(projectViewBundleSummary);
        const pendingDecisions = catalog.decisions.filter((decision) => allowedBundleIds.has(decision.bundleId));
        return ok("status.snapshot", redactSessionIds({ execution, review: { bundles, pendingDecisions } }));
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
     * see docs/specs/architecture/object-first-command-surface.md
     */
  ];
}

/** see packages/commands/src/families/execution-entries.ts (workflow close) -- the terminal close seam, kept internal after workflow.close retired. */
export async function executeStatusWorkflowClose(input: unknown, context: InvocationContext): Promise<CommandEnvelope> {
        const schema = z.object({
          workflow: z.string().min(1).optional(), harness: z.string().optional(), endedAt: z.string().optional(), session: z.string().optional(),
          sessionRef: z.string().optional(), expect: z.string().optional(), operation: z.string().optional(), reason: z.string().optional(), json: z.boolean().optional(),
        });
        const parsed = schema.safeParse(input);
        if (!parsed.success) return invalid("workflow.close", parsed.error);
        const workflow = parsed.data.workflow ?? context.executionIdentity?.workflowId;
        if (workflow === undefined) {
          return refusalEnvelope({
            command: "workflow.close", status: "usage", code: "command.invalid-input", exitCode: 2,
            message: "workflow selector or acquired workflow identity is required",
          });
        }
        if (workflow === "." || workflow === ".." || workflow.includes("/") || workflow.includes("\\")) {
          return refused("workflow.close", "workflow.invalid-id", `invalid workflow id ${JSON.stringify(workflow)}`, undefined, "Rerun mstar workflow close with a valid registered workflow id.");
        }
        // The file-close transport is retired, so a caller that supplies one of
        // its inputs is told the cause and the ACTIVE route rather than being
        // answered by a fallback that no longer exists.
        // see docs/adr/implemented/architecture/2026-12-10-object-first-command-surface.md
        const retiredInput = parsed.data.endedAt === undefined
          ? (parsed.data.session === undefined ? undefined : "--session")
          : "--ended-at";
        if (retiredInput !== undefined) {
          return refusalEnvelope({
            command: "workflow.close", status: "usage", code: "command.invalid-input", exitCode: 2,
            message:
              `workflow-close runs on the ACTIVE execution authority only: ${retiredInput} belongs to the retired file close route, ` +
              "and its terminal timestamp is the authority's own. Nothing was written.",
            recovery: ACTIVE_CLOSE_RECOVERY,
          });
        }
        const harnessDir = executionHarness(context, parsed.data.harness);
        if (harnessDir === null) return refused("workflow.close", "status.harness-not-found", "Harness directory not found", undefined, "Run mstar harness init then mstar store init to create an ACTIVE control root, then rerun the close.");
        try {
          if (context.sessionId === undefined || context.sessionId.trim() === "") {
            return refused(
              "workflow.close",
              "coordination.identity-missing",
              "This close needs an acquired coordinator identity: launch `mstar session run --workflow <id> -- <argv>` for a minted identity, or pass an explicit acquired `--session-id`; a launch does not bind, so first establish the binding with `mstar workflow resume --workflow <id>`.",
              undefined,
              "Acquire a coordinator identity for this workflow, then rerun mstar workflow close.",
            );
          }
          const acquired = context.executionIdentity;
          if (acquired !== undefined && (acquired.workflowId !== workflow || acquired.role !== "coordinator")) {
            return refused("workflow.close", "coordination.identity-mismatch", "acquired caller identity does not address this workflow's coordinator seat", undefined, "Rerun mstar workflow close after acquiring the coordinator identity that addresses this workflow.");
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
            return refused("workflow.close", "coordination.identity-mismatch", "sessionRef must address this workflow's coordinator seat", undefined, "Rerun mstar workflow close after acquiring the coordinator identity that owns this sessionRef.");
          }
          const receipt = await mutateExecutionWorkflow(executionContext, {
            workflowId: workflow,
            ...(ref === undefined ? {} : { session: ref }),
            ...(parsed.data.expect === undefined ? {} : { expected: parsed.data.expect as ExecutionToken }),
            operationId: parsed.data.operation ?? randomUUID(),
            operation: { kind: "lifecycle", status: "completed", reason: parsed.data.reason ?? "closed through workflow close" },
          });
          return ok("workflow.close", receipt);
        } catch (error) {
          // A refused close reports the engine's own typed cause verbatim (code,
          // message and `details`), and the recovery names the ACTIVE route: the
          // file route is retired, so a store-less or pre-cutover control root is
          // a routing problem, never a reason to fall back to files.
          // see packages/commands/src/families/family-refusal.ts (unexpectedThrowFailure)
          if (engineErrorFacts(error).code === undefined) return unexpectedThrowFailure("workflow.close", error, context);
          const code = engineCode(error, "workflow.close-refused");
          // A re-run of the close against a lifecycle this control root already
          // recorded as `completed` and unregistered is the documented
          // idempotent re-run: the retained terminal header is reported back and
          // nothing is written a second time. An unregistered scope this
          // authority never closed, or one whose recorded outcome is not the
          // requested `completed` (a closed lifecycle is never amended), keeps
          // the engine's own refusal.
          // see packages/cli/test/workflow-close.test.ts
          if (code === "coordination.workflow-not-found") {
            const retained = await retainedClosedLifecycle(harnessDir, workflow).catch(() => undefined);
            if (retained !== undefined && retained.status === "completed") {
              return ok("workflow.close", {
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
          return refused("workflow.close", code || "workflow.close-refused", messageOf(error), details, recovery);
        }
}
