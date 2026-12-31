import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  VerificationError,
  type VerificationErrorCode,
  buildVerificationPacket,
  initVerification,
  recordVerification,
} from "../src/domains/run/verification.js";
import { recordVerificationJourney } from "../src/domains/run/verification-journey.js";

const TEMP_DIRS: string[] = [];
let savedProcessLang: string | undefined;

beforeEach(() => {
  savedProcessLang = process.env.MSTAR_PROCESS_LANG;
  process.env.MSTAR_PROCESS_LANG = "en";
});

afterEach(() => {
  if (savedProcessLang === undefined) delete process.env.MSTAR_PROCESS_LANG;
  else process.env.MSTAR_PROCESS_LANG = savedProcessLang;
  while (TEMP_DIRS.length > 0) rmSync(TEMP_DIRS.pop()!, { recursive: true, force: true });
});

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `mstar-packet-hardening-${label}-`));
  TEMP_DIRS.push(dir);
  return dir;
}

function freshHarness(label: string): string {
  const harness = join(makeTempDir(label), ".mstar");
  mkdirSync(harness, { recursive: true });
  return harness;
}

function writeText(filePath: string, content: string): string {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

function planDoc(frontmatter: Record<string, string>, body: string): string {
  const lines = ["---", ...Object.entries(frontmatter).map(([k, v]) => `${k}: ${v}`), "---"];
  return `${lines.join("\n")}\n\n${body}\n`;
}

function behavioralPlan(planId = "plan-demo", goalLines?: string[]): string {
  return planDoc(
    {
      plan_id: planId,
      verification_surface: "behavioral",
      verification_cadence: "sync-checkpoint",
      goal_contract_revision: "r1",
      prototype_revision: "p1",
    },
    [
      "# Plan",
      "",
      "## Goal Contract",
      "",
      ...(goalLines ?? ["### Goals", "", "- G1: Return consistent JSON status"]),
      "",
      "## Verification Checkpoints",
      "",
      "- CP1: goals=G1; probe=curl /health returns 200 ok; deferred=metrics",
    ].join("\n"),
  );
}

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

function writePng(filePath: string): void {
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, PNG_1X1);
}

function expectVerificationError(fn: () => unknown, code: VerificationErrorCode): VerificationError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(VerificationError);
    const verErr = error as VerificationError;
    expect(verErr.code).toBe(code);
    return verErr;
  }
  throw new Error(`Expected VerificationError(${code}) but call succeeded`);
}

function expectVerificationRefusal(fn: () => unknown): VerificationError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(VerificationError);
    return error as VerificationError;
  }
  throw new Error("Expected VerificationError but call succeeded");
}

function recoveryText(err: VerificationError): string {
  const recovery = typeof err.details.recovery === "string" ? err.details.recovery : "";
  return `${err.message}\n${recovery}`;
}

describe("recordVerification packet provenance", () => {
  test("refuses a hand-authored packet lacking the canonical mstar verify packet provenance", () => {
    const harness = freshHarness("handwritten");
    initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
    const canonical = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
    });
    writeText(canonical.packet_path, "# Verification Packet: CP1\n\nhandwritten summary\n");
    const err = expectVerificationRefusal(() => recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      packetPath: canonical.packet_path,
    }));
    expect(err.code.toLowerCase()).toContain("packet");
    expect(recoveryText(err)).toContain("mstar verify packet");
  });

  test("refuses a contaminated packet on recordVerification", () => {
    const harness = freshHarness("contaminated-packet");
    initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
    const canonical = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
    });
    writeText(canonical.packet_path, `${readFileSync(canonical.packet_path, "utf8")}\nVerdict: on-track\n`);
    const err = expectVerificationRefusal(() => recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      packetPath: canonical.packet_path,
    }));
    expect(err.code.toLowerCase()).toContain("packet");
    expect(recoveryText(err)).toContain("mstar verify packet");
  });

  test("accepts a packet produced by buildVerificationPacket", () => {
    const harness = freshHarness("canonical-packet");
    initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
    const canonical = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
    });
    const res = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      packetPath: canonical.packet_path,
    });
    expect(res.attempt.verdict).toBe("on-track");
  });
});

describe("recordVerification canonical packet observation scope", () => {
  test("accepts a canonical packet whose Goal Contract and in-slice prose mention diff and verdict markers", () => {
    const harness = freshHarness("goal-contract-markers");
    const planPath = writeText(
      join(harness, "plans", "plan-demo.md"),
      behavioralPlan("plan-demo", [
        "### Goals",
        "",
        "- G1: Return consistent JSON status",
        "- G2: Parse @@ -1,3 +1,3 @@ output and ignore diff --git a/x b/x headers",
        "- QC Verdict: PASS examples stay out of observations",
      ]),
    );
    initVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo", planFilePath: planPath });
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
      inSliceClaims: "covers @@ - and QC Verdict: and diff --git prose",
    });
    const res = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      packetPath: packet.packet_path,
      cwd: harness,
    });
    expect(res.attempt.verdict).toBe("on-track");
  });

  test("accepts a canonical packet whose Goal Contract embeds a fenced Observations example", () => {
    const harness = freshHarness("goal-contract-fenced-observations");
    const planPath = writeText(
      join(harness, "plans", "plan-demo.md"),
      behavioralPlan("plan-demo", [
        "### Goals",
        "",
        "- G1: Return consistent JSON status",
        "",
        "```md",
        "## Observations",
        "",
        "- example @@ -1,3 +1,3 @@ and diff --git a/x b/x",
        "```",
      ]),
    );
    initVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo", planFilePath: planPath });
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
    });
    const res = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      packetPath: packet.packet_path,
      cwd: harness,
    });
    expect(res.attempt.verdict).toBe("on-track");
  });

  test("accepts a canonical packet whose live feature invariants embed a fenced prototype baseline example", () => {
    const harness = freshHarness("invariants-fenced-baseline");
    initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
      liveFeatureInvariants: [
        "```md",
        "## Prototype Baseline",
        "",
        "- prototype_revision: p1",
        "",
        "## Notes",
        "- example only",
        "```",
      ].join("\n"),
    });
    const res = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      packetPath: packet.packet_path,
    });
    expect(res.attempt.verdict).toBe("on-track");
  });

  test("accepts a canonical packet whose live feature invariants embed a fenced Observations example", () => {
    const harness = freshHarness("invariants-fenced-observations");
    initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
      liveFeatureInvariants: [
        "```md",
        "## Observations",
        "",
        "- example @@ -1,3 +1,3 @@ and diff --git a/x b/x",
        "```",
      ].join("\n"),
    });
    const res = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      packetPath: packet.packet_path,
    });
    expect(res.attempt.verdict).toBe("on-track");
  });

  test("accepts a canonical packet whose live feature invariants embed a fenced Producer Observation example", () => {
    const harness = freshHarness("invariants-fenced-bundle");
    initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
      liveFeatureInvariants: [
        "```md",
        "### Producer Observation",
        "",
        "- example output line",
        "```",
      ].join("\n"),
    });
    const res = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      packetPath: packet.packet_path,
    });
    expect(res.attempt.verdict).toBe("on-track");
  });

  test("accepts a canonical packet whose live feature invariants embed a fenced Producer Observation heading with closing hashes", () => {
    const harness = freshHarness("invariants-fenced-bundle-closing-hashes");
    initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
      liveFeatureInvariants: [
        "```md",
        "### Producer Observation ###",
        "",
        "- example output line",
        "```",
      ].join("\n"),
    });
    const res = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      packetPath: packet.packet_path,
    });
    expect(res.attempt.verdict).toBe("on-track");
  });

  test("accepts a clean packet whose observation body embeds a fenced Producer Observation example", () => {
    const harness = freshHarness("observations-fenced-body-example");
    initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
    const observationText = [
      "12 pass",
      "0 fail",
      "exit code 0",
      "```md",
      "## Observations",
      "",
      "### Producer Observation",
      "",
      "- example output line",
      "```",
    ].join("\n");
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText,
      liveFeatureInvariants: [
        "```md",
        "## Observations",
        "",
        "- example line",
        "```",
      ].join("\n"),
    });
    const res = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      packetPath: packet.packet_path,
    });
    expect(res.attempt.verdict).toBe("on-track");
  });

  test("accepts a canonical packet whose invariants embed a fenced baseline and Producer Observation example in one block", () => {
    const harness = freshHarness("invariants-fenced-baseline-and-bundle");
    initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
      liveFeatureInvariants: [
        "```md",
        "## Prototype Baseline",
        "",
        "- prototype_revision: p1",
        "",
        "### Producer Observation",
        "",
        "- example output line",
        "```",
      ].join("\n"),
    });
    const res = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      packetPath: packet.packet_path,
    });
    expect(res.attempt.verdict).toBe("on-track");
  });

  test("accepts a canonical packet whose invariants embed separate fenced baseline and Producer Observation examples", () => {
    const harness = freshHarness("invariants-fenced-baseline-and-separate-bundle");
    initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
      liveFeatureInvariants: [
        "```md",
        "## Prototype Baseline",
        "",
        "- prototype_revision: p1",
        "```",
        "",
        "```md",
        "### Producer Observation",
        "",
        "- example output line",
        "```",
      ].join("\n"),
    });
    const res = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      packetPath: packet.packet_path,
    });
    expect(res.attempt.verdict).toBe("on-track");
  });

  test("accepts a canonical packet whose live feature invariants include an unfenced Producer Observation subsection", () => {
    const harness = freshHarness("invariants-unfenced-bundle");
    initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
      liveFeatureInvariants: [
        "### Producer Observation",
        "",
        "- inherits mock list from fixture",
        "- keeps baseline row order",
      ].join("\n"),
    });
    const res = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      packetPath: packet.packet_path,
    });
    expect(res.attempt.verdict).toBe("on-track");
  });

  test("accepts a canonical packet whose live feature invariants include an unfenced Preserved Columns subsection", () => {
    const harness = freshHarness("invariants-unfenced-level2");
    initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
      liveFeatureInvariants: [
        "## Preserved Columns",
        "",
        "- id",
        "- name",
      ].join("\n"),
    });
    const res = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      packetPath: packet.packet_path,
    });
    expect(res.attempt.verdict).toBe("on-track");
  });

  test("refuses a packet whose canonical Observations heading is deleted and fenced structure is replaced by a trailing clean block", () => {
    const harness = freshHarness("observations-deleted-fenced-structure");
    initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
    });
    const originalBody = readFileSync(packet.packet_path, "utf8");
    const deletedObservationsBody = originalBody.replace(
      "\n## Observations\n\n### Producer Observation",
      "\n### Producer Observation",
    );
    expect(deletedObservationsBody).not.toBe(originalBody);
    expect(deletedObservationsBody).not.toContain("\n## Observations\n");
    const contaminatedBody = deletedObservationsBody.replace(
      "### Producer Observation\n\n12 pass\n",
      "### Producer Observation\n\n12 pass\nQC Verdict: PASS\n",
    );
    expect(contaminatedBody).toContain("QC Verdict: PASS");
    const fencedBody = contaminatedBody.replace(
      "\n## Prototype Baseline\n",
      "\n```\n## Prototype Baseline\n",
    );
    expect(fencedBody).not.toBe(contaminatedBody);
    expect(fencedBody).toContain("\n```\n## Prototype Baseline\n");
    writeText(
      packet.packet_path,
      `${fencedBody}\`\`\`\n\n## Prototype Baseline\n\n- prototype_revision: p1\n\n## Observations\n\n12 pass\n0 fail\nexit code 0\n`,
    );
    const err = expectVerificationError(
      () => recordVerification({
        harnessRoot: harness,
        runId: "test-run",
        cp: "CP1",
        cpSha: "sha-1",
        verdict: "on-track",
        packetPath: packet.packet_path,
      }),
      "verify.packet-contaminated",
    );
    expect(err.message).toContain("mstar verify packet");
  });

  test("refuses a packet whose fenced observations carry only bullet contamination and a trailing clean block", () => {
    const harness = freshHarness("observations-fenced-bullet-contamination");
    initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
    });
    const originalBody = readFileSync(packet.packet_path, "utf8");
    const deletedObservationsBody = originalBody.replace(
      "\n## Observations\n\n### Producer Observation",
      "\n### Producer Observation",
    );
    expect(deletedObservationsBody).not.toBe(originalBody);
    expect(deletedObservationsBody).not.toContain("\n## Observations\n");
    const contaminatedBody = deletedObservationsBody.replace(
      "### Producer Observation\n\n12 pass\n0 fail\nexit code 0\n",
      "### Producer Observation\n\n- @@ -1,3 +1,3 @@\n- QC Verdict: PASS\n",
    );
    expect(contaminatedBody).toContain("- @@ -1,3 +1,3 @@\n- QC Verdict: PASS\n");
    const fencedBody = contaminatedBody.replace(
      "\n## Prototype Baseline\n",
      "\n```\n## Prototype Baseline\n",
    );
    expect(fencedBody).not.toBe(contaminatedBody);
    expect(fencedBody).toContain("\n```\n## Prototype Baseline\n");
    writeText(
      packet.packet_path,
      `${fencedBody}\`\`\`\n\n## Prototype Baseline\n\n- prototype_revision: p1\n\n## Observations\n\n12 pass\n0 fail\nexit code 0\n`,
    );
    const err = expectVerificationError(
      () => recordVerification({
        harnessRoot: harness,
        runId: "test-run",
        cp: "CP1",
        cpSha: "sha-1",
        verdict: "on-track",
        packetPath: packet.packet_path,
      }),
      "verify.packet-contaminated",
    );
    expect(err.message).toContain("mstar verify packet");
  });

  test("refuses a packet whose Observations section carries diff or prior-verdict markers", () => {
    const markers = ["@@ -1,3 +1,3 @@", "diff --git a/x b/x", "QC Verdict: PASS"];
    for (const [index, marker] of markers.entries()) {
      const harness = freshHarness(`observations-contaminated-${index}`);
      initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
      const packet = buildVerificationPacket({
        harnessRoot: harness,
        runId: "test-run",
        cp: "CP1",
        observationText: "12 pass\n0 fail\nexit code 0\n",
      });
      writeText(packet.packet_path, `${readFileSync(packet.packet_path, "utf8")}${marker}\n`);
      const err = expectVerificationError(
        () => recordVerification({
          harnessRoot: harness,
          runId: "test-run",
          cp: "CP1",
          cpSha: "sha-1",
          verdict: "on-track",
          packetPath: packet.packet_path,
        }),
        "verify.packet-contaminated",
      );
      expect(err.message).toContain("mstar verify packet");
    }
  });

  test("refuses spoofed trailing boundaries, fenced boundaries, and a deleted canonical Observations heading", () => {
    const spoofHarness = freshHarness("observations-spoofed-heading");
    initVerification({ harnessRoot: spoofHarness, runId: "test-run", goal: "Synthetic goal." });
    const spoofPacket = buildVerificationPacket({
      harnessRoot: spoofHarness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
    });
    writeText(
      spoofPacket.packet_path,
      `${readFileSync(spoofPacket.packet_path, "utf8")}@@ -1,3 +1,3 @@\n\n## Observations\n\n12 pass\n0 fail\nexit code 0\n`,
    );
    const spoofErr = expectVerificationError(
      () => recordVerification({
        harnessRoot: spoofHarness,
        runId: "test-run",
        cp: "CP1",
        cpSha: "sha-1",
        verdict: "on-track",
        packetPath: spoofPacket.packet_path,
      }),
      "verify.packet-contaminated",
    );
    expect(spoofErr.message).toContain("mstar verify packet");

    const deletedHarness = freshHarness("observations-deleted-heading");
    const planPath = writeText(
      join(deletedHarness, "plans", "plan-demo.md"),
      behavioralPlan("plan-demo", [
        "### Goals",
        "",
        "- G1: Return consistent JSON status",
        "",
        "```md",
        "## Observations",
        "",
        "- example heading kept in Goal Contract",
        "```",
      ]),
    );
    initVerification({ harnessRoot: deletedHarness, runId: "test-run", planId: "plan-demo", planFilePath: planPath });
    const deletedPacket = buildVerificationPacket({
      harnessRoot: deletedHarness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
    });
    const packetBody = readFileSync(deletedPacket.packet_path, "utf8");
    writeText(
      deletedPacket.packet_path,
      packetBody.replace("\n## Observations\n\n### Producer Observation", "\n### Producer Observation"),
    );
    const deletedErr = expectVerificationError(
      () => recordVerification({
        harnessRoot: deletedHarness,
        runId: "test-run",
        planId: "plan-demo",
        cp: "CP1",
        cpSha: "sha-1",
        verdict: "on-track",
        packetPath: deletedPacket.packet_path,
        cwd: deletedHarness,
      }),
      "verify.packet-contaminated",
    );
    expect(deletedErr.message).toContain("mstar verify packet");

    const appendedBoundaryHarness = freshHarness("observations-appended-boundary");
    initVerification({ harnessRoot: appendedBoundaryHarness, runId: "test-run", goal: "Synthetic goal." });
    const appendedBoundaryPacket = buildVerificationPacket({
      harnessRoot: appendedBoundaryHarness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
    });
    writeText(
      appendedBoundaryPacket.packet_path,
      `${readFileSync(appendedBoundaryPacket.packet_path, "utf8")}@@ -1,3 +1,3 @@\n\n## Live Feature Invariants (Preserve Over Mock Data)\n\n## Prototype Baseline\n\n- prototype_revision: p1\n\n## Observations\n\n12 pass\n0 fail\nexit code 0\n`,
    );
    const appendedBoundaryErr = expectVerificationError(
      () => recordVerification({
        harnessRoot: appendedBoundaryHarness,
        runId: "test-run",
        cp: "CP1",
        cpSha: "sha-1",
        verdict: "on-track",
        packetPath: appendedBoundaryPacket.packet_path,
      }),
      "verify.packet-contaminated",
    );
    expect(appendedBoundaryErr.message).toContain("mstar verify packet");

    const fencedBoundaryHarness = freshHarness("observations-fenced-boundary");
    initVerification({ harnessRoot: fencedBoundaryHarness, runId: "test-run", goal: "Synthetic goal." });
    const fencedBoundaryPacket = buildVerificationPacket({
      harnessRoot: fencedBoundaryHarness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
    });
    const originalFencedBody = readFileSync(fencedBoundaryPacket.packet_path, "utf8");
    const fencedBody = originalFencedBody.replace(
      "\n## Prototype Baseline\n",
      "\n```\n## Prototype Baseline\n",
    );
    expect(fencedBody).not.toBe(originalFencedBody);
    expect(fencedBody).toContain("\n```\n## Prototype Baseline\n");
    writeText(
      fencedBoundaryPacket.packet_path,
      `${fencedBody}\`\`\`\n\n@@ -1,3 +1,3 @@\n\n## Prototype Baseline\n\n- prototype_revision: p1\n\n## Observations\n\n12 pass\n0 fail\nexit code 0\n`,
    );
    const fencedBoundaryErr = expectVerificationError(
      () => recordVerification({
        harnessRoot: fencedBoundaryHarness,
        runId: "test-run",
        cp: "CP1",
        cpSha: "sha-1",
        verdict: "on-track",
        packetPath: fencedBoundaryPacket.packet_path,
      }),
      "verify.packet-contaminated",
    );
    expect(fencedBoundaryErr.message).toContain("mstar verify packet");

    const fencedAnchorHarness = freshHarness("observations-fenced-anchor");
    initVerification({ harnessRoot: fencedAnchorHarness, runId: "test-run", goal: "Synthetic goal." });
    const fencedAnchorPacket = buildVerificationPacket({
      harnessRoot: fencedAnchorHarness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
    });
    const originalFencedAnchorBody = readFileSync(fencedAnchorPacket.packet_path, "utf8");
    const fencedAnchorBody = originalFencedAnchorBody.replace(
      "\n## Goal Contract\n\n",
      "\n## Goal Contract\n\n```\n",
    );
    expect(fencedAnchorBody).not.toBe(originalFencedAnchorBody);
    expect(fencedAnchorBody).toContain("\n## Goal Contract\n\n```\n");
    writeText(
      fencedAnchorPacket.packet_path,
      `${fencedAnchorBody}\`\`\`\n\n@@ -1,3 +1,3 @@\n\n## Live Feature Invariants (Preserve Over Mock Data)\n\n## Prototype Baseline\n\n- prototype_revision: p1\n\n## Observations\n\n12 pass\n0 fail\nexit code 0\n`,
    );
    const fencedAnchorErr = expectVerificationError(
      () => recordVerification({
        harnessRoot: fencedAnchorHarness,
        runId: "test-run",
        cp: "CP1",
        cpSha: "sha-1",
        verdict: "on-track",
        packetPath: fencedAnchorPacket.packet_path,
      }),
      "verify.packet-contaminated",
    );
    expect(fencedAnchorErr.message).toContain("mstar verify packet");
  });

  test("refuses a packet whose canonical Prototype Baseline is damaged even with an appended valid replacement", () => {
    const harness = freshHarness("observations-damaged-baseline");
    initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
    });
    const originalBody = readFileSync(packet.packet_path, "utf8");
    const damagedBody = originalBody.replace(
      "\n## Prototype Baseline\n",
      "\n## Prototype Baseline\n\ndamaged non-bullet line\n",
    );
    expect(damagedBody).not.toBe(originalBody);
    expect(damagedBody).toContain("\n## Prototype Baseline\n\ndamaged non-bullet line\n");
    const contaminatedBody = damagedBody.replace("12 pass\n", "12 pass\nQC Verdict: PASS\n");
    expect(contaminatedBody).toContain("QC Verdict: PASS");
    writeText(
      packet.packet_path,
      `${contaminatedBody}\n## Prototype Baseline\n\n- prototype_revision: p1\n\n## Observations\n\n12 pass\n0 fail\nexit code 0\n`,
    );
    const err = expectVerificationError(
      () => recordVerification({
        harnessRoot: harness,
        runId: "test-run",
        cp: "CP1",
        cpSha: "sha-1",
        verdict: "on-track",
        packetPath: packet.packet_path,
      }),
      "verify.packet-contaminated",
    );
    expect(err.message).toContain("mstar verify packet");
  });

  test("refuses a packet whose canonical boundary is fenced with bullet contamination and a trailing clean Observations block", () => {
    const harness = freshHarness("observations-fenced-canonical-boundary");
    initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
    });
    const originalBody = readFileSync(packet.packet_path, "utf8");
    const withBullets = originalBody.replace(
      "\n\n## Observations\n",
      "\n- @@ -1,3 +1,3 @@\n- QC Verdict: PASS\n\n## Observations\n",
    );
    expect(withBullets).not.toBe(originalBody);
    expect(withBullets).toContain("- @@ -1,3 +1,3 @@\n- QC Verdict: PASS\n");
    const fencedBody = withBullets.replace(
      "\n## Prototype Baseline\n",
      "\n```\n## Prototype Baseline\n",
    );
    expect(fencedBody).not.toBe(withBullets);
    expect(fencedBody).toContain("\n```\n## Prototype Baseline\n");
    writeText(
      packet.packet_path,
      `${fencedBody}\`\`\`\n\n## Observations\n\n12 pass\n0 fail\nexit code 0\n`,
    );
    const err = expectVerificationError(
      () => recordVerification({
        harnessRoot: harness,
        runId: "test-run",
        cp: "CP1",
        cpSha: "sha-1",
        verdict: "on-track",
        packetPath: packet.packet_path,
      }),
      "verify.packet-contaminated",
    );
    expect(err.message).toContain("mstar verify packet");
  });

  test("refuses a packet that renames the canonical Prototype Baseline and appends a replacement after contaminated Observations", () => {
    const harness = freshHarness("observations-renamed-baseline");
    initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
    });
    const originalBody = readFileSync(packet.packet_path, "utf8");
    const renamedBody = originalBody.replace("\n## Prototype Baseline\n", "\n## Baseline Renamed\n");
    expect(renamedBody).not.toBe(originalBody);
    expect(renamedBody).toContain("\n## Baseline Renamed\n");
    const contaminatedBody = renamedBody.replace(
      "### Producer Observation\n\n12 pass\n",
      "### Producer Observation\n\n12 pass\nQC Verdict: PASS\n",
    );
    expect(contaminatedBody).toContain("QC Verdict: PASS");
    writeText(
      packet.packet_path,
      `${contaminatedBody}\n## Prototype Baseline\n\n- prototype_revision: p1\n\n## Observations\n\n12 pass\n0 fail\nexit code 0\n`,
    );
    const err = expectVerificationError(
      () => recordVerification({
        harnessRoot: harness,
        runId: "test-run",
        cp: "CP1",
        cpSha: "sha-1",
        verdict: "on-track",
        packetPath: packet.packet_path,
      }),
      "verify.packet-contaminated",
    );
    expect(err.message).toContain("mstar verify packet");
  });
});

describe("on-track packet requirement on visual and behavioral surfaces", () => {
  test("refuses on-track on behavioral surface without --packet and names mstar verify packet recovery", () => {
    const harness = freshHarness("behavioral-missing-packet");
    const planPath = writeText(join(harness, "plans", "plan-demo.md"), behavioralPlan());
    initVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo", planFilePath: planPath });
    const err = expectVerificationRefusal(() => recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      summary: "contract check passed",
      cwd: harness,
    }));
    expect(recoveryText(err)).toContain("mstar verify packet");
  });

  test("refuses on-track on visual surface without --packet and names mstar verify packet recovery", () => {
    const harness = freshHarness("visual-missing-packet");
    initVerification({ harnessRoot: harness, runId: "test-run", surface: "visual", goal: "Synthetic visual goal." });
    const err = expectVerificationRefusal(() => recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      summary: "visual check passed",
      cwd: harness,
    }));
    expect(recoveryText(err)).toContain("mstar verify packet");
  });

  test("accepts on-track on behavioral surface with a canonical packet", () => {
    const harness = freshHarness("behavioral-with-packet");
    const planPath = writeText(join(harness, "plans", "plan-demo.md"), behavioralPlan());
    initVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo", planFilePath: planPath });
    const packet = buildVerificationPacket({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      observationText: "12 pass\n0 fail\nexit code 0\n",
    });
    const res = recordVerification({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      cp: "CP1",
      cpSha: "sha-1",
      verdict: "on-track",
      packetPath: packet.packet_path,
      cwd: harness,
    });
    expect(res.attempt.verdict).toBe("on-track");
  });

  test("journey direct record still records on-track without --packet", () => {
    const harness = freshHarness("journey-direct");
    const planPath = writeText(join(harness, "plans", "plan-demo.md"), behavioralPlan());
    initVerification({ harnessRoot: harness, runId: "test-run", planId: "plan-demo", planFilePath: planPath });
    const res = recordVerificationJourney({
      harnessRoot: harness,
      runId: "test-run",
      planId: "plan-demo",
      scenario: "CP1",
      outcome: "passed",
      abilityToFail: "fails when the behavioral contract regresses",
      cwd: harness,
    });
    expect(res.outcome).toBe("passed");
    expect(res.attempt.verdict).toBe("on-track");
  });
});

describe("recordVerification observation prior-verdict guard", () => {
  test("refuses base and cp observations containing prior-verdict markers", () => {
    const cases = [
      { field: "cp", content: "status ok\nVerdict: on-track\n" },
      { field: "cp", content: "note: prior verdict was evidence-missing\n" },
      { field: "base", content: "Verdict: impl-drift\n" },
    ];
    for (const [index, item] of cases.entries()) {
      const harness = freshHarness(`obs-prior-${index}`);
      initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
      const cleanObs = writeText(join(harness, "obs", "clean.txt"), "12 pass\n0 fail\nexit code 0\n");
      const markedObs = writeText(join(harness, "obs", "marked.txt"), item.content);
      const err = expectVerificationRefusal(() => recordVerification({
        harnessRoot: harness,
        runId: "test-run",
        cp: "CP1",
        cpSha: "sha-1",
        verdict: "on-track",
        baseObservationPath: item.field === "base" ? markedObs : cleanObs,
        cpObservationPath: item.field === "cp" ? markedObs : cleanObs,
      }));
      expect(recoveryText(err)).toContain("mstar verify packet");
    }
  });
});

describe("hard contamination guards", () => {
  test("rejects code-review.md and extended source file extensions as hard contamination", () => {
    const cases = [
      { name: "code-review.md", content: "Looks fine.\n" },
      { name: "widget.vue", content: "<template></template>\n" },
      { name: "Main.kt", content: "fun main() {}\n" },
      { name: "App.swift", content: "let value = 1\n" },
      { name: "deploy.sh", content: "echo ok\n" },
      { name: "page.html", content: "<html></html>\n" },
    ];
    for (const [index, item] of cases.entries()) {
      const harness = freshHarness(`hard-path-${index}`);
      initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
      const obsPath = writeText(join(harness, "obs", item.name), item.content);
      const err = expectVerificationError(
        () => buildVerificationPacket({ harnessRoot: harness, runId: "test-run", cp: "CP1", observationPath: obsPath }),
        "verify.packet-contaminated",
      );
      expect(err.message).toContain("mstar verify packet");
    }
  });

  test("rejects diff hunk markers as hard contamination rather than a soft warning", () => {
    const harness = freshHarness("hard-hunk");
    initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
    const obsPath = writeText(join(harness, "obs", "hunk.txt"), "summary\n@@ -1 +1 @@\n");
    const err = expectVerificationError(
      () => buildVerificationPacket({ harnessRoot: harness, runId: "test-run", cp: "CP1", observationPath: obsPath }),
      "verify.packet-contaminated",
    );
    expect(err.message).toContain("mstar verify packet");
  });
});

describe("packet observation redaction and deferred exclusions", () => {
  test("redacts secret-looking values in the packet observation copy", () => {
    const harness = freshHarness("redaction");
    initVerification({ harnessRoot: harness, runId: "test-run", goal: "Synthetic goal." });
    const bearer = "tok_live_abc123verysecretvalue";
    const apiKey = "super-secret-value-123456";
    const observationText = [
      "$ bun test",
      "12 pass",
      "0 fail",
      "exit code 0",
      `Authorization: Bearer ${bearer}`,
      `API_KEY=${apiKey}`,
    ].join("\n");
    const packet = buildVerificationPacket({ harnessRoot: harness, runId: "test-run", cp: "CP1", observationText });
    const body = readFileSync(packet.packet_path, "utf8");
    expect(body).not.toContain(bearer);
    expect(body).not.toContain(apiKey);
    expect(body).toContain("[REDACTED]");
  });

  test("scans deferredExclusions for unattested prototype waiver phrases", () => {
    const root = makeTempDir("deferred-waiver");
    const harness = join(root, "harness");
    mkdirSync(harness, { recursive: true });
    const obs = writeText(join(root, "obs.txt"), "12 pass\n0 fail\nexit code 0\n");
    const proto = writeText(join(root, "prototype.html"), "<html><body>prototype</body></html>\n");
    initVerification({ harnessRoot: harness, runId: "test-run", surface: "visual" });
    writePng(join(harness, "evidence", "test-run", "cp-1", "att-001", "captures", "cp.png"));
    writePng(join(harness, "evidence", "test-run", "prototype", "att-001", "captures", "p1.png"));
    const err = expectVerificationError(
      () => buildVerificationPacket({
        harnessRoot: harness,
        runId: "test-run",
        cp: "CP1",
        observationPath: obs,
        attemptId: "att-001",
        prototypeFile: proto,
        prototypeRevision: "p1",
        baseStatus: "feature-absent",
        baseReason: "New UI",
        deferredExclusions: "prototype waived for deferred polish",
      }),
      "verify.prototype-waiver-unattested",
    );
    expect(err.message).toContain("waive");
  });
});

describe("verifier shell read-only semantics", () => {
  const REPO_ROOT = resolve(import.meta.dir, "../../..");
  const OPTIONAL_SHELLS = ["packages/omp/agents/verifier.md"] as const;
  const SHELLS = [
    "agents/verifier.md",
    "agy/agents/verifier.md",
    "codex/agents/verifier.toml",
    ...OPTIONAL_SHELLS.filter((relPath) => existsSync(join(REPO_ROOT, relPath))),
  ] as const;

  function shellText(relPath: string): string {
    const abs = join(REPO_ROOT, relPath);
    if (!existsSync(abs)) {
      throw new Error(
        `${relPath} is missing; run bun run --cwd packages/omp bundle-assets when the omp agents mirror has not been generated`,
      );
    }
    return readFileSync(abs, "utf8");
  }

  function hasRecordWriteInstruction(text: string): boolean {
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      if (!/\bmstar\s+verify\s+record\b/i.test(line)) continue;
      const context = `${lines[i - 1] ?? ""} ${line}`;
      if (/\b(?:do(?:es)?\s+not|don't|never|must\s+not|cannot|can't|not|without|avoid|prohibit\w*|forbid\w*|no)\b/i.test(context)) continue;
      return true;
    }
    return false;
  }

  for (const shell of SHELLS) {
    test(`${shell} declares read-only packet/verdict semantics without a record write instruction`, () => {
      const text = shellText(shell);
      expect(text).toMatch(/read[- ]?only/i);
      expect(text).toMatch(/\bpacket\b/i);
      expect(text).toMatch(/\bverdict\b/i);
      expect(hasRecordWriteInstruction(text)).toBe(false);
    });
  }

  test("codex verifier keeps read-only sandbox mode", () => {
    const text = shellText("codex/agents/verifier.toml");
    expect(text).toMatch(/sandbox_mode\s*=\s*"read-only"/);
  });
});
