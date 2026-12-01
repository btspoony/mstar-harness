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

/**
 * see scripts/release-major-tag.test.ts — the two major-tag oids differ for
 * an ANNOTATED tag: `majorTagOid` is the raw tag OBJECT oid (the lease value
 * `--force-with-lease` compares; null = absent), `majorCommitSha` is the
 * peeled commit (compared against HEAD and read for the version), and
 * `exactSha` is the exact tag's peeled commit.
 */
export type TagFacts = {
  head: string;
  exactSha: string | null;
  majorTagOid: string | null;
  majorCommitSha: string | null;
  majorVersion: string | null;
};
export type MajorObservation = { tagOid: string | null; commitOid: string | null; version: string | null };
export type TagPlan = { createExact: boolean; moveMajor: boolean; reason: string };
export type Git = (argv: readonly string[]) => void;
export type RemoteGit = {
  fetch(argv: readonly string[]): boolean;
  /** see scripts/release-major-tag.ts `readRemoteMajor` — `git ls-remote --exit-code` answers 2 for an absent ref and any other non-zero for a transport failure. */
  lsRemoteTags(argv: readonly string[]): number;
  revParseOid(ref: string): string | null;
  readFile(sha: string, path: string): string | null;
};

/** see scripts/validate-release-version.ts — the same RELEASE_VERSION_RE guards argv there before any tag is pushed. */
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
  } else if (facts.majorTagOid === null) {
    moveMajor = true;
    reasons.push(`${majorTag} missing`);
  } else if (facts.majorCommitSha === facts.head) {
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

/**
 * see scripts/release-major-tag.test.ts — the conflict re-read FETCHES the
 * remote tag's object before reading it: the newer commit may be absent from
 * the local checkout, and reading package.json from an unfetched sha would
 * read nothing, report `version: null`, and let the fresh lease overwrite a
 * NEWER major. It keeps BOTH oids: the raw tag object oid (`FETCH_HEAD`,
 * the lease value `--force-with-lease` compares) and the peeled commit
 * (`FETCH_HEAD^{commit}`, compared against HEAD and read for the version) —
 * an ANNOTATED major has different values for the two, and leasing the
 * peeled commit would reject every repair. A vanished remote tag reads as
 * missing, which re-creates it.
 */
export function readRemoteMajor(majorTag: string, git: RemoteGit): MajorObservation {
  if (!git.fetch(["fetch", "--no-tags", "origin", `refs/tags/${majorTag}`])) {
    // see scripts/release-major-tag.ts `readRemoteMajor` — a failed fetch is NOT
    // an absent tag: asking the remote directly separates "the ref is gone"
    // (exit 2, re-create it) from a transport failure, which must fail closed
    // rather than let the caller lease over a major that moved.
    const absent = git.lsRemoteTags(["ls-remote", "--tags", "--exit-code", "origin", `refs/tags/${majorTag}`]) === 2;
    if (absent) return { tagOid: null, commitOid: null, version: null };
    throw new Error(`could not read ${majorTag} from origin: the fetch failed and the ref is still listed there; retry the run rather than treating it as absent`);
  }
  const tagOid = git.revParseOid("FETCH_HEAD");
  const commitOid = tagOid === null ? null : git.revParseOid("FETCH_HEAD^{commit}");
  let version: string | null = null;
  if (commitOid !== null) {
    try {
      const manifest = JSON.parse(git.readFile(commitOid, "package.json") ?? "") as { version?: unknown };
      version = typeof manifest.version === "string" ? manifest.version : null;
    } catch {
      version = null;
    }
  }
  return { tagOid, commitOid, version };
}

/**
 * see scripts/release-major-tag.ts `performTagActions` — git prints `(stale
 * info)` only when the observed oid no longer matches the remote ref. A
 * protected tag (`GH006`), an auth failure or a network failure has a different
 * fix, so it must not be retried as a concurrent release's move.
 */
function isLeaseConflict(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /\(stale info\)/.test(message);
}

/**
 * see scripts/release-major-tag.ts `performTagActions` — the one line a run
 * prints. The pre-action plan says what the run WOULD do; once the actions ran
 * the exact tag exists, so printing that plan calls a just-created tag absent.
 * The exact half is therefore derived from the plan and the major half from the
 * verdict the last decision reached.
 */
export function describeTagOutcome(version: string, plan: TagPlan, final: TagPlan): string {
  const exact = plan.createExact ? `created v${version}` : `v${version} already present`;
  const major = final.reason.split("; ").filter((part) => part !== "exact tag absent" && part !== "exact tag already on this commit").join("; ");
  return `v${version}: ${exact}; ${major}`;
}

/**
 * see scripts/release-major-tag.test.ts — the exact tag is created first
 * (today's annotated form), then the lightweight major tag is pushed under a
 * lease on the OBSERVED remote tag OBJECT oid
 * (`--force-with-lease=refs/tags/<major>:<tag-object-oid>`, an empty oid
 * asserting the remote ref does not exist yet), so a stalled older release
 * cannot regress a newer major that landed in between. On a lease conflict
 * the remote tag is re-read and the decision re-evaluated: a newer release's
 * major is left alone, a still-stale or missing one is retried with the
 * fresh lease, and only a persistent conflict fails the run. Any other push
 * failure is rethrown unchanged — retrying it would hide the real cause.
 */
export function performTagActions(
  version: string,
  facts: TagFacts,
  git: Git,
  rereadMajor: () => MajorObservation,
  attempts = 3,
): TagPlan {
  const exactTag = `v${version}`;
  const majorTag = majorTagFor(version);
  const plan = planTagActions(version, facts);
  if (plan.createExact) {
    git(["tag", "-a", "-m", `Release ${exactTag}`, exactTag]);
    git(["push", "origin", exactTag]);
    // see scripts/release-major-tag.ts `planTagActions` - the tag now exists at
    // HEAD, so a lease-retry re-plan must not report it absent again and try to
    // re-create it.
    facts = { ...facts, exactSha: facts.head };
  }
  let current = plan;
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (!current.moveMajor) return current;
    const observed = facts.majorTagOid;
    const lease = `--force-with-lease=refs/tags/${majorTag}:${observed ?? ""}`;
    git(["tag", "-f", majorTag, facts.head]);
    try {
      git(["push", "origin", `refs/tags/${majorTag}`, lease]);
      return current;
    } catch (error) {
      // see scripts/release-major-tag.ts `isLeaseConflict` - another cause is
      // the caller's to fix, so it fails at once instead of burning attempts.
      if (!isLeaseConflict(error)) throw error;
      const fresh = rereadMajor();
      facts = { ...facts, majorTagOid: fresh.tagOid, majorCommitSha: fresh.commitOid, majorVersion: fresh.version };
      const redecided = planTagActions(version, facts);
      if (!redecided.moveMajor) return redecided;
      current = redecided;
    }
  }
  throw new Error(`${majorTag} lease conflicted on every attempt; re-run the release step to repair it`);
}

if (import.meta.main) {
  const version = process.argv[2] ?? "";
  const gitOrDie = (argv: readonly string[]): string => {
    const proc = Bun.spawnSync(["git", ...argv], { stdout: "pipe", stderr: "pipe" });
    if (proc.exitCode !== 0) throw new Error(`git ${argv.join(" ")} failed: ${proc.stderr.toString().trim()}`);
    return proc.stdout.toString().trim();
  };
  const refOid = (ref: string): string | null => {
    const proc = Bun.spawnSync(["git", "rev-parse", "-q", "--verify", ref], { stdout: "pipe", stderr: "pipe" });
    const oid = proc.stdout.toString().trim();
    return proc.exitCode === 0 && oid !== "" ? oid : null;
  };
  const peeled = (ref: string): string | null => refOid(`${ref}^{commit}`);
  const showFile = (sha: string, path: string): string | null => {
    const proc = Bun.spawnSync(["git", "show", `${sha}:${path}`], { stdout: "pipe", stderr: "pipe" });
    return proc.exitCode === 0 ? proc.stdout.toString() : null;
  };
  const versionAt = (sha: string | null): string | null => {
    if (sha === null) return null;
    try {
      const manifest = JSON.parse(showFile(sha, "package.json") ?? "") as { version?: unknown };
      return typeof manifest.version === "string" ? manifest.version : null;
    } catch {
      return null;
    }
  };
  try {
    const majorTag = majorTagFor(version);
    const head = gitOrDie(["rev-parse", "HEAD"]);
    const facts: TagFacts = {
      head,
      exactSha: peeled(`v${version}`),
      majorTagOid: refOid(majorTag),
      majorCommitSha: peeled(majorTag),
      majorVersion: versionAt(peeled(majorTag)),
    };
    const plan = planTagActions(version, facts);
    const remoteMajor = (): MajorObservation => readRemoteMajor(majorTag, {
      fetch: (argv) => Bun.spawnSync(["git", ...argv], { stdout: "pipe", stderr: "pipe" }).exitCode === 0,
      lsRemoteTags: (argv) => Bun.spawnSync(["git", ...argv], { stdout: "pipe", stderr: "pipe" }).exitCode ?? 1,
      revParseOid: refOid,
      readFile: showFile,
    });
    const final = performTagActions(version, facts, (argv) => void gitOrDie(argv), remoteMajor);
    // see scripts/release-major-tag.ts `describeTagOutcome` — the achieved state,
    // never the pre-action plan that names the exact tag absent.
    console.log(describeTagOutcome(version, plan, final));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
