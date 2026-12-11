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

  /**
   * see packages/commands/src/families/store.ts (requireInputs) — inputs the
   * executor refuses without even though the definition leaves them optional.
   * Derived by reading every `requireInputs`/`required` call in store.ts,
   * store-remote-outbox.ts and `executeCollaboration`/`executeRemote`; a
   * command whose execution gains a required input belongs in this table
   * beside its recovery.
   */
  const EXECUTOR_REQUIRED: Readonly<Record<string, readonly string[]>> = {
    "store.upgrade": ["--operator"],
    "store.activate": ["--manifest", "--operator"],
    "store.retire": ["--manifest"],
    "store.composite-abandon": ["--operation", "--operator", "--reason"],
    "store.collaboration.apply": ["--harness", "--manifest"],
    "store.collaboration.activate": ["--harness", "--manifest", "--operator", "--attestation"],
    "store.collaboration.restore": ["--harness", "--backup", "--operator", "--attestation"],
    "store.collaboration.remote.bind": ["--harness", "--input"],
    "store.collaboration.remote.observe": ["--harness", "--input"],
    "store.collaboration.remote.migrate-dispatch": ["--harness", "--operation", "--batch", "--next"],
  };

  test("every recovery names the flags the command's execution requires", () => {
    // see packages/commands/src/families/store.ts (requireInputs) — the recovery
    // must be runnable as written: a declared-required option and an
    // execution-required input both have to appear, or the caller discovers the
    // omission only after running the command.
    const byId = new Map(getCommandDefinitions().map((definition) => [definition.id, definition]));
    for (const id of Object.keys(CLI_ONLY_COMMANDS)) {
      const refusal = cliOnlyRefusalFor(id);
      if (refusal?.status !== "refused") throw new Error(`${id} publishes no refusal`);
      const recovery = String(refusal.details?.recovery);
      const declared = byId.get(id)!.cli.options.filter((option) => option.required).map((option) => option.flags.split(" ")[0]!);
      for (const flag of [...declared, ...(EXECUTOR_REQUIRED[id] ?? [])]) expect([id, flag, recovery.includes(flag)]).toEqual([id, flag, true]);
    }
  });

  test("a conditional recovery publishes one complete command per mode", () => {
    // see packages/commands/src/cli-only.ts — a mode gated by mutually exclusive
    // options needs a whole invocation per branch, not a shared suffix: the caller
    // must be able to run either line as printed.
    const conditional: Readonly<Record<string, readonly string[]>> = {
      "store.collaboration.remote.migrate-dispatch": ["--operation", "--batch", "--next"],
      "store.collaboration.remote.outbox-dispatch": ["--operation", "--input"],
    };
    for (const [id, flags] of Object.entries(conditional)) {
      const refusal = cliOnlyRefusalFor(id);
      if (refusal?.status !== "refused") throw new Error(`${id} publishes no refusal`);
      const recovery = String(refusal.details?.recovery);
      expect([id, (recovery.match(new RegExp(`mstar ${CLI_ONLY_COMMANDS[id]!.cli.slice("mstar ".length)}`, "g")) ?? []).length]).toEqual([id, 2]);
      for (const flag of flags) expect([id, flag, recovery.includes(flag)]).toEqual([id, flag, true]);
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
