import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { executeCommand } from "../src/index.js";
import type { CommandEnvelope, InvocationContext } from "../src/types.js";

const tempDirs: string[] = [];
let savedProcessLang: string | undefined;
let savedHome: string | undefined;

beforeEach(() => {
  savedProcessLang = process.env.MSTAR_PROCESS_LANG;
  savedHome = process.env.HOME;
  delete process.env.MSTAR_PROCESS_LANG;
  const home = mkdtempSync(path.join(os.tmpdir(), "mstar-verify-visual-home-"));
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

function invocation(cwd: string): InvocationContext {
  return {
    cwd,
    controlRoot: null,
    versions: { engine: null, cli: "test", plugin: null, host: null, platform: "test" },
    signal: new AbortController().signal,
    effects: {
      async readInput() { return ""; },
      async spawn() { throw new Error("verify verbs must not spawn a process"); },
      async startView() { throw new Error("viewer is unavailable in this test"); },
      async openBrowser() { throw new Error("browser is unavailable in this test"); },
      writeStderr() {},
    },
  };
}

function refusalCode(envelope: CommandEnvelope): string | undefined {
  return envelope.status === "refused" ? envelope.code : undefined;
}

function recoveryOf(envelope: CommandEnvelope): string {
  if (envelope.status !== "refused") return "";
  const details = envelope.details as { recovery?: unknown } | undefined;
  return typeof details?.recovery === "string" ? details.recovery : "";
}

describe("verify visual surface command contract", () => {
  test("enforces visual captures, tracked fixture and owner waiver receipts through envelopes", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "mstar-verify-visual-"));
    tempDirs.push(root);
    const harness = path.join(root, ".mstar");
    const ctx = invocation(root);
    const obs = writeText(path.join(root, "obs.txt"), "runtime output: status ok\n");
    const proto = writeText(path.join(root, "prototype.html"), "<html>prototype</html>");

    expect((await executeCommand("verify.init", { run: "wf-vis", surface: "visual", harness }, ctx)).status).toBe("ok");

    const missing = await executeCommand(
      "verify.packet",
      { run: "wf-vis", cp: "CP1", observation: obs, baseStatus: "feature-absent", baseReason: "New UI", prototypeFile: proto, prototypeRevision: "p1", harness },
      ctx,
    );
    expect(refusalCode(missing)).toBe("verify.visual-captures-missing");
    expect(recoveryOf(missing)).toContain("--surface behavioral");

    writePng(path.join(harness, "evidence", "wf-vis", "cp-1", "att-001", "captures", "cp.png"));
    writePng(path.join(harness, "evidence", "wf-vis", "prototype", "att-001", "captures", "p1.png"));

    const untrackedFixture = writeText(path.join(harness, "fixture.json"), "{}\n");
    const badFixture = await executeCommand(
      "verify.packet",
      { run: "wf-vis", cp: "CP1", observation: obs, baseStatus: "feature-absent", baseReason: "New UI", prototypeFile: proto, prototypeRevision: "p1", fixtureFile: untrackedFixture, harness },
      ctx,
    );
    expect(refusalCode(badFixture)).toBe("verify.fixture-not-tracked");

    const waiver = await executeCommand(
      "verify.packet",
      { run: "wf-vis", cp: "CP1", observation: obs, baseStatus: "feature-absent", baseReason: "New UI", prototypeFile: proto, prototypeRevision: "p1", inSlice: "waive prototype fidelity for this slice", harness },
      ctx,
    );
    expect(refusalCode(waiver)).toBe("verify.prototype-waiver-unattested");
    expect(recoveryOf(waiver)).toContain("--owner-waiver-receipt");

    const trackedFixture = writeText(path.join(root, "tracked-fixture.json"), '{"version":1}\n');
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["add", "tracked-fixture.json"], { cwd: root });
    const ok = await executeCommand(
      "verify.packet",
      { run: "wf-vis", cp: "CP1", observation: obs, baseStatus: "feature-absent", baseReason: "New UI", prototypeFile: proto, prototypeRevision: "p1", fixtureFile: trackedFixture, harness },
      ctx,
    );
    expect(ok.status).toBe("ok");
    const status = await executeCommand("verify.status", { run: "wf-vis", harness }, ctx);
    expect(status.status).toBe("ok");
  });

  test("returns verify.design-metrics-failed with recovery and supports --live-invariants on verify.packet", async () => {
    const root = mkdtempSync(path.join(os.tmpdir(), "mstar-verify-metrics-cmd-"));
    tempDirs.push(root);
    const harness = path.join(root, ".mstar");
    const ctx = invocation(root);
    const obs = writeText(path.join(root, "obs.txt"), "runtime output: status ok\n");
    const proto = writeText(path.join(root, "prototype.html"), "<html>prototype</html>");

    expect((await executeCommand("verify.init", { run: "wf-m", surface: "visual", harness }, ctx)).status).toBe("ok");
    writePng(path.join(harness, "evidence", "wf-m", "cp-1", "att-001", "captures", "cp.png"));
    writePng(path.join(harness, "evidence", "wf-m", "prototype", "att-001", "captures", "p1.png"));
    writeText(
      path.join(harness, "evidence", "wf-m", "prototype", "att-001", "design-metrics.json"),
      JSON.stringify({ controls: { inputPx: 30 }, card: { borders: ["1px", "1px", "1px", "1px"] }, overflow: { scrollWidth: 1440, innerWidth: 1440 } }),
    );
    writeText(
      path.join(harness, "evidence", "wf-m", "cp-1", "att-001", "design-metrics.json"),
      JSON.stringify({ controls: { inputPx: 36 }, card: { borders: ["1px", "1px", "1px", "1px"] }, overflow: { scrollWidth: 1440, innerWidth: 1440 } }),
    );

    const refused = await executeCommand(
      "verify.packet",
      {
        run: "wf-m",
        cp: "CP1",
        attemptId: "att-001",
        observation: obs,
        baseStatus: "feature-absent",
        baseReason: "New UI",
        prototypeFile: proto,
        prototypeRevision: "p1",
        liveInvariants: "- Keep live Actions column.",
        harness,
      },
      ctx,
    );
    expect(refused.status).toBe("refused");
    expect(refused.code).toBe("verify.design-metrics-failed");
    expect(recoveryOf(refused)).toContain("design-metrics.json");
    expect(recoveryOf(refused)).toContain("--surface visual");

    writeText(
      path.join(harness, "evidence", "wf-m", "cp-1", "att-001", "design-metrics.json"),
      JSON.stringify({ controls: { inputPx: 30 }, card: { borders: ["1px", "1px", "1px", "1px"] }, overflow: { scrollWidth: 1440, innerWidth: 1440 } }),
    );
    const passed = await executeCommand(
      "verify.packet",
      {
        run: "wf-m",
        cp: "CP1",
        attemptId: "att-001",
        observation: obs,
        baseStatus: "feature-absent",
        baseReason: "New UI",
        prototypeFile: proto,
        prototypeRevision: "p1",
        liveInvariants: "- Keep live Actions column.",
        harness,
      },
      ctx,
    );
    expect(passed.status).toBe("ok");
    const packetPath = (passed.data as { packet_path: string }).packet_path;
    const packetText = (await import("node:fs")).readFileSync(packetPath, "utf8");
    expect(packetText).toContain("## Live Feature Invariants (Preserve Over Mock Data)");
    expect(packetText).toContain("- Keep live Actions column.");

    const planWithInvariants = writeText(
      path.join(harness, "plans", "p-inv.md"),
      "---\nplan_id: p-inv\nverification_surface: behavioral\nverification_cadence: sync-checkpoint\ngoal_contract_revision: r1\n---\n\n## Goal Contract (r1)\n\n- G1: Preserve invariants.\n\n## Live Feature Invariants (Preserve Over Mock Data)\n\n- From plan section.\n\n## Verification Checkpoints\n\n- CP1: probe ok\n",
    );
    expect((await executeCommand("verify.init", { run: "wf-inv", plan: "p-inv", planFile: planWithInvariants, harness }, ctx)).status).toBe("ok");
    const mergedPkt = await executeCommand(
      "verify.packet",
      { run: "wf-inv", plan: "p-inv", cp: "CP1", observation: obs, liveInvariants: "- From CLI flag.", harness },
      ctx,
    );
    expect(mergedPkt.status).toBe("ok");
    const mergedText = (await import("node:fs")).readFileSync((mergedPkt.data as { packet_path: string }).packet_path, "utf8");
    expect(mergedText).toContain("- From plan section.");
    expect(mergedText).toContain("- From CLI flag.");
  });
});
