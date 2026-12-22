/**
 * why: `mstar pr merge-gate` is the §5.3a merge gate for any pull request, so
 * its behavioural suite covers the refusal, the confirmation record and the
 * clean path. Exit codes: 0 = merge allowed, 1 = refusal (unresolved threads,
 * moved head, unavailable, invalid confirmation), 2 = usage.
 */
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
    cwd, controlRoot: null, versions: { engine: null, cli: null, plugin: null, host: null, platform: null }, signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn(request) { calls.push({ argv: request.argv, cwd: request.cwd, ...(request.stdin !== undefined ? { stdin: request.stdin } : {}) }); return { exitCode: 1, signal: null, stdout: "", stderr: "authentication required" }; },
      async startDashboard() { throw new Error("unexpected dashboard effect"); },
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

describe("pr merge-gate", () => {
  test("refuses unresolved threads and accepts a matching two-confirmation record", async () => {
    const { cwd, context, calls } = fixture();
    const head = "abcdef0123456";
    const review = { exitCode: 0, signal: null, stdout: JSON.stringify({ url: "https://github.com/owner/repo/pull/42", headRefOid: head }), stderr: "" };
    let pageHead = head;
    const nodes: Record<string, unknown>[] = [
      { id: "T1", isResolved: false, isOutdated: false, path: "src/a.ts", line: 42, comments: { nodes: [{ author: { login: "bot" }, body: "should-fix" }] } },
      { id: "T2", isResolved: true, isOutdated: false, path: "src/b.ts", line: 7, comments: { nodes: [{ author: { login: "human" }, body: "question" }] } },
    ];
    const threads = () => ({ exitCode: 0, signal: null, stdout: JSON.stringify({ data: { repository: { pullRequest: { headRefOid: pageHead, reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } } }), stderr: "" });
    context.effects.spawn = async (request) => {
      calls.push({ argv: request.argv, cwd: request.cwd, ...(request.stdin !== undefined ? { stdin: request.stdin } : {}) });
      if (request.argv[1] === "pr") return review;
      return threads();
    };
    const gate = command("pr.merge-gate");
    const refused = await gate.execute({ pr: "42" }, context);
    expect(refused).toMatchObject({ status: "refused", code: "pr.merge-gate.unresolved", exitCode: 1 });
    expect(refused.status === "ok" ? {} : refused.details).toMatchObject({ head, unresolved: [{ id: "T1", author: "bot", path: "src/a.ts", line: 42 }] });
    // why: the scan must read the host that served the PR, not whatever host
    // `gh api` would default to.
    expect(calls[1]!.argv).toEqual(expect.arrayContaining(["graphql", "--hostname", "github.com"]));

    const digest = (refused.status === "ok" ? {} : refused.details)?.digest as string;
    expect(digest).toMatch(/^[0-9a-f]{16}$/);
    const confirm = path.join(cwd, "confirm.json");
    writeFileSync(confirm, JSON.stringify({ head, confirmations: 2, threads: ["T1"], digest }));
    const allowed = await gate.execute({ pr: "42", confirm }, context);
    expect(allowed).toMatchObject({ status: "ok" });
    expect(allowed.status === "ok" ? allowed.data : {}).toMatchObject({ mergeAllowed: true, head, digest, unresolved: [{ id: "T1" }] });

    // why: an edited opening comment keeps the id, so only the digest can show
    // that what the user confirmed is no longer what the thread says.
    nodes[0] = { ...nodes[0], comments: { nodes: [{ author: { login: "bot" }, body: "now a behaviour bug" }] } };
    const edited = await gate.execute({ pr: "42", confirm }, context);
    expect(edited).toMatchObject({ status: "refused", code: "pr.merge-gate.confirmation-invalid" });
    expect(edited.status === "ok" ? "" : JSON.stringify(edited.details)).toContain("digest does not match");

    writeFileSync(confirm, JSON.stringify({ head, confirmations: 1, threads: ["T1"], digest }));
    const once = await gate.execute({ pr: "42", confirm }, context);
    expect(once).toMatchObject({ status: "refused", code: "pr.merge-gate.confirmation-invalid" });
    expect(once.status === "ok" ? "" : JSON.stringify(once.details)).toContain("2 are required");

    // why: a missing or unreadable confirmation file is caller input, so it
    // must report usage (exit 2), not an execution failure.
    const missing = await gate.execute({ pr: "42", confirm: path.join(cwd, "absent.json") }, context);
    expect(missing).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    // why: an existing but unreadable path (a directory) must name the read
    // failure, not be reported as malformed JSON.
    const unreadable = await gate.execute({ pr: "42", confirm: cwd }, context);
    expect(unreadable).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });
    expect(unreadable.status === "ok" ? "" : unreadable.message).toContain("cannot read the confirmation file");
    expect(unreadable.status === "ok" ? "" : JSON.stringify(unreadable)).toContain("Pass a readable confirmation file. Run mstar pr merge-gate --pr <n>.");
    writeFileSync(confirm, "{ not json");
    const garbage = await gate.execute({ pr: "42", confirm }, context);
    expect(garbage).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });

    // why: a head that moves while the threads are read makes the enumeration
    // stale, so the scan refuses instead of answering for the old head.
    pageHead = "9999999999999";
    const moved = await gate.execute({ pr: "42" }, context);
    expect(moved).toMatchObject({ status: "refused", code: "pr.merge-gate.head-moved" });
  });

  test("a clean PR needs no confirmation record", async () => {
    const { context } = fixture();
    const head = "abcdef0123456";
    context.effects.spawn = async (request) => request.argv[1] === "pr"
      ? { exitCode: 0, signal: null, stdout: JSON.stringify({ url: "https://github.com/owner/repo/pull/42", headRefOid: head }), stderr: "" }
      : { exitCode: 0, signal: null, stdout: JSON.stringify({ data: { repository: { pullRequest: { headRefOid: head, reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes: [{ id: "T1", isResolved: true, comments: { nodes: [] } }] } } } } }), stderr: "" };
    const clean = await command("pr.merge-gate").execute({ pr: "42" }, context);
    expect(clean).toMatchObject({ status: "ok" });
    expect(clean.status === "ok" ? clean.data : {}).toMatchObject({ mergeAllowed: true, head, unresolved: [] });
  });

  test("the page cap refuses with its own code, and a raised cap completes the scan", async () => {
    const { context } = fixture();
    const head = "abcdef0123456";
    let pages = 0;
    context.effects.spawn = async (request) => {
      if (request.argv[1] === "pr") {
        return { exitCode: 0, signal: null, stdout: JSON.stringify({ url: "https://github.com/owner/repo/pull/42", headRefOid: head }), stderr: "" };
      }
      pages += 1;
      const more = pages < 2;
      return {
        exitCode: 0, signal: null, stderr: "",
        stdout: JSON.stringify({ data: { repository: { pullRequest: { headRefOid: head, reviewThreads: { pageInfo: { hasNextPage: more, endCursor: more ? `cursor-${pages}` : null }, nodes: [] } } } } }),
      };
    };
    const gate = command("pr.merge-gate");
    const capped = await gate.execute({ pr: "42", maxPages: "1" }, context);
    expect(capped).toMatchObject({ status: "refused", code: "pr.merge-gate.page-cap" });
    // see docs/adr/implemented/architecture/2026-09-28-recovery-first-operations.md
    // why: the retry re-runs this invocation and must keep the selected adapter,
    // which the refusal carries on details.provider; the retry text names both
    // facts so an operator holding only the refusal can rerun the same scan.
    expect(capped.status === "ok" ? "" : JSON.stringify(capped)).toContain("Raise the page cap for this scan");
    expect(capped.status === "ok" ? "" : JSON.stringify(capped)).toContain("passing details.provider");
    expect(capped.status === "ok" ? {} : capped.details).toMatchObject({ provider: "github" });
    // why: the refusal names the one action that changes the outcome, so the
    // raised cap must actually complete the same scan.
    pages = 0;
    const completed = await gate.execute({ pr: "42", maxPages: "2" }, context);
    expect(completed).toMatchObject({ status: "ok" });
  });

  test("an unregistered provider refuses: registered ids fix a typo only, an unmatched forge takes the pr-delivery path or STOPs", async () => {
    const { context } = fixture();
    const refused = await command("pr.merge-gate").execute({ pr: "42", provider: "gitlab" }, context);
    expect(refused).toMatchObject({ status: "refused", code: "pr.merge-gate.unsupported-provider", exitCode: 1 });
    const recovery = refused.status === "ok" ? "" : (refused.details?.recovery as string | undefined) ?? "";
    // see skills/mstar-roles/references/project-manager/pr-delivery.md
    // Typo reading: the registered ids still name the correction.
    expect(refused.status === "ok" ? "" : refused.message).toContain("gitlab");
    expect(recovery).toContain("rerun with a registered provider id");
    // see skills/mstar-roles/references/project-manager/pr-delivery.md
    // why: github is listed to fix a typo, never as a suggestion that gh can
    // inspect a GitLab MR — the adapter must match the target forge.
    expect(recovery).toContain("matches the target forge");
    // see skills/mstar-roles/references/project-manager/pr-delivery.md
    // Forge reading: an unsupported forge enumerates with the project's own
    // tooling per pr-delivery.md, and STOPs without a documented equivalent.
    expect(recovery).toContain("pr-delivery.md");
    expect(recovery).toContain("STOP");
  });

  test("the waiver retry tells the operator to pass the selected provider id", async () => {
    const { context } = fixture();
    const head = "abcdef0123456";
    registerMergeGateProvider("wfix", {
      async resolve() { return { ok: true, value: { head, host: "h", owner: "o", repo: "r" } }; },
      async threads() {
        return { ok: true, value: { threads: [{ id: "T9", isResolved: false, isOutdated: false, path: "a.ts", line: 1, author: "x", body: "b" }], hasNextPage: false, endCursor: null, readable: true, headRefOid: head } };
      },
    });
    const refused = await command("pr.merge-gate").execute({ pr: "7", provider: "wfix" }, context);
    expect(refused).toMatchObject({
      status: "refused",
      code: "pr.merge-gate.unresolved",
      exitCode: 1,
      details: {
        // see docs/adr/implemented/architecture/2026-09-28-recovery-first-operations.md
        // why: the refusal asks for the id this invocation selected, so an
        // operator holding only the refusal must be able to read it here.
        provider: "wfix",
        navigation: {
          reason: "external-action-required",
          detail: expect.any(String),
          action: { kind: "terminal", reason: "merge-threads-unresolved" },
        },
      },
    });
    expect(refused.status === "ok" ? undefined : refused.next).toBeUndefined();
    const recovery = refused.status === "ok" ? "" : (refused.details?.recovery as string);
    expect(recovery).toContain("still unresolved");
    expect(recovery).toContain("Resolve every thread");
    expect(recovery).toContain("two-confirmation");
    expect(recovery).toContain("mstar pr merge-gate --pr <n>");
    expect(recovery).not.toContain("mstar pr merge-gate --pr <pr>");
  });

  test("the unreadable, head-moved and page-cap retries all name the selected provider", async () => {
    const { context } = fixture();
    const head = "abcdef0123456";
    let mode: "unreadable" | "moved" | "more" = "unreadable";
    registerMergeGateProvider("tfix", {
      async resolve() { return { ok: true, value: { head, host: "h", owner: "o", repo: "r" } }; },
      async threads() {
        if (mode === "unreadable") return { ok: true, value: { threads: [], hasNextPage: false, endCursor: null, readable: false, headRefOid: head } };
        if (mode === "moved") return { ok: true, value: { threads: [], hasNextPage: false, endCursor: null, readable: true, headRefOid: "9999999999999" } };
        return { ok: true, value: { threads: [], hasNextPage: true, endCursor: "c1", readable: true, headRefOid: head } };
      },
    });
    const gate = command("pr.merge-gate");
    const recoveryOf = (envelope: Awaited<ReturnType<typeof gate.execute>>): string =>
      envelope.status === "ok" ? "" : (envelope.details?.recovery as string | undefined) ?? "";

    // see skills/mstar-roles/references/project-manager/pr-delivery.md
    // why: each of these retries re-runs the same invocation, so every one must
    // keep `--provider` — otherwise following it rescans via GitHub — and every
    // refusal must carry the concrete id the operator has to pass.
    const unreadable = await gate.execute({ pr: "7", provider: "tfix" }, context);
    expect(unreadable).toMatchObject({ status: "refused", code: "pr.merge-gate.unreadable" });
    expect(recoveryOf(unreadable)).toContain("passing details.provider");
    expect(unreadable.status === "ok" ? {} : unreadable.details).toMatchObject({ provider: "tfix" });

    mode = "moved";
    const moved = await gate.execute({ pr: "7", provider: "tfix" }, context);
    expect(moved).toMatchObject({ status: "refused", code: "pr.merge-gate.head-moved" });
    expect(recoveryOf(moved)).toContain("passing details.provider");
    expect(moved.status === "ok" ? {} : moved.details).toMatchObject({ provider: "tfix", expected: head, actual: "9999999999999" });

    mode = "more";
    const capped = await gate.execute({ pr: "7", provider: "tfix", maxPages: "1" }, context);
    expect(capped).toMatchObject({ status: "refused", code: "pr.merge-gate.page-cap" });
    expect(recoveryOf(capped)).toContain("Raise the page cap for this scan");
    expect(capped.status === "ok" ? {} : capped.details).toMatchObject({ provider: "tfix" });
  });

  test("a missing provider executable names the tool from the error's executable field or its message", async () => {
    const { context } = fixture();
    const gate = command("pr.merge-gate");
    // see packages/commands/src/effects/process.ts
    // Field shape: the spawn adapters set `executable` on process.not-found.
    context.effects.spawn = async () => { throw Object.assign(new Error("spawn gh ENOENT"), { code: "process.not-found", exitCode: 127, executable: "gh" }); };
    const byField = await gate.execute({ pr: "42" }, context);
    expect(byField).toMatchObject({ status: "refused", code: "process.not-found" });
    expect(byField.status === "ok" ? "" : (byField.details?.recovery as string) ?? JSON.stringify(byField)).toContain("GitHub CLI");
    // see packages/commands/src/effects/process.ts
    // Message shape: a pre-field error still reads the name out of the
    // normalized `executable not found in $PATH: <name>` text.
    context.effects.spawn = async () => { throw Object.assign(new Error("executable not found in $PATH: glab"), { code: "process.not-found", exitCode: 127 }); };
    const byMessage = await gate.execute({ pr: "42" }, context);
    expect(byMessage).toMatchObject({ status: "refused", code: "process.not-found" });
    expect(byMessage.status === "ok" ? "" : (byMessage.details?.recovery as string) ?? JSON.stringify(byMessage)).toContain("glab");
  });

  test("a vanished working directory reaches the operator as a path fault, never as an install hint", async () => {
    const { context } = fixture();
    // see packages/commands/src/effects/process.ts
    // why: the spawn error names argv[0] even when the directory is what
    // vanished, so an unclassified ENOENT would tell the operator to install a
    // tool they already have instead of repairing the workspace.
    context.effects.spawn = async () => { throw Object.assign(new Error("working directory not found: /gone/workspace"), { code: "process.cwd-not-found", exitCode: 1, details: { cwd: "/gone/workspace" } }); };
    const refused = await command("pr.merge-gate").execute({ pr: "42" }, context);
    expect(refused).toMatchObject({ status: "refused", code: "process.cwd-not-found" });
    expect(refused.status === "ok" ? {} : refused.details).toMatchObject({ cwd: "/gone/workspace" });
    const recovery = refused.status === "ok" ? "" : (refused.details?.recovery as string);
    expect(recovery).toContain("workspace, which no longer exists");
    expect(recovery).toContain("rerun mstar pr merge-gate --pr <n>");
    // see packages/cli/src/mcp/stdio.ts
    // why: an MCP connection retries the workspace it was launched with, so a
    // "change directory and rerun" recovery cannot repair this connection.
    expect(recovery).toContain("mstar mcp --workspace");
    expect(refused.status === "ok" ? "" : JSON.stringify(refused)).not.toContain("GitHub CLI");
  });

  test("a registered fixture provider drives the gate without spawning", async () => {
    const { cwd, context, calls } = fixture();
    const head = "abcdef0123456";
    const nodes = [
      { id: "FX1", isResolved: false, isOutdated: false, path: "src/f.ts", line: 9, author: "fixture-bot", body: "fix this" },
    ];
    const threadCalls: Array<{ owner: string; repo: string; pr: number; after: string | null }> = [];
    let pageHead = head;
    // see skills/mstar-use-cli/references/checks-and-lints.md
    // why: the gate must ask the named adapter for the head and every thread
    // page; a fixture proves the seam drives the same pinning, digest and
    // refusal path without any spawn.
    const fixtureProvider: MergeGateProvider = {
      async resolve() {
        return { ok: true, value: { head, host: "fixture.example", owner: "fix", repo: "ture" } };
      },
      async threads({ owner, repo, pr, after }) {
        threadCalls.push({ owner, repo, pr, after });
        return { ok: true, value: { threads: nodes, hasNextPage: false, endCursor: null, readable: true, headRefOid: pageHead } };
      },
    };
    registerMergeGateProvider("fixture", fixtureProvider);
    const gate = command("pr.merge-gate");
    const refused = await gate.execute({ pr: "7", provider: "fixture" }, context);
    expect(refused).toMatchObject({ status: "refused", code: "pr.merge-gate.unresolved", exitCode: 1 });
    expect(refused.status === "ok" ? {} : refused.details).toMatchObject({ head, unresolved: [{ id: "FX1", author: "fixture-bot" }] });
    expect(calls).toHaveLength(0);
    expect(threadCalls).toEqual([{ owner: "fix", repo: "ture", pr: 7, after: null }]);

    const digest = (refused.status === "ok" ? {} : refused.details)?.digest as string;
    expect(digest).toMatch(/^[0-9a-f]{16}$/);
    const confirm = path.join(cwd, "confirm.json");
    writeFileSync(confirm, JSON.stringify({ head, confirmations: 2, threads: ["FX1"], digest }));
    const allowed = await gate.execute({ pr: "7", provider: "fixture", confirm }, context);
    expect(allowed).toMatchObject({ status: "ok" });

    // see skills/mstar-roles/references/project-manager/pr-delivery.md
    // why: a head the provider reports differently on the next scan makes the
    // confirmed enumeration stale, so the seam must refuse the same way.
    pageHead = "9999999999999";
    const moved = await gate.execute({ pr: "7", provider: "fixture", confirm }, context);
    expect(moved).toMatchObject({ status: "refused", code: "pr.merge-gate.head-moved" });
  });
});

describe("pr checks", () => {
  const HEAD = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  const PREV = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";

  function comment(sha: string, verdict: string, extra = ""): string {
    return `<!-- mstar-inspector:review:v1 publication:v1 mode=review sha=${sha} -->\nVerdict: \`${verdict}\`\n${extra}`;
  }

  test("a stubbed provider drives settled, inherited, neutral, failed, running, and head-moved states", async () => {
    const { context, calls } = fixture();
    let mode: "settled" | "inherited" | "neutral" | "failed" | "running" | "moved" = "settled";
    const stub: PrChecksProvider = {
      async resolve() {
        return { ok: true, value: { head: HEAD, host: "github.example", owner: "o", repo: "r", commitShas: [PREV, HEAD] } };
      },
      async readChecks({ botCheck }) {
        if (mode === "moved") {
          return {
            ok: true,
            value: { head: PREV, requiredChecks: [], checkRuns: [], issueComments: [], lineComments: [], compare: null },
          };
        }
        if (mode === "settled") {
          return {
            ok: true,
            value: {
              head: HEAD,
              requiredChecks: [{ name: "ci", status: "completed", conclusion: "success", headSha: HEAD }],
              checkRuns: [{ name: botCheck, status: "completed", conclusion: "success", headSha: HEAD, id: 2, completedAt: "2026-12-19T10:00:00Z", summary: "ok" }],
              issueComments: [{ body: comment(HEAD, "ship it"), updatedAt: "2026-12-19T10:00:01Z", id: 1 }],
              lineComments: [],
              compare: null,
            },
          };
        }
        if (mode === "inherited") {
          return {
            ok: true,
            value: {
              head: HEAD,
              requiredChecks: [{ name: "ci", status: "completed", conclusion: "success", headSha: HEAD }],
              checkRuns: [{ name: botCheck, status: "completed", conclusion: "skipped", headSha: HEAD, id: 3, completedAt: "2026-12-19T10:05:00Z", summary: "inherited success from prev" }],
              issueComments: [{ body: comment(PREV, "ship it"), updatedAt: "2026-12-19T09:55:00Z", id: 1 }],
              lineComments: [],
              compare: { baseSha: PREV, headSha: HEAD, status: "ahead", filesChanged: 0 },
            },
          };
        }
        if (mode === "neutral") {
          return {
            ok: true,
            value: {
              head: HEAD,
              requiredChecks: [{ name: "ci", status: "completed", conclusion: "success", headSha: HEAD }],
              checkRuns: [{ name: botCheck, status: "completed", conclusion: "neutral", headSha: HEAD, id: 4, completedAt: "2026-12-19T10:05:00Z" }],
              issueComments: [],
              lineComments: [],
              compare: null,
            },
          };
        }
        if (mode === "failed") {
          return {
            ok: true,
            value: {
              head: HEAD,
              requiredChecks: [],
              checkRuns: [{ name: botCheck, status: "completed", conclusion: "failure", headSha: HEAD, id: 5, completedAt: "2026-12-19T10:05:00Z", summary: "gate missed" }],
              issueComments: [],
              lineComments: [],
              compare: null,
            },
          };
        }
        return {
          ok: true,
          value: {
            head: HEAD,
            requiredChecks: [],
            checkRuns: [{ name: botCheck, status: "in_progress", conclusion: null, headSha: PREV, id: 6 }],
            issueComments: [],
            lineComments: [],
            compare: null,
          },
        };
      },
    };
    registerPrChecksProvider("checks-stub", stub);
    const checks = command("pr.checks");

    const settled = await checks.execute({ pr: "12", provider: "checks-stub" }, context);
    expect(settled).toMatchObject({ status: "ok", code: "pr.checks.ok", exitCode: 0 });
    expect(settled.status === "ok" ? settled.data : {}).toMatchObject({
      head: HEAD,
      pushIdle: true,
      settled: true,
      requiredCi: { status: "green", total: 1, green: 1, pending: 0, failing: 0 },
      bot: { state: "settled", inherited: false, reviewedHead: HEAD },
      activeBlockers: [],
    });
    expect(calls).toHaveLength(0);

    mode = "inherited";
    const inherited = await checks.execute({ pr: "12", provider: "checks-stub" }, context);
    expect(inherited.status === "ok" ? inherited.data : {}).toMatchObject({
      settled: true,
      bot: { state: "settled", inherited: true, reviewedHead: PREV },
    });

    mode = "neutral";
    const neutral = await checks.execute({ pr: "12", provider: "checks-stub" }, context);
    expect(neutral.status === "ok" ? neutral.data : {}).toMatchObject({
      settled: false,
      pushIdle: true,
      bot: { state: "neutral" },
    });

    mode = "failed";
    const failed = await checks.execute({ pr: "12", provider: "checks-stub" }, context);
    expect(failed.status === "ok" ? failed.data : {}).toMatchObject({
      settled: false,
      bot: { state: "failed", summary: "gate missed" },
    });

    mode = "running";
    const running = await checks.execute({ pr: "12", provider: "checks-stub" }, context);
    expect(running.status === "ok" ? running.data : {}).toMatchObject({
      settled: false,
      pushIdle: false,
      bot: { state: "running" },
    });

    mode = "moved";
    const moved = await checks.execute({ pr: "12", provider: "checks-stub" }, context);
    expect(moved).toMatchObject({ status: "refused", code: "pr.checks.head-moved", exitCode: 1 });
    expect(moved.status === "ok" ? "" : (moved.details?.recovery as string)).toContain("mstar pr checks --pr <n>");
  });

  test("the built-in github adapter pins GH_HOST, paginates, compares on empty increment, and detects head drift", async () => {
    const { context } = fixture();
    const seenEnv: Array<string | undefined> = [];
    const seenArgv: string[][] = [];
    let viewCount = 0;
    let trailingHead = HEAD;

    context.effects.spawn = async (request) => {
      const argv = request.argv.map(String);
      seenArgv.push(argv);
      seenEnv.push(request.env?.GH_HOST);
      if (argv[0] === "gh" && argv[1] === "pr" && argv[2] === "view") {
        viewCount += 1;
        if (viewCount === 1) {
          return {
            exitCode: 0, signal: null, stderr: "",
            stdout: JSON.stringify({ url: "https://github.enterprise.local/o/r/pull/9", headRefOid: HEAD, commits: [{ oid: PREV }, { oid: HEAD }] }),
          };
        }
        return { exitCode: 0, signal: null, stderr: "", stdout: JSON.stringify({ headRefOid: trailingHead }) };
      }
      if (argv[0] === "gh" && argv[1] === "pr" && argv[2] === "checks") {
        return {
          exitCode: 0, signal: null, stderr: "",
          stdout: JSON.stringify([{ name: "ci", state: "SUCCESS", bucket: "pass" }]),
        };
      }
      if (argv[0] === "gh" && argv[1] === "api" && argv[2]?.includes(`/commits/${HEAD}/check-runs`)) {
        return {
          exitCode: 0, signal: null, stderr: "",
          stdout: JSON.stringify({
            check_runs: [{ id: 11, name: "mstar-inspector review", status: "completed", conclusion: "success", head_sha: HEAD, completed_at: "2026-12-19T10:00:00Z", output: { summary: "ok" } }],
          }),
        };
      }
      if (argv[0] === "gh" && argv[1] === "api" && argv[2]?.includes(`/commits/${PREV}/check-runs`)) {
        return { exitCode: 0, signal: null, stderr: "", stdout: JSON.stringify({ check_runs: [] }) };
      }
      if (argv[0] === "gh" && argv[1] === "api" && argv[2]?.includes("/issues/9/comments")) {
        return {
          exitCode: 0, signal: null, stderr: "",
          stdout: JSON.stringify([{ id: 1, updated_at: "2026-12-19T09:50:00Z", body: comment(PREV, "ship it") }]),
        };
      }
      if (argv[0] === "gh" && argv[1] === "api" && argv[2]?.includes("/pulls/9/comments")) {
        return { exitCode: 0, signal: null, stderr: "", stdout: JSON.stringify([]) };
      }
      if (argv[0] === "gh" && argv[1] === "api" && argv[2]?.includes(`/compare/${PREV}...${HEAD}`)) {
        return {
          exitCode: 0, signal: null, stderr: "",
          stdout: JSON.stringify({ status: "ahead", files: [] }),
        };
      }
      return { exitCode: 1, signal: null, stdout: "", stderr: `unexpected ${argv.join(" ")}` };
    };

    const checks = command("pr.checks");
    const okResult = await checks.execute({ pr: "9" }, context);
    expect(okResult).toMatchObject({ status: "ok", code: "pr.checks.ok" });
    expect(okResult.status === "ok" ? okResult.data : {}).toMatchObject({
      settled: true,
      bot: { state: "settled", inherited: true, reviewedHead: PREV },
    });
    expect(seenEnv.slice(1).every((host) => host === "github.enterprise.local")).toBe(true);
    expect(seenArgv.some((argv) => argv[2]?.includes(`/compare/${PREV}...${HEAD}`))).toBe(true);

    viewCount = 0;
    trailingHead = "cccccccccccccccccccccccccccccccccccccccc";
    const moved = await checks.execute({ pr: "9" }, context);
    expect(moved).toMatchObject({ status: "refused", code: "pr.checks.head-moved" });
  });

  test("refuses unsupported provider, missing gh executable, and strict unknown inputs with recovery", async () => {
    const { context } = fixture();
    const checks = command("pr.checks");

    const unsupported = await checks.execute({ pr: "9", provider: "gitlab" }, context);
    expect(unsupported).toMatchObject({ status: "refused", code: "pr.checks.unsupported-provider", exitCode: 1 });
    expect(unsupported.status === "ok" ? "" : (unsupported.details?.recovery as string)).toContain("mstar pr checks --pr <n>");

    const invalid = await checks.execute({ pr: "9", unknownFlag: "x" }, context);
    expect(invalid).toMatchObject({ status: "usage", code: "command.invalid-input", exitCode: 2 });

    context.effects.spawn = async () => {
      throw Object.assign(new Error("spawn gh ENOENT"), { code: "process.not-found", exitCode: 127, executable: "gh" });
    };
    const missingGh = await checks.execute({ pr: "9" }, context);
    expect(missingGh).toMatchObject({ status: "refused", code: "process.not-found", exitCode: 1 });
    expect(missingGh.status === "ok" ? "" : (missingGh.details?.recovery as string)).toContain("mstar pr checks --pr <n>");

    context.effects.spawn = async () => {
      throw Object.assign(new Error("working directory not found: /gone"), { code: "process.cwd-not-found", exitCode: 1, details: { cwd: "/gone" } });
    };
    const goneCwd = await checks.execute({ pr: "9" }, context);
    expect(goneCwd).toMatchObject({ status: "refused", code: "process.cwd-not-found", exitCode: 1 });
    expect(goneCwd.status === "ok" ? "" : (goneCwd.details?.recovery as string)).toContain("mstar pr checks --pr <n>");
    expect(goneCwd.status === "ok" ? "" : (goneCwd.details?.recovery as string)).toContain("mstar mcp --workspace");
  });

  test("refuses wrong-target, unreadable, and page-cap from the built-in github adapter", async () => {
    const { context } = fixture();
    const checks = command("pr.checks");

    context.effects.spawn = async () => ({
      exitCode: 0, signal: null, stderr: "",
      stdout: JSON.stringify({ url: "https://github.com/o/r/pull/99", headRefOid: HEAD, commits: [{ oid: HEAD }] }),
    });
    const wrongTarget = await checks.execute({ pr: "9" }, context);
    expect(wrongTarget).toMatchObject({ status: "refused", code: "pr.checks.wrong-target", exitCode: 1 });
    expect(wrongTarget.status === "ok" ? "" : (wrongTarget.details?.recovery as string)).toContain("mstar pr checks --pr <n>");

    context.effects.spawn = async () => ({ exitCode: 0, signal: null, stderr: "", stdout: "{ not json" });
    const unreadable = await checks.execute({ pr: "9" }, context);
    expect(unreadable).toMatchObject({ status: "refused", code: "pr.checks.unreadable", exitCode: 1 });
    expect(unreadable.status === "ok" ? "" : (unreadable.details?.recovery as string)).toContain("mstar pr checks --pr <n>");

    const fullPage = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, body: `comment ${i}` }));
    context.effects.spawn = async (request) => {
      const argv = request.argv.map(String);
      if (argv[0] === "gh" && argv[1] === "pr" && argv[2] === "view") {
        return { exitCode: 0, signal: null, stderr: "", stdout: JSON.stringify({ url: "https://github.com/o/r/pull/9", headRefOid: HEAD, commits: [{ oid: HEAD }] }) };
      }
      if (argv[0] === "gh" && argv[1] === "pr" && argv[2] === "checks") {
        return { exitCode: 0, signal: null, stderr: "", stdout: JSON.stringify([]) };
      }
      if (argv[0] === "gh" && argv[1] === "api" && argv[2]?.includes("/check-runs")) {
        return { exitCode: 0, signal: null, stderr: "", stdout: JSON.stringify({ check_runs: [] }) };
      }
      if (argv[0] === "gh" && argv[1] === "api" && argv[2]?.includes("/issues/9/comments")) {
        return { exitCode: 0, signal: null, stderr: "", stdout: JSON.stringify(fullPage) };
      }
      return { exitCode: 0, signal: null, stderr: "", stdout: JSON.stringify([]) };
    };
    const capped = await checks.execute({ pr: "9", maxPages: "1" }, context);
    expect(capped).toMatchObject({ status: "refused", code: "pr.checks.page-cap", exitCode: 1 });
    expect(capped.status === "ok" ? "" : (capped.details?.recovery as string)).toContain("mstar pr checks --pr <n> --max-pages <n>");
  });

  test("does not fall back to an older comment sha when newest marked comment lacks sha, refuses signaled checks, and bounds pr/maxPages", async () => {
    const { context } = fixture();
    const checks = command("pr.checks");
    const seenArgv: string[][] = [];

    context.effects.spawn = async (request) => {
      const argv = request.argv.map(String);
      seenArgv.push(argv);
      if (argv[0] === "gh" && argv[1] === "pr" && argv[2] === "view") {
        return { exitCode: 0, signal: null, stderr: "", stdout: JSON.stringify({ url: "https://github.com/o/r/pull/9", headRefOid: HEAD, commits: [{ oid: HEAD }] }) };
      }
      if (argv[0] === "gh" && argv[1] === "pr" && argv[2] === "checks") {
        return { exitCode: 0, signal: null, stderr: "", stdout: JSON.stringify([]) };
      }
      if (argv[0] === "gh" && argv[1] === "api" && argv[2]?.includes("/check-runs")) {
        return { exitCode: 0, signal: null, stderr: "", stdout: JSON.stringify({ check_runs: [] }) };
      }
      if (argv[0] === "gh" && argv[1] === "api" && argv[2]?.includes("/issues/9/comments")) {
        return {
          exitCode: 0, signal: null, stderr: "",
          stdout: JSON.stringify([
            { id: 1, updated_at: "2026-12-19T09:00:00Z", body: comment(PREV, "ship it") },
            { id: 2, updated_at: "2026-12-19T10:00:00Z", body: comment(PREV, "ship it").replace(` sha=${PREV}`, "") },
          ]),
        };
      }
      return { exitCode: 0, signal: null, stderr: "", stdout: JSON.stringify([]) };
    };
    const noCompare = await checks.execute({ pr: "9" }, context);
    expect(noCompare).toMatchObject({ status: "ok", code: "pr.checks.ok" });
    expect(seenArgv.some((argv) => argv[2]?.includes("/compare/"))).toBe(false);

    context.effects.spawn = async (request) => {
      const argv = request.argv.map(String);
      if (argv[0] === "gh" && argv[1] === "pr" && argv[2] === "view") {
        return { exitCode: 0, signal: null, stderr: "", stdout: JSON.stringify({ url: "https://github.com/o/r/pull/9", headRefOid: HEAD, commits: [{ oid: HEAD }] }) };
      }
      if (argv[0] === "gh" && argv[1] === "pr" && argv[2] === "checks") {
        return { exitCode: null, signal: "SIGTERM", stdout: "", stderr: "no required checks reported" };
      }
      return { exitCode: 0, signal: null, stderr: "", stdout: JSON.stringify([]) };
    };
    const signaled = await checks.execute({ pr: "9" }, context);
    expect(signaled).toMatchObject({ status: "refused", code: "pr.checks.unavailable", exitCode: 1 });

    const unsafePr = await checks.execute({ pr: "9007199254740993" }, context);
    expect(unsafePr).toMatchObject({ status: "usage", exitCode: 2 });

    const excessivePages = await checks.execute({ pr: "9", maxPages: "501" }, context);
    expect(excessivePages).toMatchObject({ status: "usage", exitCode: 2 });
  });

  test("refuses explicit empty marker-prefix for default marker-publishing bot while allowing custom marker-less bots", async () => {
    const { context } = fixture();
    const checks = command("pr.checks");

    for (const markerPrefix of ["", "   "]) {
      const refused = await checks.execute({ pr: "9", markerPrefix }, context);
      expect(refused).toMatchObject({ status: "refused", code: "pr.checks.marker-prefix-required", exitCode: 1 });
      expect(refused.status === "ok" ? "" : (refused.details?.recovery as string)).toContain("mstar pr checks --pr <n>");
    }

    context.effects.spawn = async (request) => {
      const argv = request.argv.map(String);
      if (argv[0] === "gh" && argv[1] === "pr" && argv[2] === "view") {
        return { exitCode: 0, signal: null, stderr: "", stdout: JSON.stringify({ url: "https://github.com/my-org/my_repo.js/pull/9", headRefOid: HEAD, commits: [{ oid: HEAD }] }) };
      }
      if (argv[0] === "gh" && argv[1] === "pr" && argv[2] === "checks") {
        return { exitCode: 0, signal: null, stderr: "", stdout: JSON.stringify([]) };
      }
      if (argv[0] === "gh" && argv[1] === "api" && argv[2]?.includes("/check-runs")) {
        return {
          exitCode: 0, signal: null, stderr: "",
          stdout: JSON.stringify({ check_runs: [{ name: "Greptile Review", status: "completed", conclusion: "success", head_sha: HEAD }] }),
        };
      }
      return { exitCode: 0, signal: null, stderr: "", stdout: JSON.stringify([]) };
    };
    const customOk = await checks.execute({ pr: "9", botCheck: "Greptile Review", markerPrefix: "" }, context);
    expect(customOk).toMatchObject({ status: "ok", code: "pr.checks.ok" });
    expect(customOk.status === "ok" ? customOk.data : {}).toMatchObject({ settled: true, bot: { state: "settled" } });
  });

  test("rejects traversal and invalid owner/repo characters in PR URLs", async () => {
    const { context } = fixture();
    const checks = command("pr.checks");

    for (const url of [
      "https://github.com/../repo/pull/9",
      "https://github.com/owner/./pull/9",
      "https://github.com/owner/bad%2frepo/pull/9",
      "https://github.com/bad owner/repo/pull/9",
      "https://github.com/owner/repo?x=1/pull/9",
    ]) {
      context.effects.spawn = async () => ({
        exitCode: 0, signal: null, stderr: "",
        stdout: JSON.stringify({ url, headRefOid: HEAD, commits: [{ oid: HEAD }] }),
      });
      const refused = await checks.execute({ pr: "9" }, context);
      expect(refused).toMatchObject({ status: "refused", code: "pr.checks.unavailable", exitCode: 1 });
    }
  });
});
