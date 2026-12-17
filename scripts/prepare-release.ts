#!/usr/bin/env bun
/**
 * Assemble changelog fragments and bump every release surface; see scripts/release-surfaces.ts.
 *
 * Usage:
 *   bun run release:prepare                 # auto patch bump (1.8.6 -> 1.8.7)
 *   bun run release:prepare -- 1.9.0         # explicit version
 *   bun run release:prepare -- --minor       # auto minor bump
 *
 * What it does:
 *   1. Resolves the next version (explicit arg or auto bump from root package.json).
 *   2. Refuses a version the registry already publishes for a release surface
 *      (bounded probe; an unreachable registry is a stated skip, never a silent pass).
 *   3. Reads `.changes/unreleased/*.md` fragments and groups them by changelog + category.
 *   4. Inserts a new `## [<version>] - <date>` section into each changelog
 *      (under `## [Unreleased]`), auto-appending a Version-alignment block.
 *   5. Bumps all version surfaces (including the portable Agent Plugins manifest and all current marketplace manifests).
 *   6. Moves consumed fragments to `.changes/archive/<version>/`.
 *   7. Rewrites `bun.lock` so the workspace versions it records match the bumped manifests.
 *
 * Fragment format (`.changes/unreleased/<slug>.md`):
 *   ---
 *   category: Changed        # optional; one of Breaking | Added | Changed | Fixed | Removed | Security
 *   packages: root           # optional; comma list of root | cli | opencode-v2 | engine | commands | dsh | omp
 *   ---
 *   - English bullet.
 *   - Another English bullet.
 *
 *   <!-- CN -->
 *   - 中文要点。
 *
 * This script only edits the working tree. Commit + PR is the caller's job
 * (the `release-prep` workflow commits and opens the `release vX.Y.Z` PR).
 */
import { existsSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { buildZcodeHooks } from "./build-zcode-hooks.ts";
import {
  CHANGELOGS,
  DEFAULT_VERSION_PATH,
  ENGINE_RANGE_SURFACES,
  type EngineRangeSurface,
  RELEASE_VERSION_RE,
  RELEASED_WORKSPACES,
  ROOT_VERSIONED_DEPENDENCIES,
  VERSION_SURFACES,
  MCP_LAUNCHERS,
  pinMcpLauncher,
  compareSemver,
  isPrereleaseVersion,
  locateVersionSpan,
  lockfileRootRangeDrift,
  lockfileWorkspaceDrift,
  readVersionAt,
} from "./release-surfaces.ts";

type Fragment = {
  file: string;
  category?: string;
  packages: string[];
  en: string;
  cn: string;
};

const CHANGES_DIR = ".changes";
const UNRELEASED_DIR = `${CHANGES_DIR}/unreleased`;
const ARCHIVE_DIR = `${CHANGES_DIR}/archive`;

// Valid `packages:` tokens for changelog fragments (.changes/README.md).
const FRAGMENT_PACKAGES = [
  "root",
  "cli",
  "opencode-v2",
  "engine",
  "commands",
  "dsh",
  "omp",
];

/** Changelog kind sections, in render order. A fragment may name one of these. */
export const CATEGORY_ORDER = ["Breaking", "Added", "Changed", "Fixed", "Removed", "Security"] as const;
const DEFAULT_CATEGORY = "Changed";

const REGISTRY_URL = "https://registry.npmjs.org";
/** Bound on the whole published-version probe; a hung registry must never stall prepare. */
export const REGISTRY_TIMEOUT_MS = 10_000;
/** Bound on the lockfile sync spawn; a stalled `bun install` must never stall prepare either. */
export const LOCKFILE_SYNC_TIMEOUT_MS = 60_000;

/** Registry read, status only — injected by tests so the check is offline and deterministic. */
export type RegistryFetch = (url: string, init: { signal: AbortSignal }) => Promise<{ status: number }>;

/**
 * Published-version decision for the version selected in `prepare`. Every
 * status carries the operator-facing line the caller prints, so a refusal and
 * a degraded check are always visible in the output.
 */
export type VersionCollision =
  | { status: "free"; message: string }
  | { status: "published"; pkg: string; message: string }
  | { status: "skipped"; message: string };

function parseArgs(argv: string[]): { version?: string; bump: "patch" | "minor" } {
  const rest = argv.slice(2).filter((a) => a !== "--");
  let version: string | undefined;
  let bump: "patch" | "minor" = "patch";
  for (const a of rest) {
    if (/^\d+\.\d+\.\d+/.test(a)) version = a;
    else if (a === "--minor") bump = "minor";
    else if (a === "--patch") bump = "patch";
    else throw new Error(`Unknown argument: ${a}`);
  }
  return { version, bump };
}

/**
 * Auto-bump the next version from a current version. A current version
 * carrying a prerelease suffix graduates instead of bumping: `patch`/default
 * returns the same-core stable (`3.6.0-alpha.1` -> `3.6.0`), `minor` returns
 * the next minor stable (`3.7.0`). Stable inputs bump as before. Exported for
 * tests.
 */
export function bumpVersion(v: string, kind: "patch" | "minor"): string {
  const [maj, min, pat] = v.split(".").map((n) => parseInt(n, 10));
  if (isPrereleaseVersion(v)) {
    if (kind === "minor") return `${maj}.${min + 1}.0`;
    return `${maj}.${min}.${pat}`;
  }
  if (kind === "minor") return `${maj}.${min + 1}.0`;
  return `${maj}.${min}.${pat + 1}`;
}

async function readCurrentVersion(): Promise<string> {
  const pkg = (await Bun.file("package.json").json()) as { version: string };
  if (!pkg.version) throw new Error("package.json has no version");
  return pkg.version;
}

/** Published npm names of the release surfaces, read from the same
 * `VERSION_SURFACES` list `release:validate` checks (the private root and the
 * non-npm plugin manifests contribute no name). `surfaces` is injected by tests
 * so the private/non-npm exclusion is proven against controlled manifests
 * without pinning the production inventory. */
export async function publishedPackageNames(
  surfaces: readonly { path: string }[] = VERSION_SURFACES,
): Promise<string[]> {
  const names: string[] = [];
  for (const surface of surfaces) {
    if (!/^packages\/[^/]+\/package\.json$/.test(surface.path)) continue;
    const pkg = (await Bun.file(surface.path).json()) as { name?: string; private?: boolean };
    if (pkg.name && !pkg.private) names.push(pkg.name);
  }
  return names;
}

/**
 * Compare the version selected in `prepare` with what the registry already
 * publishes — a version-equal release is only detectable here, not in the
 * offline tag gate. Any already-published surface refuses (npm rejects a
 * duplicate version) and names the recovery — a 200 is decisive even when
 * another surface could not be read; an unreadable registry returns a stated
 * skip instead of passing silently. The read is bounded, so a hung registry
 * degrades to that skip rather than stalling the release. Exported for tests,
 * which inject `registryFetch`.
 */
export async function checkVersionCollision(
  version: string,
  packages: readonly string[],
  registryFetch: RegistryFetch = fetch,
  timeoutMs: number = REGISTRY_TIMEOUT_MS,
): Promise<VersionCollision> {
  // One signal bounds the whole probe (reads run together), so a hung registry
  // cannot make prepare wait a full timeout per surface.
  const signal = AbortSignal.timeout(timeoutMs);
  const probes = await Promise.all(
    packages.map(async (pkg) => {
      try {
        const { status } = await registryFetch(`${REGISTRY_URL}/${encodeURIComponent(pkg)}/${version}`, { signal });
        if (status === 200) return { pkg, kind: "published" as const };
        // 404 is the only "not published" answer; anything else is unreadable.
        if (status === 404) return { pkg, kind: "absent" as const };
        return { pkg, kind: "error" as const, reason: `HTTP ${status}` };
      } catch (err) {
        return { pkg, kind: "error" as const, reason: err instanceof Error ? err.message : String(err) };
      }
    }),
  );

  // A published surface is decisive even if another read failed.
  const published = probes.find((probe) => probe.kind === "published");
  if (published) {
    return {
      status: "published",
      pkg: published.pkg,
      message: `Version ${version} is already published for ${published.pkg}, and npm rejects a duplicate version. Choose a different version and re-run: bun run release:prepare -- ${bumpVersion(version, "patch")}.`,
    };
  }
  const failures = probes.flatMap((probe) => (probe.kind === "error" ? [`${probe.pkg}: ${probe.reason}`] : []));
  if (failures.length) {
    return {
      status: "skipped",
      message: `Published-version check SKIPPED (${failures.join("; ")}) — ${version} was NOT verified as unpublished. Confirm it is unpublished before merging the release PR.`,
    };
  }
  return { status: "free", message: `Published-version check: ${version} is unpublished for all ${packages.length} release packages.` };
}

function parseFrontmatter(text: string): { fm: Record<string, string>; body: string } {
  const fm: Record<string, string> = {};
  if (!text.startsWith("---")) return { fm, body: text };
  const end = text.indexOf("\n---", 3);
  if (end === -1) return { fm, body: text };
  const fmText = text.slice(3, end);
  const body = text.slice(end + 4).replace(/^\n/, "");
  for (const line of fmText.split("\n")) {
    const m = line.match(/^([A-Za-z0-9 _-]+):\s*(.*)$/);
    if (m) fm[m[1].trim()] = m[2].trim();
  }
  return { fm, body };
}

export function parseFragment(file: string, text: string): Fragment {
  const { fm, body } = parseFrontmatter(text);
  const cnMarker = body.indexOf("\n<!-- CN -->");
  const strip = (s: string) => s.replace(/^\n+/, "").replace(/\n+$/, "");
  const en = cnMarker === -1 ? body : body.slice(0, cnMarker);
  const cn = cnMarker === -1 ? "" : body.slice(cnMarker + "\n<!-- CN -->".length);
  const packages = (fm.packages ?? "root")
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  return {
    file,
    category: fm.category?.trim() || undefined,
    packages: packages.length ? packages : ["root"],
    en: strip(en),
    cn: strip(cn),
  };
}

/**
 * Validate normalized fragment `packages:` tokens against the release-surface
 * enum (root | cli | opencode | engine | dsh — .changes/README.md). Returns
 * every error string (collect-all, not first-error); an empty list validates
 * clean (callers keep the existing ["root"] default). Exported for tests.
 */
export function validateFragmentPackages(packages: string[], file: string): string[] {
  const errors: string[] = [];
  for (const tok of packages) {
    if (!FRAGMENT_PACKAGES.includes(tok)) {
      errors.push(`${file}: unknown packages token "${tok}" (expected one of ${FRAGMENT_PACKAGES.join("|")})`);
    }
  }
  return errors;
}

/** Validate an explicit fragment `category:` against the kind sections. An omitted category is valid (defaults to Changed). */
export function validateFragmentCategory(category: string | undefined, file: string): string[] {
  if (category === undefined) return [];
  if (!(CATEGORY_ORDER as readonly string[]).includes(category)) {
    return [`${file}: unknown category "${category}" (expected one of ${CATEGORY_ORDER.join("|")})`];
  }
  return [];
}

async function readFragments(): Promise<Fragment[]> {
  if (!existsSync(UNRELEASED_DIR)) return [];
  const files = readdirSync(UNRELEASED_DIR)
    .filter((f) => f.endsWith(".md"))
    .sort();
  const out: Fragment[] = [];
  const errors: string[] = [];
  for (const f of files) {
    const frag = parseFragment(f, await Bun.file(`${UNRELEASED_DIR}/${f}`).text());
    errors.push(...validateFragmentPackages(frag.packages, f));
    errors.push(...validateFragmentCategory(frag.category, f));
    out.push(frag);
  }
  if (errors.length) {
    // Fail loud: an unknown packages token matches no changelog target, so
    // buildSectionBody's filter would silently drop the fragment from every
    // changelog. Hard-stop before any changelog mutation or fragment archival.
    for (const e of errors) console.error(e);
    process.exit(1);
  }
  return out;
}

/** Build the markdown body for one changelog target, between the version header and the next section. */
export function buildSectionBody(target: (typeof CHANGELOGS)[number], frags: Fragment[], version: string): string {
  const relevant = frags.filter((f) => f.packages.includes(target.pkg));

  // invariant: groups render in CATEGORY_ORDER rank, Breaking first.
  const groups: { category: string; bullets: string[] }[] = [];
  for (const f of relevant) {
    const cat = f.category ?? DEFAULT_CATEGORY;
    let g = groups.find((x) => x.category === cat);
    if (!g) {
      g = { category: cat, bullets: [] };
      groups.push(g);
    }
    const body = target.lang === "cn" ? f.cn || f.en : f.en;
    for (const line of body.split("\n")) {
      const t = line.trimEnd();
      if (t.trim()) g.bullets.push(t);
    }
  }
  const rank = (category: string) => (CATEGORY_ORDER as readonly string[]).indexOf(category);
  groups.sort((a, b) => rank(a.category) - rank(b.category));

  const lines: string[] = [];
  if (target.pkg === "root") {
    for (const g of groups) {
      lines.push(`### ${g.category}`, "", ...g.bullets, "");
    }
    if (target.lang === "cn") {
      lines.push(
        "### 版本对齐",
        "",
        `- 提升 monorepo 根、\`@mstar-harness/opencode-v2\`、\`@mstar-harness/cli\`、\`@mstar-harness/engine\`、\`@mstar-harness/dsh\`、Cursor/Codex/Kimi/ZCode/omp/Claude/StepCode 插件清单、便携式 Agent Plugins 清单及三份 marketplace 清单：**→ ${version}**。`,
        "",
      );
    } else {
      lines.push(
        "### Version alignment",
        "",
        `- Bump monorepo root, \`@mstar-harness/opencode-v2\`, \`@mstar-harness/cli\`, \`@mstar-harness/engine\`, \`@mstar-harness/dsh\`, Cursor/Codex/Kimi/ZCode/omp/Claude/StepCode plugin manifests, the portable Agent Plugins manifest, and all three marketplace manifests: **→ ${version}**`,
        "",
      );
    }
  } else {
    for (const g of groups) {
      lines.push(`### ${g.category}`, "", ...g.bullets, "");
    }
    lines.push(`- Version alignment with harness **${version}**.`, "", `See root [CHANGELOG.md](../../CHANGELOG.md) **${version}**.`, "");
  }
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

function insertSection(changelog: string, version: string, date: string, body: string): string {
  const header = `## [${version}] - ${date}`;
  const unreleased = changelog.indexOf("## [Unreleased]");
  if (unreleased === -1) {
    const newSection = `\n${header}\n\n${body}\n`;
    return changelog.replace(/^(# .+\n(?:.*\n)*?\n)/, `$1${newSection}`);
  }
  const afterLine = changelog.indexOf("\n", unreleased) + 1;
  const tail = changelog.slice(afterLine).replace(/^\n/, "");
  return `${changelog.slice(0, afterLine)}\n${header}\n\n${body}\n\n${tail}`;
}

/**
 * Bump one surface's version, honoring its locator path. The parsed-value
 * check confirms the version lives at the declared `versionPath`; the
 * replacement is then spliced at the exact located span in the raw text
 * (`locateVersionSpan` — structural walk), so a coincidental earlier
 * version-looking string can never be rewritten. Unresolvable locators and
 * value drift fail loud naming the path; `release:validate` re-reads the
 * same locator, closing the bump/read loop. Exported for tests.
 */
export async function bumpJsonVersion(
  path: string,
  oldV: string,
  newV: string,
  versionPath: string = DEFAULT_VERSION_PATH,
): Promise<void> {
  const text = await Bun.file(path).text();
  const located = readVersionAt(JSON.parse(text), versionPath);
  if (located !== oldV) {
    throw new Error(`${path}: version at "${versionPath}" is ${located ?? "<missing>"}, expected "${oldV}"`);
  }
  const span = locateVersionSpan(text, versionPath);
  if (!span) throw new Error(`${path}: could not locate "${versionPath}" in file text`);
  await Bun.write(path, text.slice(0, span[0]) + JSON.stringify(newV) + text.slice(span[1]));
}

/**
 * Rewrite root runtime dependency specs for workspace packages published with
 * this release (the shared `ROOT_VERSIONED_DEPENDENCIES` list): each shipped range
 * must stay resolvable outside the workspace.
 */
export function syncDependencySectionSpec(
  text: string,
  path: string,
  section: EngineRangeSurface["section"],
  name: string,
  spec: string,
): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`("${section}"\\s*:\\s*\\{[^{}]*?"${escaped}"\\s*:\\s*")[^"]*(")`);
  if (!re.test(text)) throw new Error(`${path}: could not find ${section}["${name}"]`);
  return text.replace(re, `$1${spec}$2`);
}

export function syncRootDependencySpecs(text: string, version: string): string {
  let synced = text;
  for (const name of ROOT_VERSIONED_DEPENDENCIES) {
    synced = syncDependencySectionSpec(synced, "package.json", "dependencies", name, `^${version}`);
  }
  return synced;
}

/**
 * Outcome of one lockfile sync; each status carries the operator-facing line the
 * caller prints, so a skip is never mistaken for a normal prepare step.
 */
export type LockfileSync =
  | { status: "synced"; message: string }
  | { status: "skipped"; message: string };

/** Result of the bounded spawn; injected by tests so the sync is offline and deterministic. */
export type LockfileRunner = (cwd: string) => {
  exitCode: number | null;
  signalCode: string | null;
  stdout: string;
  stderr: string;
};

const defaultLockfileRunner: LockfileRunner = (cwd) => {
  const proc = Bun.spawnSync([process.execPath, "install", "--lockfile-only", "--ignore-scripts"], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
    timeout: LOCKFILE_SYNC_TIMEOUT_MS,
  });
  return {
    exitCode: proc.exitCode,
    signalCode: proc.signalCode ?? null,
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
  };
};

/**
 * Rewrite the lockfile facts the version bump changed (workspace versions and
 * the root workspace's dependency ranges), then prove it moved. Bun owns its
 * lockfile format, so the rewrite is delegated to `bun install --lockfile-only`
 * instead of hand-edited.
 */
export async function syncLockfile(
  version: string,
  cwd: string = process.cwd(),
  run: LockfileRunner = defaultLockfileRunner,
): Promise<LockfileSync> {
  const lockPath = join(cwd, "bun.lock");
  if (!existsSync(lockPath)) {
    return {
      status: "skipped",
      message: `lockfile: none in ${cwd} (skipped — nothing to sync, not a bun-managed checkout)`,
    };
  }
  const result = run(cwd);
  if (result.exitCode !== 0) {
    // A killed child reports `exitCode: null`; only the SIGTERM we configured is a timeout.
    const detail =
      result.exitCode !== null
        ? ""
        : result.signalCode === "SIGTERM"
          ? ` (timed out after ${LOCKFILE_SYNC_TIMEOUT_MS}ms)`
          : ` (did not exit normally: ${result.signalCode ?? "unknown signal"})`;
    throw new Error(
      `bun install --lockfile-only failed${detail}:\n${result.stdout}${result.stderr}\nFix the cause, then run \`bun install --lockfile-only\` in the repo root and commit bun.lock.`,
    );
  }
  // A zero exit is not proof of a rewrite: bun 1.4.0 skips workspace metadata when
  // only versions moved (oven-sh/bun#18906), so both mirrored facts are checked.
  const lockText = await Bun.file(lockPath).text();
  const workspaces = lockfileWorkspaceDrift(lockText, version);
  const ranges = lockfileRootRangeDrift(
    lockText,
    Object.fromEntries(ROOT_VERSIONED_DEPENDENCIES.map((name) => [name, `^${version}`])),
  );
  if (workspaces.length > 0 || ranges.length > 0) {
    const stale = [
      ...workspaces.map((d) => `${d.path} version ${d.recorded ?? "<missing>"}`),
      ...ranges.map((d) => `${d.name} range ${d.recorded} (expected ${d.expected})`),
    ].join(", ");
    throw new Error(
      `bun.lock still records ${stale}: bun declined to rewrite it (see oven-sh/bun#18906)\nRun \`bun install --lockfile-only --force\` in the repo root; if that still lags, upgrade bun (oven-sh/bun#41302) and re-run \`bun install --lockfile-only\`, then commit bun.lock.`,
    );
  }
  // Only the bumped workspaces are proven; a private, never-released workspace
  // (`packages/judgment`) is not part of the count.
  const rangesProven = ROOT_VERSIONED_DEPENDENCIES.map((n) => `${n} ^${version}`).join(", ");
  return {
    status: "synced",
    message: `lockfile: bun.lock (${RELEASED_WORKSPACES.length} released workspaces at ${version}, root ranges ${rangesProven})`,
  };
}

function archiveFragments(version: string, frags: Fragment[]): void {
  if (!frags.length) return;
  const dest = `${ARCHIVE_DIR}/${version}`;
  mkdirSync(dest, { recursive: true });
  for (const f of frags) {
    renameSync(`${UNRELEASED_DIR}/${f.file}`, `${dest}/${f.file}`);
  }
}

async function main(): Promise<void> {
  const { version: explicit, bump } = parseArgs(process.argv);
  const current = await readCurrentVersion();
  const version = explicit ?? bumpVersion(current, bump);
  const date = new Date().toISOString().slice(0, 10);

  if (!RELEASE_VERSION_RE.test(version)) {
    throw new Error(`Invalid version "${version}". Expected X.Y.Z or X.Y.Z-<prerelease>.`);
  }
  if (compareSemver(version, current) <= 0) {
    throw new Error(`Version ${version} must be greater than current ${current}.`);
  }

  // Version selection is the last point before any surface is touched, so the
  // published-version collision is decided here (never in the offline tag gate).
  const collision = await checkVersionCollision(version, await publishedPackageNames());
  if (collision.status === "published") throw new Error(collision.message);
  console.log(`${collision.message}\n`);

  console.log(`Preparing release ${current} -> ${version}\n`);

  const frags = await readFragments();
  console.log(`Fragments: ${frags.length}`);
  for (const f of frags) console.log(`  - ${f.file}  [packages: ${f.packages.join(", ")}]`);
  if (!frags.length) {
    console.log(`  (no fragments — section will contain only the Version-alignment block)`);
  }

  for (const target of CHANGELOGS) {
    const text = await Bun.file(target.path).text();
    const body = buildSectionBody(target, frags, version);
    const next = insertSection(text, version, date, body);
    await Bun.write(target.path, next);
    console.log(`changelog: ${target.path}`);
  }

  for (const s of VERSION_SURFACES) {
    await bumpJsonVersion(s.path, current, version, s.versionPath);
    console.log(`bump: ${s.path}${s.versionPath ? ` @ "${s.versionPath}"` : ""}`);
  }

  for (const path of MCP_LAUNCHERS) {
    await Bun.write(path, pinMcpLauncher(await Bun.file(path).text(), version));
  }

  // Hosted installs consume the root manifest, and published plugins declare
  // their engine peer range; every recorded range must use a registry-resolvable
  // semver range.
  for (const surface of ENGINE_RANGE_SURFACES) {
    const text = await Bun.file(surface.path).text();
    await Bun.write(
      surface.path,
      syncDependencySectionSpec(text, surface.path, surface.section, surface.name, `^${version}`),
    );
    console.log(`sync: ${surface.path} ${surface.section}["${surface.name}"] -> ^${version}`);
  }

  archiveFragments(version, frags);

  // The committed hooks bundles inline the engine, so a release must rebuild
  // BOTH: the engine dist first (buildZcodeHooks bundles the existing output,
  // it does not rebuild it), then the bundles. CI only warns on a stale bundle
  // (the byte diff is version-sensitive), and shipping the previous engine
  // inside the hooks is not an option.
  {
    const engine = Bun.spawnSync(["bun", "run", "--cwd", "packages/engine", "build"], {
      stdout: "inherit",
      stderr: "inherit",
    });
    if (engine.exitCode !== 0) {
      throw new Error(`engine build failed (exit ${engine.exitCode}); run \`bun run --cwd packages/engine build\``);
    }
  }
  for (const built of await buildZcodeHooks()) {
    console.log(`hooks: ${built.outfile} (${built.bytes} bytes)`);
  }

  // Both the workspace versions and the root dependency ranges the lockfile
  // mirrors now differ from it, so refresh the lockfile inside the release prep.
  console.log((await syncLockfile(version)).message);

  console.log(`\nDone. Next: commit and open PR "release v${version}".`);
  console.log(`Validate with: bun run release:validate -- v${version}`);
}

// Run only when executed directly (`bun run scripts/prepare-release.ts`) —
// importing the module (unit tests) must not start the release flow.
if (import.meta.main) {
  main().catch((err) => {
    console.error(`\nprepare-release failed: ${err instanceof Error ? err.message : err}`);
    process.exit(1);
  });
}
