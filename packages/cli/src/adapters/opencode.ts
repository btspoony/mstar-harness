import os from "node:os";
import path from "node:path";
import {
 detectOpencodeGeneration,
 getOpencodeDoctorWarnings,
 isAnyMstarHarnessOpencodeSlot,
 isMstarHarnessOpencodePlugin,
 isMstarHarnessOpencodeV2Slot,
 OPENCODE_CONFIG_SCHEMA,
 opencodeGenerationGuardWarning,
 validateOpencodeConfig,
 validateOpencodeConfigV2,
 type OpencodeGeneration,
} from "@mstar-harness/commands/lazy";
import { ALL_ROLES } from "../constants";
import type { AgentAdapter, MutateConfigForInitOptions, Scope } from "../types";
import { ensureObject, readHarnessVersion, resolveProjectRoot } from "../utils";
import { ensureHostPresent } from "./host-presence";
import { probeOpencodeGeneration } from "./opencode-version-probe";


/** Exact dry-run annotation pinned by the prototype (revision 4) for a preview with no resolvable generation. */
const UNRESOLVED_GENERATION_ANNOTATION =
 "generation: unresolved (no --opencode-generation flag; no config markers; probes are skipped under --dry-run)";

/**
 * Update only the bundled npx launch, not a user's custom server.
 */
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

// --- V1 write set (unchanged; singular `plugin` / `agent` keys, V1 $schema pin) ---

function ensureConfigSchema(config: Record<string, unknown>) {
 const next = ensureObject(config);
 next.$schema = OPENCODE_CONFIG_SCHEMA;
 return next;
}

function updatePluginList(config: Record<string, unknown>, version: string) {
 const next = ensureObject(config);
 const existing = Array.isArray(next.plugin) ? next.plugin : [];
 const result: unknown[] = [];
 for (const item of existing) {
 if (typeof item === "string" && isAnyMstarHarnessOpencodeSlot(item.trim())) continue;
 result.push(item);
 }
 result.push(`@mstar-harness/opencode@${version}`);
 next.plugin = result;
 return next;
}

/** Optional advanced path: write role models only when caller supplied assignments. */
function applyAssignments(config: Record<string, unknown>, assignments: Record<string, string>) {
 if (!Object.keys(assignments).length) return config;
 const next = ensureObject(config);
 const agent = ensureObject(next.agent);
 next.agent = agent;
 for (const [roleId, modelId] of Object.entries(assignments)) {
 const roleConfig = ensureObject(agent[roleId]);
 roleConfig.model = modelId;
 agent[roleId] = roleConfig;
 }
 return next;
}

function applyV1Init(config: Record<string, unknown>, assignments: Record<string, string>, version: string) {
 refuseV2NestedMcpRows(config);
 pinServer(ensureObject(config.mcp), version, false);
 return applyAssignments(updatePluginList(ensureConfigSchema(config), version), assignments);
}

/** Mirror of the V2 flat-row refusal: the two MCP dialects cannot coexist in
 * one config, so a V1 init on a V2-initialized file refuses with the same
 * scope-split recovery instead of letting the V1 host load a V2-only row. */
function refuseV2NestedMcpRows(config: Record<string, unknown>): void {
 const mcp = ensureObject(config.mcp);
 const servers = ensureObject(mcp.servers);
 const nested = Object.keys(servers);
 if (nested.length === 0) return;
 throw new Error(
  'This opencode.json carries V2-nested MCP rows (' + nested.map((row) => 'mcp.servers.' + row).join(', ') + ') that the V1 MCP dialect'
  + ' (flat mcp.<server> only) cannot represent alongside it. The file was not modified. Supported recovery (CLI), executable as printed:'
  + ' mstar init --target opencode --opencode-generation v1 --scope global (validates ~/.config/opencode/opencode.json, which does not'
  + ' carry these nested rows), or mstar init --target opencode --opencode-generation v1 --scope project after moving the V2-only'
  + ' servers out of this file. The V2 host keeps serving the nested rows from its own file.',
 );
}

// --- V2 write set (plural `plugins` / `agents` keys; $schema preserve-don't-invent) ---

/**
 * Owned-slot dedupe for the plural `plugins` array: every harness slot (V2
 * npm string/object forms, V1 npm string/object forms, legacy git entries) is
 * removed and the single canonical V2 entry appended \u2014 the V2 equivalent of
 * the V1 pass's dedupe. Unrelated entries keep their positions and shapes
 * byte-faithfully (objects by reference).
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

function isOwnedOpencodeSlot(item: unknown): boolean {
 if (isMstarHarnessOpencodeV2Slot(item)) return true;
 if (typeof item === "string") return isAnyMstarHarnessOpencodeSlot(item.trim());
 if (item !== null && typeof item === "object" && !Array.isArray(item) && "package" in item) {
 return typeof item.package === "string" && isMstarHarnessOpencodePlugin(item.package.trim());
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

/** The pinned V2 MCP schema allows only `timeout` and `servers` at the `mcp`
 * level, while the V1 host decodes servers only from flat `mcp.<server>` rows.
 * A single config file therefore cannot serve both generations' MCP dialects:
 * V1-flat rows and V2 `mcp.servers` rows are irreconcilable in one place, and
 * silently rewriting either side would break the other host's loading. */
const V2_MCP_TOP_LEVEL_KEYS = new Set(["timeout", "servers"]);

/** Detect V1-flat `mcp.<server>` rows that a V2 write cannot represent. The
 * caller refuses with recovery instead of writing a config either host cannot
 * fully load. */
function flatV1McpRows(mcp: Record<string, unknown>): string[] {
 return Object.keys(mcp).filter((key) => !V2_MCP_TOP_LEVEL_KEYS.has(key));
}

function mergeV2McpServer(config: Record<string, unknown>, version: string) {
 const next = ensureObject(config);
 const mcp = ensureObject(next.mcp);
 const flatRows = flatV1McpRows(mcp);
 if (flatRows.length > 0) {
  throw new Error(
   'This opencode.json carries V1-flat MCP rows (' + flatRows.map((row) => 'mcp.' + row).join(', ') + ') that the V2 MCP dialect'
   + ' (mcp.servers only) cannot represent alongside them. The file was not modified. Supported recovery (CLI), executable as printed:'
   + ' mstar init --target opencode --opencode-generation v2 --scope global (validates ~/.config/opencode/opencode.json, which does not'
   + ' carry these flat rows), or mstar init --target opencode --opencode-generation v2 --scope project after moving the V1-only'
   + ' servers out of this file. The V1 host keeps serving the flat rows from its own file.',
 );
}
 next.mcp = mcp;
 const servers = ensureObject(mcp.servers);
 mcp.servers = servers;
 pinServer(servers, version, true);
 return next;
}

/**
 * `$schema` pin rule (spec Q3): opencode v2.4.2 publishes no V2 `$schema` id
 * (`OPENCODE_V2_CONFIG_SCHEMA` is null by the contracted fallback), so the V2
 * pass preserves any existing `$schema` and never invents one \u2014 deliberately
 * no write here.
 * https://github.com/anomalyco/opencode/blob/v2.4.2/packages/schema/src/config.ts
 */
function applyV2Init(config: Record<string, unknown>, assignments: Record<string, string>, version: string) {
 return mergeV2McpServer(applyV2Assignments(updateV2PluginList(config, version), assignments), version);
}

// --- generation resolution (presence gate / dry-run pure preview) ---

function asGeneration(value: string | undefined): OpencodeGeneration | undefined {
 return value === "v1" || value === "v2" ? value : undefined;
}

type GenerationResolution = {
 generation: OpencodeGeneration | null;
 /** Human-visible line naming the resolved generation and its source (or the exact unresolved annotation). */
 sourceLine: string;
 warning: string | null;
};

async function resolveInitGeneration(
 config: Record<string, unknown>,
 opts: MutateConfigForInitOptions,
): Promise<GenerationResolution> {
 if (opts.generation !== undefined) {
 const generation = asGeneration(opts.generation);
 if (generation === undefined) {
 throw new Error(`Invalid --opencode-generation value: ${String(opts.generation)}. Use --opencode-generation <v1|v2>.`);
 }
 const dryNote = opts.dryRun === true ? "; probes skipped under --dry-run" : "";
 return {
 generation,
 sourceLine: `Generation: ${generation} (explicit --opencode-generation flag${dryNote})`,
 warning: opencodeGenerationGuardWarning(config, generation),
 };
 }
 if (opts.dryRun === true) {
 //: under --dry-run neither probe runs. The preview generation comes
 // from the config-marker consistency guard, else the preview proceeds
 // non-refusing with the exact unresolved annotation \u2014 no silent default.
 const markers = detectOpencodeGeneration(config);
 if (markers === null) {
 return { generation: null, sourceLine: `Generation: ${UNRESOLVED_GENERATION_ANNOTATION}`, warning: null };
 }
 return {
 generation: markers,
 sourceLine: `Generation: ${markers} (config markers; probes skipped under --dry-run)`,
 warning: null,
 };
 }
 // Real install without the flag: the generation probe decides (the
 // host-presence gate has already run); probe failure is a typed refusal
 // naming the failure mode and the flag recovery \u2014 never a guess.
 const generation = await probeOpencodeGeneration(opts.probeRunner);
 return {
 generation,
 sourceLine: `Generation: ${generation} (opencode --version probe)`,
 warning: opencodeGenerationGuardWarning(config, generation),
 };
}

export const opencodeAdapter: AgentAdapter = {
 target: "opencode",
 mode: "config",
 // No getAvailableModels \u2014 default init never calls `opencode models` (that command can hang with no feedback).
 resolveConfigPath: (scope, outputPath) => resolveOpencodeConfigPath(scope, outputPath),
 mutateConfigForInit: async (config, assignments, opts = {}) => {
 //: resolve the executable's PATH entry before generation logic or any
 // config write. A broken/hung `opencode --version` is handled separately
 // by the generation probe, which can recover through the explicit flag.
 // Under `--dry-run` neither lookup nor generation probe runs .
 if (opts.dryRun !== true) await ensureHostPresent("opencode", opts.presenceRunner);
 const resolution = await resolveInitGeneration(config, opts);
 // The caller validates with this same options object, so recording the
 // resolved generation here is what lets validateConfig check the surface this
 // run actually wrote — marker derivation returns null on a dual-key config.
 if (resolution.generation !== null) opts.generation = resolution.generation;
 console.log(resolution.sourceLine);
 if (resolution.warning !== null) console.warn(`Warning: ${resolution.warning}`);
 // Unresolved preview: no write set is selected (no silent default); the
 // config is returned unchanged and every generation-dependent summary
 // line carries the exact unresolved annotation.
 if (resolution.generation === null) return ensureObject(config);
 const version = opts.pluginVersion ?? readHarnessVersion();
 return resolution.generation === "v2"
 ? applyV2Init(config, assignments, version)
 : applyV1Init(config, assignments, version);
 },
 validateConfig: (config, opts = {}) => {
 // `mutateConfigForInit` records the generation it wrote on this same options
 // object, so a dual-key config (both marker keys present) still validates the
 // surface this run selected instead of deriving null and skipping.
 const generation = opts.generation ?? detectOpencodeGeneration(config);
 if (generation === "v2") return validateOpencodeConfigV2(config);
 if (generation === "v1") return validateOpencodeConfig(config);
 return []; // unresolved preview \u2014 nothing was selected, nothing to validate
 },
 getDoctorWarnings: (config) => getOpencodeDoctorWarnings(config, ALL_ROLES),
 printPostSetupSummary: (config) => {
 const v2Present = Array.isArray(config.plugins) && (config.plugins as unknown[]).some((item) => isMstarHarnessOpencodeV2Slot(item));
 const v1Present = Array.isArray(config.plugin) && (config.plugin as unknown[]).some((item) => typeof item === "string" && isAnyMstarHarnessOpencodeSlot(item.trim()));
 // A dual-host config (both generations' owned slots) reports per-generation, bracketed like the doctor.
 const dual = v1Present && v2Present;
 const tag: SummaryTag = dual ? (label, line) => `[${label}] ${line}` : (_label, line) => line;
 if (v2Present) printV2Summary(tag, config.plugins as unknown[]);
 if (v1Present) printV1Summary(tag, config.plugin as unknown[]);
 if (!v2Present && !v1Present) {
 // Unresolved preview : every generation-dependent line carries the
 // exact annotation instead of a silently selected generation.
 for (const label of ["Schema", "Plugin", "MCP server"]) {
 console.log(`${label}: ${UNRESOLVED_GENERATION_ANNOTATION}`);
 }
 }
 },
};

type SummaryTag = (label: "v1" | "v2", line: string) => string;

function printV1Summary(tag: SummaryTag, plugins: unknown[]) {
 console.log(tag("v1", `Schema: ${OPENCODE_CONFIG_SCHEMA} (ensured)`));
 console.log(tag("v1", `Plugin: ${plugins.find(isOwnedOpencodeSlot)}`));
 console.log(tag("v1", "Role models: left to OpenCode defaults (set agent.<role>.model in opencode.json only if you want overrides)"));
}

function printV2Summary(tag: SummaryTag, plugins: unknown[]) {
 console.log(tag("v2", "Schema: preserved as-is (opencode v2.4.2 publishes no V2 $schema id \u2014 existing value kept, none invented)"));
 console.log(tag("v2", `Plugin: ${plugins.find(isOwnedOpencodeSlot)}`));
 console.log(tag("v2", 'MCP: mcp.servers["morning-star"] (custom launchers preserved)'));
 console.log(tag("v2", "Role models: left to OpenCode defaults (set agents.<role>.model in opencode.json only if you want overrides)"));
}
