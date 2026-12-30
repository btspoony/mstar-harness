import { describe, expect, test } from "bun:test";
import {
  coordinatorSeatCommandFor,
  getCommandDefinitions,
  isCoordinatorSeatCommand,
} from "../src/index.js";
import { isCoordinatorSeatCommandId, isSeatDefinition } from "../src/coordinator-seat.js";
import { seatDefinitions } from "../../cli/src/mcp/server.js";

const SEAT_COMMAND_IDS = ["verify.resolve-memo", "verify.unlock-tests", "run.archive"] as const;

describe("coordinator-seat authority for verification and run lifecycle actions", () => {
  test("classifies verify.resolve-memo, verify.unlock-tests, and run.archive as coordinator-seat commands", () => {
    for (const id of SEAT_COMMAND_IDS) {
      expect(isCoordinatorSeatCommand(id)).toBe(true);
      expect(isCoordinatorSeatCommandId(id)).toBe(true);
    }
  });

  test("exposes each seat command through its folded family tool action", () => {
    expect(coordinatorSeatCommandFor("mstar_verify", "resolve-memo")).toBe("verify.resolve-memo");
    expect(coordinatorSeatCommandFor("mstar_verify", "unlock-tests")).toBe("verify.unlock-tests");
    expect(coordinatorSeatCommandFor("mstar_run", "archive")).toBe("run.archive");
  });

  test("marks the published definitions as seat definitions", () => {
    const definitions = getCommandDefinitions();
    for (const id of SEAT_COMMAND_IDS) {
      const definition = definitions.find((entry) => entry.id === id);
      expect(definition).toBeDefined();
      expect(isSeatDefinition(definition!)).toBe(true);
    }
  });

  test("the leaf-seat MCP guard refuses the seat actions and leaves coordinator execution intact", async () => {
    const definitions = getCommandDefinitions();
    const leaf = seatDefinitions(definitions, "leaf");
    for (const id of SEAT_COMMAND_IDS) {
      const original = definitions.find((entry) => entry.id === id)!;
      const guarded = leaf.find((entry) => entry.id === id)!;
      expect(guarded.execute).not.toBe(original.execute);
      const envelope = await guarded.execute({} as never, {} as never);
      expect(envelope).toMatchObject({ status: "refused", code: `${id}.leaf-seat`, exitCode: 1 });
    }

    const coordinator = seatDefinitions(definitions, undefined);
    for (const id of SEAT_COMMAND_IDS) {
      const original = definitions.find((entry) => entry.id === id)!;
      const kept = coordinator.find((entry) => entry.id === id)!;
      expect(kept.execute).toBe(original.execute);
    }
  });
});
