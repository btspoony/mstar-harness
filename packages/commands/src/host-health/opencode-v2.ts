import fs from "node:fs";
import path from "node:path";
import { readDeclaredCliNodeFloor } from "./cli-manifest.js";

/**
 * V2 `$schema` pin decision — preserve-don't-invent (spec Q3 `$schema` pin rule).
 *
 * Source: `@opencode/schema@2.4.2` (anomalyco/opencode tag
 * [`v2.4.2`](https://github.com/anomalyco/opencode/tree/v2.4.2))
 * the upstream schema package's `config.ts` declares `$schema` as `optional(Schema.String)`
 * with only a description annotation — **no published default id/URL** — so no
 * publishable V2 `$schema` id exists at the pinned tag. Package-level receipt:
 * `dist/config.d.ts:19` / `dist/config.js:25`. Per the contracted fallback: the
 * V2 write pass preserves any existing `$schema` and never invents one, and the
 * V2 validator checks the plural-key contract instead of a `$schema`
 * requirement.
 */
export const OPENCODE_V2_CONFIG_SCHEMA: string | null = null;

/** The published V2 plugin runs in OpenCode's Node process and needs node:sqlite
 * (packages/opencode-v2/INSTALL.md:8); doctor promises to check this floor. The
 * floor is a version, so a manifest owns it — the CLI manifest's own
 * `engines.node`, which the CLI must satisfy anyway and which ships with the
 * published install. Read at runtime, never compiled in. `null` when no visible
 * manifest declares it — the caller reports the uncheckable floor instead of
 * comparing against an invented version. */
export const OPENCODE_V2_NODE_FLOOR: string | null = readDeclaredCliNodeFloor();

/** Bound for the CLI's host-presence probe subprocess. */
export const OPENCODE_VERSION_TIMEOUT_MS = 5_000;

/**
 * Match the owned V2 plugin slot in the plural `plugins` array — string form
 * (`@mstar-harness/opencode-v2[@version]`) and the V2 `{package, options}`
 * object form (tag v2.4.2 `ConfigPlugin.Entry`).
 */
export function isMstarHarnessOpencodeV2Slot(plugin: unknown): boolean {
  if (typeof plugin === "string") return isV2SlotName(plugin);
  if (plugin !== null && typeof plugin === "object" && !Array.isArray(plugin) && "package" in plugin) {
    return typeof plugin.package === "string" && isV2SlotName(plugin.package);
  }
  return false;
}

function isV2SlotName(value: string): boolean {
  const name = value.trim();
  return name === "@mstar-harness/opencode-v2" || name.startsWith("@mstar-harness/opencode-v2@");
}

/** V2 markers: the plural `plugins` key present as an array. */
export function hasOpencodeV2Markers(config: Record<string, unknown>): boolean {
  return Array.isArray(config.plugins);
}

/**
 * V2 config validation — the plural-key contract. `$schema` is never required
 * (no publishable V2 id at the pinned tag; see `OPENCODE_V2_CONFIG_SCHEMA`).
 */
export function validateOpencodeConfigV2(config: Record<string, unknown>): string[] {
  const plugins = Array.isArray(config.plugins) ? config.plugins : [];
  const hasOwnedSlot = plugins.some((item) => isMstarHarnessOpencodeV2Slot(item));
  if (!hasOwnedSlot) {
    return ["Missing @mstar-harness/opencode-v2 plugin entry in `plugins` (string or {package} form)."];
  }
  return [];
}

/** V2 doctor warnings — mirrors the model-coverage warning on the plural `agents` key. */
export function getOpencodeDoctorWarningsV2(
  config: Record<string, unknown>,
  allRoles: readonly string[],
): string[] {
  const warnings: string[] = [];
  const agents = config.agents !== null && typeof config.agents === "object" && !Array.isArray(config.agents)
    ? config.agents as Record<string, unknown>
    : {};
  const missingModels = allRoles.filter((roleId) => {
    const role = agents[roleId] !== null && typeof agents[roleId] === "object" && !Array.isArray(agents[roleId])
      ? agents[roleId] as Record<string, unknown>
      : {};
    return typeof role.model !== "string" || !role.model.trim();
  });
  if (missingModels.length) {
    warnings.push(
      `${missingModels.length} role(s) have no explicit agents.<role>.model \u2014 OpenCode default model will be used (recommended for fastest setup).`,
    );
  }
  const retiredPm = agents["project-manager"];
  if (retiredPm !== undefined && retiredPm !== null) {
    if (typeof retiredPm === "object" && !Array.isArray(retiredPm)) {
      const record = retiredPm as Record<string, unknown>;
      const hasModel = typeof record.model === "string" && record.model.trim() !== "";
      const otherKeys = Object.keys(record).filter((key) => key !== "model" && record[key] !== undefined);
      if (hasModel && otherKeys.length === 0) {
        warnings.push("agents.project-manager.model is retired; rename it to agents.orchestrator.model (or remove it).");
      } else if (hasModel) {
        warnings.push(
          `agents.project-manager is retired (found model and ${otherKeys.join(", ")}); rename agents.project-manager.model to agents.orchestrator.model and migrate or remove the remaining keys under agents.project-manager.`,
        );
      } else if (otherKeys.length > 0) {
        warnings.push(
          `agents.project-manager is retired (found ${otherKeys.join(", ")}); migrate these settings to agents.orchestrator or remove agents.project-manager.`,
        );
      }
    } else {
      warnings.push("agents.project-manager is retired; migrate it to agents.orchestrator or remove it.");
    }
  }
  const retiredDrt = agents.drt;
  if (retiredDrt !== undefined && retiredDrt !== null) {
    const hasConfiguredValue = typeof retiredDrt !== "object" || Array.isArray(retiredDrt)
      ? true
      : Object.entries(retiredDrt as Record<string, unknown>).some(([key, value]) => {
          if (value === undefined) return false;
          if (key === "model" && typeof value === "string") return value.trim() !== "";
          return true;
        });
    if (hasConfiguredValue) {
      warnings.push(
        "agents.drt is retired (drt is a skill entry, not a subagent role); remove agents.drt from opencode.json and invoke /skill:drt (or the drt skill) under the Build agent.",
      );
    }
  }
  if (typeof config.default_agent === "string") {
    const defaultAgent = config.default_agent.trim();
    if (defaultAgent === "project-manager" || defaultAgent === "drt") {
      warnings.push(
        `default_agent "${defaultAgent}" is retired; set default_agent to "orchestrator" (or "build") in opencode.json.`,
      );
    }
  }
  return warnings;
}

export type OpencodeV2DoctorResult = {
  location: string;
  errors: string[];
  warnings: string[];
};

/** V2-only doctor for `opencode.json` beneath a supplied root. */
export function diagnoseOpencodeV2Host(root: string, allRoles: readonly string[]): OpencodeV2DoctorResult {
  const location = path.join(root, "opencode.json");
  let config: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(location, "utf8"));
    config = parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)
      ? parsed as Record<string, unknown>
      : {};
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return { location, errors: [`Missing config file: ${location}`], warnings: [] };
    }
    const message = error instanceof Error ? error.message : String(error);
    return { location, errors: [`Could not read config file ${location}: ${message}`], warnings: [] };
  }
  const errors = validateOpencodeConfigV2(config);
  const warnings = errors.length === 0 ? getOpencodeDoctorWarningsV2(config, allRoles) : [];
  return { location, errors, warnings };
}
