/**
 * omp coordinator-identity extension.
 *
 * Registers the host-owned `mstar_coordinator` tool and carries the host
 * session id and leaf-seat marker into shell calls. Authority comes from the
 * host session and canonical control-root facts, never from caller input.
 */
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import {
  canonicalizeNearestExisting,
  readMainWorktree,
  resolveHarnessDir,
} from "@mstar-harness/engine/kernel";
import {
  SHELL_TOOL_NAMES,
  bindCoordinatorIdentity,
  classifyCoordinatorShellCall,
  recoverCoordinatorIdentity,
  showCoordinatorRecovery,
  type CoordinatorIdentityFacts,
} from "../coordinator-identity";

/** Host session id passed to plan/assignment binds through the child shell. */
const SESSION_ID_ENV = "MSTAR_HOST_SESSION_ID";
/** Shell-transport leaf marker exported on leaf/subagent (task) sessions. */
const LEAF_SEAT_ENV = "MSTAR_LEAF_SEAT";
/** Single-quote a value for a POSIX shell — the one quoting that never expands. */
const shellSingleQuote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;
/**
 * One leading `export <name>=<value>; ` statement in a `shellSingleQuote` or
 * restricted bare-word value form. Anything else (comments, operators) fails
 * the match so command text cannot suppress the fail-closed marker.
 */
const LEADING_EXPORT_RE = /^export ([A-Za-z_][A-Za-z0-9_]*)=('(?:[^']|'\\'')*'|[A-Za-z0-9_.:@%+,=/-]+); /;

/**
 * Has this hook's own leading export chain already applied `name`?
 * Scanning stops at the first statement that is not one of its exports.
 */
const alreadyInjected = (command: string, name: string, expectedValue?: string): boolean => {
  let rest = command;
  for (;;) {
    const statement = LEADING_EXPORT_RE.exec(rest);
    if (statement === null) return false;
    const [, exported, value] = statement;
    if (exported !== SESSION_ID_ENV && exported !== LEAF_SEAT_ENV) return false;
    if (exported === name && (expectedValue === undefined || value === expectedValue)) return true;
    rest = rest.slice(statement[0].length);
  }
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/**
 * Resolve the canonical ACTIVE control-harness root from the host cwd, never
 * from a caller-supplied path or a cached value.
 */
function resolveControlRoot(cwd: string): string | null {
  try {
    const main = readMainWorktree(cwd);
    if (main === null || !isNonEmpty(main.root)) return null;
    const resolved = resolveHarnessDir(main.root);
    if (resolved === null) return null;
    return canonicalizeNearestExisting(resolved);
  } catch {
    return null;
  }
}

export default function coordinatorExtension(pi: ExtensionAPI): void {
  const z = pi.zod;

  const sessionIdOf = (ctx: ExtensionContext): string => ctx.sessionManager.getSessionId();

  /**
   * Host-derived facts one `mstar_coordinator` call reads: native session id,
   * cwd, control root and the session_init-entry leaf predicate.
   */
  const coordinatorFacts = (ctx: ExtensionContext): CoordinatorIdentityFacts => ({
    sessionId: sessionIdOf(ctx),
    cwd: ctx.cwd,
    harnessRoot: resolveControlRoot(ctx.cwd),
    leaf: ctx.sessionManager.getEntries().some((entry) => entry.type === "session_init"),
  });

  /** OPTIONAL coordinator operation fields advertised to the ACTIVE tool. */
  const coordinatorAdmissionFields = {
    workflowId: z.unknown().optional().describe("string: the explicitly named workflow this call addresses."),
    expected: z
      .unknown()
      .optional()
      .describe("string: the ACTIVE workflow CAS token. Omitted, the engine resolves the workflow's current token itself, so an identical bind retry is the recorded replay."),
    operationId: z
      .unknown()
      .optional()
      .describe("string: ACTIVE idempotency key; omitted, the adapter mints one."),
    reason: z
      .unknown()
      .optional()
      .describe("string: the non-empty audited reason for ACTIVE recovery."),
    attestation: z
      .unknown()
      .optional()
      .describe("object, optional: the operator's activation-attestation document, an explicit override the engine validates; when omitted the engine generates the recovery document."),
  } as const;

  pi.registerTool({
    name: "mstar_coordinator",
    label: "Coordinator identity",
    description:
      'Morning Star coordinator identity entry. Use it only from the iteration coordinator seat: the host derives the control root, native session id and leaf seat, and a leaf session is refused. `{operation:"bind", workflowId}` binds this session under ACTIVE DB authority, resolving omitted CAS inputs inside the engine; `{operation:"show-recovery", workflowId}` reads current workflow and coordinator facts; `{operation:"recover"}` replaces the explicitly named prior coordinator (or `null` only when none is recorded), with the optional attestation the engine validates or generates. No operation accepts a caller-selected identity, root or credential path, and no other session is written. A refusal changes nothing and carries its stable code in the result details. The result is one bounded receipt: read plan rows with `mstar plan status --workflow <id> --plan <plan-id>` and ACTIVE lifecycles with `mstar status validate`.',
    parameters: z
      .union([
        z
          .object({
            operation: z.literal("recover"),
            priorSessionId: z
              .union([z.string(), z.number(), z.boolean(), z.null(), z.array(z.unknown()), z.record(z.string(), z.unknown())])
              .describe("string|null: the ACTIVE recovery's recorded coordinator session, or null only when none is recorded."),
            ...coordinatorAdmissionFields,
          })
          .passthrough(),
        z
          .object({
            operation: z.enum(["bind", "show-recovery", "recover"]),
            ...coordinatorAdmissionFields,
          })
          .passthrough(),
      ])
      .describe("ACTIVE coordinator operation: bind | show-recovery | recover"),
    async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
      const facts = coordinatorFacts(ctx);
      const result =
        params.operation === "bind"
          ? await bindCoordinatorIdentity(params, facts)
          : params.operation === "show-recovery"
            ? await showCoordinatorRecovery(params, facts)
            : await recoverCoordinatorIdentity(params, facts);
      return {
        content: [{ type: "text", text: result.text }],
        details: { mstarCoordinator: result.details, ok: result.ok },
        isError: result.isError,
      };
    },
  });

  /**
   * A managed coordinator bind attempted through the shell is blocked in favor
   * of the dedicated host-owned `mstar_coordinator` tool. Other bash calls carry
   * the host identity to plan/assignment binds as a command prefix: omp 18.3.0
   * refuses an `env` field without a service name, so the validated input shape
   * must remain untouched. The export guard makes host re-fires idempotent and
   * respects a caller-supplied identity value.
   */
  pi.on("tool_call", (event, ctx) => {
    const refusal = classifyCoordinatorShellCall({ toolName: event.toolName, input: event.input });
    if (refusal !== undefined || !(SHELL_TOOL_NAMES as readonly string[]).includes(event.toolName)) return refusal;

    const sessionId = sessionIdOf(ctx);
    const input: Record<string, unknown> = isPlainObject(event.input) ? event.input : {};
    if (typeof input.command !== "string") return undefined;
    const leaf = ctx.sessionManager.getEntries().some((entry) => entry.type === "session_init");
    let prefix = "";
    if (sessionId !== "" && !alreadyInjected(input.command, SESSION_ID_ENV)) {
      prefix += `export ${SESSION_ID_ENV}=${shellSingleQuote(sessionId)}; `;
    }
    if (leaf && !alreadyInjected(input.command, LEAF_SEAT_ENV, "1")) prefix += `export ${LEAF_SEAT_ENV}=1; `;
    if (prefix === "") return undefined;
    return { input: { ...input, command: prefix + input.command } };
  });
}
