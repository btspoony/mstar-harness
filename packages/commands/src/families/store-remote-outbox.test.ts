import { describe, test } from "bun:test";
import { getCommandDefinitions } from "../definitions.js";
import { assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

describe("store remote outbox navigation", () => {
  test("every outbox command outcome has an explicit wrapped classification", () => {
    const ids = getCommandDefinitions()
      .filter((definition) => definition.id.startsWith("store.collaboration.remote.outbox-"))
      .map((definition) => definition.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });
});
