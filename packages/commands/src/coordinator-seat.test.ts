import { describe, expect, test } from "bun:test";
import { getCommandDefinitions } from "./definitions.js";
import { familyOf, foldedFamilyToolName, isSeatDefinition } from "./coordinator-seat.js";
import { coordinatorSeatCommandFor, isCoordinatorSeatCommand } from "./coordinator-seat-index.js";

const seatIds = (): readonly string[] =>
  getCommandDefinitions().filter((definition) => isCoordinatorSeatCommand(definition.id)).map((definition) => definition.id);

describe("coordinator-seat derivation", () => {
  test("every covered id resolves back through its published family tool name", () => {
    const seat = getCommandDefinitions().filter((definition) => isCoordinatorSeatCommand(definition.id));
    expect(seat.length).toBeGreaterThan(0);
    for (const definition of seat) {
      const action = definition.id.slice(definition.id.indexOf(".") + 1);
      // The dsh host guard sees only the published name plus the action; this
      // is the one view both guards must agree on.
      expect(coordinatorSeatCommandFor(foldedFamilyToolName(definition.cli.path[0]!), action)).toBe(definition.id);
    }
  });

  test("covers the workflow family except its one declared leaf read, and every seat-establishing command", () => {
    const ids = seatIds();
    for (const definition of getCommandDefinitions().filter((entry) => entry.cli.path[0] === "workflow" && entry.id !== "workflow.status")) {
      expect(ids).toContain(definition.id);
    }
    for (const id of [
      "plan.run",
      "plan.done",
      "session.run",
      "workflow.resume",
      "workflow.close",
      "workflow.cleanup",
      "workflow-note.append",
      "iteration.run",
      "worktree.register",
    ]) {
      expect(ids).toContain(id);
    }
  });

  test("keeps the leaf's plan-row route and the reads reachable", () => {
    for (const id of [
      "plan.prepare",
      "plan.progress",
      "plan.show",
      "plan.status",
      "plan.issue-add",
      "plan.issue-close",
      "workflow-note.coverage",
      "workflow.status",
      "issue.add",
      "iteration.status",
      "iteration.next",
      "iteration.push-check",
      "worktree.verify",
      "schema",
    ]) {
      expect(isCoordinatorSeatCommand(id)).toBe(false);
    }
  });

  // The published leaf contract (`mstar-dispatch-gates` § Leaf command
  // contract): every action NOT in this table is refused for a leaf. A new
  // coordinator verb that lands inside a seat family must update this table
  // and the skill in the same change, so it cannot silently enter the leaf's
  // reachable set.
  const LEAF_ACTIONS_BY_FAMILY: Readonly<Record<string, readonly string[]>> = {
    workflow: ["status"],
    "workflow-note": [],
    plan: ["prepare", "progress", "issue-add", "issue-close", "status"],
    session: [],
    iteration: ["status", "next", "push-check"],
    worktree: ["verify", "qc-alignment", "cleanup"],
  };

  test("publishes the leaf contract as the complement of the seat set over every seat-bearing family", () => {
    for (const [family, expected] of Object.entries(LEAF_ACTIONS_BY_FAMILY)) {
      const leaf = getCommandDefinitions()
        .filter((definition) => familyOf(definition) === family && !isSeatDefinition(definition))
        .map((definition) => definition.id.slice(definition.id.indexOf(".") + 1));
      expect({ family, leaf }).toEqual({ family, leaf: expected });
    }
  });

  test("answers undefined for an unknown tool, action or action type", () => {
    expect(coordinatorSeatCommandFor("mstar_workflow", "nope")).toBeUndefined();
    expect(coordinatorSeatCommandFor("mstar_nope", "append")).toBeUndefined();
    expect(coordinatorSeatCommandFor("mstar_plan", 7)).toBeUndefined();
  });
});
