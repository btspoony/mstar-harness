#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import { resolveProcessHarnessDir, resolveProjectRoot } from "@mstar-harness/engine/kernel";
import { agyAgentsRoot, refusalEnvelope, type CommandDefinition, type CommandEnvelope } from "@mstar-harness/commands/lazy";
import { Command, CommanderError, Option } from "commander";
import path from "node:path";
import pc from "picocolors";
import { getAdapter } from "./adapters";
import {
  validateRetiredAgyProductAgent,
  validateRetiredAgyQaAgent,
  validateRetiredAgyQc3Agent,
} from "./adapters/agy-agent-files";
import {
  validateRetiredCodexProductAgent,
  validateRetiredCodexQaAgent,
  validateRetiredCodexQc3Agent,
} from "./adapters/codex-agent-files";
import { buildModelAssignments } from "./assignment";
import { cliDefinitionsFor, mapParserError, registerCliCommands, writeEnvelope } from "./command-adapter";
import {
  chooseCliVersion,
  detectDoctorTargets,
  detectPublishedLatest,
  ensureGlobalCli,
  formatVersionSkewWarning,
  type DetectedDoctorTarget,
  type EnsureGlobalCliResult,
} from "./global-cli";
import { detectInstalledPluginVersion } from "./plugin-version-alignment";
import { SUPPORTED_TARGETS, type InitOptions, type Scope } from "./types";
import { parseCsv, readHarnessVersion, readJson, reportSurfaceVersions, writeJson } from "./utils";
import { registerMcpCommand } from "./mcp/command";

const packageVersion = readHarnessVersion();
const program = new Command();

function logStep(message: string) {
  console.log(pc.cyan(message));
}

function hasExplicitModelFlags(options: InitOptions): boolean {
  // Presence is the option being supplied, not its truthiness: `--dev-models ""`
  // asked for an override and must not read as "no flag given".
  return options.pmModel !== undefined || options.strategicModels !== undefined || options.devModels !== undefined
    || options.qcModels !== undefined || options.otherModels !== undefined;
}

/** Model ids from one override flag; `undefined` means the flag was absent. */
function modelFlagValues(raw: string | undefined, csv: boolean): string[] | undefined {
  if (raw === undefined) return undefined;
  if (!csv) return [raw.trim()].filter(Boolean);
  return parseCsv(raw) ?? [];
}

/** Advanced override only — never calls `opencode models` (avoids silent hangs). */
function resolveExplicitModelAssignments(options: InitOptions): Record<string, string> {
  // Each flag stands on its own: an absent group writes nothing, a present flag
  // that names no model is refused with the same sentence whatever its shape.
  const allow = (label: string, values: string[] | undefined, max: number) => {
    if (values === undefined) return [] as string[];
    if (values.length === 0) throw new Error(`${label}: the supplied value names no model.`);
    if (values.length > max) throw new Error(`${label}: pick at most ${max} model(s).`);
    return values;
  };
  return buildModelAssignments({
    pm: allow("pm-model", modelFlagValues(options.pmModel, false), 1),
    strategic: allow("strategic-models", modelFlagValues(options.strategicModels, true), 3),
    dev: allow("dev-models", modelFlagValues(options.devModels, true), 3),
    qc: allow("qc-models", modelFlagValues(options.qcModels, true), 3),
    others: allow("other-models", modelFlagValues(options.otherModels, true), 3),
  });
}

type AlignCliAndPluginInput = {
  packageVersion: string;
  dryRun: boolean;
  noGlobalCli: boolean;
  /** Only an adapter that installed a plugin can be at a version. */
  installedPluginVersion?: string;
  /** Already-probed published latest: an install-mode run probes it before it
   *  mutates the host and must not probe twice. Omitted here means "probe now". */
  latest?: string | null;
};

type AlignCliAndPluginResult = {
  latest: string | null;
  chosen: string;
  globalResult: EnsureGlobalCliResult;
  /** The shared refusal sentence, when the run left the two apart. */
  failure: { message: string } | null;
};

/**
 * The one version-alignment tail both init modes run: resolve the published
 * latest, install the matching global CLI, and name every way the plugin and
 * the CLI on PATH end apart. Each mode prints its own status lines and decides
 * when to throw; the refusal sentence has one owner here.
 */
function alignCliAndPlugin(input: AlignCliAndPluginInput): AlignCliAndPluginResult {
  const { packageVersion, installedPluginVersion } = input;
  // --no-global-cli is a no-network opt-out: the probe exists only to inform the
  // global install, so it is skipped with it.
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
  const pluginMismatched = installedPluginVersion !== undefined && installedPluginVersion !== chosen;
  // A failed update matters only when it was meant to move the CLI forward:
  // PATH then stays on the running version instead of the one this run promised.
  const globalFailed = globalResult.action === "failed" && chosen !== packageVersion;
  if (!pluginMismatched && !globalFailed) return { latest, chosen, globalResult, failure: null };
  // Each refusal states the cause that actually happened and the route that
  // repairs it; either can be sidestepped on the running version.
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
    // --no-global-cli is a no-network opt-out: the probe exists only to inform
    // the global install, so it is skipped with it.
    const latest = options.dryRun || options.noGlobalCli ? null : detectPublishedLatest();
    const chosenCli = chooseCliVersion(packageVersion, latest);
    const installResult = await adapter.runInstallInit?.(scope, !!options.dryRun, {
      noFallbacks: options.noFallbacks,
      pluginVersion: chosenCli,
    });
    if (!installResult) throw new Error(`Adapter ${target} does not implement install init flow.`);
    console.log(pc.green(`Status: ${options.dryRun ? "ready (dry-run)" : "configured"} (${scope})`));
    console.log(`Target: ${target}`);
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
  console.log(`Config file: ${configPath}`);
  if (adapter.printPostSetupSummary) adapter.printPostSetupSummary(updated);
  for (const [roleId, modelId] of Object.entries(assignments)) console.log(`  - ${roleId}: ${modelId}`);
  // The config-only path mutates no host plugin, but a failed global update still
  // leaves the newer CLI un-installed: the shared tail reports it as a failure.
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
  .command("init")
  .description("Target-aware setup for agent bootstrap")
  .addOption(new Option("--target <target>", "Install target").choices([...SUPPORTED_TARGETS]).default("opencode"))
  .addOption(new Option("--scope <scope>", "Config scope (default: project, or the target's single supported scope)").choices(["global", "project"]))
  .option("--output <path>", "Config file path override, relative to project root")
  .option("--dry-run", "Preview result without writing config")
  .option("--no-fallbacks", "Skip installing the dsh-llm-fallbacks plugin (dsh target only)")
  .option("--no-global-cli", "Skip installing the matching-version @mstar-harness/cli globally after init")
  .option("--pm-model <model>", "Optional: model for project-manager (advanced override)")
  .option("--strategic-models <a,b,c>", "Optional: models for architect/prompt-engineer")
  .option("--dev-models <a,b,c>", "Optional: models for fullstack-dev/fullstack-dev-2/frontend-dev")
  .option("--qc-models <a,b,c>", "Optional: models for qc seats")
  .option("--other-models <a,b,c>", "Optional: models for remaining roles")
  .action(async (options: InitOptions & { fallbacks?: boolean; globalCli?: boolean }) => {
    await runInit({ ...options, noFallbacks: options.fallbacks === false, noGlobalCli: options.globalCli === false });
  });

// Relative path arguments of the dev commands resolve against the project
// root (audit-002 F-S2), which a caller may pin with MSTAR_CLI_PROJECT_ROOT;
// otherwise the invocation directory stays the base.
const invocationCwd = process.env.MSTAR_CLI_PROJECT_ROOT === undefined || process.env.MSTAR_CLI_PROJECT_ROOT === ""
  ? process.cwd()
  : path.resolve(process.env.MSTAR_CLI_PROJECT_ROOT);

// why: the fixed root ignores retired declarations; no command is blocked by
// an old `.mstarc` key.
const controlRoot = resolveProcessHarnessDir(invocationCwd);

// see packages/cli/src/command-adapter.ts (cliDefinitionsFor): only the invoked
// family registers, so an unrelated read does not initialize every domain.
const definitions = withRetiredAgentDoctorCheck(await cliDefinitionsFor(process.argv));
registerCliCommands(program, definitions, {
  cwd: invocationCwd,
  controlRoot,
  versions: reportSurfaceVersions,
});
registerMcpCommand(program);

function collectRetiredAgentFindings(target: string, scope: Scope, projectRoot: string): string[] {
  if (target === "codex") {
    const agentsDir = scope === "global"
      ? path.join(os.homedir(), ".codex", "agents")
      : path.join(projectRoot, ".codex", "agents");
    return [
      ...validateRetiredCodexQaAgent(path.join(agentsDir, "qa-engineer.toml"), scope),
      ...validateRetiredCodexProductAgent(path.join(agentsDir, "product-manager.toml"), scope),
      ...validateRetiredCodexQc3Agent(path.join(agentsDir, "qc-specialist-3.toml"), scope),
    ];
  }
  if (target === "agy") {
    const agentsDir = scope === "global"
      ? agyAgentsRoot()
      : path.join(projectRoot, ".agents", "agents");
    return [
      ...validateRetiredAgyQaAgent(path.join(agentsDir, "qa-engineer.md"), scope),
      ...validateRetiredAgyProductAgent(path.join(agentsDir, "product-manager.md"), scope),
      ...validateRetiredAgyQc3Agent(path.join(agentsDir, "qc-specialist-3.md"), scope),
    ];
  }
  return [];
}

function augmentDoctorEnvelopeWithRetiredAgents(
  envelope: CommandEnvelope,
  target: "codex" | "agy",
  scope: Scope,
  cwd: string,
): CommandEnvelope {
  const retiredAgents = collectRetiredAgentFindings(target, scope, resolveProjectRoot(cwd));
  if (retiredAgents.length === 0) return envelope;
  const recoveryHint = `mstar-harness init --target ${target} --scope ${scope}`;
  if (envelope.status === "ok") {
    const baseData = envelope.data !== null && typeof envelope.data === "object"
      ? envelope.data as Record<string, unknown>
      : {};
    const existingErrors = Array.isArray(baseData.errors) ? baseData.errors as string[] : [];
    const errors = [...existingErrors, ...retiredAgents];
    return refusalEnvelope({
      command: "doctor",
      status: "refused",
      code: "doctor.unhealthy",
      exitCode: 1,
      message: `${errors.length} issue(s)`,
      details: { ...baseData, errors, retiredAgents },
      recovery: `Run: ${recoveryHint}`,
    });
  }
  if (envelope.status === "refused" && envelope.code === "doctor.unhealthy") {
    const baseDetails = envelope.details !== undefined ? envelope.details : {};
    const existingErrors = Array.isArray(baseDetails.errors) ? baseDetails.errors as string[] : [];
    const errors = [...existingErrors, ...retiredAgents];
    const existingRecovery = typeof baseDetails.recovery === "string" ? baseDetails.recovery : "";
    const recovery = existingRecovery.includes(recoveryHint)
      ? existingRecovery
      : existingRecovery === ""
        ? `Run: ${recoveryHint}`
        : `${existingRecovery} Run: ${recoveryHint}`;
    return refusalEnvelope({
      command: "doctor",
      status: "refused",
      code: "doctor.unhealthy",
      exitCode: 1,
      message: `${errors.length} issue(s)`,
      details: { ...baseDetails, errors, retiredAgents },
      recovery,
    });
  }
  return envelope;
}

// see packages/commands/src/families/local.ts (doctor): retired-agent checks run
// in the CLI wrapper so explicit and auto-detected invocations share one path.
function withRetiredAgentDoctorCheck(
  rawDefinitions: readonly CommandDefinition[],
): readonly CommandDefinition[] {
  return rawDefinitions.map((entry) => {
    if (entry.id !== "doctor") return entry;
    return {
      ...entry,
      async execute(input, context) {
        const envelope = await entry.execute(input, context);
        const parsed = input as { target?: unknown; scope?: unknown };
        const target = typeof parsed.target === "string" ? parsed.target : "";
        const scope: Scope = parsed.scope === "global" ? "global" : "project";
        if (target !== "codex" && target !== "agy") return envelope;
        return augmentDoctorEnvelopeWithRetiredAgents(envelope, target, scope, context.cwd);
      },
    };
  });
}

function parseBareDoctorInvocation(argv: readonly string[]): { bare: true; scope?: Scope; args: string[] } | { bare: false } {
  const args = argv.slice(2);
  if (args[0] !== "doctor") return { bare: false };
  if (args.includes("-h") || args.includes("--help")) return { bare: false };
  if (args.some((token) => token === "--target" || token.startsWith("--target="))) return { bare: false };
  let scope: Scope | undefined;
  for (let index = 1; index < args.length; index++) {
    const token = args[index]!;
    if (token === "--scope" && (args[index + 1] === "project" || args[index + 1] === "global")) {
      scope = args[index + 1] as Scope;
      index++;
      continue;
    }
    if (token === "--scope=project" || token === "--scope=global") {
      scope = token.slice("--scope=".length) as Scope;
      continue;
    }
    return { bare: false };
  }
  return { bare: true, scope, args };
}

async function parseCli(argv: string[]): Promise<void> {
  await program.parseAsync(argv).catch((error: unknown) => {
    const usage = mapParserError(error, argv, definitions);
    if (usage !== null) {
      console.log(JSON.stringify(usage));
      process.exitCode = usage.exitCode;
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

const bareDoctor = parseBareDoctorInvocation(process.argv);
if (bareDoctor.bare) {
  const resolvedProjectRoot = resolveProjectRoot(invocationCwd);
  const detected: DetectedDoctorTarget[] = detectDoctorTargets({
    projectRoot: resolvedProjectRoot,
    scope: bareDoctor.scope,
  });
  if (detected.length === 0) {
    const supported = SUPPORTED_TARGETS.join(", ");
    writeEnvelope(refusalEnvelope({
      command: "doctor",
      status: "refused",
      code: "doctor.target-undetected",
      exitCode: 1,
      message: bareDoctor.scope === undefined
        ? "No configured Morning Star host target was detected in this project or home directory."
        : `No configured Morning Star host target was detected for --scope ${bareDoctor.scope}.`,
      details: {
        detectedTargets: [],
        supportedTargets: [...SUPPORTED_TARGETS],
        projectRoot: resolvedProjectRoot,
        ...(bareDoctor.scope === undefined ? {} : { scope: bareDoctor.scope }),
      },
      recovery: `Specify a host target explicitly: mstar doctor --target <${supported}> [--scope project|global]`,
    }));
  } else if (detected.length === 1) {
    const single = detected[0]!;
    await parseCli([process.argv[0]!, process.argv[1]!, "doctor", "--target", single.target, "--scope", single.scope]);
  } else {
    const doctorDef = definitions.find((entry) => entry.id === "doctor");
    if (doctorDef === undefined) {
      throw new Error("doctor command definition is unavailable.");
    }
    const results = [];
    for (const entry of detected) {
      const controller = new AbortController();
      const envelope = await doctorDef.execute(
        { target: entry.target, scope: entry.scope },
        {
          cwd: invocationCwd,
          controlRoot,
          versions: reportSurfaceVersions,
          signal: controller.signal,
          effects: {
            readInput: async () => "",
            spawn: () => { throw new Error("spawn unavailable during doctor auto-detect"); },
            writeStderr: (message) => process.stderr.write(`${message}\n`),
            startDashboard: async () => { throw new Error("startDashboard unavailable during doctor auto-detect"); },
            openBrowser: async () => { throw new Error("openBrowser unavailable during doctor auto-detect"); },
            detectPluginVersion: ({ target, scope }) => detectInstalledPluginVersion(target as typeof entry.target, scope as Scope),
          },
        },
      );
      results.push({ target: entry.target, scope: entry.scope, status: envelope.status, exitCode: envelope.exitCode, result: envelope });
    }
    const unhealthy = results.filter((entry) => entry.exitCode !== 0);
    const details = {
      detectedTargets: detected,
      results,
    };
    if (unhealthy.length === 0) {
      writeEnvelope({
        version: 1,
        command: "doctor",
        status: "ok",
        code: "doctor.ok",
        exitCode: 0,
        data: details,
      });
    } else {
      const names = unhealthy.map((entry) => `${entry.target} (${entry.scope})`).join(", ");
      writeEnvelope(refusalEnvelope({
        command: "doctor",
        status: "refused",
        code: "doctor.unhealthy",
        exitCode: 1,
        message: `${unhealthy.length} of ${results.length} detected target(s) reported issues: ${names}`,
        details,
        recovery: "Inspect the reported targets individually with `mstar doctor --target <target> --scope <scope>` and resolve each finding.",
      }));
    }
  }
} else {
  await parseCli(process.argv);
}
