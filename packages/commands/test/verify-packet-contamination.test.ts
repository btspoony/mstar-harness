import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "mstar-verify-packet-home-")));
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

function fixture(): { root: string; harness: string } {
  const root = mkdtempSync(path.join(os.tmpdir(), "mstar-verify-packet-guards-"));
  tempDirs.push(root);
  return { root, harness: path.join(root, ".mstar") };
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
function messageOf(envelope: CommandEnvelope): string {
  return "message" in envelope && typeof envelope.message === "string" ? envelope.message : "";
}

function warningsOf(envelope: CommandEnvelope): string[] {
  const warnings = dataOf(envelope).warnings;
  return Array.isArray(warnings) ? warnings as string[] : [];
}

describe("verify packet contamination guards", () => {
  test("refuses inline and file observations carrying generic prior verdict or score markers", async () => {
    const cases = [
      { markerFragment: "verdict", content: "status ok\nVerdict: on-track\n" },
      { markerFragment: "verdict", content: "Verdict: impl-drift\n" },
      { markerFragment: "verdict", content: "Verdict: ship it\n" },
      { markerFragment: "verdict", content: "**Verdict**: Approve\n" },
      { markerFragment: "verdict", content: "__Verdict__: Approve\n" },
      { markerFragment: "verdict", content: "## Verdict: Approve\n" },
      { markerFragment: "prior verdict", content: "note: prior verdict was evidence-missing\n" },
      { markerFragment: "verification verdict", content: "Verification Verdict: prototype-drift\n" },
      { markerFragment: "qc verdict", content: "QC Verdict: Approve\n" },
      { markerFragment: "qc verdict", content: "qc verdict: any value\n" },
      { markerFragment: "score", content: "summary line\nscore: 5/5\n" },
      { markerFragment: "score", content: "5/5 score\n" },
      { markerFragment: "verdict", content: "5/5 verdict\n" },
      { markerFragment: "verdict", content: "5/5 on-track\n" },
    ];
    for (const [index, item] of cases.entries()) {
      const f = fixture();
      const ctx = invocation(f.root);
      const inline = await executeCommand("verify.packet", {
        workflow: `wf-verdict-inline-${index}`,
        cp: "CP1",
        observationText: item.content,
        harness: f.harness,
      }, ctx);
      expect(inline.status).toBe("refused");
      expect(inline.code).toBe("verify.packet-contaminated");
      expect(inline.exitCode).toBe(1);
      const marker = detailsOf(inline).matched_marker;
      expect(typeof marker).toBe("string");
      expect((marker as string).length).toBeGreaterThan(0);
      expect((marker as string).toLowerCase()).toContain(item.markerFragment);
      expect(messageOf(inline)).toContain(marker as string);
      expect(messageOf(inline)).toContain("mstar verify packet");
      const recovery = recoveryOf(inline);
      expect(recovery).toContain("mstar verify packet");
      expect(recovery).toContain("--observation");
      expect(recovery.toLowerCase()).toContain("verdict");

      const observationFile = writeText(path.join(f.root, `obs-${index}.txt`), item.content);
      const fromFile = await executeCommand("verify.packet", {
        workflow: `wf-verdict-file-${index}`,
        cp: "CP1",
        observation: observationFile,
        harness: f.harness,
      }, ctx);
      expect(fromFile.status).toBe("refused");
      expect(fromFile.code).toBe("verify.packet-contaminated");
      expect(detailsOf(fromFile).matched_marker).toBe(marker);
    }
  });

  test("emits a missing-test-output advisory warning while still producing the packet", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const inlineText = "Rendered header and action buttons look correct on desktop.";
    const inline = await executeCommand("verify.packet", {
      workflow: "wf-advisory-inline",
      cp: "CP1",
      observationText: inlineText,
      harness: f.harness,
    }, ctx);
    expect(inline.status).toBe("ok");
    expect(warningsOf(inline).some((warning) => warning.includes("Observation contains no test output"))).toBe(true);
    expect(readFileSync(String(dataOf(inline).packet_path), "utf8")).toContain(inlineText);

    const observationFile = writeText(path.join(f.root, "docs-check.txt"), "Checked the rendered documentation page layout.\n");
    const fromFile = await executeCommand("verify.packet", {
      workflow: "wf-advisory-file",
      cp: "CP1",
      observation: observationFile,
      harness: f.harness,
    }, ctx);
    expect(fromFile.status).toBe("ok");
    expect(warningsOf(fromFile).some((warning) => warning.includes("Observation contains no test output"))).toBe(true);
  });

  test("clean observation with command, exit code, and pass/fail counts produces the packet with no missing-test-output warning", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const cleanObservation = [
      "$ bun test packages/commands/test/sample.test.ts",
      "12 pass",
      "0 fail",
      "exit code 0",
      "",
    ].join("\n");
    const res = await executeCommand("verify.packet", {
      workflow: "wf-clean-test-output",
      cp: "CP1",
      observationText: cleanObservation,
      harness: f.harness,
    }, ctx);
    expect(res.status).toBe("ok");
    expect(warningsOf(res).some((warning) => warning.includes("Observation contains no test output"))).toBe(false);
    const packetBody = readFileSync(String(dataOf(res).packet_path), "utf8");
    expect(packetBody).toContain("12 pass");
    expect(packetBody).toContain("exit code 0");
  });

  test("bare fraction or date lines are not refused as score or verdict markers", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const res = await executeCommand("verify.packet", {
      workflow: "wf-bare-fractions",
      cp: "CP1",
      observationText: [
        "$ bun test packages/commands/test/sample.test.ts",
        "12 pass",
        "0 fail",
        "exit code 0",
        "2020/2021",
        "12/27",
        "3/4",
      ].join("\n"),
      harness: f.harness,
    }, ctx);
    expect(res.status).toBe("ok");
    expect(warningsOf(res).some((warning) => warning.includes("Observation contains no test output"))).toBe(false);
  });

  test("bare exit code or shell command lines still emit the missing-test-output advisory", async () => {
    for (const [index, observationText] of [
      "exit code 0\n",
      "$ ls\ncommand: ls\nexit code 0\n",
      "command: echo ok\n",
    ].entries()) {
      const f = fixture();
      const ctx = invocation(f.root);
      const res = await executeCommand("verify.packet", {
        workflow: `wf-bare-exec-${index}`,
        cp: "CP1",
        observationText,
        harness: f.harness,
      }, ctx);
      expect(res.status).toBe("ok");
      expect(warningsOf(res).some((warning) => warning.includes("Observation contains no test output"))).toBe(true);
    }
  });

  test("pass/fail counts or a test-runner command alone suppress the missing-test-output advisory", async () => {
    for (const [index, observationText] of [
      "12 pass\n0 fail\n",
      "3 passed, 1 failed\n",
      "bun test\n",
      "pytest -q\n",
      "npm test\n",
      "go test ./...\n",
      "vitest run\n",
      "jest\n",
      "mocha\n",
      "cargo test\n",
    ].entries()) {
      const f = fixture();
      const ctx = invocation(f.root);
      const res = await executeCommand("verify.packet", {
        workflow: `wf-test-evidence-${index}`,
        cp: "CP1",
        observationText,
        harness: f.harness,
      }, ctx);
      expect(res.status).toBe("ok");
      expect(warningsOf(res).some((warning) => warning.includes("Observation contains no test output"))).toBe(false);
    }
  });

  test("paired documentation observations produce the packet with exactly one missing-test-output warning", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const baseObs = writeText(path.join(f.root, "base-doc.txt"), "Baseline documentation layout notes.\n");
    const cpObs = writeText(path.join(f.root, "cp-doc.txt"), "Checkpoint documentation layout notes.\n");
    const res = await executeCommand("verify.packet", {
      workflow: "wf-paired-doc",
      cp: "CP1",
      baseObservation: baseObs,
      cpObservation: cpObs,
      harness: f.harness,
    }, ctx);
    expect(res.status).toBe("ok");
    expect(warningsOf(res).filter((warning) => warning.includes("Observation contains no test output"))).toHaveLength(1);
    const packetBody = readFileSync(String(dataOf(res).packet_path), "utf8");
    expect(packetBody).toContain("### Base Observation Bundle");
    expect(packetBody).toContain("### CP Observation Bundle");
  });

  test("verify.record contamination recovery stays prior wording while verify.packet uses packet-only guidance", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const rawDiff = writeText(path.join(f.root, "raw-diff.txt"), "diff --git a/x b/x\n");
    const docObs = writeText(path.join(f.root, "doc.txt"), "documentation notes\n");
    const recordRes = await executeCommand("verify.record", {
      workflow: "wf-record-recovery",
      cp: "CP1",
      verdict: "on-track",
      baseObservation: docObs,
      cpObservation: rawDiff,
      harness: f.harness,
    }, ctx);
    expect(recordRes.status).toBe("refused");
    expect(recordRes.code).toBe("verify.packet-contaminated");
    expect(recoveryOf(recordRes)).toContain("Capture a clean observation without source files");
    expect(recoveryOf(recordRes)).not.toContain("prior verdict/score");

    const packetRes = await executeCommand("verify.packet", {
      workflow: "wf-packet-recovery",
      cp: "CP1",
      observationText: "Verdict: on-track\n",
      harness: f.harness,
    }, ctx);
    expect(packetRes.status).toBe("refused");
    expect(packetRes.code).toBe("verify.packet-contaminated");
    expect(recoveryOf(packetRes)).toContain("Remove prior verdict/score lines");
  });

  test("verify.record keeps prior observation behavior without packet-only guards", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const docObs = writeText(path.join(f.root, "doc-obs.txt"), "Documentation checkpoint notes.\n");
    const verdictObs = writeText(path.join(f.root, "verdict-obs.txt"), "Verdict: on-track\n**Verdict**: Approve\nscore: 5/5\n");
    const res = await executeCommand("verify.record", {
      workflow: "wf-record-prior",
      cp: "CP1",
      verdict: "on-track",
      baseObservation: docObs,
      cpObservation: verdictObs,
      harness: f.harness,
    }, ctx);
    expect(res.status).toBe("ok");
    expect(warningsOf(res).some((warning) => warning.includes("Observation contains no test output"))).toBe(false);

    const qcObs = writeText(path.join(f.root, "qc-obs.txt"), "QC Verdict: Approve\n");
    const qcRes = await executeCommand("verify.record", {
      workflow: "wf-record-qc-soft",
      cp: "CP1",
      verdict: "on-track",
      baseObservation: docObs,
      cpObservation: qcObs,
      harness: f.harness,
    }, ctx);
    expect(qcRes.status).toBe("ok");
    expect(warningsOf(qcRes).some((warning) => warning.includes('borderline marker "QC Verdict:"'))).toBe(true);
    expect(warningsOf(qcRes).some((warning) => warning.includes("Observation contains no test output"))).toBe(false);
  });

  test("ordinary test output containing pass and fail words is not treated as a prior verdict", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const res = await executeCommand("verify.packet", {
      workflow: "wf-ordinary-test-output",
      cp: "CP1",
      observationText: "command: bun test\n3 passed, 1 failed\nexit code 1\n",
      harness: f.harness,
    }, ctx);
    expect(res.status).toBe("ok");
    expect(warningsOf(res).some((warning) => warning.includes("Observation contains no test output"))).toBe(false);
  });

  test("ordinary prose mentioning verdict is not refused as a prior verdict field", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const res = await executeCommand("verify.packet", {
      workflow: "wf-verdict-prose",
      cp: "CP1",
      observationText: [
        "$ bun test packages/commands/test/sample.test.ts",
        "12 pass",
        "0 fail",
        "exit code 0",
        "The test verdict is derived from the exit code and pass counts.",
        "Verdict was not recorded in this observation.",
      ].join("\n"),
      harness: f.harness,
    }, ctx);
    expect(res.status).toBe("ok");
    expect(warningsOf(res).some((warning) => warning.includes("Observation contains no test output"))).toBe(false);
  });

  test("generic verdict and score markers refuse without any bot-specific format", async () => {
    const f = fixture();
    const ctx = invocation(f.root);
    const res = await executeCommand("verify.packet", {
      workflow: "wf-generic-markers",
      cp: "CP1",
      observationText: "Overall Verdict: goal-or-assumption-break\nOverall score: 4/5\n",
      harness: f.harness,
    }, ctx);
    expect(res.status).toBe("refused");
    expect(res.code).toBe("verify.packet-contaminated");
    expect(typeof detailsOf(res).matched_marker).toBe("string");
  });
});
