import { describe, expect, test } from "bun:test";
import { failure } from "../src/families/process.js";

describe("review prepare rollback-incomplete producer (navigation F-003)", () => {
  test("the refusal renders the live registry recovery and publishes its argv as next[]", () => {
    const error = Object.assign(new Error("EEXIST: sidecar blocked; the review worktree was retained because it is locked"), {
      code: "prreview.setup.rollback-incomplete",
      details: { repo_root: "/repo", worktree_path: "/repo/wt", commit: "abc123" },
    });
    const envelope = failure("review.prepare", error);
    // The text comes from the live registry's review.prepare-recover arm.
    expect(envelope.details?.recovery).toContain("Clear the retained review checkout");
    expect(envelope.details?.recovery).toContain("git -C /repo worktree unlock /repo/wt");
    expect(envelope.details?.recovery).toContain("mstar review prepare --path /repo/wt --commit abc123");
    expect(envelope.message).toContain("Recovery: Clear the retained review checkout");
    // next[] matches the registered argv in order (unlock, remove, retry).
    expect(envelope.next).toEqual([
      ["git", "-C", "/repo", "worktree", "unlock", "/repo/wt"],
      ["git", "-C", "/repo", "worktree", "remove", "/repo/wt"],
      ["mstar", "review", "prepare", "--path", "/repo/wt", "--commit", "abc123"],
    ]);
  });
});
