import os from "node:os";
import path from "node:path";
import {
 isMstarHarnessOpencodeV2Slot,
 validateOpencodeConfigV2,
} from "@mstar-harness/commands/lazy";
import type { AgentAdapter, Scope } from "../types";
import { ensureObject, readHarnessVersion, resolveProjectRoot } from "../utils";
import type { McpProfile } from "../types";
import { ensureHostPresent } from "./host-presence";

function pinServer(servers: Record<string, unknown>, version: string, profile?: McpProfile) {
 const spec = `@mstar-harness/cli@${version}`;
 const entry = servers["morning-star"];
 if (entry === undefined) {
  servers["morning-star"] = { type: "local", command: ["npx", "-y", spec, "mcp", ...(profile === "full" ? ["--profile", "full"] : [])] };
  return;
 }
 const server = ensureObject(entry);
 const command = server.command;
 if (!Array.isArray(command) || command[0] !== "npx") return;
 const index = command[1] === "-y" ? 2 : 1;
 if (command[index + 1] !== "mcp" || !/^@mstar-harness\/cli(?:@[^/]+)?$/.test(command[index])) return;
 let tail = command.slice(index + 2);
 if (profile !== undefined) {
  const unrelated: string[] = [];
  for (let i = 0; i < tail.length; i += 1) {
   const arg = tail[i]!;
   if (arg === "--profile") { i += 1; continue; }
   if (!arg.startsWith("--profile=")) unrelated.push(arg);
  }
  tail = profile === "full" ? ["--profile", "full", ...unrelated] : unrelated;
 }
 server.command = ["npx", "-y", spec, "mcp", ...tail];
}

function resolveOpencodeConfigPath(scope: Scope, outputPath?: string) {
 if (outputPath && outputPath.trim()) {
 const raw = outputPath.trim();
 if (path.isAbsolute(raw)) return raw;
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

/**
 * Owned-slot dedupe for the plural `plugins` array: every owned V2 harness
 * slot (string or `{package}` object form) is removed and the single canonical
 * V2 entry appended. Unrelated entries keep their positions and shapes
 * byte-faithfully (objects by reference).
 * see packages/opencode-v2/README.md
 */
function updateV2PluginList(config: Record<string, unknown>, version: string) {
 const next = ensureObject(config);
 const existing = Array.isArray(next.plugins) ? next.plugins : [];
 const result: unknown[] = [];
 for (const item of existing) {
 if (isMstarHarnessOpencodeV2Slot(item)) continue;
 result.push(item);
 }
 result.push(`@mstar-harness/opencode-v2@${version}`);
 next.plugins = result;
 return next;
}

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

function mergeV2McpServer(config: Record<string, unknown>, version: string, profile?: McpProfile) {
 const next = ensureObject(config);
 const mcp = ensureObject(next.mcp);
 const flatRows = flatV1McpRows(mcp);
 if (flatRows.length > 0) {
  throw new Error(
   'This opencode.json carries V1-flat MCP rows (' + flatRows.map((row) => 'mcp.' + row).join(', ') + ') that the OpenCode V2 MCP dialect'
   + ' (mcp.servers only) cannot represent. The file was not modified. Supported recovery: move those rows under mcp.servers'
   + ' (or remove them), then re-run mstar init --target opencode --with-mcp.',
 );
}
 next.mcp = mcp;
 const servers = ensureObject(mcp.servers);
 mcp.servers = servers;
 pinServer(servers, version, profile);
 return next;
}

/**
 * `$schema` pin rule: the OpenCode V2 schema tag publishes no V2 `$schema` id
 * (`OPENCODE_V2_CONFIG_SCHEMA` is null by the contracted fallback), so the V2
 * pass preserves any existing `$schema` and never invents one — intentionally
 * no write here.
 * see packages/opencode-v2/README.md
 */
function applyV2Init(config: Record<string, unknown>, assignments: Record<string, string>, version: string, withMcp: boolean, profile?: McpProfile) {
 const withPlugin = applyV2Assignments(updateV2PluginList(config, version), assignments);
 return withMcp ? mergeV2McpServer(withPlugin, version, profile) : withPlugin;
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
 return applyV2Init(config, assignments, version, opts.withMcp === true, opts.mcpProfile);
 },
 validateConfig: (config) => validateOpencodeConfigV2(config),
 printPostSetupSummary: (config, opts) => {
 const v2 = Array.isArray(config.plugins) ? config.plugins.find(isMstarHarnessOpencodeV2Slot) : undefined;
 if (v2 === undefined) {
  console.log("Plugin: none (re-run mstar init --target opencode)");
 } else {
  printV2Summary(typeof v2 === "string" ? v2 : v2.package, opts?.withMcp === true, opts?.mcpProfile ?? "runtime");
 }
 if (opts?.level === "core") {
  console.log("Skill level hint: core \u2014 opencode.json carries no skill-directory surface; opencode-v2 reads explicit core selection from MSTAR_SKILL_LEVEL=core (default is full).");
 }
 },
};

function printV2Summary(plugin: string, withMcp: boolean, profile: McpProfile) {
 console.log("Schema: preserved as-is (the pinned OpenCode V2 schema tag publishes no V2 $schema id \u2014 existing value kept, none invented)");
 console.log(`Plugin: ${plugin}`);
 console.log(withMcp
  ? `MCP: mcp.servers["morning-star"] (opt-in profile ${profile}; custom launchers preserved)`
  : "MCP: off (default 0 MCP tools; pass --with-mcp to opt in)");
 console.log("Role models: left to OpenCode defaults (set agents.<role>.model in opencode.json only if you want overrides)");
}
