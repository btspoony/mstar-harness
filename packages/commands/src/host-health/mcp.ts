import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import { delimiter } from "node:path";
import path from "node:path";
import { readDeclaredNodeFloor } from "@mstar-harness/engine/kernel";
import { DSH_BIN, DSH_DUMP_FLAG, DSH_HOME_ENV, DSH_PROFILE, DSH_PROFILE_FLAG, resolveDshProfileDir } from "./dsh.js";
import { compareSemver } from "./version-compare.js";
import { PLUGIN_VERSION_SHAPE_RE, type HostTarget } from "./plugin-version-alignment.js";

export type McpHealthStatus = "unavailable" | "mismatch" | "aligned";
export type McpRuntime = Readonly<{ version: string; /** Why an empty version could not be verified. */ unverifiedCause?: string }>;
export type McpTargetHealth = Readonly<{
  target: HostTarget;
  status: McpHealthStatus;
  location: string;
  runtimeFloor: string;
  errors: readonly string[];
  notes: readonly string[];
}>;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

/** Bound for a version probe: a wedged PATH wrapper is force-killed at the
 * deadline (SIGTERM ignore-safe) instead of blocking the doctor run. */
const NODE_PROBE_TIMEOUT_MS = 5_000;

/** Probe the `node` executable on PATH — the runtime every host MCP config's
 * `npx` launch resolves — under a hard deadline. The version is returned with
 * a null cause when it was read; otherwise the version is empty and the cause
 * names the recovery fact: ENOENT means install Node, a killed/hung probe means
 * a wedged PATH wrapper, anything else is an unprobeable environment. */
export function probePathNodeRuntime(timeoutMs = NODE_PROBE_TIMEOUT_MS): { version: string; unverifiedCause: string | null } {
  let output = "";
  try {
    output = execFileSync("node", ["--version"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: timeoutMs,
      killSignal: "SIGKILL",
    });
  } catch (error) {
    const objectError = error !== null && typeof error === "object" ? error : null;
    const cause = objectError !== null && "code" in objectError && objectError.code === "ENOENT"
      ? "no node executable was found on PATH"
      : objectError !== null && (("killed" in objectError && objectError.killed === true) || ("signal" in objectError && objectError.signal !== null && objectError.signal !== undefined))
        ? "the node --version probe did not complete within the bounded window (a PATH wrapper may be wedged)"
        : `the node --version probe failed (${error instanceof Error ? error.message : String(error)})`;
    return { version: "", unverifiedCause: cause };
  }
  const version = output.trim().replace(/^v/, "");
  return version === ""
    ? { version: "", unverifiedCause: "the node --version probe reported no version" }
    : { version, unverifiedCause: null };
}

/** The runtime every host's MCP config resolves to when it launches the CLI:
 * each config launches `npx`, which runs the Node-shebang bin with the `node`
 * executable on PATH — so the probe reads THAT executable, never a version
 * emulated by whatever process happens to run the doctor. An empty version
 * means the launch's `node` could not be verified (unverified, not aligned). */
function actualRuntime(): McpRuntime {
  const probe = probePathNodeRuntime();
  return probe.unverifiedCause === null
    ? { version: probe.version }
    : { version: "", unverifiedCause: probe.unverifiedCause };
}

/**
 * Each host's MCP config file path (relative to the host's config root).
 * The doctor checks that the config exists and contains a valid mstar entry
 * referencing `npx @mstar-harness/cli mcp`.
 */
const HOST_MCP_CONFIGS: Record<Exclude<HostTarget, "dsh">, { configFile: string; format: "mcpServers" | "mcp" | "toml" }> = {
  omp: { configFile: ".omp/mcp.json", format: "mcpServers" },
  opencode: { configFile: path.join(".config", "opencode", "opencode.json"), format: "mcp" },
  cursor: { configFile: ".cursor/mcp.json", format: "mcpServers" },
  codex: { configFile: ".codex/config.toml", format: "toml" },
  kimi: { configFile: ".kimi-code/mcp.json", format: "mcpServers" },
  zcode: { configFile: ".zcode/config.json", format: "mcpServers" },
  agy: { configFile: path.join(".gemini", "config", "mcp_config.json"), format: "mcpServers" },
};

function isCliSpec(value: unknown): boolean {
  const name = "@mstar-harness/cli";
  return value === name || (typeof value === "string" && value.startsWith(`${name}@`) && PLUGIN_VERSION_SHAPE_RE.test(value.slice(name.length + 1)));
}

/** True when a server entry launches `npx @mstar-harness/cli mcp`: the
 * executable itself is `npx` (argv[0] — a string command or the head of a
 * `command` array) and the argv that follows contains `@mstar-harness/cli`
 * then the `mcp` subcommand. An `npx` buried mid-argv (a different
 * executable's argument) does not launch the server and must not read as
 * aligned. */
function isNpxMstarLaunch(entry: unknown, expectedVersion?: string | null): boolean {
  const e = record(entry);
  if (e === null) return false;
  const argv = [
    ...(Array.isArray(e.command) ? e.command as string[] : typeof e.command === "string" ? [e.command] : []),
    ...(Array.isArray(e.args) ? e.args as string[] : []),
  ];
  if (argv[0] !== "npx") return false;
  const cli = argv.findIndex(isCliSpec);
  return cli !== -1 && (!expectedVersion || argv[cli] === `@mstar-harness/cli@${expectedVersion}`) && argv[cli + 1] === "mcp";
}

/** Structured check of the Codex TOML: the `[mcp_servers.mstar]` table
 * specifically (not any server) whose command/args launch
 * `npx @mstar-harness/cli mcp`. Basic TOML strings may be single- or
 * double-quoted. */
function codexMstarServerPresent(content: string): boolean {
  // A commented-out table (`# [mcp_servers.mstar] ...`) cannot launch
  // anything: strip comment lines before scanning for the table body.
  const active = content.split("\n").filter((line) => !/^\s*#/.test(line)).join("\n");
  const table = /\[mcp_servers\.([A-Za-z0-9_-]+)\]([\s\S]*?)(?=\n\[|$)/g;
  for (const match of active.matchAll(table)) {
    if (match[1] !== "mstar") continue;
    const body = stripTomlInlineComments(match[2] ?? "");
    const command = tomlString(body, "command");
    const args = tomlStringArray(body, "args");
    const argv = [command ?? "", ...args];
    if (argv[0] !== "npx") continue;
    const cli = argv.findIndex(isCliSpec);
    if (cli !== -1 && argv.slice(cli + 1).includes("mcp")) return true;
  }
  return false;
}

/** One basic TOML string value (`key = "..."` or `key = '...'`). */
function tomlString(body: string, key: string): string | null {
  const match = new RegExp(`${key}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(body);
  return match === null ? null : match[1] ?? match[2] ?? null;
}

/** A basic TOML array-of-strings value (`key = ["a", 'b']`). */
function tomlStringArray(body: string, key: string): string[] {
  const match = new RegExp(`${key}\\s*=\\s*\\[([^\\]]*)\\]`).exec(body);
  if (match === null) return [];
  return [...match[1]!.matchAll(/"([^"]*)"|'([^']*)'/g)].map((m) => m[1] ?? m[2] ?? "");
}

/** Drop each line's tail after the first `#` that sits outside a quoted
 * string, so inline comments cannot supply `command`/`args` values. */
function stripTomlInlineComments(body: string): string {
  return body.split("\n").map((line) => {
    let inString = false;
    let cut = line.length;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i]!;
      if (ch === '"') inString = !inString;
      else if (ch === "#" && !inString) { cut = i; break; }
    }
    return line.slice(0, cut);
  }).join("\n");
}

/** Anchor package.json files the dsh loader resolves plugins from, in
 * `resolveBundleDir` order: the owning `@deepseek-ai/dsh` installation
 * (found by walking up from the real `dsh` executable — no layout
 * assumption), then the profile package itself. */
function dshResolutionAnchors(profileDir: string): string[] {
  const anchors: string[] = [];
  const bin = dshBinRealPath();
  if (bin !== null) {
    const installAnchor = packageJsonNamed(path.dirname(bin), "@deepseek-ai/dsh");
    if (installAnchor !== null) anchors.push(installAnchor);
  }
  anchors.push(path.join(profileDir, "package.json"));
  return anchors;
}

/** The nearest ancestor package.json whose `name` matches, walking up from
 * `startDir`. */
function packageJsonNamed(startDir: string, name: string): string | null {
  let dir = startDir;
  for (;;) {
    const candidate = path.join(dir, "package.json");
    try {
      const pkg = JSON.parse(fs.readFileSync(candidate, "utf8")) as { name?: unknown };
      if (pkg.name === name) return candidate;
    } catch {
      // keep walking
    }
    const parent = path.dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Real path of the first executable `dsh` on PATH. */
function dshBinRealPath(): string | null {
  for (const prefix of (process.env.PATH ?? "").split(delimiter)) {
    if (prefix === "") continue;
    const candidate = path.join(prefix, DSH_BIN);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return fs.realpathSync(candidate);
    } catch {
      // try the next PATH prefix
    }
  }
  return null;
}

/** Whether `@deepseek-ai/dsh-mcp-client` is physically installed on the Node
 * ancestor chain of one of the loader anchors: the anchor dir itself and
 * every `node_modules` above it (this covers the package-internal layout and
 * the hoisted sibling in the install tree, while the profile anchor covers
 * the profile node_modules). Installation-scope entries are visible to every
 * profile (upstream collectInstallationScopePackages + scope: 'installation'),
 * and the inspected DSH manifest declares the bridge as an app dependency.
 * A module-resolution probe is unusable here: Bun's resolver falls back to
 * its global install cache, which would report a bridge that no dsh profile
 * can actually load. pnpm/workspace layouts surface as symlinks, which
 * existsSync follows. */
function bridgePluginResolves(profileDir: string): boolean {
  const segments = ["@deepseek-ai", "dsh-mcp-client"];
  for (const anchor of dshResolutionAnchors(profileDir)) {
    let dir = path.dirname(anchor);
    for (;;) {
      if (fs.existsSync(path.join(dir, "node_modules", ...segments, "package.json"))) return true;
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return false;
}

/** Inspect the dsh profile's MCP configuration through dsh's OWN composer:
 * `dsh --profile web --dump-config` prints the effective row tree AFTER
 * bundle order, patch layering, `resolution.entries` interception and both
 * install anchors — surfaces the doctor cannot re-implement faithfully. A
 * mounted `@deepseek-ai/dsh-mcp-client` row in that dump is authoritative;
 * a `disabled: true` row or no row at all reads as unavailable. */
function diagnoseDshMcp(profileDir: string, runtimeFloor: string, runtimeError: string | null): McpTargetHealth {
  const runtimePrefix: Pick<McpTargetHealth, "runtimeFloor"> = { runtimeFloor };
  const withError = (errors: string[]): readonly string[] => (runtimeError === null ? errors : [...errors, runtimeError]);
  const dshHome = path.resolve(profileDir, "..", "..");
  let dump: string | null = null;
  let dumpError: string | null = null;
  try {
    const proc = spawnSync(DSH_BIN, [DSH_PROFILE_FLAG, DSH_PROFILE, DSH_DUMP_FLAG], {
      cwd: profileDir,
      env: { ...process.env, [DSH_HOME_ENV]: dshHome },
      encoding: "utf8",
      timeout: 30_000,
    });
    if (proc.status === 0) dump = proc.stdout;
    else dumpError = (proc.error !== undefined && proc.error !== null ? proc.error.message : (proc.stderr ?? "").trim()) || `exited ${String(proc.status)}`;
  } catch (error) {
    dumpError = error instanceof Error ? error.message : String(error);
  }
  if (dump === null) {
    return {
      target: "dsh",
      status: "unavailable",
      location: profileDir,
      ...runtimePrefix,
      errors: withError([`MCP health for dsh could not read the effective configuration: \`dsh ${DSH_PROFILE_FLAG} ${DSH_PROFILE} ${DSH_DUMP_FLAG}\` failed (${dumpError ?? "dsh not found"}).`]),
      notes: [],
    };
  }
  // A dump row starts at a top-level "- " line; everything indented under it
  // (name, config, a `disabled: true` flag) belongs to that row's block. The
  // mstar row is the bridge entry under the `mstar` server name — another
  // DSH MCP server reusing the client package does not satisfy health.
  const rowBlock = dump.split(/^(?=- )/m).find((block) => block.includes("@deepseek-ai/dsh-mcp-client") && /^\s+serverName:\s*mstar\s*$/m.test(block));
  if (rowBlock === undefined) {
    return {
      target: "dsh",
      status: "unavailable",
      location: profileDir,
      ...runtimePrefix,
      errors: withError([`MCP client configuration unavailable for dsh; the composed configuration has no mstar-mcp row (checked via \`dsh ${DSH_DUMP_FLAG}\`).`]),
      notes: [],
    };
  }
  if (/^\s+disabled:\s*true\s*$/m.test(rowBlock)) {
    return {
      target: "dsh",
      status: "unavailable",
      location: profileDir,
      ...runtimePrefix,
      errors: withError(["The mstar-mcp row is composed but disabled in the dsh configuration; enable it to expose the MCP server."]),
      notes: [],
    };
  }
  // The dump proves the row COMPOSES, not that the bridge plugin RESOLVES:
  // app-boot tolerates an optional MCP entry that fails to load, so a row can
  // sit in the tree with the bridge missing. Mirror the loader's anchor order
  // (upstream resolveBundleDir): the owning dsh installation first, then the
  // profile package; Node's ancestor walk inside each anchor covers the
  // parent layers.
  if (!bridgePluginResolves(profileDir)) {
    return {
      target: "dsh",
      status: "mismatch",
      location: profileDir,
      ...runtimePrefix,
      errors: withError(["The mstar-mcp row is composed but @deepseek-ai/dsh-mcp-client does not resolve from the dsh installation or the profile; run `dsh plugin --profile web add @deepseek-ai/dsh-mcp-client`."]),
      notes: [],
    };
  }
  if (runtimeError !== null) {
    return {
      target: "dsh",
      status: "mismatch",
      location: profileDir,
      ...runtimePrefix,
      errors: [runtimeError],
      notes: [],
    };
  }
  return {
    target: "dsh",
    status: "aligned",
    location: profileDir,
    ...runtimePrefix,
    errors: [],
    notes: [`Cordis mcp-client row launches npx @mstar-harness/cli mcp for dsh (server name "mstar"; verified through \`dsh ${DSH_DUMP_FLAG}\`).`],
  };
}

/** Flat V1 MCP rows: top-level `mcp.<server>` keys (the V1 dialect). */
const flatV1Rows = (mcp: Record<string, unknown>): string[] =>
  Object.keys(mcp).filter((key) => key !== "timeout" && key !== "servers");

/** Inspect one target's MCP configuration without starting a process. */
export function diagnoseMcpTarget(
  target: HostTarget,
  configRoot: string,
  runtime: McpRuntime = actualRuntime(),
  options: {
    configFilePath?: string;
    ompPluginConfig?: string;
    expectedCliVersion?: string | null;
    requireNestedV2Shape?: boolean;
    requireFlatV1Shape?: boolean;
    /** Exact, executable recovery commands for the other scope's config file.
     * Direct callers that don't know the current scope get both concrete
     * scope commands spelled out (the in-function defaults below). */
    otherScopeDoctorCommand?: string;
    otherScopeInitCommand?: string;
  } = {},
): McpTargetHealth {
  const otherScopeDoctorCommand = options.otherScopeDoctorCommand
    ?? "mstar doctor --target opencode --opencode-generation v2 --scope global (global file) or mstar doctor --target opencode --opencode-generation v2 --scope project (project file)";
  const otherScopeInitCommand = options.otherScopeInitCommand
    ?? "mstar init --target opencode --opencode-generation v2 --scope global (global file) or mstar init --target opencode --opencode-generation v2 --scope project (project file)";
  const declaredFloor = readDeclaredNodeFloor();
  const runtimeFloor = declaredFloor ?? "undeclared";
  const runtimeError = declaredFloor === null
    ? "The runtime version floor is uncheckable here: no visible manifest declares `engines.node`, so this runtime's Node version was not compared. " +
      "Run doctor from an installed CLI (`npm i -g @mstar-harness/cli`) or from the harness checkout, so the manifest that declares the floor is reachable, then rerun `mstar-harness doctor`."
    : runtime.version === ""
    ? `The \`node\` executable that this host's launch (\`npx\`) resolves could not be verified: ${runtime.unverifiedCause ?? "the probe reported no version"}. Install or select Node.js${runtimeFloor === "undeclared" ? "" : ` >=${runtimeFloor}`} on PATH (https://nodejs.org) - or correct the PATH entry or wrapper the probe hit - then rerun \`mstar-harness doctor\` for this target.`
    : runtimeFloor !== "undeclared" && compareSemver(runtime.version, runtimeFloor) < 0
      ? `Node.js runtime ${runtime.version} is below the required ${runtimeFloor} floor.`
      : null;

  if (target === "dsh") {
    return diagnoseDshMcp(configRoot, runtimeFloor, runtimeError);
  }

  const { configFile: relativeConfig, format } = HOST_MCP_CONFIGS[target];
  const configPath = options.configFilePath ?? path.join(configRoot, relativeConfig);
  const configDisplay = options.configFilePath ?? relativeConfig;
  const bundled = target === "omp" && !options.configFilePath ? options.ompPluginConfig : undefined;

  if (!fs.existsSync(configPath)) {
    if (bundled) return diagnoseMcpTarget(target, configRoot, runtime, { ...options, configFilePath: bundled });
    return {
      target,
      status: "unavailable",
      location: configPath,
      runtimeFloor,
      errors: [
        `MCP configuration not found for ${target}; expected ${configDisplay}.`,
        ...(runtimeError === null ? [] : [runtimeError]),
      ],
      notes: [],
    };
  }

  const content = fs.readFileSync(configPath, "utf8");
  const errors: string[] = [];

  if (format === "mcpServers" || format === "mcp") {
    let parsed: Record<string, unknown> | null;
    let parseFailed = false;
    try {
      parsed = record(JSON.parse(content));
    } catch (error) {
      parseFailed = true;
      parsed = null;
      errors.push(`MCP config ${configDisplay} is not valid JSON: ${error instanceof Error ? error.message : String(error)}.`);
    }
    // `JSON.parse("null")` succeeds but is not a config object — a bare null,
    // array or scalar must read as mismatch, never fall through to aligned.
    if (!parseFailed && parsed === null) errors.push(`MCP config ${configDisplay} is not a JSON object.`);
    if (parsed !== null) {
      const mcpConfig = format === "mcp" ? record(parsed.mcp) : null;
      const nestedServers = mcpConfig === null ? null : record(mcpConfig.servers);
      const serversValueIsLaunchEntry = nestedServers !== null && (
        typeof nestedServers.command === "string"
        || Array.isArray(nestedServers.command)
        || Array.isArray(nestedServers.args)
      );
      const hasNestedV2Shape = target === "opencode"
        && mcpConfig !== null
        && Object.hasOwn(mcpConfig, "servers")
        && !serversValueIsLaunchEntry;
      // The pinned V2 schema allows only `timeout` and `servers` at the `mcp`
      // level: a config mixing nested rows with legacy flat rows is rejected
      // by OpenCode itself, so doctor must never report it aligned.
      const mixedMcpShapes = target === "opencode"
        && hasNestedV2Shape
        && Object.keys(mcpConfig!).some((key) => key !== "timeout" && key !== "servers");
            if (mixedMcpShapes) {
        const flatRows = Object.keys(mcpConfig!).filter((key) => key !== "timeout" && key !== "servers");
        const flatList = flatRows.map((row) => `mcp.${row}`).join(", ");
        errors.push(`MCP config ${configDisplay} mixes legacy flat MCP rows (${flatList}) with the V2 ` + "`mcp.servers`" + ' shape; OpenCode V2 rejects the mixed config. Move the rows into one dialect (or separate the generations across scopes).');
      }
      // A resolved V2 generation must see the nested V2 shape: OpenCode V2
      // decodes the server only from `mcp.servers`, so a legacy flat
      // `mcp.<server>` row can never be healthy under v2 even though the
      // V1-tolerant fallback would read it as aligned.
      const legacyFlatBlocked = options.requireNestedV2Shape === true
        && target === "opencode"
        && !hasNestedV2Shape;
      const servers = legacyFlatBlocked
        ? null
        : format === "mcpServers"
          ? parsed.mcpServers
          : hasNestedV2Shape
            ? mcpConfig!.servers
            : mcpConfig;
      // A resolved V1 generation must see the flat dialect: the V1 host
      // decodes servers only from flat `mcp.<server>` rows, so a nested-only
      // config can never be healthy under v1.
      const nestedOnlyBlocked = options.requireFlatV1Shape === true
        && target === "opencode"
        && hasNestedV2Shape
        && !flatV1Rows(mcpConfig!);
      if (nestedOnlyBlocked) {
        errors.push(`MCP config ${configDisplay} carries only the nested \`mcp.servers\` shape; the OpenCode V1 host reads the server only from flat \`mcp.<server>\` rows. Supported recovery (CLI): run the V1 checks against the other scope's config file, or author the flat row in this file by hand (\`init --opencode-generation v1\` refuses to touch V2-nested configs).`);
      }
      if (legacyFlatBlocked) {
        errors.push(`MCP config ${configDisplay} uses the legacy flat \`mcp.<server>\` shape; OpenCode V2 reads the server only from \`mcp.servers\`. Supported recovery (CLI), executable as printed: run "${otherScopeDoctorCommand}" to validate the other scope's config file, or "${otherScopeInitCommand}" to init there (init refuses to write mixed configs in this file by design).`);
      } else {
        const serverRecord = record(servers);
        if (serverRecord === null) {
          errors.push(`MCP config ${configDisplay} has no valid server entries.`);
        } else {
          const entries = Object.values(serverRecord);
          if (bundled && !Object.hasOwn(serverRecord, "morning-star") && !Object.hasOwn(serverRecord, "mstar")
            && !entries.some((entry) => isNpxMstarLaunch(entry))) {
            return diagnoseMcpTarget(target, configRoot, runtime, { ...options, configFilePath: bundled });
          }
          if (!entries.some((entry) => isNpxMstarLaunch(entry, options.expectedCliVersion))) {
            const spec = options.expectedCliVersion ? `@mstar-harness/cli@${options.expectedCliVersion}` : "@mstar-harness/cli";
            errors.push(`MCP config ${configDisplay} has no mstar server entry launching \`npx -y ${spec} mcp\`. Update the launcher to use this command and restart ${target}.`);
          }
        }
      }
    }
  } else if (format === "toml") {
    if (!codexMstarServerPresent(content)) errors.push(`Codex config ${configDisplay} has no \`[mcp_servers.mstar]\` entry launching \`npx @mstar-harness/cli mcp\`.`);
  }

  if (runtimeError !== null) errors.push(runtimeError);

  return {
    target,
    status: errors.length === 0 ? "aligned" : errors.some((e) => e.includes("not found") || e.includes("unavailable")) ? "unavailable" : "mismatch",
    location: configPath,
    runtimeFloor,
    errors,
    notes: errors.length === 0 ? [`MCP config aligned for ${target}.`] : [],
  };
}

export { resolveDshProfileDir };
