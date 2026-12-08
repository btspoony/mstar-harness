import { getCommandDefinitions } from "./definitions.js";
import { actionOf, familyOf, foldedFamilyToolName, isSeatDefinition } from "./coordinator-seat.js";

type SeatIndex = Readonly<{
  ids: ReadonlySet<string>;
  actions: ReadonlyMap<string, ReadonlyMap<string, string>>;
}>;

let seatIndexCache: SeatIndex | undefined;

function seatIndex(): SeatIndex {
  if (seatIndexCache !== undefined) return seatIndexCache;
  const ids = new Set<string>();
  const actions = new Map<string, Map<string, string>>();
  for (const definition of getCommandDefinitions()) {
    if (!isSeatDefinition(definition)) continue;
    ids.add(definition.id);
    const tool = foldedFamilyToolName(familyOf(definition));
    const byAction = actions.get(tool) ?? new Map<string, string>();
    byAction.set(actionOf(definition.id), definition.id);
    actions.set(tool, byAction);
  }
  seatIndexCache = { ids, actions };
  return seatIndexCache;
}

/** True when `commandId` is a coordinator-seat command (the CLI server's view). */
export function isCoordinatorSeatCommand(commandId: string): boolean {
  return seatIndex().ids.has(commandId);
}

/**
 * The coordinator-seat command id one folded MCP call selects, or undefined
 * when the call is not one (the dsh host guard's view: it knows only the
 * published tool name and the call's `action` argument).
 */
export function coordinatorSeatCommandFor(toolName: string, action: unknown): string | undefined {
  if (typeof action !== "string") return undefined;
  return seatIndex().actions.get(toolName)?.get(action);
}
