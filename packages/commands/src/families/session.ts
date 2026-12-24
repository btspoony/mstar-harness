import { readFileSync } from "node:fs";
import { constants } from "node:os";
import { dirname, isAbsolute } from "node:path";
import { z } from "zod";
import { recoverExecutionCoordinator } from "@mstar-harness/engine/application";
import { resolveProcessHarnessDir, serializeExecutionValue, redactSecrets } from "@mstar-harness/engine/kernel";
import type { ActivationAttestation, ExecutionIdentity, ExecutionSessionRef } from "@mstar-harness/engine/kernel";
import { RUN_ORIGIN_ENV, executionContextFor, mintRunOrigin, readExecutionState, readRunOrigin } from "@mstar-harness/engine/workflow";
import type { RunOrigin } from "@mstar-harness/engine/workflow";
import { refusalEnvelope, type RefusalDiagnostic } from "../envelope.js";
import { withLeafSeat } from "../identity-supplies.js";
import { commandEnvelopeSchema } from "../envelope.js";
import { decodeInputDiagnostics } from "../input-diagnostics.js";
import { engineErrorFacts, unexpectedThrowFailure } from "./family-refusal.js";
import { bindArgv, recoverArgv, withNavigation, type NavigationOutcome, type NavigationScope, type TerminalReason } from "./navigation.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";

const command = <I, O>(definition: CommandDefinition<I, O>): CommandDefinition<I, O> => definition;
function ok<T>(id: string, data: T): CommandEnvelope<T> {
  return { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data };
}
function engineRefusal(id: string, error: unknown, harness?: string): CommandEnvelope<never> {
  const { code, details } = engineErrorFacts(error);
  const message = error instanceof Error ? error.message : String(error);
  const fallbackRecovery = id === "session.run"
    ? "Correct the reported executable or working directory, then rerun mstar session run --workflow <workflow-id> -- <argv>."
    : "Correct the workflow or recovery inputs, then rerun mstar workflow resume --workflow <workflow-id> --recover --prior-session <stopped-session> --reason <text> --operation <id> --session-id <new-session-id>.";
  // A recovery refused because a DIFFERENT session holds the workflow continues at
  // that holder's own audited recovery; this call never reaches it.
  // see packages/engine/src/application/execution-workflow.ts (recoverExecutionCoordinator)
  const holder = typeof details?.holder === "string" && details.holder !== "" ? details.holder : undefined;
  const workflowId = typeof details?.workflow_id === "string" && details.workflow_id !== "" ? details.workflow_id : undefined;
  // The stop/reload proof is the operator's: naming the document keeps this
  // continuation from letting the engine generate one. The retry restates the
  // root this call resolved, so it reaches the same authority from any cwd.
  // see packages/engine/src/application/execution-workflow.ts (recoverExecutionCoordinator)
  const recoverTarget = id === "workflow.resume" && holder !== undefined && workflowId !== undefined
    ? { workflowId, holder }
    : undefined;
  // A recovery replaces an observed-dead holder: the stop and the operator's
  // authorization are callers' preconditions, not facts this route can produce,
  // and the named attestation file is where that authorization is recorded.
  // see packages/engine/src/application/execution-workflow.ts (recoverExecutionCoordinator)
  const gate = recoverTarget === undefined
    ? ""
    : "Precondition: the prior holder must already be stopped or reloaded, and the recovery must run under explicit operator authorization recorded in the --attestation document you supply \u2014 the engine validates that document and never generates the stop proof for you. ";
  return refusalEnvelope({
    command: id, status: "refused", code: code ?? `${id}.refused`, exitCode: 1, message,
    details: details ?? {},
    recovery: gate + fallbackRecovery,
    ...(recoverTarget === undefined ? {} : {
      next: [["mstar", "workflow", "resume", "--workflow", recoverTarget.workflowId, "--recover",
        "--prior-session", recoverTarget.holder, "--reason", "<text>", "--operation", "<id>",
        "--attestation", "<absolute-attestation.json>",
        ...(harness === undefined ? [] : ["--harness", harness])]],
    }),
  });
}

class RecoveryInputError extends Error {
  constructor(readonly code: string, readonly status: "usage" | "refused", message: string) {
    super(message);
    this.name = "RecoveryInputError";
  }
}

/**
 * The exit code an effect rejection already admitted for the child it could not
 * produce (a missing executable is the shell's own 127), or `undefined` for a
 * launcher-side failure that carries no child outcome.
 * see packages/commands/test/session-workflow.test.ts
 */
function admittedChildExit(error: unknown): number | undefined {
  if (error === null || typeof error !== "object" || !("exitCode" in error)) return undefined;
  const value: unknown = error.exitCode;
  return typeof value === "number" && Number.isInteger(value) && value >= 0 ? value : undefined;
}

function requiredFact(path: string): RefusalDiagnostic {
  return {
    path,
    code: "required",
    message: path === "sessionId" ? "active recovery requires the main conversation session identity" : `${path} is required`,
  };
}

const RECOVER_ALTERNATIVE_EXPECTED = "exactly one of priorSession | unowned=true";

/** The parser's reported position, kept only when the runtime actually gives one. see packages/commands/test/session-workflow.test.ts */
function parserLocation(message: string): string | undefined {
  const position = message.match(/\bposition\s+(\d+)\b/i)?.[1];
  if (position !== undefined) return `position ${position}`;
  const lineColumn = message.match(/\bline\s+(\d+)\s+column\s+(\d+)\b/i);
  return lineColumn === null ? undefined : `line ${lineColumn[1]} column ${lineColumn[2]}`;
}

/**
 * The parser fact one malformed attestation refusal carries: the runtime's own
 * grammatical cause and, only when it reports one, its position — never the
 * offending source bytes.
 *
 * The safe discriminator is the operand's DIAGNOSTIC ROLE, not its quote style:
 * an operand named by an "Unexpected …" or "Unrecognized …" clause is the
 * SUBMITTED SOURCE token the parser tripped over — Node's
 * `Unexpected token 'F', "…" is not valid JSON` quotes the offending character,
 * Bun's `Unexpected identifier "<token>"` quotes the offending token, and Bun's
 * `Unrecognized token '@'` quotes the offending character too — so it is removed
 * whichever quote style carries it. An operand named by an "Expected …" clause,
 * or a delimiter the message merely mentions, is grammar the PARSER authored
 * (`','`, `'}'`, `')'`) and is preserved. Node's trailing document excerpt and
 * any other double-quoted echo are removed too. The reported position/location
 * is published separately and kept only when this runtime supplies it.
 * see packages/commands/test/session-workflow.test.ts
 */
function attestationParserCause(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const location = parserLocation(message);
  const cause = message
    .replace(/^JSON Parse error:\s*/i, "")
    .replace(/^JSON parse error:\s*/i, "")
    .replace(/^SyntaxError:\s*/i, "")
    // Node's document excerpt tail: greedy, because the excerpt itself contains
    // quotes and a truncated trailing ellipsis.
    // see packages/commands/test/session-workflow.test.ts
    .replace(/,?\s*"[\s\S]*"\s*\.{0,3}\s*is not valid JSON\s*$/i, "")
    .replace(/,?\s*\.{0,3}\s*is not valid JSON\s*$/i, "")
    // By role: the operand an "Unexpected …" / "Unrecognized …" clause names is
    // the submitted source token — Node's `Unexpected token 'F'`, Bun's
    // `Unexpected identifier "<token>"` and Bun's `Unrecognized token '@'` — so
    // it goes whatever the quote style, while the category words that classify
    // the failure survive.
    // see packages/commands/test/session-workflow.test.ts
    .replace(/((?:Unexpected|Unrecognized|Unrecognised)\s+(?:token|identifier|number|string|character|end of input)\s+)(?:'[^']*'|"[^"]*")/gi, "$1")
    .replace(/\s*"[^"]*"/g, "")
    .replace(/\s+in JSON at position \d+(?:\s*\(line \d+ column \d+\))?/gi, "")
    .replace(/\s+at position \d+(?:\s*\(line \d+ column \d+\))?/gi, "")
    .replace(/\s*\(line \d+ column \d+\)/gi, "")
    .replace(/\s+/g, " ")
    .replace(/[\s,:;]+$/, "")
    .trim();
  const scrubbed = redactSecrets(cause).text;
  // `syntax error` is only the last resort for a message that carried no usable
  // parser fact at all — never a mask over grammar that was already preserved
  // above, which is why any runtime message with real content yields a
  // non-empty cause here.
  // see packages/commands/test/session-workflow.test.ts
  const fact = scrubbed !== "" ? scrubbed : "syntax error";
  return location === undefined ? fact : `${fact} (${location})`;
}

type RecoverInputs = Readonly<{
  workflow: string;
  priorSessionId: string | null;
  reason: string;
  attestationPath?: string;
  expect?: string;
  operation: string;
  sessionId: string;
  harness: string | undefined;
}>;

const recoverInput = z.object({ workflow: z.string().min(1), priorSession: z.string().min(1).optional(), unowned: z.boolean().optional(), reason: z.string().min(1).optional(), attestation: z.string().min(1).optional(), expect: z.string().min(1).optional(), operation: z.string().min(1).optional(), harness: z.string().optional() });

function resolveRecoverInputs(
  data: z.infer<typeof recoverInput>,
  sessionId: string | undefined,
): { ok: true; inputs: RecoverInputs } | { ok: false; diagnostics: RefusalDiagnostic[] } {
  const { workflow, priorSession, unowned, reason, attestation, expect, operation, harness } = data;
  const sourceCount = Number(priorSession !== undefined) + Number(unowned === true);
  // `--attestation` is an optional explicit override: when omitted the engine
  // generates the recovery document from the recovery's own recorded facts, so
  // it is never a missing field. The one caller mistake this gate refuses
  // itself is naming the caller as its own prior holder — the generated stop
  // list and the replacement identity would otherwise be the same session,
  // and the two engine rules (stop evidence vs a current replacement) are
  // contradictory for that input.
  // see packages/engine/src/application/execution-workflow.ts
  const diagnostics: RefusalDiagnostic[] = [
    ...(priorSession !== undefined && priorSession === sessionId
      ? [{
          path: "priorSession",
          code: "invalid-value",
          message: "the caller names itself as the prior holder; a recovery replaces a different recorded session",
          expected: "the recorded other session, or resume through the existing binding with `mstar session run`",
          received: "priorSession equals the caller identity",
        } satisfies RefusalDiagnostic]
      : []),
    ...(reason === undefined ? [requiredFact("reason")] : []),
    ...(operation === undefined ? [requiredFact("operation")] : []),
    ...(sessionId === undefined || sessionId.trim() === "" ? [requiredFact("sessionId")] : []),
    ...(sourceCount === 1 ? [] : [{
      path: "priorSession|unowned=true",
      code: "alternative-required",
      message: `${RECOVER_ALTERNATIVE_EXPECTED}; received ${sourceCount === 0 ? "none" : "priorSession | unowned=true"}`,
      expected: RECOVER_ALTERNATIVE_EXPECTED,
      received: sourceCount === 0 ? "none" : "priorSession | unowned=true",
    }]),
  ];
  if (
    diagnostics.length > 0 ||
    reason === undefined || operation === undefined ||
    sessionId === undefined
  ) {
    return { ok: false, diagnostics };
  }
  return {
    ok: true,
    inputs: { workflow, priorSessionId: priorSession === undefined ? null : priorSession, reason, attestationPath: attestation, expect, operation, sessionId, harness },
  };
}

/**
 * The operator stop attestation read at this route's FILE consumer boundary.
 * Each failure keeps its own specific fact instead of collapsing into one
 * generic cause: a relative value is a usage refusal (caller input, never a
 * read against the process cwd); an unreadable document keeps its real POSIX
 * code and message; a malformed one names the parser failure. The engine still
 * owns the document's SHAPE, so a readable but invalid attestation remains the
 * engine's own typed refusal.
 * see packages/commands/test/session-workflow.test.ts
 */
function readAttestationDocument(pathValue: string): ActivationAttestation {
  if (!isAbsolute(pathValue)) {
    throw new RecoveryInputError("command.invalid-input", "usage", `--attestation must be an absolute path - got ${JSON.stringify(pathValue)}`);
  }
  let text: string;
  try {
    text = readFileSync(pathValue, "utf8");
  } catch (error) {
    const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code
      : "session.recover.attestation-unreadable";
    throw new RecoveryInputError(code, "refused", error instanceof Error ? error.message : String(error));
  }
  try {
    return JSON.parse(text) as ActivationAttestation;
  } catch (error) {
    throw new RecoveryInputError("session.recover.attestation-malformed", "refused", `--attestation is not valid JSON: ${attestationParserCause(error)}`);
  }
}

/** The states a launch can observe instead of the workflow's live coordinator. see packages/commands/test/session-workflow.test.ts */
type BindingState =
  | "no-store"
  | "unregistered"
  | "ownerless"
  | "stale-epoch"
  | "foreign-holder"
  | "paused"
  | "completed"
  | "failed"
  | "stopped";

function sessionScope(context: InvocationContext, harness?: string): NavigationScope {
  return {
    cwd: context.cwd,
    sessionId: context.sessionId,
    sessionIdSource: context.sessionIdSource,
    ...(harness === undefined ? {} : { harness }),
  };
}

function terminalOutcome(reason: TerminalReason, detail: string): NavigationOutcome {
  return { terminal: { reason, detail } };
}

function unboundNext(state: BindingState, workflow: string, holder: string | undefined): NavigationOutcome {
  if (state === "ownerless") return { next: [bindArgv(workflow)] };
  if (state === "stale-epoch" || state === "foreign-holder") {
    return { next: [recoverArgv(workflow, holder ?? "<holder-session-id>")] };
  }
  if (state === "paused" || state === "failed" || state === "stopped") {
    return { next: [["mstar", "workflow", "resume", "--workflow", workflow, "--reason", "<text>"]] };
  }
  if (state === "completed") {
    return { next: [["mstar", "workflow", "cleanup", "--workflow", workflow, "--reason", "<text>"]] };
  }
  return { next: [["mstar", "plan", "run", "--plan-file", "<absolute-plan.md>"]] };
}

function unboundRecovery(state: BindingState, workflow: string): string {
  // Every branch is a return: the recovery proof follows the arms of a helper, and a
  // switch without a default can fall out in that proof even when the union is closed.
  // see scripts/lint-refusal-quality.ts (stringHelperReturns)
  if (state === "ownerless") {
    return `Bind a coordinator first: run mstar workflow resume --workflow ${workflow} as the workflow's creator or through ownerless adoption, then retry mstar session run --workflow ${workflow} <argv>.`;
  }
  if (state === "stale-epoch") {
    return `This workflow's coordinator row belongs to an earlier store epoch, so it no longer authorizes a launch. Under explicit operator authorization run mstar workflow resume --workflow ${workflow} --recover --prior-session <stopped-session> --reason <text> --operation <id> --attestation <absolute-attestation.json> to rebind the coordinator at the current epoch, then launch under the recovered identity.`;
  }
  if (state === "foreign-holder") {
    return `A foreign or still-live coordinator holds this workflow. Under explicit operator authorization run mstar workflow resume --workflow ${workflow} --recover --prior-session <stopped-session> --reason <text> --operation <id> --attestation <absolute-attestation.json> --session-id <new-session-id>, then launch under the recovered identity; workflow resume never replaces a live holder.`;
  }
  if (state === "paused") {
    return `Resume the lifecycle first with mstar workflow resume --workflow ${workflow} --reason <text>, then retry mstar session run --workflow ${workflow} <argv>.`;
  }
  if (state === "stopped" || state === "failed") {
    return `Reopen the lifecycle first with mstar workflow resume --workflow ${workflow} --reason <text>, then retry mstar session run --workflow ${workflow} <argv>.`;
  }
  if (state === "completed") {
    return "A completed lifecycle is never reopened or rebound; register a new lifecycle id for further work.";
  }
  return "Register the workflow first with mstar plan run --plan-file <absolute-plan.md> under the operator's own identity (the creator binds first; an ownerless workflow adopts), or supply --harness naming the control harness that holds it.";
}

export function getSessionCommandDefinitions(): readonly CommandDefinition[] {
  const runInput = z.object({ workflow: z.string().min(1), argv: z.array(z.string()).optional(), harness: z.string().optional() });
  return [
    command({
      id: "session.run",
      cli: { path: ["session", "run"], arguments: [{ key: "argv", required: true, variadic: true }], options: [
        { key: "workflow", flags: "--workflow <id>", required: true },
        { key: "harness", flags: "--harness <path>", required: false },
        { key: "sessionId", flags: "--session-id <value>", required: false, context: "sessionId" },
      ] },
      input: runInput, output: commandEnvelopeSchema, effects: ["process"],
      requirements: [
        ...(["workflow", "argv"] as const).flatMap((name) => [
          { name, ownership: "caller" as const, route: "cli" as const, required: true },
          { name, ownership: "caller" as const, route: "mcp" as const, required: true },
        ]),
        ...(["cli", "mcp"] as const).map((route) => ({
          name: "sessionId", ownership: "caller" as const, route, required: true,
          constraint: "the operator's acquired session identity; it must be the running lifecycle's live coordinator and is never minted or derived",
        })),
      ],
      description: "Launch argv under the workflow's live coordinator binding: resolve the claimed session id from --session-id or the inherited identity channel, verify it against the active execution authority, and refuse `session.run-unbound` with the recovery that matches the observed state (ownerless or paused -> workflow resume; foreign/live holder -> workflow resume --prior-session; failed/stopped -> workflow resume --reason; completed -> workflow close or cleanup; unregistered -> plan run). The launch writes no session row or lease, and the child carries the verified identity in MSTAR_EXECUTION_IDENTITY.",
      async execute(raw, context) {
        // see packages/commands/src/families/iteration.ts — the shell leaf marker is
        // fail-closed before the spawn effect, exactly as the MCP/dsh seat gates are.
        if (context.leafSeat === true) {
          return withNavigation(refusalEnvelope({
            command: "session.run", status: "refused", code: "session.run.leaf-seat", exitCode: 1,
            message: "known leaf sessions cannot hold a workflow coordinator seat; session.run is coordinator-only",
            details: { leafSeat: true },
            recovery: "Run mstar session run --workflow <id> -- <argv> from the non-leaf coordinating session.",
          }), terminalOutcome("external-action-required", "run session.run from a non-leaf coordinating session"), sessionScope(context));
        }
        const { workflow, argv = [], harness } = raw as z.infer<typeof runInput>;
        const scope = sessionScope(context, harness);
        if (argv.length === 0 || argv[0]!.trim() === "") {
          return withNavigation(
            refusalEnvelope({ command: "session.run", status: "usage", code: "command.invalid-input", exitCode: 2, message: "session run requires --workflow and a child argv" }),
            terminalOutcome("usage-correction", "supply --workflow and a non-empty child argv"),
            scope,
          );
        }
        const claimedId = context.sessionId?.trim() ?? "";
        if (claimedId === "") {
          return withNavigation(refusalEnvelope({
            command: "session.run", status: "usage", code: "command.invalid-input", exitCode: 2,
            message: "session run requires the operator's session identity",
            diagnostics: [{
              path: "sessionId", code: "required",
              message: "session run verifies the operator's session identity; supply --session-id or launch from a session whose identity channel is set",
            }],
          }), terminalOutcome("usage-correction", "supply the operator's acquired session identity"), scope);
        }
        const root = resolveProcessHarnessDir(context.cwd, harness);
        let observed: BindingState | null = null;
        let observedHolder: string | undefined;
        let coordinator: ExecutionSessionRef | null = null;
        // The inherited launch identity declares the one workflow it may address:
        // a child launched for another lifecycle never becomes this one's
        // coordinator just because it holds a live session id.
        // see packages/commands/test/session-workflow.test.ts
        const declaredWorkflow = context.executionIdentity?.workflowId;
        if (declaredWorkflow !== undefined && declaredWorkflow !== workflow) {
          return withNavigation(refusalEnvelope({
            command: "session.run", status: "usage", code: "command.invalid-input", exitCode: 2,
            message: `session.run cannot launch workflow "${workflow}" from an identity launched for workflow "${declaredWorkflow}".`,
            details: { workflowId: workflow, declaredWorkflowId: declaredWorkflow },
            recovery: "Launch under the workflow the inherited identity declares, or rerun mstar session run --workflow <workflow-id> <command>.",
          }), terminalOutcome("usage-correction", "name the workflow the inherited identity declares"), scope);
        }
        if (root === null) {
          observed = "unregistered";
        } else {
          try {
            const read = await readExecutionState({ harnessDir: root });
            const graph = read.data;
            const held = graph.workflows.find(({ state }) => state.id === workflow);
            if (held === undefined) {
              // An adopted close leaves ACTIVE membership exactly like a local
              // close; both collections publish the recorded terminal status,
              // and only a genuinely absent id is unregistered.
              // see packages/commands/test/session-workflow.test.ts
              const terminal = graph.terminalUnregistered?.find((entry) => entry.id === workflow)
                ?? graph.terminalAdoptions?.find((entry) => entry.id === workflow);
              observed = terminal === undefined ? "unregistered" : terminal.status;
            } else if (held.state.status !== "running") {
              observed = held.state.status;
            } else if (held.coordinator === null) {
              observed = "ownerless";
            } else if (held.coordinator.epoch !== read.epoch) {
              // The read publishes active session rows without an epoch filter,
              // so a row left at an earlier authority generation is visible but
              // authorizes nothing: only the current epoch's binding launches.
              // see docs/specs/architecture/store-authority.md
              observed = "stale-epoch";
              observedHolder = held.coordinator.sessionId;
            } else if (held.coordinator.sessionId !== claimedId) {
              observed = "foreign-holder";
              observedHolder = held.coordinator.sessionId;
            } else {
              coordinator = held.coordinator;
            }
          } catch (error) {
            if (engineErrorFacts(error).code !== "store.not-initialized") {
              return engineErrorFacts(error).code === undefined
                ? unexpectedThrowFailure("session.run", error, context)
                : withNavigation(
                  engineRefusal("session.run", error),
                  terminalOutcome("caller-decides", "correct the reported session condition, then rerun session run"),
                  scope,
                );
            }
            observed = "no-store";
          }
        }
        if (coordinator === null) {
          const state = observed ?? "unregistered";
          return withNavigation(refusalEnvelope({
            command: "session.run", status: "refused", code: "session.run-unbound", exitCode: 1,
            message: `session.run cannot launch workflow "${workflow}" under session "${claimedId}": that identity is not the running lifecycle's live coordinator (${state}).`,
            details: { workflowId: workflow, claimedSessionId: claimedId, state },
            recovery: unboundRecovery(state, workflow),
          }), unboundNext(state, workflow, observedHolder), scope);
        }
        // The verified binding is the whole launch fact: the child receives the
        // identity the store already holds, and this route writes no session row,
        // lease or minted substitute.
        // see packages/commands/test/session-workflow.test.ts
        const identity = withLeafSeat(
          {
            source: context.host === undefined ? "local" : "host",
            sessionId: claimedId, workflowId: workflow, role: "coordinator",
          } satisfies ExecutionIdentity,
          context,
        );
        const binding = { verified: true as const, coordinator };
        try {
          // see packages/engine/src/domains/workflow/run-outcome.ts (RUN_ORIGIN_ENV) — the lead owns the ONE run origin its children inherit.
          let origin: RunOrigin;
          try {
            origin = readRunOrigin(process.env) ?? mintRunOrigin();
          } catch (error) {
            return withNavigation(refusalEnvelope({
              command: "session.run",
              status: "refused",
              code: "session.run.run-origin-invalid",
              exitCode: 1,
              message: error instanceof Error ? error.message : String(error),
              recovery: "Unset MSTAR_RUN_ORIGIN so this command mints the new run's origin, or set it to the JSON {runId, startedAt} a lead published; the launched lead and its children then share that one origin. Then rerun mstar session run --workflow <id> <argv>.",
            }), terminalOutcome("external-action-required", "unset or correct MSTAR_RUN_ORIGIN in the caller environment, then rerun session run"), scope);
          }
          const env: Record<string, string> = { ...process.env as Record<string, string>, MSTAR_EXECUTION_IDENTITY: serializeExecutionValue(identity), [RUN_ORIGIN_ENV]: JSON.stringify(origin) };
          delete env.MSTAR_HOST_SESSION_ID;
          // why: The child derives the fixed root from the main worktree, so run it
          // there when this session already resolved one; the retired env pin
          // no longer carries a root.
          // see packages/commands/test/session-workflow.test.ts
          const child = await context.effects.spawn({ argv, cwd: root === null ? context.cwd : dirname(root), env, signal: context.signal });
          const childCode = child.signal === null
            ? child.exitCode ?? 0
            : 128 + (constants.signals[child.signal as keyof typeof constants.signals] ?? 0);
          const launched = { identity, binding, exitCode: childCode, signal: child.signal, stdout: child.stdout, stderr: child.stderr };
          if (childCode === 0) {
            return withNavigation(ok("session.run", launched), {
              next: [["mstar", "workflow", "status", "--workflow", workflow]],
            }, scope);
          }
          return withNavigation({
            version: 1, command: "session.run", status: "error", code: "session.child-exit", exitCode: childCode,
            message: child.signal === null ? `child exited with status ${childCode}` : `child terminated by ${child.signal}`,
            details: launched,
          }, terminalOutcome("caller-decides", "the child exited non-zero; inspect its output and decide whether to fix and rerun"), scope);
        } catch (error) {
          // A child that never started still carries the exit code its own
          // admission assigned (a missing executable is 127): the launcher
          // reports that admitted outcome in the child-exit envelope instead of
          // flattening it to the launcher's generic refusal code.
          // see packages/commands/test/session-workflow.test.ts
          const admitted = admittedChildExit(error);
          if (admitted === undefined) {
            if (engineErrorFacts(error).code === undefined) return unexpectedThrowFailure("session.run", error, context);
            return withNavigation(
              engineRefusal("session.run", error),
              terminalOutcome("caller-decides", "correct the reported session condition, then rerun session run"),
              scope,
            );
          }
          return withNavigation({
            version: 1, command: "session.run", status: "error", code: "session.child-exit", exitCode: admitted,
            message: error instanceof Error ? error.message : String(error),
            details: { identity, binding, exitCode: admitted, signal: null, stdout: "", stderr: "" },
            recovery: "Correct the reported executable or working directory, then rerun mstar session run.",
          }, terminalOutcome("usage-correction", "correct the executable or working directory"), scope);
        }
      },
    }),
    {
      id: "session.origin",
      cli: {
        path: ["session", "origin"],
        arguments: [],
        options: [{ key: "shell", flags: "--shell", required: false, help: `Print only the export ${RUN_ORIGIN_ENV} line, exactly as a shell should run it, instead of the JSON envelope.` }],
      },
      input: z.object({ shell: z.boolean().optional() }).strict(),
      output: commandEnvelopeSchema,
      effects: ["read"],
      description: `Generate the origin of a NEW run for a standalone launcher: a runId and the current instant as startedAt. The default output is the JSON envelope; --shell prints exactly the one export ${RUN_ORIGIN_ENV}='<json>' line to run. No operation can read or change the environment of an already-running lead, so run the export line in the launcher's environment and restart that launcher; the restart begins a new run, and the old process's elapsed time is not preserved.`,
      renderCliOutput(input, envelope) {
        const shell = typeof input === "object" && input !== null && "shell" in input ? input.shell : undefined;
        if (shell !== true || envelope.status !== "ok") return undefined;
        const data: unknown = envelope.data;
        if (data === null || typeof data !== "object" || !("export" in data)) return undefined;
        return typeof data.export === "string" ? data.export : undefined;
      },
      async execute(): Promise<CommandEnvelope> {
        const origin = mintRunOrigin();
        return ok("session.origin", { origin, export: `export ${RUN_ORIGIN_ENV}='${JSON.stringify(origin)}'` });
      },
    },
  ];
}

/** see packages/commands/src/families/execution-entries.ts (workflow resume recovery seam, kept internal after the old recover verb retired). */
export async function executeSessionRecover(raw: unknown, context: InvocationContext): Promise<CommandEnvelope> {
        const parsed = recoverInput.safeParse(raw);
        if (!parsed.success) return refusalEnvelope({ command: "workflow.resume", status: "usage", code: "command.invalid-input", exitCode: 2, message: "Invalid input.", diagnostics: decodeInputDiagnostics(parsed.error, raw) });
        const resolved = resolveRecoverInputs(parsed.data, context.sessionId);
        if (!resolved.ok) {
          return refusalEnvelope({
            command: "workflow.resume", status: "usage", code: "command.invalid-input", exitCode: 2,
            message: "workflow resume inputs are incomplete or mutually exclusive",
            diagnostics: resolved.diagnostics,
          });
        }
        // The retry a refusal emits must reach the authority this call resolved,
        // so the root travels with the envelope - see docs/adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md
        let retryRoot: string | undefined;
        try {
          const { workflow, priorSessionId, reason, attestationPath, expect, operation, sessionId, harness } = resolved.inputs;
          const root = resolveProcessHarnessDir(context.cwd, harness);
          if (root === null) return refusalEnvelope({ command: "workflow.resume", status: "usage", code: "command.invalid-input", exitCode: 2, message: "no control harness resolved; supply an absolute harness" });
          retryRoot = root;
          const identity = withLeafSeat({ source: context.host === undefined ? "local" : "host", sessionId, workflowId: workflow, role: "coordinator" } satisfies ExecutionIdentity, context);
          // The file document is the explicit override; when omitted the
          // engine generates the recovery document inside its own transaction.
          // see packages/engine/src/application/execution-workflow.ts
          const parsedAttestation = attestationPath === undefined ? undefined : readAttestationDocument(attestationPath);
          const contextForCaller = executionContextFor({ harnessDir: root }, identity);
          const receipt = await recoverExecutionCoordinator(contextForCaller, {
            ...(expect === undefined ? {} : { expected: expect as never }), operationId: operation, priorSessionId, reason,
            ...(parsedAttestation === undefined ? {} : { attestation: parsedAttestation }),
          });
          return withNavigation(ok("workflow.resume", receipt), {
            next: [["mstar", "plan", "status", "--workflow", workflow, "--plan", "<plan-id>"]],
          }, sessionScope(context, harness));
        } catch (error) {
          if (error instanceof RecoveryInputError) {
            // The refusal shape is a discriminated pair of branches, so status
            // and exit code are correlated by the branch itself rather than by
            // a computed exit code the caller's union cannot narrow: a relative
            // path stays the usage form (exit 2), and an unreadable or
            // malformed document stays the refused form (exit 1).
            // see docs/specs/architecture/refusal-recovery.md
            return error.status === "usage"
              ? refusalEnvelope({ command: "workflow.resume", status: "usage", code: error.code, exitCode: 2, message: error.message, recovery: "Correct the rejected workflow or attestation input, then rerun mstar workflow resume --workflow <workflow-id>." })
              : refusalEnvelope({ command: "workflow.resume", status: "refused", code: error.code, exitCode: 1, message: error.message, recovery: "Run mstar status validate, then correct the rejected workflow or attestation input before retrying." });
          }
          return engineErrorFacts(error).code === undefined
            ? unexpectedThrowFailure("workflow.resume", error, context)
            : engineRefusal("workflow.resume", error, retryRoot);
        }
}
