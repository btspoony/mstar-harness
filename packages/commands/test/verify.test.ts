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

const SYNC_PLAN = [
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
].join("\n");

const ASYNC_PLAN = [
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
].join("\n");

const FINAL_PLAN = "---\nverification_cadence: final\nverification_surface: cli\n---\n\n# Final Plan\n";

function writeText(filePath: string, content: string): string {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

function writePng(filePath: string): string {
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, PNG_1X1);
  return filePath;
}

function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), "mstar-verify-family-"));
  tempDirs.push(root);
  const harness = path.join(root, ".mstar");
  return {
    root,
    harness,
    syncPlan: writeText(path.join(root, "sync-plan.md"), SYNC_PLAN),
    asyncPlan: writeText(path.join(root, "async-plan.md"), ASYNC_PLAN),
    finalPlan: writeText(path.join(root, "final-plan.md"), FINAL_PLAN),
    obsFile: writeText(path.join(root, "obs-cp1.txt"), "runtime output: status ok\n"),
    baseObsFile: writeText(path.join(root, "base-obs.txt"), "baseline output: 200 ok\n"),
    cpObsFile: writeText(path.join(root, "cp-obs.txt"), "checkpoint output: 200 ok with field\n"),
    contaminatedObs: writeText(path.join(root, "contaminated.diff"), "diff --git a/x.ts b/x.ts\n@@ -1 +1 @@\n"),
    reportFile: writeText(path.join(root, "verify-report.md"), "independent check observed output\n"),
    recoveryReportFile: writeText(path.join(root, "verify-recovery.md"), "re-verified output matches goal contract\n"),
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
      async startView() { throw new Error("viewer is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
      writeStderr() {},
    },
  };
}

function recoveryOf(envelope: CommandEnvelope): string {
  if ("recovery" in envelope && typeof envelope.recovery === "string") return envelope.recovery;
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

function detailsOf(envelope: CommandEnvelope): Record<string, unknown> {
  if (!("details" in envelope) || envelope.details === null || typeof envelope.details !== "object" || Array.isArray(envelope.details)) {
    return {};
  }
  return envelope.details as Record<string, unknown>;
}

function expectRefusal(envelope: CommandEnvelope, code: string, expectedRecovery: string[] = []): string {
  expect(envelope.status).toBe("refused");
  expect(envelope.code).toBe(code);
  expect(envelope.exitCode).toBe(1);
  const recovery = recoveryOf(envelope);
  for (const fragment of expectedRecovery) expect(recovery).toContain(fragment);
  return recovery;
}

const verifyDef = (verb: string) => getVerifyCommandDefinitions().find((entry) => entry.id === `verify.${verb}`);
const verifyFlags = (verb: string) => verifyDef(verb)?.cli.options.map((option) => option.flags) ?? [];
const NOISY_NODE_CMD = `${JSON.stringify(process.execPath)} -e 'for (let i = 0; i < 4000; i++) console.log("line-" + i + "-" + "x".repeat(200)); console.log("TAIL_MARKER");'`;

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function waitForPidFile(pidFile: string, timeoutMs = 5000): Promise<number> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    let pid = 0;
    try {
      pid = Number(readFileSync(pidFile, "utf8").trim());
    } catch {
      pid = 0;
    }
    if (Number.isInteger(pid) && pid > 0) return pid;
    if (Date.now() >= deadline) throw new Error(`timed out waiting for pid file: ${pidFile}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function waitForExit(pid: number, timeoutMs = 3000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (isAlive(pid) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

describe("verify command family", () => {
  test("verify.init supports minimal flags, soft-lands final cadence, and refuses plan conflict", async () => {
    const f = fixture();
    const ctx = invocation(f.root);

    const syncRes = await executeCommand("verify.init", { run: "wf-sync", plan: "plan-sync", planFile: f.syncPlan, harness: f.harness }, ctx);
    expect(syncRes.status).toBe("ok");
    const syncData = dataOf(syncRes);
    expect(syncData.manifest as { verification_cadence: string; declared_checkpoints: string[] }).toMatchObject({
      verification_cadence: "sync-checkpoint",
      declared_checkpoints: ["CP1", "CP2"],
    });

    const asyncRes = await executeCommand("verify.init", { run: "wf-async", plan: "plan-async", planFile: f.asyncPlan, baseSha: "def456", harness: f.harness }, ctx);
    expect(asyncRes.status).toBe("ok");
    expect(dataOf(asyncRes).manifest as { verification_cadence: string; base_sha: string }).toMatchObject({
      verification_cadence: "async-sidecar",
      base_sha: "def456",
    });

    const finalRes = await executeCommand("verify.init", { run: "wf-final", plan: "plan-final", planFile: f.finalPlan, harness: f.harness }, ctx);
    expect(finalRes.status).toBe("ok");
    const finalData = dataOf(finalRes);
    expect((finalData.manifest as { verification_cadence: string }).verification_cadence).toBe("ad-hoc");
    expect((finalData.warnings as string[]).some((w) => w.includes("ad-hoc"))).toBe(true);

    const isolatedRes = await executeCommand("verify.init", { run: "wf-sync", plan: "other-plan", planFile: f.syncPlan, harness: f.harness }, ctx);
    expect(isolatedRes.status).toBe("ok");
    expect(dataOf(isolatedRes).manifest_path).not.toBe(syncData.manifest_path);

    const conflictRes = await executeCommand("verify.init", { run: "wf-sync", plan: "plan-sync", planFile: f.asyncPlan, harness: f.harness }, ctx);
    expectRefusal(conflictRes, "verify.manifest-conflict");
  });

  test("verify.init resolves default plans, derives plan id from --plan-file, and falls back to ad-hoc for goals", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    writeText(path.join(f.harness, "plans", "plan-sync.md"), SYNC_PLAN);

    const planFileOption = verifyDef("init")?.cli.options.find((option) => option.key === "planFile");
    expect(planFileOption?.required).toBe(false);
    expect(planFileOption?.help).toContain("<harness>/plans/<plan>.md");
    expect(planFileOption?.help).toContain("exists");

    const defaultRes = await executeCommand("verify.init", { run: "wf-default-plan", plan: "plan-sync", harness: f.harness }, ctx);
    expect(defaultRes.status).toBe("ok");
    const defaultManifest = dataOf(defaultRes).manifest as { plan_id: string; plan_path: string; verification_cadence: string; verification_surface: string; declared_checkpoints: string[] };
    expect(defaultManifest.plan_path.endsWith(path.join("plans", "plan-sync.md"))).toBe(true);
    expect(defaultManifest).toMatchObject({ plan_id: "plan-sync", verification_cadence: "sync-checkpoint", verification_surface: "cli", declared_checkpoints: ["CP1", "CP2"] });

    const derivedRes = await executeCommand("verify.init", { run: "wf-plan-file-only", planFile: f.syncPlan, harness: f.harness }, ctx);
    expect(derivedRes.status).toBe("ok");
    expect(dataOf(derivedRes).manifest).toMatchObject({ plan_id: "sync-plan", verification_cadence: "sync-checkpoint", declared_checkpoints: ["CP1", "CP2"] });

    const goalRes = await executeCommand("verify.init", { run: "wf-goal-no-plan", goal: "Goal with no default plan file.", harness: f.harness }, ctx);
    expect(goalRes.status).toBe("ok");
    expect(dataOf(goalRes).manifest).toMatchObject({ plan_id: "ad-hoc", plan_path: "", verification_cadence: "ad-hoc", goal_contract: "Goal with no default plan file.", declared_checkpoints: [] });
  });

  test("verify.packet builds a clean blind packet, supports inline text and soft-lint warnings, and refuses hard leaks", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    await executeCommand("verify.init", { run: "wf-pkt", plan: "plan-sync", planFile: f.syncPlan, harness: f.harness }, ctx);

    const okRes = await executeCommand("verify.packet", { run: "wf-pkt", plan: "plan-sync", cp: "CP1", observation: f.obsFile, harness: f.harness }, ctx);
    expect(okRes.status).toBe("ok");
    const packetContent = readFileSync(String(dataOf(okRes).packet_path), "utf8");
    expect(packetContent).toContain("## Goal Contract");
    expect(packetContent).toContain("runtime output: status ok");
    expect(packetContent).toContain("deferred_exclusions: CP2");

    const inlineRes = await executeCommand("verify.packet", { run: "wf-pkt", plan: "plan-sync", cp: "CP1", observationText: "status ok\n## Findings\nnote", harness: f.harness }, ctx);
    expect(inlineRes.status).toBe("ok");
    expect((dataOf(inlineRes).warnings as string[]).some((w) => w.includes("## Findings"))).toBe(true);

    const badRes = await executeCommand("verify.packet", { run: "wf-pkt", plan: "plan-sync", cp: "CP1", observation: f.contaminatedObs, harness: f.harness }, ctx);
    expectRefusal(badRes, "verify.packet-contaminated", ["--base-observation", "--cp-observation"]);
  });

  test("verify.record accepts minimal flags with optional report and summary", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    await executeCommand("verify.init", { run: "wf-rec", plan: "plan-sync", planFile: f.syncPlan, harness: f.harness }, ctx);

    const driftRes = await executeCommand("verify.record", {
      run: "wf-rec",
      plan: "plan-sync",
      cp: "CP1",
      verdict: "impl-drift",
      summary: "missing response header",
      counterexample: "output missed header",
      harness: f.harness,
    }, ctx);
    expect(driftRes.status).toBe("ok");
    const driftData = dataOf(driftRes);
    expect(driftData.attempt).toMatchObject({ attempt_id: "att-001", verdict: "impl-drift", report_path: null, summary: "missing response header" });
    expect(driftData.memo).toMatchObject({ memo_id: "memo-001", status: "open" });

    const dupRes = await executeCommand("verify.record", { run: "wf-rec", plan: "plan-sync", cp: "CP1", verdict: "on-track", attemptId: "att-001", harness: f.harness }, ctx);
    expectRefusal(dupRes, "verify.attempt-duplicate");
  });

  test("verify.init, packet, and record support standalone goal flags and lazy auto-init", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const goalFile = writeText(path.join(f.root, "goal-contract.md"), "Standalone goal from file.\n");

    const inlineInit = await executeCommand("verify.init", { run: "wf-goal", goal: "Standalone inline goal.", harness: f.harness }, ctx);
    expect(inlineInit.status).toBe("ok");
    expect(dataOf(inlineInit).manifest).toMatchObject({ plan_id: "ad-hoc", verification_cadence: "ad-hoc", goal_contract: "Standalone inline goal." });

    const fileInit = await executeCommand("verify.init", { run: "wf-goal-file", goalFile, harness: f.harness }, ctx);
    expect(fileInit.status).toBe("ok");
    expect((dataOf(fileInit).manifest as { goal_contract: string }).goal_contract).toContain("Standalone goal from file.");

    const persistedPacket = await executeCommand("verify.packet", { run: "wf-goal", cp: "CP1", observationText: "clean standalone observation", harness: f.harness }, ctx);
    expect(persistedPacket.status).toBe("ok");
    expect(readFileSync(String(dataOf(persistedPacket).packet_path), "utf8")).toContain("Standalone inline goal.");

    const lazyPacket = await executeCommand("verify.packet", { run: "wf-lazy-pkt", cp: "CP1", observationText: "lazy observation", goal: "Lazy packet goal.", harness: f.harness }, ctx);
    expect(lazyPacket.status).toBe("ok");
    expect((dataOf(lazyPacket).warnings as string[]).some((w) => w.includes("Auto-initialized"))).toBe(true);
    expect(readFileSync(String(dataOf(lazyPacket).packet_path), "utf8")).toContain("Lazy packet goal.");

    const lazyRecord = await executeCommand("verify.record", { run: "wf-lazy-rec", cp: "CP1", verdict: "on-track", summary: "lazy record", goalFile, harness: f.harness }, ctx);
    expect(lazyRecord.status).toBe("ok");
    expect((dataOf(lazyRecord).warnings as string[]).some((w) => w.includes("Auto-initialized"))).toBe(true);

    const statusRes = await executeCommand("verify.status", { run: "wf-lazy-rec", harness: f.harness }, ctx);
    expect(statusRes.status).toBe("ok");
    expect(dataOf(statusRes)).toMatchObject({ open_memos: [], attempts_count: 1 });
    expect(String(dataOf(statusRes).goal_contract)).toContain("Standalone goal from file.");

    await executeCommand("verify.init", { run: "wf-hard", goal: "Hard refusal goal.", harness: f.harness }, ctx);
    expect((await executeCommand("verify.init", { run: "wf-hard", planFile: f.syncPlan, harness: f.harness }, ctx)).status).toBe("ok");
    expectRefusal(await executeCommand("verify.init", { run: "wf-hard", plan: "wf-hard", planFile: f.syncPlan, harness: f.harness }, ctx), "verify.manifest-conflict");
  });

  test("verify.resolve-memo refuses invalid recovery and auto-binds same-CP on-track recovery", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    await executeCommand("verify.init", { run: "wf-res", plan: "plan-sync", planFile: f.syncPlan, harness: f.harness }, ctx);

    const driftRes = await executeCommand("verify.record", { run: "wf-res", plan: "plan-sync", cp: "CP1", cpSha: "sha-1", verdict: "impl-drift", report: f.reportFile, counterexample: "missing header", harness: f.harness }, ctx);
    const memoId = (dataOf(driftRes).memo as { memo_id: string }).memo_id;

    const cp2Pass = await executeCommand("verify.record", { run: "wf-res", plan: "plan-sync", cp: "CP2", cpSha: "sha-2", verdict: "on-track", report: f.recoveryReportFile, harness: f.harness }, ctx);
    const cp2AttemptId = (dataOf(cp2Pass).attempt as { attempt_id: string }).attempt_id;
    expectRefusal(
      await executeCommand("verify.resolve-memo", { run: "wf-res", plan: "plan-sync", memo: memoId, disposition: "fixed-and-reverified", recoveryAttempt: cp2AttemptId, harness: f.harness }, ctx),
      "verify.recovery-invalid",
    );

    const cp1Pass = await executeCommand("verify.record", { run: "wf-res", plan: "plan-sync", cp: "CP1", cpSha: "sha-3", verdict: "on-track", report: f.recoveryReportFile, harness: f.harness }, ctx);
    const cp1AttemptId = (dataOf(cp1Pass).attempt as { attempt_id: string }).attempt_id;

    const resolved = await executeCommand("verify.resolve-memo", { run: "wf-res", plan: "plan-sync", memo: memoId, disposition: "fixed-and-reverified", harness: f.harness }, ctx);
    expect(resolved.status).toBe("ok");
    expect(dataOf(resolved).memo).toMatchObject({ status: "resolved", recovery_attempt_id: cp1AttemptId });
  });

  test("verify.status reports open memos, missing checkpoints, warnings, and next hints", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    await executeCommand("verify.init", { run: "wf-stat", plan: "plan-sync", planFile: f.syncPlan, harness: f.harness }, ctx);
    await executeCommand("verify.record", { run: "wf-stat", plan: "plan-sync", cp: "CP1", cpSha: "sha-1", verdict: "impl-drift", report: f.reportFile, harness: f.harness }, ctx);

    const statusRes = await executeCommand("verify.status", { run: "wf-stat", plan: "plan-sync", harness: f.harness }, ctx);
    expect(statusRes.status).toBe("ok");
    const statusData = dataOf(statusRes);
    expect(statusData).toMatchObject({ exists: true, open_memos: ["memo-001"] });
    expect(statusData.gate).toMatchObject({ ok: false, missing_checkpoints: ["CP1", "CP2"] });
    expect((statusData.warnings as string[]).length).toBeGreaterThan(0);
    expect((statusData.next as string[][]).length).toBeGreaterThan(0);
  });

  test("separates unresolved harness root from manifest-not-found recovery", async () => {
    const f = fixture();
    const res = await executeCommand("verify.status", { run: "wf-no-harness" }, invocation(f.root, null));
    const recovery = expectRefusal(res, "verify.harness-unresolved", ["--harness <dir>", "mstar harness paths"]);
    expect(recovery).not.toContain("mstar verify init");
  });

  test.each([
    ["verify.record invalid verdict", "verify.record", { run: "wf-bad", cp: "CP1", verdict: "looks-fine" }],
    ["verify.init relative planFile", "verify.init", { run: "wf-bad", plan: "plan-sync", planFile: "relative/plan.md" }],
    ["verify.init relative prototypeFile", "verify.init", { run: "wf-proto-bad", goal: "Bad.", prototypeFile: "relative/prototype.html" }],
    ["verify.packet blank prototypeRevision", "verify.packet", { run: "wf-proto-bad", cp: "CP1", observationText: "obs", prototypeRevision: "   " }],
    ["verify.init invalid baseStatus", "verify.init", { run: "wf-vis-cli", baseStatus: "bogus" }],
    ["verify.init invalid lang", "verify.init", { run: "wf-bad-lang", lang: "fr" }],
  ])("rejects %s with usage exit code 2", async (_label, command, input) => {
    const f = fixture();
    const res = await executeCommand(command, { ...input, harness: f.harness }, invocation(f.root));
    expect(res.status).toBe("usage");
    expect(res.code).toBe("command.invalid-input");
    expect(res.exitCode).toBe(2);
  });

  test("exposes CLI option contracts and non-seat classification across verify verbs", () => {
    expect(foldedFamilyToolName("verify")).toBe("mstar_verify");
    for (const verb of ["init", "packet", "record", "status"]) {
      expect(isCoordinatorSeatCommand(`verify.${verb}`)).toBe(false);
    }
    for (const verb of ["init", "packet", "record", "resolve-memo", "status"]) {
      expect(verifyFlags(verb)).toContain("--plan <id>");
    }
    expect(isCoordinatorSeatCommand("verify.resolve-memo")).toBe(true);
    for (const verb of ["init", "packet", "record"]) {
      const flags = verifyFlags(verb);
      expect(flags).toContain("--prototype-revision <rev>");
      expect(flags).toContain("--prototype-file <abs-path>");
      expect(flags).toContain("--base-status <captured|feature-absent|not-applicable>");
      expect(flags).toContain("--base-reason <text>");
    }
    for (const verb of ["init", "packet", "record", "resolve-memo"]) {
      expect(verifyFlags(verb)).toContain("--lang <auto|zh|en>");
    }
    expect(verifyFlags("status")).not.toContain("--lang <auto|zh|en>");
    expect(verifyFlags("lock-tests")).toContain("--paths <p1,p2,...>");
    expect(verifyDef("lock-tests")?.cli.options.some((opt) => opt.flags === "--path <path>" && opt.variadic === true)).toBe(true);
    expect(verifyDef("unlock-tests")?.cli.options.some((opt) => opt.flags === "--path <path>" && opt.variadic === true)).toBe(true);
    const verdictOption = verifyDef("record")?.cli.options.find((option) => option.key === "verdict");
    expect(verdictOption?.flags).toContain("prototype-drift");
    expect(verdictOption?.help).toContain("prototype-drift");
    expect(verifyDef("journey")?.effects).toContain("process");
  });

  test("supports standalone prototype anchor flags, blind pointer packets, lazy ad-hoc defaults, and status surfacing", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const goalFile = writeText(path.join(f.root, "goal-proto.md"), "Match the standalone prototype layout and actions.\n");
    const sentinel = "RAW_PROTOTYPE_SENTINEL_DO_NOT_INLINE";
    const prototypeFile = writeText(path.join(f.root, "prototype.html"), `<!doctype html><html><body><div>${sentinel}</div></body></html>\n`);

    const initRes = await executeCommand("verify.init", { run: "wf-proto-standalone", goalFile, prototypeFile, prototypeRevision: "proto-rev-1", harness: f.harness }, ctx);
    expect(initRes.status).toBe("ok");
    expect(dataOf(initRes).manifest).toMatchObject({ plan_id: "ad-hoc", verification_cadence: "ad-hoc", prototype_revision: "proto-rev-1", prototype_file: prototypeFile });

    const packetRes = await executeCommand("verify.packet", { run: "wf-proto-standalone", cp: "CP1", observationText: "rendered header and action buttons", harness: f.harness }, ctx);
    expect(packetRes.status).toBe("ok");
    expect(dataOf(packetRes)).toMatchObject({ prototype_revision: "proto-rev-1", prototype_file: prototypeFile });
    const packetBody = readFileSync(String(dataOf(packetRes).packet_path), "utf8");
    expect(packetBody).toContain("## Prototype Baseline");
    expect(packetBody).toContain("- prototype_revision: proto-rev-1");
    expect(packetBody).toContain(`- prototype_file: ${prototypeFile}`);
    expect(packetBody).not.toContain(sentinel);

    expect((await executeCommand("verify.record", { run: "wf-proto-standalone", cp: "CP1", verdict: "on-track", summary: "matches prototype baseline", harness: f.harness }, ctx)).status).toBe("ok");
    expect(dataOf(await executeCommand("verify.status", { run: "wf-proto-standalone", harness: f.harness }, ctx))).toMatchObject({ prototype_revision: "proto-rev-1", prototype_file: prototypeFile });

    const lazyPacket = await executeCommand("verify.packet", { run: "wf-proto-lazy-pkt", cp: "CP1", observationText: "lazy packet observation", goal: "Lazy packet with prototype pointer.", prototypeFile, harness: f.harness }, ctx);
    expect(lazyPacket.status).toBe("ok");
    expect(dataOf(lazyPacket)).toMatchObject({ prototype_revision: "ad-hoc", prototype_file: prototypeFile });
    const lazyBody = readFileSync(String(dataOf(lazyPacket).packet_path), "utf8");
    expect(lazyBody).toContain("- prototype_revision: ad-hoc");
    expect(lazyBody).not.toContain(sentinel);

    expect((await executeCommand("verify.record", { run: "wf-proto-lazy-rec", cp: "CP1", verdict: "on-track", summary: "lazy record with prototype pointer", goal: "Lazy record with prototype pointer.", prototypeFile, harness: f.harness }, ctx)).status).toBe("ok");
    expect(dataOf(await executeCommand("verify.status", { run: "wf-proto-lazy-rec", harness: f.harness }, ctx))).toMatchObject({ prototype_revision: "ad-hoc", prototype_file: prototypeFile });
  });

  test("validates prototype anchor inputs and refuses plan prototype_revision conflicts with recovery", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const missingFile = await executeCommand("verify.record", { run: "wf-proto-bad", cp: "CP1", verdict: "on-track", prototypeFile: path.join(f.root, "does-not-exist.html"), harness: f.harness }, ctx);
    expectRefusal(missingFile, "verify.invalid-input");

    const conflict = await executeCommand("verify.init", { run: "wf-proto-conflict", plan: "plan-sync", planFile: f.syncPlan, prototypeRevision: "proto-wrong", harness: f.harness }, ctx);
    const recovery = expectRefusal(conflict, "verify.manifest-conflict", [
      "rerun the same command",
      "matching flags",
      "mstar verify status --run wf-proto-conflict",
      "--prototype-revision",
    ]);
    expect(recovery).not.toContain("rerun mstar verify init");
    expect(detailsOf(conflict)).toMatchObject({ plan_prototype_revision: "proto-1", requested_prototype_revision: "proto-wrong" });
  });

  test("verify.record accepts prototype-drift for standalone prototype pre-check without forcing impl-drift", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const prototypeFile = writeText(path.join(f.root, "precheck-prototype.html"), "<main>precheck draft</main>\n");
    const record = await executeCommand("verify.record", {
      run: "wf-proto-drift",
      cp: "proto-1",
      cpSha: "sha-precheck-1",
      verdict: "prototype-drift",
      goal: "Pre-implementation prototype covers core states.",
      prototypeFile,
      summary: "Missing empty state in prototype draft.",
      harness: f.harness,
    }, ctx);
    expect(record.status).toBe("ok");
    const data = dataOf(record) as { attempt: { verdict: string }; memo: { memo_id: string; verdict: string; status: string } | null; digest_path: string };
    expect(data.attempt.verdict).toBe("prototype-drift");
    expect(data.memo).toMatchObject({ verdict: "prototype-drift", status: "open" });
    expect(readFileSync(data.digest_path, "utf8")).toContain("prototype-drift");
    expect(dataOf(await executeCommand("verify.status", { run: "wf-proto-drift", harness: f.harness }, ctx)).open_memos).toEqual([data.memo!.memo_id]);
  });

  test("forwards --plan across all verify verbs for multi-plan isolation", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const initA = await executeCommand("verify.init", { run: "iter-x", plan: "plan-a", planFile: f.syncPlan, harness: f.harness }, ctx);
    const initB = await executeCommand("verify.init", { run: "iter-x", plan: "plan-b", planFile: f.syncPlan, harness: f.harness }, ctx);
    expect(initA.status).toBe("ok");
    expect(initB.status).toBe("ok");
    expect(dataOf(initA).manifest_path).not.toBe(dataOf(initB).manifest_path);

    const pktA = await executeCommand("verify.packet", { run: "iter-x", plan: "plan-a", cp: "CP1", observation: f.obsFile, harness: f.harness }, ctx);
    expect(String(dataOf(pktA).packet_path)).toContain(path.join("iter-x", "plan-a", "packets"));

    const driftA = await executeCommand("verify.record", { run: "iter-x", plan: "plan-a", cp: "CP1", verdict: "impl-drift", packet: String(dataOf(pktA).packet_path), counterexample: "Plan A only", harness: f.harness }, ctx);
    const memoA = (dataOf(driftA).memo as { memo_id: string }).memo_id;
    expect(dataOf(await executeCommand("verify.status", { run: "iter-x", plan: "plan-a", harness: f.harness }, ctx)).open_memos).toEqual([memoA]);
    expect(dataOf(await executeCommand("verify.status", { run: "iter-x", plan: "plan-b", harness: f.harness }, ctx)).open_memos).toEqual([]);

    expect((await executeCommand("verify.resolve-memo", { run: "iter-x", plan: "plan-a", memo: memoA, disposition: "plan-reopened", reason: "Isolated waive", harness: f.harness }, ctx)).status).toBe("ok");
    expect(dataOf(await executeCommand("verify.status", { run: "iter-x", plan: "plan-a", harness: f.harness }, ctx)).open_memos).toEqual([]);
  });

  test("verify.record accepts whitespace-padded absolute --packet paths matching engine trim", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const pkt = await executeCommand("verify.packet", { run: "wf-pad", cp: "CP1", observation: f.obsFile, harness: f.harness }, ctx);
    const packetPath = String(dataOf(pkt).packet_path);

    const rec = await executeCommand("verify.record", { run: "wf-pad", cp: "CP1", verdict: "on-track", packet: `  ${packetPath}  `, harness: f.harness }, ctx);
    expect(rec.status).toBe("ok");
    expect((dataOf(rec).attempt as { packet_path: string | null }).packet_path).toBe(realpathSync(packetPath));
    expect((await executeCommand("verify.packet", { run: "wf-pad", cp: "CP2", observation: `  ${f.obsFile}  `, harness: f.harness }, ctx)).status).toBe("ok");
    expect((await executeCommand("verify.status", { run: "wf-pad", planFile: `  ${f.syncPlan}  `, harness: f.harness }, ctx)).status).toBe("ok");
  });

  test("verify refusal recoveries name --plan <plan-id> where accepted and <run-id>/<plan-id> on manifest-not-found", async () => {
    const f = fixture();
    const ctx = invocation(f.root);

    expectRefusal(
      await executeCommand("verify.resolve-memo", { run: "wf-missing", plan: "plan-a", memo: "memo-001", disposition: "owner-waived", reason: "none", harness: f.harness }, ctx),
      "verify.manifest-not-found",
      ["--plan <plan-id>", "<run-id>/<plan-id>"],
    );

    await executeCommand("verify.init", { run: "wf-rec-msg", plan: "plan-sync", planFile: f.syncPlan, harness: f.harness }, ctx);
    expectRefusal(await executeCommand("verify.init", { run: "wf-rec-msg", plan: "plan-sync", prototypeRevision: "p9", harness: f.harness }, ctx), "verify.manifest-conflict", ["--plan plan-sync"]);
    expectRefusal(await executeCommand("verify.packet", { run: "wf-rec-msg", plan: "plan-sync", cp: "CP1", observation: f.contaminatedObs, harness: f.harness }, ctx), "verify.packet-contaminated", ["--plan plan-sync"]);

    const first = await executeCommand("verify.record", { run: "wf-rec-msg", plan: "plan-sync", cp: "CP1", verdict: "impl-drift", attemptId: "att-1", summary: "drift", harness: f.harness }, ctx);
    const memoId = String((dataOf(first).memo as { memo_id: string }).memo_id);
    expectRefusal(await executeCommand("verify.record", { run: "wf-rec-msg", plan: "plan-sync", cp: "CP1", verdict: "on-track", attemptId: "att-1", harness: f.harness }, ctx), "verify.attempt-duplicate", ["--plan plan-sync"]);
    expectRefusal(await executeCommand("verify.resolve-memo", { run: "wf-rec-msg", plan: "plan-sync", memo: "memo-does-not-exist", disposition: "owner-waived", reason: "none", harness: f.harness }, ctx), "verify.memo-not-found", ["--plan <plan-id>"]);
    expectRefusal(await executeCommand("verify.resolve-memo", { run: "wf-rec-msg", plan: "plan-sync", memo: memoId, disposition: "fixed-and-reverified", recoveryAttempt: "att-missing", harness: f.harness }, ctx), "verify.recovery-invalid", ["--plan plan-sync"]);

    expect((await executeCommand("verify.resolve-memo", { run: "wf-rec-msg", plan: "plan-sync", memo: memoId, disposition: "plan-reopened", reason: "accepted", harness: f.harness }, ctx)).status).toBe("ok");
    expectRefusal(await executeCommand("verify.resolve-memo", { run: "wf-rec-msg", plan: "plan-sync", memo: memoId, disposition: "owner-waived", reason: "again", harness: f.harness }, ctx), "verify.memo-already-resolved", ["--plan <plan-id>"]);
  });

  test("enforces pure-SDD and verify.base-missing contracts through verify command envelopes (AC-1, AC-2, AC-3)", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const sddObs = writeText(path.join(f.harness, "sdd", "plan-a", "obs.txt"), "clean\n");
    const sddRefused = await executeCommand("verify.packet", { run: "wf-sdd-cli", cp: "CP1", observation: sddObs, harness: f.harness }, ctx);
    expectRefusal(sddRefused, "verify.invalid-input");
    expect(String((sddRefused as { message?: string }).message ?? "")).toContain(path.join(f.harness, "evidence", "wf-sdd-cli"));

    const visualPlan = writeText(path.join(f.root, "visual-plan.md"), SYNC_PLAN.replace("verification_surface: cli", "verification_surface: visual"));
    await executeCommand("verify.init", { run: "wf-vis-cli", plan: "p-vis", planFile: visualPlan, harness: f.harness }, ctx);

    expectRefusal(
      await executeCommand("verify.packet", { run: "wf-vis-cli", plan: "p-vis", cp: "CP1", observation: f.obsFile, harness: f.harness }, ctx),
      "verify.base-missing",
      ["--base-observation <abs-path> --cp-observation <abs-path>", '--base-status feature-absent --base-reason "<proof>"'],
    );

    const blankReason = await executeCommand("verify.packet", { run: "wf-vis-cli", plan: "p-vis", cp: "CP1", observation: f.obsFile, baseStatus: "feature-absent", baseReason: "   ", harness: f.harness }, ctx);
    expectRefusal(blankReason, "verify.invalid-input");
    expect(String((blankReason as { message?: string }).message ?? "")).toContain('--base-reason "<proof>"');

    writePng(path.join(f.harness, "evidence", "wf-vis-cli", "p-vis", "cp-1", "att-001", "captures", "cp.png"));
    expect((await executeCommand("verify.packet", { run: "wf-vis-cli", plan: "p-vis", cp: "CP1", observation: f.obsFile, baseStatus: "feature-absent", baseReason: "Brand new panel absent at base", harness: f.harness }, ctx)).status).toBe("ok");
    expect(dataOf(await executeCommand("verify.status", { run: "wf-vis-cli", plan: "p-vis", harness: f.harness }, ctx))).toMatchObject({
      base_status: "feature-absent",
      base_reason: "Brand new panel absent at base",
      paired_attempts_count: 0,
    });
  });

  test("forwards --lang zh/en to templates and surfaces language.invalid-value on bad MSTAR_PROCESS_LANG", async () => {
    const f = fixture();
    const ctx = invocation(f.root);

    const initZh = await executeCommand("verify.init", { run: "wf-cli-zh", plan: "plan-sync", planFile: f.syncPlan, lang: "zh", harness: f.harness }, ctx);
    expect(readFileSync(String(dataOf(initZh).digest_path), "utf8")).toContain("# 验证摘要：wf-cli-zh");
    expect((await executeCommand("verify.packet", { run: "wf-cli-zh", plan: "plan-sync", cp: "CP1", observation: f.obsFile, lang: "zh", harness: f.harness }, ctx)).status).toBe("ok");

    const recZh = await executeCommand("verify.record", { run: "wf-cli-zh", plan: "plan-sync", cp: "CP1", verdict: "impl-drift", baseObservation: f.baseObsFile, cpObservation: f.cpObsFile, lang: "zh", harness: f.harness }, ctx);
    const recData = dataOf(recZh);
    expect(readFileSync(String(recData.diff_index_path), "utf8")).toContain("# 验证差异索引：wf-cli-zh");
    const memoPath = String((recData.memo as { memo_path: string }).memo_path);
    const memoContent = readFileSync(memoPath, "utf8");
    expect(memoContent).toContain("# 纠偏备忘录 memo-001");
    expect(memoContent).toMatch(/^##\s+Finding\s*$/m);

    expect((await executeCommand("verify.resolve-memo", { run: "wf-cli-zh", plan: "plan-sync", memo: "memo-001", disposition: "plan-reopened", reason: "accepted for test", lang: "zh", harness: f.harness }, ctx)).status).toBe("ok");
    expect(readFileSync(memoPath, "utf8")).toContain("## 处置结果");

    const initEn = await executeCommand("verify.init", { run: "wf-cli-en", plan: "plan-sync", planFile: f.syncPlan, lang: "en", harness: f.harness }, ctx);
    expect(readFileSync(String(dataOf(initEn).digest_path), "utf8")).toContain("# Verification Digest: wf-cli-en");

    process.env.MSTAR_PROCESS_LANG = "fr";
    const badEnv = await executeCommand("verify.init", { run: "wf-bad-env-lang", plan: "plan-sync", planFile: f.syncPlan, lang: "en", harness: f.harness }, ctx);
    const recovery = expectRefusal(badEnv, "language.invalid-value", ["mstar harness config", "MSTAR_PROCESS_LANG"]);
    expect(recovery).not.toContain("mstar verify status");
  });

  test("verify.lock-tests locks repo-contained paths, supports repeatable --path, and refuses traversal", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    for (const file of ["a.test.ts", "b.test.ts", "c.test.ts"]) writeText(path.join(f.root, file), "export {};\n");

    const locked = await executeCommand("verify.lock-tests", { paths: "a.test.ts, b.test.ts", path: ["c.test.ts"], reason: "locked acceptance contract for plan P-001", harness: f.harness }, ctx);
    expect(locked.status).toBe("ok");
    expect(dataOf(locked)).toMatchObject({
      added: ["a.test.ts", "b.test.ts", "c.test.ts"],
      manifest: { paths: ["a.test.ts", "b.test.ts", "c.test.ts"], reason: "locked acceptance contract for plan P-001" },
    });

    expectRefusal(await executeCommand("verify.lock-tests", { paths: "../outside.test.ts", harness: f.harness }, ctx), "verify.invalid-input", ["mstar verify lock-tests"]);
    expect((await executeCommand("verify.lock-tests", { path: [""], harness: f.harness }, ctx)).code).toBe("command.invalid-input");
  });

  test("verify.unlock-tests requires --reason, unlocks matching paths or --all, and records audit entries", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    await executeCommand("verify.lock-tests", { paths: "a.test.ts,b.test.ts", reason: "lock for plan P-001", harness: f.harness }, ctx);

    expectRefusal(await executeCommand("verify.unlock-tests", { paths: "a.test.ts", harness: f.harness }, ctx), "verify.invalid-input", ['mstar verify unlock-tests --paths <path> --reason "<why>"']);

    const partial = await executeCommand("verify.unlock-tests", { paths: "a.test.ts", reason: "contract expanded per revised G1", actor: "pm", harness: f.harness }, ctx);
    expect(partial.status).toBe("ok");
    const partialData = dataOf(partial) as { unlocked: string[]; manifest: { paths: string[]; unlocked_records: Array<Record<string, string>> } };
    expect(partialData.unlocked).toEqual(["a.test.ts"]);
    expect(partialData.manifest.paths).toEqual(["b.test.ts"]);
    expect(partialData.manifest.unlocked_records).toHaveLength(1);
    expect(partialData.manifest.unlocked_records[0]).toMatchObject({ path: "a.test.ts", reason: "contract expanded per revised G1", actor: "pm" });

    const all = await executeCommand("verify.unlock-tests", { all: true, reason: "plan P-001 completed", actor: "pm", harness: f.harness }, ctx);
    expect(all.status).toBe("ok");
    const allData = dataOf(all) as { unlocked: string[]; manifest: { paths: string[]; unlocked_records: unknown[] } };
    expect(allData.unlocked).toEqual(["b.test.ts"]);
    expect(allData.manifest.paths).toEqual([]);
    expect(allData.manifest.unlocked_records).toHaveLength(2);

    await executeCommand("verify.lock-tests", { path: ["c.test.ts", "d.test.ts"], reason: "lock repeatable", harness: f.harness }, ctx);
    const repeatable = await executeCommand("verify.unlock-tests", { paths: "c.test.ts", path: ["d.test.ts"], reason: "unlock repeatable", actor: "pm", harness: f.harness }, ctx);
    expect(repeatable.status).toBe("ok");
    expect((dataOf(repeatable) as { unlocked: string[] }).unlocked).toEqual(["c.test.ts", "d.test.ts"]);
    expect((await executeCommand("verify.unlock-tests", { actor: "", harness: f.harness }, ctx)).code).toBe("command.invalid-input");
  });

  test("verify.record stores --ability-to-fail and renders it in digest.md", async () => {
    const f = fixture();
    const rec = await executeCommand("verify.record", { run: "wf-atf", cp: "CP1", verdict: "on-track", summary: "checked flow", abilityToFail: "fails when HTTP status deviates from 200", harness: f.harness }, invocation(f.root));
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
    expect((await executeCommand("verify.bootstrap", { projectDir: "relative/path", harness: f.harness }, ctx)).code).toBe("command.invalid-input");
    expectRefusal(await executeCommand("verify.bootstrap", { projectDir: f.root, app: "../escape", harness: f.harness }, ctx), "verify.invalid-input");

    const first = await executeCommand("verify.bootstrap", { projectDir: f.root, app: "SampleApp", harness: f.harness }, ctx);
    expect(first.status).toBe("ok");
    const firstData = dataOf(first) as { app: string; skill_name: string; created: string[]; target_dir: string };
    expect(firstData).toMatchObject({ app: "sampleapp", skill_name: "verify-sampleapp" });
    expect(firstData.created).toHaveLength(2);

    const skillPath = path.join(firstData.target_dir, "SKILL.md");
    writeText(skillPath, "keep-me\n");

    const second = await executeCommand("verify.bootstrap", { projectDir: f.root, app: "sampleapp", harness: f.harness }, ctx);
    const secondData = dataOf(second) as { created: string[]; conflicts: string[]; warnings: string[] };
    expect(secondData.created).toEqual([]);
    expect(secondData.conflicts).toContain(skillPath);
    expect(secondData.warnings.some((w) => w.includes("--force"))).toBe(true);
    expect(readFileSync(skillPath, "utf8")).toBe("keep-me\n");

    const forced = await executeCommand("verify.bootstrap", { projectDir: f.root, app: "sampleapp", force: true, harness: f.harness }, ctx);
    expect((dataOf(forced) as { created: string[] }).created).toHaveLength(2);
    expect(readFileSync(skillPath, "utf8")).toContain("sync_commit:");
  });

  test("verify.doctor reports missing and scaffolded verify-<app> state", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const missing = await executeCommand("verify.doctor", { projectDir: f.root, app: "doctorapp", harness: f.harness }, ctx);
    const recovery = expectRefusal(missing, "verify.doctor-failed", ["mstar verify bootstrap", "--project-dir"]);
    expect(recovery).toContain("--advisory");
    const missingDetails = detailsOf(missing) as { ok: boolean; warnings: string[] };
    expect(missingDetails.ok).toBe(false);
    expect(Array.isArray(missingDetails.warnings)).toBe(true);
    expect(missing.next?.[0]).toContain("bootstrap");

    expectRefusal(await executeCommand("verify.doctor", { projectDir: f.root, app: "../escape", harness: f.harness }, ctx), "verify.invalid-input");

    await executeCommand("verify.bootstrap", { projectDir: f.root, app: "doctorapp", harness: f.harness }, ctx);
    const advisory = await executeCommand("verify.doctor", { projectDir: f.root, harness: f.harness, advisory: true }, ctx);
    expect(advisory.status).toBe("ok");
    const foundData = dataOf(advisory) as { app: string; checks: Array<{ id: string; ok: boolean }> };
    expect(foundData.app).toBe("doctorapp");
    expect(foundData.checks.find((c) => c.id === "skill-md")?.ok).toBe(true);
    expect(foundData.checks.find((c) => c.id === "isolation-cues")?.ok).toBe(true);
  });

  test("verify.journey runs hermetic commands, refuses unit-only probes, records ability-to-fail, and emits memos on failure", async () => {
    const f = fixture();
    const spawnCalls: Array<{ argv: readonly string[]; cwd: string; env: Readonly<Record<string, string>>; processGroup?: boolean; maxTailBytes?: number }> = [];
    const ctx = invocation(f.root, null, async (req) => {
      spawnCalls.push({ argv: req.argv, cwd: req.cwd, env: req.env, processGroup: req.processGroup, maxTailBytes: req.maxTailBytes });
      return spawnProcess(req);
    });

    const sddDir = path.join(f.harness, "sdd", "bad");
    mkdirSync(sddDir, { recursive: true });
    expect((await executeCommand("verify.journey", { run: "wf-j-cmd", scenario: "", harness: f.harness }, ctx)).code).toBe("command.invalid-input");
    for (const bad of [
      { run: "../escape", scenario: "S1", command: "echo ok" },
      { run: "wf-j-cmd", scenario: "S1", command: "bun test packages/engine/src/unit.test.ts" },
      { run: "wf-j-cmd", scenario: "S1", command: "echo ok", evidenceDir: sddDir },
    ]) {
      expectRefusal(await executeCommand("verify.journey", { ...bad, harness: f.harness }, ctx), "verify.invalid-input");
    }
    expect(spawnCalls).toHaveLength(0);

    const savedGitDir = process.env.GIT_DIR;
    process.env.GIT_DIR = "/tmp/should-be-stripped";
    try {
      const passed = await executeCommand("verify.journey", {
        run: "wf-j-cmd",
        scenario: "S1",
        command: 'test "$MSTAR_HERMETIC" = "1" && test -z "${GIT_DIR:-}" && echo ok',
        abilityToFail: "fails when MSTAR_HERMETIC is unset",
        harness: f.harness,
      }, ctx);
      expect(passed.status).toBe("ok");
      expect(dataOf(passed)).toMatchObject({ outcome: "passed", exit_code: 0, ability_to_fail: "fails when MSTAR_HERMETIC is unset", memo: null });
      expect(spawnCalls).toHaveLength(1);
      expect(spawnCalls[0]).toMatchObject({
        argv: ["sh", "-c", 'test "$MSTAR_HERMETIC" = "1" && test -z "${GIT_DIR:-}" && echo ok'],
        cwd: f.root,
        processGroup: true,
        maxTailBytes: JOURNEY_STREAM_TAIL_BYTES,
      });
      expect(spawnCalls[0]?.env.MSTAR_HERMETIC).toBe("1");
      expect(spawnCalls[0]?.env.GIT_DIR).toBeUndefined();
    } finally {
      if (savedGitDir === undefined) delete process.env.GIT_DIR;
      else process.env.GIT_DIR = savedGitDir;
    }

    const failed = await executeCommand("verify.journey", { run: "wf-j-cmd", scenario: "S2", command: "echo broken >&2 && exit 2", abilityToFail: "exits 2 on regression", harness: f.harness }, ctx);
    const failedData = dataOf(failed) as { outcome: string; exit_code: number; memo: { memo_id: string } | null; digest_path: string };
    expect(failedData).toMatchObject({ outcome: "failed", exit_code: 2 });
    expect(failedData.memo).not.toBeNull();
    expect(readFileSync(failedData.digest_path, "utf8")).toContain("exits 2 on regression");

    const contradicted = await executeCommand("verify.journey", { run: "wf-j-cmd", scenario: "S3", command: "echo fail >&2 && exit 4", outcome: "passed", harness: f.harness }, ctx);
    expectRefusal(contradicted, "verify.invalid-input");
    expect(String((contradicted as { message?: string }).message ?? "")).toContain("--outcome passed");
  });

  test("verify.journey routes through shared spawnProcess with process-group termination and bounded tail", async () => {
    const f = fixture();
    const capturedOptions: Array<{ processGroup?: boolean; maxTailBytes?: number }> = [];
    const fakeCtx = invocation(f.root, null, async (req) => {
      capturedOptions.push({ processGroup: req.processGroup, maxTailBytes: req.maxTailBytes });
      return { exitCode: 0, signal: null, stdout: "ok", stderr: "" };
    });
    expect((await executeCommand("verify.journey", { run: "wf-j-opts", scenario: "S1", command: "echo ok", harness: f.harness }, fakeCtx)).status).toBe("ok");
    expect(capturedOptions).toEqual([{ processGroup: true, maxTailBytes: JOURNEY_STREAM_TAIL_BYTES }]);

    const abortPidFile = path.join(f.root, "journey-grandchild-abort.pid");
    const controller = new AbortController();
    const abortCommand = executeCommand("verify.journey", {
      run: "wf-j-abort",
      scenario: "S1",
      command: `(sleep 60) & printf '%s\\n' "$!" > "${abortPidFile}.tmp" && mv "${abortPidFile}.tmp" "${abortPidFile}"; wait`,
      harness: f.harness,
    }, { ...invocation(f.root, null, spawnProcess), signal: controller.signal });
    let abortPid = 0;
    let abortStarted = 0;
    try {
      abortPid = await waitForPidFile(abortPidFile);
      abortStarted = Date.now();
      controller.abort(new Error("stop"));
      expect((await abortCommand).code).toBe("command.cancelled");
    } finally {
      if (!controller.signal.aborted) controller.abort(new Error("cleanup"));
      await abortCommand.catch(() => undefined);
    }
    expect(Date.now() - abortStarted).toBeLessThan(5000);
    expect(Number.isInteger(abortPid) && abortPid > 0).toBe(true);
    await waitForExit(abortPid);
    expect(isAlive(abortPid)).toBe(false);

    let capturedNoisyStdout = "";
    const noisyRes = await executeCommand("verify.journey", { run: "wf-j-noisy", scenario: "S1", command: NOISY_NODE_CMD, harness: f.harness }, invocation(f.root, null, async (req) => {
      const res = await spawnProcess(req);
      capturedNoisyStdout = res.stdout;
      return res;
    }));
    expect(noisyRes.status).toBe("ok");
    expect(Buffer.byteLength(capturedNoisyStdout, "utf8")).toBeLessThanOrEqual(JOURNEY_STREAM_TAIL_BYTES);
    expect(capturedNoisyStdout).toContain("TAIL_MARKER");

    const directNoisy = await spawnProcess({
      argv: ["sh", "-c", NOISY_NODE_CMD],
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
    const trapCommand = spawnProcess({
      argv: ["sh", "-c", `trap '' TERM; (sleep 60) & printf '%s\\n' "$!" > "${trapPidFile}.tmp" && mv "${trapPidFile}.tmp" "${trapPidFile}"; sleep 60`],
      cwd: f.root,
      env: { ...process.env } as Record<string, string>,
      stdinMode: "ignore",
      signal: trapController.signal,
      processGroup: true,
      maxTailBytes: 16 * 1024,
    });
    let trapPid = 0;
    try {
      trapPid = await waitForPidFile(trapPidFile);
      trapController.abort(new Error("caller abort"));
      const trapped = await trapCommand;
      expect(trapped.timeout).toBeUndefined();
    } finally {
      if (!trapController.signal.aborted) trapController.abort(new Error("cleanup"));
      await trapCommand.catch(() => undefined);
    }
    expect(Number.isInteger(trapPid) && trapPid > 0).toBe(true);
    await waitForExit(trapPid);
    expect(isAlive(trapPid)).toBe(false);
  }, { timeout: 30_000 });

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
      if (opts.signal?.aborted) throw Object.assign(new Error("spawn cancelled"), { code: "command.cancelled" });
      return { exitCode: 0, signal: null, stdout: "", stderr: "" };
    });
    const cancelledResult = await executeCommand("verify.journey", { run: "wf-abort-race", scenario: "S1", command: "echo hi", harness: f.harness }, { ...baseCtx, signal: journeyController.signal });
    expect(cancelledResult.code).toBe("command.cancelled");
  });
});
