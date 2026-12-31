import { describe, expect, test } from "bun:test";
import { RETIRED_CLI_COMMAND, argvFailure, extractCliGrammar } from "./cli-grammar";

const grammar = extractCliGrammar();

describe("extractCliGrammar", () => {
  test("builds live verbs, flags, options and positional choices from the command catalogue", () => {
    expect(grammar.verbs.has("run archive")).toBe(true);
    expect(grammar.verbs.has("verify resolve-memo")).toBe(true);
    expect(grammar.flagsByVerb.get("run archive")?.has("--run")).toBe(true);
    expect(grammar.flagsByVerb.get("run archive")?.has("--outcome")).toBe(true);
    expect(grammar.positionalsByVerb?.get("audit scan")?.[0]?.choices).toEqual(["secret-scan", "supply-chain"]);
    expect(grammar.booleanFlagsByVerb?.get("status snapshot")?.has("--pending")).toBe(true);
    expect(grammar.flagsByVerb.get("run archive")?.has("--help")).toBe(true);
  });
});

describe("argvFailure", () => {
  test("validates required positionals and the -- terminator", () => {
    expect(argvFailure(["mstar", "planboard", "add"], grammar)).toMatch(/missing a required positional argument/);
    expect(argvFailure(["mstar", "planboard", "add", "--", "text"], grammar)).toBeUndefined();
    expect(argvFailure(["mstar", "planboard", "add", "--", "--bogus"], grammar)).toBeUndefined();
  });

  test("validates flags, option values and boolean options", () => {
    expect(argvFailure(["mstar", "issue", "add", "--run"], grammar)).toMatch(/unsupported option --run/);
    expect(argvFailure(["mstar", "run", "archive", "--run"], grammar)).toMatch(/option value for --run/);
    expect(argvFailure(["mstar", "run", "archive", "--run", "r1", "--outcome", "completed", "--reason", "done"], grammar)).toBeUndefined();
    expect(argvFailure(["mstar", "status", "snapshot", "--pending", "true"], grammar)).toMatch(/boolean flag --pending/);
    expect(argvFailure(["mstar", "status", "snapshot", "--pending"], grammar)).toBeUndefined();
  });
});

describe("RETIRED_CLI_COMMAND", () => {
  test("is anchored at a CLI token boundary and ignores hyphenated non-command prefixes", () => {
    const text = "my-mstar store init; mstar-harness store upgrade; mstar-harness store init";
    expect([...text.matchAll(RETIRED_CLI_COMMAND)].map((match) => match[0])).toEqual(["mstar-harness store init"]);
  });

  test("covers retired families and subcommands without matching the live store upgrade", () => {
    const text = [
      "mstar plan prepare",
      "mstar store init",
      "mstar workflow lifecycle",
      "mstar session run",
      "mstar persist get",
      "mstar sdd workspace",
      "mstar iteration next",
      "mstar store upgrade",
      "mstar planboard add",
    ].join(" ");
    expect([...text.matchAll(RETIRED_CLI_COMMAND)].map((match) => match[0])).toEqual([
      "mstar plan prepare",
      "mstar store init",
      "mstar workflow",
      "mstar session",
      "mstar persist",
      "mstar sdd",
      "mstar iteration",
    ]);
  });
});
