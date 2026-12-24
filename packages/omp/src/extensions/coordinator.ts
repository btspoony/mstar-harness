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

const SESSION_ID_ENV = "MSTAR_HOST_SESSION_ID";
const LEAF_SEAT_ENV = "MSTAR_LEAF_SEAT";
const CAPACITY_ENV = "MSTAR_RUN_CAPACITY";
const INJECTED_ENV_NAMES = new Set([SESSION_ID_ENV, LEAF_SEAT_ENV, CAPACITY_ENV, "MSTAR_RUN_ORIGIN"]);
const shellSingleQuote = (value: string): string => `'${value.replaceAll("'", `'\\''`)}'`;
const LEADING_EXPORT_RE = /^export ([A-Za-z_][A-Za-z0-9_]*)=('(?:[^']|'\\'')*'|[A-Za-z0-9_.:@%+,=/-]+); /;

const alreadyInjected = (command: string, name: string, expectedValue?: string): boolean => {
  let rest = command;
  for (;;) {
    const statement = LEADING_EXPORT_RE.exec(rest);
    if (statement === null) return false;
    const [, exported, value] = statement;
    if (!INJECTED_ENV_NAMES.has(exported)) return false;
    if (exported === name && (expectedValue === undefined || value === expectedValue)) return true;
    rest = rest.slice(statement[0].length);
  }
};

const capacityPrefixOf = (ctx: ExtensionContext): string => {
  const usage = ctx.getContextUsage();
  if (usage === undefined) return "";
  if (!Number.isFinite(usage.tokens) || !Number.isFinite(usage.contextWindow) || usage.contextWindow <= 0) return "";
  const capacity = {
    limitId: "host-context-window",
    remaining: usage.contextWindow - usage.tokens,
    unit: "tokens",
    measurementSource: "omp ExtensionContext.getContextUsage()",
  };
  return `export ${CAPACITY_ENV}=${shellSingleQuote(JSON.stringify(capacity))}; `;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

/** see skills/mstar-conventions/SKILL.md - canonical ACTIVE control-harness root from host cwd, never caller input or cache. */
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

  // Check `ctx.agent?.kind === "sub"` first (covers depth-0 sub-sessions),
  // retaining `session_init` for task sessions where a runner omits `agent`.
  // see skills/mstar-host/references/hosts/omp.md
  const isLeafSession = (ctx: ExtensionContext): boolean =>
    ctx.agent?.kind === "sub" ||
    ctx.sessionManager.getEntries().some((entry) => entry.type === "session_init");

  const coordinatorFacts = (ctx: ExtensionContext): CoordinatorIdentityFacts => ({
    sessionId: sessionIdOf(ctx),
    cwd: ctx.cwd,
    harnessRoot: resolveControlRoot(ctx.cwd),
    leaf: isLeafSession(ctx),
  });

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
   * see skills/mstar-host/references/hosts/omp.md - shell coordinator binds
   * are blocked in favor of `mstar_coordinator`; other shell calls carry the
   * host identity as a leading export prefix.
   */
  pi.on("tool_call", (event, ctx) => {
    const refusal = classifyCoordinatorShellCall({ toolName: event.toolName, input: event.input });
    if (refusal !== undefined || !(SHELL_TOOL_NAMES as readonly string[]).includes(event.toolName)) return refusal;

    const sessionId = sessionIdOf(ctx);
    const input: Record<string, unknown> = isPlainObject(event.input) ? event.input : {};
    if (typeof input.command !== "string") return undefined;
    const leaf = isLeafSession(ctx);
    let prefix = "";
    if (sessionId !== "" && !alreadyInjected(input.command, SESSION_ID_ENV)) {
      prefix += `export ${SESSION_ID_ENV}=${shellSingleQuote(sessionId)}; `;
    }
    if (leaf && !alreadyInjected(input.command, LEAF_SEAT_ENV, "1")) prefix += `export ${LEAF_SEAT_ENV}=1; `;
    if (!alreadyInjected(input.command, CAPACITY_ENV)) prefix += capacityPrefixOf(ctx);
    if (prefix === "") return undefined;
    return { input: { ...input, command: prefix + input.command } };
  });
}
