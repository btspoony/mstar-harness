import { existsSync, readFileSync } from "node:fs";
import { describe, expect, test } from "bun:test";
import { VERSION_SURFACES } from "./release-surfaces.ts";

const root = new URL("../", import.meta.url);

function readJson(path: string): Record<string, unknown> {
  return JSON.parse(readFileSync(new URL(path, root), "utf8")) as Record<string, unknown>;
}

describe("StepCode plugin manifest", () => {
  test("declares the resources and MCP server StepCode can load", () => {
    const manifest = readJson("step.plugin.json");
    const version = readJson("package.json").version;

    expect(manifest.id).toBe("morning-star-harness");
    expect(manifest.name).toBe("Morning Star Harness");
    expect(manifest.version).toBe(version);
    expect(manifest.skills).toEqual(["./skills/"]);
    expect(manifest.agents).toEqual(["./agents/"]);
    expect(manifest.commands).toEqual(["./commands/"]);
    expect(manifest.entry).toBeUndefined();

    const servers = manifest.mcpServers as Record<string, { command?: string; args?: string[] }>;
    expect(servers["morning-star"].command).toBe("npx");
    expect(servers["morning-star"].args).toContain(`@mstar-harness/cli@${version}`);
    expect(servers["morning-star"].args).toContain("mcp");
    for (const directory of ["skills", "agents", "commands"]) {
      expect(existsSync(new URL(`${directory}/`, root))).toBe(true);
    }
  });

  test("ships a local-source marketplace entry StepCode can install", () => {
    const marketplace = readJson(".step-plugin/marketplace.json");
    const version = readJson("package.json").version;
    const plugins = marketplace.plugins as Array<Record<string, unknown>>;

    expect(marketplace.name).toBe("mstar-local");
    expect(marketplace.owner).toEqual(readJson(".claude-plugin/marketplace.json").owner);
    expect(plugins).toHaveLength(1);
    expect(plugins[0]).toMatchObject({
      name: "morning-star-harness",
      version,
      source: ".",
    });
  });

  test("participates in release version alignment", () => {
    expect(VERSION_SURFACES).toContainEqual({ label: "StepCode plugin", path: "step.plugin.json" });
    expect(VERSION_SURFACES).toContainEqual({
      label: "StepCode marketplace manifest",
      path: ".step-plugin/marketplace.json",
      versionPath: "plugins.0.version",
    });
  });
});
