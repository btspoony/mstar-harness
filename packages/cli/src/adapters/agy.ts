import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AGY_BIN,
  agyAgentsRoot,
  agyPluginInstallPath,
  detectAgyPluginVersion as detectAgyPluginVersionFromHealth,
} from "@mstar-harness/commands/lazy";
import { runCliCommand } from "../exec";
import { fullSkillLevelNote } from "../setup/skill-tiers";
import type { AgentAdapter, InstallInitFlags, Scope } from "../types";
import { readHarnessVersion, resolveProjectRoot } from "../utils";
import { ensureAgyAgentFiles, retireAgyProductAgent, retireAgyQaAgent, retireAgyQc3Agent, retireAgyQcAgent } from "./agy-agent-files";
import { ensureHostPresent } from "./host-presence";
import { writeMcpServersFile } from "./mcp-config";
import {
  HARNESS_REPO_PATH,
  PROJECT_COMMAND_NAMES,
  ensureLocalHarnessRepo,
  ensureProjectCommandSkillLinks,
} from "./shared-install";

const AGY_LOCAL_TIMEOUT_MS = 10_000;
const AGY_INSTALL_TIMEOUT_MS = 60_000;

const GLOBAL_COMMAND_SKILLS_NOTE =
  `Antigravity project-scoped command skills (${PROJECT_COMMAND_NAMES.join(" / ")}) are linked under .agents/skills/ only with --scope project (plugins mount skills/ directly, not commands/).`;

function runAgy(args: string[], dryRun: boolean, timeoutMs: number): string {
  return runCliCommand([AGY_BIN, ...args], { dryRun, timeoutMs, env: process.env });
}

/** CLI-owned subprocess boundary for the shared read-only Antigravity version probe. */
export function detectAgyPluginVersion(): string | null {
  return detectAgyPluginVersionFromHealth(os.homedir(), (args) => runAgy(args, false, AGY_LOCAL_TIMEOUT_MS));
}

function readCheckoutVersion(): string | null {
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(HARNESS_REPO_PATH, "package.json"), "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" && parsed.version.trim() !== "" ? parsed.version.trim() : null;
  } catch {
    return null;
  }
}

// see docs/commands.md - `agy plugin install` copies its source tree and crashes on Git sockets
// (fsmonitor IPC) or stray FIFOs, so install from a clean temp copy instead.
const AGY_STAGE_EXCLUDES: Record<string, true> = { ".git": true, ".mstar": true, ".tmp": true, node_modules: true };

function stageHarnessRepoCopy(): string {
  const stageRoot = fs.mkdtempSync(path.join(os.tmpdir(), "mstar-agy-plugin-"));
  const copyTree = (source: string, target: string): void => {
    fs.mkdirSync(target, { recursive: true });
    for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
      if (AGY_STAGE_EXCLUDES[entry.name]) continue;
      const from = path.join(source, entry.name);
      const to = path.join(target, entry.name);
      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(from);
      } catch {
        continue;
      }
      if (stat.isDirectory()) copyTree(from, to);
      else if (stat.isSymbolicLink()) fs.symlinkSync(fs.readlinkSync(from), to);
      else if (stat.isFile()) fs.copyFileSync(from, to);
    }
  };
  try {
    copyTree(HARNESS_REPO_PATH, stageRoot);
    return stageRoot;
  } catch (error) {
    fs.rmSync(stageRoot, { recursive: true, force: true });
    throw error;
  }
}

function agyAgentTargetDir(scope: Scope): string {
  return scope === "global"
    ? agyAgentsRoot()
    : path.join(resolveProjectRoot(), ".agents", "agents");
}

async function runInit(scope: Scope, dryRun: boolean, initFlags?: InstallInitFlags) {
  const notes: string[] = [];
  const levelNote = fullSkillLevelNote(initFlags?.level ?? "full");
  if (levelNote !== null) notes.push(levelNote);
  if (!dryRun) await ensureHostPresent("agy");

  notes.push(...ensureLocalHarnessRepo(dryRun));
  if (fs.existsSync(path.join(HARNESS_REPO_PATH, ".git"))) {
    if (dryRun) {
      notes.push(`Would update local harness repo: git -C ${HARNESS_REPO_PATH} pull --ff-only`);
    } else {
      try {
        execFileSync("git", ["-C", HARNESS_REPO_PATH, "pull", "--ff-only"], {
          stdio: "pipe",
          encoding: "utf8",
        });
        notes.push(`Updated local harness repo at ${HARNESS_REPO_PATH}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        notes.push(`Warning: could not ff-only pull ${HARNESS_REPO_PATH} (${message})`);
      }
    }
  }

  const expectedVersion = initFlags?.pluginVersion ?? readHarnessVersion();
  const checkoutVersion = readCheckoutVersion();
  if (checkoutVersion !== null && checkoutVersion !== expectedVersion) {
    const detail = `the local harness checkout at ${HARNESS_REPO_PATH} is at ${checkoutVersion}, while this run targets ${expectedVersion}`;
    if (dryRun) {
      notes.push(`Would check the checkout version after \`git -C ${HARNESS_REPO_PATH} pull --ff-only\` (currently ${checkoutVersion}; this run targets ${expectedVersion}) and refuse if they still differ.`);
    } else {
      throw new Error(
        `${detail}. ` +
          `Recovery: align the checkout (\`git -C ${HARNESS_REPO_PATH} pull --ff-only\`) and re-run init, ` +
          `or install the published plugin (\`${AGY_BIN} plugin install https://github.com/btspoony/mstar-harness\`).`,
      );
    }
  }

  let stagedRepo: string | null = null;
  try {
    if (!dryRun) stagedRepo = stageHarnessRepoCopy();
    const installRoot = stagedRepo ?? HARNESS_REPO_PATH;
    const installArgs = ["plugin", "install", installRoot];
    if (dryRun) {
      notes.push(`Would run: ${AGY_BIN} ${installArgs.join(" ")}`);
    } else {
      try {
        runAgy(installArgs, false, AGY_INSTALL_TIMEOUT_MS);
        notes.push(`Installed Morning Star plugin via ${AGY_BIN} plugin install ${installRoot}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(
          `Failed to install plugin via ${AGY_BIN}: ${message}\n` +
            `Recovery: run \`${AGY_BIN} plugin install ${HARNESS_REPO_PATH}\` (or \`${AGY_BIN} plugin install https://github.com/btspoony/mstar-harness\`) and inspect its output.`,
        );
      }
    }

    if (scope === "project") {
      notes.push(...ensureProjectCommandSkillLinks("agy", "Antigravity", dryRun));
    } else {
      notes.push(GLOBAL_COMMAND_SKILLS_NOTE);
    }
    notes.push(...ensureAgyAgentFiles(path.join(HARNESS_REPO_PATH, "agy", "agents"), agyAgentTargetDir(scope), dryRun, scope));
    notes.push(...retireAgyQaAgent(path.join(agyAgentTargetDir(scope), "qa-engineer.md"), dryRun));
    notes.push(...retireAgyProductAgent(path.join(agyAgentTargetDir(scope), "product-manager.md"), dryRun));
    notes.push(...retireAgyQc3Agent(path.join(agyAgentTargetDir(scope), "qc-specialist-3.md"), dryRun));
    notes.push(...retireAgyQcAgent(path.join(agyAgentTargetDir(scope), "qc-specialist.md"), dryRun));
    notes.push(...retireAgyQcAgent(path.join(agyAgentTargetDir(scope), "qc-specialist-2.md"), dryRun));
    if (initFlags?.withMcp === true) {
      writeMcpServersFile(
        path.join(os.homedir(), ".gemini", "config", "mcp_config.json"),
        expectedVersion,
        initFlags.mcpProfile ?? "runtime",
        { dryRun, notes },
      );
    }
  } finally {
    if (stagedRepo !== null) fs.rmSync(stagedRepo, { recursive: true, force: true });
  }

  const pluginVersion = dryRun
    ? undefined
    : detectAgyPluginVersion() ?? undefined;

  return {
    location: agyPluginInstallPath(),
    notes,
    ...(pluginVersion === undefined ? {} : { pluginVersion }),
  };
}

export const agyAdapter: AgentAdapter = {
  target: "agy",
  mode: "install",
  installsPlugin: true,
  runInstallInit: (scope, dryRun, initFlags) => runInit(scope, dryRun, initFlags),
};
