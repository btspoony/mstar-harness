import os from "node:os";
import path from "node:path";
import {
 getOpencodeDoctorWarningsV2,
 isMstarHarnessOpencodeV2Slot,
 validateOpencodeConfigV2,
} from "@mstar-harness/commands/lazy";
import { ALL_ROLES } from "../constants";
import type { AgentAdapter, Scope } from "../types";
import { ensureObject, readHarnessVersion, resolveProjectRoot } from "../utils";
import { ensureHostPresent } from "./host-presence";

function pinServer(servers: Record<string, unknown>, version: string, seed: boolean) {
 const spec = `@mstar-harness/cli@${version}`;
 const entry = servers["morning-star"];
 if (entry === undefined && seed) {
  servers["morning-star"] = { type: "local", command: ["npx", "-y", spec, "mcp"] };
  return;
 }
 const server = ensureObject(entry);
 const command = server.command;
 if (!Array.isArray(command) || command[0] !== "npx") return;
 const index = command[1] === "-y" ? 2 : 1;
 if (command[index + 1] !== "mcp" || !/^@mstar-harness\/cli(?:@[^/]+)?$/.test(command[index])) return;
 server.command = ["npx", "-y", spec, ...command.slice(index + 1)];
}

function resolveOpencodeConfigPath(scope: Scope, outputPath?: string) {
 if (outputPath && outputPath.trim()) {
 const raw = outputPath.trim();
 if (path.isAbsolute(raw)) return raw;
 // A relative --output must name a path inside the project root: parent-dir
 // segments are refused outright, so the appended result cannot escape.
 if (raw.split(/[\\/]/).includes("..")) {
 throw new Error(`--output must not contain ".." segments: ${raw}`);
 }
 const root = resolveProjectRoot();
 return root.endsWith(path.sep) ? root + raw : root + path.sep + raw;
 }
 if (scope === "global") {
 const home = os.homedir();
 return `${home}${path.sep}.config${path.sep}opencode${path.sep}opencode.json`;
 }
 const root = resolveProjectRoot();
 return root.endsWith(path.sep) ? `${root}opencode.json` : `${root}${path.sep}opencode.json`;
}

// --- V2 write set (plural `plugins` / `agents` keys; $schema preserve-don't-invent) ---

/**
 * Owned-slot dedupe for the plural `plugins` array: every harness slot (V2
 * npm string/object forms, legacy V1 npm string/object forms, legacy git
 * entries) is removed and the single canonical V2 entry appended. Unrelated
 * entries keep their positions and shapes byte-faithfully (objects by reference).
 * see packages/opencode-v2/README.md
 */
function updateV2PluginList(config: Record<string, unknown>, version: string) {
 const next = ensureObject(config);
 const existing = Array.isArray(next.plugins) ? next.plugins : [];
 const result: unknown[] = [];
 for (const item of existing) {
 if (isOwnedOpencodeSlot(item)) continue;
 result.push(item);
 }
 result.push(`@mstar-harness/opencode-v2@${version}`);
 next.plugins = result;
 return next;
}

/** Legacy V1 harness slots (npm and historical git forms) still stripped on upgrade.
 * see packages/opencode-v2/README.md */
function isLegacyV1OwnedSlot(raw: string): boolean {
 const plugin = raw.trim();
 if (plugin === "@mstar-harness/opencode" || plugin.startsWith("@mstar-harness/opencode@")) return true;
 const match = /^morning-star@git\+(.+)$/i.exec(plugin);
 if (!match) return false;
 const spec = match[1].split("#")[0].trim();
 return /^(?:https?:\/\/github\.com\/btspoony\/mstar-harness(?:\.git)?(?:\/.*)?|ssh:\/\/git@github\.com\/btspoony\/mstar-harness(?:\.git)?(?:\/.*)?|git@github\.com:btspoony\/mstar-harness(?:\.git)?)$/i.test(spec);
}

function isOwnedOpencodeSlot(item: unknown): boolean {
 if (isMstarHarnessOpencodeV2Slot(item)) return true;
 if (typeof item === "string") return isLegacyV1OwnedSlot(item);
 if (item !== null && typeof item === "object" && !Array.isArray(item) && "package" in item) {
 return typeof item.package === "string" && isLegacyV1OwnedSlot(item.package);
 }
 return false;
}

/** Plural `agents.<role>.model` assignments, only when caller-supplied. */
function applyV2Assignments(config: Record<string, unknown>, assignments: Record<string, string>) {
 if (!Object.keys(assignments).length) return config;
 const next = ensureObject(config);
 const agents = ensureObject(next.agents);
 next.agents = agents;
 for (const [roleId, modelId] of Object.entries(assignments)) {
 const roleConfig = ensureObject(agents[roleId]);
 roleConfig.model = modelId;
 agents[roleId] = roleConfig;
 }
 return next;
}

/**
 * The pinned V2 MCP schema allows only `timeout` and `servers` at the `mcp`
 * level; legacy V1 hosts decoded servers only from flat `mcp.<server>` rows.
 * A single config file cannot carry both dialects: the V2 write refuses a
 * legacy flat row instead of silently rewriting a config the V1 host may
 * still load.
 * see packages/opencode-v2/README.md
 */
const V2_MCP_TOP_LEVEL_KEYS = new Set(["timeout", "servers"]);

function flatV1McpRows(mcp: Record<string, unknown>): string[] {
 return Object.keys(mcp).filter((key) => !V2_MCP_TOP_LEVEL_KEYS.has(key));
}

function mergeV2McpServer(config: Record<string, unknown>, version: string) {
 const next = ensureObject(config);
 const mcp = ensureObject(next.mcp);
 const flatRows = flatV1McpRows(mcp);
 if (flatRows.length > 0) {
  throw new Error(
   'This opencode.json carries V1-flat MCP rows (' + flatRows.map((row) => 'mcp.' + row).join(', ') + ') that the OpenCode V2 MCP dialect'
   + ' (mcp.servers only) cannot represent. The file was not modified. Supported recovery: move those rows under mcp.servers'
   + ' (or remove them), then re-run mstar init --target opencode.',
 );
}
 next.mcp = mcp;
 const servers = ensureObject(mcp.servers);
 mcp.servers = servers;
 pinServer(servers, version, true);
 return next;
}

/**
 * `$schema` pin rule: the OpenCode V2 schema tag publishes no V2 `$schema` id
 * (`OPENCODE_V2_CONFIG_SCHEMA` is null by the contracted fallback), so the V2
 * pass preserves any existing `$schema` and never invents one — intentionally
 * no write here.
 * see packages/opencode-v2/README.md
 */
function applyV2Init(config: Record<string, unknown>, assignments: Record<string, string>, version: string) {
 return mergeV2McpServer(applyV2Assignments(updateV2PluginList(config, version), assignments), version);
}

function retiredProjectManagerModelWarning(config: Record<string, unknown>): string[] {
 const agents = config.agents !== null && typeof config.agents === "object" && !Array.isArray(config.agents)
  ? config.agents as Record<string, unknown>
  : {};
 const retired = agents["project-manager"];
 const model = retired !== null && typeof retired === "object" && !Array.isArray(retired)
  ? (retired as Record<string, unknown>).model
  : undefined;
 return typeof model === "string" && model.trim() !== ""
  ? ["agents.project-manager.model is retired; rename it to agents.orchestrator.model (or remove it)."]
  : [];
}

export const opencodeAdapter: AgentAdapter = {
 target: "opencode",
 mode: "config",
 // see packages/opencode-v2/README.md - init never probes `opencode models` by default
 // (that command can hang with no feedback); model overrides come only from explicit flags.
 resolveConfigPath: (scope, outputPath) => resolveOpencodeConfigPath(scope, outputPath),
 mutateConfigForInit: async (config, assignments, opts = {}) => {
 // see packages/opencode-v2/INSTALL.md
 if (opts.dryRun !== true) await ensureHostPresent("opencode", opts.presenceRunner);
 const version = opts.pluginVersion ?? readHarnessVersion();
 return applyV2Init(config, assignments, version);
 },
 validateConfig: (config) => validateOpencodeConfigV2(config),
 getDoctorWarnings: (config) => [...getOpencodeDoctorWarningsV2(config, ALL_ROLES), ...retiredProjectManagerModelWarning(config)],
 printPostSetupSummary: (config) => {
 const v2 = Array.isArray(config.plugins) ? config.plugins.find(isMstarHarnessOpencodeV2Slot) : undefined;
 if (v2 === undefined) {
  console.log("Plugin: none (re-run mstar init --target opencode)");
  return;
 }
 printV2Summary(typeof v2 === "string" ? v2 : v2.package);
 },
};

function printV2Summary(plugin: string) {
 console.log("Schema: preserved as-is (the pinned OpenCode V2 schema tag publishes no V2 $schema id \u2014 existing value kept, none invented)");
 console.log(`Plugin: ${plugin}`);
 console.log('MCP: mcp.servers["morning-star"] (custom launchers preserved)');
 console.log("Role models: left to OpenCode defaults (set agents.<role>.model in opencode.json only if you want overrides)");
}
