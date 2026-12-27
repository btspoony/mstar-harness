import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { getCommandDefinitions } from "../src/index.js";
import { registerPrChecksProvider, type PrChecksProvider } from "../src/families/pr.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "../src/types.js";

const HEAD = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const PREV = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const comment = (sha: string, verdict: string) =>
  `<!-- mstar-inspector:review:v1 publication:v1 mode=review sha=${sha} -->\nVerdict: \`${verdict}\`\n`;

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const cwd = mkdtempSync(path.join(os.tmpdir(), "pr-checks-contract-"));
  roots.push(cwd);
  const context: InvocationContext = {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: null, plugin: null, host: null, platform: null },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { return { exitCode: 1, signal: null, stdout: "", stderr: "unexpected spawn" }; },
      async startView() { throw new Error("unexpected viewer effect"); },
      async openBrowser() { throw new Error("unexpected browser effect"); },
    },
  };
  return { context };
}

function command(id: string): CommandDefinition {
  const found = getCommandDefinitions().find((definition) => definition.id === id);
  if (found === undefined) throw new Error(`Missing command ${id}`);
  return found;
}

const recoveryOf = (envelope: CommandEnvelope) =>
  envelope.status === "ok" ? "" : String(envelope.details?.recovery ?? "");

const dataOf = <T>(envelope: CommandEnvelope): T => {
  if (envelope.status !== "ok") throw new Error(`expects ok, got ${envelope.status}: ${envelope.message}`);
  return envelope.data as T;
};

interface ChecksData {
  settled: boolean;
  warnings: string[];
  requiredCi: { status: string; total: number };
  bots: Array<{ name: string; state: string; settled: boolean }>;
  activeBlockers: string[];
}

function registerChecksProvider(snapshot: Record<string, unknown>): void {
  const stub: PrChecksProvider = {
    async resolve() {
      return { ok: true, value: { head: HEAD, host: "github.example", owner: "o", repo: "r", commitShas: [PREV, HEAD] } };
    },
    async readChecks() { return { ok: true, value: snapshot as never }; },
  };
  registerPrChecksProvider("checks-contract-stub", stub);
}

const green = { name: "ci", status: "completed", conclusion: "success", headSha: HEAD };
const inspectorRun = { name: "mstar-inspector review", status: "completed", conclusion: "success", headSha: HEAD, id: 2, completedAt: "2026-12-19T10:00:00Z", summary: "ok" };

describe("pr checks multi-bot contract", () => {
  test("repeatable --bot-check passes both bots through and settles only when every bot is green on head", async () => {
    const { context } = fixture();
    const checks = command("pr.checks");
    expect(checks.cli.options.find((option) => option.key === "botCheck")).toMatchObject({ variadic: true });
    expect(checks.input.safeParse({ pr: "12", botCheck: ["mstar-inspector review", "External Review"] }).success).toBe(true);
    expect(checks.input.safeParse({ pr: "12", botCheck: "External Review" }).success).toBe(true);

    const base = {
      head: HEAD,
      requiredChecks: [green],
      issueComments: [{ body: comment(HEAD, "ship it"), updatedAt: "2026-12-19T10:00:01Z", id: 1 }],
      lineComments: [],
      compare: null,
    };
    registerChecksProvider({
      ...base,
      checkRuns: [inspectorRun, { name: "External Review", status: "completed", conclusion: "success", headSha: HEAD, id: 3 }],
    });

    const both = await checks.execute({ pr: "12", provider: "checks-contract-stub", botCheck: ["mstar-inspector review", "External Review"] }, context);
    expect(both).toMatchObject({ status: "ok", code: "pr.checks.ok", exitCode: 0 });
    expect(dataOf<ChecksData>(both)).toMatchObject({
      settled: true,
      warnings: [],
      requiredCi: { status: "green", total: 1 },
      bots: [
        { name: "mstar-inspector review", state: "settled", settled: true },
        { name: "External Review", state: "settled", settled: true },
      ],
      activeBlockers: [],
    });

    const single = await checks.execute({ pr: "12", provider: "checks-contract-stub", botCheck: "External Review" }, context);
    expect(dataOf<ChecksData>(single).bots).toEqual([expect.objectContaining({ name: "External Review", state: "settled" })]);

    registerChecksProvider({
      ...base,
      checkRuns: [inspectorRun, { name: "External Review", status: "completed", conclusion: "failure", headSha: HEAD, id: 3 }],
    });
    const partial = await checks.execute({ pr: "12", provider: "checks-contract-stub", botCheck: ["mstar-inspector review", "External Review"] }, context);
    expect(dataOf<ChecksData>(partial)).toMatchObject({
      settled: false,
      bots: [
        { name: "mstar-inspector review", state: "settled", settled: true },
        { name: "External Review", state: "failed", settled: false },
      ],
    });
    expect(dataOf<ChecksData>(partial).activeBlockers.some((entry) => entry.includes("External Review"))).toBe(true);
  });

  test("reports requiredCi none with a diagnostic warning instead of a silent pass", async () => {
    const { context } = fixture();
    const checks = command("pr.checks");
    registerChecksProvider({
      head: HEAD,
      requiredChecks: [],
      checkRuns: [inspectorRun],
      issueComments: [{ body: comment(HEAD, "ship it"), updatedAt: "2026-12-19T10:00:01Z", id: 1 }],
      lineComments: [],
      compare: null,
    });

    const envelope = await checks.execute({ pr: "12", provider: "checks-contract-stub" }, context);
    expect(envelope).toMatchObject({ status: "ok", code: "pr.checks.ok", exitCode: 0 });
    const data = dataOf<ChecksData>(envelope);
    expect(data).toMatchObject({ settled: false, requiredCi: { status: "none", total: 0 } });
    expect(data.warnings.some((warning) => warning.includes("requiredCi") && warning.includes("no required checks"))).toBe(true);
    expect(data.bots).toEqual([expect.objectContaining({ name: "mstar-inspector review", state: "settled" })]);
  });

  test("blocks settlement when an explicitly requested bot has no check-run, while the omitted default stays non-blocking", async () => {
    const { context } = fixture();
    const checks = command("pr.checks");
    const base = {
      head: HEAD,
      requiredChecks: [green],
      issueComments: [{ body: comment(HEAD, "ship it"), updatedAt: "2026-12-19T10:00:01Z", id: 1 }],
      lineComments: [],
      compare: null,
    };

    registerChecksProvider({ ...base, checkRuns: [inspectorRun] });
    const missing = await checks.execute({
      pr: "12",
      provider: "checks-contract-stub",
      botCheck: ["mstar-inspector review", "External Review"],
    }, context);
    expect(missing).toMatchObject({ status: "ok", code: "pr.checks.ok", exitCode: 0 });
    const missingData = dataOf<ChecksData>(missing);
    expect(missingData.settled).toBe(false);
    expect(missingData.bots).toEqual([
      expect.objectContaining({ name: "mstar-inspector review", state: "settled", settled: true }),
      expect.objectContaining({ name: "External Review", state: "not-attached", settled: false }),
    ]);
    expect(missingData.activeBlockers).toContain("bot:External Review:not-attached");

    registerChecksProvider({ ...base, checkRuns: [] });
    const explicitDefault = await checks.execute({ pr: "12", provider: "checks-contract-stub", botCheck: "mstar-inspector review" }, context);
    expect(dataOf<ChecksData>(explicitDefault)).toMatchObject({
      settled: false,
      bots: [{ name: "mstar-inspector review", state: "not-attached", settled: false }],
    });
    expect(dataOf<ChecksData>(explicitDefault).activeBlockers).toContain("bot:mstar-inspector review:not-attached");

    const implicitDefault = await checks.execute({ pr: "12", provider: "checks-contract-stub" }, context);
    expect(dataOf<ChecksData>(implicitDefault)).toMatchObject({
      settled: true,
      bots: [{ name: "mstar-inspector review", state: "not-attached", settled: true }],
      activeBlockers: [],
    });
  });

  test("applies --marker-prefix to the omitted default bot instead of reverting to the default marker", async () => {
    const { context } = fixture();
    const checks = command("pr.checks");
    const base = {
      head: HEAD,
      requiredChecks: [green],
      checkRuns: [inspectorRun],
      lineComments: [],
      compare: null,
    };
    const customMarker = "<!-- custom-review:review:v1";
    const customComment = (sha: string, verdict: string) =>
      `${customMarker} publication:v1 mode=review sha=${sha} -->\nVerdict: \`${verdict}\`\n`;

    registerChecksProvider({
      ...base,
      issueComments: [{ body: customComment(HEAD, "ship it"), updatedAt: "2026-12-19T10:00:01Z", id: 1 }],
    });
    const customOnly = await checks.execute({ pr: "12", provider: "checks-contract-stub", markerPrefix: customMarker }, context);
    expect(customOnly).toMatchObject({ status: "ok", code: "pr.checks.ok", exitCode: 0 });
    const customOnlyData = dataOf<ChecksData>(customOnly);
    expect(customOnlyData).toMatchObject({
      settled: true,
      bots: [{ name: "mstar-inspector review", state: "settled", settled: true }],
    });
    expect(customOnlyData.activeBlockers).not.toContain("bot:mstar-inspector review:comment-missing");

    registerChecksProvider({
      ...base,
      issueComments: [
        { body: comment(PREV, "needs fixes"), updatedAt: "2026-12-19T09:00:00Z", id: 1 },
        { body: customComment(HEAD, "ship it"), updatedAt: "2026-12-19T10:00:01Z", id: 2 },
      ],
    });
    const preferred = await checks.execute({ pr: "12", provider: "checks-contract-stub", markerPrefix: customMarker }, context);
    const preferredData = dataOf<ChecksData>(preferred);
    expect(preferredData.settled).toBe(true);
    expect(preferredData.bots).toEqual([
      expect.objectContaining({ name: "mstar-inspector review", state: "settled", settled: true }),
    ]);
    expect(preferredData.activeBlockers).toEqual([]);
  });

  test("settles an explicit single bot with a custom --marker-prefix and ignores default-marker comments", async () => {
    const { context } = fixture();
    const checks = command("pr.checks");
    const customMarker = "<!-- custom-explicit:v1";
    const customComment = (sha: string, verdict: string) =>
      `${customMarker} publication:v1 mode=review sha=${sha} -->\nVerdict: \`${verdict}\`\n`;

    registerChecksProvider({
      head: HEAD,
      requiredChecks: [green],
      checkRuns: [{ name: "External Review", status: "completed", conclusion: "success", headSha: HEAD, id: 4, completedAt: "2026-12-19T10:00:00Z", summary: "ok" }],
      issueComments: [
        { body: customComment(HEAD, "ship it"), updatedAt: "2026-12-19T10:00:01Z", id: 1 },
        { body: comment(HEAD, "needs fixes"), updatedAt: "2026-12-19T10:05:00Z", id: 2 },
        { body: comment(PREV, "needs fixes"), updatedAt: "2026-12-19T09:00:00Z", id: 3 },
      ],
      lineComments: [],
      compare: null,
    });

    const envelope = await checks.execute({
      pr: "12",
      provider: "checks-contract-stub",
      botCheck: "External Review",
      markerPrefix: customMarker,
    }, context);
    expect(envelope).toMatchObject({ status: "ok", code: "pr.checks.ok", exitCode: 0 });
    const data = dataOf<ChecksData>(envelope);
    expect(data).toMatchObject({
      settled: true,
      bots: [{ name: "External Review", state: "settled", settled: true }],
    });
    expect(data.activeBlockers).not.toContain("bot:External Review:comment-missing");
    expect(data.activeBlockers).toEqual([]);
  });

  test("refuses multi-bot --marker-prefix with a named cause and executable recovery", async () => {
    const { context } = fixture();
    const checks = command("pr.checks");
    registerChecksProvider({
      head: HEAD,
      requiredChecks: [green],
      checkRuns: [inspectorRun],
      issueComments: [],
      lineComments: [],
      compare: null,
    });

    const refused = await checks.execute({
      pr: "12",
      provider: "checks-contract-stub",
      botCheck: ["mstar-inspector review", "External Review"],
      markerPrefix: "<!-- custom:v1",
    }, context);
    expect(refused).toMatchObject({
      status: "refused",
      code: "pr.checks.marker-prefix-multi-bot",
      exitCode: 1,
    });
    expect(refused.status === "ok" ? "" : refused.message).toContain("--marker-prefix");
    expect(recoveryOf(refused)).toContain("mstar pr checks --pr <n> --bot-check <name> --marker-prefix <text>");

    for (const markerPrefix of ["", "   "]) {
      expect(await checks.execute({ pr: "12", provider: "checks-contract-stub", markerPrefix }, context)).toMatchObject({
        status: "refused",
        code: "pr.checks.marker-prefix-required",
        exitCode: 1,
      });
    }
  });
});
