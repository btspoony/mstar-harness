import fs from "node:fs";
import path from "node:path";
import { ompEntryVersion } from "./plugin-version-alignment.js";

const PACKAGE_NAMES: Record<string, true> = {
  "morning-star": true,
  "morning-star-harness": true,
  "github:btspoony/mstar-harness": true,
  "@mstar-harness/omp": true,
};
const SKILL_SMOKE = ["mstar-host", "mstar-harness-core", "pm", "drt"];
const COMMAND_SMOKE = ["iteration-start", "iteration-drive", "iteration-loop", "amazing-audit", "codebase-comment-cleanup"];

/** Parse `omp plugin list --json` output into flat npm + marketplace records. */
export function parseOmpPluginList(raw: string): Array<Record<string, unknown>> {
  const parsed = JSON.parse(raw) as unknown;
  if (Array.isArray(parsed)) return parsed as Array<Record<string, unknown>>;
  if (parsed && typeof parsed === "object") {
    const record = parsed as { plugins?: unknown; npm?: unknown; marketplace?: unknown };
    if (Array.isArray(record.plugins)) return record.plugins as Array<Record<string, unknown>>;
    const entries: Array<Record<string, unknown>> = [];
    for (const key of ["npm", "marketplace"] as const) {
      const group = record[key];
      if (Array.isArray(group)) {
        for (const item of group) {
          if (item && typeof item === "object") entries.push(item as Record<string, unknown>);
        }
      }
    }
    if (entries.length > 0) return entries;
  }
  return [];
}

/** Whether one `omp plugin list` entry is a Morning Star plugin record. */
export function isMorningStarPluginEntry(entry: Record<string, unknown>): boolean {
  const name = typeof entry.name === "string" ? entry.name : "";
  const pathValue = typeof entry.path === "string" ? entry.path : "";
  const manifest = entry.manifest && typeof entry.manifest === "object"
    ? entry.manifest as Record<string, unknown>
    : null;
  const manifestName = typeof manifest?.name === "string" ? manifest.name : "";
  if (Object.hasOwn(PACKAGE_NAMES, name) || Object.hasOwn(PACKAGE_NAMES, manifestName)) return true;
  if (name.includes("morning-star") || manifestName.includes("morning-star")) return true;
  return pathValue.includes("mstar-harness") || pathValue.includes(`${path.sep}morning-star`);
}

/** Find the installed Morning Star plugin in an omp plugin-list response. */
export function findInstalledPlugin(plugins: Array<Record<string, unknown>>) {
  return plugins.find(isMorningStarPluginEntry);
}

function validatePluginTree(pluginRoot: string): string[] {
  const errors: string[] = [];
  const markerPath = path.join(pluginRoot, "plugin.json");
  if (!fs.existsSync(markerPath)) errors.push(`Missing omp plugin marker: ${markerPath}`);
  for (const skill of SKILL_SMOKE) {
    const skillPath = path.join(pluginRoot, "skills", skill, "SKILL.md");
    if (!fs.existsSync(skillPath)) errors.push(`Missing skill: ${skillPath}`);
  }
  for (const command of COMMAND_SMOKE) {
    const commandPath = path.join(pluginRoot, "commands", `${command}.md`);
    if (!fs.existsSync(commandPath)) errors.push(`Missing command: ${commandPath}`);
  }
  const identityExtension = path.join(pluginRoot, "extensions", "mcp-identity.js");
  if (!fs.existsSync(identityExtension)) {
    errors.push(
      `Missing omp MCP session identity injection extension: ${identityExtension}. Update @mstar-harness/omp and enable its mcp-identity extension; ACTIVE workflow registration requires the host to supply sessionId on each MCP call.`,
    );
  }
  const packageManifest = path.join(pluginRoot, "package.json");
  try {
    const pkg = JSON.parse(fs.readFileSync(packageManifest, "utf8")) as { omp?: { extensions?: unknown } };
    if (!Array.isArray(pkg.omp?.extensions) || !pkg.omp.extensions.includes("./extensions/mcp-identity.js")) {
      errors.push(
        `omp MCP session identity injection is not registered in ${packageManifest}. Update @mstar-harness/omp so its mcp-identity extension supplies sessionId for ACTIVE workflow registration.`,
      );
    }
  } catch {
    errors.push(`Cannot verify omp MCP session identity extension registration in ${packageManifest}; update @mstar-harness/omp.`);
  }
  const hostRef = path.join(pluginRoot, "skills", "mstar-host", "references", "host-quirks.md");
  if (!fs.existsSync(hostRef)) errors.push(`Missing omp host reference: ${hostRef}`);
  return errors;
}

export type OmpDoctorInput = {
  harnessRepoPath: string;
  scope: "global" | "project";
  ompAvailable: boolean;
  installedPlugins: Array<Record<string, unknown>>;
  cliVersion: string | null;
};


/** Assemble read-only omp doctor findings from host artifacts and CLI probe results. */
export function diagnoseOmpHost(input: OmpDoctorInput): { location: string; errors: string[] } {
  const errors: string[] = [];
  const installed = findInstalledPlugin(input.installedPlugins);
  if (installed && typeof installed.path === "string" && installed.path.trim() !== "") {
    errors.push(...validatePluginTree(path.resolve(installed.path)));
    const version = ompEntryVersion(installed);
    if (input.cliVersion && version !== input.cliVersion) {
      errors.push(`omp plugin ${version ?? "(unknown version)"} does not match CLI ${input.cliVersion}. Run npx @mstar-harness/cli@${input.cliVersion} init --target omp --scope global --no-global-cli and restart omp.`);
    }
  } else if (installed) {
    errors.push("Morning Star omp plugin is listed as installed but has no usable path; verify `omp plugin list` or reinstall the plugin.");
  }

  if (!input.ompAvailable) {
    errors.push("omp CLI not found on PATH (required for omp target doctor checks).");
  } else {
    if (!installed) {
      errors.push(
        `Morning Star plugin not found in \`omp plugin list\` (expected one of: ${Object.keys(PACKAGE_NAMES).join(", ")}). Run: mstar-harness init --target omp --scope ${input.scope}`,
      );
    } else if (installed.enabled === false) {
      errors.push(`Morning Star omp plugin is installed but disabled (${String(installed.name)}).`);
    }
  }

  return { location: typeof installed?.path === "string" ? installed.path : input.harnessRepoPath, errors };
}
