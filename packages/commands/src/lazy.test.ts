import { describe, expect, test } from "bun:test";
import { commandFamiliesFor, commandFamilyLoaders, commandFamilyTokens, type CommandFamily } from "./lazy.js";
import { getCommandDefinitions } from "./definitions.js";
import { getSchemaCommandDefinitions } from "./families/schema.js";

/**
 * see packages/commands/src/lazy.ts (commandFamilyLoaders) — the lazy entry and
 * the canonical catalogue must describe ONE command set: a family added to
 * `definitions.ts` without a loader would register for no token and disappear
 * from `--help`, and a family whose CLI root no longer matches its declared
 * tokens would register under the wrong invocation. Both halves are compared
 * here, so startup itself never rebuilds descriptors to check them.
 */
const FAMILIES = Object.keys(commandFamilyLoaders) as CommandFamily[];

type Loader = () => Promise<readonly { id: string; cli: { path: readonly string[] } }[]>;

/** see packages/commands/src/lazy.ts (commandFamilyLoaders) — routed ids and defects. */
async function routedIds(loaders: Readonly<Record<string, Loader>> = commandFamilyLoaders): Promise<{ ids: Set<string>; failures: string[] }> {
  const ids = new Set<string>();
  const failures: string[] = [];
  for (const family of Object.keys(loaders)) {
    for (const definition of await loaders[family]!()) {
      if (ids.has(definition.id)) failures.push(`${definition.id}: routed by more than one family`);
      ids.add(definition.id);
      const root = definition.cli.path[0] ?? "";
      if (!commandFamilyTokens[family as CommandFamily]?.includes(root)) {
        failures.push(`${definition.id}: family ${family} declares no CLI token ${root}`);
      }
    }
  }
  return { ids, failures };
}

/**
 * see packages/commands/src/families/schema.ts (getSchemaCommandDefinitions) —
 * routed ids PLUS the schema family's own ids, compared with the canonical ids
 * in both directions: definitions.ts appends the schema family rather than
 * loading it, so dropping that append must surface as unmatched ids.
 */
async function routingGaps(loaders: Readonly<Record<string, Loader>> = commandFamilyLoaders, schemaAppend = true): Promise<{ unrouted: string[]; phantom: string[]; failures: string[] }> {
  const routed = await routedIds(loaders);
  const canonical = getCommandDefinitions();
  const schemaIds = schemaAppend ? getSchemaCommandDefinitions(canonical).map((definition) => definition.id) : [];
  const canonicalIds = new Set(canonical.map((definition) => definition.id));
  const complete = new Set([...routed.ids, ...schemaIds]);
  return {
    unrouted: [...canonicalIds].filter((id) => !complete.has(id)),
    phantom: [...complete].filter((id) => !canonicalIds.has(id)),
    failures: routed.failures,
  };
}

describe("lazy family registry agrees with the canonical catalogue", () => {
  test("every declared token selects its family, and every routed definition sits under its family's tokens", async () => {
    const routed = await routedIds();
    expect(routed.failures).toEqual([]);
    expect(routed.ids.size).toBeGreaterThan(0);
    for (const family of FAMILIES) {
      for (const token of commandFamilyTokens[family]) {
        expect(commandFamiliesFor(token)).toContain(family);
      }
    }
    expect(commandFamiliesFor("frobnicate")).toEqual([]);
    expect(commandFamiliesFor("pr-review")).toEqual([]);
    expect(commandFamiliesFor("migrate")).toEqual([]);
    for (const retired of ["compound", "design-md", "dispatch", "qc", "skill", "plugin"]) {
      expect(commandFamiliesFor(retired)).toEqual([]);
    }
  });

  test("every declared token resolves to at least one routed definition under that family", async () => {
    for (const family of FAMILIES) {
      const definitions = await commandFamilyLoaders[family]();
      const roots = new Set(definitions.map((definition) => definition.cli.path[0] ?? ""));
      for (const token of commandFamilyTokens[family]) {
        expect(roots.has(token), `family ${family} declares token ${token} with no matching command definition`).toBe(true);
      }
    }
  });

  test("routed ids plus the schema family's own ids equal the canonical ids, both ways", async () => {
    expect(await routingGaps()).toEqual({ unrouted: [], phantom: [], failures: [] });

    // see packages/commands/src/definitions.ts (getCommandDefinitions): dropping
    // the schema append leaves exactly the schema commands unmatched.
    const schemaIds = getSchemaCommandDefinitions(getCommandDefinitions()).map((definition) => definition.id);
    expect(schemaIds.length).toBeGreaterThan(0);
    const withoutAppend = await routingGaps(commandFamilyLoaders, false);
    expect([...withoutAppend.unrouted].sort()).toEqual([...schemaIds].sort());
    expect(withoutAppend.phantom).toEqual([]);
  });

  test("a family missing from the routing is reported, not inferred away", async () => {
    // see packages/commands/src/lazy.ts (commandFamilyLoaders): dropping one real
    // family must surface its ids as `unrouted`, not as a silent remainder.
    const withoutPlan = Object.fromEntries(Object.entries(commandFamilyLoaders).filter(([family]) => family !== "plan"));
    const gaps = await routingGaps(withoutPlan);
    expect(gaps.unrouted).toEqual(expect.arrayContaining(["plan.prepare", "plan.progress"]));
    expect(gaps.phantom).toEqual([]);

    // see packages/commands/src/definitions.ts (getCommandDefinitions): a route
    // publishing an id the catalogue does not own is reported from the other side.
    const phantomRoute = { plan: async () => [{ id: "plan.not-a-command", cli: { path: ["plan"] } }] } as unknown as Record<string, Loader>;
    const phantomGaps = await routingGaps(phantomRoute);
    expect(phantomGaps.phantom).toEqual(["plan.not-a-command"]);
  });
});
