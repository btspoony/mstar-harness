/**
 * see packages/engine/src/kernel/mstarc.ts — two-lane language preference
 * resolution and `config.ini` writer.
 *
 * `tracked` comes from repository `.mstarc` `[language].tracked` (default `"en"`).
 * `process` resolves highest-to-lowest across:
 *   explicitProcess -> env (`MSTAR_PROCESS_LANG`) -> `{harnessDir}/config.ini`
 *   -> `{userHome}/.mstar/config.ini` -> `{processRepoRoot ?? repoRoot}/.mstarc` -> `"auto"`.
 * A valid `"auto"` in a higher layer does not stop lookup; resolution keeps
 * falling through for a concrete `"zh"` or `"en"`. When every layer is absent
 * or `"auto"`, `process` is `"auto"` and `sources.process` records the highest
 * layer that explicitly declared `"auto"`, or `"default"` when none did.
 * Invalid values in any layer throw `LanguageConfigError` without masking.
 */
import { randomUUID } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import {
  LANGUAGE_SECTION,
  LanguageConfigError,
  MSTARC_FILE,
  MSTARC_PROCESS_LANG_KEY,
  PROCESS_LANGUAGES,
  parseMstarc,
  type ProcessLanguage,
  type TrackedLanguage,
} from "./mstarc.js";

/** Per-project and global local language config filename. */
export const LOCAL_CONFIG_FILE = "config.ini";
/** Directory under `userHome` holding the global `config.ini`. */
export const GLOBAL_CONFIG_DIR = ".mstar";
/** Environment variable overriding `[language].process`. */
export const MSTAR_PROCESS_LANG_ENV = "MSTAR_PROCESS_LANG";

export type ProcessLanguageSource =
  | "explicit"
  | "env"
  | "project-config"
  | "global-config"
  | "mstarc"
  | "default";

export type TrackedLanguageSource = "mstarc" | "default";

export type LanguagePreferences = {
  tracked: TrackedLanguage;
  process: ProcessLanguage;
  sources: {
    tracked: TrackedLanguageSource;
    process: ProcessLanguageSource;
  };
  files: {
    mstarc: string | null;
    projectConfig: string | null;
    globalConfig: string | null;
  };
};

export type ResolveLanguagePreferencesOptions = {
  harnessDir?: string | null;
  repoRoot?: string | null;
  processRepoRoot?: string | null;
  userHome?: string;
  env?: Record<string, string | undefined>;
  explicitProcess?: ProcessLanguage;
};

function isFile(filePath: string): boolean {
  try {
    return statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function validateProcessLanguage(value: string, sourceLabel: string, recovery: string): ProcessLanguage {
  if ((PROCESS_LANGUAGES as readonly string[]).includes(value)) {
    return value as ProcessLanguage;
  }
  throw new LanguageConfigError(
    "language.invalid-value",
    `language.invalid-value: ${sourceLabel}="${value}" is invalid; allowed values are ${PROCESS_LANGUAGES.join(", ")}`,
    recovery,
  );
}

/**
 * Parse `[language]` `process` from a `config.ini` string, ignoring other
 * sections, comments, blank lines, and unknown keys.
 */
export function parseLanguageConfig(text: string): { process?: ProcessLanguage } {
  let section: string | null = null;
  const out: { process?: ProcessLanguage } = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#") || line.startsWith(";")) continue;
    const header = /^\[([^\]]+)\]$/.exec(line);
    if (header !== null) {
      section = header[1].trim();
      continue;
    }
    if (section !== LANGUAGE_SECTION) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    const value = line.slice(eq + 1).trim();
    if (key === "" || value === "") continue;
    if (key !== MSTARC_PROCESS_LANG_KEY) continue;
    out.process = validateProcessLanguage(
      value,
      `[${LANGUAGE_SECTION}] ${MSTARC_PROCESS_LANG_KEY}`,
      `Set [${LANGUAGE_SECTION}] ${MSTARC_PROCESS_LANG_KEY} to one of: ${PROCESS_LANGUAGES.join(", ")} (or run mstar harness config --process-lang <auto|zh|en>).`,
    );
  }
  return out;
}

function resolveUserHome(options: ResolveLanguagePreferencesOptions, env: Record<string, string | undefined>): string {
  if (options.userHome !== undefined && options.userHome.trim() !== "") return options.userHome;
  const envHome = env.HOME?.trim();
  if (envHome !== undefined && envHome !== "") return envHome;
  const envProfile = env.USERPROFILE?.trim();
  if (envProfile !== undefined && envProfile !== "") return envProfile;
  return homedir();
}

function readProcessConfigFile(filePath: string, sourceLabel: string): ProcessLanguage | undefined {
  try {
    return parseLanguageConfig(readFileSync(filePath, "utf8")).process;
  } catch (error) {
    if (error instanceof LanguageConfigError) {
      const detail = error.message.replace(/^language\.invalid-value:\s*/, "");
      throw new LanguageConfigError(
        error.code,
        `language.invalid-value: ${filePath} has an invalid [${LANGUAGE_SECTION}] ${MSTARC_PROCESS_LANG_KEY} value (${sourceLabel}): ${detail}`,
        `Update ${filePath} or run mstar harness config --process-lang <auto|zh|en>.`,
      );
    }
    throw error;
  }
}

function readMstarcLanguage(filePath: string): { tracked?: TrackedLanguage; process?: ProcessLanguage } | undefined {
  try {
    return parseMstarc(readFileSync(filePath, "utf8")).language;
  } catch (error) {
    if (error instanceof LanguageConfigError) {
      throw new LanguageConfigError(error.code, `${error.message} (in ${filePath})`, error.recovery);
    }
    throw error;
  }
}

type ResolvedLayers = {
  explicitValue: ProcessLanguage | undefined;
  envValue: ProcessLanguage | undefined;
  projectValue: ProcessLanguage | undefined;
  globalValue: ProcessLanguage | undefined;
  mstarcTrackedValue: TrackedLanguage | undefined;
  mstarcProcessValue: ProcessLanguage | undefined;
  mstarcPath: string | null;
  projectConfigPath: string | null;
  globalConfigPath: string | null;
};

function resolveAndValidateLayers(
  options: ResolveLanguagePreferencesOptions,
  skipLayer?: "project-config" | "global-config",
): ResolvedLayers {
  const env = options.env ?? process.env;
  const userHome = resolveUserHome(options, env);

  const harnessDir = options.harnessDir != null && options.harnessDir.trim() !== "" ? resolve(options.harnessDir) : null;
  const repoRoot = options.repoRoot != null && options.repoRoot.trim() !== "" ? resolve(options.repoRoot) : null;
  const processRepoRoot =
    options.processRepoRoot != null && options.processRepoRoot.trim() !== ""
      ? resolve(options.processRepoRoot)
      : null;

  const mstarcCandidate =
    repoRoot !== null
      ? join(repoRoot, MSTARC_FILE)
      : harnessDir !== null
        ? join(dirname(harnessDir), MSTARC_FILE)
        : null;
  const mstarcPath = mstarcCandidate !== null && isFile(mstarcCandidate) ? mstarcCandidate : null;

  const processMstarcCandidate =
    processRepoRoot !== null ? join(processRepoRoot, MSTARC_FILE) : mstarcCandidate;
  const processMstarcPath =
    processMstarcCandidate !== null && isFile(processMstarcCandidate) ? processMstarcCandidate : null;

  const projectConfigCandidate = harnessDir !== null ? join(harnessDir, LOCAL_CONFIG_FILE) : null;
  const projectConfigPath = projectConfigCandidate !== null && isFile(projectConfigCandidate) ? projectConfigCandidate : null;

  const globalConfigCandidate = join(resolve(userHome), GLOBAL_CONFIG_DIR, LOCAL_CONFIG_FILE);
  const globalConfigPath = isFile(globalConfigCandidate) ? globalConfigCandidate : null;

  const explicitValue =
    options.explicitProcess !== undefined
      ? validateProcessLanguage(
          String(options.explicitProcess),
          "explicit process language",
          `Pass one of: ${PROCESS_LANGUAGES.join(", ")} (or run mstar harness config --process-lang <auto|zh|en>).`,
        )
      : undefined;

  const rawEnv = env[MSTAR_PROCESS_LANG_ENV];
  const envValue =
    rawEnv !== undefined && rawEnv.trim() !== ""
      ? validateProcessLanguage(
          rawEnv.trim(),
          MSTAR_PROCESS_LANG_ENV,
          `Set ${MSTAR_PROCESS_LANG_ENV} to one of: ${PROCESS_LANGUAGES.join(", ")} (or unset it).`,
        )
      : undefined;

  const projectValue =
    skipLayer !== "project-config" && projectConfigPath !== null
      ? readProcessConfigFile(projectConfigPath, "project-config")
      : undefined;
  const globalValue =
    skipLayer !== "global-config" && globalConfigPath !== null
      ? readProcessConfigFile(globalConfigPath, "global-config")
      : undefined;
  const mstarcLanguage = mstarcPath !== null ? readMstarcLanguage(mstarcPath) : undefined;
  const processMstarcLanguage =
    processMstarcPath === null
      ? undefined
      : processMstarcPath === mstarcPath
        ? mstarcLanguage
        : readMstarcLanguage(processMstarcPath);

  return {
    explicitValue,
    envValue,
    projectValue,
    globalValue,
    mstarcTrackedValue: mstarcLanguage?.tracked,
    mstarcProcessValue: processMstarcLanguage?.process,
    mstarcPath: mstarcPath ?? processMstarcPath,
    projectConfigPath,
    globalConfigPath,
  };
}

/**
 * Validate `explicitProcess` and every configuration layer except the target
 * `config.ini` being written, so a refused write never modifies disk while
 * repairing a corrupted target file remains possible.
 */
export function validateLanguageConfigForWrite(
  options: ResolveLanguagePreferencesOptions & { targetScope: "project" | "global" },
): void {
  resolveAndValidateLayers(
    options,
    options.targetScope === "global" ? "global-config" : "project-config",
  );
}

/**
 * Resolve effective two-lane language preferences across all configuration
 * layers. Every present layer is validated so an invalid value is never masked
 * by a higher-priority layer.
 */
export function resolveLanguagePreferences(options: ResolveLanguagePreferencesOptions = {}): LanguagePreferences {
  const {
    explicitValue,
    envValue,
    projectValue,
    globalValue,
    mstarcTrackedValue,
    mstarcProcessValue,
    mstarcPath,
    projectConfigPath,
    globalConfigPath,
  } = resolveAndValidateLayers(options);

  const candidates: Array<{ source: ProcessLanguageSource; value: ProcessLanguage | undefined }> = [
    { source: "explicit", value: explicitValue },
    { source: "env", value: envValue },
    { source: "project-config", value: projectValue },
    { source: "global-config", value: globalValue },
    { source: "mstarc", value: mstarcProcessValue },
  ];

  let resolvedProcess: ProcessLanguage = "auto";
  let resolvedProcessSource: ProcessLanguageSource = "default";
  let firstAutoSource: ProcessLanguageSource | null = null;
  for (const candidate of candidates) {
    if (candidate.value === "zh" || candidate.value === "en") {
      resolvedProcess = candidate.value;
      resolvedProcessSource = candidate.source;
      break;
    }
    if (candidate.value === "auto" && firstAutoSource === null) {
      firstAutoSource = candidate.source;
    }
  }
  if (resolvedProcess === "auto" && firstAutoSource !== null) {
    resolvedProcessSource = firstAutoSource;
  }

  const tracked: TrackedLanguage = mstarcTrackedValue ?? "en";
  const trackedSource: TrackedLanguageSource = mstarcTrackedValue !== undefined ? "mstarc" : "default";

  return {
    tracked,
    process: resolvedProcess,
    sources: {
      tracked: trackedSource,
      process: resolvedProcessSource,
    },
    files: {
      mstarc: mstarcPath,
      projectConfig: projectConfigPath,
      globalConfig: globalConfigPath,
    },
  };
}

function updateLanguageProcessIni(existingText: string, processLang: ProcessLanguage): string {
  const eol = existingText.includes("\r\n") ? "\r\n" : "\n";
  const entry = `${MSTARC_PROCESS_LANG_KEY}=${processLang}`;

  if (existingText === "") {
    return `[${LANGUAGE_SECTION}]${eol}${entry}${eol}`;
  }

  const lines = existingText.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") {
    lines.pop();
  }

  let section: string | null = null;
  let languageHeaderIndex = -1;
  let languageSectionEnd = -1;
  const processKeyLineIndices: number[] = [];

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i]!.trim();
    const header = /^\[([^\]]+)\]$/.exec(trimmed);
    if (header !== null) {
      if (section === LANGUAGE_SECTION && languageSectionEnd === -1) {
        languageSectionEnd = i;
      }
      section = header[1]!.trim();
      if (section === LANGUAGE_SECTION && languageHeaderIndex === -1) {
        languageHeaderIndex = i;
      }
      continue;
    }
    if (section !== LANGUAGE_SECTION) continue;
    if (trimmed === "" || trimmed.startsWith("#") || trimmed.startsWith(";")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    if (key === MSTARC_PROCESS_LANG_KEY) {
      processKeyLineIndices.push(i);
    }
  }

  if (languageHeaderIndex !== -1 && languageSectionEnd === -1) {
    languageSectionEnd = lines.length;
  }

  if (languageHeaderIndex === -1) {
    if (lines.length > 0 && lines[lines.length - 1]!.trim() !== "") {
      lines.push("");
    }
    lines.push(`[${LANGUAGE_SECTION}]`, entry);
    return `${lines.join(eol)}${eol}`;
  }

  if (processKeyLineIndices.length > 0) {
    lines[processKeyLineIndices[0]!] = entry;
    for (let j = processKeyLineIndices.length - 1; j >= 1; j -= 1) {
      lines.splice(processKeyLineIndices[j]!, 1);
    }
    return `${lines.join(eol)}${eol}`;
  }

  let insertAt = languageSectionEnd;
  while (insertAt > languageHeaderIndex + 1 && lines[insertAt - 1]!.trim() === "") {
    insertAt -= 1;
  }
  lines.splice(insertAt, 0, entry);
  return `${lines.join(eol)}${eol}`;
}

/**
 * Write `[language].process` to `targetPath`, preserving other sections,
 * comments, blank lines, and keys. Refuses to write through a symlink.
 */
export function writeProcessLanguageConfig(targetPath: string, processLang: ProcessLanguage): void {
  const validated = validateProcessLanguage(
    String(processLang),
    "process language",
    `Pass one of: ${PROCESS_LANGUAGES.join(", ")} (run mstar harness config --process-lang <auto|zh|en>).`,
  );

  const resolvedTarget = resolve(targetPath);
  let existingText = "";
  let existingMode: number | undefined;
  try {
    const stat = lstatSync(resolvedTarget);
    if (stat.isSymbolicLink()) {
      throw new LanguageConfigError(
        "language.symlink-refused",
        `language.symlink-refused: refusing to write language config through symlink ${resolvedTarget}`,
        `Replace the symlink at ${resolvedTarget} with a regular file (or remove it) before running mstar harness config.`,
      );
    }
    if (!stat.isFile()) {
      const kind = stat.isDirectory() ? "directory" : "non-regular file";
      throw new LanguageConfigError(
        "language.invalid-value",
        `language.invalid-value: cannot write language config to ${kind} ${resolvedTarget}`,
        `Remove or rename the ${kind} at ${resolvedTarget} before running mstar harness config.`,
      );
    }
    existingMode = stat.mode & 0o777;
    existingText = readFileSync(resolvedTarget, "utf8");
  } catch (error) {
    if (error instanceof LanguageConfigError) throw error;
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") throw error;
  }

  const parent = dirname(resolvedTarget);
  mkdirSync(parent, { recursive: true });
  const tmp = join(parent, `.${basename(resolvedTarget)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    writeFileSync(tmp, updateLanguageProcessIni(existingText, validated), { encoding: "utf8", mode: 0o600 });
    if (existingMode !== undefined) {
      chmodSync(tmp, existingMode);
    }
    renameSync(tmp, resolvedTarget);
  } catch (error) {
    try {
      unlinkSync(tmp);
    } catch {
      // see packages/engine/src/kernel/core.ts — temp file already removed
    }
    throw error;
  }
}
