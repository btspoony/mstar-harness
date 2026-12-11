import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { z } from "zod";
import os from "node:os";
import path from "node:path";
import { getCommandDefinitions } from "../src/index.js";
import { registerReviewPublisher, type ReviewPublisher } from "../src/families/pr.js";
import { spawnProcess } from "../src/effects/process.js";
import type { CommandDefinition, CommandEnvelope, CommandEffects, InvocationContext } from "../src/types.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function context(cwd = mkdtempSync(path.join(os.tmpdir(), "review-family-"))): InvocationContext {
  roots.push(cwd);
  const effects: CommandEffects = {
    async readInput() { return ""; },
    spawn: spawnProcess,
    async startDashboard() { throw new Error("not used"); },
    async openBrowser() { throw new Error("not used"); },
  };
  return { cwd, controlRoot: null, versions: { engine: null, cli: null, plugin: null, host: null, platform: null }, signal: new AbortController().signal, effects };
}

function definition(id: string): CommandDefinition {
  const found = getCommandDefinitions().find((candidate) => candidate.id === id);
  if (found === undefined) throw new Error(`missing command definition ${id}`);
  return found;
}

function git(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
}

function setupRepo() {
  const root = mkdtempSync(path.join(os.tmpdir(), "review-family-repo-"));
  roots.push(root);
  const remote = path.join(root, "remote.git");
  const repo = path.join(root, "repo");
  git(["init", "--bare", "-q", remote], root);
  mkdirSync(repo, { recursive: true });
  git(["init", "-q", "-b", "main"], repo);
  git(["config", "user.name", "Review Test"], repo);
  git(["config", "user.email", "review@example.invalid"], repo);
  writeFileSync(path.join(repo, "base.txt"), "base\n");
  git(["add", "-A"], repo);
  git(["commit", "-q", "-m", "base"], repo);
  git(["remote", "add", "origin", remote], repo);
  git(["push", "-q", "-u", "origin", "main"], repo);
  git(["symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main"], repo);
  git(["checkout", "-q", "-b", "feature/topic"], repo);
  writeFileSync(path.join(repo, "topic.txt"), "topic\n");
  git(["add", "-A"], repo);
  git(["commit", "-q", "-m", "topic"], repo);
  git(["push", "-q", "origin", "HEAD:refs/heads/feature/topic"], repo);
  git(["checkout", "-q", "main"], repo);
  git(["fetch", "-q", "origin"], repo);
  return { repo, ctx: { ...context(repo), cwd: repo } };
}

function recordOf(reviewsDir: string): Record<string, unknown> {
  return JSON.parse(readFileSync(runRecordPath(reviewsDir), "utf8")) as Record<string, unknown>;
}

function runRecordPath(reviewsDir: string): string {
  const records: string[] = [];
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.name === "run.json") records.push(full);
      else if (entry.isDirectory()) walk(full);
    }
  };
  walk(reviewsDir);
  if (records.length !== 1) throw new Error(`expected exactly one run record under ${reviewsDir}, found ${records.length}`);
  return records[0]!;
}

function schemaKeys(input: unknown): string[] {
  return input instanceof z.ZodObject ? Object.keys(input.shape).sort() : [];
}

function dataOf(envelope: CommandEnvelope): Record<string, unknown> {
  if (envelope.status !== "ok" || envelope.data === null || typeof envelope.data !== "object") throw new Error(`expected ok data, got ${envelope.status}`);
  return envelope.data as Record<string, unknown>;
}

function countSpawns(ctx: InvocationContext, match: (argv: readonly string[]) => boolean): { count: () => number } {
  let total = 0;
  const original = ctx.effects.spawn;
  ctx.effects.spawn = async (request) => {
    if (match(request.argv)) total += 1;
    return original(request);
  };
  return { count: () => total };
}

/** see packages/commands/src/families/review.impl.ts (nextFor) — the command one recorded continuation names, resolved from its own CLI spelling. */
function definitionForArgv(argv: readonly string[]): CommandDefinition {
  const path = argv[0] === "mstar" ? argv.slice(1) : argv;
  const definition = getCommandDefinitions().find((entry) => entry.cli.path.every((segment, index) => path[index] === segment));
  if (definition === undefined) throw new Error(`no command for ${argv.join(" ")}`);
  return definition;
}

/** see packages/commands/src/families/review.impl.ts (nextFor) — the input object one continuation spells, read through that command's declared flags. */
function inputFromArgv(argv: readonly string[], target: CommandDefinition): Record<string, unknown> {
  const rest = argv.slice(1 + target.cli.path.length);
  const keys = new Map(target.cli.options.map((option) => [option.flags.split(" ")[0]!, option.key]));
  const input: Record<string, unknown> = {};
  for (let index = 0; index < rest.length; index += 2) {
    const key = keys.get(rest[index]!);
    if (key === undefined) throw new Error(`${target.id} declares no option ${rest[index]}`);
    input[key] = rest[index + 1];
  }
  return input;
}

/** see packages/commands/src/families/review.impl.ts (nextFor) — run each continuation through the definition it names: a next entry that cannot execute is a defect, not a hint. */
async function expectExecutableNext(argv: readonly string[][], ctx: InvocationContext): Promise<void> {
  expect(argv.length).toBeGreaterThan(0);
  for (const entry of argv) {
    const target = definitionForArgv(entry);
    const result = await target.execute(inputFromArgv(entry, target), ctx);
    expect([entry.join(" "), result.status, JSON.stringify(result).slice(0, 200)]).toEqual([entry.join(" "), "ok", JSON.stringify(result).slice(0, 200)]);
  }
}

describe("review command family", () => {
  test("publishes every process action with exactly its sibling's consumed fields", () => {
    const renames: ReadonlyArray<readonly [string, string]> = [
      ["review.prepare", "pr-review.worktree-setup"],
      ["review.size", "pr-review.size"],
      ["review.seat-prompt", "pr-review.seat-prompt"],
      ["review.budget", "pr-review.budget"],
      ["review.tally", "pr-review.tally"],
      ["review.report-path", "pr-review.report-path"],
      ["review.verify", "pr-review.validate-report"],
      ["pr.review.post", "pr-review.post"],
    ];
    for (const [id, sibling] of renames) {
      const next = definition(id);
      const current = definition(sibling);
      expect(schemaKeys(next.input), id).toEqual(schemaKeys(current.input));
      expect(next.cli.arguments.map((argument) => argument.key), id).toEqual(current.cli.arguments.map((argument) => argument.key));
      expect(next.cli.options.map((option) => option.flags), id).toEqual(current.cli.options.map((option) => option.flags));
    }
    expect(definition("review.run").cli.path).toEqual(["review", "run"]);
    expect(definition("review.prepare").cli.path).toEqual(["review", "prepare"]);
    expect(definition("review.verify").cli.path).toEqual(["review", "verify"]);
    expect(definition("pr.review.post").cli.path).toEqual(["pr", "review", "post"]);
    expect(schemaKeys(definition("review.run").input)).toEqual(["date", "diffFile", "reviewsDir", "target", "tier"]);
    // see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md — the ten
    // named entries stay callable beside their current ids.
    for (const id of ["pr-review.post", "pr-review.worktree-setup", "pr-review.validate-report", "pr.merge-gate"]) {
      expect(definition(id), id).toBeDefined();
    }
  });

  test("a sibling action's field is refused before execution", async () => {
    const ctx = context();
    const called = countSpawns(ctx, () => true);
    const size = await definition("review.size").execute({ base: "main", head: "HEAD", findings: "findings.json" }, ctx);
    expect(size).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(JSON.stringify(size.details)).toContain("findings");
    expect(called.count()).toBe(0);

    const post = await definition("pr.review.post").execute({ pr: "42", bodyFile: "body.md", confirm: "threads.json" }, ctx);
    expect(post).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(JSON.stringify(post.details)).toContain("confirm");
    expect(called.count()).toBe(0);
  });

  test("run prepares a branch target once, records the handle and consumes it on a rerun", async () => {
    const { ctx } = setupRepo();
    const reviewsDir = path.join(ctx.cwd, ".review-runs");
    const worktreeAdds = countSpawns(ctx, (argv) => argv[0] === "git" && argv[1] === "worktree" && argv[2] === "add");
    const first = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    const handle = dataOf(first);
    expect(handle).toMatchObject({ target: "branch:feature/topic", status: "prepared" });
    const prepared = handle.prepared as { worktreePath: string; diffFile: string | null };
    expect(existsSync(prepared.worktreePath)).toBe(true);
    expect(prepared.diffFile === null || existsSync(prepared.diffFile)).toBe(true);
    expect(worktreeAdds.count()).toBe(1);
    expect(first.next?.map((argv) => argv.slice(0, 3).join(" "))).toEqual(["mstar review size", "mstar review report-path", "mstar review budget"]);
    // see packages/commands/src/families/review.impl.ts (nextFor) — the report path entry carries this run's own root and date.
    expect(first.next?.[1]).toContain(reviewsDir);
    expect(first.next?.[1]).toContain(String(dataOf(first).date));

    const second = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(worktreeAdds.count()).toBe(1);
    expect(dataOf(second)).toEqual(handle);
    expect(recordOf(reviewsDir)).toMatchObject({ target: "branch:feature/topic", prepared: { worktreePath: prepared.worktreePath } });
    // see docs/adr/proposed/architecture/2026-12-10-object-first-command-surface.md — no
    // publication and no merge happens inside the run.
    expect(JSON.stringify(second)).not.toContain("posted");
    expect(second.next?.some((argv) => argv.includes("merge-gate") || argv.includes("post"))).toBe(false);
  });

  test("a written run record survives shape drift, and an unreadable one names the repair", async () => {
    const { ctx } = setupRepo();
    const reviewsDir = path.join(ctx.cwd, ".review-runs");
    const created = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    const handle = dataOf(created);

    // see packages/commands/src/families/review.impl.ts (readRecord) — the run
    // directory carries the root and date, so a record written without them still
    // names the same run.
    const recordPath = runRecordPath(reviewsDir);
    const legacy = JSON.parse(readFileSync(recordPath, "utf8")) as Record<string, unknown>;
    delete legacy.reviewsDir;
    delete legacy.date;
    writeFileSync(recordPath, JSON.stringify(legacy));
    const legacyBytes = readFileSync(recordPath, "utf8");
    const reread = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(reread.status, JSON.stringify(reread)).toBe("ok");
    expect(dataOf(reread)).toMatchObject({ reviewsDir, date: handle.date });
    // see packages/commands/src/families/review.impl.ts (readRecord) — the record is
    // preserved: a completed run is not rewritten just because the reader derived
    // what it did not store.
    expect(readFileSync(recordPath, "utf8")).toBe(legacyBytes);
    expect(JSON.parse(readFileSync(recordPath, "utf8"))).toMatchObject({ target: "branch:feature/topic" });

    // see packages/commands/src/families/review.impl.ts (RecordRefusal) — a record
    // this command cannot parse refuses with a recovery that can run: rerunning
    // alone would read the same bytes again.
    writeFileSync(recordPath, "{");
    const corrupt = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(corrupt).toMatchObject({ status: "refused", code: "review.run.record-unreadable", exitCode: 1 });
    expect(String(corrupt.details?.recovery)).toContain("remove the record file named in the message");
    expect(String(corrupt.details?.recovery)).toContain("mstar review run --target");
  });

  test("every recorded continuation executes on the checkout it was recorded for", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(ctx.cwd, ".review-runs");
    const branchRun = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    if (branchRun.status !== "ok") throw new Error(JSON.stringify(branchRun));
    await expectExecutableNext(branchRun.next ?? [], ctx);

    const diffFile = path.join(repo, "changes.diff");
    writeFileSync(diffFile, git(["diff", "main...feature/topic"], repo));
    const diffRun = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, diffFile }, ctx);
    if (diffRun.status !== "ok") throw new Error(JSON.stringify(diffRun));
    await expectExecutableNext(diffRun.next ?? [], ctx);
  });

  test("prepare reruns independently and creates no run record", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(ctx.cwd, ".review-runs");
    const first = await definition("review.prepare").execute({ branch: "feature/topic", targetPath: path.join(repo, ".worktrees", "one") }, ctx);
    expect(first.status, JSON.stringify(first)).toBe("ok");
    expect(first.command).toBe("review.prepare");
    const second = await definition("review.prepare").execute({ branch: "feature/topic", targetPath: path.join(repo, ".worktrees", "two") }, ctx);
    expect(second.status, JSON.stringify(second)).toBe("ok");
    expect(existsSync(reviewsDir)).toBe(false);
  });

  test("a diff run records the caller's changeset, refuses a missing one and accepts a replacement", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(repo, ".review-runs");
    const diff = git(["diff", "main...feature/topic"], repo);
    const diffFile = path.join(repo, "changes.diff");
    writeFileSync(diffFile, diff);
    const created = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, diffFile }, ctx);
    expect(created.status, JSON.stringify(created)).toBe("ok");
    expect(dataOf(created)).toMatchObject({ target: "diff:main..feature/topic", status: "ready", diffFile });
    // see packages/commands/src/families/review.impl.ts (diffFacts) — a diff target
    // records the RESOLVED head commit, so a later ref move cannot retarget the
    // run's materials or its continuations.
    const headSha = git(["rev-parse", "feature/topic"], repo).trim();
    expect(recordOf(reviewsDir)).toMatchObject({ base: "main", head: headSha, diffFile });
    expect(created.next?.[0]).toEqual(expect.arrayContaining(["--head", headSha]));
    expect(created.next?.[1]).toEqual(expect.arrayContaining(["--target", `diff:${headSha}`]));

    rmSync(diffFile);
    const missing = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir }, ctx);
    expect(missing).toMatchObject({ status: "refused", code: "review.run.diff-file-missing", exitCode: 1 });
    expect(missing.details?.recovery).toContain("--diff-file <existing-diff-path>");

    const replacement = path.join(repo, "changes-2.diff");
    writeFileSync(replacement, diff);
    const updated = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, diffFile: replacement }, ctx);
    expect(dataOf(updated)).toMatchObject({ diffFile: replacement });
    expect(recordOf(reviewsDir)).toMatchObject({ diffFile: replacement });
  });

  test("a diff target without a diff file is refused and writes no record", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(repo, ".review-runs");
    const result = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir }, ctx);
    expect(result).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(JSON.stringify(result.details)).toContain("diffFile");
    expect(existsSync(reviewsDir)).toBe(false);
  });

  test("run refreshes missing prepared material once and replaces the record", async () => {
    const { ctx } = setupRepo();
    const reviewsDir = path.join(ctx.cwd, ".review-runs");
    const worktreeAdds = countSpawns(ctx, (argv) => argv[0] === "git" && argv[1] === "worktree" && argv[2] === "add");
    const first = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    const prepared = dataOf(first).prepared as { worktreePath: string };
    rmSync(prepared.worktreePath, { recursive: true, force: true });

    const refreshed = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(refreshed.status, JSON.stringify(refreshed)).toBe("ok");
    expect(worktreeAdds.count()).toBe(2);
    const nextPrepared = dataOf(refreshed).prepared as { worktreePath: string };
    expect(nextPrepared.worktreePath).not.toBe(prepared.worktreePath);
    expect(existsSync(nextPrepared.worktreePath)).toBe(true);
    expect(recordOf(reviewsDir)).toMatchObject({ prepared: { worktreePath: nextPrepared.worktreePath } });
  });

  test("run refuses a recorded tier change and a target the directory already records", async () => {
    const { ctx } = setupRepo();
    const reviewsDir = path.join(ctx.cwd, ".review-runs");
    const created = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir, tier: "deep" }, ctx);
    expect(created.status, JSON.stringify(created)).toBe("ok");
    const tierChanged = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir, tier: "quick" }, ctx);
    expect(tierChanged).toMatchObject({ status: "refused", code: "review.run.tier-mismatch", exitCode: 1 });
    // see packages/commands/src/families/review.impl.ts (branchSlug) — two refs that slug to
    // one directory can never share it: the record names its target.
    const collided = await definition("review.run").execute({ target: "branch:feature-topic", reviewsDir }, ctx);
    expect(collided).toMatchObject({ status: "refused", code: "review.run.target-mismatch", exitCode: 1 });
    expect(collided.details?.recordedTarget).toBe("branch:feature/topic");
    expect(collided.details?.recovery).toContain("mstar review run --target <recorded-target>");
    // see packages/commands/src/families/review.impl.ts (resolveReviewRunDir) — a different
    // target kind resolves a different run directory, so no mismatch fires there.
    const diffTarget = path.join(ctx.cwd, "changes.diff");
    writeFileSync(diffTarget, "diff --git a/x b/x\n");
    const otherTarget = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, diffFile: diffTarget }, ctx);
    expect(otherTarget.status, JSON.stringify(otherTarget)).toBe("ok");
  });

  test("pr review post keeps head alignment, the 422 fold and the unknown-outcome contract", async () => {
    const ctx = context();
    const bodyFile = path.join(ctx.cwd, "body.md");
    writeFileSync(bodyFile, "Review summary");
    const findings = path.join(ctx.cwd, "findings.json");
    writeFileSync(findings, JSON.stringify([{ path: "src/a.ts", line: 3, body: "Finding" }]));
    const posted: Array<{ commitId?: string; comments?: readonly unknown[]; body?: string }> = [];
    const publisher = (fail: "none" | "422" | "unknown"): ReviewPublisher => ({
      async resolve() { return { ok: true, value: { url: "https://forge.example/acme/proj/pull/42", head: "abcdef0123456", base: "1234567" } }; },
      async diff() { throw new Error("fixture has no diff"); },
      async postReview(input) {
        posted.push({ commitId: input.commitId, comments: input.comments, body: input.body });
        // see packages/commands/src/families/pr-review.impl.ts (post) — only the FIRST inline
        // attempt is rejected: the retry folds them into the body.
        if (fail === "422" && posted.length === 1) return { ok: false, failure: { cause: "rejected", status: 422, detail: "inline comments rejected" } };
        if (fail === "unknown") return { ok: false, failure: { cause: "unknown-outcome", detail: "connection reset", commitId: input.commitId } };
        return { ok: true, value: { reviewUrl: "https://forge.example/acme/proj/pull/42#review-1" } };
      },
    });
    registerReviewPublisher("review-family-ok", publisher("none"));
    registerReviewPublisher("review-family-422", publisher("422"));
    registerReviewPublisher("review-family-unknown", publisher("unknown"));

    const ok = await definition("pr.review.post").execute({ pr: "42", bodyFile, findings, provider: "review-family-ok" }, ctx);
    expect(ok).toMatchObject({ command: "pr.review.post", status: "ok" });
    expect(posted[0]).toMatchObject({ commitId: "abcdef0123456", comments: [{ path: "src/a.ts", line: 3, side: "RIGHT", body: "Finding" }] });

    posted.length = 0;
    const folded = await definition("pr.review.post").execute({ pr: "42", bodyFile, findings, provider: "review-family-422" }, ctx);
    expect(folded.status, JSON.stringify(folded)).toBe("ok");
    expect(posted).toHaveLength(2);
    expect(posted[1]!.comments).toEqual([]);
    expect(posted[1]!.body).toContain("Finding");

    posted.length = 0;
    const unknown = await definition("pr.review.post").execute({ pr: "42", bodyFile, provider: "review-family-unknown" }, ctx);
    expect(unknown).toMatchObject({ command: "pr.review.post", status: "error", code: "pr.review.post.unknown-outcome" });
    expect(posted).toHaveLength(1);
  });

  test("pr merge-gate stays a read-only check and review entries declare no publication effect", () => {
    const mergeGate = definition("pr.merge-gate");
    expect(mergeGate.effects).toEqual(["read", "validate", "process", "service"]);
    expect(mergeGate.effects).not.toContain("write");
    expect(mergeGate.description).toContain("not a review action");
    for (const id of ["review.run", "review.prepare", "review.size", "review.seat-prompt", "review.budget", "review.tally", "review.report-path", "review.verify"]) {
      expect(definition(id).effects, id).not.toContain("service");
    }
  });
});
