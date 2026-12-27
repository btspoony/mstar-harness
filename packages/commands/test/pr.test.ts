import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getCommandDefinitions } from "../src/index.js";
import {
  registerMergeGateProvider,
  registerPrChecksProvider,
  type MergeGateProvider,
  type PrChecksProvider,
} from "../src/families/pr.js";
import type { CommandDefinition, InvocationContext } from "../src/types.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "pr-family-"));
  roots.push(cwd);
  const calls: Array<{ argv: readonly string[]; cwd: string; stdin?: string }> = [];
  const context: InvocationContext = {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn(request) {
        calls.push({ argv: request.argv, cwd: request.cwd, ...(request.stdin !== undefined ? { stdin: request.stdin } : {}) });
        return { exitCode: 1, signal: null, stdout: "", stderr: "authentication required" };
      },
      async startView() { throw new Error("unexpected viewer effect"); },
      async openBrowser() { throw new Error("unexpected browser effect"); },
    },
  };
  return { cwd, calls, context };
}

function command(id: string): CommandDefinition {
  const found = getCommandDefinitions().find((definition) => definition.id === id);
  if (found === undefined) throw new Error(`Missing command ${id}`);
  return found;
}

const okJson = (value: unknown) => ({ exitCode: 0, signal: null, stderr: "", stdout: JSON.stringify(value) });
const recoveryOf = (envelope: { status: string; details?: Record<string, unknown> }) =>
  envelope.status === "ok" ? "" : String(envelope.details?.recovery ?? "");

describe("pr merge-gate", () => {
  test("refuses unresolved threads and accepts a matching two-confirmation record", async () => {
    const { cwd, context, calls } = fixture();
    const head = "abcdef0123456";
    const review = okJson({ url: "https://github.com/owner/repo/pull/42", headRefOid: head });
    let pageHead = head;
    const nodes: Record<string, unknown>[] = [
      { id: "T1", isResolved: false, isOutdated: false, path: "src/a.ts", line: 42, comments: { nodes: [{ author: { login: "bot" }, body: "should-fix" }] } },
      { id: "T2", isResolved: true, isOutdated: false, path: "src/b.ts", line: 7, comments: { nodes: [{ author: { login: "human" }, body: "question" }] } },
    ];
    context.effects.spawn = async (request) => {
      calls.push({ argv: request.argv, cwd: request.cwd, ...(request.stdin !== undefined ? { stdin: request.stdin } : {}) });
      if (request.argv[1] === "pr") return review;
      return okJson({ data: { repository: { pullRequest: { headRefOid: pageHead, reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } } });
    };
    const gate = command("pr.merge-gate");
    const refused = await gate.execute({ pr: "42" }, context);
    expect(refused).toMatchObject({ status: "refused", code: "pr.merge-gate.unresolved", exitCode: 1 });
    expect(refused.status === "ok" ? {} : refused.details).toMatchObject({ head, unresolved: [{ id: "T1", author: "bot", path: "src/a.ts", line: 42 }] });
    expect(calls[1]!.argv).toEqual(expect.arrayContaining(["graphql", "--hostname", "github.com"]));

    const digest = (refused.status === "ok" ? {} : refused.details)?.digest as string;
    expect(digest).toMatch(/^[0-9a-f]{16}$/);
    const confirm = path.join(cwd, "confirm.json");
    writeFileSync(confirm, JSON.stringify({ head, confirmations: 2, threads: ["T1"], digest }));
    expect(await gate.execute({ pr: "42", confirm }, context)).toMatchObject({ status: "ok", data: { mergeAllowed: true, head, digest, unresolved: [{ id: "T1" }] } });

    nodes[0] = { ...nodes[0], comments: { nodes: [{ author: { login: "bot" }, body: "now a behaviour bug" }] } };
    const edited = await gate.execute({ pr: "42", confirm }, context);
    expect(edited).toMatchObject({ status: "refused", code: "pr.merge-gate.confirmation-invalid" });
    expect(JSON.stringify(edited.status === "ok" ? {} : edited.details)).toContain("digest does not match");

    writeFileSync(confirm, JSON.stringify({ head, confirmations: 1, threads: ["T1"], digest }));
    const once = await gate.execute({ pr: "42", confirm }, context);
    expect(once).toMatchObject({ status: "refused", code: "pr.merge-gate.confirmation-invalid" });
    expect(JSON.stringify(once.status === "ok" ? {} : once.details)).toContain("2 are required");

    expect(await gate.execute({ pr: "42", confirm: path.join(cwd, "absent.json") }, context)).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    const unreadable = await gate.execute({ pr: "42", confirm: cwd }, context);
    expect(unreadable).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(unreadable.status === "ok" ? "" : unreadable.message).toContain("cannot read the confirmation file");
    expect(JSON.stringify(unreadable)).toContain("Pass a readable confirmation file. Run mstar pr merge-gate --pr <n>.");
    writeFileSync(confirm, "{ not json");
    expect(await gate.execute({ pr: "42", confirm }, context)).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });

    pageHead = "9999999999999";
    expect(await gate.execute({ pr: "42" }, context)).toMatchObject({ status: "refused", code: "pr.merge-gate.head-moved" });
  });

  test("clean PR needs no confirmation and page-cap refuses then succeeds when raised", async () => {
    const { context } = fixture();
    const head = "abcdef0123456";
    let pages = 0;
    context.effects.spawn = async (request) => {
      if (request.argv[1] === "pr") return okJson({ url: "https://github.com/owner/repo/pull/42", headRefOid: head });
      pages += 1;
      const more = pages < 2;
      return okJson({ data: { repository: { pullRequest: { headRefOid: head, reviewThreads: { pageInfo: { hasNextPage: more, endCursor: more ? `cursor-${pages}` : null }, nodes: [{ id: "T1", isResolved: true, comments: { nodes: [] } }] } } } } });
    };
    const gate = command("pr.merge-gate");
    const capped = await gate.execute({ pr: "42", maxPages: "1" }, context);
    expect(capped).toMatchObject({ status: "refused", code: "pr.merge-gate.page-cap", details: { provider: "github" } });
    expect(JSON.stringify(capped)).toContain("Raise the page cap for this scan");
    expect(JSON.stringify(capped)).toContain("passing details.provider");

    pages = 0;
    expect(await gate.execute({ pr: "42", maxPages: "2" }, context)).toMatchObject({ status: "ok", data: { mergeAllowed: true, head, unresolved: [] } });
  });

  test("refuses unregistered provider, missing executable, and vanished cwd with targeted recovery", async () => {
    const { context } = fixture();
    const gate = command("pr.merge-gate");

    const unsupported = await gate.execute({ pr: "42", provider: "gitlab" }, context);
    expect(unsupported).toMatchObject({ status: "refused", code: "pr.merge-gate.unsupported-provider", exitCode: 1 });
    for (const token of ["rerun with a registered provider id", "matches the target forge", "pr-delivery.md", "STOP"]) {
      expect(recoveryOf(unsupported)).toContain(token);
    }

    context.effects.spawn = async () => { throw Object.assign(new Error("spawn gh ENOENT"), { code: "process.not-found", exitCode: 127, executable: "gh" }); };
    expect(recoveryOf(await gate.execute({ pr: "42" }, context))).toContain("GitHub CLI");
    context.effects.spawn = async () => { throw Object.assign(new Error("executable not found in $PATH: glab"), { code: "process.not-found", exitCode: 127 }); };
    expect(recoveryOf(await gate.execute({ pr: "42" }, context))).toContain("glab");

    context.effects.spawn = async () => { throw Object.assign(new Error("working directory not found: /gone/workspace"), { code: "process.cwd-not-found", exitCode: 1, details: { cwd: "/gone/workspace" } }); };
    const gone = await gate.execute({ pr: "42" }, context);
    expect(gone).toMatchObject({ status: "refused", code: "process.cwd-not-found", details: { cwd: "/gone/workspace" } });
    expect(recoveryOf(gone)).toContain("workspace, which no longer exists");
    expect(recoveryOf(gone)).toContain("mstar mcp --workspace");
    expect(JSON.stringify(gone)).not.toContain("GitHub CLI");
  });

  test("provider seam drives waiver, unreadable, head-moved, page-cap, confirmation, and zero-spawn guarantees", async () => {
    const { cwd, context, calls } = fixture();
    const head = "abcdef0123456";
    let mode: "unresolved" | "unreadable" | "moved" | "more" = "unresolved";
    const threadCalls: Array<{ owner: string; repo: string; pr: number; after: string | null }> = [];
    const provider: MergeGateProvider = {
      async resolve() { return { ok: true, value: { head, host: "fixture.example", owner: "fix", repo: "ture" } }; },
      async threads({ owner, repo, pr, after }) {
        threadCalls.push({ owner, repo, pr, after });
        if (mode === "unreadable") return { ok: true, value: { threads: [], hasNextPage: false, endCursor: null, readable: false, headRefOid: head } };
        if (mode === "moved") return { ok: true, value: { threads: [], hasNextPage: false, endCursor: null, readable: true, headRefOid: "9999999999999" } };
        if (mode === "more") return { ok: true, value: { threads: [], hasNextPage: true, endCursor: "c1", readable: true, headRefOid: head } };
        return { ok: true, value: { threads: [{ id: "FX1", isResolved: false, isOutdated: false, path: "src/f.ts", line: 9, author: "fixture-bot", body: "fix this" }], hasNextPage: false, endCursor: null, readable: true, headRefOid: head } };
      },
    };
    registerMergeGateProvider("fixture", provider);
    const gate = command("pr.merge-gate");

    const refused = await gate.execute({ pr: "7", provider: "fixture" }, context);
    expect(refused).toMatchObject({
      status: "refused",
      code: "pr.merge-gate.unresolved",
      exitCode: 1,
      details: {
        provider: "fixture",
        head,
        unresolved: [{ id: "FX1", author: "fixture-bot" }],
        navigation: { reason: "external-action-required", action: { kind: "terminal", reason: "merge-threads-unresolved" } },
      },
    });
    expect(refused.status === "ok" ? undefined : refused.next).toBeUndefined();
    expect(recoveryOf(refused)).toContain("two-confirmation");
    expect(recoveryOf(refused)).toContain("mstar pr merge-gate --pr <n>");
    expect(recoveryOf(refused)).not.toContain("mstar pr merge-gate --pr <pr>");
    expect(calls).toHaveLength(0);
    expect(threadCalls).toEqual([{ owner: "fix", repo: "ture", pr: 7, after: null }]);

    const digest = (refused.status === "ok" ? {} : refused.details)?.digest as string;
    const confirm = path.join(cwd, "confirm.json");
    writeFileSync(confirm, JSON.stringify({ head, confirmations: 2, threads: ["FX1"], digest }));
    expect(await gate.execute({ pr: "7", provider: "fixture", confirm }, context)).toMatchObject({ status: "ok" });

    mode = "unreadable";
    const unreadable = await gate.execute({ pr: "7", provider: "fixture" }, context);
    expect(unreadable).toMatchObject({ status: "refused", code: "pr.merge-gate.unreadable", details: { provider: "fixture" } });
    expect(recoveryOf(unreadable)).toContain("passing details.provider");

    mode = "moved";
    const moved = await gate.execute({ pr: "7", provider: "fixture", confirm }, context);
    expect(moved).toMatchObject({ status: "refused", code: "pr.merge-gate.head-moved", details: { provider: "fixture", expected: head, actual: "9999999999999" } });
    expect(recoveryOf(moved)).toContain("passing details.provider");

    mode = "more";
    const capped = await gate.execute({ pr: "7", provider: "fixture", maxPages: "1" }, context);
    expect(capped).toMatchObject({ status: "refused", code: "pr.merge-gate.page-cap", details: { provider: "fixture" } });
    expect(recoveryOf(capped)).toContain("Raise the page cap for this scan");
  });
});

describe("pr checks", () => {
  const HEAD = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const PREV = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
  const comment = (sha: string, verdict: string) =>
    `<!-- mstar-inspector:review:v1 publication:v1 mode=review sha=${sha} -->\nVerdict: \`${verdict}\`\n`;

  function ghChecksSpawn(opts: {
    url?: string;
    trailingHead?: string;
    checks?: unknown[];
    comments?: unknown[];
    checkRuns?: unknown[];
    checksReply?: { exitCode: number | null; signal?: string | null; stdout: string; stderr: string };
    seenEnv?: Array<string | undefined>;
    seenArgv?: string[][];
  } = {}) {
    let viewCount = 0;
    return async (request: { argv: readonly string[]; env?: Readonly<Record<string, string>> }) => {
      const argv = request.argv.map(String);
      opts.seenArgv?.push(argv);
      opts.seenEnv?.push(request.env?.GH_HOST);
      if (argv[0] === "gh" && argv[1] === "pr" && argv[2] === "view") {
        viewCount += 1;
        return viewCount === 1
          ? okJson({ url: opts.url ?? "https://github.com/o/r/pull/9", headRefOid: HEAD, commits: [{ oid: PREV }, { oid: HEAD }] })
          : okJson({ headRefOid: opts.trailingHead ?? HEAD });
      }
      if (argv[0] === "gh" && argv[1] === "pr" && argv[2] === "checks") {
        return opts.checksReply ? { ...opts.checksReply, signal: opts.checksReply.signal ?? null } : okJson(opts.checks ?? []);
      }
      if (argv[0] === "gh" && argv[1] === "api" && argv[2]?.includes(`/commits/${HEAD}/check-runs`)) {
        return okJson({ check_runs: opts.checkRuns ?? [] });
      }
      if (argv[0] === "gh" && argv[1] === "api" && argv[2]?.includes("/issues/9/comments")) {
        return okJson(opts.comments ?? []);
      }
      if (argv[0] === "gh" && argv[1] === "api" && argv[2]?.includes(`/compare/${PREV}...${HEAD}`)) {
        return okJson({ status: "ahead", files: [] });
      }
      return argv[2]?.includes("/check-runs") ? okJson({ check_runs: [] }) : okJson([]);
    };
  }

  test("stubbed provider wires settled, inherited, neutral, failed, running, and head-moved envelopes", async () => {
    const { context, calls } = fixture();
    let value: Record<string, unknown> = {};
    const stub: PrChecksProvider = {
      async resolve() { return { ok: true, value: { head: HEAD, host: "github.example", owner: "o", repo: "r", commitShas: [PREV, HEAD] } }; },
      async readChecks() { return { ok: true, value: value as never }; },
    };
    registerPrChecksProvider("checks-stub", stub);
    const checks = command("pr.checks");
    const base = { head: HEAD, requiredChecks: [], checkRuns: [], issueComments: [], lineComments: [], compare: null };

    value = {
      ...base,
      requiredChecks: [{ name: "ci", status: "completed", conclusion: "success", headSha: HEAD }],
      checkRuns: [{ name: "mstar-inspector review", status: "completed", conclusion: "success", headSha: HEAD, id: 2, completedAt: "2026-12-19T10:00:00Z", summary: "ok" }],
      issueComments: [{ body: comment(HEAD, "ship it"), updatedAt: "2026-12-19T10:00:01Z", id: 1 }],
    };
    expect(await checks.execute({ pr: "12", provider: "checks-stub" }, context)).toMatchObject({
      status: "ok", code: "pr.checks.ok", exitCode: 0,
      data: { head: HEAD, pushIdle: true, settled: true, bots: [{ state: "settled", inherited: false, reviewedHead: HEAD }] },
    });
    expect(calls).toHaveLength(0);

    value = {
      ...base,
      requiredChecks: [{ name: "ci", status: "completed", conclusion: "success", headSha: HEAD }],
      checkRuns: [{ name: "mstar-inspector review", status: "completed", conclusion: "skipped", headSha: HEAD, id: 3, summary: "inherited success from prev" }],
      issueComments: [{ body: comment(PREV, "ship it"), updatedAt: "2026-12-19T09:55:00Z", id: 1 }],
      compare: { baseSha: PREV, headSha: HEAD, status: "ahead", filesChanged: 0 },
    };
    expect(await checks.execute({ pr: "12", provider: "checks-stub" }, context)).toMatchObject({ data: { settled: true, bots: [{ state: "settled", inherited: true, reviewedHead: PREV }] } });

    value = { ...base, requiredChecks: [{ name: "ci", status: "completed", conclusion: "success", headSha: HEAD }], checkRuns: [{ name: "mstar-inspector review", status: "completed", conclusion: "failure", headSha: HEAD, id: 5, summary: "gate missed" }] };
    expect(await checks.execute({ pr: "12", provider: "checks-stub" }, context)).toMatchObject({ data: { settled: false, bots: [{ state: "failed", summary: "gate missed" }] } });

    value = { ...base, head: PREV };
    const moved = await checks.execute({ pr: "12", provider: "checks-stub" }, context);
    expect(moved).toMatchObject({ status: "refused", code: "pr.checks.head-moved", exitCode: 1 });
    expect(recoveryOf(moved)).toContain("mstar pr checks --pr <n>");
  });

  test("built-in github adapter pins GH_HOST, compares on empty increment, ignores missing-sha newer comment, and detects drift", async () => {
    const { context } = fixture();
    const seenEnv: Array<string | undefined> = [];
    const seenArgv: string[][] = [];
    context.effects.spawn = ghChecksSpawn({
      url: "https://github.enterprise.local/o/r/pull/9",
      checks: [{ name: "ci", state: "SUCCESS", bucket: "pass" }],
      checkRuns: [{ id: 11, name: "mstar-inspector review", status: "completed", conclusion: "success", head_sha: HEAD, completed_at: "2026-12-19T10:00:00Z", output: { summary: "ok" } }],
      comments: [{ id: 1, updated_at: "2026-12-19T09:50:00Z", body: comment(PREV, "ship it") }],
      seenEnv,
      seenArgv,
    });
    const checks = command("pr.checks");
    expect(await checks.execute({ pr: "9" }, context)).toMatchObject({
      status: "ok", code: "pr.checks.ok", data: { settled: true, bots: [{ state: "settled", inherited: true, reviewedHead: PREV }] },
    });
    expect(seenEnv.slice(1).every((host) => host === "github.enterprise.local")).toBe(true);
    expect(seenArgv.some((argv) => argv[2]?.includes(`/compare/${PREV}...${HEAD}`))).toBe(true);

    context.effects.spawn = ghChecksSpawn({ trailingHead: "cccccccccccccccccccccccccccccccccccccccc" });
    expect(await checks.execute({ pr: "9" }, context)).toMatchObject({ status: "refused", code: "pr.checks.head-moved" });

    const noCompareArgv: string[][] = [];
    context.effects.spawn = ghChecksSpawn({
      comments: [
        { id: 1, updated_at: "2026-12-19T09:00:00Z", body: comment(PREV, "ship it") },
        { id: 2, updated_at: "2026-12-19T10:00:00Z", body: comment(PREV, "ship it").replace(` sha=${PREV}`, "") },
      ],
      seenArgv: noCompareArgv,
    });
    expect(await checks.execute({ pr: "9" }, context)).toMatchObject({ status: "ok", code: "pr.checks.ok" });
    expect(noCompareArgv.some((argv) => argv[2]?.includes("/compare/"))).toBe(false);
  });

  test("refuses invalid inputs, missing executable, gone cwd, wrong-target, unreadable, page-cap, signaled checks, empty marker-prefix, and bad URLs", async () => {
    const { context } = fixture();
    const checks = command("pr.checks");

    expect(await checks.execute({ pr: "9", provider: "gitlab" }, context)).toMatchObject({ status: "refused", code: "pr.checks.unsupported-provider", exitCode: 1 });
    expect(await checks.execute({ pr: "9", unknownFlag: "x" }, context)).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(await checks.execute({ pr: "9007199254740993" }, context)).toMatchObject({ status: "usage", exitCode: 2 });
    expect(await checks.execute({ pr: "9", maxPages: "501" }, context)).toMatchObject({ status: "usage", exitCode: 2 });

    for (const markerPrefix of ["", "   "]) {
      expect(await checks.execute({ pr: "9", markerPrefix }, context)).toMatchObject({ status: "refused", code: "pr.checks.marker-prefix-required", exitCode: 1 });
    }

    context.effects.spawn = async () => { throw Object.assign(new Error("spawn gh ENOENT"), { code: "process.not-found", exitCode: 127, executable: "gh" }); };
    expect(await checks.execute({ pr: "9" }, context)).toMatchObject({ status: "refused", code: "process.not-found", exitCode: 1 });
    context.effects.spawn = async () => { throw Object.assign(new Error("gone"), { code: "process.cwd-not-found", exitCode: 1, details: { cwd: "/gone" } }); };
    expect(recoveryOf(await checks.execute({ pr: "9" }, context))).toContain("mstar mcp --workspace");

    context.effects.spawn = ghChecksSpawn({ url: "https://github.com/o/r/pull/99" });
    expect(await checks.execute({ pr: "9" }, context)).toMatchObject({ status: "refused", code: "pr.checks.wrong-target", exitCode: 1 });

    context.effects.spawn = async () => ({ exitCode: 0, signal: null, stderr: "", stdout: "{ not json" });
    expect(await checks.execute({ pr: "9" }, context)).toMatchObject({ status: "refused", code: "pr.checks.unreadable", exitCode: 1 });

    context.effects.spawn = ghChecksSpawn({ comments: Array.from({ length: 100 }, (_, i) => ({ id: i + 1, body: `c${i}` })) });
    const capped = await checks.execute({ pr: "9", maxPages: "1" }, context);
    expect(capped).toMatchObject({ status: "refused", code: "pr.checks.page-cap", exitCode: 1 });
    expect(recoveryOf(capped)).toContain("mstar pr checks --pr <n> --max-pages <n>");

    context.effects.spawn = ghChecksSpawn({ checksReply: { exitCode: null, signal: "SIGTERM", stdout: "", stderr: "interrupted" } });
    expect(await checks.execute({ pr: "9" }, context)).toMatchObject({ status: "refused", code: "pr.checks.unavailable", exitCode: 1 });

    context.effects.spawn = ghChecksSpawn({
      url: "https://github.com/my-org/my_repo.js/pull/9",
      checks: [{ name: "ci", state: "SUCCESS", bucket: "pass" }],
      checkRuns: [{ name: "Greptile Review", status: "completed", conclusion: "success", head_sha: HEAD }],
    });
    expect(await checks.execute({ pr: "9", botCheck: "Greptile Review", markerPrefix: "" }, context)).toMatchObject({
      status: "ok", code: "pr.checks.ok", data: { settled: true, bots: [{ name: "Greptile Review", state: "settled" }] },
    });

    for (const url of [
      "https://github.com/../repo/pull/9",
      "https://github.com/owner/./pull/9",
      "https://github.com/owner/bad%2frepo/pull/9",
      "https://github.com/bad owner/repo/pull/9",
      "https://github.com/owner/repo?x=1/pull/9",
    ]) {
      context.effects.spawn = ghChecksSpawn({ url });
      expect(await checks.execute({ pr: "9" }, context), url).toMatchObject({ status: "refused", code: "pr.checks.unavailable", exitCode: 1 });
    }
  });
});
