import { describe, expect, test } from "bun:test";
import { executeCommand, getCommandDefinitions } from "../definitions.js";
import type { InvocationContext } from "../types.js";
import { assertClassifiedEnvelope, assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

const ids = getCommandDefinitions().filter((definition) => definition.cli.path[0] === "iteration").map((definition) => definition.id);

function context(spawn?: InvocationContext["effects"]["spawn"]): InvocationContext {
  return {
    cwd: process.cwd(), controlRoot: null, versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      readInput: async () => "", spawn: spawn ?? (async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" })),
      startDashboard: async () => { throw new Error("unused"); },
      startView: async () => { throw new Error("unused"); },
      openBrowser: async () => { throw new Error("unused"); },
    },
  };
}

describe("iteration family navigation", () => {
  test("every outcome has an explicit wrapped classification", () => {
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });

  test("iteration.push-check ok and refused outcomes carry navigation", async () => {
    const ok = await executeCommand("iteration.push-check", { iteration: "i1" }, context());
    expect(ok.status).toBe("ok");
    assertClassifiedEnvelope(ok);
    const refused = await executeCommand("iteration.push-check", { iteration: "i1", ciRunning: true }, context());
    expect(refused.status).toBe("refused");
    assertClassifiedEnvelope(refused);
  });

  test("iteration.push-check publishes the optional positive-integer pr input", () => {
    const definition = getCommandDefinitions().find((entry) => entry.id === "iteration.push-check");
    if (definition === undefined) throw new Error("iteration.push-check is not published");
    expect(definition.effects).toEqual(["read", "validate", "process"]);
    expect(definition.cli.options).toContainEqual(
      expect.objectContaining({ key: "pr", flags: "--pr <n>", required: false, help: expect.any(String) }),
    );
    const prOption = definition.cli.options.find((entry) => entry.key === "pr");
    expect(prOption?.help?.trim().length).toBeGreaterThan(0);
    expect(prOption?.help).not.toBe("pr");
    expect(definition.input.safeParse({ iteration: "i1", pr: 7 }).success).toBe(true);
    expect(definition.input.safeParse({ iteration: "i1", pr: 0 }).success).toBe(false);
    expect(definition.input.safeParse({ iteration: "i1", pr: 1.5 }).success).toBe(false);
    const prRequirements = definition.requirements?.filter((entry) => entry.name === "pr") ?? [];
    expect(prRequirements.map((entry) => entry.route).sort()).toEqual(["cli", "mcp"]);
    expect(prRequirements.every((entry) => entry.ownership === "caller" && entry.required === false)).toBe(true);
    expect(definition.description).toContain("with --pr");
  });

  test("iteration.push-check --pr refusals carry navigation", async () => {
    const activeGh = async (request: { argv: readonly string[] }) => {
      const endpoint = typeof request.argv[2] === "string" ? request.argv[2] : "";
      const body = request.argv[1] === "pr" && request.argv[2] === "view"
        ? { url: "https://github.com/acme/widget/pull/7", headRefOid: "bbbbbbb" }
        : endpoint.includes("/pulls/7/commits?")
          ? [{ sha: "bbbbbbb" }]
          : [{ name: "mstar-inspector review", status: "in_progress" }];
      return { exitCode: 0, signal: null, stdout: JSON.stringify(body), stderr: "" };
    };
    const active = await executeCommand("iteration.push-check", { iteration: "i1", pr: 7 }, context(activeGh));
    expect(active).toMatchObject({ status: "refused", code: "iteration.push-check.inspector-active" });
    assertClassifiedEnvelope(active);
    const unreadable = await executeCommand(
      "iteration.push-check", { iteration: "i1", pr: 7 },
      context(async () => { throw Object.assign(new Error("spawn gh ENOENT"), { name: "ENOENT" }); }),
    );
    expect(unreadable).toMatchObject({ status: "refused", code: "iteration.push-check.pr-unreadable" });
    assertClassifiedEnvelope(unreadable);
  });
});
