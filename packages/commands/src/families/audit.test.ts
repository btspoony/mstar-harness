import { describe, test } from "bun:test";
import { getCommandDefinitions } from "../definitions.js";
import { assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

describe("audit family navigation", () => {
  test("every outcome has an explicit wrapped classification", () => {
    const ids = getCommandDefinitions().filter((definition) => definition.cli.path[0] === "audit").map((definition) => definition.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });
});
