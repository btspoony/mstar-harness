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
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../types.js";

const command = <I, O>(definition: CommandDefinition<I, O>): CommandDefinition<I, O> => definition;
const SESSION_ROLES = ["coordinator"] as const;
/** Recovery compares the addressed workflow's own CAS token, derived when omitted. */
const SESSION_RECOVER_EXPECT_HELP =
  "optional CAS token on the addressed header. An ACTIVE workflow's token is `mstar status validate` output data.workflows[].token; " +
  "a closed one is published as an identity row only, so omit this option and the verb reads the addressed header's current token itself. " +
  "Either way the transition is CAS-guarded.";

function ok<T>(id: string, data: T): CommandEnvelope<T> {
  return { version: 1, command: id, status: "ok", code: `${id}.ok`, exitCode: 0, data };
}
function engineRefusal(id: string, error: unknown, harness?: string): CommandEnvelope<never> {
  const { code, details, recovery } = engineErrorFacts(error);
  const message = error instanceof Error ? error.message : String(error);
  const fallbackRecovery = id === "session.run"
    ? "Correct the reported executable or working directory, then rerun mstar session run."
    : "Correct the workflow or recovery inputs, then rerun mstar session recover.";
  // A recovery refused because a DIFFERENT session holds the workflow continues at
  // that holder's own audited recovery; this call never reaches it.
  // see packages/engine/src/application/execution-workflow.ts (recoverExecutionCoordinator)
  const holder = typeof details?.holder === "string" && details.holder !== "" ? details.holder : undefined;
  const workflowId = typeof details?.workflow_id === "string" && details.workflow_id !== "" ? details.workflow_id : undefined;
  // The stop/reload proof is the operator's: naming the document keeps this
  // continuation from letting the engine generate one. The retry restates the
  // root this call resolved, so it reaches the same authority from any cwd.
  // see packages/engine/src/application/execution-workflow.ts (recoverExecutionCoordinator)
  const recoverTarget = id === "session.recover" && holder !== undefined && workflowId !== undefined
    ? { workflowId, holder }
    : undefined;
  // A recovery replaces an observed-dead holder: the stop and the operator's
  // authorization are callers' preconditions, not facts this route can produce,
  // and the named attestation file is where that authorization is recorded.
  // see packages/engine/src/application/execution-workflow.ts (recoverExecutionCoordinator)
  const gate = recoverTarget === undefined
    ? ""
    : "Precondition: the prior holder must already be stopped or reloaded, and the recovery must run under explicit operator authorization recorded in the --attestation document you supply — the engine validates that document and never generates the stop proof for you. ";
  return refusalEnvelope({
    command: id, status: "refused", code: code ?? `${id}.refused`, exitCode: 1, message,
    details: details ?? {},
    recovery: gate + (recovery ?? fallbackRecovery),
    ...(recoverTarget === undefined ? {} : {
      next: [["mstar", "session", "recover", "--workflow", recoverTarget.workflowId, "--prior-session", recoverTarget.holder,
        "--reason", "<text>", "--operation", "<id>", "--session-id", "<new-session-id>",
        "--attestation", "<absolute-attestation.json>",
        ...(harness === undefined ? [] : ["--harness", harness])]],
    }),
  });
}

/**
 * One refusal this family authors itself, before the engine is reached. It
 * exists so the two input boundaries `session.recover` owns stay specific:
 * the aggregated missing/exclusive facts carry one diagnostic per path, and a
 * caller-supplied attestation path is validated as the caller input it is
 * rather than being silently resolved against the process cwd.
 */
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

/** The recovered cardinality facts, in the shared admission vocabulary. */
const RECOVER_ALTERNATIVE_EXPECTED = "exactly one of priorSession | unowned=true";

/** The parser's reported position, kept only when the runtime actually gives one. */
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
    .replace(/,?\s*"[\s\S]*"\s*\.{0,3}\s*is not valid JSON\s*$/i, "")
    .replace(/,?\s*\.{0,3}\s*is not valid JSON\s*$/i, "")
    // By role: the operand an "Unexpected …" / "Unrecognized …" clause names is
    // the submitted source token — Node's `Unexpected token 'F'`, Bun's
    // `Unexpected identifier "<token>"` and Bun's `Unrecognized token '@'` — so
    // it goes whatever its quote style, while the category words that classify
    // the failure survive.
    .replace(/((?:Unexpected|Unrecognized|Unrecognised)\s+(?:token|identifier|number|string|character|end of input)\s+)(?:'[^']*'|"[^"]*")/gi, "$1")
    // Any remaining double-quoted span is a runtime echo of an operand too.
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
  const fact = scrubbed !== "" ? scrubbed : "syntax error";
  return location === undefined ? fact : `${fact} (${location})`;
}

/** The recovered caller inputs of `session.recover`; `expect` may be omitted for the derived CAS. */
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

/**
 * The ONE resolution of `session.recover`'s caller inputs. Every known absent
 * or contradictory field becomes its own diagnostic, so the caller sees all
 * of them in one refusal instead of discovering them one call at a time; the
 * combined guard below then performs the actual narrowing, so the engine call
 * reads real strings and never an assertion over a maybe-absent field.
 *
 * The `priorSession`/`unowned` source is ONE cardinality fact, reported with
 * the same code, path and expected text shared admission publishes for the
 * contract's `alternatives` entry — never as two independent required fields,
 * which would misstate the contract as "both are mandatory".
 */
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

/** The states a launch can observe instead of the workflow's live coordinator. */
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

/**
 * The compass-D12 recovery for one observed binding state: `plan bind` is not
 * the recovery when a foreign/live holder has the seat or the lifecycle is not
 * running, so each state names the route that actually accepts it.
 */
function unboundRecovery(state: BindingState, workflow: string): string {
  // Every branch is a return: the recovery proof follows the arms of a helper, and a
  // switch without a default can fall out in that proof even when the union is closed.
  // see scripts/lint-refusal-quality.ts (stringHelperReturns)
  if (state === "ownerless") {
    return `Bind a coordinator first: run mstar plan bind --workflow ${workflow} as the workflow's creator or through ownerless adoption, then retry mstar session run --workflow ${workflow} --role coordinator <argv>.`;
  }
  if (state === "stale-epoch") {
    return `This workflow's coordinator row belongs to an earlier store epoch, so it no longer authorizes a launch. Under explicit operator authorization run the audited mstar session recover to rebind the coordinator at the current epoch, then launch under the recovered identity.`;
  }
  if (state === "foreign-holder") {
    return "A foreign or still-live coordinator holds this workflow. Under explicit operator authorization run the audited mstar session recover, then launch under the recovered identity; plan bind never replaces a live holder.";
  }
  if (state === "paused") {
    return `Resume the lifecycle first with mstar workflow lifecycle --workflow ${workflow} --status running, then retry mstar session run --workflow ${workflow} --role coordinator <argv>.`;
  }
  if (state === "stopped" || state === "failed") {
    return `Reopen the lifecycle first with mstar workflow reopen --workflow ${workflow} --reason <text>, then retry mstar session run --workflow ${workflow} --role coordinator <argv>.`;
  }
  if (state === "completed") {
    return "A completed lifecycle is never reopened or rebound; register a new lifecycle id for further work.";
  }
  return "Register the workflow first with mstar workflow register under the operator's own identity (the creator binds first; an ownerless workflow adopts), or supply --harness naming the control harness that holds it.";
}

export function getSessionCommandDefinitions(): readonly CommandDefinition[] {
  const runInput = z.object({ workflow: z.string().min(1), role: z.enum(SESSION_ROLES), argv: z.array(z.string()).optional(), harness: z.string().optional() });
  return [
    command({
      id: "session.run",
      cli: { path: ["session", "run"], aliases: [], arguments: [{ key: "argv", required: true, variadic: true }], options: [
        { key: "workflow", flags: "--workflow <id>", required: true }, { key: "role", flags: "--role <role>", required: true },
        { key: "harness", flags: "--harness <path>", required: false },
        { key: "sessionId", flags: "--session-id <value>", required: false, context: "sessionId" },
      ] },
      input: runInput, output: commandEnvelopeSchema, effects: ["process"],
      requirements: [
        ...(["workflow", "role", "argv"] as const).flatMap((name) => [
          { name, ownership: "caller" as const, route: "cli" as const, required: true },
          { name, ownership: "caller" as const, route: "mcp" as const, required: true },
        ]),
        ...(["cli", "mcp"] as const).map((route) => ({
          name: "sessionId", ownership: "caller" as const, route, required: true,
          constraint: "the operator's acquired session identity; it must be the running lifecycle's live coordinator and is never minted or derived",
        })),
      ],
      description: "Launch argv under the workflow's live coordinator binding: resolve the claimed session id from --session-id or the inherited identity channel, verify it against the active execution authority, and refuse `session.run-unbound` with the recovery that matches the observed state (ownerless -> plan bind; foreign/live holder -> audited session recover; paused -> lifecycle resume; failed/stopped -> workflow reopen; completed -> a new lifecycle; unregistered -> workflow register). The launch writes no session row or lease, and the child carries the verified identity in MSTAR_EXECUTION_IDENTITY.",
      async execute(raw, context) {
        // see packages/commands/src/families/iteration.ts — the shell leaf marker is
        // fail-closed before the spawn effect, exactly as the MCP/dsh seat gates are.
        if (context.leafSeat === true) {
          return refusalEnvelope({
            command: "session.run", status: "refused", code: "session.run.leaf-seat", exitCode: 1,
            message: "known leaf sessions cannot hold a workflow coordinator seat; session.run is coordinator-only",
            details: { leafSeat: true },
            recovery: "Run mstar session run --workflow <id> --role coordinator -- <argv> from the non-leaf coordinating session.",
          });
        }
        const { workflow, role, argv = [], harness } = raw as z.infer<typeof runInput>;
        if (role !== "coordinator" || argv.length === 0 || argv[0]!.trim() === "") {
          return refusalEnvelope({ command: "session.run", status: "usage", code: "command.invalid-input", exitCode: 2, message: "session run requires --workflow, --role coordinator, and a child argv" });
        }
        const claimedId = context.sessionId?.trim() ?? "";
        if (claimedId === "") {
          return refusalEnvelope({
            command: "session.run", status: "usage", code: "command.invalid-input", exitCode: 2,
            message: "session run requires the operator's session identity",
            diagnostics: [{
              path: "sessionId", code: "required",
              message: "session run verifies the operator's session identity; supply --session-id or launch from a session whose identity channel is set",
            }],
          });
        }
        const root = resolveProcessHarnessDir(context.cwd, harness);
        let observed: BindingState | null = null;
        let coordinator: ExecutionSessionRef | null = null;
        // The inherited launch identity declares the one workflow it may address:
        // a child launched for another lifecycle never becomes this one's
        // coordinator just because it holds a live session id.
        const declaredWorkflow = context.executionIdentity?.workflowId;
        if (declaredWorkflow !== undefined && declaredWorkflow !== workflow) {
          return refusalEnvelope({
            command: "session.run", status: "usage", code: "command.invalid-input", exitCode: 2,
            message: `session.run cannot launch workflow "${workflow}" from an identity launched for workflow "${declaredWorkflow}".`,
            details: { workflowId: workflow, declaredWorkflowId: declaredWorkflow },
            recovery: "Launch under the workflow the inherited identity declares, or rerun mstar session run --workflow <workflow-id> --role coordinator <command>.",
          });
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
              observed = "stale-epoch";
            } else if (held.coordinator.sessionId !== claimedId) {
              observed = "foreign-holder";
            } else {
              coordinator = held.coordinator;
            }
          } catch (error) {
            if (engineErrorFacts(error).code !== "store.not-initialized") {
              return engineErrorFacts(error).code === undefined
                ? unexpectedThrowFailure("session.run", error, context)
                : engineRefusal("session.run", error);
            }
            observed = "no-store";
          }
        }
        if (coordinator === null) {
          const state = observed ?? "unregistered";
          return refusalEnvelope({
            command: "session.run", status: "refused", code: "session.run-unbound", exitCode: 1,
            message: `session.run cannot launch workflow "${workflow}" under session "${claimedId}": that identity is not the running lifecycle's live coordinator (${state}).`,
            details: { workflowId: workflow, claimedSessionId: claimedId, state },
            recovery: unboundRecovery(state, workflow),
          });
        }
        // The verified binding is the whole launch fact: the child receives the
        // identity the store already holds, and this route writes no session row,
        // lease or minted substitute.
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
            return refusalEnvelope({
              command: "session.run",
              status: "refused",
              code: "session.run.run-origin-invalid",
              exitCode: 1,
              message: error instanceof Error ? error.message : String(error),
              recovery: "Unset MSTAR_RUN_ORIGIN so this command mints the new run's origin, or set it to the JSON {runId, startedAt} a lead published; the launched lead and its children then share that one origin. Then rerun mstar session run --workflow <id> --role coordinator <argv>.",
            });
          }
          const env: Record<string, string> = { ...process.env as Record<string, string>, MSTAR_EXECUTION_IDENTITY: serializeExecutionValue(identity), [RUN_ORIGIN_ENV]: JSON.stringify(origin) };
          delete env.MSTAR_HOST_SESSION_ID;
          // why: The child derives the fixed root from the main worktree, so run it
          // there when this session already resolved one; the retired env pin
          // no longer carries a root.
          const child = await context.effects.spawn({ argv, cwd: root === null ? context.cwd : dirname(root), env, signal: context.signal });
          const childCode = child.signal === null
            ? child.exitCode ?? 0
            : 128 + (constants.signals[child.signal as keyof typeof constants.signals] ?? 0);
          const launched = { identity, binding, exitCode: childCode, signal: child.signal, stdout: child.stdout, stderr: child.stderr };
          if (childCode === 0) return ok("session.run", launched);
          return {
            version: 1, command: "session.run", status: "error", code: "session.child-exit", exitCode: childCode,
            message: child.signal === null ? `child exited with status ${childCode}` : `child terminated by ${child.signal}`,
            details: launched,
          };
        } catch (error) {
          // A child that never started still carries the exit code its own
          // admission assigned (a missing executable is 127): the launcher
          // reports that admitted outcome in the child-exit envelope instead of
          // flattening it to the launcher's generic refusal code.
          const admitted = admittedChildExit(error);
          if (admitted === undefined) {
            return engineErrorFacts(error).code === undefined
              ? unexpectedThrowFailure("session.run", error, context)
              : engineRefusal("session.run", error);
          }
          return {
            version: 1, command: "session.run", status: "error", code: "session.child-exit", exitCode: admitted,
            message: error instanceof Error ? error.message : String(error),
            details: { identity, binding, exitCode: admitted, signal: null, stdout: "", stderr: "" },
            recovery: "Correct the reported executable or working directory, then rerun mstar session run.",
          };
        }
      },
    }),
    command({
      id: "session.recover",
      cli: { path: ["session", "recover"], aliases: [], arguments: [], options: [
        { key: "workflow", flags: "--workflow <id>", required: true }, { key: "priorSession", flags: "--prior-session <id>", required: false, help: "Exactly one of --prior-session or --unowned=true is required." },
        { key: "unowned", flags: "--unowned", required: false, help: "Only true selects ownerless recovery; false is not an alternative." }, { key: "reason", flags: "--reason <text>", required: true },
        { key: "attestation", flags: "--attestation <path>", required: false, help: "Absolute path to the operator's recovery attestation JSON; optional — when omitted the recovery records the document generated from its own recorded facts. Supply it only to override that generated document." }, { key: "expect", flags: "--expect <token>", required: false, help: SESSION_RECOVER_EXPECT_HELP },
        { key: "operation", flags: "--operation <id>", required: true }, { key: "harness", flags: "--harness <path>", required: false },
        { key: "sessionId", flags: "--session-id <value>", required: false, context: "sessionId" },
      ] },
      input: recoverInput, output: commandEnvelopeSchema, effects: ["write"],
      requirements: [
        ...(["workflow", "reason", "operation"] as const).flatMap((name) => [
          { name, ownership: "caller" as const, route: "cli" as const, required: true },
          { name, ownership: "caller" as const, route: "mcp" as const, required: true },
        ]),
        ...(["cli", "mcp"] as const).map((route) => ({
          name: "attestation" as const, ownership: "caller" as const, route, required: false,
          constraint: "explicit override: an absolute JSON path replacing the generated document 1:1; when omitted the recovery records the document generated from its own recorded facts (operator = caller session, authorizationRef = the replay id, stops = the named prior holder)",
        })),
        ...(["cli", "mcp"] as const).map((route) => ({
          name: "expect" as const, ownership: "caller" as const, route, required: false, tokenKind: "workflow" as const,
          constraint: "CAS on the addressed workflow's current token; when omitted this verb reads that token itself inside the guarded transaction, so the terminal held-lease release needs no published token",
        })),
        ...(["cli", "mcp"] as const).flatMap((route) => [
          { name: "priorSession", ownership: "caller" as const, route, required: false, alternatives: { cardinality: "exactly-one" as const, members: [{ name: "priorSession" }, { name: "unowned", whenTrue: true }] }, constraint: "exactly one of priorSession or unowned=true" },
          { name: "unowned", ownership: "caller" as const, route, required: false, constraint: "only true selects ownerless recovery; false does not select this alternative" },
          { name: "sessionId", ownership: "caller" as const, route, required: true, constraint: "current operator's acquired conversation identity; never derive or substitute it" },
        ]),
      ],
      description: "Recover a stopped workflow coordinator through active DB authority. Requires the current operator identity, replay id and reason; specify exactly one prior session or --unowned=true. --attestation is an optional explicit override: when omitted the recovery records the operator document generated from its own recorded facts. --expect is an optional CAS token: when omitted this verb reads the addressed header's current token itself inside the guarded transaction. Recovery never resumes a session.",
      async execute(raw, context: InvocationContext) {
        const parsed = recoverInput.safeParse(raw);
        if (!parsed.success) return refusalEnvelope({ command: "session.recover", status: "usage", code: "command.invalid-input", exitCode: 2, message: "Invalid input.", diagnostics: decodeInputDiagnostics(parsed.error, raw) });
        const resolved = resolveRecoverInputs(parsed.data, context.sessionId);
        if (!resolved.ok) {
          return refusalEnvelope({
            command: "session.recover", status: "usage", code: "command.invalid-input", exitCode: 2,
            message: "session recover inputs are incomplete or mutually exclusive",
            diagnostics: resolved.diagnostics,
          });
        }
        // The retry a refusal emits must reach the authority this call resolved,
        // so the root travels with the envelope - see docs/adr/implemented/architecture/2026-12-01-engine-output-as-agent-navigation.md
        let retryRoot: string | undefined;
        try {
          const { workflow, priorSessionId, reason, attestationPath, expect, operation, sessionId, harness } = resolved.inputs;
          const root = resolveProcessHarnessDir(context.cwd, harness);
          if (root === null) return refusalEnvelope({ command: "session.recover", status: "usage", code: "command.invalid-input", exitCode: 2, message: "no control harness resolved; supply an absolute harness" });
          retryRoot = root;
          const identity = withLeafSeat({ source: context.host === undefined ? "local" : "host", sessionId, workflowId: workflow, role: "coordinator" } satisfies ExecutionIdentity, context);
          // The file document is the explicit override; when omitted the
          // engine generates the recovery document inside its own transaction.
          const parsedAttestation = attestationPath === undefined ? undefined : readAttestationDocument(attestationPath);
          const contextForCaller = executionContextFor({ harnessDir: root }, identity);
          const receipt = await recoverExecutionCoordinator(contextForCaller, {
            ...(expect === undefined ? {} : { expected: expect as never }), operationId: operation, priorSessionId, reason,
            ...(parsedAttestation === undefined ? {} : { attestation: parsedAttestation }),
          });
          return ok("session.recover", receipt);
        } catch (error) {
          if (error instanceof RecoveryInputError) {
            // The refusal shape is a discriminated pair of branches, so status
            // and exit code are correlated by the branch itself rather than by
            // a computed exit code the caller's union cannot narrow: a relative
            // path stays the usage form (exit 2), and an unreadable or
            // malformed document stays the refused form (exit 1).
            return error.status === "usage"
              ? refusalEnvelope({ command: "session.recover", status: "usage", code: error.code, exitCode: 2, message: error.message })
              : refusalEnvelope({ command: "session.recover", status: "refused", code: error.code, exitCode: 1, message: error.message, recovery: "Run mstar status validate, then correct the rejected workflow or attestation input before retrying." });
          }
          return engineErrorFacts(error).code === undefined
            ? unexpectedThrowFailure("session.recover", error, context)
            : engineRefusal("session.recover", error, retryRoot);
        }
      },
    }),
  ];
}
