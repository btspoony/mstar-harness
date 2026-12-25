import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pushCheckInspectorBlockers } from "@mstar-harness/engine/workflow";
import { executeCommand, getCommandDefinitions } from "../src/definitions.js";
import type { InvocationContext } from "../src/types.js";
import { assertClassifiedEnvelope, assertFamilyInventory, assertWrapperOutcome } from "./navigation-family.test-support.js";

const roots: string[] = [];
afterAll(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

type Spawn = InvocationContext["effects"]["spawn"];
type SpawnRequest = Parameters<Spawn>[0];
type SpawnResult = Awaited<ReturnType<Spawn>>;

function context(cwd: string, spawn?: Spawn): InvocationContext {
  return {
    cwd, controlRoot: null, versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      readInput: async () => "", spawn: spawn ?? (async () => ({ exitCode: 0, signal: null, stdout: "", stderr: "" })),
      startDashboard: async () => { throw new Error("unused"); },
      startView: async () => { throw new Error("unused"); },
      openBrowser: async () => { throw new Error("unused"); },
    },
  };
}

function fakeGh(reply: (argv: readonly string[], request: SpawnRequest) => unknown): Spawn {
  return async (request) => {
    const value = reply(request.argv, request);
    if (value instanceof Error) throw value;
    if (value !== null && typeof value === "object" && "exitCode" in value && "stdout" in value && "stderr" in value) {
      return value as SpawnResult;
    }
    return { exitCode: 0, signal: null, stdout: typeof value === "string" ? value : JSON.stringify(value), stderr: "" };
  };
}

function pushCheckGh(options: {
  view?: unknown;
  commits: (endpoint: string) => unknown;
  checkRuns?: (sha: string, endpoint: string) => unknown;
  onCall?: (argv: readonly string[], request: SpawnRequest) => void;
}): Spawn {
  return fakeGh((argv, request) => {
    options.onCall?.(argv, request);
    if (argv[1] === "pr" && argv[2] === "view") return options.view;
    if (argv[1] === "api" && typeof argv[2] === "string") {
      const endpoint = argv[2];
      if (endpoint.includes("/pulls/7/commits?")) return options.commits(endpoint);
      const match = /\/commits\/([^/]+)\/check-runs\?/.exec(endpoint);
      if (match !== null && options.checkRuns !== undefined) return options.checkRuns(match[1]!, endpoint);
    }
    throw new Error(`unexpected gh invocation: ${argv.join(" ")}`);
  });
}

function pageOf(endpoint: string): number {
  return Number(/[?&]page=(\d+)/.exec(endpoint)?.[1] ?? "1");
}

describe("pushCheckInspectorBlockers", () => {
  test("returns active mstar-inspector runs case-insensitively and ignores completed or unrelated runs", () => {
    const blockers = pushCheckInspectorBlockers([
      { sha: "aaaaaaa", checkRuns: [
        { name: "mstar-inspector review", status: "in_progress" },
        { name: "mstar-inspectorx", status: "pending" },
        { name: "MSTAR-INSPECTOR review", status: "pending" },
        { name: "MSTAR-INSPECTOR review", status: "COMPLETED" },
        { name: "mstar-inspector review", status: "completed" },
        { name: "inspector-review", status: "queued" },
        { name: "mstar-inspector test", status: "waiting" },
        { name: "mstar-inspector lint", status: "requested" },
        { name: "mstar-inspector build", status: "queued" },
      ] },
    ]);
    expect(blockers).toEqual([
      { sha: "aaaaaaa", name: "mstar-inspector review", status: "in_progress" },
      { sha: "aaaaaaa", name: "mstar-inspectorx", status: "pending" },
      { sha: "aaaaaaa", name: "MSTAR-INSPECTOR review", status: "pending" },
      { sha: "aaaaaaa", name: "mstar-inspector test", status: "waiting" },
      { sha: "aaaaaaa", name: "mstar-inspector lint", status: "requested" },
      { sha: "aaaaaaa", name: "mstar-inspector build", status: "queued" },
    ]);
  });
});

describe("iteration.push-check --pr inspector scan", () => {
  const view = { url: "https://github.com/acme/widget/pull/7", headRefOid: "bbbbbbb" };
  const commits = [{ sha: "aaaaaaa" }, { sha: "bbbbbbb" }];

  test("refuses active mstar-inspector runs across commits and passes GH_HOST on every api call", async () => {
    const calls: Array<{ argv: readonly string[]; env: Readonly<Record<string, string>> }> = [];
    const activeRuns: Record<string, unknown> = {
      aaaaaaa: [{ name: "mstar-inspector review", status: "in_progress" }],
      bbbbbbb: [
        { name: "mstar-inspector test", status: "queued" },
        { name: "ci / build", status: "in_progress" },
      ],
    };
    const spawn = pushCheckGh({
      view, commits: () => commits, checkRuns: (sha) => activeRuns[sha],
      onCall: (argv, request) => calls.push({ argv, env: request.env }),
    });
    const result = await executeCommand("iteration.push-check", { iteration: "i1", pr: 7 }, context(process.cwd(), spawn));
    expect(result).toMatchObject({
      status: "refused", code: "iteration.push-check.inspector-active", exitCode: 1,
      message: expect.stringContaining("push blocked by active mstar-inspector check-runs on PR #7"),
      details: {
        iteration: "i1", pr: 7,
        blockers: [
          { sha: "aaaaaaa", name: "mstar-inspector review", status: "in_progress" },
          { sha: "bbbbbbb", name: "mstar-inspector test", status: "queued" },
        ],
      },
    });
    if (result.status === "ok") throw new Error("expected inspector-active refusal");
    expect(result.details?.recovery).toBe(
      "Wait for every listed mstar-inspector check to complete (gh pr checks <n> --watch), then rerun mstar iteration push-check --iteration <id> --pr <n>. The command never waits or retries by itself.",
    );
    expect(calls.filter((call) => call.argv[1] === "api")).toHaveLength(3);
    expect(calls.filter((call) => call.argv[1] === "api").every((call) => call.env.GH_HOST === "github.com")).toBe(true);
  });

  test("returns allowed with scannedCommits when every mstar-inspector run is completed", async () => {
    const spawn = pushCheckGh({
      view: { url: "https://ghe.example.test:8443/acme/widget/pull/7", headRefOid: "bbbbbbb" },
      commits: () => commits,
      checkRuns: (sha) => sha === "aaaaaaa"
        ? [{ name: "mstar-inspector review", status: "completed" }]
        : [{ name: "MSTAR-INSPECTOR review", status: "COMPLETED" }],
    });
    const result = await executeCommand("iteration.push-check", { iteration: "i1", pr: 7 }, context(process.cwd(), spawn));
    expect(result).toMatchObject({
      status: "ok",
      data: { iteration: "i1", allowed: true, blockers: [], pr: 7, scannedCommits: 2 },
    });
  });

  test("accepts wrapped check_runs clear pages", async () => {
    const spawn = pushCheckGh({
      view,
      commits: () => commits,
      checkRuns: (sha) => ({
        total_count: 1,
        check_runs: [{ name: sha === "aaaaaaa" ? "mstar-inspector review" : "MSTAR-INSPECTOR review", status: "completed" }],
      }),
    });
    const result = await executeCommand("iteration.push-check", { iteration: "i1", pr: 7 }, context(process.cwd(), spawn));
    expect(result).toMatchObject({
      status: "ok",
      data: { iteration: "i1", allowed: true, blockers: [], pr: 7, scannedCommits: 2 },
    });
  });

  test("refuses wrapped check_runs active inspector pages with the named cause", async () => {
    const spawn = pushCheckGh({
      view,
      commits: () => commits,
      checkRuns: (sha) => ({
        total_count: sha === "bbbbbbb" ? 1 : 0,
        check_runs: sha === "bbbbbbb"
          ? [{ name: "mstar-inspector review", status: "in_progress" }]
          : [],
      }),
    });
    const result = await executeCommand("iteration.push-check", { iteration: "i1", pr: 7 }, context(process.cwd(), spawn));
    expect(result).toMatchObject({
      status: "refused",
      code: "iteration.push-check.inspector-active",
      exitCode: 1,
      message: expect.stringContaining("push blocked by active mstar-inspector check-runs on PR #7"),
      details: {
        iteration: "i1",
        pr: 7,
        blockers: [{ sha: "bbbbbbb", name: "mstar-inspector review", status: "in_progress" }],
      },
    });
  });

  test("scans every commits page and every check-runs page before deciding", async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => ({ sha: `c${String(index).padStart(6, "0")}` }));
    const checked: string[] = [];
    const commitPages: number[] = [];
    const spawn = pushCheckGh({
      view,
      commits: (endpoint) => {
        const page = pageOf(endpoint);
        commitPages.push(page);
        return page === 1 ? firstPage : [{ sha: "bbbbbbb" }];
      },
      checkRuns: (sha, endpoint) => {
        checked.push(sha);
        if (sha !== "bbbbbbb") return [];
        return pageOf(endpoint) === 1
          ? Array.from({ length: 100 }, () => ({ name: "mstar-inspector review", status: "completed" }))
          : [{ name: "mstar-inspector review", status: "waiting" }];
      },
    });
    const result = await executeCommand("iteration.push-check", { iteration: "i1", pr: 7 }, context(process.cwd(), spawn));
    expect(result).toMatchObject({
      status: "refused", code: "iteration.push-check.inspector-active",
      details: { blockers: [{ sha: "bbbbbbb", name: "mstar-inspector review", status: "waiting" }] },
    });
    expect(commitPages).toEqual([1, 2]);
    expect(new Set(checked)).toEqual(new Set([...firstPage.map(({ sha }) => sha), "bbbbbbb"]));
    expect(checked.filter((sha) => sha === "bbbbbbb")).toHaveLength(2);
  });

  test("refuses with a named cause when gh cannot be executed or the PR is unreadable", async () => {
    const cases: Array<{ name: string; spawn: Spawn; cause: string }> = [
      {
        name: "gh missing",
        spawn: fakeGh(() => { throw Object.assign(new Error("spawn gh ENOENT"), { name: "ENOENT" }); }),
        cause: "ENOENT",
      },
      {
        name: "gh exits 127",
        spawn: pushCheckGh({ view: { exitCode: 127, signal: null, stdout: "", stderr: "" }, commits: () => commits }),
        cause: "127",
      },
      {
        name: "pr view failed",
        spawn: pushCheckGh({ view: { exitCode: 1, signal: null, stdout: "", stderr: "HTTP 404: Not Found\nsecond line" }, commits: () => commits }),
        cause: "HTTP 404: Not Found",
      },
      {
        name: "non-JSON commits page",
        spawn: pushCheckGh({ view, commits: () => "not-json" }),
        cause: "non-JSON",
      },
      {
        name: "head not last",
        spawn: pushCheckGh({ view, commits: () => [{ sha: "bbbbbbb" }, { sha: "aaaaaaa" }], checkRuns: () => [] }),
        cause: "last commit",
      },
      {
        name: "non-list check-runs page",
        spawn: pushCheckGh({ view, commits: () => commits, checkRuns: () => ({ check_runs: "not-a-list" }) }),
        cause: "not a list",
      },
    ];
    for (const entry of cases) {
      const result = await executeCommand("iteration.push-check", { iteration: "i1", pr: 7 }, context(process.cwd(), entry.spawn));
      expect(
        { name: entry.name, status: result.status, code: result.status === "ok" ? undefined : result.code, exitCode: result.exitCode },
        entry.name,
      ).toEqual({ name: entry.name, status: "refused", code: "iteration.push-check.pr-unreadable", exitCode: 1 });
      if (result.status === "ok") throw new Error(`expected pr-unreadable refusal for ${entry.name}`);
      expect(result.message, entry.name).toContain(entry.cause);
      expect(result.message, entry.name).toContain("Confirm gh is installed and authenticated (gh auth status)");
      expect(result.message, entry.name).toContain("Without --pr the command keeps its caller-supplied boolean verdict.");
      expect(result.details?.recovery, entry.name).toContain("gh auth status");
    }
  });

  test("refuses a commit scan that exceeds 100 pages", async () => {
    const fullPage = Array.from({ length: 100 }, (_, index) => ({ sha: `c${String(index).padStart(6, "0")}` }));
    const result = await executeCommand(
      "iteration.push-check", { iteration: "i1", pr: 7 },
      context(process.cwd(), pushCheckGh({ view, commits: () => fullPage })),
    );
    expect(result).toMatchObject({ status: "refused", code: "iteration.push-check.pr-unreadable", exitCode: 1 });
    if (result.status !== "ok") expect(result.message).toContain("exceeds 100 pages");
  });

  test("without --pr keeps the boolean-mode data keys and never spawns", async () => {
    let spawned = false;
    const spawn = fakeGh(() => { spawned = true; return []; });
    const allowed = await executeCommand("iteration.push-check", { iteration: "i1" }, context(process.cwd(), spawn));
    expect(allowed).toMatchObject({ status: "ok", data: { iteration: "i1", allowed: true, blockers: [] } });
    if (allowed.status === "ok") {
      expect(Object.keys(allowed.data as Record<string, unknown>).sort()).toEqual(["allowed", "blockers", "iteration"]);
    }
    expect(spawned).toBe(false);
    const blocked = await executeCommand("iteration.push-check", { iteration: "i1", ciRunning: true, pr: 7 }, context(process.cwd(), spawn));
    expect(blocked).toMatchObject({ status: "refused", code: "PUSH_BLOCKED_CI", exitCode: 1 });
    expect(spawned).toBe(false);
  });
});

describe("coordination-check family navigation", () => {
  test("iteration read outcomes have explicit wrapped classifications", () => {
    const ids = getCommandDefinitions()
      .filter((definition) => ["iteration.status", "iteration.next", "iteration.push-check"].includes(definition.id))
      .map((definition) => definition.id);
    assertFamilyInventory(ids);
    for (const id of ids) assertWrapperOutcome(id);
  });

  test("iteration.status refusal with an isolated root carries navigation", async () => {
    const root = mkdtempSync(join(tmpdir(), "nav-coordination-"));
    roots.push(root);
    const harness = join(root, ".mstar");
    mkdirSync(harness);
    const result = await executeCommand("iteration.status", { iteration: "i1", harness }, context(root));
    expect(["ok", "refused"]).toContain(result.status);
    assertClassifiedEnvelope(result);
  });
});
