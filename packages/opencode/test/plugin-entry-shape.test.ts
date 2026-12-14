/**
 * OpenCode plugin entry shape — default export must be a v1 PluginModule
 * (`{ server }`) so OpenCode does not treat helper function exports as plugins.
 *
 * Regression: without this, `validateStatusWrite` / `validateDispatchAssignment`
 * were invoked with PluginInput, returned `null`, and OpenCode logged
 * `plugin config hook failed: null is not an object (evaluating 'N.config')`.
 */
import { describe, expect, test } from "bun:test";
import { version } from "../package.json";
import pluginModule, {
  MorningStarHarnessPlugin,
  validateDispatchAssignment,
  validateStatusWrite,
} from "../src/mstar.js";

describe("OpenCode plugin module entry", () => {
  test("default export is PluginModule with server === MorningStarHarnessPlugin", () => {
    expect(pluginModule).toBeDefined();
    expect(typeof pluginModule).toBe("object");
    expect(pluginModule).not.toBeNull();
    expect(typeof pluginModule.server).toBe("function");
    expect(pluginModule.server).toBe(MorningStarHarnessPlugin);
  });

  test("helpers stay callable but must not be treated as the plugin entry", async () => {
    // Simulates what OpenCode would observe if it fell through to getLegacyPlugins:
    // calling validators with a PluginInput-shaped object must not throw, and
    // validateStatusWrite must return null (not a Hooks object).
    const fakePluginInput = {
      client: {},
      directory: "/tmp",
      worktree: "/tmp",
      project: {},
    };
    expect(await validateStatusWrite(fakePluginInput as unknown as string)).toBeNull();
    expect(validateDispatchAssignment(fakePluginInput as unknown as string)).toEqual({
      ok: true,
      violations: [],
    });
  });

  test("server() returns real hooks with config", async () => {
    const hooks = await pluginModule.server();
    expect(typeof hooks.config).toBe("function");
    expect(typeof hooks["tool.execute.before"]).toBe("function");
  });
  test("config hook injects the CLI MCP server without dropping user servers", async () => {
    const hooks = await pluginModule.server();
    const config: Parameters<NonNullable<typeof hooks.config>>[0] = {
      mcp: { existing: { type: "local", command: ["node", "other"] } },
    };

    await hooks.config?.(config);

    expect(config.mcp?.existing).toEqual({ type: "local", command: ["node", "other"] });
    expect(config.mcp?.["morning-star"]).toEqual({
      type: "local",
      command: ["npx", "-y", `@mstar-harness/cli@${version}`, "mcp"],
      enabled: true,
    });
  });
  // Same keep-tail rule as the CLI's pinServer (packages/cli/src/adapters/opencode.ts):
  // the operator's launcher arguments after `mcp` are not the plugin's to rewrite.
  test.each([["--profile", "full"], ["--profile=full"]])(
    "config hook refreshes the version spec but keeps the launcher tail (%s)",
    async (...tail: string[]) => {
      const hooks = await pluginModule.server();
      const config: Parameters<NonNullable<typeof hooks.config>>[0] = {
        mcp: {
          "morning-star": {
            type: "local",
            command: ["npx", "-y", "@mstar-harness/cli@0.0.0", "mcp", ...tail],
            enabled: true,
          },
        },
      };

      await hooks.config?.(config);

      expect(config.mcp?.["morning-star"]).toEqual({
        type: "local",
        command: ["npx", "-y", `@mstar-harness/cli@${version}`, "mcp", ...tail],
        enabled: true,
      });
    },
  );
  test("a foreign morning-star command is replaced by the canonical launcher", async () => {
    const hooks = await pluginModule.server();
    const config: Parameters<NonNullable<typeof hooks.config>>[0] = {
      mcp: { "morning-star": { type: "local", command: ["node", "/opt/other.js"], enabled: false } },
    };

    await hooks.config?.(config);

    expect(config.mcp?.["morning-star"]).toEqual({
      type: "local",
      command: ["npx", "-y", `@mstar-harness/cli@${version}`, "mcp"],
      enabled: true,
    });
  });
});
