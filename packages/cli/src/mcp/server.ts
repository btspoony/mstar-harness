import { McpServer } from "@modelcontextprotocol/server";
import cliManifest from "../../package.json" with { type: "json" };
import {
  DEFAULT_TOOL_PROFILE,
  isSeatDefinition,
  refusalEnvelope,
  selectToolProfile,
  type CommandDefinition,
  type CommandEnvelope,
  type InvocationContext,
  type ToolProfile,
} from "@mstar-harness/commands/lazy";
import { registerMcpCommands, type ResolveContext } from "./register.js";
import type { McpSeat } from "./stdio.js";

/** The named leaf-seat refusal: actual cause plus the supported recovery. */
function leafSeatRefusal(command: string): CommandEnvelope<never> {
  return refusalEnvelope({
    command,
    status: "refused",
    code: `${command}.leaf-seat`,
    exitCode: 1,
    message:
      "known leaf sessions cannot hold a workflow coordinator seat: they cannot bind or complete a plan, recover a session, " +
      "launch a child under the caller's verified live coordinator binding, or write workflow delivery, lifecycle, adoption or ledger state",
    recovery:
      'This connection was launched with --seat leaf (the calling session header carries origin "subagent" or delegationDepth > 0). ' +
      "Coordinator-seat operations belong to the non-leaf coordinating session: run the operation there, or continue with the commands this seat may use (issue.add / issue.close / plan.prepare / plan.progress and every read).",
  });
}

/**
 * Apply the connection's seat to the definition list. A `leaf` seat keeps every
 * definition but replaces the coordinator-seat arm's execution with a named
 * refusal, so the tool stays discoverable and every call fails closed BEFORE
 * any engine round-trip or credential adoption — the shared admission still
 * validates the published input first, and nothing mutates.
 *
 * The refused set is NOT listed here: `isSeatDefinition` is the command layer's
 * one rule, the same authority the dsh host's `tools/pre-execute` boundary
 * reads (`coordinatorSeatCommandFor`), so the two layers cannot refuse
 * different commands.
 * see packages/commands/src/coordinator-seat.ts (isSeatDefinition)
 */
export function seatDefinitions(
  definitions: readonly CommandDefinition[],
  seat: McpSeat | undefined,
): readonly CommandDefinition[] {
  if (seat !== "leaf") return definitions;
  return definitions.map((definition) =>
    isSeatDefinition(definition)
      ? { ...definition, execute: async () => leafSeatRefusal(definition.id) }
      : definition,
  );
}

export function createMcpServer(
  resolveContext: ResolveContext,
  definitions: readonly CommandDefinition[],
  onToolsRegistered?: (names: readonly string[]) => void,
  seat?: McpSeat,
  profile: ToolProfile = DEFAULT_TOOL_PROFILE,
): McpServer {
  // why: Selection happens BEFORE registration builds a descriptor: a withheld
  // action costs no schema composition, no admission contract and no published
  // field — it is not merely hidden from tools/list.
  // see packages/commands/src/tool-profiles.ts (selectToolProfile)
  const selection = selectToolProfile(definitions, profile);
  const server = new McpServer({ name: "mstar-harness", version: cliManifest.version });
  const services: Array<{ close(): Promise<void> }> = [];
  const closeServices = async () => {
    const running = services.splice(0);
    const results = await Promise.allSettled(running.map(({ close }) => Promise.resolve().then(close)));
    results.forEach((result, index) => {
      if (result.status === "rejected") {
        console.error(`MCP service ${index + 1} close failed`, result.reason);
      }
    });
  };
  server.server.onclose = () => { void closeServices(); };
  const createRequestContext: ResolveContext = async (definition, sessionId, signal, requestServices, effects, call) => {
    const context = await resolveContext(definition, sessionId, signal, requestServices, effects, call);
    const requestContext: InvocationContext = Object.freeze({
      ...context,
      versions: Object.freeze({ ...context.versions }),
      signal,
      effects,
    });
    return requestContext;
  };
  // Admission reads the declared root from the resolver this function
  // receives, so the wrapper must expose it too: registration sees only the
  // wrapper. Forward the live getter instead of a construction snapshot so the
  // declared root stays authoritative for the whole connection.
  Object.defineProperty(createRequestContext, "defaultHarness", {
    get: () => resolveContext.defaultHarness,
    enumerable: true,
  });
  // The caller-identity opt-in is a launch fact of the wrapped resolver: the
  // wrapper must publish the same truth or registration would decide selector
  // publication from a missing property and silently trust every caller.
  Object.defineProperty(createRequestContext, "callerIdentity", {
    get: () => resolveContext.callerIdentity === true,
    enumerable: true,
  });
  registerMcpCommands(
    server,
    seatDefinitions(selection.published, seat),
    createRequestContext,
    services,
    onToolsRegistered,
    selection.hidden,
  );
  return server;
}
