import { homedir } from "node:os";
import path from "node:path";
import { globalInstallPath, projectInstallPath } from "@mstar-harness/commands/lazy";
import { fullSkillLevelNote } from "../setup/skill-tiers";
import type { AgentAdapter, Scope } from "../types";
import { readHarnessVersion, resolveProjectRoot } from "../utils";
import {
  REPO_URL,
  ensureLocalHarnessRepo,
  ensureGitCheckout,
} from "./shared-install";
import { ensureHostPresent } from "./host-presence";
import { writeMcpServersFile } from "./mcp-config";

function ensureCursorPluginCheckout(location: string, dryRun: boolean) {
  return ensureGitCheckout(REPO_URL, location, dryRun);
}

function globalInit(dryRun: boolean) {
  const location = globalInstallPath();
  const notes = ensureLocalHarnessRepo(dryRun);
  notes.push(...ensureCursorPluginCheckout(location, dryRun));
  return { location, notes };
}

function projectInit(dryRun: boolean) {
  const location = projectInstallPath();
  const notes = ensureLocalHarnessRepo(dryRun);
  notes.push(...ensureCursorPluginCheckout(location, dryRun));
  return { location, notes };
}

export const cursorAdapter: AgentAdapter = {
  target: "cursor",
  mode: "install",
  runInstallInit: async (scope: Scope, dryRun, initFlags) => {
    if (!dryRun) await ensureHostPresent("cursor");
    const result = scope === "global" ? globalInit(dryRun) : projectInit(dryRun);
    if (initFlags?.withMcp === true) {
      const mcpPath = scope === "global"
        ? path.join(homedir(), ".cursor", "mcp.json")
        : path.join(resolveProjectRoot(), ".cursor", "mcp.json");
      writeMcpServersFile(
        mcpPath,
        initFlags.pluginVersion ?? readHarnessVersion(),
        initFlags.mcpProfile ?? "runtime",
        { dryRun, notes: result.notes },
      );
    }
    const levelNote = fullSkillLevelNote(initFlags?.level ?? "full");
    if (levelNote !== null) result.notes.push(levelNote);
    return result;
  },
};
