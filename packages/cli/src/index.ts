#!/usr/bin/env node
import fs from "node:fs";
import type { CommandEnvelope } from "@mstar-harness/commands/lazy";
import { resolveProcessHarnessDir } from "@mstar-harness/engine/kernel";
import { Command, CommanderError, Option } from "commander";
import path from "node:path";
import pc from "picocolors";
import { getAdapter } from "./adapters";
import { buildModelAssignments } from "./assignment";
import { ROLE_GROUPS } from "./constants";
import { cliDefinitionsFor, mapParserError, registerCliCommands } from "./command-adapter";
import {
  chooseCliVersion,
  detectPublishedLatest,
  ensureGlobalCli,
  formatVersionSkewWarning,
  type EnsureGlobalCliResult,
} from "./global-cli";
import { SUPPORTED_TARGETS, type InitOptions } from "./types";
import { MCP_PROFILES, isMcpProfile } from "./adapters/mcp-config";
import { parseCsv, readHarnessVersion, readJson, reportSurfaceVersions, writeJson } from "./utils";
import { registerMcpCommand } from "./mcp/command";
import { runSetup, type SetupLevel } from "./setup";
import { isSkillLevel, resolveSkillLevel, SKILL_LEVELS } from "./setup/skill-tiers";

const packageVersion = readHarnessVersion();
const program = new Command();

function logStep(message: string) {
  console.log(pc.cyan(message));
}

function hasExplicitModelFlags(options: InitOptions): boolean {
  // Presence is the option being supplied, not its truthiness: `--dev-models ""`
  // asked for an override and must not read as "no flag given".
  // see packages/cli/test/init-model-overrides.test.ts
  return options.orcheModel !== undefined || options.strategicModels !== undefined || options.devModels !== undefined
    || options.otherModels !== undefined;
}

function modelFlagValues(raw: string | undefined, csv: boolean): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!csv) return [raw.trim()].filter(Boolean);
  return parseCsv(raw) ?? [];
}

/** Advanced override only — never calls `opencode models` (avoids silent hangs).
 * see packages/cli/CHANGELOG.md */
function resolveExplicitModelAssignments(options: InitOptions): Record<string, string> {
  // Each flag stands on its own: an absent group writes nothing, a present flag
  // that names no model is refused with the same sentence whatever its shape.
  // see packages/cli/test/init-model-overrides.test.ts
  const allow = (label: string, values: string[] | undefined, max: number) => {
    if (values === undefined) return [] as string[];
    if (values.length === 0) throw new Error(`${label}: the supplied value names no model.`);
    if (values.length > max) throw new Error(`${label}: pick at most ${max} model(s).`);
    return values;
  };
  return buildModelAssignments({
    orche: allow("orche-model", modelFlagValues(options.orcheModel, false), 1),
    strategic: allow("strategic-models", modelFlagValues(options.strategicModels, true), ROLE_GROUPS.strategic.length),
    dev: allow("dev-models", modelFlagValues(options.devModels, true), ROLE_GROUPS.dev.length),
    others: allow("other-models", modelFlagValues(options.otherModels, true), 3),
  });
}

type AlignCliAndPluginInput = {
  packageVersion: string;
  dryRun: boolean;
  noGlobalCli: boolean;
  /** Only an adapter that installed a plugin can be at a version.
   *  see packages/cli/test/global-cli.test.ts */
  installedPluginVersion?: string;
  /** Already-probed published latest: an install-mode run probes it before it
   *  mutates the host and must not probe twice. Omitted here means "probe now".
   *  see packages/cli/test/global-cli.test.ts */
  latest?: string | null;
};

type AlignCliAndPluginResult = {
  latest: string | null;
  chosen: string;
  globalResult: EnsureGlobalCliResult;
  /** The shared refusal sentence, when the run left the two apart.
   *  see packages/cli/test/global-cli.test.ts */
  failure: { message: string } | null;
};

/**
 * The one version-alignment tail both init modes run: resolve the published
 * latest, install the matching global CLI, and name every way the plugin and
 * the CLI on PATH end apart. Each mode prints its own status lines and decides
 * when to throw; the refusal sentence has one owner here.
 * see packages/cli/test/global-cli.test.ts
 */
function alignCliAndPlugin(input: AlignCliAndPluginInput): AlignCliAndPluginResult {
  const { packageVersion, installedPluginVersion } = input;
  // --no-global-cli is a no-network opt-out: the probe exists only to inform the
  // global install, so it is skipped with it.
  // see packages/cli/test/global-cli.test.ts
  const latest = input.latest !== undefined
    ? input.latest
    : input.dryRun || input.noGlobalCli ? null : detectPublishedLatest();
  const chosen = chooseCliVersion(packageVersion, latest);
  const globalResult = ensureGlobalCli({
    version: packageVersion,
    latest,
    dryRun: input.dryRun,
    noGlobalCli: input.noGlobalCli,
  });
  // Skew is refused whether or not the global update succeeded: a linked
  // checkout can lag the version this run selected even when the CLI install
  // worked, and a checkout ahead of it is as far apart as one behind it.
  // see packages/cli/test/global-cli.test.ts
  const pluginMismatched = installedPluginVersion !== undefined && installedPluginVersion !== chosen;
  // A failed update matters only when it was meant to move the CLI forward:
  // PATH then stays on the running version instead of the one this run promised.
  // see packages/cli/test/global-cli.test.ts
  const globalFailed = globalResult.action === "failed" && chosen !== packageVersion;
  if (!pluginMismatched && !globalFailed) return { latest, chosen, globalResult, failure: null };
  // Each refusal states the cause that actually happened and the route that
  // repairs it; either can be sidestepped on the running version.
  // see packages/cli/test/global-cli.test.ts
  const causes = [
    ...(pluginMismatched ? [`The host plugin is at ${installedPluginVersion}, while this run targets ${chosen}.`] : []),
    ...(globalFailed ? [`The global install of ${globalResult.spec} failed, so the CLI on PATH stays at ${packageVersion}.`] : []),
  ];
  const recoveries = [
    ...(pluginMismatched ? [`realign the plugin (\`git -C ~/.mstar/harness pull --ff-only\` then re-run init, or install the published plugin at ${chosen})`] : []),
    ...(globalFailed ? [`fix the global install (\`npm i -g @mstar-harness/cli@${chosen}\`)`] : []),
  ];
  return {
    latest,
    chosen,
    globalResult,
    failure: {
      message: `${causes.join(" ")}\n`
        + `Recovery: ${recoveries.join(", or ")}, or re-run with --no-global-cli to stay on the running version ${packageVersion}.`,
    },
  };
}

async function runInit(options: InitOptions) {
  const target = options.target || "opencode";
  const adapter = getAdapter(target);
  const scope = options.scope ?? adapter.defaultScope ?? "project";
  const level = resolveSkillLevel(options.level);
  if (options.mcpProfile !== undefined && options.withMcp !== true) {
    throw new Error("--mcp-profile requires --with-mcp");
  }
  const withMcp = options.withMcp === true;
  const mcpProfile = withMcp ? options.mcpProfile ?? "runtime" : undefined;
  if (!options.scope && adapter.defaultScope !== undefined && adapter.defaultScope !== "project") {
    console.log(pc.dim(`This target installs host-wide; using --scope ${adapter.defaultScope}.`));
  } else if (!options.scope) {
    console.log(pc.dim("Scope not provided; defaulting to project."));
  }
  if (adapter.mode === "install") {
    logStep("Step 2/2 - Run target install flow");
    // Resolve the version decision BEFORE mutating the host: the plugin the host
    // installs and the global CLI must end on the same version, and the operator
    // must see the pairing this run leaves behind.
    // see packages/cli/test/global-cli.test.ts
    const latest = options.dryRun || options.noGlobalCli ? null : detectPublishedLatest();
    const chosenCli = chooseCliVersion(packageVersion, latest);
    const installResult = await adapter.runInstallInit?.(scope, !!options.dryRun, {
      noFallbacks: options.noFallbacks,
      pluginVersion: chosenCli,
      level,
      withMcp,
      ...(options.mcpProfile === undefined ? {} : { mcpProfile: options.mcpProfile }),
    });
    if (!installResult) throw new Error(`Adapter ${target} does not implement install init flow.`);
    console.log(pc.green(`Status: ${options.dryRun ? "ready (dry-run)" : "configured"} (${scope})`));
    console.log(`Target: ${target}`);
    console.log(`Skill level: ${level}`);
    console.log(`MCP: ${withMcp ? `enabled (profile ${mcpProfile})` : "off (default 0 MCP tools)"}`);
    console.log(`Install location: ${installResult.location}`);
    for (const note of installResult.notes) console.log(`  - ${note}`);
    const alignment = alignCliAndPlugin({
      packageVersion,
      dryRun: !!options.dryRun,
      noGlobalCli: !!options.noGlobalCli,
      latest,
      // Only an adapter that installs a plugin can be reported at a version, and
      // that version is the one it actually installed (a linked tree carries the
      // checkout's version, not the one this run chose); the others register a
      // marketplace or write config and leave the plugin install to the operator.
      // An adapter that could not establish the installed version says so: the
      // version this run *chose* is not evidence of what is on disk.
      // see packages/cli/test/global-cli.test.ts
      ...(installResult.pluginVersion === undefined ? {} : { installedPluginVersion: installResult.pluginVersion }),
    });
    const skew = formatVersionSkewWarning(packageVersion, alignment.latest);
    if (skew !== null) console.log(skew);
    const globalResult = alignment.globalResult;
    const globalState = globalResult.action === "installed"
      ? `installed ${globalResult.spec}`
      : globalResult.action === "failed"
        ? `install FAILED for ${globalResult.spec} - the CLI on PATH was not updated`
        : globalResult.reason === "already-matching"
          ? "already matching"
          : globalResult.reason;
    console.log(
      adapter.installsPlugin === true
        ? `Plugin version: ${installResult.pluginVersion ?? "unconfirmed (the existing row was skipped and its manifest is unreadable)"}; global CLI: ${globalState}.`
        : `Global CLI: ${globalState}.`,
    );
    if (alignment.failure !== null) throw new Error(alignment.failure.message);
    console.log(`Next: npx -y @mstar-harness/cli@${chosenCli} doctor --target ${target}${scope === "project" ? "" : " --scope global"}`);
    return;
  }
  const useExplicitModels = hasExplicitModelFlags(options);
  const assignments = useExplicitModels ? resolveExplicitModelAssignments(options) : {};
  logStep(useExplicitModels
    ? "Step 3/4 - Apply explicit role model overrides from CLI flags"
    : "Step 3/4 - Fast setup (schema + plugin; OpenCode default models)");
  logStep("Step 4/4 - Update config");
  const latest = options.dryRun || options.noGlobalCli ? null : detectPublishedLatest();
  const initOpts = {
    dryRun: !!options.dryRun,
    pluginVersion: chooseCliVersion(packageVersion, latest),
    level,
    withMcp,
    ...(options.mcpProfile === undefined ? {} : { mcpProfile: options.mcpProfile }),
  };
  const configPath = adapter.resolveConfigPath?.(scope, options.output);
  if (!configPath) throw new Error(`Adapter ${target} does not implement config path resolution.`);
  try {
    const stat = fs.lstatSync(configPath);
    if (stat.isSymbolicLink() || !stat.isFile()) {
      throw new Error(`Refusing to replace non-regular config path ${configPath}. Point the installer at a regular path or resolve the link intentionally.`);
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  const updated = await adapter.mutateConfigForInit?.(readJson(configPath), assignments, initOpts);
  if (!updated) throw new Error(`Adapter ${target} does not implement init mutation.`);
  const checkErrors = adapter.validateConfig?.(updated, initOpts) || [];
  if (checkErrors.length) throw new Error(`Configuration verification failed:\n- ${checkErrors.join("\n- ")}`);
  if (!options.dryRun) {
    writeJson(configPath, updated);
    const persistedErrors = adapter.validateConfig?.(readJson(configPath), initOpts) || [];
    if (persistedErrors.length) throw new Error(`Post-write verification failed:\n- ${persistedErrors.join("\n- ")}`);
  }
  console.log(pc.green(`Status: ${options.dryRun ? "ready (dry-run)" : "configured"} (${scope})`));
  console.log(`Target: ${target}`);
  console.log(`Skill level: ${level}`);
  console.log(`MCP: ${withMcp ? `enabled (profile ${mcpProfile})` : "off (default 0 MCP tools)"}`);
  console.log(`Config file: ${configPath}`);
  if (adapter.printPostSetupSummary) adapter.printPostSetupSummary(updated, initOpts);
  for (const [roleId, modelId] of Object.entries(assignments)) console.log(`  - ${roleId}: ${modelId}`);
  // The config-only path mutates no host plugin, but a failed global update still
  // leaves the newer CLI un-installed: the shared tail reports it as a failure.
  // see packages/cli/test/global-cli.test.ts
  const alignment = alignCliAndPlugin({
    packageVersion,
    dryRun: !!options.dryRun,
    noGlobalCli: !!options.noGlobalCli,
    latest,
  });
  const skew = formatVersionSkewWarning(packageVersion, alignment.latest);
  if (skew !== null) console.log(skew);
  if (alignment.failure !== null) throw new Error(alignment.failure.message);
}

program.name("mstar-harness").description("Morning Star harness CLI for target-based agent bootstrap").version(packageVersion);
program.addHelpText(
  "after",
  "Skill: read mstar-use-cli before choosing or running a command.\nOne exact contract: mstar schema --command <id>.",
);
program
  .command("setup")
  .description("Repo-local readiness setup: detect hosts, harness files, and install host-agnostic Git hooks (prints a JSON readiness report)")
  .addOption(new Option("--level <level>", "Readiness level: core or full").default("core"))
  .option("--with-mcp", "Opt in to mounting the Morning Star MCP server (default: off, 0 MCP tools)")
  .addOption(new Option("--mcp-profile <profile>", "MCP tool profile for --with-mcp: runtime (default) or full").choices([...MCP_PROFILES]))
  .option("--hooks", "Install the repo-local Git hooks into .mstar/hooks")
  .option("--no-hooks", "Do not install or change Git hooks")
  .option("--check", "Read-only readiness and hook status check: deterministic JSON output and non-zero exit when readiness is incomplete")
  .option("--ci", "Read-only CI readiness check: deterministic JSON output and non-zero exit when readiness is incomplete")
  .option("--dry-run", "Preview hook actions and readiness without writing hooks or git config")
  .option("--uninstall-hooks", "Remove .mstar/hooks scripts and restore the previous core.hooksPath")
  .action(async (options: {
    level: string;
    withMcp?: boolean;
    mcpProfile?: string;
    hooks?: boolean;
    ci?: boolean;
    check?: boolean;
    dryRun?: boolean;
    uninstallHooks?: boolean;
  }) => {
    if (!isSkillLevel(options.level)) {
      console.error(`error: option '--level <level>' argument '${options.level}' is invalid. Allowed choices are ${SKILL_LEVELS.join(", ")}.`);
      process.exitCode = 2;
      return;
    }
    if (options.mcpProfile !== undefined && !isMcpProfile(options.mcpProfile)) {
      console.error(`error: option '--mcp-profile <profile>' argument '${options.mcpProfile}' is invalid. Allowed choices are ${MCP_PROFILES.join(", ")}.`);
      process.exitCode = 2;
      return;
    }
    if (options.mcpProfile !== undefined && options.withMcp !== true) {
      console.error("error: --mcp-profile requires --with-mcp.");
      process.exitCode = 2;
      return;
    }
    const report = runSetup({
      level: options.level satisfies SetupLevel,
      withMcp: options.withMcp,
      mcpProfile: options.mcpProfile,
      hooks: options.hooks,
      ci: options.ci,
      check: options.check,
      dryRun: options.dryRun,
      uninstallHooks: options.uninstallHooks,
    });
    console.log(JSON.stringify(report, null, 2));
    if (((options.ci || options.check) && !report.ready) || report.hooks.error !== undefined) process.exitCode = 1;
  });

program
  .command("init")
  .description("Target-aware setup for agent bootstrap")
  .addOption(new Option("--target <target>", "Install target").choices([...SUPPORTED_TARGETS]).default("opencode"))
  .addOption(new Option("--scope <scope>", "Config scope (default: project, or the target's single supported scope)").choices(["global", "project"]))
  .addOption(new Option("--level <level>", "Skill exposure level: core (default) or full").default("core"))
  .option("--with-mcp", "Opt in to mounting the Morning Star MCP server (default: off, 0 MCP tools)")
  .addOption(new Option("--mcp-profile <profile>", "MCP tool profile for --with-mcp: runtime (default) or full").choices([...MCP_PROFILES]))
  .option("--output <path>", "Config file path override, relative to project root")
  .option("--dry-run", "Preview result without writing config")
  .option("--no-fallbacks", "Skip installing the dsh-llm-fallbacks plugin (dsh target only)")
  .option("--no-global-cli", "Skip installing the matching-version @mstar-harness/cli globally after init")
  .option("--orche-model <model>", "Optional: model for orchestrator (advanced override)")
  .addOption(new Option("--pm-model <model>", "Retired: use --orche-model").hideHelp())
  .option("--strategic-models <a,b,c,d>", `Optional: models for ${ROLE_GROUPS.strategic.join("/")}`)
  .option("--dev-models <a,b,c>", `Optional: models for ${ROLE_GROUPS.dev.join("/")}`)
  .option("--other-models <a,b,c>", "Optional: models for remaining roles")
  .action(async (options: Omit<InitOptions, "level"> & { fallbacks?: boolean; globalCli?: boolean; pmModel?: string; level: string }) => {
    const { pmModel, level, ...rest } = options;
    if (pmModel !== undefined) {
      throw new Error("--pm-model is retired; use --orche-model (writes agents.orchestrator.model)");
    }
    if (!isSkillLevel(level)) {
      console.error(`error: option '--level <level>' argument '${level}' is invalid. Allowed choices are ${SKILL_LEVELS.join(", ")}.`);
      process.exitCode = 2;
      return;
    }
    if (rest.mcpProfile !== undefined && !isMcpProfile(rest.mcpProfile)) {
      console.error(`error: option '--mcp-profile <profile>' argument '${rest.mcpProfile}' is invalid. Allowed choices are ${MCP_PROFILES.join(", ")}.`);
      process.exitCode = 2;
      return;
    }
    if (rest.mcpProfile !== undefined && rest.withMcp !== true) {
      console.error("error: --mcp-profile requires --with-mcp.");
      process.exitCode = 2;
      return;
    }
    await runInit({ ...rest, level: resolveSkillLevel(level), noFallbacks: rest.fallbacks === false, noGlobalCli: rest.globalCli === false });
  });

// Relative path arguments of the dev commands resolve against the project
// root (audit-002 F-S2), which a caller may pin with MSTAR_CLI_PROJECT_ROOT;
// otherwise the invocation directory stays the base.
// see packages/cli/test/project-root-cli.test.ts
const invocationCwd = process.env.MSTAR_CLI_PROJECT_ROOT === undefined || process.env.MSTAR_CLI_PROJECT_ROOT === ""
  ? process.cwd()
  : path.resolve(process.env.MSTAR_CLI_PROJECT_ROOT);

// The fixed root ignores retired declarations; no command is blocked by an old
// `.mstarc` key.
// see packages/engine/src/kernel/path.ts (resolveProcessHarnessDir)
const controlRoot = resolveProcessHarnessDir(invocationCwd);

// see packages/cli/src/command-adapter.ts (cliDefinitionsFor): only the invoked
// family registers, so an unrelated read does not initialize every domain.
const definitions = await cliDefinitionsFor(process.argv);
registerCliCommands(program, definitions, {
  cwd: invocationCwd,
  controlRoot,
  versions: reportSurfaceVersions,
});
registerMcpCommand(program);

type UsageEnvelope = Extract<CommandEnvelope, { status: "usage" }>;

function planCompleteHintEnvelope(argv: readonly string[], usage: UsageEnvelope): UsageEnvelope {
  const tokens = argv.slice(2).filter((token) => token !== "--");
  const verb = tokens[1];
  if (tokens[0] !== "plan" || verb !== "complete") return usage;
  const invoked = ["mstar", tokens[0], verb].join(" ");
  const suggestion = ["mstar", tokens[0], "done"].join(" ");
  const suggestionHelp = `${suggestion} --help`;
  const existingDetails = usage.details !== undefined && typeof usage.details === "object" && !Array.isArray(usage.details)
    ? usage.details as Record<string, unknown>
    : {};
  return {
    ...usage,
    message: `\`${invoked}\` is not a command; use \`${suggestion}\`.`,
    details: {
      ...existingDetails,
      helpRoute: suggestionHelp,
      recovery: `Run \`${suggestionHelp}\` for the required arguments and evidence file, then complete the plan with \`${suggestion}\`.`,
    },
    next: [["mstar", tokens[0], "done", "--help"]],
  };
}

async function parseCli(argv: string[]): Promise<void> {
  await program.parseAsync(argv).catch((error: unknown) => {
    const usage = mapParserError(error, argv, definitions);
    if (usage !== null) {
      const envelope = usage.status === "usage" ? planCompleteHintEnvelope(argv, usage) : usage;
      console.log(JSON.stringify(envelope));
      process.exitCode = envelope.exitCode;
      return;
    }
    if (error instanceof CommanderError) {
      process.exitCode = error.exitCode;
      return;
    }
    console.error(pc.red(`Setup failed: ${error instanceof Error ? error.message : String(error)}`));
    process.exitCode = 1;
  });
}

void parseCli(process.argv);
