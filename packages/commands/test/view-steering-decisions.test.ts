import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { executeCommand } from "../src/index.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const tempDirs: string[] = [];
let savedHome: string | undefined;
let savedProcessLang: string | undefined;

beforeEach(() => {
  savedHome = process.env.HOME;
  savedProcessLang = process.env.MSTAR_PROCESS_LANG;
  delete process.env.MSTAR_PROCESS_LANG;
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-view-steering-home-")));
  tempDirs.push(home);
  process.env.HOME = home;
});

afterEach(() => {
  if (savedHome === undefined) delete process.env.HOME;
  else process.env.HOME = savedHome;
  if (savedProcessLang === undefined) delete process.env.MSTAR_PROCESS_LANG;
  else process.env.MSTAR_PROCESS_LANG = savedProcessLang;
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const DEMO_PLAN = [
  "---",
  "plan_id: plan-demo",
  "verification_surface: api",
  "verification_cadence: sync-checkpoint",
  "goal_contract_revision: r1",
  "goal_contract_confirmed_revision: r1",
  "prototype_revision: p1",
  "---",
  "",
  "# Plan Demo",
  "",
  "## Goal Contract",
  "",
  "### Expected behavior change",
  "",
  "- G1: Health endpoint returns 200 ok",
  "",
  "## Verification Checkpoints",
  "",
  "- CP1: goals=G1; probe=curl /health returns 200 ok",
  "",
].join("\n");

const BUNDLE_ID = "evidence:test-run/plan-demo";
const DECISION_KEY = "steering:memo-001";
const TARGET_REVISION = "r1+p1";

type SteeringFixture = {
  root: string;
  harness: string;
  evidenceDir: string;
  manifestPath: string;
  memoPath: string;
  decisionsPath: string;
};

function invocation(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("view and verify commands must not spawn a process"); },
      async startView() { throw new Error("viewer is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
    },
  };
}

function dataOf(envelope: CommandEnvelope): Record<string, unknown> {
  if (!("data" in envelope) || envelope.data === null || typeof envelope.data !== "object" || Array.isArray(envelope.data)) {
    return {};
  }
  return envelope.data as Record<string, unknown>;
}

function recoveryOf(envelope: CommandEnvelope): string {
  const details = "details" in envelope && envelope.details !== null && typeof envelope.details === "object"
    ? (envelope.details as Record<string, unknown>)
    : {};
  const fromDetails = typeof details.recovery === "string" ? details.recovery : "";
  const topLevel = (envelope as unknown as Record<string, unknown>).recovery;
  const fromEnvelope = typeof topLevel === "string" ? topLevel : "";
  return `${fromDetails}\n${fromEnvelope}`;
}

function memoFromManifest(manifestPath: string, memoId: string): Record<string, unknown> {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { memos?: Array<Record<string, unknown>> };
  const memo = manifest.memos?.find((entry) => entry.memo_id === memoId);
  if (memo === undefined) throw new Error(`memo ${memoId} missing from ${manifestPath}`);
  return memo;
}

async function seededSteeringFixture(): Promise<SteeringFixture> {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-view-steering-")));
  tempDirs.push(root);
  const harness = path.join(root, ".mstar");
  for (const sub of ["notes", "iterations", "evidence"]) mkdirSync(path.join(harness, sub), { recursive: true });
  const planFile = path.join(root, "plan-demo.md");
  writeFileSync(planFile, DEMO_PLAN, "utf8");
  const ctx = invocation(root);

  const init = await executeCommand("verify.init", { run: "test-run", plan: "plan-demo", planFile, harness }, ctx);
  expect(init).toMatchObject({ status: "ok" });
  const drift = await executeCommand(
    "verify.record",
    {
      run: "test-run",
      plan: "plan-demo",
      cp: "CP1",
      verdict: "impl-drift",
      summary: "checkpoint CP1 drifted",
      counterexample: "response header missing",
      harness,
    },
    ctx,
  );
  expect(drift).toMatchObject({ status: "ok" });

  const evidenceDir = path.join(harness, "evidence", "test-run", "plan-demo");
  return {
    root,
    harness,
    evidenceDir,
    manifestPath: path.join(evidenceDir, "manifest.json"),
    memoPath: path.join(evidenceDir, "steering", "memo-001.md"),
    decisionsPath: path.join(evidenceDir, "owner-decisions.md"),
  };
}

describe("mstar view steering decisions on 2-level evidence bundles", () => {
  test("view list and view decisions expose the nested plan bundle and its open steering memo", async () => {
    const fixture = await seededSteeringFixture();
    const ctx = invocation(fixture.root);

    const list = await executeCommand("view.list", { harness: fixture.harness, root: "evidence" }, ctx);
    expect(list.status).toBe("ok");
    const bundles = dataOf(list).bundles as Array<Record<string, unknown>> | undefined;
    expect(Array.isArray(bundles)).toBe(true);
    const listed = bundles?.find((entry) => entry.bundleId === BUNDLE_ID);
    expect(listed).toBeDefined();
    expect(listed).toMatchObject({
      root: "evidence",
      relPath: "test-run/plan-demo",
      openMemoCount: 1,
      latestVerdict: "impl-drift",
      pendingCount: 1,
    });

    const decisions = await executeCommand("view.decisions", { harness: fixture.harness, pending: true }, ctx);
    expect(decisions.status).toBe("ok");
    const pending = dataOf(decisions).decisions as Array<Record<string, unknown>> | undefined;
    expect(Array.isArray(pending)).toBe(true);
    const steering = pending?.find((entry) => entry.decisionKey === DECISION_KEY);
    expect(steering).toBeDefined();
    expect(steering).toMatchObject({
      bundleId: BUNDLE_ID,
      kind: "steering",
      targetRevision: TARGET_REVISION,
    });
    const options = steering?.options as Array<Record<string, unknown>> | undefined;
    expect(options?.map((option) => option.id)).toEqual(
      expect.arrayContaining(["fix-reverify", "owner-waive", "reopen-plan"]),
    );
  });

  test("owner-waive writes an append-only receipt and resolves the memo in manifest and steering file", async () => {
    const fixture = await seededSteeringFixture();
    const ctx = invocation(fixture.root);

    const decided = await executeCommand(
      "view.decide",
      {
        harness: fixture.harness,
        bundle: BUNDLE_ID,
        key: DECISION_KEY,
        revision: TARGET_REVISION,
        action: "owner-waive",
        note: "Owner accepts residual risk for CP1",
      },
      ctx,
    );
    expect(decided).toMatchObject({ status: "ok", code: "view.decided", exitCode: 0 });
    const receipt = dataOf(decided).receipt as Record<string, unknown> | undefined;
    expect(receipt).toMatchObject({
      bundleId: BUNDLE_ID,
      decisionKey: DECISION_KEY,
      targetRevision: TARGET_REVISION,
      action: "owner-waive",
    });
    expect(String(receipt?.receiptId)).toMatch(/^OD-\d+$/);

    expect(memoFromManifest(fixture.manifestPath, "memo-001")).toMatchObject({
      status: "resolved",
      disposition: "owner-waived",
    });
    const memoContent = readFileSync(fixture.memoPath, "utf8");
    expect(memoContent).toMatch(/^status:\s*resolved\s*$/m);
    expect(memoContent).toMatch(/^disposition:\s*owner-waived\s*$/m);

    expect(existsSync(fixture.decisionsPath)).toBe(true);
    const decisionsLog = readFileSync(fixture.decisionsPath, "utf8");
    expect(decisionsLog).toContain(`decision_key: ${JSON.stringify(DECISION_KEY)}`);
    expect(decisionsLog).toContain('action: "owner-waive"');
    expect(decisionsLog).toContain(`receipt_id: ${JSON.stringify(receipt?.receiptId)}`);

    const after = await executeCommand("view.decisions", { harness: fixture.harness, pending: true }, ctx);
    expect(after.status).toBe("ok");
    const pendingAfter = dataOf(after).decisions as Array<Record<string, unknown>> | undefined;
    expect(pendingAfter?.some((entry) => entry.decisionKey === DECISION_KEY)).toBe(false);
  });

  test("reopen-plan writes an append-only receipt and resolves the memo as plan-reopened", async () => {
    const fixture = await seededSteeringFixture();
    const ctx = invocation(fixture.root);

    const decided = await executeCommand(
      "view.decide",
      {
        harness: fixture.harness,
        bundle: BUNDLE_ID,
        key: DECISION_KEY,
        revision: TARGET_REVISION,
        action: "reopen-plan",
        note: "Reopen the plan to cover CP1 before continuing",
      },
      ctx,
    );
    expect(decided).toMatchObject({ status: "ok", code: "view.decided", exitCode: 0 });
    const receipt = dataOf(decided).receipt as Record<string, unknown> | undefined;
    expect(receipt).toMatchObject({
      bundleId: BUNDLE_ID,
      decisionKey: DECISION_KEY,
      action: "reopen-plan",
    });

    expect(memoFromManifest(fixture.manifestPath, "memo-001")).toMatchObject({
      status: "resolved",
      disposition: "plan-reopened",
    });
    const memoContent = readFileSync(fixture.memoPath, "utf8");
    expect(memoContent).toMatch(/^status:\s*resolved\s*$/m);
    expect(memoContent).toMatch(/^disposition:\s*plan-reopened\s*$/m);
    const decisionsLog = readFileSync(fixture.decisionsPath, "utf8");
    expect(decisionsLog).toContain(`decision_key: ${JSON.stringify(DECISION_KEY)}`);
    expect(decisionsLog).toContain('action: "reopen-plan"');
  });

  test("invalid or unauthorized steering decisions are refused with an executable recovery", async () => {
    const fixture = await seededSteeringFixture();
    const ctx = invocation(fixture.root);

    const refusals = [
      {
        label: "unknown steering memo",
        input: { key: "steering:memo-999", action: "owner-waive", note: "Owner accepts residual risk" },
      },
      {
        label: "owner-waive without a reason",
        input: { key: DECISION_KEY, action: "owner-waive" },
      },
      {
        label: "action not offered by the steering decision",
        input: { key: DECISION_KEY, action: "approve" },
      },
    ];

    for (const { label, input } of refusals) {
      const refused = await executeCommand(
        "view.decide",
        {
          harness: fixture.harness,
          bundle: BUNDLE_ID,
          revision: TARGET_REVISION,
          ...input,
        },
        ctx,
      );
      expect(refused.status, label).toBe("refused");
      expect(refused.exitCode, label).toBe(1);
      const message = "message" in refused && typeof refused.message === "string" ? refused.message : "";
      expect(`${recoveryOf(refused)}\n${message}`, label).toMatch(/mstar\s+/);
    }

    expect(memoFromManifest(fixture.manifestPath, "memo-001")).toMatchObject({ status: "open" });
    expect(readFileSync(fixture.memoPath, "utf8")).toMatch(/^status:\s*open\s*$/m);
  });
});
