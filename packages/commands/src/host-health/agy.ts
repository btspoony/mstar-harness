import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PLUGIN_VERSION_SHAPE_RE } from "./plugin-version-alignment.js";

export const AGY_BIN = "agy";
export const AGY_PLUGIN_NAME = "morning-star-harness";
export const AGY_INSTALL_HINT =
  "Install the Antigravity CLI (https://antigravity.google), ensure `agy` is on PATH, then re-run init.";

export type AgyCommandRunner = (args: string[]) => string;
export type AgyDoctorResult = { location: string; errors: string[]; notes: string[] };

export function agyPluginsRoot(home: string = os.homedir()): string {
  return path.join(home, ".gemini", "config", "plugins");
}

export function agyPluginInstallPath(home: string = os.homedir()): string {
  return path.join(agyPluginsRoot(home), AGY_PLUGIN_NAME);
}

/** Parse `agy plugin list --json` into object entries; malformed output throws. */
export function parseAgyInstalledPlugins(dump: string): Array<Record<string, unknown>> {
  const parsed = JSON.parse(dump) as unknown;
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (entry): entry is Record<string, unknown> =>
      entry !== null && typeof entry === "object" && !Array.isArray(entry),
  );
}

function readAgyManifestVersion(pluginRoot: string): string | null {
  for (const rel of [".antigravity-plugin/plugin.json", "plugin.json", "package.json"]) {
    let raw: string;
    try {
      raw = fs.readFileSync(path.join(pluginRoot, rel), "utf8");
    } catch {
      continue;
    }
    try {
      const parsed = JSON.parse(raw) as { version?: unknown };
      if (typeof parsed.version === "string" && PLUGIN_VERSION_SHAPE_RE.test(parsed.version.trim())) {
        return parsed.version.trim();
      }
    } catch {
      // Malformed manifest is an absent version candidate.
    }
  }
  return null;
}

/** Discover the installed Antigravity CLI plugin version from the plugin root or CLI listing. */
export function detectAgyPluginVersion(
  home: string = os.homedir(),
  runAgy?: AgyCommandRunner,
): string | null {
  if (runAgy !== undefined) {
    try {
      const entries = parseAgyInstalledPlugins(runAgy(["plugin", "list", "--json"]));
      const match = entries.find((entry) => entry.name === AGY_PLUGIN_NAME);
      if (match) {
        const version = typeof match.version === "string" ? match.version.trim() : "";
        if (PLUGIN_VERSION_SHAPE_RE.test(version)) return version;
        if (typeof match.path === "string" && match.path.trim() !== "") {
          const fromPath = readAgyManifestVersion(match.path);
          if (fromPath !== null) return fromPath;
        }
      }
    } catch {
      // Fall back to the standard plugin directory below.
    }
  }
  return readAgyManifestVersion(agyPluginInstallPath(home));
}

function isAgyAvailable(probe: () => unknown): boolean {
  try {
    probe();
    return true;
  } catch {
    return false;
  }
}

/** Assemble read-only Antigravity CLI doctor findings from the CLI probe and installed plugin tree. */
export function diagnoseAgyHost(
  runAgy: AgyCommandRunner,
  home: string = os.homedir(),
): AgyDoctorResult {
  let location = agyPluginInstallPath(home);
  const errors: string[] = [];
  const notes: string[] = [];

  if (!isAgyAvailable(() => runAgy(["--version"]))) {
    errors.push(`${AGY_BIN} CLI not found on PATH. ${AGY_INSTALL_HINT}`);
    return { location, errors, notes };
  }

  try {
    const entries = parseAgyInstalledPlugins(runAgy(["plugin", "list", "--json"]));
    const entry = entries.find((candidate) => candidate.name === AGY_PLUGIN_NAME);
    if (entry === undefined) {
      errors.push(
        `Plugin ${AGY_PLUGIN_NAME} is not installed in ${AGY_BIN} (run \`mstar-harness init --target agy\`, or \`${AGY_BIN} plugin install https://github.com/btspoony/mstar-harness\`).`,
      );
      return { location, errors, notes };
    }
    if (entry.enabled === false) {
      errors.push(
        `Plugin ${AGY_PLUGIN_NAME} is installed in ${AGY_BIN} but disabled (run \`${AGY_BIN} plugin enable ${AGY_PLUGIN_NAME}\`).`,
      );
    }
    const pluginPath = typeof entry.path === "string" && entry.path.trim() !== "" ? entry.path : location;
    location = pluginPath;
    const agentsDir = path.join(pluginPath, "agents");
    const skillsDir = path.join(pluginPath, "skills");
    const hooksConfig = path.join(pluginPath, "hooks.json");
    const mcpConfig = path.join(pluginPath, "mcp_config.json");
    if (!fs.existsSync(skillsDir)) {
      errors.push(`Missing installed plugin skills directory: ${skillsDir}`);
    }
    if (!fs.existsSync(agentsDir)) {
      errors.push(`Missing installed plugin agents directory: ${agentsDir}`);
    }
    if (!fs.existsSync(hooksConfig)) {
      errors.push(`Missing installed plugin hooks config: ${hooksConfig}`);
    }
    if (!fs.existsSync(mcpConfig)) {
      errors.push(`Missing installed plugin MCP config: ${mcpConfig}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errors.push(`Could not query ${AGY_BIN} plugin list: ${message}`);
  }

  return { location, errors, notes };
}
