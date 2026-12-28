import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import type { ProcessLanguage } from "../../kernel/mstarc.js";
import { detectUnitOnlyBehavioralProbe } from "./verification-probe.js";
import {
  type SddBoundaryContext,
  VerificationError,
  type VerificationVerdict,
  assertNotInsideSddDir,
  evidencePaths,
  redactVerificationSecrets,
  safeComponent,
} from "./verification-shared.js";
import { type RecordVerificationResult, recordVerification } from "./verification.js";

export const JOURNEY_OUTCOMES = ["passed", "failed", "blocked"] as const;
export type JourneyOutcome = (typeof JOURNEY_OUTCOMES)[number];

export const JOURNEY_COMMAND_TIMEOUT_MS = 90_000;
export const JOURNEY_MAX_BUFFER_BYTES = 10 * 1024 * 1024;

export type JourneyShell = {
  command: string;
  args: (command: string) => string[];
  verbatim: boolean;
};

export type ResolveJourneyShellOptions = {
  platform?: NodeJS.Platform;
  probe?: (cmd: string) => boolean;
  comspec?: string;
};

function probeShOnPath(): boolean {
  const pathValue = process.env.PATH ?? process.env.Path ?? "";
  return pathValue
    .split(delimiter)
    .some((dir) => dir !== "" && (existsSync(join(dir, "sh")) || existsSync(join(dir, "sh.exe"))));
}

/** Select the shell used to execute hermetic journey commands for the current platform. */
export function resolveJourneyShell(options: ResolveJourneyShellOptions = {}): JourneyShell {
  const platform = options.platform ?? process.platform;
  const probe = options.probe ?? probeShOnPath;
  if (platform !== "win32" || probe("sh")) {
    return { command: "sh", args: (command) => ["-c", command], verbatim: false };
  }
  const comspec = options.comspec?.trim() || process.env.ComSpec?.trim() || "cmd.exe";
  return { command: comspec, args: (command) => ["/d", "/s", "/c", `"${command}"`], verbatim: true };
}

export type JourneyCommandResult = {
  exitCode: number | null;
  signal?: string | null;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
  errorMessage?: string;
};

export type PreparedJourneyExecution = {
  scenario: string;
  trimmedCommand: string | null;
  resolvedEvidenceDir: string | null;
};

export type RecordVerificationJourneyInput = {
  harnessRoot: string;
  workflowId: string;
  planId?: string;
  scenario: string;
  command?: string;
  outcome?: JourneyOutcome;
  abilityToFail?: string;
  evidenceDir?: string;
  summary?: string;
  counterexample?: string;
  cpSha?: string;
  lang?: ProcessLanguage;
  cwd?: string;
  userHome?: string;
  env?: Record<string, string | undefined>;
  commandResult?: JourneyCommandResult;
};

export type RecordVerificationJourneyResult = RecordVerificationResult & {
  scenario: string;
  outcome: JourneyOutcome;
  command: string | null;
  exit_code: number | null;
  ability_to_fail: string | null;
};

const GIT_OVERRIDE_ENV_VARS = ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"] as const;

/** Build a sanitized env map for hermetic journey execution without git override variables. */
export function buildHermeticJourneyEnv(baseEnv: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value !== undefined) env[key] = value;
  }
  for (const key of GIT_OVERRIDE_ENV_VARS) {
    delete env[key];
  }
  env.MSTAR_HERMETIC = "1";
  return env;
}

function lastNonEmptyLines(text: string, maxLines: number): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== "")
    .slice(-maxLines);
}

function tailOutput(stdout: string, stderr: string): string | null {
  const stdoutLines = lastNonEmptyLines(redactVerificationSecrets(stdout), 4);
  const stderrLines = lastNonEmptyLines(redactVerificationSecrets(stderr), 6);
  const sections: string[] = [];
  if (stdoutLines.length > 0) sections.push(stdoutLines.join("\n"));
  if (stderrLines.length > 0) sections.push(stderrLines.join("\n"));
  const combined = sections.join("\n").trim();
  if (combined === "") return null;
  return combined.length > 800 ? combined.slice(-800) : combined;
}

function journeyOutcomeToVerdict(outcome: JourneyOutcome): VerificationVerdict {
  if (outcome === "passed") return "on-track";
  if (outcome === "failed") return "impl-drift";
  return "evidence-missing";
}

/** Validate journey identifiers, evidenceDir boundary, outcome, and behavioral probe before spawning. */
export function prepareJourneyExecution(
  input: Pick<
    RecordVerificationJourneyInput,
    "harnessRoot" | "workflowId" | "planId" | "scenario" | "command" | "outcome" | "evidenceDir"
  >,
): PreparedJourneyExecution {
  evidencePaths(input.harnessRoot, input.workflowId, input.planId);

  const scenarioRaw = input.scenario?.trim() ?? "";
  if (scenarioRaw === "") {
    throw new VerificationError("verify.invalid-input", "scenario must be a non-empty string.", {
      field: "scenario",
    });
  }
  const scenario = safeComponent(scenarioRaw, "scenario");

  if (input.outcome !== undefined && !(JOURNEY_OUTCOMES as readonly unknown[]).includes(input.outcome)) {
    throw new VerificationError(
      "verify.invalid-input",
      `outcome must be one of: ${JOURNEY_OUTCOMES.join(", ")}.`,
      { field: "outcome", value: input.outcome },
    );
  }

  const hasCommand = input.command !== undefined && input.command.trim() !== "";
  const trimmedCommand = hasCommand ? input.command!.trim() : null;
  if (trimmedCommand === null && input.outcome === undefined) {
    throw new VerificationError(
      "verify.invalid-input",
      `Provide --command "<hermetic-cmd>" or --outcome <${JOURNEY_OUTCOMES.join("|")}>. ` +
      `Run: mstar verify journey --workflow ${input.workflowId} --scenario ${scenario} --command "<hermetic-cmd>"`,
      { field: "command" },
    );
  }

  const sddCtx: SddBoundaryContext = {
    harnessRoot: input.harnessRoot,
    workflowId: input.workflowId,
    ...(input.planId === undefined ? {} : { planId: input.planId }),
  };
  let resolvedEvidenceDir: string | null = null;
  if (input.evidenceDir !== undefined && input.evidenceDir.trim() !== "") {
    resolvedEvidenceDir = resolve(input.evidenceDir.trim());
    assertNotInsideSddDir(resolvedEvidenceDir, sddCtx, "evidenceDir");
  }

  if (trimmedCommand !== null) {
    const probeCheck = detectUnitOnlyBehavioralProbe(trimmedCommand);
    if (probeCheck.downgraded) {
      const redactedCommand = redactVerificationSecrets(trimmedCommand);
      const redactedMatched = redactVerificationSecrets(probeCheck.matched ?? "");
      throw new VerificationError(
        "verify.invalid-input",
        `Refused unit-only or placeholder behavioral probe (${probeCheck.reason}): "${redactedMatched}". ` +
        `Recover by passing a real built artifact, contract/integration test, or hermetic E2E command: ` +
        `mstar verify journey --workflow ${input.workflowId} --scenario ${scenario} --command "<real-cmd>"`,
        { field: "command", command: redactedCommand, reason: probeCheck.reason, matched: redactedMatched },
      );
    }
  }

  return { scenario, trimmedCommand, resolvedEvidenceDir };
}

/** Execute or record a hermetic journey scenario into the canonical verification manifest, rejecting unit-only probes. */
export function recordVerificationJourney(input: RecordVerificationJourneyInput): RecordVerificationJourneyResult {
  const { scenario, trimmedCommand, resolvedEvidenceDir } = prepareJourneyExecution(input);

  let exitCode: number | null = null;
  let signal: string | null = null;
  let timedOut = false;
  let derivedOutcome: JourneyOutcome;
  let counterexample = input.counterexample?.trim() || undefined;

  if (trimmedCommand !== null) {
    let cmdResult: JourneyCommandResult;
    if (input.commandResult !== undefined) {
      cmdResult = input.commandResult;
    } else {
      const shell = resolveJourneyShell();
      const run = spawnSync(shell.command, shell.args(trimmedCommand), {
        cwd: input.cwd ?? process.cwd(),
        encoding: "utf8",
        env: buildHermeticJourneyEnv(process.env),
        timeout: JOURNEY_COMMAND_TIMEOUT_MS,
        maxBuffer: JOURNEY_MAX_BUFFER_BYTES,
        windowsVerbatimArguments: shell.verbatim,
      });
      const err = run.error as (NodeJS.ErrnoException | undefined);
      cmdResult = {
        exitCode: typeof run.status === "number" ? run.status : null,
        signal: run.signal ?? null,
        stdout: run.stdout ?? "",
        stderr: run.stderr ?? "",
        timedOut: err?.code === "ETIMEDOUT",
        ...(err === undefined ? {} : { errorMessage: err.message }),
      };
    }

    exitCode = cmdResult.exitCode;
    signal = cmdResult.signal ?? null;
    timedOut = cmdResult.timedOut === true;
    const succeeded = !timedOut && cmdResult.errorMessage === undefined && signal === null && exitCode === 0;

    if (!succeeded && input.outcome === "passed") {
      const failureDetail = timedOut
        ? `timed out after ${JOURNEY_COMMAND_TIMEOUT_MS}ms`
        : cmdResult.errorMessage !== undefined
          ? `errored (${redactVerificationSecrets(cmdResult.errorMessage)})`
          : signal !== null
            ? `terminated by signal ${signal}`
            : `exited with status ${String(exitCode)}`;
      throw new VerificationError(
        "verify.invalid-input",
        `Cannot record --outcome passed because the journey command ${failureDetail}. ` +
        `Omit --outcome to record the actual failure, or pass --outcome failed or --outcome blocked.`,
        { field: "outcome", outcome: input.outcome, exit_code: exitCode, signal, timed_out: timedOut },
      );
    }

    derivedOutcome = input.outcome ?? (succeeded ? "passed" : "failed");
    if (!succeeded && counterexample === undefined) {
      const outputTail = tailOutput(cmdResult.stdout, cmdResult.stderr);
      if (timedOut) {
        counterexample = `Command timed out after ${JOURNEY_COMMAND_TIMEOUT_MS}ms${outputTail ? `\n${outputTail}` : ""}`;
      } else if (cmdResult.errorMessage !== undefined) {
        counterexample = outputTail ? `${cmdResult.errorMessage}\n${outputTail}` : cmdResult.errorMessage;
      } else if (signal !== null) {
        counterexample = `Command terminated by signal ${signal}${outputTail ? `\n${outputTail}` : ""}`;
      } else {
        counterexample = outputTail ?? `Command exited with status ${String(exitCode)}`;
      }
    }
  } else {
    derivedOutcome = input.outcome!;
  }

  const redactedCommand = trimmedCommand !== null ? redactVerificationSecrets(trimmedCommand) : null;
  const redactedCounterexample = counterexample !== undefined ? redactVerificationSecrets(counterexample) : undefined;
  const verdict = journeyOutcomeToVerdict(derivedOutcome);
  const summaryParts: string[] = [
    input.summary?.trim() || `Journey ${scenario}: ${derivedOutcome}`,
  ];
  if (redactedCommand !== null) {
    summaryParts.push(`cmd=${redactedCommand}`);
    if (exitCode !== null) summaryParts.push(`exit=${exitCode}`);
    if (signal !== null) summaryParts.push(`signal=${signal}`);
    if (timedOut) summaryParts.push("timed_out=true");
  }
  if (resolvedEvidenceDir !== null && existsSync(resolvedEvidenceDir)) {
    summaryParts.push(`evidence_dir=${resolvedEvidenceDir}`);
  }

  const recordResult = recordVerification({
    harnessRoot: input.harnessRoot,
    workflowId: input.workflowId,
    ...(input.planId === undefined ? {} : { planId: input.planId }),
    cp: scenario,
    verdict,
    summary: summaryParts.join(" | "),
    ...(redactedCounterexample === undefined ? {} : { counterexample: redactedCounterexample }),
    ...(input.abilityToFail === undefined ? {} : { abilityToFail: input.abilityToFail }),
    ...(input.cpSha === undefined ? {} : { cpSha: input.cpSha }),
    ...(input.lang === undefined ? {} : { lang: input.lang }),
    ...(input.cwd === undefined ? {} : { cwd: input.cwd }),
    ...(input.userHome === undefined ? {} : { userHome: input.userHome }),
    ...(input.env === undefined ? {} : { env: input.env }),
  });

  return {
    ...recordResult,
    scenario,
    outcome: derivedOutcome,
    command: redactedCommand,
    exit_code: exitCode,
    ability_to_fail: recordResult.attempt.ability_to_fail ?? null,
  };
}
