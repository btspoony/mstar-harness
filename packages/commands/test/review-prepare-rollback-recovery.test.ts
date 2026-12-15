import { describe, expect, test } from "bun:test";
import { failure } from "../src/families/process.js";
import { recoveryAction, recoveryArgv, renderRecovery } from "../src/refusal-recovery.js";

describe("review prepare rollback-incomplete producer (navigation F-003)", () => {
  test("the refusal renders the live registry recovery and publishes its argv as next[]", () => {
    const error = Object.assign(new Error("EEXIST: sidecar blocked; the review worktree was retained because it is locked"), {
      code: "prreview.setup.rollback-incomplete",
      details: { repo_root: "/repo", worktree_path: "/repo/wt", commit: "abc123" },
    });
    const envelope = failure("review.prepare", error);
    // The text comes from the live registry's review.prepare-recover arm. see docs/specs/architecture/agent-navigation.md
    expect(envelope.details?.recovery).toContain("The retained review checkout is locked");
    expect(envelope.details?.recovery).toContain("git -C /repo worktree unlock /repo/wt");
    expect(envelope.details?.recovery).toContain("mstar review prepare --path /repo/wt --commit abc123");
    expect(envelope.message).toContain("Recovery: The retained review checkout is locked");
    // next[] matches the registered argv in order (unlock, remove, retry). see docs/specs/architecture/agent-navigation.md
    expect(envelope.next).toEqual([
      ["git", "-C", "/repo", "worktree", "unlock", "/repo/wt"],
      ["git", "-C", "/repo", "worktree", "remove", "/repo/wt"],
      ["mstar", "review", "prepare", "--path", "/repo/wt", "--commit", "abc123"],
    ]);
    // see packages/commands/src/refusal-recovery.ts (review.prepare-recover) — every published argv must be an executable command, not a sentence.
    for (const argv of envelope.next ?? []) expect(argv[0]).not.toBe("<");
  });
});

describe("review prepare rollback residual shapes (F-003)", () => {
  const base = { repo_root: "/repo", worktree_path: "/repo/wt", commit: "abc" };

  test("dirty and moved/unproven residuals preserve work before removal and retry", () => {
    const dirty = recoveryArgv("prreview.setup.rollback-incomplete", { ...base, shapes: ["dirty"] });
    expect(dirty).toEqual([
      ["git", "-C", "/repo/wt", "stash", "push", "--include-untracked", "-m", "review-setup-rollback"],
      ["git", "-C", "/repo", "worktree", "remove", "/repo/wt"],
      ["mstar", "review", "prepare", "--path", "/repo/wt", "--commit", "abc"],
    ]);
    const unproven = recoveryArgv("prreview.setup.rollback-incomplete", { ...base, shapes: ["unproven"], preserve_head: "deadbeef" });
    expect(unproven).toEqual([
      ["git", "-C", "/repo/wt", "branch", "<preserve-branch>", "deadbeef"],
      ["git", "-C", "/repo", "worktree", "remove", "/repo/wt"],
      ["mstar", "review", "prepare", "--path", "/repo/wt", "--commit", "abc"],
    ]);
    const moved = recoveryArgv("prreview.setup.rollback-incomplete", { ...base, shapes: ["moved"], preserve_head: "feedface", preserve_branch: "keep/moved" });
    expect(moved?.[0]).toEqual(["git", "-C", "/repo/wt", "branch", "keep/moved", "feedface"]);
    expect(renderRecovery("prreview.setup.rollback-incomplete", { ...base, shapes: ["dirty"] })).toContain("Preserve the retained review work first");
  });

  test("unproven without a head, unregistered and missing operands are guidance-only (no destructive argv)", () => {
    for (const details of [
      { ...base, shapes: ["unproven"] },
      { ...base, shapes: ["unregistered"] },
      { ...base, shapes: ["unknown"] },
      { repo_root: "/repo", worktree_path: "/repo/wt" },
    ]) {
      expect(recoveryArgv("prreview.setup.rollback-incomplete", details)).toBeUndefined();
      const action = recoveryAction("prreview.setup.rollback-incomplete", details);
      expect(action?.kind).toBe("terminal");
      expect(renderRecovery("prreview.setup.rollback-incomplete", details)).not.toContain("worktree remove");
    }
  });
});

describe("review prepare branch-kept shape (QC2 R-001)", () => {
  test("an already-removed checkout emits only retry, never an invalid worktree remove/unlock", () => {
    const details = { repo_root: "/repo", worktree_path: "/repo/wt", commit: "abc", shapes: ["branch-kept"] };
    const argv = recoveryArgv("prreview.setup.rollback-incomplete", details);
    expect(argv).toEqual([["mstar", "review", "prepare", "--path", "/repo/wt", "--commit", "abc"]]);
    expect(argv?.some((one) => one.includes("remove") || one.includes("unlock"))).toBe(false);
    const text = renderRecovery("prreview.setup.rollback-incomplete", details);
    expect(text).toContain("already removed");
    expect(text).not.toContain("worktree remove");
  });
});
