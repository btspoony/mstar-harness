import { describe, test } from "bun:test";
import { getCommandDefinitions } from "../src/definitions.js";
import type { CommandDefinition } from "../src/types.js";
import { assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

const NAVIGATION_FAMILIES: ReadonlyArray<readonly [string, (definition: CommandDefinition) => boolean]> = [
  ["pr", (definition) => definition.cli.path[0] === "pr"],
  [
    "process",
    (definition) =>
      (definition.cli.path[0] === "sdd" || definition.cli.path[0] === "worktree")
      && ["sdd.exec", "worktree.cleanup"].includes(definition.id),
  ],
  ["report", (definition) => definition.cli.path[0] === "harness" && definition.id === "harness.report"],
  ["review", (definition) => definition.cli.path[0] === "review"],
  ["store-remote-outbox", (definition) => definition.id.startsWith("store.collaboration.remote.outbox-")],
  ["persist", (definition) => definition.cli.path[0] === "persist"],
  ["status", (definition) => definition.cli.path[0] === "status"],
  ["issue", (definition) => definition.cli.path[0] === "issue"],
  ["milestone", (definition) => definition.cli.path[0] === "milestone"],
  ["iteration", (definition) => definition.cli.path[0] === "iteration"],
];

describe("navigation family classifications", () => {
  test.each(NAVIGATION_FAMILIES)("%s outcomes have explicit wrapped classifications", (_family, predicate) => {
    const ids = getCommandDefinitions().filter(predicate).map((definition) => definition.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });
});
