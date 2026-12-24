import fs from "node:fs";
import path from "node:path";

const PLUGIN_NAME = "morning-star-harness";
export const CODEX_MARKETPLACE_NAME = "mstar-repo";
const MARKETPLACE_GIT_SOURCE = "btspoony/mstar-harness";
const CODEX_PLUGIN_ID = `${PLUGIN_NAME}@${CODEX_MARKETPLACE_NAME}`;

export type CodexCommandRunner = (args: string[]) => string;

/** Parse `codex plugin marketplace list --json` into configured marketplace names. */
export function parseCodexMarketplaceNames(dump: string): string[] {
  const parsed = JSON.parse(dump) as { marketplaces?: unknown };
  const list = Array.isArray(parsed.marketplaces) ? parsed.marketplaces : [];
  return list
    .map((entry) => (entry && typeof entry === "object" && "name" in entry && typeof entry.name === "string" ? entry.name : ""))
    .filter((name) => name !== "");
}

/** Parse `codex plugin list --json` into full installed entries. */
export function parseCodexInstalledEntries(dump: string): Array<Record<string, unknown>> {
  const parsed = JSON.parse(dump) as { installed?: unknown };
  const list = Array.isArray(parsed.installed) ? parsed.installed : [];
  return list.filter(
    (entry): entry is Record<string, unknown> =>
      entry !== null && typeof entry === "object" && !Array.isArray(entry),
  );
}

/** Extract installed plugin IDs from a codex plugin-list response. */
export function parseCodexInstalledPluginIds(dump: string): string[] {
  return parseCodexInstalledEntries(dump)
    .map((entry) => (typeof entry.pluginId === "string" ? entry.pluginId : ""))
    .filter((pluginId) => pluginId !== "");
}

/** Probe whether Codex is executable; diagnostic failures are reported as unavailable. */
export function isCodexAvailable(probe: () => unknown): boolean {
  try {
    probe();
    return true;
  } catch {
    return false;
  }
}

/** Discover the installed Morning Star plugin version; command and parse failures report null. */
export function detectCodexPluginVersion(runCodex: CodexCommandRunner): string | null {
  let entries: Array<Record<string, unknown>>;
  try {
    entries = parseCodexInstalledEntries(runCodex(["plugin", "list", "--json"]));
  } catch {
    return null;
  }
  const entry = entries.find((candidate) => candidate.pluginId === CODEX_PLUGIN_ID);
  const version = typeof entry?.version === "string" ? entry.version : "";
  return version === "" ? null : version;
}

/** Format a migration note for a legacy personal marketplace dump, if present. */
export function legacyCodexMarketplaceNote(raw: string, legacyPath: string): string | null {
  try {
    const parsed = JSON.parse(raw) as { plugins?: unknown };
    const plugins = Array.isArray(parsed.plugins) ? parsed.plugins : [];
    const hasMstar = plugins.some(
      (entry) =>
        entry !== null && typeof entry === "object" && !Array.isArray(entry) && "name" in entry && entry.name === PLUGIN_NAME,
    );
    if (hasMstar) {
      return `Legacy personal marketplace entry found at ${legacyPath} \u2014 the ${PLUGIN_NAME} plugin now installs from the repo marketplace (${MARKETPLACE_GIT_SOURCE}). Remove the entry, then install: codex plugin add ${CODEX_PLUGIN_ID}`;
    }
  } catch {}
  return null;
}

const CODEX_BIN = "codex";
export const CODEX_INSTALL_HINT =
  "Install the Codex CLI (https://github.com/openai/codex), e.g. `npm install -g @openai/codex`, then re-run init.";

export type CodexDoctorResult = { location: string; errors: string[]; notes: string[] };

/** Assemble read-only Codex doctor findings from the CLI probe and optional legacy artifact. */
export function diagnoseCodexHost(
  runCodex: CodexCommandRunner,
  legacyMarketplacePath: string,
): CodexDoctorResult {
  const errors: string[] = [];
  const notes: string[] = [];
  let legacyRaw: string;
  try {
    legacyRaw = fs.readFileSync(legacyMarketplacePath, "utf8");
  } catch {
    legacyRaw = "";
  }
  const legacyNote = legacyCodexMarketplaceNote(legacyRaw, legacyMarketplacePath);
  if (legacyNote) notes.push(legacyNote);

  if (!isCodexAvailable(() => runCodex(["--version"]))) {
    errors.push(`${CODEX_BIN} CLI not found on PATH. ${CODEX_INSTALL_HINT}`);
    return { location: `${CODEX_BIN} marketplaces (config.toml)`, errors, notes };
  }

  try {
    const marketplaces = parseCodexMarketplaceNames(runCodex(["plugin", "marketplace", "list", "--json"]));
    if (!marketplaces.includes(CODEX_MARKETPLACE_NAME)) {
      errors.push(
        `Marketplace ${CODEX_MARKETPLACE_NAME} not configured (run init, or: ${CODEX_BIN} plugin marketplace add ${MARKETPLACE_GIT_SOURCE} --ref main).`,
      );
    }
    const installed = parseCodexInstalledPluginIds(runCodex(["plugin", "list", "--json"]));
    if (marketplaces.includes(CODEX_MARKETPLACE_NAME) && !installed.includes(CODEX_PLUGIN_ID)) {
      notes.push(`Plugin not installed yet: ${CODEX_BIN} plugin add ${CODEX_PLUGIN_ID}`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    errors.push(`Could not query ${CODEX_BIN} plugin marketplace list: ${message}`);
  }
  return { location: `${CODEX_BIN} marketplaces (config.toml)`, errors, notes };
}

function statIfPresent(target: string) {
  try {
    return fs.lstatSync(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

function checkParent(target: string): void {
  const parent = path.dirname(target);
  const stat = statIfPresent(parent);
  if (stat && !stat.isDirectory()) throw new Error(`Agent directory must be a real directory: ${parent}`);
}

/** Validate one installed Codex custom agent TOML file (regular file, source parity). */
export function validateCodexAgentFile(source: string, target: string, scope: string): string[] {
  const hint = `Run: mstar-harness init --target codex --scope ${scope}`;
  try {
    checkParent(target);
    const stat = statIfPresent(target);
    if (!stat) return [`Missing agent file: ${target}. ${hint}`];
    if (stat.isSymbolicLink()) return [`Agent file must not be a symlink: ${target}. ${hint}`];
    if (!stat.isFile()) return [`Agent path must be a regular file: ${target}. Move it aside, then ${hint}`];
    const fd = fs.openSync(target, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
    try {
      if (!fs.readFileSync(fd).equals(fs.readFileSync(source))) {
        return [`Agent file is stale or customized: ${target}. ${hint} (backs up differing bytes before refresh).`];
      }
    } finally {
      fs.closeSync(fd);
    }
    return [];
  } catch (error) {
    return [`Could not validate agent file ${target}: ${error instanceof Error ? error.message : String(error)}. ${hint}`];
  }
}

/** Validate every Codex custom agent TOML file in `sourceDir` against `targetDir`. */
export function validateCodexAgentFiles(sourceDir: string, targetDir: string, scope: string): string[] {
  const hint = `Run: mstar-harness init --target codex --scope ${scope}`;
  let files: string[];
  try {
    const stat = statIfPresent(sourceDir);
    if (!stat) return [`Missing Codex agent sources directory: ${sourceDir}. ${hint}`];
    if (!stat.isDirectory()) return [`Codex agent sources path must be a directory: ${sourceDir}. ${hint}`];
    files = fs.readdirSync(sourceDir).filter((name) => name.endsWith(".toml")).sort();
  } catch (error) {
    return [`Could not read Codex agent sources directory ${sourceDir}: ${error instanceof Error ? error.message : String(error)}. ${hint}`];
  }
  if (files.length === 0) {
    return [`No Codex agent files found in ${sourceDir}. ${hint}`];
  }
  const errors: string[] = [];
  for (const fileName of files) {
    errors.push(...validateCodexAgentFile(path.join(sourceDir, fileName), path.join(targetDir, fileName), scope));
  }
  return errors;
}
