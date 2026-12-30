import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { coordinatorSeatCommandFor, executeCommand, isCoordinatorSeatCommand } from "../src/index.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const tempDirs: string[] = [];
let savedHome: string | undefined;
let savedProcessLang: string | undefined;
let savedLeafSeat: string | undefined;
let savedDshLeafSeat: string | undefined;

beforeEach(() => {
  savedHome = process.env.HOME;
  savedProcessLang = process.env.MSTAR_PROCESS_LANG;
  savedLeafSeat = process.env.MSTAR_LEAF_SEAT;
  savedDshLeafSeat = process.env.DSH_MSTAR_LEAF_SEAT;
  delete process.env.MSTAR_PROCESS_LANG;
  delete process.env.MSTAR_LEAF_SEAT;
  delete process.env.DSH_MSTAR_LEAF_SEAT;
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-view-decide-seat-home-")));
  tempDirs.push(home);
  process.env.HOME = home;
});

afterEach(() => {
  const restore = (key: "MSTAR_LEAF_SEAT" | "DSH_MSTAR_LEAF_SEAT", value: string | undefined): void => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  };
  restore("MSTAR_LEAF_SEAT", savedLeafSeat);
  restore("DSH_MSTAR_LEAF_SEAT", savedDshLeafSeat);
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

function invocation(cwd: string, leafSeat?: true): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    ...(leafSeat === true ? { leafSeat: true as const } : {}),
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("view and verify commands must not spawn a process"); },
      async startView() { throw new Error("viewer is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
    },
  };
}

async function seededFixture(): Promise<Fixture> {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-view-decide-seat-")));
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

function recoveryOf(envelope: CommandEnvelope): string {
  const details = "details" in envelope && envelope.details !== null && typeof envelope.details === "object"
    ? (envelope.details as Record<string, unknown>)
    : {};
  const fromDetails = typeof details.recovery === "string" ? details.recovery : "";
  const topLevel = (envelope as unknown as Record<string, unknown>).recovery;
  const fromEnvelope = typeof topLevel === "string" ? topLevel : "";
  return `${fromDetails}\n${fromEnvelope}`;
}

describe("view.decide coordinator-seat authority", () => {
  test("classifies view.decide as a coordinator-seat command", () => {
    expect(isCoordinatorSeatCommand("view.decide")).toBe(true);
    expect(coordinatorSeatCommandFor("mstar_view", "decide")).toBe("view.decide");
  });

  test("refuses a leaf seat context and leaves the steering memo open", async () => {
    const fixture = await seededFixture();
    const refused = await executeCommand(
      "view.decide",
      {
        harness: fixture.harness,
        bundle: BUNDLE_ID,
        key: DECISION_KEY,
        revision: TARGET_REVISION,
        action: "reopen-plan",
        note: "leaf attempt",
      },
      invocation(fixture.root, true),
    );
    expect(refused).toMatchObject({ status: "refused", code: "view.leaf-seat-forbidden", exitCode: 1 });
    const message = "message" in refused && typeof refused.message === "string" ? refused.message : "";
    expect(message).toContain("Leaf-seat sessions cannot");
    const recovery = recoveryOf(refused);
    expect(recovery).toContain("mstar view decide");
    expect(recovery).toContain("coordinator/PM session");
    expect(existsSync(fixture.decisionsPath)).toBe(false);
    expect(memoFromManifest(fixture.manifestPath, "memo-001")).toMatchObject({ status: "open" });
    expect(readFileSync(fixture.memoPath, "utf8")).toMatch(/^status:\s*open\s*$/m);
  });

  test.each(["MSTAR_LEAF_SEAT", "DSH_MSTAR_LEAF_SEAT"] as const)(
    "%s=1 refuses view.decide from the shell marker",
    async (marker) => {
      const fixture = await seededFixture();
      process.env[marker] = "1";
      const refused = await executeCommand(
        "view.decide",
        {
          harness: fixture.harness,
          bundle: BUNDLE_ID,
          key: DECISION_KEY,
          revision: TARGET_REVISION,
          action: "reopen-plan",
          note: "leaf shell attempt",
        },
        invocation(fixture.root),
      );
      expect(refused).toMatchObject({ status: "refused", code: "view.leaf-seat-forbidden", exitCode: 1 });
      expect(recoveryOf(refused)).toContain("mstar view decide");
      expect(existsSync(fixture.decisionsPath)).toBe(false);
      expect(memoFromManifest(fixture.manifestPath, "memo-001")).toMatchObject({ status: "open" });
    },
  );

  test("allows a coordinator seat to record the decision and resolve the memo", async () => {
    const fixture = await seededFixture();
    const decided = await executeCommand(
      "view.decide",
      {
        harness: fixture.harness,
        bundle: BUNDLE_ID,
        key: DECISION_KEY,
        revision: TARGET_REVISION,
        action: "reopen-plan",
        note: "coordinator reopens the plan",
      },
      invocation(fixture.root),
    );
    expect(decided).toMatchObject({ status: "ok", code: "view.decided", exitCode: 0 });
    expect(existsSync(fixture.decisionsPath)).toBe(true);
    expect(memoFromManifest(fixture.manifestPath, "memo-001")).toMatchObject({ status: "resolved" });
  });
});
