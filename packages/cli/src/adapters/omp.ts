import { diagnoseOmpHost, ompEntryVersion, parseOmpPluginList } from "@mstar-harness/commands/lazy";
import fs from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { runCliCommand } from "../exec";
import type { AgentAdapter, InstallInitFlags, Scope } from "../types";
import { readHarnessVersion, resolveProjectRoot } from "../utils";
import { ensureHostPresent } from "./host-presence";

/** Plugin package name as omp's plugin manager knows it. */
const OMP_PLUGIN_NAME = "@mstar-harness/omp";

function ompAvailable() {
 try {
 execFileSync("omp", ["--version"], { stdio: "pipe", encoding: "utf8" });
 return true;
 } catch {
 return false;
 }
}

/**
 * The plugin root omp materializes installs in: its documented default under the
 * user home, or the relocated data root when `XDG_DATA_HOME` is set. A root omp
 * reports for its own entry is preferred at the call site; this is the fallback
 * for the case where omp lists nothing yet.
 */
function ompEntryRoots(scope: Scope, projectRoot: string): string[] {
  const roots: string[] = [];
  // omp's own answer beats a guess, but it must come from the same scope the
  // verbs use: a project run must not act on a root derived from a user listing.
  const listed = installedPluginEntry(probeInstalledPlugins(OMP_LIST_TIMEOUT_MS, scope).entries);
  const listedPath = listed !== undefined && typeof listed.path === "string" ? listed.path : null;
  if (listedPath !== null) {
    const derived = ompRootOfEntryPath(listedPath);
    if (derived !== null) roots.push(derived);
  }
  roots.push(scope === "project" ? path.join(projectRoot, ".omp", "plugins") : ompPluginsRoot());
  return [...new Set(roots)];
}

/** The managed root an entry path sits in (`<root>/node_modules/<pkg>`), or null. */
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

/** The scope flag as text, for the recoveries that quote a command. */
function scopeFlagText(scope: Scope): string {
  const args = scopeArgs(scope);
  return args.length === 0 ? "" : ` ${args.join(" ")}`;
}

/** The scope flag every `omp plugin` verb gets, so one run addresses one install. */
function scopeArgs(scope: Scope): string[] {
  return scope === "project" ? ["--scope", "project"] : [];
}

/** A refusal that names the step, the observed cause, and a supported recovery. */
function ompRefusal(step: string, detail: string, recovery: string): Error {
  return new Error(`${step}: ${detail}\nRecovery: ${recovery}`);
}

/**
 * Every root this plugin may occupy, most authoritative first: the root omp's
 * own listing reports for its entry when it lists one, then the plugin root omp
 * documents (its data root under `XDG_DATA_HOME` when set, else the home
 * default). Nothing here is deleted by hand: a plugin-manager root owns its
 * `node_modules`, so the entry is replaced only through omp's uninstall verb,
 * and a refusal names every supported route.
 */
export function clearOmpEntry(root: string, notes: string[], scope: Scope = "global"): void {
  const scopeFlag = scopeFlagText(scope);
  const entry = path.join(root, "node_modules", OMP_PLUGIN_NAME);
  try {
    // lstat: a dangling symlink occupies the entry too, and `existsSync` would miss it.
    fs.lstatSync(entry);
  } catch {
    return;
  }
  try {
    // Every verb that mutates or reads the plugin manager carries the selected
    // scope; where omp ignores the flag, the verification path comparison is what
    // decides, and a mismatch is a refusal rather than a silent wrong-install.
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
        `\`omp plugin install ${OMP_PLUGIN_NAME}@${readHarnessVersion()}\` (a global install)`,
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
    // A published install was asked for a specific version; a listing that does
    // not report one cannot confirm it, so this is not success.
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
 */
export function probeInstalledPlugins(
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
  if (scope === "project") {
    // omp's plugin manager keeps one user-wide root: its `link` and `list`
    // implementations ignore `--scope` (upstream `handleLink` always calls the
    // user-root link), so a project-scoped run would mutate user state while
    // claiming project scope. Refuse instead of pretending the flag worked.
    throw ompRefusal(
      "omp has no project-scoped plugin installation",
      "omp's plugin manager resolves one user-wide root, and both `omp plugin link` and `omp plugin list` ignore --scope",
      "re-run for the scope omp supports: `npx @mstar-harness/cli init --target omp --scope global`",
    );
  }
  const version = initFlags?.pluginVersion ?? readHarnessVersion();
  const spec = `${OMP_PLUGIN_NAME}@${version}`;
  const location = ompPluginsRoot();
  if (dryRun) {
    notes.push("omp CLI presence is unchecked under --dry-run (would-run preview); install Oh My Pi (`omp`) before executing init.");
    notes.push(`Would run: omp plugin install ${spec}`);
    return { location, notes };
  }
  await ensureHostPresent("omp");
  for (const root of ompEntryRoots(scope, resolveProjectRoot())) {
    const entry = path.join(root, "node_modules", OMP_PLUGIN_NAME);
    if (fs.lstatSync(entry, { throwIfNoEntry: false })?.isSymbolicLink()) clearOmpEntry(root, notes);
  }
  try {
    runCliCommand(["omp", "plugin", "install", spec], { dryRun: false });
  } catch (error) {
    throw ompRefusal(`omp plugin install ${spec} failed`, String(error), `run \`omp plugin install ${spec}\` and inspect its output`);
  }
  verifyOmpInstall(notes, version);
  notes.push("Verify with: omp plugin list", "Enter PM with /skill:pm");
  return { location, notes, pluginVersion: version };
}

function runDoctor(scope: Scope) {
 if (scope === "project") {
   // omp has one user-wide plugin root and init refuses project scope for it, so
   // there are no project-scoped entries to check: report the scope, not a list
   // of missing ones the installer will never add.
   return {
     location: ompPluginsRoot(),
     errors: ["omp has no project-scoped plugin installation; run `npx @mstar-harness/cli doctor --target omp` (global) instead"],
     notes: [],
   };
 }
 const ompIsAvailable = ompAvailable();
 return diagnoseOmpHost({
 harnessRepoPath: ompPluginsRoot(),
 scope,
 ompAvailable: ompIsAvailable,
 installedPlugins: ompIsAvailable ? listInstalledPlugins() : [],
 cliVersion: readHarnessVersion(),
 });
}

export const ompAdapter: AgentAdapter = {
 target: "omp",
 mode: "install",
 // omp installs a real plugin, and into the one scope its host has.
 installsPlugin: true,
 defaultScope: "global",
 runInstallInit: (scope, dryRun, initFlags) => runInit(scope, dryRun, initFlags),
 runInstallDoctor: (scope) => runDoctor(scope),
};
