/**
 * @mstar-harness/omp bundle smoke test — asserts the built `dist/` bundles
 * AND the packed installable artifact carry every convention-discovered omp
 * surface: hooks/pre/, extensions/, skills/, commands/, agents/, assets/, and plugin.json.
 * The packed check runs `npm pack --json` (respecting `files` in package.json) into a
 * temp dir so a release cannot ship a tarball that omits convention-discovered metadata.
 *
 * The runtime case loads the packed artifact through native host discovery in
 * a disposable host root. It verifies the extension and hook execute from the
 * published bundle without resolving the engine package from the consumer.
 * Host imports resolve to the running optional peer.
 */
import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const ROOT = join(import.meta.dir, "..");
const DIST = join(ROOT, "dist");
const HOOK_BUNDLE = join(DIST, "hooks", "pre", "mstar-gates.js");
const EXTENSION_BUNDLE = join(DIST, "extensions", "model-handoff.js");
/** Package-root paths the manifest `omp.extensions` entries must resolve to. */
const EXTENSION_MIRROR = join(ROOT, "extensions", "model-handoff.js");
/** Suffix the discovered entry is matched by inside the child process. */
const EXTENSION_SUFFIX = "/extensions/model-handoff.js";

const PLUGIN_NAME = "@mstar-harness/omp";
/** Sentinel plugin seeded into each disposable host root; a child that cannot read it must not run. */
const SENTINEL_PLUGIN = "mstar-bundle-probe";
/** Prefix the child prints its result with, so unrelated host output cannot be mistaken for it. */
const RESULT_MARKER = "MSTAR_BUNDLE_PROBE_RESULT ";

const HOST_PACKAGE = "@oh-my-pi/pi-coding-agent";
function manifest(): Record<string, unknown> {
  const parsed: unknown = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("packages/omp/package.json is not an object");
  }
  return parsed as Record<string, unknown>;
}

function stringField(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  if (typeof value !== "string") throw new Error(`package.json ${key} is not a string`);
  return value;
}

const scratchDirs: string[] = [];
afterAll(() => {
  for (const dir of scratchDirs) rmSync(dir, { recursive: true, force: true });
  for (const file of readdirSync(ROOT)) {
    if (file.startsWith("mstar-harness-omp-") && file.endsWith(".tgz")) rmSync(join(ROOT, file));
  }
});

function makeScratch(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  scratchDirs.push(dir);
  return dir;
}

/**
 * `npm pack` this package and unpack the tarball into `destination`, returning
 * the extracted package root — the artifact an operator actually installs.
 */
function unpackPacked(destination: string): string {
  const packed = spawnSync("npm", ["pack", "--json"], { cwd: ROOT, encoding: "utf8", timeout: 120_000 });
  expect(packed.status).toBe(0);
  const info = JSON.parse(packed.stdout) as Array<{ filename: string }>;
  const tarball = join(ROOT, info[0].filename);
  expect(existsSync(tarball)).toBe(true);
  mkdirSync(destination, { recursive: true });
  const extract = spawnSync("tar", ["-xzf", tarball, "-C", destination, "--strip-components=1"], { encoding: "utf8" });
  expect(extract.status).toBe(0);
  return destination;
}

/**
 * Installed host package that the optional peer pins. Resolution runs from this
 * package, so the exercised artifact is whatever a consumer of this package
 * resolves — the assertion below fails loudly instead of silently exercising
 * the monorepo's older root copy.
 */
function resolvedHost(): { entry: string; root: string; version: string } {
  const entry = Bun.resolveSync(HOST_PACKAGE, ROOT);
  const root = resolve(dirname(entry), "..");
  const pkg: unknown = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  if (typeof pkg !== "object" || pkg === null) throw new Error("host package.json is not an object");
  const name = (pkg as Record<string, unknown>).name;
  if (name !== HOST_PACKAGE) throw new Error(`resolved host package is ${String(name)}, not ${HOST_PACKAGE}`);
  const version = (pkg as Record<string, unknown>).version;
  if (typeof version !== "string") throw new Error("host package.json version is not a string");
  return { entry, root, version };
}

function probeEnginePresence(root: string): { resolved: string } | { error: string } {
  let directory = resolve(root);
  while (true) {
    const engine = join(directory, "node_modules", "@mstar-harness", "engine");
    if (existsSync(engine) && statSync(engine).isDirectory()) break;
    const parent = dirname(directory);
    if (parent === directory) return { error: "engine package directory not found" };
    directory = parent;
  }
  try {
    return { resolved: Bun.resolveSync("@mstar-harness/engine/kernel", root) };
  } catch (error) {
    throw new Error("engine package is installed but its kernel export cannot be resolved", { cause: error });
  }
}

interface RuntimeReport {
  host: { entry: string; root: string; version: string };
  packages: Array<{ name: string; version: string; path: string; scope: string }>;
  packedNodeModules: boolean;
  extensionPaths: string[];
  packedEntry: string | null;
  packed: { errors: string[]; tools: string[]; handlers: string[] };
  schema: { parsed: unknown; rejectsMissingWorkflowId: string | null };
  startInert: { ok: boolean; isError: boolean; code: string; message: string };
  fireInert: { ok: boolean; isError: boolean; code: string; message: string };
  startUnsafeWorkflow: { ok: boolean; isError: boolean; code: string; message: string };
  fireWithoutBinding: { ok: boolean; isError: boolean; code: string; message: string };
  hook: { errors: string[]; handlers: string[]; toolCallHandlers: number; benignResult: string | null };
  engineFromPackedRoot: { resolved: string } | { error: string };
}

/**
 * Run the packed artifact through the host inside a child `bun` process whose
 * `HOME`, user-scope plugin root and project root are disposable. The child
 * refuses to run unless the native settings/plugin roots still resolve to that
 * disposable root, so a broken redirect fails the test instead of touching the
 * operator's real host state.
 */
function loadPackedRuntime(hostRoot: string, pluginsRoot: string, project: string): RuntimeReport {
  const script = `
import { existsSync, statSync } from "node:fs";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { getEnabledPlugins, getPluginSettings, PluginManager, resolvePluginExtensionPaths } from "@oh-my-pi/pi-coding-agent/extensibility/plugins";
import { loadExtensions } from "@oh-my-pi/pi-coding-agent/extensibility/extensions";

const project = process.env.MSTAR_BUNDLE_PROJECT;
const pluginsRoot = process.env.MSTAR_BUNDLE_PLUGINS;
const pluginName = ${JSON.stringify(PLUGIN_NAME)};

// Refuse to run against anything but the disposable host root this test seeded.
const seed = await getPluginSettings(${JSON.stringify(SENTINEL_PLUGIN)}, project);
if (seed.disposableRoot !== true) {
  throw new Error("native plugin settings did not resolve to the disposable host root; refusing to run");
}

function textOf(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("\\n");
}

const report = await (async () => {
  const hostEntry = Bun.resolveSync(${JSON.stringify(HOST_PACKAGE)}, import.meta.dir);
  const hostRootPath = resolve(dirname(hostEntry), "..");
  const hostManifest = JSON.parse(readFileSync(join(hostRootPath, "package.json"), "utf8"));

  const packages = (await getEnabledPlugins(project)).map((plugin) => ({
    name: plugin.name,
    version: plugin.version,
    path: plugin.path,
    scope: plugin.scope,
  }));
  const plugin = packages.find((entry) => entry.name === pluginName);
  if (!plugin) throw new Error("the packed plugin was not enumerated from the disposable plugin root");
  if (!plugin.path.startsWith(pluginsRoot)) {
    throw new Error("the enumerated plugin is not inside the disposable plugin root; refusing to run");
  }
  const hostPlugin = (await getEnabledPlugins(project)).find((entry) => entry.name === pluginName);
  const extensionPaths = resolvePluginExtensionPaths(hostPlugin);
  const packedEntry = extensionPaths.find((entry) => entry.endsWith(${JSON.stringify(EXTENSION_SUFFIX)})) ?? null;
  if (packedEntry === null) throw new Error("the manifest omp.extensions entry did not resolve to the packed file");

  const packedLoad = await loadExtensions([packedEntry], project);
  const packedExtension = packedLoad.extensions[0];
  const packedTool = packedExtension?.tools.get("mstar_model_handoff")?.definition;
  const parameters = packedTool?.parameters;
  let parsed = null;
  let rejectsMissingWorkflowId = null;
  if (parameters && typeof parameters.parse === "function") {
    parsed = parameters.parse({ operation: "start", workflowId: "probe-iteration" });
    try {
      parameters.parse({ operation: "start" });
    } catch (error) {
      rejectsMissingWorkflowId = String(error).slice(0, 160);
    }
  }

  // The host binds this session context; the adapter reads only these facts.
  const ctx = {
    cwd: project,
    sessionManager: {
      getSessionId: () => "bundle-probe-session",
      getEntries: () => [],
      getBranch: () => [],
    },
    models: {
      current: () => ({ provider: "probe", id: "probe-model" }),
      resolve: () => undefined,
    },
  };
  const invoke = async (id, params) => {
    // Host extension-tool signature: (toolCallId, params, signal, onUpdate, ctx).
    const result = await packedTool.execute(id, params, undefined, undefined, ctx);
    const details = result?.details?.mstarModelHandoff ?? {};
    return {
      ok: result?.details?.ok === true,
      isError: result?.isError === true,
      code: details.code ?? null,
      message: textOf(result).slice(0, 200),
    };
  };

  // Default native settings: both entry points are successful, inert no-ops.
  const startInert = await invoke("probe-start", { operation: "start", workflowId: "probe-iteration" });
  const fireInert = await invoke("probe-fire-inert", { operation: "phase1-complete", workflowId: "probe-iteration" });
  // Native write through the host's own settings path, then an unsafe workflow id:
  // the inlined engine must refuse before any model action.
  await new PluginManager(project).setPluginSetting(pluginName, "modelHandoff", true);
  const startUnsafeWorkflow = await invoke("probe-start-unsafe", { operation: "start", workflowId: "../escape" });
  const fireWithoutBinding = await invoke("probe-fire", { operation: "phase1-complete", workflowId: "probe-iteration" });

  const hookPath = join(plugin.path, "hooks", "pre", "mstar-gates.js");
  const hookLoad = await loadExtensions([hookPath], project);
  const hookExtension = hookLoad.extensions[0];
  const toolCallHandlers = hookExtension?.handlers.get("tool_call") ?? [];
  const benign = toolCallHandlers.length === 0
    ? "no-handler"
    : await toolCallHandlers[0](
        { tool: "write", input: { path: join(project, "note.txt"), content: "hello" } },
        { cwd: project },
      );

  const engineFromPackedRoot = (${probeEnginePresence.toString()})(plugin.path);

  return {
    host: { entry: hostEntry, root: hostRootPath, version: hostManifest.version },
    packages,
    packedNodeModules: existsSync(join(plugin.path, "node_modules")),
    extensionPaths,
    packedEntry,
    packed: {
      errors: packedLoad.errors.map((entry) => entry.error),
      tools: [...(packedExtension?.tools.keys() ?? [])],
      handlers: [...(packedExtension?.handlers.keys() ?? [])],
    },
    schema: { parsed, rejectsMissingWorkflowId },
    startInert,
    fireInert,
    startUnsafeWorkflow,
    fireWithoutBinding,
    hook: {
      errors: hookLoad.errors.map((entry) => entry.error),
      handlers: [...(hookExtension?.handlers.keys() ?? [])],
      toolCallHandlers: toolCallHandlers.length,
      benignResult: benign === undefined ? null : JSON.stringify(benign),
    },
    engineFromPackedRoot,
  };
})();

console.log(${JSON.stringify(RESULT_MARKER)} + JSON.stringify(report));
`;
  const child = spawnSync(process.execPath, ["-e", script], {
    cwd: ROOT,
    env: {
      PATH: process.env.PATH ?? "",
      HOME: hostRoot,
      PI_CONFIG_DIR: ".omp",
      TMPDIR: process.env.TMPDIR ?? tmpdir(),
      LANG: process.env.LANG ?? "C.UTF-8",
      MSTAR_BUNDLE_PROJECT: project,
      MSTAR_BUNDLE_PLUGINS: pluginsRoot,
    },
    encoding: "utf8",
    timeout: 180_000,
  });
  if (child.status !== 0) {
    throw new Error(`packed-runtime probe failed (exit ${child.status}):\n${child.stderr || child.stdout}`);
  }
  const reported = child.stdout
    .split("\n")
    .filter((line) => line.startsWith(RESULT_MARKER))
    .pop();
  if (reported === undefined) {
    throw new Error(`packed-runtime probe reported no result:\n${child.stdout}`);
  }
  return JSON.parse(reported.slice(RESULT_MARKER.length)) as RuntimeReport;
}

/* ------------------------------------------------------------------------- *
 * Phase-2 orchestration entry (instances row T3) — a second manifest entry
 * under the same packaging contract, so it gets its own namespaced constants,
 * its own two-process probe and its own packed case.
 * ------------------------------------------------------------------------- */

const PHASE2_EXTENSION_BUNDLE = join(DIST, "extensions", "phase2-orchestration.js");
const PHASE2_EXTENSION_MIRROR = join(ROOT, "extensions", "phase2-orchestration.js");
/** Root discovery mirror of the issue #383 mcp-identity extension bundle. */
const MCP_IDENTITY_EXTENSION_MIRROR = join(ROOT, "extensions", "mcp-identity.js");
const PHASE2_EXTENSION_SUFFIX = "/extensions/phase2-orchestration.js";
const PHASE2_TOOL = "mstar_phase2";
interface Phase2RuntimeReport {
  host: { entry: string; root: string; version: string };
  packages: Array<{ name: string; version: string; path: string; scope: string }>;
  packedNodeModules: boolean;
  extensionPaths: string[];
  packedEntry: string | null;
  packedManifestSettings: Record<string, unknown>;
  packed: { errors: string[]; tools: string[]; handlers: string[] };
  schema: {
    parsedBind: unknown;
    parsedCheckpoint: unknown;
    rejectsWrongTypeSessionPath: string | null;
    rejectsCheckpointExtraKey: string | null;
    rejectsUnknownOperation: string | null;
    rejectsUnknownKey: string | null;
  };
  bindUnreadableEnvelope: { ok: boolean; isError: boolean; code: string | null; message: string };
  checkpointUnbound: { ok: boolean; isError: boolean; code: string | null; message: string };
  settings: { mode: string; observed: Record<string, unknown> };
  engineFromPackedRoot: { resolved: string } | { error: string };
}

/**
 * The Phase-2 counterpart of {@link loadPackedRuntime}, in the same disposable
 * host root. It differs in one respect that matters: `settingsMode` selects
 * whether this process *writes* the declared native preference through the
 * host's own settings path or only *reads* it, so persistence is proven across
 * two processes (a memory cache cannot fake the second one).
 */
function loadPhase2PackedRuntime(
  hostRoot: string,
  pluginsRoot: string,
  project: string,
  settingsMode: "read" | "write",
): Phase2RuntimeReport {
  const script = `
import { existsSync, statSync } from "node:fs";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { getEnabledPlugins, getPluginSettings, PluginManager, resolvePluginExtensionPaths } from "@oh-my-pi/pi-coding-agent/extensibility/plugins";
import { loadExtensions } from "@oh-my-pi/pi-coding-agent/extensibility/extensions";

const project = process.env.MSTAR_BUNDLE_PROJECT;
const pluginsRoot = process.env.MSTAR_BUNDLE_PLUGINS;
const pluginName = ${JSON.stringify(PLUGIN_NAME)};
const settingKeys = ${JSON.stringify(["modelHandoff", "handoffTarget"])};
const settingsMode = process.env.MSTAR_BUNDLE_SETTINGS_MODE ?? "read";

// Refuse to run against anything but the disposable host root this test seeded.
const seed = await getPluginSettings(${JSON.stringify(SENTINEL_PLUGIN)}, project);
if (seed.disposableRoot !== true) {
  throw new Error("native plugin settings did not resolve to the disposable host root; refusing to run");
}

function textOf(result) {
  const content = result?.content;
  if (!Array.isArray(content)) return "";
  return content.map((part) => (typeof part?.text === "string" ? part.text : "")).join("\\n");
}

const report = await (async () => {
  const hostEntry = Bun.resolveSync(${JSON.stringify(HOST_PACKAGE)}, import.meta.dir);
  const hostRootPath = resolve(dirname(hostEntry), "..");
  const hostManifest = JSON.parse(readFileSync(join(hostRootPath, "package.json"), "utf8"));

  const packages = (await getEnabledPlugins(project)).map((plugin) => ({
    name: plugin.name,
    version: plugin.version,
    path: plugin.path,
    scope: plugin.scope,
  }));
  const plugin = packages.find((entry) => entry.name === pluginName);
  if (!plugin) throw new Error("the packed plugin was not enumerated from the disposable plugin root");
  if (!plugin.path.startsWith(pluginsRoot)) {
    throw new Error("the enumerated plugin is not inside the disposable plugin root; refusing to run");
  }
  const hostPlugin = (await getEnabledPlugins(project)).find((entry) => entry.name === pluginName);
  const extensionPaths = resolvePluginExtensionPaths(hostPlugin);
  const packedEntry = extensionPaths.find((entry) => entry.endsWith(${JSON.stringify(PHASE2_EXTENSION_SUFFIX)})) ?? null;
  if (packedEntry === null) throw new Error("the manifest omp.extensions entry did not resolve to the packed phase2 file");

  const packedManifest = JSON.parse(readFileSync(join(plugin.path, "package.json"), "utf8"));
  const packedManifestSettings = packedManifest?.omp?.settings ?? {};

  const packedLoad = await loadExtensions([packedEntry], project);
  const packedExtension = packedLoad.extensions[0];
  const packedTool = packedExtension?.tools.get("mstar_phase2")?.definition;
  const parameters = packedTool?.parameters;
  const rejectionOf = (params) => {
    try {
      parameters.parse(params);
      return null;
    } catch (error) {
      return String(error).slice(0, 240);
    }
  };
  const parsedBind = parameters.parse({ operation: "bind", workflowId: "probe-iteration" });
  const parsedCheckpoint = parameters.parse({ operation: "checkpoint", reason: "before-wait", decision: "wait", note: "probe" });
  const rejectsWrongTypeWorkflowId = rejectionOf({ operation: "bind", workflowId: 7 });
  const rejectsCheckpointExtraKey = rejectionOf({
    operation: "checkpoint",
    reason: "before-wait",
    decision: "wait",
    note: "probe",
    evidencePath: join(project, "evidence.txt"),
  });
  const rejectsUnknownOperation = rejectionOf({ operation: "probe-unsupported" });
  const rejectsUnknownKey = rejectionOf({
    operation: "bind",
    workflowId: "probe-iteration",
    extra: 1,
  });

  // The host binds this session context; the adapter reads only these facts.
  const ctx = {
    cwd: project,
    sessionManager: {
      getSessionId: () => "bundle-probe-session",
      getEntries: () => [],
      getBranch: () => [],
    },
    getAsyncJobSnapshot: () => null,
    hasPendingMessages: () => false,
  };
  const invoke = async (id, params) => {
    // Host extension-tool signature: (toolCallId, params, signal, onUpdate, ctx).
    const result = await packedTool.execute(id, params, undefined, undefined, ctx);
    const details = result?.details?.mstarPhase2 ?? {};
    return {
      ok: details.ok === true,
      isError: result?.isError === true,
      code: details.code ?? null,
      message: textOf(result).slice(0, 200),
    };
  };

  // The inlined engine runs inside the packed extension: an unbound session
  // cannot checkpoint, and a bind for a workflow this control root does not hold
  // refuses through the file route before anything is bound. Both are visible
  // results rather than silent no-ops.
  const bindMissingWorkflow = await invoke("probe-bind", {
    operation: "bind",
    workflowId: "probe-iteration",
  });
  const checkpointUnbound = await invoke("probe-checkpoint", {
    operation: "checkpoint",
    reason: "before-wait",
    decision: "wait",
    note: "probe",
  });

  // Native settings exercised for real: this process either writes through the
  // host's own settings path or freshly reads what a *previous* process wrote.
  if (settingsMode === "write") {
    await new PluginManager(project).setPluginSetting(pluginName, "modelHandoff", true);
  }
  const observed = await getPluginSettings(pluginName, project);

  const engineFromPackedRoot = (${probeEnginePresence.toString()})(plugin.path);

  return {
    host: { entry: hostEntry, root: hostRootPath, version: hostManifest.version },
    packages,
    packedNodeModules: existsSync(join(plugin.path, "node_modules")),
    extensionPaths,
    packedEntry,
    packedManifestSettings,
    packed: {
      errors: packedLoad.errors.map((entry) => entry.error),
      tools: [...(packedExtension?.tools.keys() ?? [])],
      handlers: [...(packedExtension?.handlers.keys() ?? [])],
    },
    schema: {
      parsedBind,
      parsedCheckpoint,
      rejectsWrongTypeWorkflowId,
      rejectsCheckpointExtraKey,
      rejectsUnknownOperation,
      rejectsUnknownKey,
    },
    bindMissingWorkflow,
    checkpointUnbound,
    settings: {
      mode: settingsMode,
      observed: Object.fromEntries(settingKeys.map((key) => [key, observed?.[key] ?? null])),
    },
    engineFromPackedRoot,
  };
})();

console.log(${JSON.stringify(RESULT_MARKER)} + JSON.stringify(report));
`;
  const child = spawnSync(process.execPath, ["-e", script], {
    cwd: ROOT,
    env: {
      PATH: process.env.PATH ?? "",
      HOME: hostRoot,
      PI_CONFIG_DIR: ".omp",
      TMPDIR: process.env.TMPDIR ?? tmpdir(),
      LANG: process.env.LANG ?? "C.UTF-8",
      MSTAR_BUNDLE_PROJECT: project,
      MSTAR_BUNDLE_PLUGINS: pluginsRoot,
      MSTAR_BUNDLE_SETTINGS_MODE: settingsMode,
    },
    encoding: "utf8",
    timeout: 180_000,
  });
  if (child.status !== 0) {
    throw new Error(`phase2 packed-runtime probe failed (exit ${child.status}):\n${child.stderr || child.stdout}`);
  }
  const reported = child.stdout
    .split("\n")
    .filter((line) => line.startsWith(RESULT_MARKER))
    .pop();
  if (reported === undefined) {
    throw new Error(`phase2 packed-runtime probe reported no result:\n${child.stdout}`);
  }
  return JSON.parse(reported.slice(RESULT_MARKER.length)) as Phase2RuntimeReport;
}

describe("@mstar-harness/omp bundle smoke", () => {
  test("dist/hooks/pre/mstar-gates.js exists (run `bun run build` first)", () => {
    expect(existsSync(HOOK_BUNDLE)).toBe(true);
  });

  test("dist/extensions/model-handoff.js exists (run `bun run build` first)", () => {
    expect(existsSync(EXTENSION_BUNDLE)).toBe(true);
  });

  test("dist/extensions/phase2-orchestration.js exists (run `bun run build` first)", () => {
    expect(existsSync(PHASE2_EXTENSION_BUNDLE)).toBe(true);
  });


  test("standalone validator tool bundles are not emitted", () => {
    expect(existsSync(join(DIST, "tools"))).toBe(false);
  });

  test("omp discovery mirrors exist at the package root (hooks/pre/ + extensions/)", () => {
    expect(existsSync(join(ROOT, "hooks", "pre", "mstar-gates.js"))).toBe(true);
    expect(existsSync(join(ROOT, "tools"))).toBe(false);
    expect(existsSync(EXTENSION_MIRROR)).toBe(true);
    expect(existsSync(PHASE2_EXTENSION_MIRROR)).toBe(true);
    expect(existsSync(MCP_IDENTITY_EXTENSION_MIRROR)).toBe(true);
  });
});

describe("@mstar-harness/omp packed artifact", () => {
  test("engine presence probe distinguishes absent, installed and broken packages", () => {
    const absent = makeScratch("omp-engine-absent-");
    expect("error" in probeEnginePresence(absent)).toBe(true);

    const root = makeScratch("omp-engine-presence-");
    const plugin = join(root, "node_modules", "@mstar-harness", "omp");
    const engine = join(root, "node_modules", "@mstar-harness", "engine");
    mkdirSync(plugin, { recursive: true });
    mkdirSync(engine, { recursive: true });
    writeFileSync(join(engine, "package.json"), JSON.stringify({ name: "@mstar-harness/engine", exports: { "./package.json": null, "./kernel": "./kernel.js" } }));
    writeFileSync(join(engine, "kernel.js"), "export const present = true;\n");
    const resolveSync = Bun.resolveSync;
    const resolver = spyOn(Bun, "resolveSync").mockImplementation((specifier, from) => {
      if (specifier === "@mstar-harness/engine/package.json") throw new Error("metadata is not exported");
      return resolveSync(specifier, from);
    });
    try {
      const present = probeEnginePresence(plugin);
      expect("resolved" in present && realpathSync(present.resolved)).toBe(realpathSync(join(engine, "kernel.js")));
    } finally {
      resolver.mockRestore();
    }

    const brokenRoot = makeScratch("omp-engine-broken-");
    const brokenEngine = join(brokenRoot, "node_modules", "@mstar-harness", "engine");
    mkdirSync(brokenEngine, { recursive: true });
    writeFileSync(join(brokenEngine, "package.json"), JSON.stringify({ name: "@mstar-harness/engine", exports: { "./package.json": "./package.json" } }));
    expect(() => probeEnginePresence(brokenRoot)).toThrow("engine package is installed but its kernel export cannot be resolved");
  });

  test(
    "npm pack tarball carries every omp convention-discovery surface",
    () => {
      const pkgRoot = unpackPacked(makeScratch("omp-pack-"));
      try {
        // plugin.json + assets: convention-discovered metadata omp needs to
        // enumerate the plugin.
        expect(existsSync(join(pkgRoot, "plugin.json"))).toBe(true);
        expect(readdirSync(join(pkgRoot, "assets")).length).toBeGreaterThan(0);
        // Hook and extension bundles at both layouts (dist/ canonical, root discovery).
        expect(existsSync(join(pkgRoot, "dist", "hooks", "pre", "mstar-gates.js"))).toBe(true);
        expect(existsSync(join(pkgRoot, "hooks", "pre", "mstar-gates.js"))).toBe(true);
        for (const extension of ["model-handoff.js", "phase2-orchestration.js", "mcp-identity.js"]) {
          expect(existsSync(join(pkgRoot, "dist", "extensions", extension))).toBe(true);
          expect(existsSync(join(pkgRoot, "extensions", extension))).toBe(true);
        }
        expect(existsSync(join(pkgRoot, "tools"))).toBe(false);
        // MCP transport is served by the standalone `mstar mcp` CLI, not this plugin package.
        // Skills/commands/agents (both layout names) with the PM entry set.
        for (const dir of ["skills", "harness-skills"]) {
          expect(existsSync(join(pkgRoot, dir, "mstar-harness-core", "SKILL.md"))).toBe(true);
          expect(existsSync(join(pkgRoot, dir, "pm", "SKILL.md"))).toBe(true);
          expect(existsSync(join(pkgRoot, dir, "pm-iteration", "SKILL.md"))).toBe(true);
        }
        for (const cmd of ["amazing-audit", "amazing-e2e-check", "codebase-comment-cleanup"]) {
          expect(existsSync(join(pkgRoot, "commands", `${cmd}.md`))).toBe(true);
        }
        for (const cmd of ["iteration-start", "iteration-drive", "iteration-loop"]) {
          expect(existsSync(join(pkgRoot, "commands", `${cmd}.md`))).toBe(false);
        }
        // PM ships no agent shell here: the `mode: primary` project-manager
        // shell is OpenCode-only (packages/opencode/agents/) — omp registers
        // subagent shells only and takes PM via the pm skill.
        expect(existsSync(join(pkgRoot, "agents", "project-manager.md"))).toBe(false);
        expect(existsSync(join(pkgRoot, "agents", "fullstack-dev.md"))).toBe(true);
      } finally {
        rmSync(pkgRoot, { recursive: true, force: true });
      }
    },
    150_000,
  );

  test(
    "packed artifact loads model handoff through host discovery",
    () => {
      const hostRoot = makeScratch("omp-bundle-host-");
      const project = join(hostRoot, "project");
      const pluginsRoot = join(hostRoot, ".omp", "plugins");
      const pkgRoot = join(pluginsRoot, "node_modules", "@mstar-harness", "omp");
      const pkg = manifest();
      const packageVersion = stringField(pkg, "version");
      const peer = (pkg.peerDependencies ?? {}) as Record<string, unknown>;
      mkdirSync(join(project, ".mstar"), { recursive: true });
      mkdirSync(pluginsRoot, { recursive: true });
      // Seed the disposable host root: the packaged plugin row the native plugin
      // enumeration reads, plus a sentinel the child refuses to run without.
      writeFileSync(
        join(pluginsRoot, "package.json"),
        JSON.stringify({ name: "omp-plugins", private: true, dependencies: { [PLUGIN_NAME]: packageVersion } }),
      );
      writeFileSync(
        join(pluginsRoot, "omp-plugins.lock.json"),
        JSON.stringify({ plugins: {}, settings: { [SENTINEL_PLUGIN]: { disposableRoot: true } } }, null, 2),
      );

      unpackPacked(pkgRoot);
      const report = loadPackedRuntime(hostRoot, pluginsRoot, project);
      const host = resolvedHost();

      // The exercised host artifact satisfies the packed plugin's optional peer range.
      expect(Bun.semver.satisfies(host.version, peer[HOST_PACKAGE])).toBe(true);
      expect(report.host.version).toBe(host.version);
      expect(report.host.entry).toBe(host.entry);
      expect(report.host.root).toBe(host.root);

      // Native discovery: the packed plugin is enumerated from the disposable
      // plugin root and its manifest entry resolves to the packed file. The
      // merged manifest declares both extension entries, so this case asserts
      // its own entry is among them (the sibling packed case asserts the other).
      expect(report.packages).toEqual([{ name: PLUGIN_NAME, version: packageVersion, path: pkgRoot, scope: "user" }]);
      expect(report.extensionPaths).toContain(join(pkgRoot, "extensions", "model-handoff.js"));
      expect(report.packedEntry).toBe(join(pkgRoot, "extensions", "model-handoff.js"));

      // The packed factory loads through the host with no engine package present.
      expect(report.packedNodeModules).toBe(false);
      expect("error" in report.engineFromPackedRoot).toBe(true);
      expect(report.packed.errors).toEqual([]);
      expect(report.packed.tools).toEqual(["mstar_model_handoff", "mstar_coordinator"]);

      // The model-facing tool contract is the host's own schema.
      expect(report.schema.parsed).toEqual({ operation: "start", workflowId: "probe-iteration" });
      expect(report.schema.rejectsMissingWorkflowId).toContain("workflowId");

      // Disabled preference is a successful neutral no-op at both consumer entry
      // points; enabled unsafe workflows remain visibly rejected.
      expect(report.startInert).toMatchObject({ ok: true, isError: false, code: "preference-off" });
      expect(report.fireInert).toMatchObject({ ok: true, isError: false, code: "preference-off" });
      // The pre-activation register route is retired: without an ACTIVE store,
      // an unsafe workflow start refuses as register-invalid rather than
      // reaching the old invalid-workflow validator.
      expect(report.startUnsafeWorkflow).toMatchObject({ ok: false, isError: true, code: "register-invalid" });
      expect(report.fireWithoutBinding).toMatchObject({ ok: false, isError: true, code: "not-pending" });

      // The hook loads from the same packed artifact: exactly one tool_call
      // handler, and a benign write passes untouched.
      expect(report.hook.errors).toEqual([]);
      expect(report.hook.handlers).toEqual(["tool_call"]);
      expect(report.hook.toolCallHandlers).toBe(1);
      expect(report.hook.benignResult).toBeNull();
    },
    240_000,
  );

  test(
    "packed artifact loads phase2 orchestration and native settings",
    () => {
      const hostRoot = makeScratch("omp-phase2-bundle-host-");
      const project = join(hostRoot, "project");
      const pluginsRoot = join(hostRoot, ".omp", "plugins");
      const pkgRoot = join(pluginsRoot, "node_modules", "@mstar-harness", "omp");
      const pkg = manifest();
      const packageVersion = stringField(pkg, "version");
      const peer = (pkg.peerDependencies ?? {}) as Record<string, unknown>;
      mkdirSync(join(project, ".mstar"), { recursive: true });
      // why: The harness root is fixed at the Git main worktree's `.mstar`: the
      // disposable project must be a real Git worktree, or nothing resolves
      // and the phase2 bind refuses with `phase2.harness-not-found` before
      // ever reaching the authority's own `store.not-initialized`.
      execFileSync("git", ["init", "-q"], { cwd: project, stdio: "ignore" });
      mkdirSync(pluginsRoot, { recursive: true });
      // Seed the disposable host root: the packaged plugin row the native plugin
      // enumeration reads, plus a sentinel the child refuses to run without.
      writeFileSync(
        join(pluginsRoot, "package.json"),
        JSON.stringify({ name: "omp-plugins", private: true, dependencies: { [PLUGIN_NAME]: packageVersion } }),
      );
      writeFileSync(
        join(pluginsRoot, "omp-plugins.lock.json"),
        JSON.stringify({ plugins: {}, settings: { [SENTINEL_PLUGIN]: { disposableRoot: true } } }, null, 2),
      );

      unpackPacked(pkgRoot);
      // Two child processes: the first writes the declared key through the
      // host's own settings path and exits; a *fresh* process then loads the
      // packed artifact again and must read the persisted value. Same-process
      // read-after-write could pass on a memory cache, session survival cannot.
      const writeReport = loadPhase2PackedRuntime(hostRoot, pluginsRoot, project, "write");
      const report = loadPhase2PackedRuntime(hostRoot, pluginsRoot, project, "read");
      const host = resolvedHost();

      // The exercised host artifact satisfies the packed plugin's optional peer range.
      expect(Bun.semver.satisfies(host.version, peer[HOST_PACKAGE])).toBe(true);
      expect(report.host.version).toBe(host.version);
      expect(report.host.entry).toBe(host.entry);
      expect(report.host.root).toBe(host.root);

      // Native discovery: the packed entry resolves from the manifest, and it
      // coexists with the model-handoff entry rather than replacing it.
      expect(report.packages).toEqual([{ name: PLUGIN_NAME, version: packageVersion, path: pkgRoot, scope: "user" }]);
      expect(report.extensionPaths).toContain(join(pkgRoot, "extensions", "phase2-orchestration.js"));
      expect(report.extensionPaths).toContain(join(pkgRoot, "extensions", "model-handoff.js"));
      expect(report.packedEntry).toBe(join(pkgRoot, "extensions", "phase2-orchestration.js"));

      // The packed factory loads through the host with no engine package present.
      expect(report.packedNodeModules).toBe(false);
      expect("error" in report.engineFromPackedRoot).toBe(true);
      expect(report.packed.errors).toEqual([]);
      expect(report.packed.tools).toEqual([PHASE2_TOOL]);

      // The published native settings schema is the manifest's own declaration.
      expect(report.packedManifestSettings).toMatchObject({
        modelHandoff: { type: "boolean", default: false },
        handoffTarget: { type: "enum", default: "@default" },
      });
      expect(Object.keys(report.packedManifestSettings).sort()).toEqual(
        ["handoffTarget", "modelHandoff"].sort(),
      );

      // The model-facing tool contract is the host's own schema: exact round
      // trips for three operations and a visible refusal per strictness rule.
      expect(report.schema.parsedBind).toEqual({ operation: "bind", workflowId: "probe-iteration" });
      expect(report.schema.parsedCheckpoint).toEqual({
        operation: "checkpoint",
        reason: "before-wait",
        decision: "wait",
        note: "probe",
      });
      expect(report.schema.rejectsWrongTypeWorkflowId).toContain("workflowId must be a string");
      // The tool has no evidence-path or attestation parameter, so the strict
      // schema refuses one instead of accepting it.
      // see skills/mstar-host/references/host-quirks.md
      expect(report.schema.rejectsCheckpointExtraKey).toBeTruthy();
      expect(report.schema.rejectsUnknownOperation).toContain("operation must be");
      expect(report.schema.rejectsUnknownKey).toBeTruthy();

      // The retired snapshot route is gone: the bind against a missing ACTIVE
      // store refuses through the authority; a separate unbound checkpoint
      // refuses with its live not-bound code.
      expect(report.bindMissingWorkflow).toMatchObject({ ok: false, isError: true, code: "store.not-initialized" });
      expect(report.checkpointUnbound).toMatchObject({ ok: false, isError: true, code: "phase2.not-bound" });

      // Native settings API exercised for real, across sessions: the writing
      // process observed its own write, and the fresh process that never wrote
      // anything still reads the same value from the host's settings store.
      // Keys that were never declared stay absent (the schema defaults apply).
      expect(writeReport.settings).toMatchObject({ mode: "write", observed: { modelHandoff: true } });
      expect(report.settings.mode).toBe("read");
      expect(report.settings.observed).toEqual({ modelHandoff: true, handoffTarget: null });
    },
    300_000,
  );
});
