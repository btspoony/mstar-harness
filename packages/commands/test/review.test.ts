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
    async startView() { throw new Error("not used"); },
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

const recordOf = (reviewsDir: string) => JSON.parse(readFileSync(runRecordPath(reviewsDir), "utf8")) as Record<string, unknown>;
const schemaKeys = (input: unknown) => input instanceof z.ZodObject ? Object.keys(input.shape).sort() : [];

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

function definitionForArgv(argv: readonly string[]): CommandDefinition {
  const segments = argv[0] === "mstar" ? argv.slice(1) : argv;
  const found = getCommandDefinitions().find((entry) => entry.cli.path.every((segment, index) => segments[index] === segment));
  if (found === undefined) throw new Error(`no command for ${argv.join(" ")}`);
  return found;
}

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

async function expectExecutableNext(argv: readonly string[][], ctx: InvocationContext): Promise<void> {
  expect(argv.length).toBeGreaterThan(0);
  for (const entry of argv) {
    const target = definitionForArgv(entry);
    const result = await target.execute(inputFromArgv(entry, target), ctx);
    expect([entry.join(" "), result.status]).toEqual([entry.join(" "), "ok"]);
  }
}

function lockRemovalAndChmod(ctx: InvocationContext, runDir: string): () => number {
  const real = ctx.effects.spawn.bind(ctx.effects);
  let intercepted = 0;
  ctx.effects.spawn = async (request) => {
    if (request.argv.includes("worktree") && request.argv.includes("remove")) {
      intercepted += 1;
      return { exitCode: 1, signal: null, stdout: "", stderr: "worktree is locked" };
    }
    const reply = await real(request);
    if (request.argv.includes("merge-base") && reply.exitCode === 0) {
      try { chmodSync(runDir, 0o555); } catch {}
    }
    return reply;
  };
  return () => intercepted;
}

describe("review command family", () => {
  test("publishes canonical ids, matching schemas/CLI fields, and read-only effect boundaries", () => {
    const canonical: ReadonlyArray<readonly [string, readonly string[]]> = [
      ["review.prepare", ["review", "prepare"]],
      ["review.size", ["review", "size"]],
      ["review.seat-prompt", ["review", "seat-prompt"]],
      ["review.budget", ["review", "budget"]],
      ["review.tally", ["review", "tally"]],
      ["review.report-path", ["review", "report-path"]],
      ["review.verify", ["review", "verify"]],
      ["pr.review.post", ["pr", "review", "post"]],
    ];
    for (const [id, cliPath] of canonical) {
      const current = definition(id);
      expect(current.cli.path, id).toEqual(cliPath);
      expect(schemaKeys(current.input), id).toEqual(
        [...current.cli.arguments.map((a) => a.key), ...current.cli.options.map((o) => o.key)].sort(),
      );
    }
    expect(definition("review.run").cli.path).toEqual(["review", "run"]);
    expect(schemaKeys(definition("review.run").input)).toEqual(["date", "diffFile", "reviewsDir", "target", "tier"]);

    const mergeGate = definition("pr.merge-gate");
    expect(mergeGate.effects).toEqual(["read", "validate", "process", "service"]);
    expect(mergeGate.effects).not.toContain("write");
    expect(mergeGate.description).toContain("not a review action");
    for (const id of ["review.run", "review.prepare", "review.size", "review.seat-prompt", "review.budget", "review.tally", "review.report-path", "review.verify"]) {
      expect(definition(id).effects, id).not.toContain("service");
    }
  });

  test("refuses sibling fields and inactive-mode fields before spawning", async () => {
    const ctx = context();
    const called = countSpawns(ctx, () => true);
    expect(await definition("review.size").execute({ base: "main", head: "HEAD", findings: "findings.json" }, ctx)).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(await definition("pr.review.post").execute({ pr: "42", bodyFile: "body.md", confirm: "threads.json" }, ctx)).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });

    const reviewsDir = path.join(ctx.cwd, ".review-runs");
    const diffFile = path.join(ctx.cwd, "changes.diff");
    writeFileSync(diffFile, "diff --git a/x b/x\n");
    expect(await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir, diffFile }, ctx)).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(await definition("review.prepare").execute({ diff: true, targetPath: path.join(ctx.cwd, ".worktrees", "ignored") }, ctx)).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(called.count()).toBe(0);
    expect(existsSync(reviewsDir)).toBe(false);
  });

  test("run prepares branch target once, reuses record, survives missing root/date, refuses corrupt/invalid records, and runs next[]", async () => {
    const { ctx } = setupRepo();
    const reviewsDir = path.join(ctx.cwd, ".review-runs");
    const adds = countSpawns(ctx, (argv) => argv[0] === "git" && argv[1] === "worktree" && argv[2] === "add");

    const first = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    const handle = dataOf(first);
    expect(handle).toMatchObject({ target: "branch:feature/topic", status: "prepared" });
    const prepared = handle.prepared as { worktreePath: string; diffFile: string | null };
    expect(existsSync(prepared.worktreePath)).toBe(true);
    expect(adds.count()).toBe(1);
    expect(first.next?.map((argv) => argv.slice(0, 3).join(" "))).toEqual(["mstar review size", "mstar review report-path", "mstar review budget"]);
    expect(first.next?.[1]).toContain(reviewsDir);
    expect(first.next?.[1]).toContain(String(handle.date));
    await expectExecutableNext(first.next ?? [], ctx);

    const second = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(adds.count()).toBe(1);
    expect(dataOf(second)).toEqual(handle);
    expect(JSON.stringify(second)).not.toContain("posted");
    expect(second.next?.some((argv) => argv.includes("merge-gate") || argv.includes("post"))).toBe(false);

    const recordPath = runRecordPath(reviewsDir);
    const legacy = JSON.parse(readFileSync(recordPath, "utf8")) as Record<string, unknown>;
    delete legacy.reviewsDir;
    delete legacy.date;
    writeFileSync(recordPath, JSON.stringify(legacy));
    const reread = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(dataOf(reread)).toMatchObject({ reviewsDir, date: handle.date, runDir: handle.runDir, target: "branch:feature/topic" });
    const persisted = JSON.parse(readFileSync(recordPath, "utf8")) as Record<string, unknown>;
    expect(Object.hasOwn(persisted, "reviewsDir")).toBe(false);
    expect(Object.hasOwn(persisted, "date")).toBe(false);

    writeFileSync(recordPath, "{");
    const corrupt = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(corrupt).toMatchObject({ status: "refused", code: "review.run.record-unreadable", exitCode: 1 });
    expect(String(corrupt.details?.recovery)).toContain("remove the record file named in the message");

    writeFileSync(recordPath, JSON.stringify({ ...legacy, prepared: null, diffFile: null }));
    const invalid = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(invalid).toMatchObject({ status: "refused", code: "review.run.record-invalid", exitCode: 1 });
    expect(String(invalid.details?.recovery)).toContain("--reviews-dir <recorded-reviews-dir>");
    expect(String(invalid.details?.recovery)).toContain("For a pr or branch target");

    writeFileSync(recordPath, JSON.stringify({ ...legacy, target: "not-a-target", reviewsDir: "/elsewhere" }));
    const untrusted = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(untrusted).toMatchObject({ status: "refused", code: "review.run.record-invalid", exitCode: 1 });
    expect(untrusted.details).toMatchObject({ target: "branch:feature/topic", reviewsDir, date: handle.date });

    writeFileSync(recordPath, JSON.stringify({ ...legacy, date: "not-a-date" }));
    const badDate = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(badDate).toMatchObject({ status: "refused", code: "review.run.record-invalid", exitCode: 1 });
    expect(String(badDate.details?.recovery)).toContain("--date <recorded-date>");
  }, { timeout: 30_000 });

  test("prepare reruns independently (incl. relative destination) without creating a run record", async () => {
    const { repo, ctx } = setupRepo();
    const adds = countSpawns(ctx, (argv) => argv[0] === "git" && argv[1] === "worktree" && argv[2] === "add");
    const first = await definition("review.prepare").execute({ branch: "feature/topic" }, ctx);
    const second = await definition("review.prepare").execute({ branch: "feature/topic" }, ctx);
    expect(first.status).toBe("ok");
    expect(second.status).toBe("ok");
    expect(String(dataOf(second).worktreePath)).not.toBe(String(dataOf(first).worktreePath));
    expect(adds.count()).toBe(2);

    const relative = await definition("review.prepare").execute({ branch: "feature/topic", targetPath: "review-relative" }, ctx);
    expect(String(dataOf(relative).worktreePath)).toBe(path.join(repo, "review-relative"));
    expect(existsSync(path.join(repo, ".review-runs"))).toBe(false);
  }, { timeout: 30_000 });

  test("diff runs require diffFile, execute next[], pin commits/legacy records, and refuse missing/swapped/unproven/unresolved changesets", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(repo, ".review-runs");
    expect(await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir }, ctx)).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(existsSync(reviewsDir)).toBe(false);

    const diff = git(["diff", "main...feature/topic"], repo);
    const diffFile = path.join(repo, "changes.diff");
    writeFileSync(diffFile, diff);
    expect(await definition("review.run").execute({ target: "diff:missing-base..HEAD", reviewsDir, diffFile }, ctx)).toMatchObject({ status: "refused", code: "review.run.unresolved-base", exitCode: 1 });
    expect(existsSync(reviewsDir)).toBe(false);

    const created = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, date: "2026-01-05", diffFile }, ctx);
    expect(created.status).toBe("ok");
    const headSha = git(["rev-parse", "feature/topic"], repo);
    const baseSha = git(["rev-parse", "main"], repo);
    const basis = git(["merge-base", "main", "feature/topic"], repo);
    expect(recordOf(reviewsDir)).toMatchObject({ base: baseSha, head: headSha, diffFile });
    expect(created.next?.[0]).toEqual(expect.arrayContaining(["--base", baseSha, "--head", headSha]));
    expect(created.next?.[1]).toEqual(expect.arrayContaining(["--target", `diff:${headSha}`]));
    await expectExecutableNext(created.next ?? [], ctx);

    const other = path.join(repo, "other.diff");
    writeFileSync(other, "diff --git a/y b/y\n");
    const swapped = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, date: "2026-01-05", diffFile: other }, ctx);
    expect(swapped).toMatchObject({ status: "refused", code: "review.run.comparison-moved", exitCode: 1 });
    expect(String(swapped.details?.recovery)).toContain("--date <new-date> --diff-file <existing-diff-path>");
    expect(recordOf(reviewsDir)).toMatchObject({ diffFile });
    const recordPath = runRecordPath(reviewsDir);
    const baseRecord = JSON.parse(readFileSync(recordPath, "utf8")) as Record<string, unknown>;
    expect((await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, date: "2026-06-01", diffFile: other }, ctx)).status).toBe("ok");
    const legacyNoBasis = { ...baseRecord, base: "main", head: "feature/topic" };
    delete legacyNoBasis.mergeBase;
    writeFileSync(recordPath, JSON.stringify(legacyNoBasis));
    writeFileSync(diffFile, "diff --git a/stale b/stale\n");
    const unproven = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, date: "2026-01-05", diffFile }, ctx);
    expect(unproven).toMatchObject({ status: "refused", code: "review.run.comparison-unproven", exitCode: 1 });
    expect(JSON.parse(readFileSync(recordPath, "utf8"))).toMatchObject({ base: "main", head: "feature/topic" });

    writeFileSync(diffFile, diff);
    const derived = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, date: "2026-01-05", diffFile }, ctx);
    expect(derived.status).toBe("ok");
    expect(JSON.parse(readFileSync(recordPath, "utf8"))).toMatchObject({ base: basis, mergeBase: basis, head: headSha });

    rmSync(diffFile);
    expect(await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, date: "2026-01-05" }, ctx)).toMatchObject({ status: "refused", code: "review.run.diff-file-missing", exitCode: 1 });

    writeFileSync(diffFile, diff);
    git(["checkout", "-q", "main"], repo);
    writeFileSync(path.join(repo, "later.txt"), "later\n");
    git(["add", "later.txt"], repo);
    git(["commit", "-q", "-m", "advance main"], repo);
    writeFileSync(recordPath, JSON.stringify({ ...baseRecord, base: "main", head: "feature/topic" }));
    expect((await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir, date: "2026-01-05", diffFile }, ctx)).status).toBe("ok");
    expect(JSON.parse(readFileSync(recordPath, "utf8"))).toMatchObject({ base: basis, mergeBase: basis });
  }, { timeout: 30_000 });

  test("run enforces tier/target mismatch, refreshes on base advance, and refuses refresh on head move", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(ctx.cwd, ".review-runs");
    const created = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir, tier: "deep" }, ctx);
    expect(created.status).toBe("ok");
    expect(await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir, tier: "quick" }, ctx)).toMatchObject({ status: "refused", code: "review.run.tier-mismatch", exitCode: 1 });
    const collided = await definition("review.run").execute({ target: "branch:feature-topic", reviewsDir }, ctx);
    expect(collided).toMatchObject({ status: "refused", code: "review.run.target-mismatch", exitCode: 1, details: { recordedTarget: "branch:feature/topic" } });

    const recordPath = runRecordPath(reviewsDir);
    const record = JSON.parse(readFileSync(recordPath, "utf8")) as { mergeBase: string; head: string; prepared: { worktreePath: string } };
    git(["checkout", "-q", "main"], repo);
    writeFileSync(path.join(repo, "unrelated.txt"), "main advance\n");
    git(["add", "unrelated.txt"], repo);
    git(["commit", "-q", "-m", "advance main"], repo);
    git(["push", "-q", "origin", "main"], repo);
    rmSync(record.prepared.worktreePath, { recursive: true, force: true });

    const refreshed = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(refreshed.status).toBe("ok");
    const nextWorktree = (dataOf(refreshed).prepared as { worktreePath: string }).worktreePath;
    expect(nextWorktree).not.toBe(record.prepared.worktreePath);
    expect(recordOf(reviewsDir)).toMatchObject({ mergeBase: record.mergeBase });

    git(["checkout", "-q", "feature/topic"], repo);
    writeFileSync(path.join(repo, "later.txt"), "topic advance\n");
    git(["add", "later.txt"], repo);
    git(["commit", "-q", "-m", "advance topic"], repo);
    git(["push", "-q", "origin", "feature/topic"], repo);
    rmSync(nextWorktree, { recursive: true, force: true });

    const moved = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir }, ctx);
    expect(moved).toMatchObject({ status: "refused", code: "review.run.material-moved", exitCode: 1, details: { recordedBasis: record.mergeBase, recordedHead: record.head } });
    expect(moved.details?.recreatedHead).not.toBe(record.head);
  }, { timeout: 30_000 });

  test("an unrelated range is refused instead of advertising a failing size", async () => {
    const { repo, ctx } = setupRepo();
    const reviewsDir = path.join(repo, ".review-runs");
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

  test("unusable storage, unwritable run dir, retained material, and legacy pin write failure refuse with recovery", async () => {
    const { repo, ctx } = setupRepo();
    const fileRoot = path.join(repo, "not-a-directory");
    writeFileSync(fileRoot, "occupied\n");
    const adds = countSpawns(ctx, (argv) => argv[0] === "git" && argv[1] === "worktree" && argv[2] === "add");
    expect(await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir: fileRoot }, ctx)).toMatchObject({ status: "refused", code: "review.run.storage-unusable", exitCode: 1 });
    expect(adds.count()).toBe(0);

    if (typeof process.getuid === "function" && process.getuid() === 0) return;

    const reviewsDir = path.join(ctx.cwd, ".review-runs");
    const preRunDir = path.join(reviewsDir, "2026-01-05-branch-feature-topic");
    mkdirSync(preRunDir, { recursive: true });
    chmodSync(preRunDir, 0o555);
    try {
      expect(await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir, date: "2026-01-05" }, ctx)).toMatchObject({ status: "refused", code: "review.run.storage-unusable", exitCode: 1 });
    } finally {
      chmodSync(preRunDir, 0o755);
    }

    const retainedCase = setupRepo();
    const retDir = path.join(retainedCase.repo, ".review-runs");
    const retRunDir = path.join(retDir, "2026-01-05-branch-feature-topic");
    const removals = lockRemovalAndChmod(retainedCase.ctx, retRunDir);
    try {
      const result = await definition("review.run").execute({ target: "branch:feature/topic", reviewsDir: retDir, date: "2026-01-05" }, retainedCase.ctx);
      expect(result).toMatchObject({ status: "refused", code: "review.run.record-unwritable", exitCode: 1 });
      expect(String(result.message)).toContain("Retained:");
      expect(String(result.details?.retained)).toContain("worktree ");
      const recovery = String(result.details?.recovery);
      expect(recovery).toContain("git worktree unlock");
      expect(recovery).toContain("git worktree remove --force");
      expect(recovery).toContain("git branch -D");
      expect(removals()).toBeGreaterThan(0);
    } finally {
      try { chmodSync(retRunDir, 0o755); } catch {}
    }

    const pinCase = setupRepo();
    const pinDir = path.join(pinCase.repo, ".review-runs");
    const diffFile = path.join(pinCase.repo, "changes.diff");
    writeFileSync(diffFile, git(["diff", "main...feature/topic"], pinCase.repo));
    expect((await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir: pinDir, diffFile }, pinCase.ctx)).status).toBe("ok");
    const recPath = runRecordPath(pinDir);
    const rec = JSON.parse(readFileSync(recPath, "utf8")) as Record<string, unknown>;
    delete rec.mergeBase;
    writeFileSync(recPath, JSON.stringify({ ...rec, base: "main", head: "feature/topic" }));
    const recDir = path.dirname(recPath);
    chmodSync(recDir, 0o555);
    try {
      const refused = await definition("review.run").execute({ target: "diff:main..feature/topic", reviewsDir: pinDir, diffFile }, pinCase.ctx);
      expect(refused).toMatchObject({ status: "refused", code: "review.run.record-unwritable", exitCode: 1 });
      expect(refused.details?.reviewsDir).toBe(pinDir);
      expect(String(refused.details?.recovery)).toContain("--diff-file <existing-diff-path>");
    } finally {
      chmodSync(recDir, 0o755);
    }
  }, { timeout: 30_000 });

  test("pr.review.post replay, reconciliation, cross-dir receipt, provider refusal, and --replay-head guards", async () => {
    const ctx = context();
    const bodyFile = path.join(ctx.cwd, "body.md");
    writeFileSync(bodyFile, "Review summary");
    let posted = 0;
    let listed = 0;
    let unknownFirst = false;
    registerReviewPublisher("review-family-replay", {
      async resolve() { return { ok: true, value: { url: "https://forge.example/acme/proj/pull/42", head: "abcdef0123456", base: "1234567" } }; },
      async diff() { throw new Error("unused"); },
      async postReview() {
        posted += 1;
        return unknownFirst
          ? { ok: false, failure: { cause: "unknown-outcome", detail: "reset", commitId: "abcdef0123456" } }
          : { ok: true, value: { reviewUrl: "https://forge.example/acme/proj/pull/42#review-1" } };
      },
      async findReview() {
        listed += 1;
        return unknownFirst ? { ok: true, value: undefined } : { ok: true, value: posted === 0 ? undefined : { reviewUrl: "https://forge.example/acme/proj/pull/42#review-1" } };
      },
    });
    expect(await definition("pr.review.post").execute({ pr: "42", bodyFile, provider: "review-family-replay" }, ctx)).toMatchObject({ status: "ok" });
    expect(await definition("pr.review.post").execute({ pr: "42", bodyFile, provider: "review-family-replay" }, ctx)).toMatchObject({ status: "ok", data: { posted: false, replay: true } });
    expect(listed).toBe(1);
    unknownFirst = true;
    writeFileSync(bodyFile, "Review summary unknown path");
    expect(await definition("pr.review.post").execute({ pr: "42", bodyFile, provider: "review-family-replay" }, ctx)).toMatchObject({ status: "error", code: "pr.review.post.unknown-outcome" });
    unknownFirst = false;
    expect(await definition("pr.review.post").execute({ pr: "42", bodyFile, provider: "review-family-replay" }, ctx)).toMatchObject({ status: "ok", data: { posted: false, replay: true } });
    expect(posted).toBe(2);

    registerReviewPublisher("review-family-refusal", {
      async resolve() {
        return { ok: false, refusal: { version: 1, command: "pr.review.post", status: "refused", code: "pr.review.post.unauthorized", exitCode: 1, message: "gh failed", details: { recovery: "Run mstar pr review post --pr <number> --body-file <review-file>." } } };
      },
      async diff() { throw new Error("unused"); },
      async postReview() { throw new Error("must not post"); },
    });
    expect(await definition("pr.review.post").execute({ pr: "42", bodyFile, provider: "review-family-refusal" }, ctx)).toMatchObject({ command: "pr.review.post", status: "refused", code: "pr.review.post.unauthorized" });

    const { repo } = setupRepo();
    mkdirSync(path.join(repo, ".mstar"), { recursive: true });
    const sub = path.join(repo, "sub");
    mkdirSync(sub, { recursive: true });
    const crossBody = path.join(repo, "body.md");
    writeFileSync(crossBody, "Cross-dir summary");
    let crossPosted = 0;
    registerReviewPublisher("review-family-crossdir", {
      async resolve() { return { ok: true, value: { url: "https://forge.example/acme/proj/pull/42", head: "abcdef0123456", base: "1234567" } }; },
      async diff() { throw new Error("unused"); },
      async postReview() { crossPosted += 1; return { ok: true, value: { reviewUrl: "https://forge.example/acme/proj/pull/42#review-1" } }; },
      async findReview() { return { ok: true, value: crossPosted === 0 ? undefined : { reviewUrl: "https://forge.example/acme/proj/pull/42#review-1" } }; },
    });
    expect((await definition("pr.review.post").execute({ pr: "42", bodyFile: crossBody, provider: "review-family-crossdir" }, context(repo))).status).toBe("ok");
    expect(await definition("pr.review.post").execute({ pr: "42", bodyFile: crossBody, provider: "review-family-crossdir" }, context(sub))).toMatchObject({ status: "ok", data: { posted: false, replay: true } });
    expect(crossPosted).toBe(1);

    let pendingPosted = 0;
    const pendingBody = path.join(ctx.cwd, "pending.md");
    writeFileSync(pendingBody, "Review summary pending");
    registerReviewPublisher("review-family-pending", {
      async resolve() { return { ok: true, value: { url: "https://forge.example/acme/proj/pull/42", head: "abcdef0123456", base: "1234567" } }; },
      async diff() { throw new Error("unused"); },
      async postReview() { pendingPosted += 1; return { ok: false, failure: { cause: "unknown-outcome", detail: "reset", commitId: "abcdef0123456" } }; },
    });
    expect(await definition("pr.review.post").execute({ pr: "42", bodyFile: pendingBody, provider: "review-family-pending" }, ctx)).toMatchObject({ status: "error", code: "pr.review.post.unknown-outcome" });
    const unverified = await definition("pr.review.post").execute({ pr: "42", bodyFile: pendingBody, provider: "review-family-pending" }, ctx);
    expect(unverified).toMatchObject({ status: "refused", code: "pr.review.post.replay-unverified", details: { provider: "review-family-pending" } });
    expect(String(unverified.details?.recovery)).toContain("--replay present");
    expect(String(unverified.details?.recovery)).toContain("--replay absent");
    expect(await definition("pr.review.post").execute({ pr: "42", bodyFile: pendingBody, provider: "review-family-pending", replay: "present", replayHead: "abcdef0123456" }, ctx)).toMatchObject({ status: "ok", data: { posted: false, replay: true } });
    expect(pendingPosted).toBe(1);

    const makeReplayPub = () => {
      const self = {
        posted: 0,
        async resolve() { return { ok: true as const, value: { url: "https://forge.example/acme/proj/pull/42", head: "abcdef0123456", base: "1234567" } }; },
        async diff() { throw new Error("unused"); },
        async postReview() { self.posted += 1; return { ok: true as const, value: { reviewUrl: "https://forge.example/acme/proj/pull/42#review-1" } }; },
      };
      return self;
    };
    const absentPub = makeReplayPub();
    registerReviewPublisher("review-family-absent", absentPub);
    const absentBody = path.join(ctx.cwd, "absent.md");
    writeFileSync(absentBody, "Review summary absent");
    expect((await definition("pr.review.post").execute({ pr: "42", bodyFile: absentBody, provider: "review-family-absent" }, ctx)).status).toBe("ok");
    expect(await definition("pr.review.post").execute({ pr: "42", bodyFile: absentBody, provider: "review-family-absent", replay: "absent", replayHead: "abcdef0123456" }, ctx)).toMatchObject({ status: "ok", data: { posted: true } });
    expect(absentPub.posted).toBe(2);

    const findingsFile = path.join(repo, "findings.json");
    writeFileSync(findingsFile, JSON.stringify([{ path: "src/x.ts", line: 3, body: "note" }]));
    registerReviewPublisher("review-family-identity", {
      async resolve() { return { ok: true, value: { url: "https://github.com/o/r/pull/42", head: "abcdef0123456", base: "main" } }; },
      async diff() { throw new Error("unused"); },
      async postReview() { return { ok: false, failure: { cause: "unknown-outcome", detail: "reset", commitId: "abcdef0123456" } }; },
      async findReview() { throw new Error("unreadable"); },
    });
    const identity = await definition("pr.review.post").execute({ pr: "42", bodyFile: crossBody, findings: findingsFile, provider: "review-family-identity" }, ctx);
    expect(identity).toMatchObject({ status: "refused", code: "pr.review.post.replay-unverified", details: { provider: "review-family-identity", findings: findingsFile, bodyFile: crossBody } });
    expect(String(identity.details?.recovery)).toContain("--findings <file.json>");

    expect(await definition("pr.review.post").execute({ pr: "42", bodyFile: crossBody, replayHead: "abcdef0123456" }, ctx)).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2, message: expect.stringContaining("--replay-head requires --replay") });

    const mismatch = await definition("pr.review.post").execute({ pr: "42", bodyFile: crossBody, provider: "review-family-crossdir", replay: "present", replayHead: "f".repeat(40) }, ctx);
    expect(mismatch).toMatchObject({ status: "refused", code: "pr.review.post.replay-head-mismatch", exitCode: 1, details: { currentHead: "abcdef0123456" } });
    expect(String(mismatch.details?.recovery)).toContain("Omit --findings when the publication has none.");
    expect(await definition("pr.review.post").execute({ pr: "42", bodyFile: crossBody, provider: "review-family-crossdir", replay: "present", replayHead: "abcdef0123456" }, ctx)).toMatchObject({ status: "ok" });
  });
});
