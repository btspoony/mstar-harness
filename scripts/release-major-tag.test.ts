/**
 * release-major-tag.test.ts — the floating-major-tag decision table
 * (plan 20261201-lint-workflow-delivery Task 3) and the git command shapes.
 */
import { describe, expect, test } from "bun:test";
import { majorTagFor, performTagActions, planTagActions, type TagFacts } from "./release-major-tag.ts";

const HEAD = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

function facts(overrides: Partial<TagFacts> = {}): TagFacts {
  return { head: HEAD, exactSha: null, majorSha: null, majorVersion: null, ...overrides };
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

  test("a rerun repairs a missing or stale v5 without touching the exact tag", () => {
    // exact already on this commit, major still missing
    expect(planTagActions("5.0.2", facts({ exactSha: HEAD }))).toEqual({
      createExact: false,
      moveMajor: true,
      reason: "exact tag already on this commit; v5 missing",
    });
    // exact present, major stale (an older release's commit)
    expect(planTagActions("5.0.2", facts({ exactSha: HEAD, majorSha: "bbbb", majorVersion: "4.9.9" }))).toEqual({
      createExact: false,
      moveMajor: true,
      reason: `exact tag already on this commit; v5 unreadable or stale → moved to ${HEAD}`,
    });
    // exact present, major readable but its package.json has no version
    expect(planTagActions("5.0.2", facts({ exactSha: HEAD, majorSha: "bbbb", majorVersion: null })).moveMajor).toBe(true);
  });

  test("a rerun of an older stable release leaves a newer v5 alone", () => {
    expect(planTagActions("5.0.2", facts({ exactSha: HEAD, majorSha: "cccc", majorVersion: "5.1.0" }))).toEqual({
      createExact: false,
      moveMajor: false,
      reason: "exact tag already on this commit; v5 already at a newer release → left alone",
    });
    // v5 sits on this very commit already
    expect(planTagActions("5.0.2", facts({ exactSha: HEAD, majorSha: HEAD, majorVersion: "5.0.2" })).moveMajor).toBe(false);
  });

  test("an exact tag on another commit fails instead of moving it", () => {
    expect(() => planTagActions("5.0.2", facts({ exactSha: "dddd", majorSha: HEAD, majorVersion: "5.0.1" })))
      .toThrow(`v5.0.2 already tags dddd, not the release commit ${HEAD}; an exact tag is never moved`);
  });
});

describe("performTagActions", () => {
  test("a full release tags and pushes the exact tag, then force-moves v5", () => {
    const calls: string[][] = [];
    performTagActions("5.0.2", planTagActions("5.0.2", facts()), HEAD, (argv) => void calls.push([...argv]));
    expect(calls).toEqual([
      ["tag", "-a", "-m", "Release v5.0.2", "v5.0.2"],
      ["push", "origin", "v5.0.2"],
      ["tag", "-f", "v5", HEAD],
      ["push", "origin", "refs/tags/v5", "--force"],
    ]);
  });

  test("a prerelease push touches only its exact tag", () => {
    const calls: string[][] = [];
    performTagActions("5.1.0-alpha.1", planTagActions("5.1.0-alpha.1", facts({ majorSha: HEAD, majorVersion: "5.0.2" })), HEAD, (argv) => void calls.push([...argv]));
    expect(calls).toEqual([
      ["tag", "-a", "-m", "Release v5.1.0-alpha.1", "v5.1.0-alpha.1"],
      ["push", "origin", "v5.1.0-alpha.1"],
    ]);
  });
});
