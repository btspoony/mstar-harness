import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  buildPacketIndex,
  extractPendingDecisions,
  resolveViewRoots,
  type ViewPacket,
} from "../src/domains/view/index.js";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeHarness(prefix: string): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), prefix)));
  tempDirs.push(root);
  const harnessDir = join(root, ".mstar");
  for (const sub of ["notes", "iterations", "evidence"]) mkdirSync(join(harnessDir, sub), { recursive: true });
  return harnessDir;
}

function writeFixture(harnessDir: string, relPath: string, content: string): void {
  const absolute = join(harnessDir, relPath);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, content, "utf8");
}

function openMemo(memoId: string): string {
  return [
    "---",
    `memo_id: ${memoId}`,
    "status: open",
    "cp: CP1",
    "cp_sha: sha-cp1",
    "attempt_id: att-001",
    "verdict: impl-drift",
    "disposition: pending",
    "---",
    "",
    `# Steering Memo ${memoId}`,
    "",
    "## Finding",
    "",
    "Checkpoint CP1 drifted from the goal contract.",
    "",
  ].join("\n");
}

function resolvedMemo(memoId: string): string {
  return [
    "---",
    `memo_id: ${memoId}`,
    "status: resolved",
    "cp: CP1",
    "disposition: fixed-and-reverified",
    "---",
    "",
    `# Steering Memo ${memoId}`,
    "",
    "## Finding",
    "",
    "Resolved.",
    "",
  ].join("\n");
}

function evidenceManifest(args: {
  runId: string;
  planId: string;
  goalRevision: string;
  prototypeRevision: string;
  checkpoints: string[];
  memos: Array<{ memo_id: string; status: "open" | "resolved" }>;
}): string {
  return JSON.stringify(
    {
      version: 1,
      run_id: args.runId,
      plan_id: args.planId,
      plan_path: `.mstar/plans/${args.planId}.md`,
      verification_surface: "api",
      verification_cadence: "sync-checkpoint",
      verdict: "impl-drift",
      goal_contract_revision: args.goalRevision,
      prototype_revision: args.prototypeRevision,
      declared_checkpoints: args.checkpoints,
      attempts: [{ attempt_id: "att-001", cp: "CP1", cp_sha: "sha-cp1", verdict: "impl-drift" }],
      memos: args.memos,
      updated_at: "2026-12-31T00:00:00.000Z",
    },
    null,
    2,
  );
}

function seedHarness(): string {
  const harnessDir = makeHarness("mstar-view-multitrack-");

  writeFixture(
    harnessDir,
    "evidence/run-single/manifest.json",
    evidenceManifest({
      runId: "run-single",
      planId: "plan-single",
      goalRevision: "r1",
      prototypeRevision: "p1",
      checkpoints: ["CP1"],
      memos: [{ memo_id: "memo-010", status: "open" }],
    }),
  );
  writeFixture(harnessDir, "evidence/run-single/digest.md", "# Verification Digest\n");
  writeFixture(harnessDir, "evidence/run-single/steering/memo-010.md", openMemo("memo-010"));

  writeFixture(
    harnessDir,
    "evidence/test-run/plan-demo/manifest.json",
    evidenceManifest({
      runId: "test-run",
      planId: "plan-demo",
      goalRevision: "r2",
      prototypeRevision: "p2",
      checkpoints: ["CP1", "CP2"],
      memos: [
        { memo_id: "memo-001", status: "open" },
        { memo_id: "memo-002", status: "resolved" },
      ],
    }),
  );
  writeFixture(harnessDir, "evidence/test-run/plan-demo/digest.md", "# Verification Digest\n");
  writeFixture(harnessDir, "evidence/test-run/plan-demo/steering/memo-001.md", openMemo("memo-001"));
  writeFixture(harnessDir, "evidence/test-run/plan-demo/steering/memo-002.md", resolvedMemo("memo-002"));

  writeFixture(harnessDir, "evidence/test-run/not-a-plan/notes.md", "# Unrelated notes\n");
  writeFixture(
    harnessDir,
    "evidence/test-run/not-a-plan/nested/manifest.json",
    evidenceManifest({
      runId: "stray-run",
      planId: "stray-plan",
      goalRevision: "r1",
      prototypeRevision: "p1",
      checkpoints: ["CP1"],
      memos: [{ memo_id: "memo-900", status: "open" }],
    }),
  );
  writeFixture(harnessDir, "evidence/test-run/not-a-plan/nested/digest.md", "# Stray Digest\n");

  return harnessDir;
}

function evidencePacket(packets: readonly ViewPacket[], relPath: string): ViewPacket | undefined {
  return packets.find((packet) => packet.root === "evidence" && packet.relPath === relPath);
}

describe("view multi-plan evidence discovery", () => {
  test("buildPacketIndex discovers 1-level and 2-level evidence bundles and ignores unrelated directories", () => {
    const harnessDir = seedHarness();
    const packets = buildPacketIndex(resolveViewRoots(harnessDir));

    const single = evidencePacket(packets, "run-single");
    expect(single).toBeDefined();
    expect(single?.bundleId).toBe("evidence:run-single");
    expect(single?.evidence?.verdict).toBe("impl-drift");
    expect(single?.evidence?.goalContractRevision).toBe("r1");
    expect(single?.evidence?.prototypeRevision).toBe("p1");
    expect(single?.openMemoCount).toBe(1);
    expect(single?.files.some((file) => file.relPath === "steering/memo-010.md" && file.kind === "markdown")).toBe(true);

    const nested = evidencePacket(packets, "test-run/plan-demo");
    expect(nested).toBeDefined();
    expect(nested?.bundleId).toBe("evidence:test-run/plan-demo");
    expect(nested?.bundleDir).toBe(realpathSync(join(harnessDir, "evidence/test-run/plan-demo")));
    expect(nested?.evidence?.verdict).toBe("impl-drift");
    expect(nested?.evidence?.goalContractRevision).toBe("r2");
    expect(nested?.evidence?.prototypeRevision).toBe("p2");
    expect(nested?.evidence?.checkpoints).toEqual(["CP1", "CP2"]);
    expect(nested?.openMemoCount).toBe(1);
    expect(nested?.files.some((file) => file.relPath === "steering/memo-001.md" && file.kind === "markdown")).toBe(true);
    expect(nested?.files.some((file) => file.relPath === "steering/memo-002.md" && file.kind === "markdown")).toBe(true);
    expect(nested?.files.some((file) => file.relPath.endsWith(".json"))).toBe(false);

    const unrelated = packets.filter(
      (packet) =>
        packet.root === "evidence" &&
        (packet.relPath === "test-run/not-a-plan" || packet.relPath.startsWith("test-run/not-a-plan/")),
    );
    expect(unrelated).toEqual([]);
  });

  test("extractPendingDecisions surfaces open nested steering memos from the 2-level bundle", () => {
    const harnessDir = seedHarness();
    const packets = buildPacketIndex(resolveViewRoots(harnessDir));

    const nested = evidencePacket(packets, "test-run/plan-demo");
    expect(nested).toBeDefined();
    const pendingNested = extractPendingDecisions(nested!);
    const steeringNested = pendingNested.filter((decision) => decision.kind === "steering");
    expect(steeringNested.map((decision) => decision.decisionKey)).toEqual(["steering:memo-001"]);
    const decision = steeringNested[0]!;
    expect(decision.bundleId).toBe("evidence:test-run/plan-demo");
    expect(decision.targetRevision).toBe("r2+p2");
    expect(decision.title).toContain("memo-001");
    expect(decision.prompt).toContain("Checkpoint CP1 drifted from the goal contract.");
    expect(decision.options.map((option) => option.id)).toEqual(
      expect.arrayContaining(["fix-reverify", "owner-waive", "reopen-plan"]),
    );
    expect(pendingNested.some((entry) => entry.decisionKey === "steering:memo-002")).toBe(false);

    const single = evidencePacket(packets, "run-single");
    expect(single).toBeDefined();
    const steeringSingle = extractPendingDecisions(single!).filter((entry) => entry.kind === "steering");
    expect(steeringSingle.map((entry) => entry.decisionKey)).toEqual(["steering:memo-010"]);
  });
});
