/**
 * Single source of truth for version-bearing surfaces.
 *
 * Consumed by `scripts/prepare-release.ts` (bump) and
 * `scripts/validate-release-version.ts` (gate). Keep these two tools reading
 * from ONE list so a release can never validate a surface it failed to bump.
 */

export type VersionSurface = {
  label: string;
  path: string;
  /**
   * Dotted locator to the version field inside the JSON document
   * (array indices as numeric segments, e.g. `"plugins.0.version"`).
   * Defaults to `"version"` (root-level) when omitted.
   */
  versionPath?: string;
};

/** Default version locator when a surface omits `versionPath`. */
export const DEFAULT_VERSION_PATH = "version";

/** The host launchers must use their own release, not the registry default. */
export const MCP_LAUNCHERS = [
  ".codex-plugin/mcp.json", ".cursor-plugin/mcp.json", ".devin-plugin/plugin.json",
  ".kimi-plugin/mcp.json", ".kimi-plugin/plugin.json", ".omp-plugin/mcp.json",
  ".qoder-plugin/mcp.json", ".zcode-plugin/mcp.json", "mcp_config.json",
  "step.plugin.json", "packages/omp/mcp.json", "packages/opencode-v2/mcp.json",
  "packages/dsh/bundle/cordis.patch.yml",
];

export function pinMcpLauncher(text: string, version: string): string {
  const spec = /(["'])@mstar-harness\/cli(?:@[^'"]+)?\1(?=\s*,\s*["']mcp["'])/g;
  if (text.match(spec)?.length !== 1) {
    throw new Error("Expected one @mstar-harness/cli package argument before mcp; restore the host launcher and retry.");
  }
  return text.replace(spec, `$1@mstar-harness/cli@${version}$1`);
}

/**
 * Read the version at a dotted locator path (`"a.b.0.c"`; array indices are
 * numeric segments). Returns `undefined` when any segment is missing or the
 * leaf is not a non-empty string. Single definition site shared by the
 * prepare bump and the validate gate.
 */
export function readVersionAt(json: unknown, versionPath: string): string | undefined {
  let node: unknown = json;
  for (const seg of versionPath.split(".")) {
    if (node === null || typeof node !== "object") return undefined;
    node = (node as Record<string, unknown>)[seg];
  }
  return typeof node === "string" && node !== "" ? node : undefined;
}

// --- raw-text locator (bump side of readVersionAt) -------------------------
// These helpers walk raw JSON text that callers have already JSON.parse-
// validated, so structural malformation is impossible by contract; only the
// locator resolution itself can fail (returning -1 / undefined).

function skipWs(text: string, i: number): number {
  while (i < text.length && /\s/.test(text[i])) i++;
  return i;
}

/** Index just past the JSON string literal opening at `i` (`"` required); -1 when unterminated. */
function skipString(text: string, i: number): number {
  i++;
  while (i < text.length) {
    const c = text[i];
    if (c === "\\") {
      i += 2;
      continue;
    }
    if (c === '"') return i + 1;
    i++;
  }
  return -1;
}

/** Index just past the complete JSON value opening at `i`; -1 when malformed. */
function skipValue(text: string, i: number): number {
  const c = text[i];
  if (c === '"') return skipString(text, i);
  if (c !== "{" && c !== "[") {
    const m = /^[^,}\]\s]+/.exec(text.slice(i));
    return m ? i + m[0].length : -1;
  }
  let depth = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      const end = skipString(text, i);
      if (end === -1) return -1;
      i = end;
      continue;
    }
    if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") {
      depth--;
      i++;
      if (depth === 0) return i;
      continue;
    }
    i++;
  }
  return -1;
}

/**
 * Locate the exact string-literal span (`[start, end)`, quotes included) of
 * `versionPath` in raw JSON text — the bump-side counterpart of
 * `readVersionAt`. Structural walk (string- and escape-aware), so a
 * coincidental `"version": "<oldV>"` inside a string value or under an
 * earlier key can never match. Returns `undefined` when any segment is
 * missing, out of range, or the leaf is not a JSON string; callers fail loud.
 */
export function locateVersionSpan(text: string, versionPath: string): [number, number] | undefined {
  let i = skipWs(text, 0);
  const segs = versionPath.split(".");
  for (let s = 0; s < segs.length; s++) {
    const last = s === segs.length - 1;
    if (/^\d+$/.test(segs[s])) {
      // array index segment
      if (text[i] !== "[") return undefined;
      i = skipWs(text, i + 1);
      const want = parseInt(segs[s], 10);
      for (let k = 0; k < want; k++) {
        if (text[i] === "]") return undefined; // fewer elements than the index
        const after = skipValue(text, i);
        if (after === -1) return undefined;
        i = skipWs(text, after);
        if (text[i] !== ",") return undefined;
        i = skipWs(text, i + 1);
      }
      if (text[i] === "]") return undefined; // index out of range
    } else {
      // object key segment
      if (text[i] !== "{") return undefined;
      i = skipWs(text, i + 1);
      for (;;) {
        if (text[i] === "}") return undefined; // key absent
        if (text[i] !== '"') return undefined;
        const keyEnd = skipString(text, i);
        if (keyEnd === -1) return undefined;
        let key: unknown;
        try {
          key = JSON.parse(text.slice(i, keyEnd));
        } catch {
          return undefined;
        }
        i = skipWs(text, keyEnd);
        if (text[i] !== ":") return undefined;
        i = skipWs(text, i + 1);
        if (key === segs[s]) break;
        const after = skipValue(text, i);
        if (after === -1) return undefined;
        i = skipWs(text, after);
        if (text[i] !== ",") return undefined;
        i = skipWs(text, i + 1);
      }
    }
    if (last) {
      if (text[i] !== '"') return undefined; // leaf must be a JSON string
      const end = skipString(text, i);
      if (end === -1) return undefined;
      return [i, end];
    }
    // more segments remain: the value must be a container to descend into
    if (text[i] !== "{" && text[i] !== "[") return undefined;
  }
  return undefined;
}

/** True iff the lockfile text carries a `"workspaces"` key (even an empty one). */
export function lockfileHasWorkspacesSection(lockText: string): boolean {
  return lockText.includes('"workspaces"');
}

/**
 * Workspace entries recorded in a bun lockfile: one `{ path, version }` per
 * `"workspaces"` member that carries a `version` (the root `""` entry does not).
 * A small structural scan keeps this free of a JSONC parser; a lockfile without
 * a `workspaces` section yields an empty list, so callers state a skip, never a pass.
 */
export function workspaceVersionsFromLockfile(lockText: string): { path: string; version: string }[] {
  const key = lockText.indexOf('"workspaces"');
  if (key === -1) return [];
  const open = lockText.indexOf("{", key);
  if (open === -1) return [];
  const end = matchBrace(lockText, open);
  if (end === -1) return [];

  const entries: { path: string; version: string }[] = [];
  const member = /"([^"]*)"\s*:\s*\{/g;
  member.lastIndex = open + 1;
  for (let m = member.exec(lockText); m && m.index < end; m = member.exec(lockText)) {
    const bodyStart = m.index + m[0].length - 1;
    const bodyEnd = matchBrace(lockText, bodyStart);
    if (bodyEnd === -1) break;
    const version = /"version"\s*:\s*"([^"]*)"/.exec(lockText.slice(bodyStart, bodyEnd))?.[1];
    if (m[1] !== "" && version !== undefined) entries.push({ path: m[1], version });
    member.lastIndex = bodyEnd + 1;
  }
  return entries;
}

/** Index of the `}` closing the `{` at `open`, or -1 when unbalanced. */
function matchBrace(text: string, open: number): number {
  let depth = 0;
  let inString = false;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === "\\") i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return i;
  }
  return -1;
}

/** Every manifest/package.json that must carry the harness release version. */
export const VERSION_SURFACES: readonly VersionSurface[] = [
  { label: "monorepo root", path: "package.json" },
  { label: "@mstar-harness/cli", path: "packages/cli/package.json" },
  { label: "@mstar-harness/engine", path: "packages/engine/package.json" },
  { label: "@mstar-harness/commands", path: "packages/commands/package.json" },
  { label: "@mstar-harness/ui", path: "packages/ui/package.json" },
  { label: "@mstar-harness/opencode-v2", path: "packages/opencode-v2/package.json" },
  { label: "@mstar-harness/dsh", path: "packages/dsh/package.json" },
  { label: "@mstar-harness/omp", path: "packages/omp/package.json" },
  { label: "Cursor plugin", path: ".cursor-plugin/plugin.json" },
  { label: "Codex plugin", path: ".codex-plugin/plugin.json" },
  { label: "Kimi plugin", path: ".kimi-plugin/plugin.json" },
  { label: "Devin plugin", path: ".devin-plugin/plugin.json" },
  { label: "ZCode plugin", path: ".zcode-plugin/plugin.json" },
  { label: "omp plugin", path: ".omp-plugin/plugin.json" },
  { label: "Claude plugin", path: ".claude-plugin/plugin.json" },
  { label: "Antigravity plugin", path: ".antigravity-plugin/plugin.json" },
  { label: "Qoder plugin", path: ".qoder-plugin/plugin.json" },
  { label: "StepCode plugin", path: "step.plugin.json" },
  { label: "Agent Plugins manifest", path: "plugin.json" },
  { label: "Claude marketplace manifest", path: ".claude-plugin/marketplace.json", versionPath: "plugins.0.version" },
  { label: "ZCode marketplace manifest", path: "marketplace.json", versionPath: "plugins.0.version" },
  { label: "StepCode marketplace manifest", path: ".step-plugin/marketplace.json", versionPath: "plugins.0.version" },
] as const;

/**
 * Changelogs that receive a new release section.
 */
export type ChangelogTarget = {
  path: string;
  lang: "en" | "cn";
  pkg: "root" | "cli" | "opencode-v2" | "engine" | "commands" | "dsh" | "omp";
};

export const CHANGELOGS: readonly ChangelogTarget[] = [
  { path: "CHANGELOG.md", lang: "en", pkg: "root" },
  { path: "CHANGELOG_CN.md", lang: "cn", pkg: "root" },
  { path: "packages/cli/CHANGELOG.md", lang: "en", pkg: "cli" },
  { path: "packages/opencode-v2/CHANGELOG.md", lang: "en", pkg: "opencode-v2" },
  { path: "packages/engine/CHANGELOG.md", lang: "en", pkg: "engine" },
  { path: "packages/commands/CHANGELOG.md", lang: "en", pkg: "commands" },
  { path: "packages/dsh/CHANGELOG.md", lang: "en", pkg: "dsh" },
  { path: "packages/omp/CHANGELOG.md", lang: "en", pkg: "omp" },
] as const;

/** One package dependency section that must track the release version as `^X.Y.Z`. */
export type EngineRangeSurface = {
  label: string;
  path: string;
  section: "dependencies" | "peerDependencies";
  name: string;
};

/**
 * Dependency records carrying `@mstar-harness/engine` as a registry-resolvable
 * range: the root manifest's hosted runtime dependency and the published dsh
 * plugin's peer dependency. `@mstar-harness/commands` is internal (workspace
 * devDependency, inlined into the CLI bundle), so it stays a `workspace:*`
 * build link, and other devDependencies remain build-time workspace links too.
 */
export const ENGINE_RANGE_SURFACES: readonly EngineRangeSurface[] = [
  { label: "root", path: "package.json", section: "dependencies", name: "@mstar-harness/engine" },
  { label: "@mstar-harness/dsh", path: "packages/dsh/package.json", section: "peerDependencies", name: "@mstar-harness/engine" },
] as const;

/** Root runtime dependencies that track the release version. */
export const ROOT_VERSIONED_DEPENDENCIES: readonly string[] = ENGINE_RANGE_SURFACES
  .filter((surface) => surface.path === "package.json")
  .map((surface) => surface.name);

/**
 * Workspaces a release bumps, as lockfile workspace keys: one per `packages/*`
 * version surface. Private workspaces outside the surface list (`packages/judgment`
 * stays at `0.0.0`) are deliberately excluded — they are never bumped, so their
 * recorded version is not drift.
 */
export const RELEASED_WORKSPACES: readonly string[] = VERSION_SURFACES.filter(
  (s) => s.path.startsWith("packages/") && s.path.endsWith("/package.json") && !s.versionPath,
).map((s) => s.path.slice(0, -"/package.json".length));

/**
 * Root workspace dependency ranges recorded in a bun lockfile, read from the `""`
 * workspace entry only. Returns `[]` when the section or that entry is absent.
 */
export function rootRangesFromLockfile(lockText: string): Record<string, string> {
  const key = lockText.indexOf('"workspaces"');
  if (key === -1) return {};
  const open = lockText.indexOf("{", key);
  if (open === -1) return {};
  const end = matchBrace(lockText, open);
  if (end === -1) return {};
  const root = /"":\s*\{/.exec(lockText.slice(open, end));
  if (!root) return {};
  const rootStart = open + root.index + root[0].length - 1;
  const rootEnd = matchBrace(lockText, rootStart);
  if (rootEnd === -1) return {};
  const depsStart = lockText.indexOf('"dependencies"', rootStart);
  if (depsStart === -1 || depsStart > rootEnd) return {};
  const depsOpen = lockText.indexOf("{", depsStart);
  if (depsOpen === -1) return {};
  const depsEnd = matchBrace(lockText, depsOpen);
  if (depsEnd === -1) return {};

  const ranges: Record<string, string> = {};
  const pair = /"([^"]+)"\s*:\s*"([^"]*)"/g;
  pair.lastIndex = depsOpen + 1;
  for (let m = pair.exec(lockText); m && m.index < depsEnd; m = pair.exec(lockText)) {
    ranges[m[1]] = m[2];
  }
  return ranges;
}

/**
 * Root range drift for the shipped runtime dependencies: every requested name whose
 * recorded range differs from `specs`, with a missing recording reported as such.
 */
export function lockfileRootRangeDrift(
  lockText: string,
  specs: Record<string, string>,
): { name: string; expected: string; recorded: string }[] {
  const ranges = rootRangesFromLockfile(lockText);
  return Object.entries(specs)
    .filter(([name, expected]) => ranges[name] !== expected)
    .map(([name, expected]) => ({ name, expected, recorded: ranges[name] ?? "<missing>" }));
}

/**
 * Lockfile drift against `version` for the workspaces this release bumps: empty
 * means every one is recorded at `version`; otherwise each offending path with the
 * version the lockfile records (`undefined` = the workspace is not in the lockfile).
 */
export function lockfileWorkspaceDrift(lockText: string, version: string): { path: string; recorded?: string }[] {
  const recorded = new Map(workspaceVersionsFromLockfile(lockText).map((e) => [e.path, e.version]));
  return RELEASED_WORKSPACES.filter((path) => recorded.get(path) !== version).map((path) => ({
    path,
    recorded: recorded.get(path),
  }));
}


/** Operator-facing lockfile verdict for the tag gate; `lines` are already formatted. */
export type LockfileReleaseGate = {
  status: "ok" | "skipped" | "drift";
  lines: string[];
  recovery?: string;
};

/**
 * Decide whether a release tag's lockfile records what it promises. `lockText` is
 * `undefined` when the checkout has no `bun.lock`; a lockfile without a workspaces
 * section is a stated skip (not every checkout is bun-managed), but a section that
 * exists with nothing readable is drift — the gate must never pass unproven facts.
 */
export function lockfileReleaseGate(lockText: string | undefined, version: string, tag: string): LockfileReleaseGate {
  const recovery =
    "Recovery: run `bun install --lockfile-only --force` in the repo root; if that still lags, upgrade bun (oven-sh/bun#41302) and re-run `bun install --lockfile-only`, then commit bun.lock.";
  if (lockText === undefined) return { status: "skipped", lines: ["OK lockfile: none (skipped)"] };
  if (!lockfileHasWorkspacesSection(lockText)) {
    return { status: "skipped", lines: ["OK lockfile: bun.lock has no workspaces section (skipped)"] };
  }
  if (workspaceVersionsFromLockfile(lockText).length === 0) {
    return {
      status: "drift",
      lines: [
        "MISMATCH bun.lock workspace entries: bun.lock has a workspaces section with no readable versioned entries; cannot prove the release alignment",
      ],
      recovery,
    };
  }

  const lines = [
    ...lockfileWorkspaceDrift(lockText, version).map(
      (d) => `MISMATCH bun.lock workspace version (${d.path}): tag ${tag} => ${version}, lockfile has ${d.recorded ?? "<missing>"}`,
    ),
    ...lockfileRootRangeDrift(
      lockText,
      Object.fromEntries(ROOT_VERSIONED_DEPENDENCIES.map((name) => [name, `^${version}`])),
    ).map((d) => `MISMATCH bun.lock root range (${d.name}): expected ${d.expected}, lockfile has ${d.recorded}`),
  ];
  if (lines.length > 0) return { status: "drift", lines, recovery };

  const proven = ROOT_VERSIONED_DEPENDENCIES.map((name) => `${name} ${`^${version}`}`).join(", ");
  return {
    status: "ok",
    lines: [`OK lockfile: bun.lock (${RELEASED_WORKSPACES.length} released workspaces at ${version}, root ranges ${proven})`],
  };
}

/**
 * Release version regex — `X.Y.Z` with an optional semver prerelease suffix
 * (`-alpha.1`). Anchored; no `+build` metadata support (not needed for
 * releases). Shared by prepare (version gate) and validate (tag gate).
 *
 * Prerelease identifiers follow semver 2.0.0 §9: dot-separated, each either
 * a numeric identifier without leading zeros (`0` or `[1-9]\d*`) or an
 * alphanumeric identifier containing at least one non-digit. Empty
 * identifiers (`alpha..1`), leading-zero numerics (`alpha.01`), and
 * identifiers starting with `.` (`-.alpha`) are rejected.
 */
export const RELEASE_VERSION_RE =
  /^\d+\.\d+\.\d+(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?$/;

/** True iff the version carries a prerelease suffix (contains `-`). */
export function isPrereleaseVersion(v: string): boolean {
  return v.includes("-");
}

export function compareSemver(a: string, b: string): number {
  const [coreA, preA] = splitVersion(a);
  const [coreB, preB] = splitVersion(b);
  const coreDiff = compareCore(coreA, coreB);
  if (coreDiff !== 0) return coreDiff;
  return comparePrerelease(preA, preB);
}

/** Split `X.Y.Z[-pre]` into its core and optional prerelease parts. */
function splitVersion(v: string): [string, string | undefined] {
  const dash = v.indexOf("-");
  if (dash === -1) return [v, undefined];
  return [v.slice(0, dash), v.slice(dash + 1)];
}

function compareCore(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * Semver 2.0.0 §11 prerelease precedence: identifiers compared left-to-right,
 * numeric numerically, alphanumeric ASCII-lexically, numeric < alphanumeric,
 * shorter identifier list < longer with the same prefix. A version without a
 * prerelease outranks any prerelease of the same core.
 */
function comparePrerelease(a: string | undefined, b: string | undefined): number {
  if (a === undefined && b === undefined) return 0;
  if (a === undefined) return 1;
  if (b === undefined) return -1;
  const ia = a.split(".");
  const ib = b.split(".");
  const n = Math.min(ia.length, ib.length);
  for (let i = 0; i < n; i++) {
    const d = compareIdentifier(ia[i], ib[i]);
    if (d !== 0) return d;
  }
  return ia.length - ib.length;
}

function compareIdentifier(a: string, b: string): number {
  const aNum = /^\d+$/.test(a);
  const bNum = /^\d+$/.test(b);
  if (aNum && bNum) {
    const na = BigInt(a);
    const nb = BigInt(b);
    return na < nb ? -1 : na > nb ? 1 : 0;
  }
  if (aNum) return -1; // numeric identifiers sort before alphanumeric
  if (bNum) return 1;
  return a < b ? -1 : a > b ? 1 : 0; // ASCII lexicographic
}

// Release note: v2.0.0 first release attempt failed at install (engine runtime-dep 404);
// engine is now a build-time devDependency (consumers bundle it) — see git history.

// Trusted publishing for @mstar-harness/engine configured 2026-08-08 (registry API).
