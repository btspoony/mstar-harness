import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AGY_PLUGIN_NAME,
  detectAgyPluginVersion,
  diagnoseAgyHost,
  parseAgyInstalledPlugins,
} from "../src/host-health/agy.js";

const tempRoots: string[] = [];

afterEach(() => {
  for (const dir of tempRoots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeHome(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "agy-health-"));
  tempRoots.push(dir);
  return dir;
}

describe("parseAgyInstalledPlugins", () => {
  test("extracts object entries from JSON array", () => {
    const entries = parseAgyInstalledPlugins(JSON.stringify([
      { name: AGY_PLUGIN_NAME, enabled: true, version: "0.0.0-synthetic" },
      "ignored",
      null,
    ]));
    expect(entries).toHaveLength(1);
    expect(entries[0]?.name).toBe(AGY_PLUGIN_NAME);
  });
});

describe("detectAgyPluginVersion", () => {
  test("reads version from installed .antigravity-plugin/plugin.json", () => {
    const home = makeHome();
    const pluginRoot = path.join(home, ".gemini", "config", "plugins", AGY_PLUGIN_NAME);
    mkdirSync(path.join(pluginRoot, ".antigravity-plugin"), { recursive: true });
    writeFileSync(path.join(pluginRoot, ".antigravity-plugin", "plugin.json"), JSON.stringify({ version: "0.0.0-synthetic" }));
    expect(detectAgyPluginVersion(home)).toBe("0.0.0-synthetic");
  });

  test("returns null when plugin is absent", () => {
    expect(detectAgyPluginVersion(makeHome())).toBeNull();
  });
});

describe("diagnoseAgyHost", () => {
  test("reports missing agy binary with install hint", () => {
    const result = diagnoseAgyHost(() => {
      throw new Error("ENOENT");
    }, makeHome());
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("agy CLI not found on PATH");
  });

  test("reports missing plugin installation", () => {
    const result = diagnoseAgyHost((args) => (args[0] === "--version" ? "agy 1.0" : "[]"), makeHome());
    expect(result.errors.some((e) => e.includes("is not installed in agy"))).toBe(true);
  });

  test("reports disabled plugin and missing directories", () => {
    const home = makeHome();
    const pluginRoot = path.join(home, ".gemini", "config", "plugins", AGY_PLUGIN_NAME);
    mkdirSync(pluginRoot, { recursive: true });
    const result = diagnoseAgyHost(
      (args) => args[0] === "--version"
        ? "agy 1.0"
        : JSON.stringify([{ name: AGY_PLUGIN_NAME, enabled: false, version: "0.0.0-synthetic", path: pluginRoot }]),
      home,
    );
    expect(result.errors.some((e) => e.includes("disabled"))).toBe(true);
    expect(result.errors.some((e) => e.includes("Missing installed plugin skills directory"))).toBe(true);
    expect(result.errors.some((e) => e.includes("Missing installed plugin agents directory"))).toBe(true);
    expect(result.errors.some((e) => e.includes("Missing installed plugin hooks config"))).toBe(true);
    expect(result.errors.some((e) => e.includes("Missing installed plugin MCP config"))).toBe(true);
  });

  test("passes cleanly when plugin is installed, enabled, and complete (including custom plugin path)", () => {
    const home = makeHome();
    const pluginRoot = path.join(home, ".gemini", "config", "plugins", "custom-install-dir");
    mkdirSync(path.join(pluginRoot, "skills"), { recursive: true });
    mkdirSync(path.join(pluginRoot, "agents"), { recursive: true });
    writeFileSync(path.join(pluginRoot, "hooks.json"), "{}");
    writeFileSync(path.join(pluginRoot, "mcp_config.json"), "{}");
    const result = diagnoseAgyHost(
      (args) => args[0] === "--version"
        ? "agy 1.0"
        : JSON.stringify([{ name: AGY_PLUGIN_NAME, enabled: true, version: "0.0.0-synthetic", path: pluginRoot }]),
      home,
    );
    expect(result.location).toBe(pluginRoot);
    expect(result.errors).toEqual([]);
  });
});
