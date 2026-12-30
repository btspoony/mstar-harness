/**
 * see skills/mstar-conventions/references/path-resolution.md — `.mstarc` parser
 * and Linear binding loader.
 */
import { readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

/** Canonical config file name. */
export const MSTARC_FILE = ".mstarc";
/** INI section holding the harness config. */
export const MSTARC_SECTION = "config";
/** `[linear]` — provider connection settings (never a Linear project name). */
export const LINEAR_SECTION = "linear";
/** `[linear.mapping]` — optional per-value correspondence override. */
export const LINEAR_MAPPING_SECTION = "linear.mapping";
/** `[collaboration]` — collaboration authority mode (`mirror|remote`; absent selects `local`) and optional origin-less id. */
export const COLLABORATION_SECTION = "collaboration";
/** `[language]` — two-lane language preferences (`tracked` in `.mstarc`, `process` across layers). */
export const LANGUAGE_SECTION = "language";
/** `[language]` key declaring the tracked repository document language (`en` | `zh`). */
export const MSTARC_TRACKED_LANG_KEY = "tracked";
/** `[language]` key declaring the process/communication language (`auto` | `zh` | `en`). */
export const MSTARC_PROCESS_LANG_KEY = "process";
/** Allowed values for `[language] tracked`. */
export const TRACKED_LANGUAGES = ["en", "zh"] as const;
export type TrackedLanguage = (typeof TRACKED_LANGUAGES)[number];
/** Allowed values for `[language] process`. */
export const PROCESS_LANGUAGES = ["auto", "zh", "en"] as const;
export type ProcessLanguage = (typeof PROCESS_LANGUAGES)[number];
export type LanguageConfigErrorCode = "language.invalid-value" | "language.symlink-refused";

/** Refusal for an invalid language config value or unsafe write target. */
export class LanguageConfigError extends Error {
  constructor(
    readonly code: LanguageConfigErrorCode,
    message: string,
    readonly recovery: string,
  ) {
    super(message);
    this.name = "LanguageConfigError";
  }
}
/** `[testing]` - test ratchet policy and invariant path globs. */
export const TESTING_SECTION = "testing";
/** `[testing]` key declaring the test ratchet mode (`warn` | `error` | `off`). */
export const MSTARC_TESTING_RATCHET_KEY = "ratchet";
/** `[testing]` key declaring comma-separated invariant path globs. */
export const MSTARC_TESTING_INVARIANT_PATHS_KEY = "invariant_paths";
/** `[testing]` key declaring the twin-file check mode (`warn` | `error` | `off`). */
export const MSTARC_TESTING_TWIN_FILE_KEY = "twin_file";
/** `[testing]` key declaring the bloated-file-growth check mode (`warn` | `error` | `off`). */
export const MSTARC_TESTING_BLOATED_FILE_GROWTH_KEY = "bloated_file_growth";
/** `[testing]` key declaring the max line count before bloated-file-growth triggers. */
export const MSTARC_TESTING_MAX_TEST_FILE_LINES_KEY = "max_test_file_lines";
/** `[testing]` key declaring the accretion-ratio check mode (`warn` | `error` | `off`). */
export const MSTARC_TESTING_ACCRETION_RATIO_KEY = "accretion_ratio";
/** `[testing]` key declaring the max net test-to-production accretion ratio. */
export const MSTARC_TESTING_MAX_TEST_TO_PROD_RATIO_KEY = "max_test_to_prod_ratio";
/** Allowed values for `[testing] ratchet`. */
export const TESTING_RATCHET_MODES = ["warn", "error", "off"] as const;
/** Mode controlling how callers enforce the test ratchet. */
export type TestingRatchetMode = (typeof TESTING_RATCHET_MODES)[number];
/** Parsed `[testing]` section values. */
export type TestingConfig = {
  ratchet?: TestingRatchetMode;
  invariantPaths?: string[];
  twinFile?: TestingRatchetMode;
  bloatedFileGrowth?: TestingRatchetMode;
  maxTestFileLines?: number;
  accretionRatio?: TestingRatchetMode;
  maxTestToProdRatio?: number;
};

/** Refusal for an invalid `[testing]` config value in `.mstarc`. */
export class TestingConfigError extends Error {
  constructor(
    readonly code: "testing.invalid-value",
    message: string,
    readonly recovery: string,
  ) {
    super(message);
    this.name = "TestingConfigError";
  }
}

/** `[architecture]` - declarative import boundary rules. */
export const ARCHITECTURE_SECTION = "architecture";
/** `[architecture]` key declaring a `<from>-><to>` import ban rule (repeatable). */
export const MSTARC_ARCHITECTURE_DENY_IMPORT_KEY = "deny_import";
/** Parsed `[architecture] deny_import` rule with normalized POSIX separators. */
export type DenyImportRule = { from: string; to: string; raw: string };
/** Parsed `[architecture]` section values. */
export type ArchitectureConfig = { denyImport?: DenyImportRule[] };

/** Refusal for a malformed `[architecture] deny_import` rule in `.mstarc`. */
export class ArchitectureConfigError extends Error {
  constructor(
    readonly code: "architecture.invalid-rule",
    message: string,
    readonly recovery: string,
  ) {
    super(message);
    this.name = "ArchitectureConfigError";
  }
}

/**
 * Parse a single `[architecture] deny_import` rule of the form `<from>-><to>`.
 * Normalizes Windows backslashes to POSIX forward slashes on both sides.
 */
export function parseDenyImportRule(raw: string): DenyImportRule {
  const trimmed = raw.trim();
  const parts = trimmed.split("->");
  if (parts.length !== 2) {
    const detail = parts.length === 1 ? 'missing "->"' : 'contains multiple ambiguous "->" separators';
    throw new ArchitectureConfigError(
      "architecture.invalid-rule",
      `architecture.invalid-rule: [architecture] ${MSTARC_ARCHITECTURE_DENY_IMPORT_KEY}="${trimmed}" is invalid (${detail}); expected <from>-><to> (example: deny_import=packages/engine/src/kernel/**->packages/cli/**)`,
      `Write [architecture] ${MSTARC_ARCHITECTURE_DENY_IMPORT_KEY} as <from>-><to> with a single "->" separator in .mstarc (for example: deny_import=packages/engine/src/kernel/**->packages/cli/**).`,
    );
  }
  const from = parts[0].trim().replace(/\\/g, "/");
  const to = parts[1].trim().replace(/\\/g, "/");
  if (from === "" || to === "") {
    throw new ArchitectureConfigError(
      "architecture.invalid-rule",
      `architecture.invalid-rule: [architecture] ${MSTARC_ARCHITECTURE_DENY_IMPORT_KEY}="${trimmed}" is invalid (both sides of "->" must be non-empty); expected <from>-><to> (example: deny_import=packages/engine/src/kernel/**->packages/cli/**)`,
      `Provide non-empty <from> and <to> globs around "->" for [architecture] ${MSTARC_ARCHITECTURE_DENY_IMPORT_KEY} in .mstarc (for example: deny_import=packages/engine/src/kernel/**->packages/cli/**).`,
    );
  }
  return { from, to, raw: trimmed };
}

function stripInlineComment(value: string): string {
  return value.replace(/\s+;.*$/, "").trim();
}

function parseTestingRatchetMode(key: string, value: string): TestingRatchetMode {
  if (!(TESTING_RATCHET_MODES as readonly string[]).includes(value)) {
    throw new TestingConfigError(
      "testing.invalid-value",
      `testing.invalid-value: [testing] ${key}="${value}" is invalid; allowed values are ${TESTING_RATCHET_MODES.join(", ")} (example: ${key}=warn)`,
      `Set [testing] ${key} to one of: ${TESTING_RATCHET_MODES.join(", ")} in .mstarc (for example: ${key}=warn).`,
    );
  }
  return value as TestingRatchetMode;
}

function parseTestingPositiveInt(key: string, value: string): number {
  const parsed = /^[1-9]\d*$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new TestingConfigError(
      "testing.invalid-value",
      `testing.invalid-value: [testing] ${key}="${value}" is invalid; expected a positive integer (example: ${key}=1500)`,
      `Set [testing] ${key} to a positive integer in .mstarc (for example: ${key}=1500).`,
    );
  }
  return parsed;
}

function parseTestingPositiveRatio(key: string, value: string): number {
  const parsed = /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new TestingConfigError(
      "testing.invalid-value",
      `testing.invalid-value: [testing] ${key}="${value}" is invalid; expected a positive finite decimal (example: ${key}=1.5)`,
      `Set [testing] ${key} to a positive finite decimal in .mstarc (for example: ${key}=1.5).`,
    );
  }
  return parsed;
}
/** `[config]` key declaring `{PLAN_DIR}`. */
export const MSTARC_PLAN_DIR_KEY = "plan_dir";
/** `[config]` key declaring the `{SDD_DIR}` per-plan base. */
export const MSTARC_SDD_DIR_KEY = "sdd_dir";
/** `[config]` key declaring `{ITERATION_DIR}`. */
export const MSTARC_ITERATION_DIR_KEY = "iteration_dir";
/** `[config]` key declaring `{KNOWLEDGE_DIR}`. */
export const MSTARC_KNOWLEDGE_DIR_KEY = "knowledge_dir";
/** `[config]` key declaring `{SPECS_DIR}`. */
export const MSTARC_SPECS_DIR_KEY = "specs_dir";
/** `[config]` key declaring `{ADR_DIR}`. */
export const MSTARC_ADR_DIR_KEY = "adr_dir";
/** `[config]` key declaring `{DECISIONS_DIR}`. */
export const MSTARC_DECISIONS_DIR_KEY = "decisions_dir";
/** `[config]` key declaring `{RUNS_DIR}` (file-native run ledger layout). */
export const MSTARC_RUNS_DIR_KEY = "runs_dir";
/** `[config]` key declaring `{NOTES_DIR}` (gitignored dated local notes). */
export const MSTARC_NOTES_DIR_KEY = "notes_dir";
/** Retired `[config]` key replaced by `notes_dir`; refuses with its recovery. see skills/mstar-conventions/references/path-resolution.md */
const RETIRED_PROJECT_DIR_KEY = "project_dir";

/** Refusal for a `.mstarc` carrying a retired layout key. */
export class HarnessLayoutKeyRetiredError extends Error {
  readonly code = "harness.layout-key-retired";
  readonly recovery =
    "Remove project_dir from .mstarc and declare local notes with notes_dir (default .mstar/notes/). " +
    "Repositories still holding file-era residual registers use the published 5.x release line pre-upgrade bridge " +
    "described in docs/migration-6.0.md before upgrading.";
  constructor(
    readonly key: string,
    file?: string,
  ) {
    super(
      `harness.layout-key-retired: ${file ?? ".mstarc"} declares the retired [config] ${key} key; ` +
        "the key is no longer read. Recovery: remove project_dir and use notes_dir for local dated notes " +
        "(default .mstar/notes/). Repositories still holding file-era residual registers use the published 5.x " +
        "release line pre-upgrade bridge described in docs/migration-6.0.md before upgrading.",
    );
    this.name = "HarnessLayoutKeyRetiredError";
  }
}
/** `[config]` key declaring `{REVIEW_DIR}` (codebase-audit / PR-review run reports). */
export const MSTARC_REVIEW_DIR_KEY = "review_dir";
/** `[config]` key declaring the repo hard-gate policy (`hard` / `soft`). */
export const MSTARC_ENFORCEMENT_KEY = "enforcement";
/** `[config]` key declaring the repo-owned design-system check command. */
export const MSTARC_DESIGN_SYSTEM_CHECK_KEY = "design_system_check";

/**
 * Parsed `.mstarc` harness config (unknown sections/keys are ignored).
 * `specsDir` and `adrDir` are authoritative (skipping the candidate chain);
 * `enforcement` accepts `"hard" | "soft"`;
 * `linear` / `linearMapping` are raw unvalidated `[linear]` / `[linear.mapping]` sections (see `parseLinearBinding`).
 */
export type MstarcConfig = {
  planDir?: string;
  sddDir?: string;
  iterationDir?: string;
  knowledgeDir?: string;
  specsDir?: string;
  adrDir?: string;
  decisionsDir?: string;
  runsDir?: string;
  notesDir?: string;
  reviewDir?: string;
  enforcement?: "hard" | "soft";
  designSystemCheck?: string;
  linear?: Record<string, string>;
  linearMapping?: Record<string, string>;
  collaboration?: { mode?: string; repoId?: string };
  language?: { tracked?: TrackedLanguage; process?: ProcessLanguage };
  testing?: TestingConfig;
  architecture?: ArchitectureConfig;
};

/** String-valued `[config]` keys — the resolvers' override surface; the
 * additive linear sections are records, never directory overrides. */
export type MstarcStringKey = {
  [K in keyof MstarcConfig]-?: MstarcConfig[K] extends string | undefined ? K : never;
}[keyof MstarcConfig];

const CONFIG_KEYS: Record<string, keyof MstarcConfig> = {
  [MSTARC_PLAN_DIR_KEY]: "planDir",
  [MSTARC_SDD_DIR_KEY]: "sddDir",
  [MSTARC_ITERATION_DIR_KEY]: "iterationDir",
  [MSTARC_KNOWLEDGE_DIR_KEY]: "knowledgeDir",
  [MSTARC_SPECS_DIR_KEY]: "specsDir",
  [MSTARC_ADR_DIR_KEY]: "adrDir",
  [MSTARC_DECISIONS_DIR_KEY]: "decisionsDir",
  [MSTARC_RUNS_DIR_KEY]: "runsDir",
  [MSTARC_NOTES_DIR_KEY]: "notesDir",
  [MSTARC_REVIEW_DIR_KEY]: "reviewDir",
  [MSTARC_ENFORCEMENT_KEY]: "enforcement",
  [MSTARC_DESIGN_SYSTEM_CHECK_KEY]: "designSystemCheck",
};

/** Options for `parseMstarc` / `loadMstarc`. */
export type ParseMstarcOptions = {
  ignoreLanguage?: boolean;
};

/**
 * Parse `.mstarc` text — minimal INI subset: `#`/`;` comments, `[section]`
 * headers, `key=value` pairs (trimmed).
 */
export function parseMstarc(text: string, options: ParseMstarcOptions = {}): MstarcConfig {
  let section: string | null = null;
  const out: MstarcConfig = {};
  const linear: Record<string, string> = {};
  const linearMapping: Record<string, string> = {};
  const collaboration: { mode?: string; repoId?: string } = {};
  let collaborationConfigured = false;
  const language: { tracked?: TrackedLanguage; process?: ProcessLanguage } = {};
  let languageConfigured = false;
  const testing: TestingConfig = {};
  let testingConfigured = false;
  const denyImport: DenyImportRule[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#") || line.startsWith(";")) continue;
    const header = /^\[([^\]]+)\]$/.exec(line);
    if (header !== null) {
      section = header[1].trim();
      continue;
    }
    if (section === LINEAR_SECTION || section === LINEAR_MAPPING_SECTION) {
      const eq = line.indexOf("=");
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      const value = line.slice(eq + 1).trim();
      if (key === "" || value === "") continue;
      (section === LINEAR_SECTION ? linear : linearMapping)[key] = value;
      continue;
    }
    if (section === COLLABORATION_SECTION) {
      const eq = line.indexOf("=");
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      const value = line.slice(eq + 1).trim();
      if (key === "mode") {
        collaboration.mode = value;
        collaborationConfigured = true;
      } else if (key === "repo_id") {
        collaboration.repoId = value;
        collaborationConfigured = true;
      }
      continue;
    }
    if (section === LANGUAGE_SECTION) {
      if (options.ignoreLanguage === true) continue;
      const eq = line.indexOf("=");
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      const value = line.slice(eq + 1).trim();
      if (key === "" || value === "") continue;
      if (key === MSTARC_TRACKED_LANG_KEY) {
        if (!(TRACKED_LANGUAGES as readonly string[]).includes(value)) {
          throw new LanguageConfigError(
            "language.invalid-value",
            `language.invalid-value: [language] ${MSTARC_TRACKED_LANG_KEY}="${value}" is invalid; allowed values are ${TRACKED_LANGUAGES.join(", ")}`,
            `Set [language] ${MSTARC_TRACKED_LANG_KEY} to one of: ${TRACKED_LANGUAGES.join(", ")} in .mstarc.`,
          );
        }
        language.tracked = value as TrackedLanguage;
        languageConfigured = true;
      } else if (key === MSTARC_PROCESS_LANG_KEY) {
        if (!(PROCESS_LANGUAGES as readonly string[]).includes(value)) {
          throw new LanguageConfigError(
            "language.invalid-value",
            `language.invalid-value: [language] ${MSTARC_PROCESS_LANG_KEY}="${value}" is invalid; allowed values are ${PROCESS_LANGUAGES.join(", ")}`,
            `Set [language] ${MSTARC_PROCESS_LANG_KEY} to one of: ${PROCESS_LANGUAGES.join(", ")} in .mstarc (or run mstar harness config --process-lang <auto|zh|en>).`,
          );
        }
        language.process = value as ProcessLanguage;
        languageConfigured = true;
      }
      continue;
    }
    if (section === TESTING_SECTION) {
      const eq = line.indexOf("=");
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      const value = stripInlineComment(line.slice(eq + 1));
      if (key === "" || value === "") continue;
      if (key === MSTARC_TESTING_RATCHET_KEY) {
        testing.ratchet = parseTestingRatchetMode(MSTARC_TESTING_RATCHET_KEY, value);
        testingConfigured = true;
      } else if (key === MSTARC_TESTING_INVARIANT_PATHS_KEY) {
        const paths = value
          .split(",")
          .map((entry) => entry.trim().replace(/\\/g, "/"))
          .filter((entry) => entry !== "");
        if (paths.length > 0) {
          testing.invariantPaths = paths;
          testingConfigured = true;
        }
      } else if (key === MSTARC_TESTING_TWIN_FILE_KEY) {
        testing.twinFile = parseTestingRatchetMode(MSTARC_TESTING_TWIN_FILE_KEY, value);
        testingConfigured = true;
      } else if (key === MSTARC_TESTING_BLOATED_FILE_GROWTH_KEY) {
        testing.bloatedFileGrowth = parseTestingRatchetMode(MSTARC_TESTING_BLOATED_FILE_GROWTH_KEY, value);
        testingConfigured = true;
      } else if (key === MSTARC_TESTING_MAX_TEST_FILE_LINES_KEY) {
        testing.maxTestFileLines = parseTestingPositiveInt(MSTARC_TESTING_MAX_TEST_FILE_LINES_KEY, value);
        testingConfigured = true;
      } else if (key === MSTARC_TESTING_ACCRETION_RATIO_KEY) {
        testing.accretionRatio = parseTestingRatchetMode(MSTARC_TESTING_ACCRETION_RATIO_KEY, value);
        testingConfigured = true;
      } else if (key === MSTARC_TESTING_MAX_TEST_TO_PROD_RATIO_KEY) {
        testing.maxTestToProdRatio = parseTestingPositiveRatio(MSTARC_TESTING_MAX_TEST_TO_PROD_RATIO_KEY, value);
        testingConfigured = true;
      }
      continue;
    }
    if (section === ARCHITECTURE_SECTION) {
      const eq = line.indexOf("=");
      if (eq === -1) continue;
      const key = line.slice(0, eq).trim();
      const value = stripInlineComment(line.slice(eq + 1));
      if (key === "" || value === "") continue;
      if (key === MSTARC_ARCHITECTURE_DENY_IMPORT_KEY) {
        denyImport.push(parseDenyImportRule(value));
      }
      continue;
    }
    if (section !== MSTARC_SECTION) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const rawKey = line.slice(0, eq).trim();
    if (rawKey === RETIRED_PROJECT_DIR_KEY) throw new HarnessLayoutKeyRetiredError(rawKey);
    const field = CONFIG_KEYS[rawKey];
    if (field === undefined) continue;
    const value = line.slice(eq + 1).trim();
    if (value === "") continue;
    if (field === "enforcement" && value !== "hard" && value !== "soft") continue;
    const finalValue =
      field === "designSystemCheck" && value.length >= 2 &&
      ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'")))
        ? value.slice(1, -1).trim()
        : value;
    if (finalValue === "") continue;
    (out as Record<string, string>)[field] = finalValue;
  }
  if (Object.keys(linear).length > 0) out.linear = linear;
  if (Object.keys(linearMapping).length > 0) out.linearMapping = linearMapping;
  if (collaborationConfigured) out.collaboration = collaboration;
  if (languageConfigured) out.language = language;
  if (testingConfigured) out.testing = testing;
  if (denyImport.length > 0) out.architecture = { denyImport };
  return out;
}

/** Provider correspondence facet for one engine value. */
export type LinearFacetMapping = {
  disposition: Record<string, string>;
  kind: Record<string, string>;
  severity: Record<string, string>;
};

/** Validated `[linear]` connection block (`mapping` overlays defaults with `[linear.mapping]`). */
export type LinearBinding = {
  enabled: boolean;
  mode: "mirror";
  workspace: string;
  team: string;
  repo: string;
  mapping: LinearFacetMapping;
};

/** Refusal for an invalid `[linear]` block (house dotted-lowercase codes). */
export type LinearBindingRefusal = {
  ok: false;
  code: "linear.mode-refused" | "linear.binding-incomplete" | "linear.binding-invalid";
  message: string;
};

/** Built-in default correspondence — identity per facet (lossy by design). */
export function defaultLinearMapping(): LinearFacetMapping {
  return { disposition: {}, kind: {}, severity: {} };
}

const LINEAR_MAPPING_FACETS = ["disposition", "kind", "severity"] as const;

/** Accepted boolean spellings (case-insensitive); anything else is refused. */
export const BOOLEAN_TRUE = ["true", "1", "yes", "on"] as const;
export const BOOLEAN_FALSE = ["false", "0", "no", "off"] as const;

function parseBoolean(raw: string | undefined): boolean | null {
  if (raw === undefined) return false;
  const value = raw.trim().toLowerCase();
  if ((BOOLEAN_TRUE as readonly string[]).includes(value)) return true;
  if ((BOOLEAN_FALSE as readonly string[]).includes(value)) return false;
  return null;
}

/**
 * Validate the raw `[linear]` / `[linear.mapping]` sections collected by
 * `parseMstarc`.
 */
export function parseLinearBinding(
  linear: Record<string, string> | undefined,
  mapping: Record<string, string> | undefined,
): { ok: true; binding: LinearBinding } | LinearBindingRefusal {
  if (linear === undefined) {
    return {
      ok: true,
      binding: { enabled: false, mode: "mirror", workspace: "", team: "", repo: "", mapping: defaultLinearMapping() },
    };
  }
  const mode = linear.mode ?? "mirror";
  if (mode !== "mirror") {
    return {
      ok: false,
      code: "linear.mode-refused",
      message: `linear.mode-refused: [linear] mode "${mode}" is not supported; only "mirror" is accepted this iteration`,
    };
  }
  const parsedEnabled = parseBoolean(linear.enabled);
  if (parsedEnabled === null) {
    return {
      ok: false,
      code: "linear.binding-invalid",
      message: `linear.binding-invalid: [linear] enabled="${linear.enabled}" is not a boolean; accepted spellings are ${BOOLEAN_TRUE.join(", ")} / ${BOOLEAN_FALSE.join(", ")} (case-insensitive)`,
    };
  }
  const enabled = parsedEnabled;
  const workspace = linear.workspace ?? "";
  const team = linear.team ?? "";
  const repo = (linear.repo ?? "").trim();
  if (enabled && (workspace === "" || team === "")) {
    const missing = [workspace === "" ? "workspace" : null, team === "" ? "team" : null].filter(Boolean).join(", ");
    return {
      ok: false,
      code: "linear.binding-incomplete",
      message: `linear.binding-incomplete: enabled=true requires [linear] ${missing} to be set`,
    };
  }
  const facet = (): LinearFacetMapping => ({ disposition: {}, kind: {}, severity: {} });
  const resolved = facet();
  for (const [key, value] of Object.entries(mapping ?? {})) {
    const dot = key.indexOf(".");
    const prefix = dot === -1 ? "" : key.slice(0, dot);
    if (!(LINEAR_MAPPING_FACETS as readonly string[]).includes(prefix)) continue;
    resolved[prefix as keyof LinearFacetMapping][key.slice(dot + 1)] = value;
  }
  return { ok: true, binding: { enabled, mode: "mirror", workspace, team, repo, mapping: resolved } };
}

function isDirectory(dir: string): boolean {
  try {
    return statSync(dir).isDirectory();
  } catch {
    return false;
  }
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Find the nearest `.mstarc` walking up from `startDir`, never above
 * `boundary`. Returns the absolute file path, or `null`.
 */
export function findMstarc(startDir: string, boundary: string): string | null {
  let dir = resolve(startDir);
  const bound = resolve(boundary);
  for (;;) {
    if (!isAtOrBelow(dir, bound)) return null;
    const candidate = join(dir, MSTARC_FILE);
    if (isFile(candidate)) return candidate;
    if (dir === bound) return null;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** A discovered `.mstarc` (`file`: absolute path, `dir`: containing dir for relative values, `config`: parsed contents). */
export type LoadedMstarc = {
  file: string;
  dir: string;
  config: MstarcConfig;
};

/**
 * Find + parse the nearest `.mstarc` at or below `boundary` from
 * `startDir`. Returns `null` when no config exists in scope.
 */
export function loadMstarc(startDir: string, boundary: string, options: ParseMstarcOptions = {}): LoadedMstarc | null {
  const file = findMstarc(startDir, boundary);
  if (file === null) return null;
  try {
    return { file, dir: dirname(file), config: parseMstarc(readFileSync(file, "utf8"), options) };
  } catch (error) {
    if (error instanceof HarnessLayoutKeyRetiredError) throw new HarnessLayoutKeyRetiredError(error.key, file);
    throw error;
  }
}

function isAtOrBelow(dir: string, root: string): boolean {
  const rel = relative(root, dir);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * The repo's own `[linear]` connection block, or a NAMED absence.
 */
export type RepoLinearBinding =
  | { kind: "bound"; file: string; binding: LinearBinding }
  | { kind: "absent"; code: "linear.binding-absent"; message: string }
  | { kind: "invalid"; code: LinearBindingRefusal["code"]; message: string };

/**
 * Walk up from `startDir` to the first directory holding `.git`, or `null` when
 * the path is not inside a checkout.
 */
export function resolveRepoRoot(startDir: string): string | null {
  let dir = resolve(startDir);
  for (;;) {
    if (isFile(join(dir, ".git")) || isDirectory(join(dir, ".git"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * `[linear]` from `<repoRoot>/.mstarc` only; never a parent's configuration.
 */
export function readRepoLinearBinding(repoRoot: string): RepoLinearBinding {
  const file = join(resolve(repoRoot), MSTARC_FILE);
  if (!isFile(file)) {
    return {
      kind: "absent",
      code: "linear.binding-absent",
      message: `linear.binding-absent: no ${MSTARC_FILE} at the repo root ${repoRoot}; a parent directory's configuration is never inherited`,
    };
  }
  const config = parseMstarc(readFileSync(file, "utf8"));
  if (config.linear === undefined) {
    return {
      kind: "absent",
      code: "linear.binding-absent",
      message: `linear.binding-absent: ${file} declares no [${LINEAR_SECTION}] connection block`,
    };
  }
  const parsed = parseLinearBinding(config.linear, config.linearMapping);
  if (!parsed.ok) return { kind: "invalid", code: parsed.code, message: parsed.message };
  return { kind: "bound", file, binding: parsed.binding };
}
