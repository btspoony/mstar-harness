#!/usr/bin/env bun
/**
 * release-preflight.ts — decide the publish set before anything is published.
 *
 * Usage:
 *   bun run scripts/release-preflight.ts <version>
 *
 * The Release workflow runs this before its first `npm publish`. For every
 * non-private workspace package it asks the registry whether `<name>@<version>`
 * already exists:
 *
 *   - `skip`    — HTTP 200; npm rejects a duplicate version, so this package
 *                 must not be published again.
 *   - `publish` — HTTP 404; the version is free.
 *   - refuse    — any other status or an unreachable registry. An unknown
 *                 registry state is never treated as "publish", because that
 *                 would repeat the duplicate-publish failure this check exists
 *                 to prevent.
 *
 * It also refuses when a publishable manifest does not carry `<version>`: the
 * release surfaces were then not prepared for this version.
 *
 * This checks manifest publishability (non-private + version-aligned) and
 * registry state only: it cannot verify npm trusted-publisher/OIDC
 * authorization, which only an actual publish attempt proves — a step can
 * still fail on authorization after a clean preflight.
 *
 * When `GITHUB_OUTPUT` is set, `skip=` and `publish=` (space-separated names)
 * are appended for the workflow steps to consume.
 */
import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  extractFrontmatterAndBody,
  parseDocumentFrontmatter,
} from "../packages/engine/src/kernel/document-frontmatter.ts";
import {
  extractSyncCommit,
  resolveSyncCommitDrift,
} from "../packages/engine/src/kernel/sync-commit.ts";
import {
  publishedPackageNames,
  type RegistryFetch,
  REGISTRY_TIMEOUT_MS,
} from "./prepare-release.ts";
import { RELEASE_VERSION_RE, VERSION_SURFACES } from "./release-surfaces.ts";

const REGISTRY_URL = "https://registry.npmjs.org";

/** A workspace package the release may publish. */
export type PublishablePackage = { name: string; version: string };

/** Publish/skip decision for the whole release, or an actionable refusal. */
export type PublishSetDecision =
  | { status: "ready"; skip: string[]; publish: string[]; lines: string[] }
  | { status: "refused"; message: string };

/**
 * Workspace packages the release may publish: a package manifest under a
 * `packages/` subdirectory with a name and no `private: true`. The selection
 * rule itself is owned by `publishedPackageNames()`; this only attaches each
 * selected manifest's version by intersecting with the names that helper
 * returns.
 */
export async function readPublishablePackages(
  surfaces: readonly { path: string }[] = VERSION_SURFACES,
): Promise<PublishablePackage[]> {
  const published = new Set(await publishedPackageNames(surfaces));
  const packages: PublishablePackage[] = [];
  for (const surface of surfaces) {
    if (!/^packages\/[^/]+\/package\.json$/.test(surface.path)) continue;
    const pkg = (await Bun.file(surface.path).json()) as { name?: string; version?: string };
    if (!pkg.name || !published.has(pkg.name)) continue;
    packages.push({ name: pkg.name, version: pkg.version ?? "" });
  }
  return packages;
}

/** Names of publishable packages that do not carry the release version. */
export function versionMismatches(packages: readonly PublishablePackage[], version: string): string[] {
  return packages.filter((p) => p.version !== version).map((p) => `${p.name} (has ${p.version || "<missing>"})`);
}

/**
 * Classify every package as `publish` or `skip` for `version`. A status other
 * than 200/404, a thrown request, or a version mismatch refuses the whole set.
 * Exported for tests, which inject `registryFetch`.
 */
export async function decidePublishSet(
  packages: readonly PublishablePackage[],
  version: string,
  registryFetch: RegistryFetch = fetch,
  timeoutMs: number = REGISTRY_TIMEOUT_MS,
): Promise<PublishSetDecision> {
  const mismatches = versionMismatches(packages, version);
  if (mismatches.length) {
    return {
      status: "refused",
      message:
        `Release surfaces are not prepared for ${version}: ${mismatches.join(", ")}. ` +
        `Run bun run release:prepare -- ${version} (or fix the version surfaces) and re-run this release.`,
    };
  }

  const signal = AbortSignal.timeout(timeoutMs);
  const probes = await Promise.all(
    packages.map(async (pkg) => {
      const url = `${REGISTRY_URL}/${encodeURIComponent(pkg.name)}/${version}`;
      try {
        const { status } = await registryFetch(url, { signal });
        if (status === 200) return { pkg, kind: "skip" as const };
        if (status === 404) return { pkg, kind: "publish" as const };
        return { pkg, kind: "unknown" as const, reason: `HTTP ${status} from ${url}` };
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        return { pkg, kind: "unknown" as const, reason: `${url}: ${detail}` };
      }
    }),
  );

  const unknown = probes.filter((probe) => probe.kind === "unknown");
  if (unknown.length) {
    const facts = unknown.map((probe) => `${probe.pkg.name}: ${probe.reason}`).join("; ");
    return {
      status: "refused",
      message:
        `Cannot determine the registry state for ${version} (${facts}). ` +
        `Refusing to publish: an unknown state may be an already-published version. ` +
        `Confirm https://registry.npmjs.org is reachable and re-run this release.`,
    };
  }

  const skip = probes.filter((p) => p.kind === "skip").map((p) => p.pkg.name);
  const publish = probes.filter((p) => p.kind === "publish").map((p) => p.pkg.name);
  return {
    status: "ready",
    skip,
    publish,
    lines: probes.map((p) =>
      p.kind === "skip"
        ? `skip: ${p.pkg.name}@${version} is already on the registry.`
        : `publish: ${p.pkg.name}@${version} is free.`,
    ),
  };
}

/** One stale `sync_commit` pin found in the repository's pinned corpora. */
export type StaleSyncCommitPin = {
  path: string;
  syncCommit: string;
  driftedFiles: string[];
  detail: string;
};

const PINNED_DOC_PATTERNS: readonly RegExp[] = [
  /^docs\/decisions\/(?:principles|goals|autonomy)\.md$/,
  /^docs\/decisions\/precedents\/(?!README\.md$)[^/]+\.md$/,
  /^\.agents\/skills\/[^/]+\/SKILL\.md$/,
  /^\.agents\/skills\/verify-[^/]+\/features\/README\.md$/,
  /^docs\/knowledge\/(?:[^/]+\/)*[^/]+\.md$/,
];

function isPinnedDocPath(path: string): boolean {
  if (path.startsWith("docs/knowledge/") && /(?:^|\/)README\.md$/.test(path)) return false;
  return PINNED_DOC_PATTERNS.some((pattern) => pattern.test(path));
}

function readPathList(parsed: Record<string, unknown>, key: string): string[] {
  const raw = parsed[key];
  return Array.isArray(raw) ? raw.filter((entry): entry is string => typeof entry === "string" && entry.trim() !== "") : [];
}

function coveredPathsFor(root: string, relPath: string, parsed: Record<string, unknown>): string[] {
  const own = [...readPathList(parsed, "covered_paths"), ...readPathList(parsed, "affected_paths")];
  if (own.length > 0) return own;
  const verifyDir = /^(\.agents\/skills\/verify-[^/]+)\/features\/README\.md$/.exec(relPath)?.[1];
  if (verifyDir === undefined) return [];
  try {
    const skillPath = `${verifyDir}/SKILL.md`;
    const { frontmatter } = extractFrontmatterAndBody(readFileSync(join(root, skillPath), "utf8"));
    if (frontmatter.trim() === "") return [];
    return readPathList(parseDocumentFrontmatter(frontmatter, skillPath), "covered_paths");
  } catch {
    return [];
  }
}

/**
 * Stale `sync_commit` pins across the decisions, repo-skills, verify and
 * knowledge corpora. Advisory only: squash-merged pins can go stale without a
 * content regression, so the summary surfaces them for the release boundary
 * instead of refusing to publish.
 */
export function collectStaleSyncCommits(root: string = process.cwd()): StaleSyncCommitPin[] {
  let tracked: string;
  try {
    tracked = execFileSync("git", ["ls-files", "docs/decisions", "docs/knowledge", ".agents/skills"], {
      cwd: root,
      encoding: "utf8",
    });
  } catch {
    return [];
  }
  const stale: StaleSyncCommitPin[] = [];
  for (const relPath of tracked.split(/\r?\n/).filter((entry) => entry !== "" && isPinnedDocPath(entry))) {
    let content: string;
    try {
      content = readFileSync(join(root, relPath), "utf8");
    } catch {
      continue;
    }
    const syncCommit = extractSyncCommit(content, relPath);
    if (syncCommit === null || syncCommit === "unpinned") continue;
    let parsed: Record<string, unknown> = {};
    try {
      const { frontmatter } = extractFrontmatterAndBody(content);
      if (frontmatter.trim() !== "") parsed = parseDocumentFrontmatter(frontmatter, relPath);
    } catch {
      continue;
    }
    const drift = resolveSyncCommitDrift(root, syncCommit, coveredPathsFor(root, relPath, parsed));
    if (drift.status !== "stale") continue;
    stale.push({ path: relPath, syncCommit: drift.syncCommit, driftedFiles: drift.driftedFiles, detail: drift.detail });
  }
  return stale;
}

/** Human-readable pre-release summary; an empty corpus is reported, never silent. */
export function formatStaleSyncCommitSummary(pins: readonly StaleSyncCommitPin[]): string {
  if (pins.length === 0) return "Stale sync_commit pre-release check: none.";
  const lines = [
    `Stale sync_commit pre-release check: ${pins.length} pin(s) stale (non-blocking; re-pin to a merged main ancestor before release):`,
  ];
  for (const pin of pins) {
    const shown = pin.driftedFiles.slice(0, 5).join(", ");
    const more = pin.driftedFiles.length > 5 ? ` (+${pin.driftedFiles.length - 5} more)` : "";
    lines.push(`  - ${pin.path} (sync_commit ${pin.syncCommit.slice(0, 12)}): ${pin.detail}: ${shown}${more}`);
  }
  return lines.join("\n");
}

async function main(): Promise<void> {
  const version = process.argv.slice(2).find((a) => a !== "--");
  if (!version || !RELEASE_VERSION_RE.test(version)) {
    console.error("Usage: bun run scripts/release-preflight.ts <X.Y.Z[-prerelease]>");
    process.exit(2);
  }

  const decision = await decidePublishSet(await readPublishablePackages(), version);
  if (decision.status === "refused") {
    console.error(`Release preflight FAILED for ${version}.`);
    console.error(decision.message);
    process.exit(1);
  }

  for (const line of decision.lines) console.log(line);
  console.log(`\n${formatStaleSyncCommitSummary(collectStaleSyncCommits())}`);
  console.log(
    `\nPreflight OK for ${version}: ${decision.publish.length} to publish, ${decision.skip.length} already published.`,
  );

  const output = process.env.GITHUB_OUTPUT;
  if (output) {
    appendFileSync(output, `skip=${decision.skip.join(" ")}\npublish=${decision.publish.join(" ")}\n`);
  }
}

if (import.meta.main) {
  await main();
}
