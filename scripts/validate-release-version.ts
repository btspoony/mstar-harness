#!/usr/bin/env bun
/**
 * validate-release-version.ts — gate: every version surface matches the tag.
 *
 * Usage:
 *   bun run release:validate -- v1.8.7
 *   GITHUB_REF_NAME=v1.8.7 bun run release:validate
 *
 * Reads the surface list from `release-surfaces.ts` (same list
 * `prepare-release.ts` bumps), so a release can never pass a surface it
 * failed to bump.
 *
 * Pre-bump timing (D7: no intermediate releases): during an iteration,
 * `release:validate -- v2.0.0` intentionally exits 1 with all listed surfaces
 * compared (0 MISSING) — every surface still carries the previous version.
 * The bump happens at release-prep AFTER the iteration, so exit 1 with
 * 0 MISSING / all-MISMATCH is the expected pre-release state, not a gate
 * failure.
 */
import {
  DEFAULT_VERSION_PATH,
  RELEASE_VERSION_RE,
  VERSION_SURFACES,
  ENGINE_RANGE_SURFACES,
  MCP_LAUNCHERS,
  pinMcpLauncher,
  lockfileReleaseGate,
  readVersionAt,
} from "./release-surfaces.ts";

const tag = process.argv[2] ?? process.env.GITHUB_REF_NAME;

if (!tag) {
  console.error("Usage: bun run scripts/validate-release-version.ts <tag>");
  console.error("       GITHUB_REF_NAME=v1.0.2 bun run scripts/validate-release-version.ts");
  process.exit(1);
}

const version = tag.startsWith("v") ? tag.slice(1) : tag;

if (!RELEASE_VERSION_RE.test(version)) {
  console.error(`Invalid release tag "${tag}". Expected format: vX.Y.Z or vX.Y.Z-<prerelease>`);
  process.exit(1);
}

let failed = false;

for (const path of MCP_LAUNCHERS) {
  const text = await Bun.file(path).text();
  if (pinMcpLauncher(text, version) !== text) {
    console.error(`MISMATCH ${path}: run release:prepare so the MCP server launches @mstar-harness/cli@${version}.`);
    failed = true;
  }
}

for (const { label, path, versionPath } of VERSION_SURFACES) {
  const vp = versionPath ?? DEFAULT_VERSION_PATH;
  const file = Bun.file(path);
  if (!(await file.exists())) {
    console.error(`MISSING ${path}`);
    failed = true;
    continue;
  }
  const actual = readVersionAt(await file.json(), vp);
  if (actual !== version) {
    console.error(
      `MISMATCH ${label} (${path} @ "${vp}"): tag ${tag} => ${version}, file has ${actual ?? "<missing>"}`,
    );
    failed = true;
  } else {
    console.log(`OK ${label}: ${actual}`);
  }
}

// Engine range records must use the plain semver range `^<version>` — never
// `workspace:*`, which is unresolvable outside the declaring workspace. The
// engine version itself is a VERSION_SURFACES entry checked above, so every
// recorded range must track the release tag.
const expectedSpec = `^${version}`;
for (const surface of ENGINE_RANGE_SURFACES) {
  const file = Bun.file(surface.path);
  if (!(await file.exists())) {
    console.error(`MISSING ${surface.path}`);
    failed = true;
    continue;
  }
  const pkg = (await file.json()) as Record<string, Record<string, string> | undefined>;
  const actual = pkg[surface.section]?.[surface.name];
  if (actual !== expectedSpec) {
    console.error(
      `MISMATCH ${surface.label} (${surface.path}): expected ${surface.section}["${surface.name}"] = "${expectedSpec}", found ${actual ?? "<missing>"}`,
    );
    failed = true;
  } else {
    console.log(`OK ${surface.label} engine range: ${actual}`);
  }
}

// The lockfile records each bumped workspace's version, so a release that skipped
// the sync leaves every clone dirty on the next `bun i`.
{
  const lockPath = "bun.lock";
  const gate = lockfileReleaseGate(
    (await Bun.file(lockPath).exists()) ? await Bun.file(lockPath).text() : undefined,
    version,
    tag,
  );
  for (const line of gate.lines) {
    if (gate.status === "drift") console.error(line);
    else console.log(line);
  }
  if (gate.recovery) console.error(gate.recovery);
  if (gate.status === "drift") failed = true;
}

if (failed) {
  console.error(`\nRelease tag ${tag} does not match all surface versions.`);
  process.exit(1);
}

console.log(`\nAll surfaces aligned at ${version}.`);
