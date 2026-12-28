import {
  DSH_BIN,
  DSH_DUMP_FLAG,
  dshFallbacksSpec,
  DSH_INSTALL_HINT,
  DSH_PROFILE,
  DSH_PROFILE_FLAG,
  dshLoaderName,
  readInstalledPluginVersion,
  fallbacksVersionDrifted,
  isDshAvailable,
  parseDshLoaderEntries,
  resolveDshProfileDir,
} from "@mstar-harness/commands/lazy";
import fs from "node:fs";
import path from "node:path";
import { runCliCommand } from "../exec";
import { fullSkillLevelNote } from "../setup/skill-tiers";
import { readHarnessVersion } from "../utils";
import type { AgentAdapter, InstallInitFlags, McpProfile, Scope } from "../types";
import { mcpLauncherArgs } from "./mcp-config";


// see docs/knowledge/tooling-decisions/dsh-cli-install-surface-orchestration.md
// Read-only discovery, dump parsing, and doctor assembly live in
// `@mstar-harness/commands` host-health. This adapter keeps the subprocess
// boundary and the `plugin add` writes.

/** Subprocess timeouts (ms). The `add` call forwards to pnpm over the
 * network, so it gets a conservative ceiling: a stalled registry must
 * surface as an error instead of hanging the CLI without output. Local
 * probe calls (`--version`, `--dump-config`) are bounded tighter. The add
 * timeout is overridable via `MSTAR_DSH_SUBPROCESS_TIMEOUT_MS` (mirrors the
 * engine's MSTAR_GIT_PROBE_TIMEOUT_MS convention; tests shrink it to
 * exercise the kill path).
 * see docs/knowledge/tooling-decisions/dsh-cli-install-surface-orchestration.md */
const DSH_LOCAL_TIMEOUT_MS = 10_000;
const DSH_ADD_TIMEOUT_MS = 300_000;
const DSH_ADD_TIMEOUT_ENV = "MSTAR_DSH_SUBPROCESS_TIMEOUT_MS";

/** dsh prints its own exact-version exemption command when it refuses a plugin
 * for peer-range incompatibility (`dsh plugin --profile <p> allow-version
 * <spec> --dsh-version <runtime> --accept-risk`). Match that line instead of
 * building it: the recovery we quote must be the one this dsh build printed,
 * and flag/version literals here would go stale with dsh's own surface.
 * see packages/cli/test/dsh-adapter.test.ts */
const DSH_ALLOW_VERSION_RE = /dsh\s+plugin\s+--profile\s+\S+\s+allow-version\s+[^\n]*--accept-risk/;
/** Runtime version echoed from dsh's text (never a literal here): its recovery
 * command carries it, the refusal sentence is the fallback shape.
 * see packages/cli/test/dsh-adapter.test.ts */
const DSH_VERSION_FLAG_RE = /--dsh-version\s+([^\s"'`,]+)/;
const DSH_INCOMPATIBLE_PHRASE_RE = /incompatible with dsh\s+([^\s:,.]+)/i;

function dshMcpRowLines(indent: string, args: string[]): string[] {
  return [
    `${indent}- id: mstar-mcp`,
    `${indent}  name: '@deepseek-ai/dsh-mcp-client'`,
    `${indent}  config:`,
    `${indent}    serverName: mstar`,
    `${indent}    transport: stdio`,
    `${indent}    command: npx`,
    `${indent}    args: ${JSON.stringify(args)}`,
  ];
}

const lineIndent = (line: string): number => /^(\s*)/.exec(line)![1]!.length;

function updateDshMcpRow(block: string[], indent: string, args: string[]): string[] {
  const next = [...block];
  const configIndent = `${indent}  config:`;
  const managed: Record<string, string> = {
    serverName: "mstar",
    transport: "stdio",
    command: "npx",
    args: JSON.stringify(args),
  };
  const configIndex = next.findIndex((line) => {
    if (!line.startsWith(configIndent)) return false;
    const rest = line.slice(configIndent.length).trim();
    return rest === "" || rest === "{}";
  });
  if (configIndex === -1) {
    next.push(
      configIndent,
      `${indent}    serverName: mstar`,
      `${indent}    transport: stdio`,
      `${indent}    command: npx`,
      `${indent}    args: ${JSON.stringify(args)}`,
    );
    return next;
  }
  next[configIndex] = configIndent;
  const configIndentLen = lineIndent(configIndent);
  // see packages/cli/test/dsh-adapter.test.ts
  let configEnd = configIndex + 1;
  for (let scan = configIndex + 1; scan < next.length; scan += 1) {
    const line = next[scan]!;
    if (line.trim() !== "" && lineIndent(line) <= configIndentLen) break;
    if (line.trim() !== "") configEnd = scan + 1;
  }
  const childIndent = next
    .slice(configIndex + 1, configEnd)
    .filter((line) => line.trim() !== "")
    .map(lineIndent)
    .find((length) => length > configIndentLen) ?? indent.length + 4;
  const childPrefix = " ".repeat(childIndent);
  const spans: { key: string; start: number; end: number }[] = [];
  for (let index = configIndex + 1; index < configEnd; index += 1) {
    const match = /^(\s*)([A-Za-z][A-Za-z0-9]*):/.exec(next[index]!);
    if (!match || match[1]!.length !== childIndent || !(match[2]! in managed)) continue;
    let end = index + 1;
    while (end < configEnd) {
      const probe = next[end]!;
      if (probe.trim() !== "") {
        const probeIndent = lineIndent(probe);
        const isBlockSequenceItem = /^\s*-(?:\s|$)/.test(probe);
        if (probeIndent < childIndent || (probeIndent === childIndent && !isBlockSequenceItem)) break;
      }
      end += 1;
    }
    while (end > index + 1 && next[end - 1]!.trim() === "") end -= 1;
    spans.push({ key: match[2]!, start: index, end });
    index = end - 1;
  }
  const found = new Set<string>();
  let insertAt = configEnd;
  for (let index = spans.length - 1; index >= 0; index -= 1) {
    const span = spans[index]!;
    const replacement = found.has(span.key) ? [] : [`${childPrefix}${span.key}: ${managed[span.key]}`];
    found.add(span.key);
    next.splice(span.start, span.end - span.start, ...replacement);
    const delta = replacement.length - (span.end - span.start);
    if (insertAt >= span.end) insertAt += delta;
  }
  for (const [key, value] of Object.entries(managed)) {
    if (found.has(key)) continue;
    next.splice(insertAt, 0, `${childPrefix}${key}: ${value}`);
    insertAt += 1;
  }
  return next;
}

// see docs/adr/implemented/architecture/2026-12-29-core-pure-method-and-cli-first.md
function writeDshMcpRow(profileDir: string, version: string, profile: McpProfile, dryRun: boolean, notes: string[]): void {
  const patchPath = path.join(profileDir, "cordis.patch.yml");
  if (dryRun) {
    notes.push(`Would write MCP config: ${patchPath}`);
    return;
  }
  const args = mcpLauncherArgs(version, profile, ["--trust-caller-session-id"]);
  const existing = fs.existsSync(patchPath) ? fs.readFileSync(patchPath, "utf8") : "";
  const lines = existing.split(/\r?\n/);
  const rowIndex = lines.findIndex((line) => /^(\s*)-\s+id:\s*mstar-mcp\s*$/.test(line));
  fs.mkdirSync(profileDir, { recursive: true });
  if (rowIndex !== -1) {
    const indent = /^(\s*)/.exec(lines[rowIndex]!)![1]!;
    let end = rowIndex + 1;
    for (let scan = rowIndex + 1; scan < lines.length; scan += 1) {
      const line = lines[scan]!;
      if (line.trim() !== "" && lineIndent(line) <= indent.length) break;
      if (line.trim() !== "") end = scan + 1;
    }
    const updated = [
      ...lines.slice(0, rowIndex),
      ...updateDshMcpRow(lines.slice(rowIndex, end), indent, args),
      ...lines.slice(end),
    ].join("\n");
    fs.writeFileSync(patchPath, updated, "utf8");
    notes.push(`Updated MCP config: ${patchPath}`);
    return;
  }
  const row = ["- insert:", ...dshMcpRowLines("    ", args), ""].join("\n");
  fs.writeFileSync(patchPath, existing.trim() === "" ? row : `${existing.trimEnd()}\n${row}`, "utf8");
  notes.push(`Wrote MCP config: ${patchPath}`);
}

function addTimeoutMs(): number {
  const raw = process.env[DSH_ADD_TIMEOUT_ENV];
  if (raw === undefined || raw.trim() === "") return DSH_ADD_TIMEOUT_MS;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : DSH_ADD_TIMEOUT_MS;
}

/** Run dsh with args; dry-run never spawns a subprocess (preview only).
 * `timeoutMs` bounds the child so a hung dsh/pnpm surfaces as an error
 * instead of blocking the CLI forever. `env: process.env` is required —
 * dsh is resolved from PATH (Bun does not inherit the ambient env into
 * execFileSync by default); dropping it breaks dsh discovery.
 * see packages/cli/src/global-cli.ts */
function runDsh(args: string[], dryRun: boolean, timeoutMs: number): string {
  return runCliCommand([DSH_BIN, ...args], { dryRun, timeoutMs, env: process.env });
}

/** Install orchestration for the dsh target. `scope` is accepted for the
 * shared AgentAdapter contract but has no dsh surface: dsh profiles live
 * machine-globally under $DSH_HOME/profiles, so the flow is identical for
 * global and project scopes.
 * see docs/knowledge/tooling-decisions/dsh-cli-install-surface-orchestration.md */
function runInit(scope: Scope, dryRun: boolean, initFlags?: InstallInitFlags) {
  const notes: string[] = [];
  const levelNote = fullSkillLevelNote(initFlags?.level ?? "core");
  if (levelNote !== null) notes.push(levelNote);
  const profileDir = resolveDshProfileDir();
  if (initFlags?.withMcp === true) {
    writeDshMcpRow(
      profileDir,
      initFlags.pluginVersion ?? readHarnessVersion(),
      initFlags.mcpProfile ?? "runtime",
      dryRun,
      notes,
    );
  }

  // Fail-loud when the dsh bin is absent: without it there is nothing an
  // init can complete (deliberate divergence from omp's note-and-continue,
  // whose local repo clone/link side effects still make progress).
  //
  // Dry-run is a pure preview: it never probes installed state, never fails
  // on a missing bin, and always previews the full add list — the output is
  // identical regardless of the machine's install state.
  // see docs/knowledge/tooling-decisions/dsh-cli-install-surface-orchestration.md
  if (!dryRun && !isDshAvailable(() => runDsh(["--version"], false, DSH_LOCAL_TIMEOUT_MS))) {
    throw new Error(`${DSH_BIN} CLI not found on PATH. ${DSH_INSTALL_HINT}`);
  }

  // Probe installed state from the composed loader tree: same binary, same
  // home resolution as `add`, so the probe can never disagree with install.
  // see docs/knowledge/tooling-decisions/dsh-cli-install-surface-orchestration.md
  const installed = new Set<string>();
  const disabledLoaderNames = new Set<string>();
  if (!dryRun) {
    try {
      const entries = parseDshLoaderEntries(
        runDsh([DSH_PROFILE_FLAG, DSH_PROFILE, DSH_DUMP_FLAG], dryRun, DSH_LOCAL_TIMEOUT_MS),
      );
      if (entries === null) {
        notes.push("Warning: could not parse installed plugins from dump (unexpected format); proceeding with add (idempotent).");
      } else {
        for (const entry of entries) {
          installed.add(entry.name);
          if (!entry.enabled) disabledLoaderNames.add(entry.name);
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      notes.push(`Warning: could not probe installed plugins (${message}); proceeding with add (idempotent).`);
    }
  }

  // The mstar row is pinned to the version this run selected: an unpinned add
  // follows dsh's own range, which is what can leave the plugin behind the CLI.
  // see docs/knowledge/tooling-decisions/dsh-cli-install-surface-orchestration.md
  const selectedVersion = initFlags?.pluginVersion ?? readHarnessVersion();
  const mstarSpec = `@mstar-harness/dsh@${selectedVersion}`;
  /** The mstar row's version after this run, or undefined when the run could not
   *  establish one (a skipped row whose manifest is unreadable).
   *  see packages/cli/test/dsh-adapter.test.ts */
  let mstarInstalledVersion: string | undefined;
  const specs = [mstarSpec, dshFallbacksSpec()];
  for (const spec of specs) {
    const isFallbacks = spec === dshFallbacksSpec();
    if (spec === dshFallbacksSpec() && initFlags?.noFallbacks) {
      notes.push(`skipped-by-flag: ${spec} (--no-fallbacks)`);
      continue;
    }
    if (!dryRun && (installed.has(spec) || installed.has(dshLoaderName(spec)))) {
      const disabledRow = disabledLoaderNames.has(spec) || disabledLoaderNames.has(dshLoaderName(spec));
      // The enclosing condition already proved this spec's row is present, so
      // drift is the only reason to fall through to the versioned re-add.
      // see packages/cli/test/dsh-adapter.test.ts
      const installedRow = readInstalledPluginVersion(profileDir, dshLoaderName(spec));
      const needsVersionAlign = !disabledRow &&
        (isFallbacks
          ? fallbacksVersionDrifted(profileDir)
          : installedRow !== null && installedRow !== (initFlags?.pluginVersion ?? readHarnessVersion()));
      if (!needsVersionAlign) {
        // A skipped mstar row keeps whatever version it had: report that one, and
        // say so when it could not be read rather than claiming the selected one.
        // see packages/cli/test/dsh-adapter.test.ts
        if (!isFallbacks) {
          mstarInstalledVersion = installedRow ?? undefined;
          if (installedRow === null) {
            notes.push(`plugin version unconfirmed: ${spec} was skipped and its installed manifest has no readable version`);
          }
        }
        notes.push(`skipped-existing: ${spec} (already installed in profile ${DSH_PROFILE})`);
        continue;
      }
    }
    if (!isFallbacks) mstarInstalledVersion = selectedVersion;
    const addArgs = ["plugin", DSH_PROFILE_FLAG, DSH_PROFILE, "add", spec];
    if (dryRun) {
      notes.push(`Would run: ${DSH_BIN} ${addArgs.join(" ")}`);
      continue;
    }
    try {
      runDsh(addArgs, dryRun, addTimeoutMs());
      notes.push(`installed: ${spec} (${DSH_BIN} ${addArgs.join(" ")})`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const streams = error as { stdout?: unknown; stderr?: unknown };
      // execFileSync folds only stderr into `message`; dsh prints its refusal
      // and the recovery command on either stream, so widen with whatever is
      // not already folded in (keeps dsh's own text verbatim, unduplicated).
      // see packages/cli/test/dsh-adapter.test.ts
      const detail = [
        message,
        typeof streams?.stdout === "string" ? streams.stdout.trim() : "",
        typeof streams?.stderr === "string" ? streams.stderr.trim() : "",
      ]
        .filter((part, index) => index === 0 || (part.length > 0 && !message.includes(part)))
        .join("\n");
      // A peer-range refusal is a different failure from a generic add error:
      // only it carries a recovery the operator can act on. Quote dsh's own
      // printed recovery and runtime version — flag and version literals are
      // never ours to invent, and without dsh's own line we name no recovery.
      // see packages/cli/test/dsh-adapter.test.ts
      const allowance = DSH_ALLOW_VERSION_RE.exec(detail)?.[0];
      if (allowance) {
        const runtime = DSH_VERSION_FLAG_RE.exec(detail)?.[1] ?? DSH_INCOMPATIBLE_PHRASE_RE.exec(detail)?.[1];
        throw new Error(
          `Cannot install ${spec} via ${DSH_BIN}: rejected as incompatible by the installed ${DSH_BIN} runtime${
            runtime ? ` ${runtime}` : ""
          }.\n${detail}\nRecovery: ${allowance}`,
        );
      }
      // dsh's own text arrived on stdout/stderr as often as in the folded
      // message; report the captured detail either way and keep only the
      // recovery line conditional.
      // see packages/cli/test/dsh-adapter.test.ts
      throw new Error(
        `Failed to install ${spec} via ${DSH_BIN}: ${detail}\n` +
          `Recovery: run \`${DSH_BIN} plugin ${DSH_PROFILE_FLAG} ${DSH_PROFILE} add ${spec}\` and read its output, then check host health with \`mstar-harness doctor --target dsh\`.`,
      );
    }
  }

  notes.push(`Profile: ${DSH_PROFILE} at ${profileDir}`);
  notes.push("Verify with: mstar-harness doctor --target dsh");
  notes.push(
    `Alternate manual install: ${DSH_BIN} plugin ${DSH_PROFILE_FLAG} ${DSH_PROFILE} add ${specs.join(
      ` && ${DSH_BIN} plugin ${DSH_PROFILE_FLAG} ${DSH_PROFILE} add `,
    )}`,
  );

  return {
    location: profileDir,
    notes,
    ...(mstarInstalledVersion === undefined ? {} : { pluginVersion: mstarInstalledVersion }),
  };
}

export const dshAdapter: AgentAdapter = {
  target: "dsh",
  installsPlugin: true,
  mode: "install",
  runInstallInit: (scope, dryRun, initFlags) => runInit(scope, dryRun, initFlags),
};
