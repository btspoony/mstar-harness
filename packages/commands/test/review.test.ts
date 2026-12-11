import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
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
    const reread = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(reread.status, JSON.stringify(reread)).toBe("ok");
    expect(dataOf(reread)).toMatchObject({ reviewsDir, date: handle.date, runDir: handle.runDir, target: "branch:feature/topic" });
    // see packages/commands/src/families/review.impl.ts (readRecord) — the reader
    // derives what the record did not store and performs no migration write, so the
    // persisted shape still lacks both fields and remains a readable record.
    const persisted = JSON.parse(readFileSync(recordPath, "utf8")) as Record<string, unknown>;
    expect(persisted).toMatchObject({ version: 1, target: "branch:feature/topic" });
    expect(Object.hasOwn(persisted, "reviewsDir")).toBe(false);
    expect(Object.hasOwn(persisted, "date")).toBe(false);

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

  test("a diff run records the caller's changeset, refuses a missing one and never swaps in another", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(repo, ".review-runs");
    const diff = git(["diff", "main...feature/topic"], repo);
    const diffFile = path.join(repo, "changes.diff");
    writeFileSync(diffFile, diff);
    const created = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, diffFile }, ctx);
    expect(created.status, JSON.stringify(created)).toBe("ok");
    expect(dataOf(created)).toMatchObject({ target: "diff:main..feature/topic", status: "ready", diffFile });
    // see packages/commands/src/families/review.impl.ts (diffFacts) — a diff target
    // records BOTH resolved commits, so a later ref move cannot retarget the run's
    // materials or the size continuation.
    const headSha = git(["rev-parse", "feature/topic"], repo).trim();
    const baseSha = git(["rev-parse", "main"], repo).trim();
    expect(recordOf(reviewsDir)).toMatchObject({ base: baseSha, head: headSha, diffFile });
    expect(created.next?.[0]).toEqual(expect.arrayContaining(["--base", baseSha, "--head", headSha]));
    expect(created.next?.[1]).toEqual(expect.arrayContaining(["--target", `diff:${headSha}`]));

    rmSync(diffFile);
    const missing = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir }, ctx);
    expect(missing).toMatchObject({ status: "refused", code: "review.run.diff-file-missing", exitCode: 1 });
    expect(missing.details?.recovery).toContain("--diff-file <existing-diff-path>");

    const replacement = path.join(repo, "changes-2.diff");
    writeFileSync(replacement, diff);
    // see packages/commands/src/families/review.impl.ts (pinRange) — the saved
    // changeset is this run's comparison, so another file is a different review.
    const swapped = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, diffFile: replacement }, ctx);
    expect(swapped).toMatchObject({ status: "refused", code: "review.run.comparison-moved", exitCode: 1 });
    expect(recordOf(reviewsDir)).toMatchObject({ diffFile });
    const fresh = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, date: "2026-06-01", diffFile: replacement }, ctx);
    expect(fresh.status, JSON.stringify(fresh)).toBe("ok");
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

    // see packages/commands/src/families/pr-review.impl.ts (publicationReceipt) — each
    // case posts a distinct body, so each is its own publication identity rather than
    // a replay of the previous one.
    writeFileSync(bodyFile, "Review summary ok");
    const ok = await definition("pr.review.post").execute({ pr: "42", bodyFile, findings, provider: "review-family-ok" }, ctx);
    expect(ok).toMatchObject({ command: "pr.review.post", status: "ok" });
    expect(posted[0]).toMatchObject({ commitId: "abcdef0123456", comments: [{ path: "src/a.ts", line: 3, side: "RIGHT", body: "Finding" }] });

    posted.length = 0;
    writeFileSync(bodyFile, "Review summary retry");
    const folded = await definition("pr.review.post").execute({ pr: "42", bodyFile, findings, provider: "review-family-422" }, ctx);
    expect(folded.status, JSON.stringify(folded)).toBe("ok");
    expect(posted).toHaveLength(2);
    expect(posted[1]!.comments).toEqual([]);
    expect(posted[1]!.body).toContain("Finding");

    posted.length = 0;
    writeFileSync(bodyFile, "Review summary unknown");
    const unknown = await definition("pr.review.post").execute({ pr: "42", bodyFile, provider: "review-family-unknown" }, ctx);
    expect(unknown).toMatchObject({ command: "pr.review.post", status: "error", code: "pr.review.post.unknown-outcome" });
    expect(posted).toHaveLength(1);
  });

  test("an unrelated range is refused instead of advertising a failing size", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(repo, ".review-runs");
    // see packages/commands/src/families/review.impl.ts (rangeUsable) — an orphan
    // branch shares no ancestor with main: both ends resolve, but a three-dot
    // comparison has no basis.
    git(["checkout", "-q", "--orphan", "docs-only"], repo);
    writeFileSync(path.join(repo, "docs.md"), "docs\n");
    git(["add", "-A"], repo);
    git(["commit", "-q", "-m", "docs"], repo);
    git(["checkout", "-q", "main"], repo);
    const diffFile = path.join(repo, "changes.diff");
    writeFileSync(diffFile, "diff --git a/x b/x\n");
    const result = await definition("review.run").execute({ target: "diff:main..docs-only", reviewsDir, diffFile }, ctx);
    expect(result).toMatchObject({ status: "refused", code: "review.run.unusable-range", exitCode: 1 });
    expect(existsSync(reviewsDir)).toBe(false);
  });

  test("a legacy symbolic range is pinned to its saved snapshot", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(repo, ".review-runs");
    const diffFile = path.join(repo, "changes.diff");
    writeFileSync(diffFile, git(["diff", "main...feature/topic"], repo));
    const created = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, diffFile }, ctx);
    expect(created.status, JSON.stringify(created)).toBe("ok");
    const recordPath = runRecordPath(reviewsDir);
    const headSha = git(["rev-parse", "feature/topic"], repo).trim();
    const baseSha = git(["rev-parse", "main"], repo).trim();
    // see packages/commands/src/families/review.impl.ts (pinRange) — a v1 record
    // written before ranges were pinned names symbolic refs.
    const legacy = JSON.parse(readFileSync(recordPath, "utf8")) as Record<string, unknown>;
    writeFileSync(recordPath, JSON.stringify({ ...legacy, base: "main", head: "feature/topic" }));
    const reread = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir }, ctx);
    expect(reread.status, JSON.stringify(reread)).toBe("ok");
    // see packages/commands/src/families/review.impl.ts (pinRange) — pinned once: the
    // record and the continuation now name commits, so a later move of either ref
    // cannot change what the run classifies.
    expect(JSON.parse(readFileSync(recordPath, "utf8"))).toMatchObject({ base: baseSha, head: headSha });
    expect(reread.next?.[0]).toEqual(expect.arrayContaining(["--base", baseSha, "--head", headSha]));
  });

  test("a legacy v1 record derives its basis from the saved material", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(repo, ".review-runs");
    const diffFile = path.join(repo, "changes.diff");
    writeFileSync(diffFile, git(["diff", "main...feature/topic"], repo));
    const created = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, diffFile }, ctx);
    expect(created.status, JSON.stringify(created)).toBe("ok");
    const recordPath = runRecordPath(reviewsDir);
    const record = JSON.parse(readFileSync(recordPath, "utf8")) as Record<string, unknown>;
    // see packages/commands/src/families/review.impl.ts (pinRange) — a v1 diff record
    // names symbolic refs and stores no basis; the saved changeset proves it.
    const legacy = { ...record, base: "main", head: "feature/topic" };
    delete (legacy as Record<string, unknown>).mergeBase;
    writeFileSync(recordPath, JSON.stringify(legacy));
    const basis = git(["merge-base", "main", "feature/topic"], repo).trim();
    const reread = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, diffFile }, ctx);
    expect(reread.status, JSON.stringify(reread)).toBe("ok");
    const after = JSON.parse(readFileSync(recordPath, "utf8")) as Record<string, unknown>;
    expect(after.base).toBe(basis);
    expect(after.mergeBase).toBe(basis);
    expect(after.head).toBe(git(["rev-parse", "feature/topic"], repo).trim());
  });

  test("a record that contradicts its own run is refused with complete repair invocations", async () => {
    const { ctx } = setupRepo();
    const reviewsDir = path.join(ctx.cwd, ".review-runs");
    const created = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(created.status, JSON.stringify(created)).toBe("ok");
    const recordPath = runRecordPath(reviewsDir);
    const record = JSON.parse(readFileSync(recordPath, "utf8")) as Record<string, unknown>;
    // see packages/commands/src/families/review.impl.ts (readRecord) — a branch run
    // that records no prepared worktree: field presence passes, but the recovery
    // would have told the operator to rerun with a diff field admission rejects.
    writeFileSync(recordPath, JSON.stringify({ ...record, prepared: null, diffFile: null }));
    const refused = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(refused).toMatchObject({ status: "refused", code: "review.run.record-invalid", exitCode: 1 });
    const recovery = String(refused.details?.recovery);
    expect(recovery).toContain("--reviews-dir <recorded-reviews-dir>");
    expect(recovery).toContain("For a pr or branch target");
    expect(recovery).toContain("For a diff target");
  });

  test("a different changeset is refused instead of replacing the saved comparison", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(repo, ".review-runs");
    const diffFile = path.join(repo, "changes.diff");
    writeFileSync(diffFile, "diff --git a/x b/x\n");
    const first = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, date: "2026-01-05", diffFile }, ctx);
    expect(first.status, JSON.stringify(first)).toBe("ok");
    const recordPath = runRecordPath(reviewsDir);
    const created = JSON.parse(readFileSync(recordPath, "utf8")) as Record<string, unknown>;
    const other = path.join(repo, "other.diff");
    writeFileSync(other, "diff --git a/y b/y\n");
    const result = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, date: "2026-01-05", diffFile: other }, ctx);
    expect(result).toMatchObject({ status: "refused", code: "review.run.comparison-moved", exitCode: 1 });
    const recovery = String(result.details?.recovery);
    // see packages/commands/src/families/review.impl.ts (pinRange) — both answers name
    // the recorded root/date, and both pass admission on their own.
    expect(recovery).toContain("mstar review run --target <recorded-target> --reviews-dir <recorded-reviews-dir> --date <recorded-date> --diff-file <existing-diff-path>");
    expect(recovery).toContain("mstar review run --target <recorded-target> --reviews-dir <recorded-reviews-dir> --date <new-date> --diff-file <existing-diff-path>");
    const after = JSON.parse(readFileSync(recordPath, "utf8")) as Record<string, unknown>;
    expect(after.diffFile).toBe(diffFile);
    // see packages/commands/src/families/review.impl.ts (pinRange) — the same-run answer works: the saved changeset still resolves this run.
    const reuse = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, date: "2026-01-05", diffFile }, ctx);
    expect(reuse.status, JSON.stringify(reuse)).toBe("ok");
  });

  test("a refresh whose base tip advanced but basis held still succeeds", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(repo, ".review-runs");
    const created = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(created.status, JSON.stringify(created)).toBe("ok");
    const recordPath = runRecordPath(reviewsDir);
    const record = JSON.parse(readFileSync(recordPath, "utf8")) as { mergeBase?: string; prepared: { worktreePath: string } };
    // see packages/commands/src/families/review.impl.ts (pinRange) — three-dot compares
    // the merge base, so an unrelated base advance leaves the run's comparison intact.
    git(["checkout", "-q", "main"], repo);
    writeFileSync(path.join(repo, "unrelated.txt"), "later main work\n");
    git(["add", "unrelated.txt"], repo);
    git(["commit", "-q", "-m", "advance main"], repo);
    git(["push", "-q", "origin", "main"], repo);
    rmSync(record.prepared.worktreePath, { recursive: true, force: true });
    const refreshed = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(refreshed.status, JSON.stringify(refreshed)).toBe("ok");
    expect(JSON.parse(readFileSync(recordPath, "utf8"))).toMatchObject({ mergeBase: record.mergeBase });
  });

  test("a branch refresh refuses when the recreated head moved", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(repo, ".review-runs");
    const created = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(created.status, JSON.stringify(created)).toBe("ok");
    const recordPath = runRecordPath(reviewsDir);
    const record = JSON.parse(readFileSync(recordPath, "utf8")) as { mergeBase?: string; head?: string; prepared: { worktreePath: string } };
    const basis = record.mergeBase;
    expect(typeof basis).toBe("string");
    // see packages/commands/src/families/review.impl.ts (pinRange) — the reviewed ref
    // now names a newer commit and the recorded worktree is gone.
    git(["checkout", "-q", "feature/topic"], repo);
    writeFileSync(path.join(repo, "later.txt"), "later topic work\n");
    git(["add", "later.txt"], repo);
    git(["commit", "-q", "-m", "advance topic"], repo);
    git(["push", "-q", "origin", "feature/topic"], repo);
    rmSync(record.prepared.worktreePath, { recursive: true, force: true });
    const refreshed = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(refreshed).toMatchObject({ status: "refused", code: "review.run.material-moved", exitCode: 1 });
    expect(refreshed.details?.recordedBasis).toBe(basis);
    expect(refreshed.details?.recordedHead).toBe(record.head ?? refreshed.details?.recordedHead);
    expect(refreshed.details?.recreatedHead).not.toBe(refreshed.details?.recordedHead);
  });

  test("a same-run reuse pins the recorded basis, not the advanced ref", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(repo, ".review-runs");
    const diffFile = path.join(repo, "changes.diff");
    writeFileSync(diffFile, "diff --git a/x b/x\n");
    const first = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, date: "2026-01-05", diffFile }, ctx);
    expect(first.status, JSON.stringify(first)).toBe("ok");
    const recordPath = runRecordPath(reviewsDir);
    const created = JSON.parse(readFileSync(recordPath, "utf8")) as Record<string, unknown>;
    const basis = created.mergeBase;
    expect(typeof basis).toBe("string");
    writeFileSync(recordPath, JSON.stringify({ ...created, base: "main", head: "feature/topic" }));
    // see packages/commands/src/families/review.impl.ts (pinRange) — main advances by
    // its own commits; the run's saved basis still identifies its comparison.
    git(["checkout", "-q", "main"], repo);
    writeFileSync(path.join(repo, "unrelated.txt"), "later main work\n");
    git(["add", "unrelated.txt"], repo);
    git(["commit", "-q", "-m", "advance main"], repo);
    const reuse = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, date: "2026-01-05", diffFile }, ctx);
    expect(reuse.status, JSON.stringify(reuse)).toBe("ok");
    const after = JSON.parse(readFileSync(recordPath, "utf8")) as Record<string, unknown>;
    expect(after.base).toBe(basis);
    expect(after.mergeBase).toBe(basis);
  });

  test("a refusal after preparation names the material it could not remove", async () => {
    // see packages/commands/src/families/review.impl.ts (unwindPrepared) — a cleanup
    // that cannot run must surface as retained material, never as silence.
    if (typeof process.getuid === "function" && process.getuid() === 0) return;
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(repo, ".review-runs");
    const runDir = path.join(reviewsDir, "2026-01-05-branch-feature-topic");
    const real = ctx.effects.spawn.bind(ctx.effects);
    let realRemovals = 0;
    ctx.effects.spawn = async (request) => {
      // see packages/commands/src/families/review.impl.ts (unwindPrepared) — the lock is
      // simulated before the real command runs, so the material is never removed.
      if (request.argv.includes("worktree") && request.argv.includes("remove")) {
        realRemovals += 1;
        return { exitCode: 1, signal: null, stdout: "", stderr: "worktree is locked" };
      }
      const reply = await real(request);
      // see packages/commands/src/families/process.ts (setupReviewWorktree) — the
      // merge-base probe is the setup's last read, so the material is complete before
      // the root turns read-only and the record write fails.
      if (request.argv.includes("merge-base") && reply.exitCode === 0) {
        try { chmodSync(runDir, 0o555); } catch { }
      }
      return reply;
    };
    try {
      const result = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir, date: "2026-01-05" }, ctx);
      expect(result).toMatchObject({ status: "refused", code: "review.run.record-unwritable", exitCode: 1 });
      expect(Array.isArray(result.details?.retained)).toBe(true);
      expect(String(result.details?.retained)).toContain("worktree ");
      expect(String(result.message)).toContain("Retained:");
      const recovery = String(result.details?.recovery);
      expect(recovery).toContain("mstar review run --target <recorded-target> --reviews-dir <recorded-reviews-dir> --date <recorded-date>");
    } finally {
      // see packages/commands/src/families/review.impl.ts (ensureRunStorage) — the run directory may already be gone after the refusal.
      try { chmodSync(runDir, 0o755); } catch { }
    }
  });

  test("a legacy pin write failure names the trusted root, date and changeset", async () => {
    // see packages/commands/src/families/review.impl.ts (materialRefusal) — the pin
    // write happens inside the run it adopted, so its refusal keeps those coordinates.
    if (typeof process.getuid === "function" && process.getuid() === 0) return;
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(repo, ".review-runs");
    const diffFile = path.join(repo, "changes.diff");
    writeFileSync(diffFile, git(["diff", "main...feature/topic"], repo));
    const created = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, diffFile }, ctx);
    expect(created.status, JSON.stringify(created)).toBe("ok");
    const recordPath = runRecordPath(reviewsDir);
    const record = JSON.parse(readFileSync(recordPath, "utf8")) as Record<string, unknown>;
    const legacy = { ...record, base: "main", head: "feature/topic" };
    delete (legacy as Record<string, unknown>).mergeBase;
    writeFileSync(recordPath, JSON.stringify(legacy));
    const runDir = path.dirname(recordPath);
    chmodSync(runDir, 0o555);
    try {
      const refused = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, diffFile }, ctx);
      expect(refused).toMatchObject({ status: "refused", code: "review.run.record-unwritable", exitCode: 1 });
      const recovery = String(refused.details?.recovery);
      expect(recovery).toContain("mstar review run --target <recorded-target> --reviews-dir <recorded-reviews-dir> --date <recorded-date> --diff-file <existing-diff-path>");
      expect(refused.details?.reviewsDir).toBe(reviewsDir);
    } finally {
      chmodSync(runDir, 0o755);
    }
  });

  test("a retained-material refusal explains how to release it", async () => {
    if (typeof process.getuid === "function" && process.getuid() === 0) return;
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(repo, ".review-runs");
    const runDir = path.join(reviewsDir, "2026-01-05-branch-feature-topic");
    const real = ctx.effects.spawn.bind(ctx.effects);
    let interceptedRemovals = 0;
    ctx.effects.spawn = async (request) => {
      // see packages/commands/src/families/review.impl.ts (unwindPrepared) — the lock is
      // simulated before the real command runs, so the material is never removed.
      if (request.argv.includes("worktree") && request.argv.includes("remove")) {
        interceptedRemovals += 1;
        return { exitCode: 1, signal: null, stdout: "", stderr: "worktree is locked" };
      }
      const reply = await real(request);
      // see packages/commands/src/families/process.ts (setupReviewWorktree) — the
      // merge-base probe is the setup's last read, so the material is complete before
      // the root turns read-only and the record write fails.
      if (request.argv.includes("merge-base") && reply.exitCode === 0) {
        try { chmodSync(runDir, 0o555); } catch { }
      }
      return reply;
    };
    try {
      const result = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir, date: "2026-01-05" }, ctx);
      expect(result).toMatchObject({ status: "refused", code: "review.run.record-unwritable", exitCode: 1 });
      const recovery = String(result.details?.recovery);
      expect(recovery).toContain("git worktree unlock");
      expect(recovery).toContain("git worktree remove --force");
      expect(recovery).toContain("git branch -D");
      const retained = String(result.details?.retained);

      // see packages/commands/src/families/review.impl.ts (unwindPrepared) — the locked
      // removal is answered before the real command runs, so the fixture never deletes
      // the material it claims is retained.
      expect(interceptedRemovals).toBeGreaterThan(0);
      expect(retained.length).toBeGreaterThan(0);
    } finally {
      // see packages/commands/src/families/review.impl.ts (ensureRunStorage) — the run directory may already be gone after the refusal.
      try { chmodSync(runDir, 0o755); } catch { }
    }
  });

  test("a legacy record the saved material cannot prove is refused, never pinned", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(repo, ".review-runs");
    const diffFile = path.join(repo, "changes.diff");
    writeFileSync(diffFile, git(["diff", "main...feature/topic"], repo));
    const created = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, diffFile }, ctx);
    expect(created.status, JSON.stringify(created)).toBe("ok");
    const recordPath = runRecordPath(reviewsDir);
    const record = JSON.parse(readFileSync(recordPath, "utf8")) as Record<string, unknown>;
    const legacy = { ...record, base: "main", head: "feature/topic" };
    delete (legacy as Record<string, unknown>).mergeBase;
    writeFileSync(recordPath, JSON.stringify(legacy));
    // see packages/commands/src/families/review.impl.ts (pinRange) — the saved changeset
    // no longer reproduces from today's refs, so the basis stays unproved.
    writeFileSync(diffFile, "diff --git a/stale b/stale\n");
    const refused = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, diffFile }, ctx);
    expect(refused).toMatchObject({ status: "refused", code: "review.run.comparison-unproven", exitCode: 1 });
    const recovery = String(refused.details?.recovery);
    expect(recovery).toContain("mstar review run --target <recorded-target> --reviews-dir <recorded-reviews-dir> --date <new-date> --diff-file <existing-diff-path>");
    // see packages/commands/src/families/review.impl.ts (pinRange) — the refused record
    // keeps the symbolic pair it had and still carries no proved basis.
    const unchanged = JSON.parse(readFileSync(recordPath, "utf8")) as Record<string, unknown>;
    expect(unchanged.base).toBe("main");
    expect(unchanged.head).toBe("feature/topic");
    expect(unchanged.mergeBase ?? null).toBeNull();
  });

  test("an invalid record's recovery keeps the trusted invocation coordinates", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(repo, ".review-runs");
    const created = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(created.status).toBe("ok");
    const recordPath = runRecordPath(reviewsDir);
    const record = JSON.parse(readFileSync(recordPath, "utf8")) as Record<string, unknown>;
    // see packages/commands/src/families/review.impl.ts (readRecord) — the record's own
    // root is not a recovery coordinate: a corrupt root must not redirect the retry.
    writeFileSync(recordPath, JSON.stringify({ ...record, target: "not-a-target", reviewsDir: "/elsewhere" }));
    const refused = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(refused).toMatchObject({ status: "refused", code: "review.run.record-invalid", exitCode: 1 });
    expect(refused.details?.target).toBe("branch:feature/topic");
    expect(refused.details?.reviewsDir).toBe(reviewsDir);
    expect(refused.details?.date).toBe(String(record.date));
  });

  test("an existing but unwritable run directory refuses before preparing", async () => {
    // see packages/commands/src/families/review.impl.ts (ensureRunStorage) — root
    // bypasses directory permissions, so the fixture would prove nothing there.
    if (typeof process.getuid === "function" && process.getuid() === 0) return;
    const { ctx } = setupRepo();
    const reviewsDir = path.join(ctx.cwd, ".review-runs");
    const runDir = path.join(reviewsDir, "2026-01-05-branch-feature-topic");
    mkdirSync(runDir, { recursive: true });
    chmodSync(runDir, 0o555);
    const adds = countSpawns(ctx, (argv) => argv[0] === "git" && argv[1] === "worktree" && argv[2] === "add");
    try {
      const result = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir, date: "2026-01-05" }, ctx);
      expect(result).toMatchObject({ status: "refused", code: "review.run.storage-unusable", exitCode: 1 });
      expect(adds.count()).toBe(0);
    } finally {
      chmodSync(runDir, 0o755);
    }
  });

  test("a field of an inactive mode is refused before any preparation or record", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(ctx.cwd, ".review-runs");
    const diffFile = path.join(repo, "changes.diff");
    writeFileSync(diffFile, "diff --git a/x b/x\n");
    const worktreeAdds = countSpawns(ctx, (argv) => argv[0] === "git" && argv[1] === "worktree" && argv[2] === "add");

    const foreignRunField = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir, diffFile }, ctx);
    expect(foreignRunField).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(JSON.stringify(foreignRunField.details)).toContain("diffFile");

    const foreignPrepareField = await definition("review.prepare").execute({ diff: true, targetPath: path.join(repo, ".worktrees", "ignored") }, ctx);
    expect(foreignPrepareField).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(JSON.stringify(foreignPrepareField.details)).toContain("targetPath");

    expect(worktreeAdds.count()).toBe(0);
    expect(existsSync(reviewsDir)).toBe(false);
  });

  test("default preparation is rerunnable while its first worktree is retained", async () => {
    const { ctx } = setupRepo();
    const adds = countSpawns(ctx, (argv) => argv[0] === "git" && argv[1] === "worktree" && argv[2] === "add");
    const first = await definition("review.prepare").execute({ branch: "feature/topic" }, ctx);
    expect(first.status, JSON.stringify(first)).toBe("ok");
    const second = await definition("review.prepare").execute({ branch: "feature/topic" }, ctx);
    expect(second.status, JSON.stringify(second)).toBe("ok");
    const firstPath = String(dataOf(first).worktreePath);
    const secondPath = String(dataOf(second).worktreePath);
    expect(secondPath).not.toBe(firstPath);
    expect(existsSync(firstPath)).toBe(true);
    expect(existsSync(secondPath)).toBe(true);
    expect(adds.count()).toBe(2);
  });

  test("an unresolvable diff range is refused and writes no record", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(repo, ".review-runs");
    const diffFile = path.join(repo, "changes.diff");
    writeFileSync(diffFile, "diff --git a/x b/x\n");
    const result = await definition("review.run").execute({ target: "diff:missing-base..HEAD", reviewsDir, diffFile }, ctx);
    expect(result).toMatchObject({ status: "refused", code: "review.run.unresolved-base", exitCode: 1 });
    expect(existsSync(reviewsDir)).toBe(false);
  });

  test("a malformed persisted date refuses with the same-run recovery", async () => {
    const { ctx } = setupRepo();
    const reviewsDir = path.join(ctx.cwd, ".review-runs");
    const created = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(created.status, JSON.stringify(created)).toBe("ok");
    const recordPath = runRecordPath(reviewsDir);
    const record = JSON.parse(readFileSync(recordPath, "utf8")) as Record<string, unknown>;
    writeFileSync(recordPath, JSON.stringify({ ...record, date: "not-a-date" }));
    const refused = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(refused).toMatchObject({ status: "refused", code: "review.run.record-invalid", exitCode: 1 });
    expect(String(refused.details?.recovery)).toContain("--reviews-dir <recorded-reviews-dir>");
    expect(String(refused.details?.recovery)).toContain("--date <recorded-date>");
  });

  test("an unusable run root refuses before any preparation", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(repo, "not-a-directory");
    writeFileSync(reviewsDir, "occupied\n");
    const adds = countSpawns(ctx, (argv) => argv[0] === "git" && argv[1] === "worktree" && argv[2] === "add");
    const result = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(result).toMatchObject({ status: "refused", code: "review.run.storage-unusable", exitCode: 1 });
    expect(adds.count()).toBe(0);
  });

  test("a replayed publication is reconciled before a second review is sent", async () => {
    const ctx = context();
    const bodyFile = path.join(ctx.cwd, "body.md");
    writeFileSync(bodyFile, "Review summary");
    let posted = 0;
    let listed = 0;
    let unknownFirst = false;
    const publisher: ReviewPublisher = {
      async resolve() { return { ok: true, value: { url: "https://forge.example/acme/proj/pull/42", head: "abcdef0123456", base: "1234567" } }; },
      async diff() { throw new Error("fixture has no diff"); },
      async postReview() {
        posted += 1;
        return unknownFirst
          ? { ok: false, failure: { cause: "unknown-outcome", detail: "connection reset", commitId: "abcdef0123456" } }
          : { ok: true, value: { reviewUrl: "https://forge.example/acme/proj/pull/42#review-1" } };
      },
      async findReview() {
        listed += 1;
        // see packages/commands/src/families/pr-review.impl.ts (publicationReceipt) —
        // the forge holds the review the unknown send had already created, and proves
        // absence only while no publication has been attempted.
        if (unknownFirst) return { ok: true, value: undefined };
        return { ok: true, value: posted === 0 ? undefined : { reviewUrl: "https://forge.example/acme/proj/pull/42#review-1" } };
      },
    };
    registerReviewPublisher("review-family-replay", publisher);

    const first = await definition("pr.review.post").execute({ pr: "42", bodyFile, provider: "review-family-replay" }, ctx);
    expect(first).toMatchObject({ command: "pr.review.post", status: "ok" });
    expect(posted).toBe(1);
    // see packages/commands/src/families/pr-review.impl.ts (publicationReceipt) — a completed publication answers a replay from its receipt without a forge call.
    const replay = await definition("pr.review.post").execute({ pr: "42", bodyFile, provider: "review-family-replay" }, ctx);
    expect(replay).toMatchObject({ command: "pr.review.post", status: "ok" });
    expect(replay.status === "ok" ? replay.data : {}).toMatchObject({ posted: false, replay: true });
    expect(posted).toBe(1);
    // see packages/commands/src/families/pr-review.impl.ts (resolvePublicationState) —
    // the completed receipt answers the replay without asking the forge again.
    expect(listed).toBe(1);

    // see packages/commands/src/families/pr-review.impl.ts (publicationReceipt) — an
    // unknown outcome leaves the attempt pending; the next invocation reconciles it
    // against the forge instead of posting again.
    unknownFirst = true;
    writeFileSync(bodyFile, "Review summary unknown path");
    const unknown = await definition("pr.review.post").execute({ pr: "42", bodyFile, provider: "review-family-replay" }, ctx);
    expect(unknown).toMatchObject({ status: "error", code: "pr.review.post.unknown-outcome" });
    unknownFirst = false;
    const reconciled = await definition("pr.review.post").execute({ pr: "42", bodyFile, provider: "review-family-replay" }, ctx);
    expect(reconciled).toMatchObject({ command: "pr.review.post", status: "ok" });
    expect(reconciled.status === "ok" ? reconciled.data : {}).toMatchObject({ posted: false, replay: true });
    expect(listed).toBe(3);
    expect(posted).toBe(2);
  });

  test("a provider refusal keeps the selected action's identity", async () => {
    const ctx = context();
    const bodyFile = path.join(ctx.cwd, "body.md");
    writeFileSync(bodyFile, "Review summary");
    const publisher: ReviewPublisher = {
      async resolve() {
        return { ok: false, refusal: { version: 1, command: "pr-review.post", status: "refused", code: "pr-review.post.unauthorized", exitCode: 1,
          message: "gh pr view failed", details: { recovery: "Run mstar pr-review post --pr <number> --body-file <review-file>." } } };
      },
      async diff() { throw new Error("fixture has no diff"); },
      async postReview() { throw new Error("a lookup refusal must not post"); },
    };
    registerReviewPublisher("review-family-refusal", publisher);
    const refused = await definition("pr.review.post").execute({ pr: "42", bodyFile, provider: "review-family-refusal" }, ctx);
    expect(refused).toMatchObject({ command: "pr.review.post", status: "refused", code: "pr.review.post.unauthorized" });
    expect(String(refused.details?.recovery)).toContain("mstar pr review post");
  });

  test("a replay from another directory is reconciled with the forge", async () => {
    const { repo } = setupRepo();
    mkdirSync(path.join(repo, ".mstar"), { recursive: true });
    const sub = path.join(repo, "sub");
    mkdirSync(sub, { recursive: true });
    const bodyFile = path.join(repo, "body.md");
    writeFileSync(bodyFile, "Review summary");
    let posted = 0;
    let scans = 0;
    const publisher: ReviewPublisher = {
      async resolve() { return { ok: true, value: { url: "https://forge.example/acme/proj/pull/42", head: "abcdef0123456", base: "1234567" } }; },
      async diff() { throw new Error("fixture has no diff"); },
      async postReview() { posted += 1; return { ok: true, value: { reviewUrl: "https://forge.example/acme/proj/pull/42#review-1" } }; },
      async findReview() {
        scans += 1;
        return { ok: true, value: posted === 0 ? undefined : { reviewUrl: "https://forge.example/acme/proj/pull/42#review-1" } };
      },
    };
    registerReviewPublisher("review-family-crossdir", publisher);
    // see packages/commands/src/families/pr-review.impl.ts (publicationReceipt) — the
    // receipt lives in the shared harness root, so a subdirectory run finds it; when
    // it does not, the forge answers before anything is sent again.
    const first = await definition("pr.review.post").execute({ pr: "42", bodyFile, provider: "review-family-crossdir" }, context(repo));
    expect(first).toMatchObject({ command: "pr.review.post", status: "ok" });
    expect(posted).toBe(1);
    const second = await definition("pr.review.post").execute({ pr: "42", bodyFile, provider: "review-family-crossdir" }, context(sub));
    expect(second).toMatchObject({ command: "pr.review.post", status: "ok" });
    expect(second.status === "ok" ? second.data : {}).toMatchObject({ posted: false, replay: true });
    expect(posted).toBe(1);
  });

  test("an unreconcilable pending publication names both supported answers", async () => {
    const ctx = context();
    const bodyFile = path.join(ctx.cwd, "body.md");
    writeFileSync(bodyFile, "Review summary pending");
    let posted = 0;
    const publisher: ReviewPublisher = {
      async resolve() { return { ok: true, value: { url: "https://forge.example/acme/proj/pull/42", head: "abcdef0123456", base: "1234567" } }; },
      async diff() { throw new Error("fixture has no diff"); },
      async postReview() {
        posted += 1;
        return posted === 1
          ? { ok: false, failure: { cause: "unknown-outcome", detail: "connection reset", commitId: "abcdef0123456" } }
          : { ok: true, value: { reviewUrl: "https://forge.example/acme/proj/pull/42#review-1" } };
      },
    };
    registerReviewPublisher("review-family-pending", publisher);
    const unknown = await definition("pr.review.post").execute({ pr: "42", bodyFile, provider: "review-family-pending" }, ctx);
    expect(unknown).toMatchObject({ status: "error", code: "pr.review.post.unknown-outcome" });

    // see packages/commands/src/families/pr-review.impl.ts (resolvePublicationState) —
    // the publisher cannot list reviews, so the refusal names the only two supported
    // answers and keeps the selected inputs.
    const refused = await definition("pr.review.post").execute({ pr: "42", bodyFile, provider: "review-family-pending" }, ctx);
    expect(refused).toMatchObject({ command: "pr.review.post", status: "refused", code: "pr.review.post.replay-unverified" });
    const recovery = String(refused.details?.recovery);
    expect(recovery).toContain("--replay present");
    expect(recovery).toContain("--replay absent");
    expect(refused.details?.provider).toBe("review-family-pending");
    expect(posted).toBe(1);

    const present = await definition("pr.review.post").execute({ pr: "42", bodyFile, provider: "review-family-pending", replay: "present", replayHead: "abcdef0123456" }, ctx);
    expect(present).toMatchObject({ command: "pr.review.post", status: "ok" });
    expect(present.status === "ok" ? present.data : {}).toMatchObject({ posted: false, replay: true });
    expect(posted).toBe(1);
  });

  test("an explicit replay answer decides before any local receipt", async () => {
    const publisher = (): ReviewPublisher & { posted: number } => {
      const self = {
        posted: 0,
        async resolve() { return { ok: true, value: { url: "https://forge.example/acme/proj/pull/42", head: "abcdef0123456", base: "1234567" } }; },
        async diff() { throw new Error("fixture has no diff"); },
        async postReview() { self.posted += 1; return { ok: true, value: { reviewUrl: "https://forge.example/acme/proj/pull/42#review-1" } }; },
      };
      return self;
    };

    // see packages/commands/src/families/pr-review.impl.ts (resolvePublicationState) —
    // `present` is the operator's proof of an unknown-outcome send: no receipt is
    // needed and no review is posted.
    const presentCtx = context();
    const presentPublisher = publisher();
    registerReviewPublisher("review-family-present", presentPublisher);
    const presentBody = path.join(presentCtx.cwd, "body.md");
    writeFileSync(presentBody, "Review summary present");
    const present = await definition("pr.review.post").execute({ pr: "42", bodyFile: presentBody, provider: "review-family-present", replay: "present", replayHead: "abcdef0123456" }, presentCtx);
    expect(present).toMatchObject({ command: "pr.review.post", status: "ok" });
    expect(present.status === "ok" ? present.data : {}).toMatchObject({ posted: false, replay: true });
    expect(presentPublisher.posted).toBe(0);

    // see packages/commands/src/families/pr-review.impl.ts (resolvePublicationState) —
    // `absent` overrides a completed receipt: the operator inspected the forge and the
    // corrected publication must be sent.
    const absentCtx = context();
    const absentPublisher = publisher();
    registerReviewPublisher("review-family-absent", absentPublisher);
    const absentBody = path.join(absentCtx.cwd, "body.md");
    writeFileSync(absentBody, "Review summary absent");
    const first = await definition("pr.review.post").execute({ pr: "42", bodyFile: absentBody, provider: "review-family-absent" }, absentCtx);
    expect(first).toMatchObject({ command: "pr.review.post", status: "ok" });
    expect(absentPublisher.posted).toBe(1);
    const absent = await definition("pr.review.post").execute({ pr: "42", bodyFile: absentBody, provider: "review-family-absent", replay: "absent", replayHead: "abcdef0123456" }, absentCtx);
    expect(absent).toMatchObject({ command: "pr.review.post", status: "ok" });
    expect(absent.status === "ok" ? absent.data : {}).toMatchObject({ posted: true });
    expect(absentPublisher.posted).toBe(2);
  });

  test("a relative preparation destination resolves from the invocation directory", async () => {
    const { repo, ctx } = setupRepo();
    const prepared = await definition("review.prepare").execute({ branch: "feature/topic", targetPath: "review-relative" }, ctx);
    expect(prepared.status, JSON.stringify(prepared)).toBe("ok");
    expect(String(dataOf(prepared).worktreePath)).toBe(path.join(repo, "review-relative"));
  });

  test("the unverified replay keeps the original provider and findings", async () => {
    const { repo } = setupRepo();
    const bodyFile = path.join(repo, "body.md");
    writeFileSync(bodyFile, "## Summary\nunchanged payload\n");
    const findingsFile = path.join(repo, "findings.json");
    writeFileSync(findingsFile, JSON.stringify([{ path: "src/x.ts", line: 3, body: "note" }]));
    registerReviewPublisher("review-family-identity", {
      async use() { return {}; },
      async resolve() { return { ok: true as const, value: { url: "https://github.com/o/r/pull/42", head: "abcdef0123456", base: "main" } }; },
      async view() { throw new Error("fixture view is unused"); },
      async post() { return { ok: false as const, failure: { cause: "unknown-outcome" as const, detail: "connection reset", commitId: "abcdef0123456" } }; },
      async findReview() { throw new Error("the forge cannot be read"); },
    } as ReviewPublisher);
    const { ctx } = setupRepo();
    const result = await definition("pr.review.post").execute({ pr: "42", bodyFile, findings: findingsFile, provider: "review-family-identity" }, ctx);
    expect(result).toMatchObject({ status: "refused", code: "pr.review.post.replay-unverified", exitCode: 1 });
    expect(result.details?.provider).toBe("review-family-identity");
    expect(result.details?.findings).toBe(findingsFile);
    expect(result.details?.bodyFile).toBe(bodyFile);
    const recovery = String(result.details?.recovery);
    expect(recovery).toContain("mstar pr review post");
    expect(recovery).toContain("--provider <id>");
    expect(recovery).toContain("--findings <file.json>");
    expect(recovery).toContain("--replay-head <sha> --replay absent");
  });

  test("--replay-head without --replay is an incomplete request", async () => {
    const { repo } = setupRepo();
    const bodyFile = path.join(repo, "body.md");
    writeFileSync(bodyFile, "## Summary\nunchanged payload\n");
    const { ctx } = setupRepo();
    const result = await definition("pr.review.post").execute({ pr: "42", bodyFile, replayHead: "abcdef0123456" }, ctx);
    expect(result).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(String(result.message)).toContain("--replay-head requires --replay");
  });

  test("a replay bound to another head cannot complete this head's receipt", async () => {
    const { repo } = setupRepo();
    const bodyFile = path.join(repo, "body.md");
    writeFileSync(bodyFile, "## Summary\nunchanged payload\n");
    let posted = 0;
    registerReviewPublisher("review-family-bound", {
      async use() { return {}; },
      async resolve() { return { ok: true as const, value: { url: "https://github.com/o/r/pull/42", head: "abcdef0123456", base: "main" } }; },
      async view() { throw new Error("fixture view is unused"); },
      async post() { posted += 1; return { ok: true as const, value: { reviewUrl: "https://github.com/o/r/pull/42#review-1" } }; },
      async findReview() { return { ok: true as const, value: undefined }; },
    } as ReviewPublisher);
    const { ctx } = setupRepo();
    const refuse = await definition("pr.review.post").execute({
      pr: "42", bodyFile, provider: "review-family-bound", replay: "present", replayHead: "f".repeat(40),
    }, ctx);
    expect(refuse).toMatchObject({ status: "refused", code: "pr.review.post.replay-head-mismatch", exitCode: 1 });
    expect(refuse.details?.currentHead).toBe("abcdef0123456");
    const mismatchRecovery = String(refuse.details?.recovery);
    // see packages/commands/src/families/pr-review.impl.ts (execute) — the mismatch
    // answer is one complete runnable command carrying the inspected head, the
    // original provider/findings and the same --replay answer.
    expect(mismatchRecovery).toContain("mstar pr review post --pr <number> --body-file <review.md> --provider <id> --findings <file.json> --replay-head <sha> --replay <present|absent>");
    expect(mismatchRecovery).toContain("Omit --findings when the publication has none.");
    expect(posted).toBe(0);
    // see packages/commands/src/families/pr-review.impl.ts (execute) — the same answer
    // bound to the resolved head completes the receipt without a second publication.
    const matched = await definition("pr.review.post").execute({
      pr: "42", bodyFile, provider: "review-family-bound", replay: "present", replayHead: "abcdef0123456",
    }, ctx);
    expect(matched.status).toBe("ok");
    expect(posted).toBe(0);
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
