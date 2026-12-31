import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-view-atomicity-home-")));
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

type Fixture = {
  root: string;
  harness: string;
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

async function seededFixture(recordRecovery: boolean): Promise<Fixture> {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-view-atomicity-")));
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
  if (recordRecovery) {
    const recovery = await executeCommand(
      "verify.record",
      {
        run: "test-run",
        plan: "plan-demo",
        cp: "CP1",
        verdict: "on-track",
        summary: "checkpoint CP1 re-verified",
        harness,
      },
      ctx,
    );
    expect(recovery).toMatchObject({ status: "ok" });
  }
  const evidenceDir = path.join(harness, "evidence", "test-run", "plan-demo");
  return {
    root,
    harness,
    manifestPath: path.join(evidenceDir, "manifest.json"),
    memoPath: path.join(evidenceDir, "steering", "memo-001.md"),
    decisionsPath: path.join(evidenceDir, "owner-decisions.md"),
  };
}

function memoFromManifest(manifestPath: string, memoId: string): Record<string, unknown> {
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { memos?: Array<Record<string, unknown>> };
  const memo = manifest.memos?.find((entry) => entry.memo_id === memoId);
  if (memo === undefined) throw new Error(`memo ${memoId} missing from ${manifestPath}`);
  return memo;
}

describe("mstar view decide steering receipt atomicity", () => {
  test("fix-reverify without a post-failure on-track refuses and leaves owner-decisions.md unchanged", async () => {
    const fixture = await seededFixture(false);
    const ctx = invocation(fixture.root);
    const before = existsSync(fixture.decisionsPath) ? readFileSync(fixture.decisionsPath, "utf8") : null;

    const refused = await executeCommand(
      "view.decide",
      {
        harness: fixture.harness,
        bundle: BUNDLE_ID,
        key: DECISION_KEY,
        revision: TARGET_REVISION,
        action: "fix-reverify",
      },
      ctx,
    );
    expect(refused).toMatchObject({ status: "refused", exitCode: 1 });
    const after = existsSync(fixture.decisionsPath) ? readFileSync(fixture.decisionsPath, "utf8") : null;
    expect(after).toBe(before);
    expect(memoFromManifest(fixture.manifestPath, "memo-001")).toMatchObject({ status: "open" });
    expect(readFileSync(fixture.memoPath, "utf8")).toMatch(/^status:\s*open\s*$/m);
  });

  test("fix-reverify with a post-failure on-track writes the receipt and resolves the memo", async () => {
    const fixture = await seededFixture(true);
    const ctx = invocation(fixture.root);

    const decided = await executeCommand(
      "view.decide",
      {
        harness: fixture.harness,
        bundle: BUNDLE_ID,
        key: DECISION_KEY,
        revision: TARGET_REVISION,
        action: "fix-reverify",
        note: "CP1 re-verified after the failure",
      },
      ctx,
    );
    expect(decided).toMatchObject({ status: "ok", code: "view.decided", exitCode: 0 });
    const receipt = (decided as Extract<CommandEnvelope, { status: "ok" }>).data as Record<string, unknown>;
    expect(receipt.receipt).toMatchObject({
      bundleId: BUNDLE_ID,
      decisionKey: DECISION_KEY,
      action: "fix-reverify",
    });
    expect(existsSync(fixture.decisionsPath)).toBe(true);
    expect(readFileSync(fixture.decisionsPath, "utf8")).toContain('action: "fix-reverify"');
    expect(memoFromManifest(fixture.manifestPath, "memo-001")).toMatchObject({
      status: "resolved",
      disposition: "fixed-and-reverified",
      recovery_attempt_id: "att-002",
    });
    expect(readFileSync(fixture.memoPath, "utf8")).toMatch(/^status:\s*resolved\s*$/m);
    expect(readFileSync(fixture.memoPath, "utf8")).toMatch(/^disposition:\s*fixed-and-reverified\s*$/m);
  });

  test("read-only owner-decisions.md refuses fix-reverify without resolving the memo", async () => {
    if (typeof process.getuid === "function" && process.getuid() === 0) return;
    const fixture = await seededFixture(true);
    const ctx = invocation(fixture.root);
    const original = "# Owner Decisions\n\n";
    writeFileSync(fixture.decisionsPath, original, "utf8");
    chmodSync(fixture.decisionsPath, 0o444);
    try {
      const refused = await executeCommand(
        "view.decide",
        {
          harness: fixture.harness,
          bundle: BUNDLE_ID,
          key: DECISION_KEY,
          revision: TARGET_REVISION,
          action: "fix-reverify",
          note: "CP1 re-verified after the failure",
        },
        ctx,
      );
      expect(refused).toMatchObject({ status: "refused", code: "view.decision-write-refused", exitCode: 1 });
      expect(readFileSync(fixture.decisionsPath, "utf8")).toBe(original);
      expect(memoFromManifest(fixture.manifestPath, "memo-001")).toMatchObject({ status: "open" });
      expect(readFileSync(fixture.memoPath, "utf8")).toMatch(/^status:\s*open\s*$/m);
    } finally {
      chmodSync(fixture.decisionsPath, 0o644);
    }
  });

  test("owner-waive refusal rolls back the appended receipt when memo resolution fails", async () => {
    const fixture = await seededFixture(true);
    const ctx = invocation(fixture.root);
    const openMemo = readFileSync(fixture.memoPath, "utf8");
    const resolved = await executeCommand(
      "verify.resolve-memo",
      {
        harness: fixture.harness,
        run: "test-run",
        plan: "plan-demo",
        memo: "memo-001",
        disposition: "fixed-and-reverified",
      },
      ctx,
    );
    expect(resolved).toMatchObject({ status: "ok" });
    writeFileSync(fixture.memoPath, openMemo, "utf8");
    const before = existsSync(fixture.decisionsPath) ? readFileSync(fixture.decisionsPath, "utf8") : null;
    const refused = await executeCommand(
      "view.decide",
      {
        harness: fixture.harness,
        bundle: BUNDLE_ID,
        key: DECISION_KEY,
        revision: TARGET_REVISION,
        action: "owner-waive",
        note: "late waiver after resolution",
      },
      ctx,
    );
    expect(refused).toMatchObject({ status: "refused", code: "view.decision-write-refused", exitCode: 1 });
    const after = existsSync(fixture.decisionsPath) ? readFileSync(fixture.decisionsPath, "utf8") : null;
    expect(after).toBe(before);
  });

  test("select with option owner-waive resolves the memo and writes a waiver receipt", async () => {
    const fixture = await seededFixture(false);
    const ctx = invocation(fixture.root);
    const decided = await executeCommand(
      "view.decide",
      {
        harness: fixture.harness,
        bundle: BUNDLE_ID,
        key: DECISION_KEY,
        revision: TARGET_REVISION,
        action: "select",
        option: "owner-waive",
        note: "owner accepted the risk",
      },
      ctx,
    );
    expect(decided).toMatchObject({ status: "ok", code: "view.decided", exitCode: 0 });
    expect(memoFromManifest(fixture.manifestPath, "memo-001")).toMatchObject({
      status: "resolved",
      disposition: "owner-waived",
    });
  });

  test("owner-waive rollback preserves a single-newline prior receipt and removes the new one", async () => {
    const fixture = await seededFixture(false);
    const ctx = invocation(fixture.root);
    const prior =
      "# Owner Decisions\n\n## Owner decision\n\n```yaml\n\n```\n\n## Owner decision\n\n```yaml\ndecision_id: \"dec-1\"\nreceipt_id: \"OD-001\"\nbundle_id: \"evidence:test-run/plan-demo\"\ndecision_key: \"steering:other\"\ntarget_revision: \"r1+p1\"\naction: \"owner-waive\"\ndecided_at: \"2026-01-01T00:00:00.000Z\"\n```\n";
    writeFileSync(fixture.decisionsPath, prior, "utf8");
    const manifest = JSON.parse(readFileSync(fixture.manifestPath, "utf8")) as { memos: Array<Record<string, unknown>> };
    manifest.memos[0]!.memo_path = path.join(fixture.root, "outside-memo.md");
    writeFileSync(fixture.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    const refused = await executeCommand(
      "view.decide",
      {
        harness: fixture.harness,
        bundle: BUNDLE_ID,
        key: DECISION_KEY,
        revision: TARGET_REVISION,
        action: "owner-waive",
        note: "owner accepted the risk",
      },
      ctx,
    );
    expect(refused).toMatchObject({ status: "refused", code: "view.decision-write-refused", exitCode: 1 });
    const after = readFileSync(fixture.decisionsPath, "utf8");
    expect(after).toBe(prior);
    expect(after).not.toContain("OD-002");
  });

  test("owner-waive rollback on a CRLF log preserves the prior receipt and removes the refused one", async () => {
    const fixture = await seededFixture(false);
    const ctx = invocation(fixture.root);
    const prior = [
      "# Owner Decisions",
      "",
      "## Owner decision",
      "",
      "```yaml",
      'decision_id: "dec-001"',
      'receipt_id: "OD-001"',
      'bundle_id: "evidence:test-run/plan-demo"',
      'decision_key: "goal:lock"',
      'target_revision: "r1+p1"',
      'action: "lock-direction"',
      'decided_at: "2026-01-01T00:00:00.000Z"',
      "```",
      "",
    ].join("\r\n");
    writeFileSync(fixture.decisionsPath, prior, "utf8");
    const manifest = JSON.parse(readFileSync(fixture.manifestPath, "utf8")) as { memos: Array<Record<string, unknown>> };
    manifest.memos[0]!.memo_path = path.join(fixture.root, "outside-memo.md");
    writeFileSync(fixture.manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
    const refused = await executeCommand(
      "view.decide",
      {
        harness: fixture.harness,
        bundle: BUNDLE_ID,
        key: DECISION_KEY,
        revision: TARGET_REVISION,
        action: "owner-waive",
        note: "owner accepted the risk",
      },
      ctx,
    );
    expect(refused).toMatchObject({ status: "refused", code: "view.decision-write-refused", exitCode: 1 });
    const after = readFileSync(fixture.decisionsPath, "utf8");
    expect(after).toBe(prior);
    expect(after).toContain("dec-001");
    expect(after).not.toContain("owner-waive");
  });
});
