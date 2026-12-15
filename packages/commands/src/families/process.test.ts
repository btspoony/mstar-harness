import { describe, test } from "bun:test";
import { getCommandDefinitions } from "../definitions.js";
import { assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

describe("process family navigation", () => {
  test("every process outcome has an explicit wrapped classification", () => {
    const ids = getCommandDefinitions()
      .filter((definition) => definition.cli.path[0] === "sdd" || definition.cli.path[0] === "worktree")
      .map((definition) => definition.id)
      .filter((id) => ["sdd.exec", "worktree.cleanup"].includes(id));
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });
});
