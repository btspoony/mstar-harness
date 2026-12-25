import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { executeCommand, getVerifyCommandDefinitions, isCoordinatorSeatCommand } from "../src/index.js";
import { foldedFamilyToolName } from "../src/coordinator-seat.js";
import { spawnProcess } from "../src/effects/process.js";
import { JOURNEY_STREAM_TAIL_BYTES } from "../src/families/verify.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const tempDirs: string[] = [];
let savedProcessLang: string | undefined;
let savedHome: string | undefined;

beforeEach(() => {
  savedProcessLang = process.env.MSTAR_PROCESS_LANG;
  savedHome = process.env.HOME;
  delete process.env.MSTAR_PROCESS_LANG;
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-verify-home-")));
  tempDirs.push(home);
  process.env.HOME = home;
});

afterEach(() => {
  if (savedProcessLang === undefined) delete process.env.MSTAR_PROCESS_LANG;
  else process.env.MSTAR_PROCESS_LANG = savedProcessLang;
  if (savedHome === undefined) delete process.env.HOME;
  else process.env.HOME = savedHome;
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(): {
  root: string;
  harness: string;
  syncPlan: string;
  asyncPlan: string;
  finalPlan: string;
  obsFile: string;
  baseObsFile: string;
  cpObsFile: string;
  contaminatedObs: string;
  reportFile: string;
  recoveryReportFile: string;
} {
  const root = mkdtempSync(path.join(os.tmpdir(), "mstar-verify-family-"));
  tempDirs.push(root);
  const harness = path.join(root, ".mstar");
  const syncPlan = path.join(root, "sync-plan.md");
  const asyncPlan = path.join(root, "async-plan.md");
  const finalPlan = path.join(root, "final-plan.md");
  const obsFile = path.join(root, "obs-cp1.txt");
  const baseObsFile = path.join(root, "base-obs.txt");
  const cpObsFile = path.join(root, "cp-obs.txt");
  const contaminatedObs = path.join(root, "contaminated.diff");
  const reportFile = path.join(root, "verify-report.md");
  const recoveryReportFile = path.join(root, "verify-recovery.md");

  writeFileSync(
    syncPlan,
    [
      "---",
      "verification_cadence: sync-checkpoint",
      "verification_surface: cli",
      "goal_contract_revision: gc-1",
      "prototype_revision: proto-1",
      "---",
      "",
      "# Sync Plan",
      "",
      "## Goal Contract",
      "",
      "Users can run verify init and record clean verdicts.",
      "",
      "## Verification Checkpoints",
      "",
      "- CP1: Initialization and packet output; deferred=CP2",
      "- CP2: Steering Memo lifecycle",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    asyncPlan,
    [
      "---",
      "verification_cadence: async-sidecar",
      "verification_surface: api",
      "goal_contract_revision: gc-2",
      "---",
      "",
      "# Async Plan",
      "",
      "## Goal Contract",
      "",
      "Sidecar compares baseline and checkpoint observations.",
      "",
      "## Async Verification",
      "",
      "- base_sha: abc123",
      "- bootstrap: bun install",
      "- probe: bun test",
      "- scenarios: smoke",
      "- redaction: default",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    finalPlan,
    [
      "---",
      "verification_cadence: final",
      "verification_surface: cli",
      "---",
      "",
      "# Final Plan",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(obsFile, "runtime output: status ok\n", "utf8");
  writeFileSync(baseObsFile, "baseline output: 200 ok\n", "utf8");
  writeFileSync(cpObsFile, "checkpoint output: 200 ok with field\n", "utf8");
  writeFileSync(contaminatedObs, "diff --git a/x.ts b/x.ts\n@@ -1 +1 @@\n", "utf8");
  writeFileSync(reportFile, "independent check observed output\n", "utf8");
  writeFileSync(recoveryReportFile, "re-verified output matches goal contract\n", "utf8");

  return {
    root,
    harness,
    syncPlan,
    asyncPlan,
    finalPlan,
    obsFile,
    baseObsFile,
    cpObsFile,
    contaminatedObs,
    reportFile,
    recoveryReportFile,
  };
}

function invocation(
  cwd: string,
  controlRoot: string | null = null,
  spawnImpl?: InvocationContext["effects"]["spawn"],
): InvocationContext {
  return {
    cwd,
    controlRoot,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn(req) {
        if (spawnImpl !== undefined) return spawnImpl(req);
        throw new Error("verify verbs must not spawn a process");
      },
      async startDashboard() { throw new Error("dashboard is unavailable in this test"); },
      async startView() { throw new Error("viewer is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
      writeStderr() {},
    },
  };
}

function recoveryOf(envelope: CommandEnvelope): string {
  if ("details" in envelope && envelope.details !== null && typeof envelope.details === "object") {
    const recovery = (envelope.details as Record<string, unknown>).recovery;
    if (typeof recovery === "string") return recovery;
  }
  return "";
}

function dataOf(envelope: CommandEnvelope): Record<string, unknown> {
  if (!("data" in envelope) || envelope.data === null || typeof envelope.data !== "object" || Array.isArray(envelope.data)) {
    return {};
  }
  return envelope.data as Record<string, unknown>;
}

describe("verify command family", () => {
  test("verify.init supports minimal flags, soft-lands final cadence, and refuses plan conflict", async () => {
    const f = fixture();
    const ctx = invocation(f.root);

    const syncRes = await executeCommand("verify.init", {
      workflow: "wf-sync",
      plan: "plan-sync",
      planFile: f.syncPlan,
      harness: f.harness,
    }, ctx);
    expect(syncRes.status).toBe("ok");
    const syncData = dataOf(syncRes);
    const syncManifest = syncData.manifest as { verification_cadence: string; declared_checkpoints: string[] };
    expect(syncManifest.verification_cadence).toBe("sync-checkpoint");
    expect(syncManifest.declared_checkpoints).toEqual(["CP1", "CP2"]);

    const asyncRes = await executeCommand("verify.init", {
      workflow: "wf-async",
      plan: "plan-async",
      planFile: f.asyncPlan,
      baseSha: "def456",
      harness: f.harness,
    }, ctx);
    expect(asyncRes.status).toBe("ok");
    const asyncManifest = dataOf(asyncRes).manifest as { verification_cadence: string; base_sha: string };
    expect(asyncManifest.verification_cadence).toBe("async-sidecar");
    expect(asyncManifest.base_sha).toBe("def456");

    const finalRes = await executeCommand("verify.init", {
      workflow: "wf-final",
      plan: "plan-final",
      planFile: f.finalPlan,
      harness: f.harness,
    }, ctx);
    expect(finalRes.status).toBe("ok");
    const finalData = dataOf(finalRes);
    const finalManifest = finalData.manifest as { verification_cadence: string };
    expect(finalManifest.verification_cadence).toBe("ad-hoc");
    expect((finalData.warnings as string[]).some((w) => w.includes("ad-hoc"))).toBe(true);

    const isolatedRes = await executeCommand("verify.init", {
      workflow: "wf-sync",
      plan: "other-plan",
      planFile: f.syncPlan,
      harness: f.harness,
    }, ctx);
    expect(isolatedRes.status).toBe("ok");
    expect(dataOf(isolatedRes).manifest_path).not.toBe(syncData.manifest_path);

    const conflictRes = await executeCommand("verify.init", {
      workflow: "wf-sync",
      plan: "plan-sync",
      planFile: f.asyncPlan,
      harness: f.harness,
    }, ctx);
    expect(conflictRes.status).toBe("refused");
    expect(conflictRes.code).toBe("verify.manifest-conflict");
    expect(conflictRes.exitCode).toBe(1);
  });

  test("verify.init loads <harness>/plans/<plan>.md when --plan-file is omitted and falls back to ad-hoc for goals", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const defaultPlan = path.join(f.harness, "plans", "plan-sync.md");
    mkdirSync(path.dirname(defaultPlan), { recursive: true });
    writeFileSync(defaultPlan, readFileSync(f.syncPlan, "utf8"), "utf8");

    const initDef = getVerifyCommandDefinitions().find((def) => def.id === "verify.init");
    const planFileOption = initDef?.cli.options.find((option) => option.key === "planFile");
    expect(planFileOption?.required).toBe(false);
    expect(planFileOption?.help).toContain("<harness>/plans/<plan>.md");
    expect(planFileOption?.help).toContain("exists");

    const planRes = await executeCommand("verify.init", {
      workflow: "wf-default-plan",
      plan: "plan-sync",
      harness: f.harness,
    }, ctx);
    expect(planRes.status).toBe("ok");
    const planManifest = dataOf(planRes).manifest as {
      plan_id: string;
      plan_path: string;
      verification_cadence: string;
      verification_surface: string;
      declared_checkpoints: string[];
    };
    expect(planManifest.plan_id).toBe("plan-sync");
    expect(planManifest.plan_path.endsWith(path.join("plans", "plan-sync.md"))).toBe(true);
    expect(planManifest.verification_cadence).toBe("sync-checkpoint");
    expect(planManifest.verification_surface).toBe("cli");
    expect(planManifest.declared_checkpoints).toEqual(["CP1", "CP2"]);

    const goalRes = await executeCommand("verify.init", {
      workflow: "wf-goal-no-plan",
      goal: "Goal with no default plan file.",
      harness: f.harness,
    }, ctx);
    expect(goalRes.status).toBe("ok");
    const goalManifest = dataOf(goalRes).manifest as {
      plan_id: string;
      plan_path: string;
      verification_cadence: string;
      goal_contract: string;
      declared_checkpoints: string[];
    };
    expect(goalManifest.plan_id).toBe("ad-hoc");
    expect(goalManifest.plan_path).toBe("");
    expect(goalManifest.verification_cadence).toBe("ad-hoc");
    expect(goalManifest.goal_contract).toBe("Goal with no default plan file.");
    expect(goalManifest.declared_checkpoints).toEqual([]);
  });

  test("verify.init derives plan id from --plan-file when --plan is omitted", async () => {
    const f = fixture();
    const ctx = invocation(f.root);

    const res = await executeCommand("verify.init", {
      workflow: "wf-plan-file-only",
      planFile: f.syncPlan,
      harness: f.harness,
    }, ctx);
    expect(res.status).toBe("ok");
    const manifest = dataOf(res).manifest as {
      plan_id: string;
      verification_cadence: string;
      declared_checkpoints: string[];
    };
    expect(manifest.plan_id).toBe("sync-plan");
    expect(manifest.verification_cadence).toBe("sync-checkpoint");
    expect(manifest.declared_checkpoints).toEqual(["CP1", "CP2"]);
  });

  test("verify.packet builds a clean blind packet, supports inline text and soft-lint warnings, and refuses hard leaks", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    await executeCommand("verify.init", {
      workflow: "wf-pkt",
      plan: "plan-sync",
      planFile: f.syncPlan,
      harness: f.harness,
    }, ctx);

    const okRes = await executeCommand("verify.packet", {
      workflow: "wf-pkt",
      plan: "plan-sync",
      cp: "CP1",
      observation: f.obsFile,
      harness: f.harness,
    }, ctx);
    expect(okRes.status).toBe("ok");
    const packetPath = String(dataOf(okRes).packet_path);
    const packetContent = readFileSync(packetPath, "utf8");
    expect(packetContent).toContain("## Goal Contract");
    expect(packetContent).toContain("runtime output: status ok");
    expect(packetContent).toContain("deferred_exclusions: CP2");

    const inlineRes = await executeCommand("verify.packet", {
      workflow: "wf-pkt",
      plan: "plan-sync",
      cp: "CP1",
      observationText: "status ok\n## Findings\nnote",
      harness: f.harness,
    }, ctx);
    expect(inlineRes.status).toBe("ok");
    expect((dataOf(inlineRes).warnings as string[]).some((w) => w.includes("## Findings"))).toBe(true);

    const badRes = await executeCommand("verify.packet", {
      workflow: "wf-pkt",
      plan: "plan-sync",
      cp: "CP1",
      observation: f.contaminatedObs,
      harness: f.harness,
    }, ctx);
    expect(badRes.status).toBe("refused");
    expect(badRes.code).toBe("verify.packet-contaminated");
    expect(badRes.exitCode).toBe(1);
    expect(recoveryOf(badRes)).toContain("--base-observation");
    expect(recoveryOf(badRes)).toContain("--cp-observation");
  });

  test("verify.record accepts minimal flags with optional report and summary", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    await executeCommand("verify.init", {
      workflow: "wf-rec",
      plan: "plan-sync",
      planFile: f.syncPlan,
      harness: f.harness,
    }, ctx);

    const driftRes = await executeCommand("verify.record", {
      workflow: "wf-rec",
      plan: "plan-sync",
      cp: "CP1",
      verdict: "impl-drift",
      summary: "missing response header",
      counterexample: "output missed header",
      harness: f.harness,
    }, ctx);
    expect(driftRes.status).toBe("ok");
    const driftData = dataOf(driftRes);
    const attempt = driftData.attempt as { attempt_id: string; verdict: string; report_path: string | null; summary: string | null };
    const memo = driftData.memo as { memo_id: string; status: string };
    expect(attempt.attempt_id).toBe("att-001");
    expect(attempt.verdict).toBe("impl-drift");
    expect(attempt.report_path).toBeNull();
    expect(attempt.summary).toBe("missing response header");
    expect(memo.memo_id).toBe("memo-001");
    expect(memo.status).toBe("open");

    const dupRes = await executeCommand("verify.record", {
      workflow: "wf-rec",
      plan: "plan-sync",
      cp: "CP1",
      verdict: "on-track",
      attemptId: "att-001",
      harness: f.harness,
    }, ctx);
    expect(dupRes.status).toBe("refused");
    expect(dupRes.code).toBe("verify.attempt-duplicate");
  });

  test("verify.init, packet, and record support standalone goal flags and lazy auto-init", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const goalFile = path.join(f.root, "goal-contract.md");
    writeFileSync(goalFile, "Standalone goal from file.\n", "utf8");

    const inlineInit = await executeCommand("verify.init", {
      workflow: "wf-goal",
      goal: "Standalone inline goal.",
      harness: f.harness,
    }, ctx);
    expect(inlineInit.status).toBe("ok");
    const inlineManifest = dataOf(inlineInit).manifest as {
      plan_id: string;
      verification_cadence: string;
      goal_contract: string;
    };
    expect(inlineManifest.plan_id).toBe("ad-hoc");
    expect(inlineManifest.verification_cadence).toBe("ad-hoc");
    expect(inlineManifest.goal_contract).toBe("Standalone inline goal.");

    const fileInit = await executeCommand("verify.init", {
      workflow: "wf-goal-file",
      goalFile,
      harness: f.harness,
    }, ctx);
    expect(fileInit.status).toBe("ok");
    const fileManifest = dataOf(fileInit).manifest as { goal_contract: string };
    expect(fileManifest.goal_contract).toContain("Standalone goal from file.");

    const persistedPacket = await executeCommand("verify.packet", {
      workflow: "wf-goal",
      cp: "CP1",
      observationText: "clean standalone observation",
      harness: f.harness,
    }, ctx);
    expect(persistedPacket.status).toBe("ok");
    const persistedPacketPath = dataOf(persistedPacket).packet_path;
    expect(typeof persistedPacketPath).toBe("string");
    expect(readFileSync(String(persistedPacketPath), "utf8")).toContain("Standalone inline goal.");

    const lazyPacket = await executeCommand("verify.packet", {
      workflow: "wf-lazy-pkt",
      cp: "CP1",
      observationText: "lazy observation",
      goal: "Lazy packet goal.",
      harness: f.harness,
    }, ctx);
    expect(lazyPacket.status).toBe("ok");
    const lazyPacketData = dataOf(lazyPacket);
    const lazyPacketWarnings = lazyPacketData.warnings as string[];
    expect(lazyPacketWarnings.some((w) => w.includes("Auto-initialized"))).toBe(true);
    expect(readFileSync(String(lazyPacketData.packet_path), "utf8")).toContain("Lazy packet goal.");

    const lazyRecord = await executeCommand("verify.record", {
      workflow: "wf-lazy-rec",
      cp: "CP1",
      verdict: "on-track",
      summary: "lazy record",
      goalFile,
      harness: f.harness,
    }, ctx);
    expect(lazyRecord.status).toBe("ok");
    const lazyRecordWarnings = dataOf(lazyRecord).warnings as string[];
    expect(lazyRecordWarnings.some((w) => w.includes("Auto-initialized"))).toBe(true);

    const statusRes = await executeCommand("verify.status", {
      workflow: "wf-lazy-rec",
      harness: f.harness,
    }, ctx);
    expect(statusRes.status).toBe("ok");
    const statusData = dataOf(statusRes);
    expect(statusData.goal_contract).toContain("Standalone goal from file.");
    expect(statusData.open_memos).toEqual([]);
    expect(statusData.attempts_count).toBe(1);
  });

  test("preserves hard refusals for standalone verification workspaces", async () => {
    const f = fixture();
    const ctx = invocation(f.root);

    await executeCommand("verify.init", {
      workflow: "wf-hard",
      goal: "Hard refusal goal.",
      harness: f.harness,
    }, ctx);

    const conflict = await executeCommand("verify.init", {
      workflow: "wf-hard",
      planFile: f.syncPlan,
      harness: f.harness,
    }, ctx);
    expect(conflict.status).toBe("ok");

    const samePlanConflict = await executeCommand("verify.init", {
      workflow: "wf-hard",
      plan: "wf-hard",
      planFile: f.syncPlan,
      harness: f.harness,
    }, ctx);
    expect(samePlanConflict.status).toBe("refused");
    expect(samePlanConflict.code).toBe("verify.manifest-conflict");
    expect(samePlanConflict.exitCode).toBe(1);

    const first = await executeCommand("verify.record", {
      workflow: "wf-hard",
      cp: "CP1",
      verdict: "on-track",
      attemptId: "att-fixed",
      harness: f.harness,
    }, ctx);
    expect(first.status).toBe("ok");

    const duplicate = await executeCommand("verify.record", {
      workflow: "wf-hard",
      cp: "CP1",
      verdict: "on-track",
      attemptId: "att-fixed",
      harness: f.harness,
    }, ctx);
    expect(duplicate.status).toBe("refused");
    expect(duplicate.code).toBe("verify.attempt-duplicate");
    expect(duplicate.exitCode).toBe(1);

    const contaminated = await executeCommand("verify.packet", {
      workflow: "wf-hard",
      cp: "CP1",
      observation: f.contaminatedObs,
      harness: f.harness,
    }, ctx);
    expect(contaminated.status).toBe("refused");
    expect(contaminated.code).toBe("verify.packet-contaminated");
    expect(contaminated.exitCode).toBe(1);
  });

  test("verify.resolve-memo refuses invalid recovery and auto-binds same-CP on-track recovery", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    await executeCommand("verify.init", {
      workflow: "wf-res",
      plan: "plan-sync",
      planFile: f.syncPlan,
      harness: f.harness,
    }, ctx);

    const driftRes = await executeCommand("verify.record", {
      workflow: "wf-res",
      plan: "plan-sync",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      report: f.reportFile,
      counterexample: "missing header",
      harness: f.harness,
    }, ctx);
    const memoId = (dataOf(driftRes).memo as { memo_id: string }).memo_id;

    const cp2Pass = await executeCommand("verify.record", {
      workflow: "wf-res",
      plan: "plan-sync",
      cp: "CP2",
      cpSha: "sha-2",
      verdict: "on-track",
      report: f.recoveryReportFile,
      harness: f.harness,
    }, ctx);
    const cp2AttemptId = (dataOf(cp2Pass).attempt as { attempt_id: string }).attempt_id;

    const wrongCpRes = await executeCommand("verify.resolve-memo", {
      workflow: "wf-res",
      plan: "plan-sync",
      memo: memoId,
      disposition: "fixed-and-reverified",
      recoveryAttempt: cp2AttemptId,
      harness: f.harness,
    }, ctx);
    expect(wrongCpRes.status).toBe("refused");
    expect(wrongCpRes.code).toBe("verify.recovery-invalid");

    const cp1Pass = await executeCommand("verify.record", {
      workflow: "wf-res",
      plan: "plan-sync",
      cp: "CP1",
      cpSha: "sha-3",
      verdict: "on-track",
      report: f.recoveryReportFile,
      harness: f.harness,
    }, ctx);
    const cp1AttemptId = (dataOf(cp1Pass).attempt as { attempt_id: string }).attempt_id;

    const resolved = await executeCommand("verify.resolve-memo", {
      workflow: "wf-res",
      plan: "plan-sync",
      memo: memoId,
      disposition: "fixed-and-reverified",
      harness: f.harness,
    }, ctx);
    expect(resolved.status).toBe("ok");
    const resolvedMemo = dataOf(resolved).memo as { status: string; recovery_attempt_id: string };
    expect(resolvedMemo.status).toBe("resolved");
    expect(resolvedMemo.recovery_attempt_id).toBe(cp1AttemptId);
  });

  test("verify.status reports open memos, missing checkpoints, warnings, and next hints", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    await executeCommand("verify.init", {
      workflow: "wf-stat",
      plan: "plan-sync",
      planFile: f.syncPlan,
      harness: f.harness,
    }, ctx);
    await executeCommand("verify.record", {
      workflow: "wf-stat",
      plan: "plan-sync",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "impl-drift",
      report: f.reportFile,
      harness: f.harness,
    }, ctx);

    const statusRes = await executeCommand("verify.status", {
      workflow: "wf-stat",
      plan: "plan-sync",
      harness: f.harness,
    }, ctx);
    expect(statusRes.status).toBe("ok");
    const statusData = dataOf(statusRes);
    expect(statusData.exists).toBe(true);
    expect(statusData.open_memos).toEqual(["memo-001"]);
    const gate = statusData.gate as { ok: boolean; missing_checkpoints: string[] };
    expect(gate.ok).toBe(false);
    expect(gate.missing_checkpoints).toEqual(["CP1", "CP2"]);
    expect((statusData.warnings as string[]).length).toBeGreaterThan(0);
    expect((statusData.next as string[][]).length).toBeGreaterThan(0);
  });

  test("separates unresolved harness root from manifest-not-found recovery", async () => {
    const f = fixture();
    const ctx = invocation(f.root, null);
    const res = await executeCommand("verify.status", { workflow: "wf-no-harness" }, ctx);
    expect(res.status).toBe("refused");
    expect(res.code).toBe("verify.harness-unresolved");
    expect(recoveryOf(res)).toContain("--harness <dir>");
    expect(recoveryOf(res)).toContain("mstar harness paths");
    expect(recoveryOf(res)).not.toContain("mstar verify init");
  });

  test("rejects invalid input with usage exit code 2 and classifies all verify verbs as non-seat", async () => {
    const f = fixture();
    const ctx = invocation(f.root);

    const badVerdict = await executeCommand("verify.record", {
      workflow: "wf-bad",
      cp: "CP1",
      verdict: "looks-fine",
      harness: f.harness,
    }, ctx);
    expect(badVerdict.status).toBe("usage");
    expect(badVerdict.exitCode).toBe(2);

    const relativePlan = await executeCommand("verify.init", {
      workflow: "wf-bad",
      plan: "plan-sync",
      planFile: "relative/plan.md",
      harness: f.harness,
    }, ctx);
    expect(relativePlan.status).toBe("usage");
    expect(relativePlan.exitCode).toBe(2);

    expect(foldedFamilyToolName("verify")).toBe("mstar_verify");
    for (const verb of ["init", "packet", "record", "resolve-memo", "status"]) {
      expect(isCoordinatorSeatCommand(`verify.${verb}`)).toBe(false);
    }
  });

  test("supports standalone prototype anchor flags, blind pointer packets, and status surfacing", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const goalFile = path.join(f.root, "goal-proto.md");
    const prototypeFile = path.join(f.root, "prototype.html");
    const sentinel = "RAW_PROTOTYPE_SENTINEL_DO_NOT_INLINE";
    writeFileSync(goalFile, "Match the standalone prototype layout and actions.\n", "utf8");
    writeFileSync(prototypeFile, `<!doctype html><html><body><div>${sentinel}</div></body></html>\n`, "utf8");

    const initRes = await executeCommand("verify.init", {
      workflow: "wf-proto-standalone",
      goalFile,
      prototypeFile,
      prototypeRevision: "proto-rev-1",
      harness: f.harness,
    }, ctx);
    expect(initRes.status).toBe("ok");
    const initManifest = dataOf(initRes).manifest as {
      plan_id: string;
      verification_cadence: string;
      prototype_revision: string;
      prototype_file: string;
    };
    expect(initManifest.plan_id).toBe("ad-hoc");
    expect(initManifest.verification_cadence).toBe("ad-hoc");
    expect(initManifest.prototype_revision).toBe("proto-rev-1");
    expect(initManifest.prototype_file).toBe(prototypeFile);

    const packetRes = await executeCommand("verify.packet", {
      workflow: "wf-proto-standalone",
      cp: "CP1",
      observationText: "rendered header and action buttons",
      harness: f.harness,
    }, ctx);
    expect(packetRes.status).toBe("ok");
    const packetData = dataOf(packetRes);
    expect(packetData.prototype_revision).toBe("proto-rev-1");
    expect(packetData.prototype_file).toBe(prototypeFile);
    const packetBody = readFileSync(String(packetData.packet_path), "utf8");
    expect(packetBody).toContain("- prototype_revision: proto-rev-1");
    expect(packetBody).toContain(`- prototype_file: ${prototypeFile}`);
    expect(packetBody).toContain("## Prototype Baseline");
    expect(packetBody).not.toContain(sentinel);

    const recordRes = await executeCommand("verify.record", {
      workflow: "wf-proto-standalone",
      cp: "CP1",
      verdict: "on-track",
      summary: "matches prototype baseline",
      harness: f.harness,
    }, ctx);
    expect(recordRes.status).toBe("ok");

    const statusRes = await executeCommand("verify.status", {
      workflow: "wf-proto-standalone",
      harness: f.harness,
    }, ctx);
    expect(statusRes.status).toBe("ok");
    const statusData = dataOf(statusRes);
    expect(statusData.prototype_revision).toBe("proto-rev-1");
    expect(statusData.prototype_file).toBe(prototypeFile);
  });

  test("defaults prototype_revision to ad-hoc on lazy verify.packet and verify.record with prototypeFile only", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const prototypeFile = path.join(f.root, "lazy-prototype.html");
    const sentinel = "LAZY_PROTOTYPE_HTML_SENTINEL";
    writeFileSync(prototypeFile, `<main>${sentinel}</main>\n`, "utf8");

    const packetRes = await executeCommand("verify.packet", {
      workflow: "wf-proto-lazy-pkt",
      cp: "CP1",
      observationText: "lazy packet observation",
      goal: "Lazy packet with prototype pointer.",
      prototypeFile,
      harness: f.harness,
    }, ctx);
    expect(packetRes.status).toBe("ok");
    const packetData = dataOf(packetRes);
    expect(packetData.prototype_revision).toBe("ad-hoc");
    expect(packetData.prototype_file).toBe(prototypeFile);
    const packetBody = readFileSync(String(packetData.packet_path), "utf8");
    expect(packetBody).toContain("## Prototype Baseline");
    expect(packetBody).toContain("- prototype_revision: ad-hoc");
    expect(packetBody).toContain(`- prototype_file: ${prototypeFile}`);
    expect(packetBody).not.toContain(sentinel);

    const recordRes = await executeCommand("verify.record", {
      workflow: "wf-proto-lazy-rec",
      cp: "CP1",
      verdict: "on-track",
      summary: "lazy record with prototype pointer",
      goal: "Lazy record with prototype pointer.",
      prototypeFile,
      harness: f.harness,
    }, ctx);
    expect(recordRes.status).toBe("ok");

    const statusRes = await executeCommand("verify.status", {
      workflow: "wf-proto-lazy-rec",
      harness: f.harness,
    }, ctx);
    expect(statusRes.status).toBe("ok");
    const statusData = dataOf(statusRes);
    expect(statusData.prototype_revision).toBe("ad-hoc");
    expect(statusData.prototype_file).toBe(prototypeFile);
  });

  test("validates prototype anchor inputs and refuses plan prototype_revision conflicts with recovery", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const missingPrototype = path.join(f.root, "does-not-exist.html");

    const relativeFile = await executeCommand("verify.init", {
      workflow: "wf-proto-bad",
      goal: "Bad relative path.",
      prototypeFile: "relative/prototype.html",
      harness: f.harness,
    }, ctx);
    expect(relativeFile.status).toBe("usage");
    expect(relativeFile.code).toBe("command.invalid-input");
    expect(relativeFile.exitCode).toBe(2);

    const blankRevision = await executeCommand("verify.packet", {
      workflow: "wf-proto-bad",
      cp: "CP1",
      observationText: "obs",
      prototypeRevision: "   ",
      harness: f.harness,
    }, ctx);
    expect(blankRevision.status).toBe("usage");
    expect(blankRevision.code).toBe("command.invalid-input");
    expect(blankRevision.exitCode).toBe(2);

    const missingFile = await executeCommand("verify.record", {
      workflow: "wf-proto-bad",
      cp: "CP1",
      verdict: "on-track",
      prototypeFile: missingPrototype,
      harness: f.harness,
    }, ctx);
    expect(missingFile.status).toBe("refused");
    expect(missingFile.code).toBe("verify.invalid-input");
    expect(missingFile.exitCode).toBe(1);

    const conflict = await executeCommand("verify.init", {
      workflow: "wf-proto-conflict",
      plan: "plan-sync",
      planFile: f.syncPlan,
      prototypeRevision: "proto-wrong",
      harness: f.harness,
    }, ctx);
    expect(conflict.status).toBe("refused");
    expect(conflict.code).toBe("verify.manifest-conflict");
    expect(conflict.exitCode).toBe(1);
    expect(recoveryOf(conflict)).not.toContain("rerun mstar verify init");
    expect(recoveryOf(conflict)).toContain("rerun the same command");
    expect(recoveryOf(conflict)).toContain("matching flags");
    expect(recoveryOf(conflict)).toContain("mstar verify status --workflow wf-proto-conflict");
    expect(recoveryOf(conflict)).toContain("--prototype-revision");
    const conflictDetails = ("details" in conflict && conflict.details !== null && typeof conflict.details === "object")
      ? conflict.details as Record<string, unknown>
      : {};
    expect(conflictDetails.plan_prototype_revision).toBe("proto-1");
    expect(conflictDetails.requested_prototype_revision).toBe("proto-wrong");
  });

  test("exposes --prototype-revision and --prototype-file options on verify init, packet, and record", () => {
    const defs = getVerifyCommandDefinitions();
    for (const verb of ["init", "packet", "record"]) {
      const def = defs.find((entry) => entry.id === `verify.${verb}`);
      expect(def).toBeDefined();
      const flags = def?.cli.options.map((option) => option.flags) ?? [];
      expect(flags).toContain("--prototype-revision <rev>");
      expect(flags).toContain("--prototype-file <abs-path>");
    }
  });

  test("verify.record accepts prototype-drift for standalone prototype pre-check without forcing impl-drift", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const prototypeFile = path.join(f.root, "precheck-prototype.html");
    writeFileSync(prototypeFile, "<main>precheck draft</main>\n", "utf8");

    const record = await executeCommand("verify.record", {
      workflow: "wf-proto-drift",
      cp: "proto-1",
      cpSha: "sha-precheck-1",
      verdict: "prototype-drift",
      goal: "Pre-implementation prototype covers core states.",
      prototypeFile,
      summary: "Missing empty state in prototype draft.",
      harness: f.harness,
    }, ctx);
    expect(record.status).toBe("ok");
    const data = dataOf(record) as {
      attempt: { verdict: string };
      memo: { memo_id: string; verdict: string; status: string } | null;
      digest_path: string;
    };
    expect(data.attempt.verdict).toBe("prototype-drift");
    expect(data.memo).not.toBeNull();
    expect(data.memo?.verdict).toBe("prototype-drift");
    expect(data.memo?.status).toBe("open");
    expect(readFileSync(data.digest_path, "utf8")).toContain("prototype-drift");

    const status = await executeCommand("verify.status", {
      workflow: "wf-proto-drift",
      harness: f.harness,
    }, ctx);
    expect(status.status).toBe("ok");
    expect((dataOf(status) as { open_memos: string[] }).open_memos).toEqual([data.memo!.memo_id]);

    const recordDef = getVerifyCommandDefinitions().find((entry) => entry.id === "verify.record");
    const verdictOption = recordDef?.cli.options.find((option) => option.key === "verdict");
    expect(verdictOption?.flags).toContain("prototype-drift");
    expect(verdictOption?.help).toContain("prototype-drift");
  });

  test("exposes and forwards --plan across all verify verbs for multi-plan isolation", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const defs = getVerifyCommandDefinitions();
    for (const verb of ["init", "packet", "record", "resolve-memo", "status"]) {
      const def = defs.find((entry) => entry.id === `verify.${verb}`);
      expect(def?.cli.options.some((option) => option.flags === "--plan <id>")).toBe(true);
    }

    const initA = await executeCommand("verify.init", { workflow: "iter-x", plan: "plan-a", planFile: f.syncPlan, harness: f.harness }, ctx);
    const initB = await executeCommand("verify.init", { workflow: "iter-x", plan: "plan-b", planFile: f.syncPlan, harness: f.harness }, ctx);
    expect(initA.status).toBe("ok");
    expect(initB.status).toBe("ok");
    expect(dataOf(initA).manifest_path).not.toBe(dataOf(initB).manifest_path);

    const pktA = await executeCommand("verify.packet", { workflow: "iter-x", plan: "plan-a", cp: "CP1", observation: f.obsFile, harness: f.harness }, ctx);
    expect(pktA.status).toBe("ok");
    expect(String(dataOf(pktA).packet_path)).toContain(path.join("iter-x", "plan-a", "packets"));

    const driftA = await executeCommand("verify.record", {
      workflow: "iter-x",
      plan: "plan-a",
      cp: "CP1",
      verdict: "impl-drift",
      packet: String(dataOf(pktA).packet_path),
      counterexample: "Plan A only",
      harness: f.harness,
    }, ctx);
    expect(driftA.status).toBe("ok");
    const memoA = (dataOf(driftA).memo as { memo_id: string }).memo_id;

    const statusA = await executeCommand("verify.status", { workflow: "iter-x", plan: "plan-a", harness: f.harness }, ctx);
    const statusB = await executeCommand("verify.status", { workflow: "iter-x", plan: "plan-b", harness: f.harness }, ctx);
    expect(dataOf(statusA).open_memos).toEqual([memoA]);
    expect(dataOf(statusB).open_memos).toEqual([]);

    const resolvedA = await executeCommand("verify.resolve-memo", {
      workflow: "iter-x",
      plan: "plan-a",
      memo: memoA,
      disposition: "owner-waived",
      reason: "Isolated waive",
      harness: f.harness,
    }, ctx);
    expect(resolvedA.status).toBe("ok");
    const statusAAfter = await executeCommand("verify.status", { workflow: "iter-x", plan: "plan-a", harness: f.harness }, ctx);
    expect(dataOf(statusAAfter).open_memos).toEqual([]);
  });

  test("verify.record accepts whitespace-padded absolute --packet paths matching engine trim", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const pkt = await executeCommand("verify.packet", {
      workflow: "wf-pad",
      cp: "CP1",
      observation: f.obsFile,
      harness: f.harness,
    }, ctx);
    expect(pkt.status).toBe("ok");
    const packetPath = String(dataOf(pkt).packet_path);

    const rec = await executeCommand("verify.record", {
      workflow: "wf-pad",
      cp: "CP1",
      verdict: "on-track",
      packet: `  ${packetPath}  `,
      harness: f.harness,
    }, ctx);
    expect(rec.status).toBe("ok");
    const attempt = dataOf(rec).attempt as { packet_path: string | null };
    expect(attempt.packet_path).toBe(realpathSync(packetPath));

    const paddedPkt = await executeCommand("verify.packet", {
      workflow: "wf-pad",
      cp: "CP2",
      observation: `  ${f.obsFile}  `,
      harness: f.harness,
    }, ctx);
    expect(paddedPkt.status).toBe("ok");

    const paddedStatus = await executeCommand("verify.status", {
      workflow: "wf-pad",
      planFile: `  ${f.syncPlan}  `,
      harness: f.harness,
    }, ctx);
    expect(paddedStatus.status).toBe("ok");
  });

  test("verify refusal recoveries name --plan <plan-id> where accepted and <workflow-id>/<plan-id> on manifest-not-found", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const recoveryOf = (res: { status: string; recovery?: string; details?: Record<string, unknown> }): string =>
      typeof res.recovery === "string"
        ? res.recovery
        : typeof res.details?.recovery === "string"
          ? res.details.recovery
          : "";

    const missing = await executeCommand("verify.resolve-memo", {
      workflow: "wf-missing",
      plan: "plan-a",
      memo: "memo-001",
      disposition: "owner-waived",
      reason: "none",
      harness: f.harness,
    }, ctx);
    expect(missing).toMatchObject({ status: "refused", code: "verify.manifest-not-found" });
    expect(recoveryOf(missing)).toContain("--plan <plan-id>");
    expect(recoveryOf(missing)).toContain("<workflow-id>/<plan-id>");

    await executeCommand("verify.init", {
      workflow: "wf-rec-msg",
      plan: "plan-sync",
      planFile: f.syncPlan,
      harness: f.harness,
    }, ctx);

    const conflict = await executeCommand("verify.init", {
      workflow: "wf-rec-msg",
      plan: "plan-sync",
      prototypeRevision: "p9",
      harness: f.harness,
    }, ctx);
    expect(conflict).toMatchObject({ status: "refused", code: "verify.manifest-conflict" });
    expect(recoveryOf(conflict)).toContain("--plan plan-sync");

    const contaminated = await executeCommand("verify.packet", {
      workflow: "wf-rec-msg",
      plan: "plan-sync",
      cp: "CP1",
      observation: f.contaminatedObs,
      harness: f.harness,
    }, ctx);
    expect(contaminated).toMatchObject({ status: "refused", code: "verify.packet-contaminated" });
    expect(recoveryOf(contaminated)).toContain("--plan plan-sync");

    const first = await executeCommand("verify.record", {
      workflow: "wf-rec-msg",
      plan: "plan-sync",
      cp: "CP1",
      verdict: "impl-drift",
      attemptId: "att-1",
      summary: "drift",
      harness: f.harness,
    }, ctx);
    expect(first.status).toBe("ok");
    const memoId = String((dataOf(first).memo as { memo_id: string }).memo_id);

    const dup = await executeCommand("verify.record", {
      workflow: "wf-rec-msg",
      plan: "plan-sync",
      cp: "CP1",
      verdict: "on-track",
      attemptId: "att-1",
      harness: f.harness,
    }, ctx);
    expect(dup).toMatchObject({ status: "refused", code: "verify.attempt-duplicate" });
    expect(recoveryOf(dup)).toContain("--plan plan-sync");

    const memoMissing = await executeCommand("verify.resolve-memo", {
      workflow: "wf-rec-msg",
      plan: "plan-sync",
      memo: "memo-does-not-exist",
      disposition: "owner-waived",
      reason: "none",
      harness: f.harness,
    }, ctx);
    expect(memoMissing).toMatchObject({ status: "refused", code: "verify.memo-not-found" });
    expect(recoveryOf(memoMissing)).toContain("--plan <plan-id>");

    const invalidRecovery = await executeCommand("verify.resolve-memo", {
      workflow: "wf-rec-msg",
      plan: "plan-sync",
      memo: memoId,
      disposition: "fixed-and-reverified",
      recoveryAttempt: "att-missing",
      harness: f.harness,
    }, ctx);
    expect(invalidRecovery).toMatchObject({ status: "refused", code: "verify.recovery-invalid" });
    expect(recoveryOf(invalidRecovery)).toContain("--plan plan-sync");

    const resolved = await executeCommand("verify.resolve-memo", {
      workflow: "wf-rec-msg",
      plan: "plan-sync",
      memo: memoId,
      disposition: "owner-waived",
      reason: "accepted",
      harness: f.harness,
    }, ctx);
    expect(resolved.status).toBe("ok");

    const alreadyResolved = await executeCommand("verify.resolve-memo", {
      workflow: "wf-rec-msg",
      plan: "plan-sync",
      memo: memoId,
      disposition: "owner-waived",
      reason: "again",
      harness: f.harness,
    }, ctx);
    expect(alreadyResolved).toMatchObject({ status: "refused", code: "verify.memo-already-resolved" });
    expect(recoveryOf(alreadyResolved)).toContain("--plan <plan-id>");
  });

  test("exposes --base-status and --base-reason and enforces pure-SDD and verify.base-missing contracts (AC-1, AC-2, AC-3)", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const defs = getVerifyCommandDefinitions();
    for (const verb of ["init", "packet", "record"]) {
      const def = defs.find((entry) => entry.id === `verify.${verb}`);
      const flags = def?.cli.options.map((option) => option.flags) ?? [];
      expect(flags).toContain("--base-status <captured|feature-absent|not-applicable>");
      expect(flags).toContain("--base-reason <text>");
    }

    const sddObs = path.join(f.harness, "sdd", "plan-a", "obs.txt");
    mkdirSync(path.dirname(sddObs), { recursive: true });
    writeFileSync(sddObs, "clean\n", "utf8");
    const sddRefused = await executeCommand("verify.packet", {
      workflow: "wf-sdd-cli",
      cp: "CP1",
      observation: sddObs,
      harness: f.harness,
    }, ctx);
    expect(sddRefused.status).toBe("refused");
    if (sddRefused.status !== "refused") throw new Error("expected refusal");
    expect(sddRefused.code).toBe("verify.invalid-input");
    expect(sddRefused.message).toContain(path.join(f.harness, "evidence", "wf-sdd-cli"));

    const visualPlan = path.join(f.root, "visual-plan.md");
    writeFileSync(visualPlan, readFileSync(f.syncPlan, "utf8").replace("verification_surface: cli", "verification_surface: visual"), "utf8");
    const initRes = await executeCommand("verify.init", {
      workflow: "wf-vis-cli",
      plan: "p-vis",
      planFile: visualPlan,
      harness: f.harness,
    }, ctx);
    expect(initRes.status).toBe("ok");

    const baseMissing = await executeCommand("verify.packet", {
      workflow: "wf-vis-cli",
      plan: "p-vis",
      cp: "CP1",
      observation: f.obsFile,
      harness: f.harness,
    }, ctx);
    expect(baseMissing.status).toBe("refused");
    expect(baseMissing.code).toBe("verify.base-missing");
    expect(baseMissing.exitCode).toBe(1);
    const missingRecovery = recoveryOf(baseMissing);
    expect(missingRecovery).toContain("--base-observation <abs-path> --cp-observation <abs-path>");
    expect(missingRecovery).toContain('--base-status feature-absent --base-reason "<proof>"');

    const invalidStatus = await executeCommand("verify.init", {
      workflow: "wf-vis-cli",
      baseStatus: "bogus",
      harness: f.harness,
    }, ctx);
    expect(invalidStatus.status).toBe("usage");
    expect(invalidStatus.exitCode).toBe(2);

    const blankReason = await executeCommand("verify.packet", {
      workflow: "wf-vis-cli",
      plan: "p-vis",
      cp: "CP1",
      observation: f.obsFile,
      baseStatus: "feature-absent",
      baseReason: "   ",
      harness: f.harness,
    }, ctx);
    expect(blankReason.status).toBe("refused");
    if (blankReason.status !== "refused") throw new Error("expected refusal");
    expect(blankReason.code).toBe("verify.invalid-input");
    expect(blankReason.message).toContain('--base-reason "<proof>"');

    const absentOk = await executeCommand("verify.packet", {
      workflow: "wf-vis-cli",
      plan: "p-vis",
      cp: "CP1",
      observation: f.obsFile,
      baseStatus: "feature-absent",
      baseReason: "Brand new panel absent at base",
      harness: f.harness,
    }, ctx);
    expect(absentOk.status).toBe("ok");

    const statusRes = await executeCommand("verify.status", {
      workflow: "wf-vis-cli",
      plan: "p-vis",
      harness: f.harness,
    }, ctx);
    expect(statusRes.status).toBe("ok");
    const statusData = dataOf(statusRes);
    expect(statusData.base_status).toBe("feature-absent");
    expect(statusData.base_reason).toBe("Brand new panel absent at base");
    expect(statusData.paired_attempts_count).toBe(0);
  });

  function withIsolatedHome<T>(fn: (home: string) => Promise<T>): Promise<T> {
    const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-verify-home-")));
    const savedHome = process.env.HOME;
    const savedEnvLang = process.env.MSTAR_PROCESS_LANG;
    process.env.HOME = home;
    delete process.env.MSTAR_PROCESS_LANG;
    return fn(home).finally(() => {
      if (savedHome === undefined) delete process.env.HOME;
      else process.env.HOME = savedHome;
      if (savedEnvLang === undefined) delete process.env.MSTAR_PROCESS_LANG;
      else process.env.MSTAR_PROCESS_LANG = savedEnvLang;
      rmSync(home, { recursive: true, force: true });
    });
  }

  test("exposes optional --lang on write verbs, validates values, and forwards zh/en to templates", async () => {
    await withIsolatedHome(async () => {
      const f = fixture();
      const ctx = invocation(f.root);
      const defs = getVerifyCommandDefinitions();
      for (const verb of ["init", "packet", "record", "resolve-memo"]) {
        const def = defs.find((entry) => entry.id === `verify.${verb}`);
        const flags = def?.cli.options.map((option) => option.flags) ?? [];
        expect(flags).toContain("--lang <auto|zh|en>");
      }
      const statusDef = defs.find((entry) => entry.id === "verify.status");
      expect(statusDef?.cli.options.map((option) => option.flags) ?? []).not.toContain("--lang <auto|zh|en>");

      const invalidLang = await executeCommand("verify.init", {
        workflow: "wf-bad-lang",
        lang: "fr",
        harness: f.harness,
      }, ctx);
      expect(invalidLang.status).toBe("usage");
      expect(invalidLang.exitCode).toBe(2);

      const initZh = await executeCommand("verify.init", {
        workflow: "wf-cli-zh",
        plan: "plan-sync",
        planFile: f.syncPlan,
        lang: "zh",
        harness: f.harness,
      }, ctx);
      expect(initZh.status).toBe("ok");
      expect(readFileSync(String(dataOf(initZh).digest_path), "utf8")).toContain("# 验证摘要：wf-cli-zh");

      const pktZh = await executeCommand("verify.packet", {
        workflow: "wf-cli-zh",
        plan: "plan-sync",
        cp: "CP1",
        observation: f.obsFile,
        lang: "zh",
        harness: f.harness,
      }, ctx);
      expect(pktZh.status).toBe("ok");

      const recZh = await executeCommand("verify.record", {
        workflow: "wf-cli-zh",
        plan: "plan-sync",
        cp: "CP1",
        verdict: "impl-drift",
        baseObservation: f.baseObsFile,
        cpObservation: f.cpObsFile,
        lang: "zh",
        harness: f.harness,
      }, ctx);
      expect(recZh.status).toBe("ok");
      const recData = dataOf(recZh);
      expect(readFileSync(String(recData.diff_index_path), "utf8")).toContain("# 验证差异索引：wf-cli-zh");
      const memoPath = String((recData.memo as { memo_path: string }).memo_path);
      const memoContent = readFileSync(memoPath, "utf8");
      expect(memoContent).toContain("# 纠偏备忘录 memo-001");
      expect(memoContent).toMatch(/^##\s+Finding\s*$/m);

      const resolveZh = await executeCommand("verify.resolve-memo", {
        workflow: "wf-cli-zh",
        plan: "plan-sync",
        memo: "memo-001",
        disposition: "owner-waived",
        reason: "accepted for test",
        lang: "zh",
        harness: f.harness,
      }, ctx);
      expect(resolveZh.status).toBe("ok");
      expect(readFileSync(memoPath, "utf8")).toContain("## 处置结果");

      const initEn = await executeCommand("verify.init", {
        workflow: "wf-cli-en",
        plan: "plan-sync",
        planFile: f.syncPlan,
        lang: "en",
        harness: f.harness,
      }, ctx);
      expect(initEn.status).toBe("ok");
      expect(readFileSync(String(dataOf(initEn).digest_path), "utf8")).toContain("# Verification Digest: wf-cli-en");
    });
  });

  test("returns language.invalid-value with language config recovery when MSTAR_PROCESS_LANG is invalid", async () => {
    await withIsolatedHome(async () => {
      const f = fixture();
      const ctx = invocation(f.root);
      process.env.MSTAR_PROCESS_LANG = "fr";

      const refused = await executeCommand("verify.init", {
        workflow: "wf-bad-env-lang",
        plan: "plan-sync",
        planFile: f.syncPlan,
        lang: "en",
        harness: f.harness,
      }, ctx);
      expect(refused.status).toBe("refused");
      expect(refused.code).toBe("language.invalid-value");
      expect(refused.exitCode).toBe(1);
      if (refused.status !== "ok" && refused.status !== "usage") {
        expect(String(refused.details?.recovery ?? "")).toContain("mstar harness config");
        expect(String(refused.details?.recovery ?? "")).toContain("MSTAR_PROCESS_LANG");
        expect(String(refused.details?.recovery ?? "")).not.toContain("mstar verify status");
      }
    });
  });

  test("verify.lock-tests locks repo-contained paths, supports repeatable --path, and refuses traversal", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    writeFileSync(path.join(f.root, "a.test.ts"), "export {};\n", "utf8");
    writeFileSync(path.join(f.root, "b.test.ts"), "export {};\n", "utf8");
    writeFileSync(path.join(f.root, "c.test.ts"), "export {};\n", "utf8");

    const locked = await executeCommand("verify.lock-tests", {
      paths: "a.test.ts, b.test.ts",
      path: ["c.test.ts"],
      reason: "locked acceptance contract for plan P-001",
      harness: f.harness,
    }, ctx);
    expect(locked.status).toBe("ok");
    const lockedData = dataOf(locked);
    expect(lockedData.added).toEqual(["a.test.ts", "b.test.ts", "c.test.ts"]);
    expect(lockedData.manifest).toEqual({
      paths: ["a.test.ts", "b.test.ts", "c.test.ts"],
      reason: "locked acceptance contract for plan P-001",
    });

    const traversal = await executeCommand("verify.lock-tests", {
      paths: "../outside.test.ts",
      harness: f.harness,
    }, ctx);
    expect(traversal.status).toBe("refused");
    expect(traversal.code).toBe("verify.invalid-input");
    expect(traversal.exitCode).toBe(1);
    expect(recoveryOf(traversal)).toContain("mstar verify lock-tests");

    const lockDef = getVerifyCommandDefinitions().find((entry) => entry.id === "verify.lock-tests");
    expect(lockDef?.cli.options.some((opt) => opt.flags === "--paths <p1,p2,...>")).toBe(true);
    expect(lockDef?.cli.options.some((opt) => opt.flags === "--path <path>" && opt.variadic === true)).toBe(true);

    const badInput = await executeCommand("verify.lock-tests", {
      path: [""],
      harness: f.harness,
    }, ctx);
    expect(badInput.code).toBe("command.invalid-input");
  });

  test("verify.unlock-tests requires --reason, unlocks matching paths or --all, and records audit entries", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    await executeCommand("verify.lock-tests", {
      paths: "a.test.ts,b.test.ts",
      reason: "lock for plan P-001",
      harness: f.harness,
    }, ctx);

    const missingReason = await executeCommand("verify.unlock-tests", {
      paths: "a.test.ts",
      harness: f.harness,
    }, ctx);
    expect(missingReason.status).toBe("refused");
    expect(missingReason.code).toBe("verify.invalid-input");
    expect(missingReason.exitCode).toBe(1);
    expect(recoveryOf(missingReason)).toContain('mstar verify unlock-tests --paths <path> --reason "<why>"');

    const partial = await executeCommand("verify.unlock-tests", {
      paths: "a.test.ts",
      reason: "contract expanded per revised G1",
      actor: "pm",
      harness: f.harness,
    }, ctx);
    expect(partial.status).toBe("ok");
    const partialData = dataOf(partial) as {
      unlocked: string[];
      manifest: { paths: string[]; unlocked_records: Array<{ path: string; reason: string; actor: string; timestamp: string }> };
    };
    expect(partialData.unlocked).toEqual(["a.test.ts"]);
    expect(partialData.manifest.paths).toEqual(["b.test.ts"]);
    expect(partialData.manifest.unlocked_records).toHaveLength(1);
    expect(partialData.manifest.unlocked_records[0]).toMatchObject({
      path: "a.test.ts",
      reason: "contract expanded per revised G1",
      actor: "pm",
    });

    const all = await executeCommand("verify.unlock-tests", {
      all: true,
      reason: "plan P-001 completed",
      actor: "pm",
      harness: f.harness,
    }, ctx);
    expect(all.status).toBe("ok");
    const allData = dataOf(all) as { unlocked: string[]; manifest: { paths: string[]; unlocked_records: unknown[] } };
    expect(allData.unlocked).toEqual(["b.test.ts"]);
    expect(allData.manifest.paths).toEqual([]);
    expect(allData.manifest.unlocked_records).toHaveLength(2);

    await executeCommand("verify.lock-tests", {
      path: ["c.test.ts", "d.test.ts"],
      reason: "lock repeatable",
      harness: f.harness,
    }, ctx);
    const unlockDef = getVerifyCommandDefinitions().find((entry) => entry.id === "verify.unlock-tests");
    expect(unlockDef?.cli.options.some((opt) => opt.flags === "--path <path>" && opt.variadic === true)).toBe(true);
    const repeatable = await executeCommand("verify.unlock-tests", {
      paths: "c.test.ts",
      path: ["d.test.ts"],
      reason: "unlock repeatable",
      actor: "pm",
      harness: f.harness,
    }, ctx);
    expect(repeatable.status).toBe("ok");
    expect((dataOf(repeatable) as { unlocked: string[] }).unlocked).toEqual(["c.test.ts", "d.test.ts"]);

    const badInput = await executeCommand("verify.unlock-tests", {
      actor: "",
      harness: f.harness,
    }, ctx);
    expect(badInput.code).toBe("command.invalid-input");
  });

  test("verify.record stores --ability-to-fail and renders it in digest.md", async () => {
    const f = fixture();
    const ctx = invocation(f.root);

    const rec = await executeCommand("verify.record", {
      workflow: "wf-atf",
      cp: "CP1",
      verdict: "on-track",
      summary: "checked flow",
      abilityToFail: "fails when HTTP status deviates from 200",
      harness: f.harness,
    }, ctx);
    expect(rec.status).toBe("ok");
    const recData = dataOf(rec) as { attempt: { ability_to_fail: string | null }; digest_path: string };
    expect(recData.attempt.ability_to_fail).toBe("fails when HTTP status deviates from 200");
    const digest = readFileSync(recData.digest_path, "utf8");
    expect(digest).toContain("Ability-to-Fail");
    expect(digest).toContain("fails when HTTP status deviates from 200");
  });

  test("verify.bootstrap scaffolds verify-<app>, skips existing files without --force, and overwrites with --force", async () => {
    const f = fixture();
    const ctx = invocation(f.root);

    const badInput = await executeCommand("verify.bootstrap", {
      projectDir: "relative/path",
      harness: f.harness,
    }, ctx);
    expect(badInput.code).toBe("command.invalid-input");

    const bad = await executeCommand("verify.bootstrap", {
      projectDir: f.root,
      app: "../escape",
      harness: f.harness,
    }, ctx);
    expect(bad.status).toBe("refused");
    expect(bad.code).toBe("verify.invalid-input");

    const first = await executeCommand("verify.bootstrap", {
      projectDir: f.root,
      app: "SampleApp",
      harness: f.harness,
    }, ctx);
    expect(first.status).toBe("ok");
    const firstData = dataOf(first) as { app: string; skill_name: string; created: string[]; skipped: string[]; target_dir: string };
    expect(firstData.app).toBe("sampleapp");
    expect(firstData.skill_name).toBe("verify-sampleapp");
    expect(firstData.created).toHaveLength(2);

    const skillPath = path.join(firstData.target_dir, "SKILL.md");
    writeFileSync(skillPath, "keep-me\n", "utf8");

    const second = await executeCommand("verify.bootstrap", {
      projectDir: f.root,
      app: "sampleapp",
      harness: f.harness,
    }, ctx);
    expect(second.status).toBe("ok");
    const secondData = dataOf(second) as { created: string[]; skipped: string[]; conflicts: string[]; warnings: string[] };
    expect(secondData.created).toEqual([]);
    expect(secondData.conflicts).toContain(skillPath);
    expect(secondData.warnings.some((w) => w.includes("--force"))).toBe(true);
    expect(readFileSync(skillPath, "utf8")).toBe("keep-me\n");

    const forced = await executeCommand("verify.bootstrap", {
      projectDir: f.root,
      app: "sampleapp",
      force: true,
      harness: f.harness,
    }, ctx);
    expect(forced.status).toBe("ok");
    expect((dataOf(forced) as { created: string[] }).created).toHaveLength(2);
    expect(readFileSync(skillPath, "utf8")).toContain("sync_commit:");
  });

  test("verify.doctor reports missing and scaffolded verify-<app> state", async () => {
    const f = fixture();
    const ctx = invocation(f.root);

    const missing = await executeCommand("verify.doctor", {
      projectDir: f.root,
      app: "doctorapp",
      harness: f.harness,
    }, ctx);
    expect(missing.status).toBe("ok");
    const missingData = dataOf(missing) as { ok: boolean; next: string[][] };
    expect(missingData.ok).toBe(false);
    expect(missingData.next[0]).toContain("bootstrap");

    const bad = await executeCommand("verify.doctor", {
      projectDir: f.root,
      app: "../escape",
      harness: f.harness,
    }, ctx);
    expect(bad.status).toBe("refused");
    expect(bad.code).toBe("verify.invalid-input");

    await executeCommand("verify.bootstrap", {
      projectDir: f.root,
      app: "doctorapp",
      harness: f.harness,
    }, ctx);

    const found = await executeCommand("verify.doctor", {
      projectDir: f.root,
      harness: f.harness,
    }, ctx);
    expect(found.status).toBe("ok");
    const foundData = dataOf(found) as { app: string; checks: Array<{ id: string; ok: boolean }> };
    expect(foundData.app).toBe("doctorapp");
    expect(foundData.checks.find((c) => c.id === "skill-md")?.ok).toBe(true);
    expect(foundData.checks.find((c) => c.id === "isolation-cues")?.ok).toBe(true);
  });

  test("verify.journey runs hermetic commands, refuses unit-only probes, records ability-to-fail, and emits memos on failure", async () => {
    const f = fixture();
    const spawnCalls: Array<{
      argv: readonly string[];
      cwd: string;
      env: Readonly<Record<string, string>>;
      processGroup?: boolean;
      maxTailBytes?: number;
    }> = [];
    const ctx = invocation(f.root, null, async (req) => {
      spawnCalls.push({
        argv: req.argv,
        cwd: req.cwd,
        env: req.env,
        processGroup: req.processGroup,
        maxTailBytes: req.maxTailBytes,
      });
      return spawnProcess(req);
    });

    const journeyDef = getVerifyCommandDefinitions().find((entry) => entry.id === "verify.journey");
    expect(journeyDef?.effects).toContain("process");

    const badInput = await executeCommand("verify.journey", {
      workflow: "wf-j-cmd",
      scenario: "",
      harness: f.harness,
    }, ctx);
    expect(badInput.code).toBe("command.invalid-input");
    expect(spawnCalls).toHaveLength(0);

    const badWorkflow = await executeCommand("verify.journey", {
      workflow: "../escape",
      scenario: "S1",
      command: "echo ok",
      harness: f.harness,
    }, ctx);
    expect(badWorkflow.status).toBe("refused");
    expect(badWorkflow.code).toBe("verify.invalid-input");
    expect(spawnCalls).toHaveLength(0);

    const refused = await executeCommand("verify.journey", {
      workflow: "wf-j-cmd",
      scenario: "S1",
      command: "bun test packages/engine/src/unit.test.ts",
      harness: f.harness,
    }, ctx);
    expect(refused.status).toBe("refused");
    expect(refused.code).toBe("verify.invalid-input");
    expect(spawnCalls).toHaveLength(0);

    const sddDir = path.join(f.harness, "sdd", "bad");
    mkdirSync(sddDir, { recursive: true });
    const badEvidence = await executeCommand("verify.journey", {
      workflow: "wf-j-cmd",
      scenario: "S1",
      command: "echo ok",
      evidenceDir: sddDir,
      harness: f.harness,
    }, ctx);
    expect(badEvidence.status).toBe("refused");
    expect(badEvidence.code).toBe("verify.invalid-input");
    expect(spawnCalls).toHaveLength(0);

    const savedGitDir = process.env.GIT_DIR;
    process.env.GIT_DIR = "/tmp/should-be-stripped";
    try {
      const passed = await executeCommand("verify.journey", {
        workflow: "wf-j-cmd",
        scenario: "S1",
        command: 'test "$MSTAR_HERMETIC" = "1" && test -z "${GIT_DIR:-}" && echo ok',
        abilityToFail: "fails when MSTAR_HERMETIC is unset",
        harness: f.harness,
      }, ctx);
      expect(passed.status).toBe("ok");
      const passedData = dataOf(passed) as { outcome: string; exit_code: number; ability_to_fail: string | null; memo: unknown };
      expect(passedData.outcome).toBe("passed");
      expect(passedData.exit_code).toBe(0);
      expect(passedData.ability_to_fail).toBe("fails when MSTAR_HERMETIC is unset");
      expect(passedData.memo).toBeNull();
      expect(spawnCalls).toHaveLength(1);
      expect(spawnCalls[0]?.argv).toEqual(["sh", "-c", 'test "$MSTAR_HERMETIC" = "1" && test -z "${GIT_DIR:-}" && echo ok']);
      expect(spawnCalls[0]?.cwd).toBe(f.root);
      expect(spawnCalls[0]?.env.MSTAR_HERMETIC).toBe("1");
      expect(spawnCalls[0]?.env.GIT_DIR).toBeUndefined();
      expect(spawnCalls[0]?.processGroup).toBe(true);
      expect(spawnCalls[0]?.maxTailBytes).toBe(JOURNEY_STREAM_TAIL_BYTES);
    } finally {
      if (savedGitDir === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = savedGitDir;
    }

    const failed = await executeCommand("verify.journey", {
      workflow: "wf-j-cmd",
      scenario: "S2",
      command: "echo broken >&2 && exit 2",
      abilityToFail: "exits 2 on regression",
      harness: f.harness,
    }, ctx);
    expect(failed.status).toBe("ok");
    const failedData = dataOf(failed) as { outcome: string; exit_code: number; memo: { memo_id: string } | null; digest_path: string };
    expect(failedData.outcome).toBe("failed");
    expect(failedData.exit_code).toBe(2);
    expect(failedData.memo).not.toBeNull();
    expect(readFileSync(failedData.digest_path, "utf8")).toContain("exits 2 on regression");

    const contradicted = await executeCommand("verify.journey", {
      workflow: "wf-j-cmd",
      scenario: "S3",
      command: "echo fail >&2 && exit 4",
      outcome: "passed",
      harness: f.harness,
    }, ctx);
    expect(contradicted.status).toBe("refused");
    expect(contradicted.code).toBe("verify.invalid-input");
    expect(String((contradicted as { message?: string }).message ?? "")).toContain("--outcome passed");
  });

  test("verify.journey routes through shared spawnProcess with process-group termination and bounded tail", async () => {
    const f = fixture();
    const isAlive = (pid: number): boolean => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };

    const capturedOptions: Array<{ processGroup?: boolean; maxTailBytes?: number }> = [];
    const fakeCtx = invocation(f.root, null, async (req) => {
      capturedOptions.push({ processGroup: req.processGroup, maxTailBytes: req.maxTailBytes });
      return { exitCode: 0, signal: null, stdout: "ok", stderr: "" };
    });
    const fakeRes = await executeCommand("verify.journey", {
      workflow: "wf-j-opts",
      scenario: "S1",
      command: "echo ok",
      harness: f.harness,
    }, fakeCtx);
    expect(fakeRes.status).toBe("ok");
    expect(capturedOptions).toEqual([{ processGroup: true, maxTailBytes: JOURNEY_STREAM_TAIL_BYTES }]);

    const abortPidFile = path.join(f.root, "journey-grandchild-abort.pid");
    const controller = new AbortController();
    const journeyCtx: InvocationContext = {
      ...invocation(f.root, null, spawnProcess),
      signal: controller.signal,
    };
    const started = Date.now();
    const abortTimer = setTimeout(() => controller.abort(new Error("stop")), 150);
    try {
      const aborted = await executeCommand("verify.journey", {
        workflow: "wf-j-abort",
        scenario: "S1",
        command: `(sleep 60) & echo $! > "${abortPidFile}"; wait`,
        harness: f.harness,
      }, journeyCtx);
      expect(aborted.code).toBe("command.cancelled");
    } finally {
      clearTimeout(abortTimer);
    }
    expect(Date.now() - started).toBeLessThan(5000);
    const abortPid = Number(readFileSync(abortPidFile, "utf8").trim());
    expect(Number.isInteger(abortPid) && abortPid > 0).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(isAlive(abortPid)).toBe(false);

    let capturedNoisyStdout = "";
    const noisyRes = await executeCommand("verify.journey", {
      workflow: "wf-j-noisy",
      scenario: "S1",
      command: `${JSON.stringify(process.execPath)} -e 'for (let i = 0; i < 4000; i++) console.log("line-" + i + "-" + "x".repeat(200)); console.log("TAIL_MARKER");'`,
      harness: f.harness,
    }, invocation(f.root, null, async (req) => {
      const res = await spawnProcess(req);
      capturedNoisyStdout = res.stdout;
      return res;
    }));
    expect(noisyRes.status).toBe("ok");
    expect((dataOf(noisyRes) as { exit_code: number }).exit_code).toBe(0);
    expect(Buffer.byteLength(capturedNoisyStdout, "utf8")).toBeLessThanOrEqual(JOURNEY_STREAM_TAIL_BYTES);
    expect(capturedNoisyStdout).toContain("TAIL_MARKER");

    const directNoisy = await spawnProcess({
      argv: ["sh", "-c", `${JSON.stringify(process.execPath)} -e 'for (let i = 0; i < 4000; i++) console.log("line-" + i + "-" + "x".repeat(200)); console.log("TAIL_MARKER");'`],
      cwd: f.root,
      env: { ...process.env } as Record<string, string>,
      stdinMode: "ignore",
      signal: new AbortController().signal,
      processGroup: true,
      maxTailBytes: 16 * 1024,
    });
    expect(directNoisy.exitCode).toBe(0);
    expect(Buffer.byteLength(directNoisy.stdout, "utf8")).toBeLessThanOrEqual(16 * 1024);
    expect(directNoisy.stdout).toContain("TAIL_MARKER");

    const trapPidFile = path.join(f.root, "trap-grandchild.pid");
    const trapController = new AbortController();
    const trapTimer = setTimeout(() => trapController.abort(new Error("caller abort")), 100);
    try {
      const trapped = await spawnProcess({
        argv: ["sh", "-c", `trap '' TERM; (sleep 60) & echo $! > "${trapPidFile}"; sleep 60`],
        cwd: f.root,
        env: { ...process.env } as Record<string, string>,
        stdinMode: "ignore",
        signal: trapController.signal,
        processGroup: true,
        maxTailBytes: 16 * 1024,
      });
      expect(trapped.timeout).toBeUndefined();
    } finally {
      clearTimeout(trapTimer);
    }
    const trapPid = Number(readFileSync(trapPidFile, "utf8").trim());
    expect(Number.isInteger(trapPid) && trapPid > 0).toBe(true);
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(isAlive(trapPid)).toBe(false);
  });

  test("caller abort surfaces command.cancelled before spawning", async () => {
    const f = fixture();
    const preAborted = new AbortController();
    preAborted.abort(new Error("already stopped"));
    await expect(spawnProcess({
      argv: ["sh", "-c", "sleep 5"],
      cwd: f.root,
      env: { ...process.env } as Record<string, string>,
      stdinMode: "ignore",
      signal: preAborted.signal,
      processGroup: true,
      maxTailBytes: 16 * 1024,
    })).rejects.toMatchObject({ code: "command.cancelled" });

    const journeyController = new AbortController();
    journeyController.abort(new Error("caller cancelled"));
    const baseCtx = invocation(f.root, null, async (opts) => {
      if (opts.signal?.aborted) {
        throw Object.assign(new Error("spawn cancelled"), { code: "command.cancelled" });
      }
      return { exitCode: 0, signal: null, stdout: "", stderr: "" };
    });
    const cancelledCtx: InvocationContext = {
      ...baseCtx,
      signal: journeyController.signal,
    };
    const cancelledResult = await executeCommand("verify.journey", {
      workflow: "wf-abort-race",
      scenario: "S1",
      command: "echo hi",
      harness: f.harness,
    }, cancelledCtx);
    expect(cancelledResult.code).toBe("command.cancelled");
  });
});
