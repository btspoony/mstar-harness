/**
 * The MCP seat boundary over the published family fold: a leaf connection keeps
 * every definition discoverable but replaces exactly the coordinator-seat
 * executions with a named refusal, so no engine round-trip or write is reached.
 * The set is the command layer's one rule; the dsh host mirror is pinned
 * separately. see packages/commands/src/coordinator-seat.ts
 */
import { describe, expect, test } from "bun:test";
import { getCommandDefinitions, isSeatDefinition, type CommandEnvelope } from "@mstar-harness/commands";
import { seatDefinitions } from "./server.js";

const noopContext = {} as Parameters<ReturnType<typeof seatDefinitions>[number]["execute"]>[1];

describe("the leaf MCP seat refuses every coordinator entry before execution", () => {
  test("plan.run, plan.done and the workflow writes are replaced by the named refusal", async () => {
    const leaf = seatDefinitions(getCommandDefinitions(), "leaf");
    for (const id of ["plan.run", "plan.done", "workflow.resume", "workflow.close", "workflow.cleanup"]) {
      const definition = leaf.find((entry) => entry.id === id);
      if (definition === undefined) throw new Error(`definition ${id} is not published`);
      const envelope = await definition.execute({}, noopContext) as CommandEnvelope;
      expect({ id, status: envelope.status, code: envelope.code }).toEqual({ id, status: "refused", code: `${id}.leaf-seat` });
    }
  });

  test("workflow.status and plan.status keep their own execution", () => {
    const published = getCommandDefinitions();
    const leaf = seatDefinitions(published, "leaf");
    for (const id of ["workflow.status", "plan.status"]) {
      const original = published.find((entry) => entry.id === id);
      const seated = leaf.find((entry) => entry.id === id);
      expect(seated?.execute).toBe(original?.execute as never);
      expect(isSeatDefinition(original!)).toBe(false);
    }
  });
});
