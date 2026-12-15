// see packages/omp/README.md
import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";

const ROOT = join(import.meta.dir, "..");
const DIST = join(ROOT, "dist");
const HOOK_BUNDLE = join(DIST, "hooks", "pre", "mstar-gates.js");
const EXTENSIONS = ["coordinator.js", "goal-verification.js", "mcp-identity.js"] as const;

const PLUGIN_NAME = "@mstar-harness/omp";
const SENTINEL_PLUGIN = "mstar-bundle-probe";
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
  loadErrors: string[];
  extensions: Array<{ suffix: string; tools: string[]; handlers: string[] }>;
  schema: { parsedBind: unknown; rejectsUnknownOperation: boolean };
  hook: { errors: string[]; handlers: string[]; toolCallHandlers: number; benignResult: string | null };
  engineFromPackedRoot: { resolved: string } | { error: string };
}

function loadPackedRuntime(hostRoot: string, pluginsRoot: string, project: string): RuntimeReport {
  const script = `
import { existsSync, statSync } from "node:fs";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { getEnabledPlugins, getPluginSettings, resolvePluginExtensionPaths } from "@oh-my-pi/pi-coding-agent/extensibility/plugins";
import { loadExtensions } from "@oh-my-pi/pi-coding-agent/extensibility/extensions";

const project = process.env.MSTAR_BUNDLE_PROJECT;
const pluginsRoot = process.env.MSTAR_BUNDLE_PLUGINS;
const pluginName = ${JSON.stringify(PLUGIN_NAME)};

const seed = await getPluginSettings(${JSON.stringify(SENTINEL_PLUGIN)}, project);
if (seed.disposableRoot !== true) {
  throw new Error("native plugin settings did not resolve to the disposable host root; refusing to run");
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
  const loaded = await loadExtensions(extensionPaths, project);

  const extensions = loaded.extensions.map((extension) => ({
    suffix: extension.path.slice(extension.path.lastIndexOf("/extensions/")),
    tools: [...extension.tools.keys()],
    handlers: [...extension.handlers.keys()],
  }));

  const coordinator = loaded.extensions.find((extension) => extension.tools.has("mstar_coordinator"));
  const parameters = coordinator?.tools.get("mstar_coordinator")?.definition.parameters;
  const parsedBind = parameters.parse({ operation: "bind", workflowId: "probe-iteration" });
  let rejectsUnknownOperation = false;
  try {
    parameters.parse({ operation: "probe-unsupported" });
  } catch {
    rejectsUnknownOperation = true;
  }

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
    loadErrors: loaded.errors.map((entry) => entry.error),
    extensions,
    schema: { parsedBind, rejectsUnknownOperation },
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

describe("@mstar-harness/omp bundle smoke", () => {
  test("dist/hooks/pre/mstar-gates.js exists (run `bun run build` first)", () => {
    expect(existsSync(HOOK_BUNDLE)).toBe(true);
  });

  test("dist/extensions contains exactly coordinator.js, goal-verification.js and mcp-identity.js", () => {
    expect(readdirSync(join(DIST, "extensions")).sort()).toEqual([...EXTENSIONS]);
  });

  test("standalone validator tool bundles are not emitted", () => {
    expect(existsSync(join(DIST, "tools"))).toBe(false);
  });

  test("omp discovery mirrors exist at the package root (hooks/pre/ + extensions/)", () => {
    expect(existsSync(join(ROOT, "hooks", "pre", "mstar-gates.js"))).toBe(true);
    expect(existsSync(join(ROOT, "tools"))).toBe(false);
    expect(readdirSync(join(ROOT, "extensions")).sort()).toEqual([...EXTENSIONS]);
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
        expect(existsSync(join(pkgRoot, "plugin.json"))).toBe(true);
        expect(readdirSync(join(pkgRoot, "assets")).length).toBeGreaterThan(0);
        expect(existsSync(join(pkgRoot, "dist", "hooks", "pre", "mstar-gates.js"))).toBe(true);
        expect(existsSync(join(pkgRoot, "hooks", "pre", "mstar-gates.js"))).toBe(true);
        expect(readdirSync(join(pkgRoot, "dist", "extensions")).sort()).toEqual([...EXTENSIONS]);
        expect(readdirSync(join(pkgRoot, "extensions")).sort()).toEqual([...EXTENSIONS]);
        expect(existsSync(join(pkgRoot, "tools"))).toBe(false);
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
        expect(existsSync(join(pkgRoot, "agents", "project-manager.md"))).toBe(false);
        expect(existsSync(join(pkgRoot, "agents", "fullstack-dev.md"))).toBe(true);
      } finally {
        rmSync(pkgRoot, { recursive: true, force: true });
      }
    },
    150_000,
  );

  test(
    "packed artifact loads coordinator, goal-verification and mcp-identity through host discovery",
    () => {
      const hostRoot = makeScratch("omp-bundle-host-");
      const project = join(hostRoot, "project");
      const pluginsRoot = join(hostRoot, ".omp", "plugins");
      const pkgRoot = join(pluginsRoot, "node_modules", "@mstar-harness", "omp");
      const pkg = manifest();
      const packageVersion = stringField(pkg, "version");
      const peer = (pkg.peerDependencies ?? {}) as Record<string, unknown>;
      mkdirSync(join(project, ".mstar"), { recursive: true });
      execFileSync("git", ["init", "-q"], { cwd: project, stdio: "ignore" });
      mkdirSync(pluginsRoot, { recursive: true });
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

      expect(Bun.semver.satisfies(host.version, String(peer[HOST_PACKAGE]))).toBe(true);
      expect(report.host.version).toBe(host.version);
      expect(report.host.entry).toBe(host.entry);
      expect(report.host.root).toBe(host.root);

      expect(report.packages).toEqual([{ name: PLUGIN_NAME, version: packageVersion, path: pkgRoot, scope: "user" }]);
      expect(report.extensionPaths).toEqual([
        join(pkgRoot, "extensions", "coordinator.js"),
        join(pkgRoot, "extensions", "goal-verification.js"),
        join(pkgRoot, "extensions", "mcp-identity.js"),
      ]);
      expect(report.packedNodeModules).toBe(false);
      expect("error" in report.engineFromPackedRoot).toBe(true);
      expect(report.loadErrors).toEqual([]);
      expect(report.extensions).toEqual([
        { suffix: "/extensions/coordinator.js", tools: ["mstar_coordinator"], handlers: ["tool_call"] },
        {
          suffix: "/extensions/goal-verification.js",
          tools: [],
          handlers: ["before_subagent_spawn", "tool_call", "input", "turn_end"],
        },
        { suffix: "/extensions/mcp-identity.js", tools: [], handlers: ["tool_call"] },
      ]);
      expect(report.schema.parsedBind).toEqual({ operation: "bind", workflowId: "probe-iteration" });
      expect(report.schema.rejectsUnknownOperation).toBe(true);

      expect(report.hook.errors).toEqual([]);
      expect(report.hook.handlers).toEqual(["tool_call"]);
      expect(report.hook.toolCallHandlers).toBe(1);
      expect(report.hook.benignResult).toBeNull();
    },
    240_000,
  );
});
