import os from "node:os";
import path from "node:path";
import { kimiManagedRoot } from "@mstar-harness/commands/lazy";
import { fullSkillLevelNote } from "../setup/skill-tiers";
import type { AgentAdapter, InstallInitFlags, Scope } from "../types";
import { readHarnessVersion } from "../utils";
import { ensureHostPresent } from "./host-presence";
import { writeMcpServersFile } from "./mcp-config";

/**
 * Kimi manages the plugin through its TUI. The CLI is nevertheless a required
 * host-presence precondition for real installs; the TUI route follows once the
 * CLI is installed.
 * see docs/knowledge/tooling-decisions/opencode-v2-host-presence-and-generation.md
 */

const KIMI_INSTALL_HINT = "Install via Kimi TUI: /plugins install";

function runInit(_scope: Scope, dryRun: boolean, initFlags?: InstallInitFlags): { location: string; notes: string[] } {
  const notes = [KIMI_INSTALL_HINT];
  if (initFlags?.withMcp === true) {
    writeMcpServersFile(
      path.join(os.homedir(), ".kimi-code", "mcp.json"),
      initFlags.pluginVersion ?? readHarnessVersion(),
      initFlags.mcpProfile ?? "runtime",
      { dryRun, notes },
    );
  }
  const levelNote = fullSkillLevelNote(initFlags?.level ?? "core");
  if (levelNote !== null) notes.push(levelNote);
  return {
    location: kimiManagedRoot(),
    notes,
  };
}

export const kimiAdapter: AgentAdapter = {
  target: "kimi",
  mode: "install",
  runInstallInit: async (scope, dryRun, initFlags) => {
    if (!dryRun) await ensureHostPresent("kimi");
    return runInit(scope, dryRun, initFlags);
  },
};
