#!/usr/bin/env bun
/**
 * release-major-tag.ts — the exact release tag plus the floating major tag.
 *
 * Usage: bun run scripts/release-major-tag.ts <version>
 * (the `Create + push tag` step of .github/workflows/release.yml)
 *
 * Decision table, evaluated top to bottom:
 *   exact tag absent                  -> create it
 *   exact tag on this commit          -> keep it (the major tag is still evaluated)
 *   exact tag on another commit       -> fail; an exact tag is never moved
 *   prerelease                        -> v<major> never moves
 *   stable, v<major> missing          -> create it at HEAD
 *   stable, v<major> on HEAD          -> already current
 *   stable, v<major> stale/unreadable -> force-move to HEAD
 *   stable, v<major> at a newer release -> left alone
 *
 * Exact tag first, then major: a failure between the two leaves "exact
 * present, major stale", which this table repairs on rerun.
 */
import { compareSemver, isPrereleaseVersion, RELEASE_VERSION_RE } from "./release-surfaces.ts";

export type TagFacts = { head: string; exactSha: string | null; majorSha: string | null; majorVersion: string | null };
export type TagPlan = { createExact: boolean; moveMajor: boolean; reason: string };
export type Git = (argv: readonly string[]) => void;

/** `v<major>` for a release version; guards its input with the same RELEASE_VERSION_RE as `release:validate`. */
export function majorTagFor(version: string): string {
  if (!RELEASE_VERSION_RE.test(version)) throw new Error(`invalid release version "${version}"`);
  return `v${version.split("-", 1)[0]!.split(".")[0]!}`;
}

/** The decision table above; each action and each skip carries its reason. */
export function planTagActions(version: string, facts: TagFacts): TagPlan {
  const majorTag = majorTagFor(version);
  const reasons: string[] = [];
  let createExact: boolean;
  if (facts.exactSha === null) {
    createExact = true;
    reasons.push("exact tag absent");
  } else if (facts.exactSha === facts.head) {
    createExact = false;
    reasons.push("exact tag already on this commit");
  } else {
    throw new Error(`v${version} already tags ${facts.exactSha}, not the release commit ${facts.head}; an exact tag is never moved`);
  }
  let moveMajor: boolean;
  if (isPrereleaseVersion(version)) {
    moveMajor = false;
    reasons.push(`prereleases never move ${majorTag}`);
  } else if (facts.majorSha === null) {
    moveMajor = true;
    reasons.push(`${majorTag} missing`);
  } else if (facts.majorSha === facts.head) {
    moveMajor = false;
    reasons.push(`${majorTag} already on this commit`);
  } else if (facts.majorVersion === null || compareSemver(version, facts.majorVersion) >= 0) {
    moveMajor = true;
    reasons.push(`${majorTag} unreadable or stale → moved to ${facts.head}`);
  } else {
    moveMajor = false;
    reasons.push(`${majorTag} already at a newer release → left alone`);
  }
  return { createExact, moveMajor, reason: reasons.join("; ") };
}

/** Exact tag first (today's annotated form), then the lightweight major tag. */
export function performTagActions(version: string, plan: TagPlan, head: string, git: Git): void {
  const exactTag = `v${version}`;
  const majorTag = majorTagFor(version);
  if (plan.createExact) {
    git(["tag", "-a", "-m", `Release ${exactTag}`, exactTag]);
    git(["push", "origin", exactTag]);
  }
  if (plan.moveMajor) {
    git(["tag", "-f", majorTag, head]);
    git(["push", "origin", `refs/tags/${majorTag}`, "--force"]);
  }
}

if (import.meta.main) {
  const version = process.argv[2] ?? "";
  const gitOrDie = (argv: readonly string[]): string => {
    const proc = Bun.spawnSync(["git", ...argv], { stdout: "pipe", stderr: "pipe" });
    if (proc.exitCode !== 0) throw new Error(`git ${argv.join(" ")} failed: ${proc.stderr.toString().trim()}`);
    return proc.stdout.toString().trim();
  };
  // `git rev-parse -q --verify <tag>^{commit}` on an absent tag exits nonzero with no output.
  const tagCommit = (tag: string): string | null => {
    const proc = Bun.spawnSync(["git", "rev-parse", "-q", "--verify", `${tag}^{commit}`], { stdout: "pipe", stderr: "pipe" });
    const sha = proc.stdout.toString().trim();
    return proc.exitCode === 0 && sha !== "" ? sha : null;
  };
  try {
    const majorTag = majorTagFor(version); // guards argv with the same RELEASE_VERSION_RE
    const head = gitOrDie(["rev-parse", "HEAD"]);
    const exactSha = tagCommit(`v${version}`);
    const majorSha = tagCommit(majorTag);
    let majorVersion: string | null = null;
    if (majorSha !== null) {
      try {
        const manifest = JSON.parse(gitOrDie(["show", `${majorSha}:package.json`])) as { version?: unknown };
        majorVersion = typeof manifest.version === "string" ? manifest.version : null;
      } catch {
        majorVersion = null;
      }
    }
    const plan = planTagActions(version, { head, exactSha, majorSha, majorVersion });
    console.log(`v${version}: ${plan.reason}`);
    performTagActions(version, plan, head, (argv) => void gitOrDie(argv));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
