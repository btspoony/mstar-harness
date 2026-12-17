import { describe, expect, test } from "bun:test";
import { getCommandDefinitions } from "./definitions.js";
import { BINDING_THROUGH_ACTIONS, actionOf, actsThroughBinding, familyOf, foldedFamilyToolName, isSeatDefinition } from "./coordinator-seat.js";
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
      "workflow.note",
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
      "plan.findings-cleanup",
      "issue.tech-debt",
      "workflow.status",
      "issue.add",
      "iteration.status",
      "iteration.next",
      "iteration.push-check",
      "worktree.verify",
      "schema",
      "audit.validate",
    ]) {
      expect(isCoordinatorSeatCommand(id)).toBe(false);
    }
  });

  // see skills/mstar-dispatch-gates/SKILL.md — the leaf set is the whole catalogue minus isSeatDefinition;
  // this table records, per seat-bearing family, the actions that stay leaf-reachable.
  const LEAF_ACTIONS_BY_FAMILY: Readonly<Record<string, readonly string[]>> = {
    workflow: ["status"],
    plan: ["prepare", "progress", "issue-add", "issue-close", "status", "findings-cleanup"],
    session: ["origin"],
    iteration: ["status", "next", "push-check", "planboard"],
    worktree: ["verify", "qc-alignment", "cleanup"],
  };

  test("publishes the leaf contract as the complement of the seat set over every seat-bearing family", () => {
    const definitions = getCommandDefinitions();
    const leafByFamily: Record<string, string[]> = {};
    for (const family of new Set(definitions.filter(isSeatDefinition).map(familyOf))) {
      leafByFamily[family] = definitions
        .filter((definition) => familyOf(definition) === family && !isSeatDefinition(definition))
        .map((definition) => actionOf(definition.id))
        .sort();
    }
    expect(leafByFamily).toEqual(
      Object.fromEntries(Object.entries(LEAF_ACTIONS_BY_FAMILY).map(([family, actions]) => [family, [...actions].sort()])),
    );
    expect(
      definitions
        .filter((definition) => !isSeatDefinition(definition) && definition.cli.options.some((option) => option.context === "sessionId"))
        .map((definition) => definition.id)
        .sort(),
    ).toEqual(["plan.issue-add", "plan.issue-close", "plan.prepare", "plan.progress", "status.validate"]);
  });

  test("binding-through actions are published and disjoint from the coordinator-seat rule", () => {
    const definitions = new Map(getCommandDefinitions().map((definition) => [definition.id, definition]));
    for (const id of BINDING_THROUGH_ACTIONS) {
      const definition = definitions.get(id);
      expect(definition, id).toBeDefined();
      expect(isSeatDefinition(definition!), id).toBe(false);
      expect(isCoordinatorSeatCommand(id), id).toBe(false);
      expect(actsThroughBinding(id), id).toBe(true);
    }
    expect(actsThroughBinding("plan.run")).toBe(false);
    expect(actsThroughBinding("workflow.resume")).toBe(false);
  });

  test("answers undefined for an unknown tool, action or action type", () => {
    expect(coordinatorSeatCommandFor("mstar_workflow", "nope")).toBeUndefined();
    expect(coordinatorSeatCommandFor("mstar_nope", "append")).toBeUndefined();
    expect(coordinatorSeatCommandFor("mstar_plan", 7)).toBeUndefined();
  });
});
