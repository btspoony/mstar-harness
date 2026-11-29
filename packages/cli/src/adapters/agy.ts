import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  AGY_BIN,
  agyPluginInstallPath,
  detectAgyPluginVersion as detectAgyPluginVersionFromHealth,
  diagnoseAgyHost,
} from "@mstar-harness/commands";
import { runCliCommand } from "../exec";
import type { AgentAdapter, Scope } from "../types";
import { ensureHostPresent } from "./host-presence";
import {
  HARNESS_REPO_PATH,
  PROJECT_COMMAND_NAMES,
  ensureLocalHarnessRepo,
  ensureProjectCommandSkillLinks,
  validateLocalHarnessRepo,
  validateProjectCommandSkillLinks,
} from "./shared-install";

const AGY_LOCAL_TIMEOUT_MS = 10_000;
const AGY_INSTALL_TIMEOUT_MS = 60_000;

export const GLOBAL_COMMAND_SKILLS_NOTE =
  `Antigravity project-scoped command skills (${PROJECT_COMMAND_NAMES.join(" / ")}) are linked under .agents/skills/ only with --scope project (plugins mount skills/ directly, not commands/).`;

function runAgy(args: string[], dryRun: boolean, timeoutMs: number): string {
  return runCliCommand([AGY_BIN, ...args], { dryRun, timeoutMs, env: process.env });
}

/** CLI-owned subprocess boundary for the shared read-only Antigravity version probe. */
export function detectAgyPluginVersion(): string | null {
  return detectAgyPluginVersionFromHealth(os.homedir(), (args) => runAgy(args, false, AGY_LOCAL_TIMEOUT_MS));
}

async function runInit(scope: Scope, dryRun: boolean) {
  const notes: string[] = [];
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

  const installArgs = ["plugin", "install", HARNESS_REPO_PATH];
  if (dryRun) {
    notes.push(`Would run: ${AGY_BIN} ${installArgs.join(" ")}`);
  } else {
    try {
      runAgy(installArgs, false, AGY_INSTALL_TIMEOUT_MS);
      notes.push(`Installed Morning Star plugin via ${AGY_BIN} plugin install ${HARNESS_REPO_PATH}`);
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

  const pluginVersion = dryRun
    ? undefined
    : detectAgyPluginVersion() ?? undefined;

  return {
    location: agyPluginInstallPath(),
    notes,
    ...(pluginVersion === undefined ? {} : { pluginVersion }),
  };
}

function runDoctor(scope: Scope) {
  const diagnostic = diagnoseAgyHost((args) => runAgy(args, false, AGY_LOCAL_TIMEOUT_MS));
  const errors = [...validateLocalHarnessRepo(), ...diagnostic.errors];
  if (scope === "project") {
    errors.push(...validateProjectCommandSkillLinks());
  }
  return { location: diagnostic.location, errors, notes: diagnostic.notes };
}

export const agyAdapter: AgentAdapter = {
  target: "agy",
  mode: "install",
  installsPlugin: true,
  runInstallInit: (scope, dryRun) => runInit(scope, dryRun),
  runInstallDoctor: (scope) => runDoctor(scope),
};
