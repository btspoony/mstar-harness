import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CODEX_INSTALL_HINT,
  CODEX_MARKETPLACE_NAME as MARKETPLACE_NAME,
  detectCodexPluginVersion as detectCodexPluginVersionFromHealth,
  parseCodexMarketplaceNames,
} from "@mstar-harness/commands/lazy";
import { CANONICAL_ROLE_IDS } from "@mstar-harness/engine/kernel";
import { ensureCodexAgentFile, retireCodexProductAgent, retireCodexQaAgent, retireCodexQc3Agent, retireCodexQcAgent } from "./codex-agent-files";
import { fullSkillLevelNote } from "../setup/skill-tiers";
import type { AgentAdapter, InstallInitFlags, Scope } from "../types";
import { readHarnessVersion, resolveProjectRoot } from "../utils";
import { mcpLauncherArgs } from "./mcp-config";
import { runCliCommand } from "../exec";
import {
  HARNESS_REPO_PATH,
  PLUGIN_NAME,
  PROJECT_COMMAND_NAMES,
  REPO_URL,
  ensureLocalHarnessRepo,
  ensureProjectCommandSkillLinks,
} from "./shared-install";

/**
 * see docs/knowledge/tooling-decisions/codex-repo-marketplace.md - Codex
 * repo-marketplace install flow.
 */

const CODEX_BIN = "codex";
const CODEX_LOCAL_TIMEOUT_MS = 10_000;
const CODEX_MARKETPLACE_TIMEOUT_MS = 300_000;


const CODEX_AGENT_NAMES = CANONICAL_ROLE_IDS;

const GLOBAL_ITERATION_SKILLS_WARNING =
  `Codex project-scoped commands (${PROJECT_COMMAND_NAMES.join(" / ")}) are installed as project-local skills under .agents/skills/ only. Global install skips them to avoid polluting other code agents. Re-run with --scope project to enable.`;

/** Run codex with args; dry-run never spawns a subprocess. env is spread so
 * the binary resolves from PATH (same contract as the dsh adapter).
 * see packages/cli/src/global-cli.ts */
function runCodex(args: string[], dryRun: boolean, timeoutMs: number): string {
  return runCliCommand([CODEX_BIN, ...args], { dryRun, timeoutMs, env: process.env });
}

function codexAvailable(): boolean {
  try {
    runCodex(["--version"], false, CODEX_LOCAL_TIMEOUT_MS);
    return true;
  } catch {
    return false;
  }
}

function configuredMarketplaceNames(dryRun: boolean): string[] {
  if (dryRun) return [];
  return parseCodexMarketplaceNames(runCodex(["plugin", "marketplace", "list", "--json"], false, CODEX_LOCAL_TIMEOUT_MS));
}
/** CLI-owned subprocess boundary for the shared read-only Codex version probe. */
export function detectCodexPluginVersion(): string | null {
  return detectCodexPluginVersionFromHealth((args) => runCodex(args, false, CODEX_LOCAL_TIMEOUT_MS));
}


function agentSourcePath(agentName: string) {
  return path.join(HARNESS_REPO_PATH, "codex", "agents", `${agentName}.toml`);
}

function globalAgentFilePath(agentName: string) {
  return path.join(os.homedir(), ".codex", "agents", `${agentName}.toml`);
}

function projectAgentFilePath(agentName: string) {
  return path.join(resolveProjectRoot(), ".codex", "agents", `${agentName}.toml`);
}

function ensureAgentFiles(scope: Scope, dryRun: boolean) {
  const notes: string[] = [];
  for (const agentName of CODEX_AGENT_NAMES) {
    const source = agentSourcePath(agentName);
    const filePath = scope === "global" ? globalAgentFilePath(agentName) : projectAgentFilePath(agentName);
    notes.push(...ensureCodexAgentFile(source, filePath, dryRun));
  }
  notes.push(...retireCodexQaAgent(scope === "global" ? globalAgentFilePath("qa-engineer") : projectAgentFilePath("qa-engineer"), dryRun));
  notes.push(...retireCodexProductAgent(scope === "global" ? globalAgentFilePath("product-manager") : projectAgentFilePath("product-manager"), dryRun));
  notes.push(...retireCodexQc3Agent(scope === "global" ? globalAgentFilePath("qc-specialist-3") : projectAgentFilePath("qc-specialist-3"), dryRun));
  notes.push(...retireCodexQcAgent(scope === "global" ? globalAgentFilePath("qc-specialist") : projectAgentFilePath("qc-specialist"), dryRun));
  notes.push(...retireCodexQcAgent(scope === "global" ? globalAgentFilePath("qc-specialist-2") : projectAgentFilePath("qc-specialist-2"), dryRun));
  return notes;
}

function ensureIterationSkillLinks(dryRun: boolean) {
  return ensureProjectCommandSkillLinks("codex", "Codex", dryRun);
}

// see docs/adr/implemented/architecture/2026-12-29-core-pure-method-and-cli-first.md
function writeCodexMcpConfig(dryRun: boolean, version: string, profile: "runtime" | "full", notes: string[]): void {
  const filePath = path.join(os.homedir(), ".codex", "config.toml");
  if (dryRun) {
    notes.push(`Would write MCP config: ${filePath}`);
    return;
  }
  const args = mcpLauncherArgs(version, profile);
  const block = `[mcp_servers.mstar]\ncommand = "npx"\nargs = ${JSON.stringify(args)}\n`;
  const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath, "utf8") : "";
  const kept: string[] = [];
  let inMstarTable = false;
  for (const line of existing.split(/\r?\n/)) {
    if (/^\s*\[/.test(line)) {
      inMstarTable = /^\s*\[mcp_servers\.mstar\]\s*(?:#.*)?$/.test(line);
    }
    if (!inMstarTable) kept.push(line);
  }
  const withoutMstar = kept.join("\n").trim();
  const next = withoutMstar === "" ? block : `${withoutMstar}\n\n${block}`;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, next, "utf8");
  notes.push(`Wrote MCP config: ${filePath}`);
}

function runInit(scope: Scope, dryRun: boolean, initFlags?: InstallInitFlags) {
  const notes: string[] = [];
  if (initFlags?.withMcp === true) {
    writeCodexMcpConfig(
      dryRun,
      initFlags.pluginVersion ?? readHarnessVersion(),
      initFlags.mcpProfile ?? "runtime",
      notes,
    );
  }
  const levelNote = fullSkillLevelNote(initFlags?.level ?? "core");
  if (levelNote !== null) notes.push(levelNote);

  if (!dryRun && !codexAvailable()) {
    throw new Error(`${CODEX_BIN} CLI not found on PATH. ${CODEX_INSTALL_HINT}`);
  }

  // The shared local checkout stays: codex agent .toml copies (and the Cursor
  // / omp adapters) materialize from it.
  // see docs/knowledge/tooling-decisions/codex-repo-marketplace.md
  notes.push(...ensureLocalHarnessRepo(dryRun));

  const marketplaceArgs = ["plugin", "marketplace", "add", REPO_URL, "--ref", "main"];
  if (dryRun) {
    notes.push(`Would run: ${CODEX_BIN} ${marketplaceArgs.join(" ")}`);
  } else {
    try {
      const already = configuredMarketplaceNames(false).includes(MARKETPLACE_NAME);
      if (already) {
        notes.push(`Marketplace ${MARKETPLACE_NAME} already configured.`);
      } else {
        runCodex(marketplaceArgs, false, CODEX_MARKETPLACE_TIMEOUT_MS);
        notes.push(`Added marketplace ${MARKETPLACE_NAME} from ${REPO_URL} (ref main).`);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to add marketplace via ${CODEX_BIN}: ${message}`);
    }
    notes.push(`Next: codex plugin add ${PLUGIN_NAME}@${MARKETPLACE_NAME}`);
  }

  if (scope === "project") {
    notes.push(...ensureIterationSkillLinks(dryRun));
  } else {
    notes.push(GLOBAL_ITERATION_SKILLS_WARNING);
  }
  notes.push(...ensureAgentFiles(scope, dryRun));

  return {
    location: `${CODEX_BIN} marketplaces (config.toml)`,
    notes,
  };
}

export const codexAdapter: AgentAdapter = {
  target: "codex",
  mode: "install",
  runInstallInit: (scope, dryRun, initFlags) => runInit(scope, dryRun, initFlags),
};