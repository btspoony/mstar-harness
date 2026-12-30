import fs from "node:fs";
import path from "node:path";
import { ompEntryVersion } from "./plugin-version-alignment.js";

const PACKAGE_NAMES: Record<string, true> = {
  "morning-star": true,
  "morning-star-harness": true,
  "github:btspoony/mstar-harness": true,
  "@mstar-harness/omp": true,
};
const SKILL_SMOKE = ["mstar-host", "mstar-harness-core", "orche", "mgr", "pm", "pm-iteration", "drt", "mstar-delivery"];
const SKILL_ROOT = "skills";
const COMMAND_SMOKE = ["amazing-audit", "codebase-comment-cleanup"];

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

function skillAssetPath(pluginRoot: string, ...segments: string[]): string | null {
  const candidate = path.join(pluginRoot, SKILL_ROOT, ...segments);
  return fs.existsSync(candidate) ? candidate : null;
}

function validatePluginTree(pluginRoot: string): string[] {
  const errors: string[] = [];
  const markerPath = path.join(pluginRoot, "plugin.json");
  if (!fs.existsSync(markerPath)) errors.push(`Missing omp plugin marker: ${markerPath}`);
  for (const skill of SKILL_SMOKE) {
    if (skillAssetPath(pluginRoot, skill, "SKILL.md") === null) {
      errors.push(`Missing skill: ${path.join(pluginRoot, SKILL_ROOT, skill, "SKILL.md")}`);
    }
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
  const skillTierExtension = path.join(pluginRoot, "extensions", "skill-tier.js");
  if (!fs.existsSync(skillTierExtension)) {
    errors.push(
      `Missing omp skill-tier extension: ${skillTierExtension}. Update @mstar-harness/omp so its skill-tier extension exposes the default full tier and the core opt-in skillTier setting.`,
    );
  }
  const packageManifest = path.join(pluginRoot, "package.json");
  try {
    const pkg = JSON.parse(fs.readFileSync(packageManifest, "utf8")) as { omp?: { extensions?: unknown; settings?: unknown } };
    const extensions = Array.isArray(pkg.omp?.extensions) ? pkg.omp.extensions : [];
    if (!extensions.includes("./extensions/mcp-identity.js")) {
      errors.push(
        `omp MCP session identity injection is not registered in ${packageManifest}. Update @mstar-harness/omp so its mcp-identity extension supplies sessionId for ACTIVE workflow registration.`,
      );
    }
    if (!extensions.includes("./extensions/skill-tier.js")) {
      errors.push(
        `omp skill-tier extension is not registered in ${packageManifest}. Update @mstar-harness/omp so its skill-tier extension exposes the default full tier and the core opt-in skillTier setting.`,
      );
    }
    const settings = pkg.omp?.settings !== null && typeof pkg.omp?.settings === "object" && !Array.isArray(pkg.omp.settings)
      ? pkg.omp.settings as Record<string, unknown>
      : undefined;
    const skillTier = settings?.skillTier !== null && typeof settings?.skillTier === "object" && !Array.isArray(settings.skillTier)
      ? settings.skillTier as Record<string, unknown>
      : undefined;
    const skillTierValues = skillTier?.values;
    const validSkillTier = skillTier !== undefined
      && skillTier.type === "enum"
      && skillTier.default === "full"
      && Array.isArray(skillTierValues)
      && skillTierValues.includes("full")
      && skillTierValues.includes("core")
      && skillTier.env === "MSTAR_SKILL_LEVEL";
    if (!validSkillTier) {
      errors.push(
        `Invalid omp skillTier setting schema in ${packageManifest}: expected type "enum", default "full", values including "full" and "core", and env "MSTAR_SKILL_LEVEL". Update @mstar-harness/omp so its skillTier setting exposes the default full tier and the core opt-in.`,
      );
    }
  } catch {
    errors.push(`Cannot verify omp bundled extension registration in ${packageManifest}; update @mstar-harness/omp.`);
  }
  if (fs.existsSync(path.join(pluginRoot, "mcp.json"))) {
    errors.push(`Installed omp plugin ships a default mcp.json (${path.join(pluginRoot, "mcp.json")}); default installs must expose 0 MCP tools. Update @mstar-harness/omp and opt in with \`mstar init --target omp --with-mcp\`.`);
  }
  if (skillAssetPath(pluginRoot, "mstar-host", "references", "hosts", "omp.md") === null) {
    errors.push(
      `Missing omp host reference: ${path.join(pluginRoot, SKILL_ROOT, "mstar-host", "references", "hosts", "omp.md")}`,
    );
  }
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
        `Morning Star plugin not found in \`omp plugin list\` (expected one of: ${Object.keys(PACKAGE_NAMES).join(", ")}). Run: mstar init --target omp --scope ${input.scope}`,
      );
    } else if (installed.enabled === false) {
      errors.push(`Morning Star omp plugin is installed but disabled (${String(installed.name)}).`);
    }
  }

  return { location: typeof installed?.path === "string" ? installed.path : input.harnessRepoPath, errors };
}
