import { describe, expect, test } from "bun:test";
import {
  commandFamiliesFor,
  commandFamilyLoaders,
  commandFamilyTokens,
  loadAllCommandDefinitions,
  type CommandFamily,
} from "./lazy.js";
import { getCommandDefinitions } from "./definitions.js";

/**
 * see packages/commands/src/lazy.ts (commandFamilyLoaders) — the lazy entry and
 * the canonical catalogue must describe ONE command set: a family added to
 * `definitions.ts` without a loader would register for no token and disappear
 * from `--help`, and a family whose CLI root no longer matches its declared
 * tokens would register under the wrong invocation. Both halves are compared
 * here, so startup itself never rebuilds descriptors to check them.
 */
const FAMILIES = Object.keys(commandFamilyLoaders) as CommandFamily[];

describe("lazy family registry agrees with the canonical catalogue", () => {
  test("every declared token selects its family, and every definition sits under its family's tokens", async () => {
    const loaded = new Map<CommandFamily, readonly { id: string; cli: { path: readonly string[] } }[]>();
    for (const family of FAMILIES) {
      const definitions = await commandFamilyLoaders[family]();
      loaded.set(family, definitions);
      for (const definition of definitions) {
        const root = definition.cli.path[0] ?? "";
        expect({ id: definition.id, root, declared: commandFamilyTokens[family].includes(root) })
          .toEqual({ id: definition.id, root, declared: true });
      }
      for (const token of commandFamilyTokens[family]) {
        expect(commandFamiliesFor(token)).toContain(family);
      }
    }

    const fromFamilies = new Set([...loaded.values()].flat().map((definition) => definition.id));
    const schemaIds = new Set(getCommandDefinitions().filter((definition) => !fromFamilies.has(definition.id)).map((definition) => definition.id));
    expect(getCommandDefinitions().length).toBe(fromFamilies.size + schemaIds.size);
    // see packages/commands/src/families/schema.ts (getSchemaCommandDefinitions):
    // the schema family selects over the catalogue and publishes no other id.
    expect([...getCommandDefinitions()].filter((definition) => !fromFamilies.has(definition.id) && !schemaIds.has(definition.id))).toEqual([]);
  });

  test("an unclaimed token selects nothing, so the caller falls back to the catalogue", () => {
    expect(commandFamiliesFor("frobnicate")).toEqual([]);
    expect(commandFamiliesFor("issue")).toEqual(["issue"]);
    expect([...commandFamiliesFor("pr-review")].sort()).toEqual(["pr-review", "process"]);
  });

  test("loadAllCommandDefinitions returns the canonical array itself, not a second construction", async () => {
    const loaded = await loadAllCommandDefinitions();
    expect(loaded).toBe(getCommandDefinitions());
  });
});
