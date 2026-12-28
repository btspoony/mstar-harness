import { ompEntryVersion, parseOmpPluginList } from "@mstar-harness/commands/lazy";
import fs from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { runCliCommand } from "../exec";
import { fullSkillLevelNote, type SkillLevel } from "../setup/skill-tiers";
import type { AgentAdapter, InstallInitFlags, Scope } from "../types";
import { ensureObject, readHarnessVersion, readJson, resolveProjectRoot, writeJson } from "../utils";
import { ensureHostPresent } from "./host-presence";
import { writeMcpServersFile } from "./mcp-config";

const OMP_PLUGIN_NAME = "@mstar-harness/omp";
const OMP_FULL_SKILLS_DIRNAME = "skills-full";
const OMP_FULL_SKILLS_SUFFIX = path.join("node_modules", OMP_PLUGIN_NAME, OMP_FULL_SKILLS_DIRNAME);

function configureProjectSkillLevel(
  projectRoot: string,
  pluginsRoot: string,
  level: SkillLevel,
  dryRun: boolean,
  notes: string[],
): void {
  const home = homedir();
  if (path.resolve(projectRoot) === path.resolve(home)) {
    notes.push("Skipped project .omp/settings.json skill-level update: project root is the home directory (global ~/.omp settings are never written).");
    return;
  }
  const settingsPath = path.join(projectRoot, ".omp", "settings.json");
  const fullDir = path.join(pluginsRoot, OMP_FULL_SKILLS_SUFFIX);
  if (level === "full") {
    if (dryRun) {
      notes.push(`Would register full skill directory in project .omp/settings.json: ${fullDir}`);
      return;
    }
    if (!fs.existsSync(fullDir)) {
      notes.push(`Skipped project .omp/settings.json skill-level update: installed omp plugin is missing ${fullDir}. Reinstall @mstar-harness/omp and re-run init.`);
      return;
    }
    const settings = readJson(settingsPath);
    const existingSkills = settings.skills;
    if (existingSkills !== undefined && existingSkills !== null && (typeof existingSkills !== "object" || Array.isArray(existingSkills))) {
      notes.push(`Skipped project .omp/settings.json skill-level update: existing skills setting is not an object (${settingsPath}).`);
      return;
    }
    const skills = ensureObject(existingSkills);
    const existingDirs = Array.isArray(skills.customDirectories)
      ? skills.customDirectories.filter((entry): entry is string => typeof entry === "string")
      : [];
    if (!existingDirs.includes(fullDir)) existingDirs.push(fullDir);
    skills.customDirectories = existingDirs;
    settings.skills = skills;
    writeJson(settingsPath, settings);
    notes.push(`Registered full skill directory in project .omp/settings.json: ${fullDir}`);
    return;
  }
  if (dryRun) {
    notes.push("Would keep project .omp/settings.json at core skill exposure (no skills-full directory registered).");
    return;
  }
  if (!fs.existsSync(settingsPath)) {
    notes.push("Project .omp/settings.json keeps core skill exposure (no skills-full directory registered).");
    return;
  }
  const settings = readJson(settingsPath);
  const existingSkills = settings.skills;
  if (existingSkills === undefined || existingSkills === null || typeof existingSkills !== "object" || Array.isArray(existingSkills)) {
    notes.push("Project .omp/settings.json keeps core skill exposure (no skills-full directory registered).");
    return;
  }
  const skills = existingSkills as Record<string, unknown>;
  if (!Array.isArray(skills.customDirectories)) {
    notes.push("Project .omp/settings.json keeps core skill exposure (no skills-full directory registered).");
    return;
  }
  const filtered = skills.customDirectories.filter(
    (entry) => typeof entry !== "string" || entry === "" || !path.normalize(entry).endsWith(OMP_FULL_SKILLS_SUFFIX),
  );
  if (filtered.length === skills.customDirectories.length) {
    notes.push("Project .omp/settings.json keeps core skill exposure (no skills-full directory registered).");
    return;
  }
  if (filtered.length > 0) skills.customDirectories = filtered;
  else delete skills.customDirectories;
  if (Object.keys(skills).length === 0) delete settings.skills;
  else settings.skills = skills;
  writeJson(settingsPath, settings);
  notes.push("Removed the managed full skill directory from project .omp/settings.json (core skill exposure).");
}

/**
 * The plugin root omp materializes installs in: its documented default under the
 * user home, or the relocated data root when `XDG_DATA_HOME` is set. A root omp
 * reports for its own entry is preferred at the call site; this is the fallback
 * for the case where omp lists nothing yet.
 * see packages/cli/test/omp-adapter.test.ts
 */
function ompEntryRoots(scope: Scope, projectRoot: string): string[] {
  const roots: string[] = [];
  // omp's own answer beats a guess, but it must come from the same scope the
  // verbs use: a project run must not act on a root derived from a user listing.
  // see packages/cli/test/omp-adapter.test.ts
  const listed = installedPluginEntry(probeInstalledPlugins(OMP_LIST_TIMEOUT_MS, scope).entries);
  const listedPath = listed !== undefined && typeof listed.path === "string" ? listed.path : null;
  if (listedPath !== null) {
    const derived = ompRootOfEntryPath(listedPath);
    if (derived !== null) roots.push(derived);
  }
  roots.push(scope === "project" ? path.join(projectRoot, ".omp", "plugins") : ompPluginsRoot());
  return [...new Set(roots)];
}

function ompRootOfEntryPath(entryPath: string): string | null {
  const suffix = path.join("node_modules", OMP_PLUGIN_NAME);
  const normalized = path.normalize(entryPath);
  if (!normalized.endsWith(suffix)) return null;
  const root = normalized.slice(0, normalized.length - suffix.length);
  return root.endsWith(path.sep) ? root.slice(0, -1) : root;
}

function ompPluginsRoot(): string {
  const dataHome = process.env["XDG_DATA_HOME"];
  return dataHome !== undefined && dataHome !== ""
    ? path.join(dataHome, "omp", "plugins")
    : path.join(homedir(), ".omp", "plugins");
}

function declaredByPluginManager(root: string): boolean {
  const manifest = path.join(root, "package.json");
  if (!fs.existsSync(manifest)) return false;
  try {
    const pkg = JSON.parse(fs.readFileSync(manifest, "utf8")) as {
      dependencies?: Record<string, unknown>;
      devDependencies?: Record<string, unknown>;
      optionalDependencies?: Record<string, unknown>;
    };
    return OMP_PLUGIN_NAME in { ...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies };
  } catch {
    return false;
  }
}

function scopeFlagText(scope: Scope): string {
  const args = scopeArgs(scope);
  return args.length === 0 ? "" : ` ${args.join(" ")}`;
}

function scopeArgs(scope: Scope): string[] {
  return scope === "project" ? ["--scope", "project"] : [];
}

function ompRefusal(step: string, detail: string, recovery: string): Error {
  return new Error(`${step}: ${detail}\nRecovery: ${recovery}`);
}

/** Only omp can safely remove a managed entry and update its manifest together. */
export function clearOmpEntry(root: string, notes: string[], spec: string, scope: Scope = "global"): void {
  const scopeFlag = scopeFlagText(scope);
  const entry = path.join(root, "node_modules", OMP_PLUGIN_NAME);
  try {
    // lstat: a dangling symlink occupies the entry too, and `existsSync` would miss it.
    // see packages/cli/test/omp-adapter.test.ts
    fs.lstatSync(entry);
  } catch {
    return;
  }
  try {
    // Every verb that mutates or reads the plugin manager carries the selected
    // scope; where omp ignores the flag, the verification path comparison is what
    // decides, and a mismatch is a refusal rather than a silent wrong-install.
    // see packages/cli/test/omp-adapter.test.ts
    runCliCommand(["omp", "plugin", "uninstall", OMP_PLUGIN_NAME, ...scopeArgs(scope)], { dryRun: false });
    notes.push(`Replaced the existing ${OMP_PLUGIN_NAME} install in ${root} through omp.`);
    return;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const declared = declaredByPluginManager(root) ? "declared by the plugin-manager manifest" : "not declared by any manifest";
    throw ompRefusal(
      `An existing ${OMP_PLUGIN_NAME} entry occupies the plugin path (${declared}), and omp could not remove it`,
      `${entry}: ${message}`,
      `remove it through omp (\`omp plugin uninstall ${OMP_PLUGIN_NAME}${scopeFlag}\`), or install the published plugin, which replaces it through omp: ` +
        `\`omp plugin install ${spec}\` (a global install)`,
    );
  }
}

/** An install omp does not list did not happen: assert what we asked for.
 *  Exported for tests: the fake `omp` on PATH is the seam. */
export function verifyOmpInstall(
  notes: string[],
  expectedVersion: string,
  scope: Scope = "global",
): void {
  const scopeFlag = scopeFlagText(scope);
  const probe = probeInstalledPlugins(OMP_LIST_TIMEOUT_MS, scope);
  if (probe.error !== null) {
    throw ompRefusal(
      "could not read omp's plugin listing, so the install could not be verified",
      probe.error,
      `inspect with \`omp plugin list${scopeFlag}\` (a stalled or failing probe is not a missing install), then reinstall if the entry is absent: \`omp plugin install ${OMP_PLUGIN_NAME}@${expectedVersion}\` (a global install)`,
    );
  }
  const entry = installedPluginEntry(probe.entries);
  if (entry === undefined) {
    throw ompRefusal(
      "omp plugin list does not report the Morning Star plugin after installing it",
      "the plugin manager did not register the entry it was given",
      `inspect with \`omp plugin list${scopeFlag}\`, then install it yourself: \`omp plugin install ${OMP_PLUGIN_NAME}@${expectedVersion}\` (a global install)`,
    );
  }
  const installed = ompEntryVersion(entry);
  if (installed === null) {
    throw ompRefusal(
      `omp lists ${OMP_PLUGIN_NAME} but reports no version, so ${expectedVersion} could not be confirmed`,
      "the listing carries no version for the entry it accepted",
      `inspect with \`omp plugin list\`, then reinstall if needed: \`omp plugin install ${OMP_PLUGIN_NAME}@${expectedVersion}\``,
    );
  }
  if (installed !== expectedVersion) {
    throw ompRefusal(
      "omp reports a different plugin version than the one installed",
      `expected ${expectedVersion}, omp lists ${installed}`,
      `install the expected version yourself: \`omp plugin install ${OMP_PLUGIN_NAME}@${expectedVersion}\``,
    );
  }
  notes.push(`omp reports ${OMP_PLUGIN_NAME} at ${installed}.`);
}

/**
 * Bound for the `omp plugin list --json` probe (ms). Mirrors the codex
 * adapter's local-probe ceiling (10s): the doctor's centralized version
 * alignment check runs BEFORE the omp adapter's own checks, so a stalled omp
 * binary must surface as a caught throw (→ empty listing → standard
 * not-installed note) instead of blocking doctor indefinitely.
 */
export const OMP_LIST_TIMEOUT_MS = 10_000;


/** Exported for `../plugin-version-alignment`: the doctor alignment note
 * reads the installed plugin version from the same listing the doctor's
 * installed-state check uses (single JSON surface, no duplicate parsing).
 * `timeoutMs` bounds the subprocess (default `OMP_LIST_TIMEOUT_MS`) — a
 * timeout throw lands in the same catch as any other probe failure and
 * degrades to an empty listing (never blocks doctor). The stdlib option name
 * is `timeout` (ms): `exec.ts` maps its own `timeoutMs` spelling onto it, and
 * raw `execFileSync` silently ignores an unknown `timeoutMs` key. */
export function listInstalledPlugins(timeoutMs: number = OMP_LIST_TIMEOUT_MS): Array<Record<string, unknown>> {
  return probeInstalledPlugins(timeoutMs).entries;
}

/**
 * The same probe, keeping its failure distinct from an empty listing: a doctor
 * note may read a failed probe as "not installed", but install verification must
 * not report a successful install as a registration failure.
 * see packages/cli/test/omp-adapter.test.ts
 */
function probeInstalledPlugins(
  timeoutMs: number = OMP_LIST_TIMEOUT_MS,
  scope: Scope = "global",
): { entries: Array<Record<string, unknown>>; error: string | null } {
  try {
    const raw = execFileSync("omp", ["plugin", "list", "--json", ...scopeArgs(scope)], {
      stdio: "pipe",
      encoding: "utf8",
      timeout: timeoutMs,
    });
    return { entries: parseOmpPluginList(raw), error: null };
  } catch (error) {
    return { entries: [], error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * The entry for the package this CLI installs, matched by exact identity before
 * path: a legacy row (a different package whose name merely mentions
 * morning-star) must not stand in for the package just installed.
 * see packages/cli/test/omp-adapter.test.ts
 */
function installedPluginEntry(entries: Array<Record<string, unknown>>): Record<string, unknown> | undefined {
  const nameOf = (entry: Record<string, unknown>): string | null => {
    const name = entry["name"];
    if (typeof name === "string" && name !== "") return name;
    const manifest = entry["manifest"];
    if (manifest !== null && typeof manifest === "object") {
      const manifestName = (manifest as Record<string, unknown>)["name"];
      if (typeof manifestName === "string" && manifestName !== "") return manifestName;
    }
    return null;
  };
  return (
    entries.find((entry) => nameOf(entry) === OMP_PLUGIN_NAME) ??
    entries.find(
      (entry) =>
        typeof entry["path"] === "string" && entry["path"].endsWith(path.join("node_modules", OMP_PLUGIN_NAME)),
    )
  );
}

async function runInit(scope: Scope, dryRun: boolean, initFlags?: InstallInitFlags) {
  const notes: string[] = [];
  const level: SkillLevel = initFlags?.level ?? "core";
  if (scope === "project") {
    throw ompRefusal(
      "omp has no project-scoped plugin installation",
      "omp's plugin manager resolves one user-wide root, and both `omp plugin link` and `omp plugin list` ignore --scope",
      "re-run for the scope omp supports: `npx @mstar-harness/cli init --target omp --scope global`",
    );
  }
  const version = initFlags?.pluginVersion ?? readHarnessVersion();
  const spec = `${OMP_PLUGIN_NAME}@${version}`;
  const projectRoot = resolveProjectRoot();
  const withMcp = initFlags?.withMcp === true;
  const mcpProfile = initFlags?.mcpProfile ?? "runtime";
  const mcpConfigPath = path.join(homedir(), ".omp", "mcp.json");
  if (dryRun) {
    const location = ompPluginsRoot();
    notes.push("omp CLI presence is unchecked under --dry-run (would-run preview); install Oh My Pi (`omp`) before executing init.");
    notes.push(`Would run: omp plugin install ${spec}`);
    configureProjectSkillLevel(projectRoot, location, level, true, notes);
    if (withMcp) writeMcpServersFile(mcpConfigPath, version, mcpProfile, { dryRun: true, notes, extraArgs: ["--trust-caller-session-id"] });
    return { location, notes };
  }
  await ensureHostPresent("omp");
  for (const root of ompEntryRoots(scope, projectRoot)) {
    const entry = path.join(root, "node_modules", OMP_PLUGIN_NAME);
    if (fs.lstatSync(entry, { throwIfNoEntry: false })?.isSymbolicLink()) clearOmpEntry(root, notes, spec, scope);
  }
  try {
    runCliCommand(["omp", "plugin", "install", spec], { dryRun: false });
  } catch (error) {
    throw ompRefusal(`omp plugin install ${spec} failed`, String(error), `run \`omp plugin install ${spec}\` and inspect its output`);
  }
  verifyOmpInstall(notes, version);
  const location = ompEntryRoots(scope, projectRoot)[0] ?? ompPluginsRoot();
  configureProjectSkillLevel(projectRoot, location, level, false, notes);
  if (withMcp) writeMcpServersFile(mcpConfigPath, version, mcpProfile, { dryRun: false, notes, extraArgs: ["--trust-caller-session-id"] });
  const levelNote = fullSkillLevelNote(level);
  if (levelNote !== null) notes.push(levelNote);
  notes.push("Verify with: omp plugin list", "Enter direct work with /skill:drt; use --level full for /skill:orche, /skill:pm, /skill:pm-iteration, and /skill:mgr");
  return { location, notes, pluginVersion: version };
}

export const ompAdapter: AgentAdapter = {
 target: "omp",
 mode: "install",
 installsPlugin: true,
 defaultScope: "global",
 runInstallInit: (scope, dryRun, initFlags) => runInit(scope, dryRun, initFlags),
};
