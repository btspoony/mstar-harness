/**
 * see scripts/release-major-tag.ts — the decision table and the git command
 * shapes these specs pin, including the major-tag lease on the tag OBJECT oid
 * and its conflict path.
 */
import { describe, expect, test } from "bun:test";
import { describeTagOutcome, majorTagFor, performTagActions, planTagActions, readRemoteMajor, type Git, type RemoteGit, type TagFacts } from "./release-major-tag.ts";

const HEAD = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function facts(overrides: Partial<TagFacts> = {}): TagFacts {
  return { head: HEAD, exactSha: null, majorTagOid: null, majorCommitSha: null, majorVersion: null, ...overrides };
}

function recordingGit(failMajorPush?: (attempt: number) => Error | undefined) {
  const calls: string[][] = [];
  let majorPushes = 0;
  const git: Git = (argv) => {
    if (argv[0] === "push" && argv[2] === "refs/tags/v5") {
      majorPushes += 1;
      const error = failMajorPush?.(majorPushes);
      if (error) throw error;
    }
    calls.push([...argv]);
  };
  return { calls, git, majorPushes: () => majorPushes };
}

describe("majorTagFor", () => {
  test("a stable and a prerelease both resolve to the major tag", () => {
    expect(majorTagFor("5.0.2")).toBe("v5");
    expect(majorTagFor("5.1.0-alpha.1")).toBe("v5");
  });

  test("a malformed version is rejected with the exact message", () => {
    expect(() => majorTagFor("v5.0.2")).toThrow('invalid release version "v5.0.2"');
    expect(() => majorTagFor("5.0")).toThrow('invalid release version "5.0"');
  });
});

describe("planTagActions", () => {
  test("a stable release publishes its exact tag and moves v5", () => {
    expect(planTagActions("5.0.2", facts())).toEqual({
      createExact: true,
      moveMajor: true,
      reason: "exact tag absent; v5 missing",
    });
  });

  test("a prerelease publishes its exact tag and leaves v5 untouched", () => {
    expect(planTagActions("5.1.0-alpha.1", facts())).toEqual({
      createExact: true,
      moveMajor: false,
      reason: "exact tag absent; prereleases never move v5",
    });
  });

  test("a rerun repairs a missing, unreadable or stale v5 without touching the exact tag", () => {
    expect(planTagActions("5.0.2", facts({ exactSha: HEAD }))).toEqual({
      createExact: false,
      moveMajor: true,
      reason: "exact tag already on this commit; v5 missing",
    });
    expect(planTagActions("5.0.2", facts({ exactSha: HEAD, majorTagOid: "bbbb", majorCommitSha: "bbbb", majorVersion: "4.9.9" }))).toEqual({
      createExact: false,
      moveMajor: true,
      reason: `exact tag already on this commit; v5 unreadable or stale → moved to ${HEAD}`,
    });
    expect(planTagActions("5.0.2", facts({ exactSha: HEAD, majorTagOid: "bbbb", majorCommitSha: "bbbb", majorVersion: null })).moveMajor).toBe(true);
  });

  test("a rerun of an older stable release leaves a newer v5 alone", () => {
    expect(planTagActions("5.0.2", facts({ exactSha: HEAD, majorTagOid: "cccc", majorCommitSha: "cccc", majorVersion: "5.1.0" }))).toEqual({
      createExact: false,
      moveMajor: false,
      reason: "exact tag already on this commit; v5 already at a newer release → left alone",
    });
    expect(planTagActions("5.0.2", facts({ exactSha: HEAD, majorTagOid: HEAD, majorCommitSha: HEAD, majorVersion: "5.0.2" })).moveMajor).toBe(false);
  });

  test("an exact tag on another commit fails instead of moving it", () => {
    expect(() => planTagActions("5.0.2", facts({ exactSha: "dddd", majorTagOid: HEAD, majorCommitSha: HEAD, majorVersion: "5.0.1" })))
      .toThrow(`v5.0.2 already tags dddd, not the release commit ${HEAD}; an exact tag is never moved`);
  });
});

describe("describeTagOutcome", () => {
  // see scripts/release-major-tag.ts `describeTagOutcome` — the pre-action plan
  // says "exact tag absent", which is false once the run created it.
  test.each<[string, string, Partial<TagFacts>, Partial<TagFacts>, string]>([
    ["a run that created the tag reports it created, not absent", "5.0.2", {}, {}, "v5.0.2: created v5.0.2; v5 missing"],
    ["an already-published exact tag reports present, and the major verdict is kept", "5.0.2", { exactSha: HEAD }, { exactSha: HEAD }, "v5.0.2: v5.0.2 already present; v5 missing"],
    ["a lease retry that leaves a newer major alone keeps that verdict", "5.0.2", {}, { exactSha: HEAD, majorTagOid: "cccc", majorCommitSha: "cccc", majorVersion: "5.1.0" }, "v5.0.2: created v5.0.2; v5 already at a newer release → left alone"],
    ["a prerelease reports the exact tag created and never a move", "5.1.0-alpha.1", {}, {}, "v5.1.0-alpha.1: created v5.1.0-alpha.1; prereleases never move v5"],
  ])("%s", (_title, version, planFacts, finalFacts, expected) => {
    const plan = planTagActions(version, facts(planFacts));
    const final = planTagActions(version, facts(finalFacts));
    expect(describeTagOutcome(version, plan, final)).toBe(expected);
  });
});

describe("performTagActions", () => {
  test("a full release tags and pushes the exact tag, then force-moves v5 under its lease", () => {
    const { calls, git } = recordingGit();
    const plan = performTagActions("5.0.2", facts(), git, () => ({ tagOid: null, commitOid: null, version: null }));
    expect(calls).toEqual([
      ["tag", "-a", "-m", "Release v5.0.2", "v5.0.2"],
      ["push", "origin", "v5.0.2"],
      ["tag", "-f", "v5", HEAD],
      ["push", "origin", "refs/tags/v5", "--force-with-lease=refs/tags/v5:"],
    ]);
    expect(plan.moveMajor).toBe(true);
  });

  test("a lease push observes the tag OBJECT oid it saw before tagging", () => {
    const { calls, git } = recordingGit();
    performTagActions(
      "5.0.2",
      facts({ majorTagOid: "bbbb", majorCommitSha: "bbbb", majorVersion: "4.9.9" }),
      git,
      () => ({ tagOid: "bbbb", commitOid: "bbbb", version: "4.9.9" }),
    );
    expect(calls).toEqual([
      ["tag", "-a", "-m", "Release v5.0.2", "v5.0.2"],
      ["push", "origin", "v5.0.2"],
      ["tag", "-f", "v5", HEAD],
      ["push", "origin", "refs/tags/v5", "--force-with-lease=refs/tags/v5:bbbb"],
    ]);
  });

  test("an ANNOTATED remote major leases its tag object oid, not the peeled commit", () => {
    const { calls, git } = recordingGit();
    performTagActions(
      "5.0.2",
      facts({ majorTagOid: "1111", majorCommitSha: "2222", majorVersion: "4.9.9" }),
      git,
      () => ({ tagOid: "1111", commitOid: "2222", version: "4.9.9" }),
    );
    expect(calls.at(-1)).toEqual(["push", "origin", "refs/tags/v5", "--force-with-lease=refs/tags/v5:1111"]);
  });

  test("a prerelease push touches only its exact tag", () => {
    const { calls, git } = recordingGit();
    const plan = performTagActions(
      "5.1.0-alpha.1",
      facts({ majorTagOid: HEAD, majorCommitSha: HEAD, majorVersion: "5.0.2" }),
      git,
      () => ({ tagOid: HEAD, commitOid: HEAD, version: "5.0.2" }),
    );
    expect(calls).toEqual([
      ["tag", "-a", "-m", "Release v5.1.0-alpha.1", "v5.1.0-alpha.1"],
      ["push", "origin", "v5.1.0-alpha.1"],
    ]);
    expect(plan.moveMajor).toBe(false);
  });

  test("a lease conflict against a newer v5 leaves it alone and stops pushing", () => {
    const { calls, git, majorPushes } = recordingGit(() => new Error("! [rejected] refs/tags/v5 -> v5 (stale info)"));
    const final = performTagActions(
      "5.0.2",
      facts({ majorTagOid: "bbbb", majorCommitSha: "bbbb", majorVersion: "4.9.9" }),
      git,
      () => ({ tagOid: "cccc", commitOid: "cccc", version: "5.1.0" }),
    );
    expect(majorPushes()).toBe(1);
    expect(final.moveMajor).toBe(false);
    // see scripts/release-major-tag.ts `performTagActions` - the exact tag was
    // just created at HEAD here, so the re-plan reports it present, not absent.
    expect(final.reason).toBe("exact tag already on this commit; v5 already at a newer release → left alone");
    expect(calls).toEqual([
      ["tag", "-a", "-m", "Release v5.0.2", "v5.0.2"],
      ["push", "origin", "v5.0.2"],
      ["tag", "-f", "v5", HEAD],
    ]);
  });

  test("a conflict against a still-stale v5 retries with the fresh lease and succeeds", () => {
    const { calls, git, majorPushes } = recordingGit((attempt) =>
      attempt === 1 ? new Error("! [rejected] refs/tags/v5 -> v5 (stale info)") : undefined,
    );
    const final = performTagActions(
      "5.0.2",
      facts({ majorTagOid: "bbbb", majorCommitSha: "bbbb", majorVersion: "4.9.9" }),
      git,
      () => ({ tagOid: "dddd", commitOid: "dddd", version: "4.9.9" }),
    );
    expect(majorPushes()).toBe(2);
    expect(final.moveMajor).toBe(true);
    expect(calls.at(-1)).toEqual(["push", "origin", "refs/tags/v5", "--force-with-lease=refs/tags/v5:dddd"]);
  });

  test("a push failure that is not a lease rejection fails with its own message and is not retried", () => {
    const { git, majorPushes } = recordingGit(
      () => new Error("! [remote rejected] refs/tags/v5 -> refs/tags/v5 (protected tag)\nerror: GH006: Protected tag update failed"),
    );
    // see scripts/release-major-tag.ts `isLeaseConflict` - a protected tag
    // rejects the ref for a reason a re-read and a fresh lease cannot change.
    expect(() => performTagActions(
      "5.0.2",
      facts({ majorTagOid: "bbbb", majorCommitSha: "bbbb", majorVersion: "4.9.9" }),
      git,
      () => ({ tagOid: "aaaa", commitOid: "aaaa", version: "4.9.9" }),
    )).toThrow("GH006");
    expect(majorPushes()).toBe(1);
  });

  test("a persistent conflict fails after the attempts run out", () => {
    const { git, majorPushes } = recordingGit(() => new Error("! [rejected] refs/tags/v5 -> v5 (stale info)"));
    expect(() => performTagActions(
      "5.0.2",
      facts({ majorTagOid: "bbbb", majorCommitSha: "bbbb", majorVersion: "4.9.9" }),
      git,
      () => ({ tagOid: "eeee", commitOid: "eeee", version: "4.9.9" }),
    )).toThrow("v5 lease conflicted on every attempt; re-run the release step to repair it");
    expect(majorPushes()).toBe(3);
  });

  test("a conflict re-read goes through the fetch path and leaves a newer major alone", () => {
    const { calls, git, majorPushes } = recordingGit(() => new Error("! [rejected] refs/tags/v5 -> v5 (stale info)"));
    // see scripts/release-major-tag.ts readRemoteMajor — the remote commit is
    // absent locally, so the read FETCHES the tag's object before the git-show.
    const reread = () => readRemoteMajor("v5", {
      fetch: (argv) => {
        calls.push(["reread:fetch", ...argv]);
        return true;
      },
      revParseOid: () => "cccc",
      readFile: (sha, path) => {
        calls.push(["reread:show", `${sha}:${path}`]);
        return JSON.stringify({ version: "5.1.0" });
      },
    } satisfies RemoteGit);
    const final = performTagActions("5.0.2", facts({ majorTagOid: "bbbb", majorCommitSha: "bbbb", majorVersion: "4.9.9" }), git, reread);
    expect(majorPushes()).toBe(1);
    expect(final.moveMajor).toBe(false);
    // see scripts/release-major-tag.ts `performTagActions` - the exact tag was
    // just created at HEAD here, so the re-plan reports it present, not absent.
    expect(final.reason).toBe("exact tag already on this commit; v5 already at a newer release → left alone");
    expect(calls[0]).toEqual(["tag", "-a", "-m", "Release v5.0.2", "v5.0.2"]);
    expect(calls).toContainEqual(["reread:fetch", "fetch", "--no-tags", "origin", "refs/tags/v5"]);
    expect(calls).toContainEqual(["reread:show", "cccc:package.json"]);
  });
});

describe("readRemoteMajor", () => {
  test("an ANNOTATED tag keeps both oids: the raw tag object for the lease, the peeled commit for the version", () => {
    const refs: string[] = [];
    const observation = readRemoteMajor("v5", {
      fetch: (argv) => {
        refs.push(...argv);
        return true;
      },
      revParseOid: (ref) => {
        refs.push(ref);
        return ref === "FETCH_HEAD" ? "1111" : "2222";
      },
      readFile: (sha, path) => (sha === "2222" && path === "package.json" ? JSON.stringify({ version: "5.1.0" }) : null),
    } satisfies RemoteGit);
    expect(observation).toEqual({ tagOid: "1111", commitOid: "2222", version: "5.1.0" });
    expect(refs).toContain("FETCH_HEAD");
    expect(refs).toContain("FETCH_HEAD^{commit}");
  });

  test("a genuinely absent remote tag reads as missing so the lease can recreate it", () => {
    // see scripts/release-major-tag.ts `readRemoteMajor` — `ls-remote --exit-code`
    // answers 2 when the ref is gone, which is the only "absent" signal.
    const observation = readRemoteMajor("v5", {
      fetch: () => false,
      lsRemoteTags: () => 2,
      revParseOid: () => {
        throw new Error("no ref to resolve after a failed fetch");
      },
      readFile: () => {
        throw new Error("no object to read after a failed fetch");
      },
    });
    expect(observation).toEqual({ tagOid: null, commitOid: null, version: null });
  });

  // see scripts/release-major-tag.ts `readRemoteMajor` — a transport failure is
  // not an absence: leasing "absent" over a moved major would overwrite it.
  test.each([
    ["a tag still listed but unfetchable fails closed instead of reading as absent", 0],
    ["an ls-remote transport failure fails closed too, never as absent", 128],
  ])("%s", (_title, lsRemoteExit) => {
    let probed = 0;
    expect(() => readRemoteMajor("v5", {
      fetch: () => false,
      lsRemoteTags: () => {
        probed += 1;
        return lsRemoteExit;
      },
      revParseOid: () => null,
      readFile: () => null,
    })).toThrow("could not read v5 from origin");
    expect(probed).toBe(1);
  });
});
