import { describe, expect, test } from "bun:test";
import { CLI_ONLY_COMMANDS, cliOnlyRefusalFor, isCliOnlyCommand } from "./cli-only.js";
import { getCommandDefinitions } from "./definitions.js";

/**
 * see packages/commands/src/cli-only.ts — the declaration and the catalogue
 * must name the same commands. A `store.*` command missing from the declaration
 * would publish itself on MCP with no CLI-only refusal, and a declaration entry
 * with no command would publish a refusal for something that does not exist.
 */
describe("CLI-only declaration", () => {
  test("declares every store-level command, and nothing else", () => {
    const storeIds = getCommandDefinitions().map(({ id }) => id).filter((id) => id.startsWith("store."));
    expect(storeIds.length).toBeGreaterThan(0);
    expect([...storeIds].sort()).toEqual(Object.keys(CLI_ONLY_COMMANDS).sort());
    for (const id of storeIds) expect([id, isCliOnlyCommand(id)]).toEqual([id, true]);
  });

  test("names each command's verbatim CLI spelling", () => {
    const byId = new Map(getCommandDefinitions().map((definition) => [definition.id, definition]));
    for (const [id, { cli }] of Object.entries(CLI_ONLY_COMMANDS)) {
      expect([id, cli]).toEqual([id, `mstar ${byId.get(id)!.cli.path.join(" ")}`]);
    }
  });

  test("refuses by name with the command's own CLI route", () => {
    for (const [id, { cli }] of Object.entries(CLI_ONLY_COMMANDS)) {
      const refusal = cliOnlyRefusalFor(id);
      expect(refusal).toMatchObject({ command: id, status: "refused", code: `${id}.cli-only`, exitCode: 1 });
      if (refusal?.status !== "refused") throw new Error(`${id} publishes no refusal`);
      expect(refusal.details).toMatchObject({ transport: "cli", cli });
      // see packages/commands/src/cli-only.ts — the refusal names the command's own spelling
      // and recovers through a runnable CLI route (the linter proves each one; one deep path
      // recovers through `mstar schema --command` because its last token is an action word
      // the static reader cannot parse inside prose).
      expect(refusal.message).toContain(cli);
      expect(String(refusal.details?.recovery)).toContain("mstar ");
    }
    expect(cliOnlyRefusalFor("plan.progress")).toBeUndefined();
  });
});
