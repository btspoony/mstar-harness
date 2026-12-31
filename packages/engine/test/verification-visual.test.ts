import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  VerificationError,
  type VerificationErrorCode,
  buildVerificationPacket,
  initVerification,
  inspectVerification,
  recordVerification,
} from "../src/domains/run/verification.js";
import { appendOwnerDecision } from "../src/domains/view/decisions.js";

const TEMP_DIRS: string[] = [];
let savedProcessLang: string | undefined;

function makeTempDir(label: string): string {
  const dir = mkdtempSync(join(tmpdir(), `mstar-visual-verify-${label}-`));
  TEMP_DIRS.push(dir);
  return dir;
}

beforeEach(() => {
  savedProcessLang = process.env.MSTAR_PROCESS_LANG;
  process.env.MSTAR_PROCESS_LANG = "en";
});

afterEach(() => {
  if (savedProcessLang === undefined) delete process.env.MSTAR_PROCESS_LANG;
  else process.env.MSTAR_PROCESS_LANG = savedProcessLang;
  while (TEMP_DIRS.length > 0) rmSync(TEMP_DIRS.pop()!, { recursive: true, force: true });
});

function writeText(filePath: string, content: string): string {
  mkdirSync(join(filePath, ".."), { recursive: true });
  writeFileSync(filePath, content, "utf8");
  return filePath;
}

const PNG_1X1 = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

function writePng(filePath: string): string {
  mkdirSync(join(filePath, ".."), { recursive: true });
  writeFileSync(filePath, PNG_1X1);
  return filePath;
}

function gitTracked(root: string, relPath: string): void {
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["add", relPath], { cwd: root });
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

function planDoc(frontmatter: Record<string, string>, body: string): string {
  const lines = ["---", ...Object.entries(frontmatter).map(([k, v]) => `${k}: ${v}`), "---"];
  return `${lines.join("\n")}\n\n${body}\n`;
}

function visualPlan(planId: string, surface = "visual"): string {
  return planDoc(
    {
      plan_id: planId,
      verification_surface: surface,
      verification_cadence: "sync-checkpoint",
      goal_contract_revision: "r1",
      prototype_revision: "p1",
    },
    "## Goal Contract\n\nVisual change.\n\n## Verification Checkpoints\n\n- CP1: visual probe; deferred=none\n",
  );
}

function prepareCaptures(
  harness: string,
  runId: string,
  attemptId: string,
  options: { prototype?: boolean; base?: boolean; cp?: boolean; planId?: string } = {},
): void {
  const root = options.planId === undefined
    ? join(harness, "evidence", runId)
    : join(harness, "evidence", runId, options.planId);
  writePng(join(root, "cp-1", attemptId, "captures", "cp.png"));
  if (options.prototype) writePng(join(root, "prototype", attemptId, "captures", "p1.png"));
  if (options.base) writePng(join(root, "base", attemptId, "captures", "base.png"));
}

function ownerDecisionBlock(fields: Record<string, string>): string {
  return ["## Owner decision", "", "```yaml", ...Object.entries(fields).map(([k, v]) => `${k}: ${JSON.stringify(v)}`), "```", "", ""].join("\n");
}

describe("verify visual surface hard gates", () => {
  test("surface persists on manifest, defaults to unspecified for ad-hoc, and refuses conflicting overrides", () => {
    const harness = makeTempDir("surface");
    const adhoc = initVerification({ harnessRoot: harness, runId: "wf-adhoc" });
    expect(adhoc.manifest.verification_surface).toBe("unspecified");

    const visualAdhoc = initVerification({ harnessRoot: harness, runId: "wf-adhoc-vis", surface: "visual" });
    expect(visualAdhoc.manifest.verification_surface).toBe("visual");
    expectVerificationError(
      () => initVerification({ harnessRoot: harness, runId: "wf-adhoc-vis", surface: "behavioral" }),
      "verify.invalid-input",
    );

    const planPath = writeText(join(harness, "plans", "p-vis.md"), visualPlan("p-vis"));
    const planned = initVerification({ harnessRoot: harness, runId: "wf-plan-vis", planId: "p-vis", planFilePath: planPath });
    expect(planned.manifest.verification_surface).toBe("visual");
    expectVerificationError(
      () => initVerification({ harnessRoot: harness, runId: "wf-plan-vis", planId: "p-vis", surface: "behavioral" }),
      "verify.invalid-input",
    );
    expectVerificationError(
      () => buildVerificationPacket({ harnessRoot: harness, runId: "wf-plan-vis", planId: "p-vis", cp: "CP1", observationText: "ok", surface: "behavioral" }),
      "verify.invalid-input",
    );
    writeText(planPath, visualPlan("p-vis", "behavioral"));
    expectVerificationError(
      () => initVerification({ harnessRoot: harness, runId: "wf-plan-vis", planId: "p-vis" }),
      "verify.invalid-input",
    );
    expectVerificationError(
      () => buildVerificationPacket({ harnessRoot: harness, runId: "wf-plan-vis", planId: "p-vis", cp: "CP1", observationText: "ok" }),
      "verify.invalid-input",
    );
  });

  test("visual surface requires rendered CP and prototype captures and emits deterministic Visual Captures", () => {
    const harness = makeTempDir("captures");
    const obs = writeText(join(harness, "obs.txt"), "observation\n");
    const proto = writeText(join(harness, "prototype.html"), "<html>prototype</html>");
    initVerification({ harnessRoot: harness, runId: "wf-vis", surface: "visual" });

    const missingCp = expectVerificationError(
      () => buildVerificationPacket({ harnessRoot: harness, runId: "wf-vis", cp: "CP1", observationPath: obs, attemptId: "att-001", baseStatus: "feature-absent", baseReason: "New UI" }),
      "verify.visual-captures-missing",
    );
    expect(missingCp.message).toContain(join(harness, "evidence", "wf-vis", "cp-1", "att-001", "captures"));
    expect(missingCp.message).toContain("--surface behavioral");
    expect(missingCp.details.missing_side).toBe("cp");

    writeText(join(harness, "evidence", "wf-vis", "cp-1", "att-001", "captures", "cp.png"), "not an image\n");
    const brokenImage = expectVerificationError(
      () => buildVerificationPacket({ harnessRoot: harness, runId: "wf-vis", cp: "CP1", observationPath: obs, attemptId: "att-001", baseStatus: "feature-absent", baseReason: "New UI" }),
      "verify.visual-captures-missing",
    );
    expect(brokenImage.details.missing_side).toBe("cp");
    writePng(join(harness, "evidence", "wf-vis", "cp-1", "att-001", "captures", "cp.png"));
    const missingPrototype = expectVerificationError(
      () => buildVerificationPacket({ harnessRoot: harness, runId: "wf-vis", cp: "CP1", observationPath: obs, attemptId: "att-001", prototypeFile: proto, prototypeRevision: "p1", baseStatus: "feature-absent", baseReason: "New UI" }),
      "verify.visual-captures-missing",
    );
    expect(missingPrototype.details.missing_side).toBe("prototype");
    expect(missingPrototype.message).toContain(join(harness, "evidence", "wf-vis", "prototype", "att-001", "captures"));

    writePng(join(harness, "evidence", "wf-vis", "prototype", "att-001", "captures", "p1.png"));
    const pkt = buildVerificationPacket({ harnessRoot: harness, runId: "wf-vis", cp: "CP1", observationPath: obs, attemptId: "att-001", prototypeFile: proto, prototypeRevision: "p1", baseStatus: "feature-absent", baseReason: "New UI" });
    expect(pkt.verification_surface).toBe("visual");
    expect(pkt.warnings).toContain("verify.fixture-untracked: visual verification has no tracked --fixture-file; mstar-design-system Rule 1/2 unverified.");
    const packetText = readFileSync(pkt.packet_path, "utf8");
    for (const needle of [
      "## Visual Captures",
      `- prototype: ${join(harness, "evidence", "wf-vis", "prototype", "att-001", "captures", "p1.png")}`,
      "- base: missing",
      `- cp: ${join(harness, "evidence", "wf-vis", "cp-1", "att-001", "captures", "cp.png")}`,
      "## Prototype Baseline",
      `- prototype_file: ${proto}`,
      "- tracked_fixture: missing (mstar-design-system Rule 1/2 unverified)",
    ]) {
      expect(packetText).toContain(needle);
    }

    const comparePath = join(harness, "evidence", "wf-vis", "visual-compare", "index.html");
    expect(existsSync(comparePath)).toBe(true);
    const compareHtml = readFileSync(comparePath, "utf8");
    expect(compareHtml).toContain("../prototype/att-001/captures/p1.png");
    expect(compareHtml).toContain("../cp-1/att-001/captures/cp.png");
    expect(compareHtml).not.toMatch(/https?:\/\//);
    expect(compareHtml).toContain(".compare.curtain");
    expect(compareHtml).toContain("classList.add('curtain')");
    expect(compareHtml).toContain('id="mode-toggle"');
    expect(compareHtml).toContain("classList.toggle('curtain')");
    const digest = readFileSync(join(harness, "evidence", "wf-vis", "digest.md"), "utf8");
    expect(digest).toContain("- visual_compare: visual-compare/index.html");
    expect(digest).toContain("verify.fixture-untracked");
    expect(inspectVerification({ harnessRoot: harness, runId: "wf-vis" }).warnings.some((w) => w.includes("verify.fixture-untracked"))).toBe(true);

    const capturedHarness = makeTempDir("captured-redesign");
    const capturedProto = writeText(join(capturedHarness, "prototype.html"), "<html>prototype</html>");
    initVerification({ harnessRoot: capturedHarness, runId: "wf-redesign", surface: "visual", baseStatus: "captured" });
    prepareCaptures(capturedHarness, "wf-redesign", "att-001", { prototype: false, base: true });
    const capturedBaseObs = writeText(join(capturedHarness, "evidence", "wf-redesign", "base", "att-001", "obs.txt"), "base observation\n");
    const capturedCpObs = writeText(join(capturedHarness, "evidence", "wf-redesign", "cp-1", "att-001", "obs.txt"), "cp observation\n");
    expectVerificationError(
      () => buildVerificationPacket({ harnessRoot: capturedHarness, runId: "wf-redesign", cp: "CP1", baseObservationPath: capturedBaseObs, cpObservationPath: capturedCpObs, attemptId: "att-001", prototypeFile: capturedProto, prototypeRevision: "p1" }),
      "verify.visual-captures-missing",
    );
    writePng(join(capturedHarness, "evidence", "wf-redesign", "prototype", "att-001", "captures", "p1.png"));
    const redesign = buildVerificationPacket({ harnessRoot: capturedHarness, runId: "wf-redesign", cp: "CP1", baseObservationPath: capturedBaseObs, cpObservationPath: capturedCpObs, attemptId: "att-001", prototypeFile: capturedProto, prototypeRevision: "p1" });
    expect(readFileSync(redesign.packet_path, "utf8")).toContain("## Visual Captures");
  });

  test("fixture file must be tracked, persists across init/packet/record, and untracked fixture warns without blocking", () => {
    const root = makeTempDir("fixture");
    const harness = join(root, "harness");
    const obs = writeText(join(root, "obs.txt"), "observation\n");
    const proto = writeText(join(root, "prototype.html"), "<html>prototype</html>");
    const trackedFixture = writeText(join(root, "tracked-fixture.json"), '{"version":1}\n');
    gitTracked(root, "tracked-fixture.json");
    const untrackedFixture = writeText(join(root, "untracked-fixture.json"), '{"version":1}\n');
    const harnessFixture = writeText(join(harness, "inside.json"), "{}\n");
    const mstarFixture = writeText(join(root, ".mstar", "hidden.json"), "{}\n");

    expectVerificationError(
      () => initVerification({ harnessRoot: harness, runId: "wf-bad-fixture-1", surface: "visual", fixtureFile: harnessFixture }),
      "verify.fixture-not-tracked",
    );
    expectVerificationError(
      () => initVerification({ harnessRoot: harness, runId: "wf-bad-fixture-2", surface: "visual", fixtureFile: mstarFixture }),
      "verify.fixture-not-tracked",
    );
    expectVerificationError(
      () => initVerification({ harnessRoot: harness, runId: "wf-bad-fixture-3", surface: "visual", fixtureFile: join(root, "missing.json") }),
      "verify.fixture-not-tracked",
    );
    expectVerificationError(
      () => initVerification({ harnessRoot: harness, runId: "wf-bad-fixture-4", surface: "visual", fixtureFile: untrackedFixture }),
      "verify.fixture-not-tracked",
    );

    initVerification({ harnessRoot: harness, runId: "wf-fixture", surface: "visual", fixtureFile: trackedFixture });
    prepareCaptures(harness, "wf-fixture", "att-001", { prototype: true });
    const pkt = buildVerificationPacket({
      harnessRoot: harness,
      runId: "wf-fixture",
      cp: "CP1",
      observationPath: obs,
      attemptId: "att-001",
      prototypeFile: proto,
      prototypeRevision: "p1",
      baseStatus: "feature-absent",
      baseReason: "New UI",
      fixtureFile: trackedFixture,
    });
    expect(pkt.warnings.some((w) => w.includes("verify.fixture-untracked"))).toBe(false);
    const packetText = readFileSync(pkt.packet_path, "utf8");
    expect(packetText).toContain(`- fixture_file: ${trackedFixture}`);
    expect(packetText).not.toContain("tracked_fixture: missing");
    expect(inspectVerification({ harnessRoot: harness, runId: "wf-fixture" }).manifest?.fixture_file).toBe(trackedFixture);

    recordVerification({ harnessRoot: harness, runId: "wf-fixture", cp: "CP1", verdict: "on-track", fixtureFile: trackedFixture, packetPath: pkt.packet_path });
    expect(inspectVerification({ harnessRoot: harness, runId: "wf-fixture" }).manifest?.fixture_file).toBe(trackedFixture);
    expect(readFileSync(join(harness, "evidence", "wf-fixture", "digest.md"), "utf8")).toContain(`- fixture_file: ${trackedFixture}`);

    rmSync(trackedFixture);
    writePng(join(harness, "evidence", "wf-fixture", "cp-1", "att-002", "captures", "cp.png"));
    writePng(join(harness, "evidence", "wf-fixture", "prototype", "att-002", "captures", "p1.png"));
    const deletedFixturePkt = buildVerificationPacket({
      harnessRoot: harness,
      runId: "wf-fixture",
      cp: "CP1",
      observationPath: obs,
      attemptId: "att-002",
      prototypeFile: proto,
      prototypeRevision: "p1",
      baseStatus: "feature-absent",
      baseReason: "New UI",
    });
    expect(deletedFixturePkt.warnings.some((w) => w.includes("verify.fixture-untracked"))).toBe(true);
    const deletedPacketText = readFileSync(deletedFixturePkt.packet_path, "utf8");
    expect(deletedPacketText).toContain("- tracked_fixture: missing (mstar-design-system Rule 1/2 unverified)");
    expect(inspectVerification({ harnessRoot: harness, runId: "wf-fixture" }).warnings.some((w) => w.includes("verify.fixture-untracked"))).toBe(true);
  });

  test("prototype waiver intent requires an active non-superseded Owner receipt", () => {
    const root = makeTempDir("waiver");
    const harness = join(root, "harness");
    const obs = writeText(join(root, "obs.txt"), "observation\n");
    const proto = writeText(join(root, "prototype.html"), "<html>prototype</html>");
    initVerification({ harnessRoot: harness, runId: "wf-waiver", surface: "visual" });
    prepareCaptures(harness, "wf-waiver", "att-001", { prototype: true });
    const baseInput = {
      harnessRoot: harness,
      runId: "wf-waiver",
      cp: "CP1",
      observationPath: obs,
      prototypeFile: proto,
      prototypeRevision: "p1",
      baseStatus: "feature-absent" as const,
      baseReason: "New UI",
      inSliceClaims: "Keep old skeleton; waive prototype fidelity for this slice",
    };
    const unattested = expectVerificationError(
      () => buildVerificationPacket({ ...baseInput, attemptId: "att-001" }),
      "verify.prototype-waiver-unattested",
    );
    expect(unattested.message).toContain("waive");
    expect(unattested.message).toContain("--owner-waiver-receipt");

    const decisionsPath = join(harness, "notes", "2026-12-29", "bundle", "owner-decisions.md");
    writeText(
      decisionsPath,
      "# Owner Decisions\n\n" +
        ownerDecisionBlock({
          decision_id: "dec-1",
          receipt_id: "OD-001",
          bundle_id: "bundle",
          decision_key: "prototype-waiver",
          target_revision: "p1",
          action: "owner-waive",
          decided_at: "2026-12-29T00:00:00Z",
        }),
    );
    const attested = buildVerificationPacket({ ...baseInput, attemptId: "att-001", ownerWaiverReceipt: "OD-001" });
    expect(readFileSync(attested.packet_path, "utf8")).toContain("## Visual Captures");

    prepareCaptures(harness, "wf-waiver", "att-004", { prototype: true });
    const productWords = buildVerificationPacket({
      ...baseInput,
      attemptId: "att-004",
      inSliceClaims: "waive the shipping fee; show tax-exempt status; no prototype waiver",
    });
    expect(readFileSync(productWords.packet_path, "utf8")).toContain("## Visual Captures");

    const decisionsWithOtherActions = "# Owner Decisions\n\n" +
      ownerDecisionBlock({
        decision_id: "dec-other-bundle",
        receipt_id: "OD-020",
        bundle_id: "other-bundle",
        decision_key: "prototype-waiver",
        target_revision: "p1",
        action: "owner-waive",
        decided_at: "2026-12-29T00:00:00Z",
      }) +
      ownerDecisionBlock({
        decision_id: "dec-reject",
        receipt_id: "OD-010",
        bundle_id: "bundle",
        decision_key: "prototype-waiver",
        target_revision: "p1",
        action: "request-changes",
        decided_at: "2026-12-29T00:00:00Z",
      }) +
      ownerDecisionBlock({
        decision_id: "dec-old-target",
        receipt_id: "OD-011",
        bundle_id: "bundle",
        decision_key: "prototype-waiver",
        target_revision: "p2",
        action: "owner-waive",
        decided_at: "2026-12-29T00:00:00Z",
      });
    writeText(decisionsPath, decisionsWithOtherActions);
    prepareCaptures(harness, "wf-waiver", "att-005", { prototype: true });
    expectVerificationError(
      () => buildVerificationPacket({ ...baseInput, attemptId: "att-005", ownerWaiverReceipt: "OD-010" }),
      "verify.prototype-waiver-unattested",
    );
    expectVerificationError(
      () => buildVerificationPacket({ ...baseInput, attemptId: "att-005", ownerWaiverReceipt: "OD-011" }),
      "verify.prototype-waiver-unattested",
    );
    expectVerificationError(
      () => buildVerificationPacket({ ...baseInput, attemptId: "att-005", ownerWaiverReceipt: "dec-other-bundle" }),
      "verify.prototype-waiver-unattested",
    );
    writeText(
      decisionsPath,
      "# Owner Decisions\n\n" +
        ownerDecisionBlock({
          decision_id: "dec-1",
          receipt_id: "OD-001",
          bundle_id: "bundle",
          decision_key: "prototype-waiver",
          target_revision: "p1",
          action: "owner-waive",
          decided_at: "2026-12-29T00:00:00Z",
        }),
    );

    writeText(
      decisionsPath,
      "# Owner Decisions\n\n" +
        ownerDecisionBlock({
          decision_id: "dec-1",
          receipt_id: "OD-001",
          bundle_id: "bundle",
          decision_key: "prototype-waiver",
          target_revision: "p1",
          action: "owner-waive",
          decided_at: "2026-12-29T00:00:00Z",
        }) +
        ownerDecisionBlock({
          decision_id: "dec-2",
          receipt_id: "OD-002",
          bundle_id: "bundle",
          decision_key: "prototype-waiver",
          target_revision: "p1",
          action: "owner-waive",
          supersedes: "dec-1",
          decided_at: "2026-12-29T01:00:00Z",
        }),
    );
    prepareCaptures(harness, "wf-waiver", "att-002", { prototype: true });
    expectVerificationError(
      () => buildVerificationPacket({ ...baseInput, attemptId: "att-002", ownerWaiverReceipt: "OD-001" }),
      "verify.prototype-waiver-unattested",
    );
    const superseding = buildVerificationPacket({ ...baseInput, attemptId: "att-002", ownerWaiverReceipt: "OD-002" });
    expect(readFileSync(superseding.packet_path, "utf8")).toContain("## Visual Captures");

    const externalDecisions = writeText(
      join(root, "bundle", "owner-decisions-external.md"),
      "# Owner Decisions\n\n" +
        ownerDecisionBlock({
          decision_id: "dec-ext",
          receipt_id: "OD-900",
          bundle_id: "bundle",
          decision_key: "prototype-waiver",
          target_revision: "r1+p1",
          action: "owner-waive",
          decided_at: "2026-12-29T02:00:00Z",
        }),
    );
    prepareCaptures(harness, "wf-waiver", "att-003", { prototype: true });
    const explicitFile = buildVerificationPacket({
      ...baseInput,
      attemptId: "att-003",
      ownerWaiverReceipt: "dec-ext",
      ownerDecisionFile: externalDecisions,
    });
    expect(readFileSync(explicitFile.packet_path, "utf8")).toContain("## Visual Captures");

    const viewBundleDir = join(root, "notes", "2026-12-29", "view-bundle");
    mkdirSync(viewBundleDir, { recursive: true });
    const viewReceipt = appendOwnerDecision(viewBundleDir, {
      bundleId: "view-bundle",
      decisionKey: "prototype-waiver",
      targetRevision: "r1+p1",
      action: "owner-waive",
    });
    prepareCaptures(harness, "wf-waiver", "att-006", { prototype: true });
    const viewPacket = buildVerificationPacket({
      ...baseInput,
      attemptId: "att-006",
      ownerWaiverReceipt: viewReceipt.decisionId,
      ownerDecisionFile: join(viewBundleDir, "owner-decisions.md"),
    });
    expect(readFileSync(viewPacket.packet_path, "utf8")).toContain("## Visual Captures");
  });

  test("escapes capture paths embedded in visual-compare inline script", () => {
    const harness = makeTempDir("script-escape");
    const obs = writeText(join(harness, "obs.txt"), "observation\n");
    initVerification({ harnessRoot: harness, runId: "wf-script", surface: "visual" });
    writePng(join(harness, "evidence", "wf-script", "cp-1", "att-001", "captures", "cp.png"));
    writePng(join(harness, "evidence", "wf-script", "prototype", "att-001", "captures", "a<", "script>.png"));
    const pkt = buildVerificationPacket({
      harnessRoot: harness,
      runId: "wf-script",
      cp: "CP1",
      observationPath: obs,
      attemptId: "att-001",
      baseStatus: "feature-absent",
      baseReason: "New UI",
    });
    expect(pkt.packet_path).toContain("CP1-att-001");
    const html = readFileSync(join(harness, "evidence", "wf-script", "visual-compare", "index.html"), "utf8");
    expect(html).not.toContain("a</script>");
    expect(html).toContain("a\\u003c/script>.png");
  });

  test("extracts parenthetical Goal Contract headings and emits Live Feature Invariants section", () => {
    const harness = makeTempDir("heading-invariants");
    const obs = writeText(join(harness, "obs.txt"), "runtime output: status ok\n");
    const asciiPlan = writeText(
      join(harness, "plans", "p-r1.md"),
      planDoc(
        {
          plan_id: "p-r1",
          verification_surface: "behavioral",
          verification_cadence: "sync-checkpoint",
          goal_contract_revision: "r1",
        },
        [
          "## Goal Contract (r1)",
          "",
          "- G1: Preserve live table columns while matching prototype spacing.",
          "",
          "## Live Feature Invariants (Preserve Over Mock Data)",
          "",
          "- Keep the Audit Owner column in live production tables.",
          "",
          "## Verification Checkpoints",
          "",
          "- CP1: probe ok",
        ].join("\n"),
      ),
    );
    initVerification({ harnessRoot: harness, runId: "wf-r1", planId: "p-r1", planFilePath: asciiPlan });
    const pktAscii = buildVerificationPacket({
      harnessRoot: harness,
      runId: "wf-r1",
      planId: "p-r1",
      cp: "CP1",
      observationPath: obs,
      attemptId: "att-001",
    });
    const textAscii = readFileSync(pktAscii.packet_path, "utf8");
    expect(textAscii).toContain("## Goal Contract\n\n- G1: Preserve live table columns while matching prototype spacing.");
    expect(textAscii).toContain("## Live Feature Invariants (Preserve Over Mock Data)");
    expect(textAscii).toContain("`R-STYLE`");
    expect(textAscii).toContain("`R-FUNC`");
    expect(textAscii).toContain("Keep the Audit Owner column in live production tables.");

    const pktMerged = buildVerificationPacket({
      harnessRoot: harness,
      runId: "wf-r1",
      planId: "p-r1",
      cp: "CP1",
      observationPath: obs,
      liveFeatureInvariants: "- Keep CSV export button from CLI.",
      attemptId: "att-002",
    });
    const textMerged = readFileSync(pktMerged.packet_path, "utf8");
    expect(textMerged).toContain("Keep the Audit Owner column in live production tables.");
    expect(textMerged).toContain("- Keep CSV export button from CLI.");
    expect(textMerged.indexOf("Keep the Audit Owner column")).toBeLessThan(textMerged.indexOf("Keep CSV export button from CLI."));

    const fullWidthPlan = writeText(
      join(harness, "plans", "p-locked.md"),
      planDoc(
        {
          plan_id: "p-locked",
          verification_surface: "behavioral",
          verification_cadence: "sync-checkpoint",
          goal_contract_revision: "r1",
        },
        "## Goal Contract\uFF08locked\uFF09\n\n- G2: Full-width suffix heading.\n\n## Verification Checkpoints\n\n- CP1: probe ok\n",
      ),
    );
    initVerification({ harnessRoot: harness, runId: "wf-fw", planId: "p-locked", planFilePath: fullWidthPlan });
    const pktFw = buildVerificationPacket({
      harnessRoot: harness,
      runId: "wf-fw",
      planId: "p-locked",
      cp: "CP1",
      observationPath: obs,
      liveFeatureInvariants: "- Keep CSV export button.",
      attemptId: "att-001",
    });
    const textFw = readFileSync(pktFw.packet_path, "utf8");
    expect(textFw).toContain("## Goal Contract\n\n- G2: Full-width suffix heading.");
    expect(textFw).toContain("Keep CSV export button.");

    const nonMatchPlan = writeText(
      join(harness, "plans", "p-nonmatch.md"),
      planDoc(
        {
          plan_id: "p-nonmatch",
          verification_surface: "behavioral",
          verification_cadence: "sync-checkpoint",
          goal_contract_revision: "r1",
        },
        "## Goal Contract Extra\n\nShould not match.\n\n## Verification Checkpoints\n\n- CP1: probe ok\n",
      ),
    );
    initVerification({ harnessRoot: harness, runId: "wf-nm", planId: "p-nonmatch", planFilePath: nonMatchPlan });
    const pktNm = buildVerificationPacket({
      harnessRoot: harness,
      runId: "wf-nm",
      planId: "p-nonmatch",
      cp: "CP1",
      observationPath: obs,
      attemptId: "att-001",
    });
    expect(readFileSync(pktNm.packet_path, "utf8")).not.toContain("Should not match.");
  });

  test("enforces OD-003 design-metrics.json hybrid gate and renders Geometry & Token Diff table", () => {
    const baseMetrics = {
      viewport: "1440x900",
      theme: "light",
      body: { fontSizePx: 13, lineHeightPx: 19.5 },
      controls: { buttonSmPx: 26, buttonMdPx: 30, buttonLgPx: 36, inputPx: 30, selectPx: 30, tabPx: 32 },
      table: { headHeightPx: 34, rowHeightPx: 40 },
      card: { borderRadiusPx: 6, borders: ["1px", "1px", "1px", "1px"] },
      badge: { fontSizePx: 11 },
      overflow: { scrollWidth: 1440, innerWidth: 1440 },
    };

    const harness = makeTempDir("design-metrics");
    const obs = writeText(join(harness, "obs.txt"), "observation\n");
    const proto = writeText(join(harness, "prototype.html"), "<html>prototype</html>");
    initVerification({ harnessRoot: harness, runId: "wf-metrics", surface: "visual" });

    prepareCaptures(harness, "wf-metrics", "att-fail", { prototype: true });
    writeText(join(harness, "evidence", "wf-metrics", "prototype", "att-fail", "design-metrics.json"), JSON.stringify(baseMetrics));
    writeText(
      join(harness, "evidence", "wf-metrics", "cp-1", "att-fail", "design-metrics.json"),
      JSON.stringify({
        ...baseMetrics,
        controls: { ...baseMetrics.controls, buttonMdPx: 34 },
        card: { borderRadiusPx: 6, borders: ["1px", "1px", "0px", "1px"] },
        overflow: { scrollWidth: 1480, innerWidth: 1440 },
        badge: { fontSizePx: 15 },
      }),
    );
    const failed = expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: harness,
          runId: "wf-metrics",
          cp: "CP1",
          observationPath: obs,
          attemptId: "att-fail",
          prototypeFile: proto,
          prototypeRevision: "p1",
          baseStatus: "feature-absent",
          baseReason: "New UI",
        }),
      "verify.design-metrics-failed",
    );
    const failureMetrics = (failed.details.failures as Array<{ metric: string }>).map((row) => row.metric);
    expect(failureMetrics).toContain("overflow.horizontal");
    expect(failureMetrics).toContain("card.borders.bottom");
    expect(failureMetrics).toContain("controls.buttonMdPx");
    const failCompare = readFileSync(join(harness, "evidence", "wf-metrics", "visual-compare", "index.html"), "utf8");
    expect(failCompare).toContain("Geometry &amp; Token Diff");
    expect(failCompare).toContain('class="metric-hard-fail"');
    expect(failCompare).toContain('class="metric-advisory"');
    expect(failCompare).toContain("badge.fontSizePx");

    prepareCaptures(harness, "wf-metrics", "att-adv", { prototype: true });
    writeText(join(harness, "evidence", "wf-metrics", "prototype", "att-adv", "design-metrics.json"), JSON.stringify(baseMetrics));
    writeText(
      join(harness, "evidence", "wf-metrics", "cp-1", "att-adv", "design-metrics.json"),
      JSON.stringify({
        ...baseMetrics,
        controls: { ...baseMetrics.controls, buttonMdPx: 32 },
        table: { headHeightPx: 34, rowHeightPx: 44 },
      }),
    );
    const advPkt = buildVerificationPacket({
      harnessRoot: harness,
      runId: "wf-metrics",
      cp: "CP1",
      observationPath: obs,
      attemptId: "att-adv",
      prototypeFile: proto,
      prototypeRevision: "p1",
      baseStatus: "feature-absent",
      baseReason: "New UI",
    });
    expect(advPkt.warnings.some((w) => w.includes("verify.design-metrics-advisory") && w.includes("table.rowHeightPx"))).toBe(true);
    const advPacketText = readFileSync(advPkt.packet_path, "utf8");
    expect(advPacketText).toContain("design_metrics: hard_failures=0, advisories=1");
    const advCompare = readFileSync(join(harness, "evidence", "wf-metrics", "visual-compare", "index.html"), "utf8");
    expect(advCompare).not.toContain('class="metric-hard-fail"');
    expect(advCompare).toContain('class="metric-advisory"');
    expect(advCompare).toContain("table.rowHeightPx");
    expect(advCompare).toContain("+4px");

    prepareCaptures(harness, "wf-metrics", "att-badjson", { prototype: true });
    writeText(join(harness, "evidence", "wf-metrics", "cp-1", "att-badjson", "design-metrics.json"), "{broken");
    expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: harness,
          runId: "wf-metrics",
          cp: "CP1",
          observationPath: obs,
          attemptId: "att-badjson",
          prototypeFile: proto,
          prototypeRevision: "p1",
          baseStatus: "feature-absent",
          baseReason: "New UI",
        }),
      "verify.invalid-input",
    );

    prepareCaptures(harness, "wf-metrics", "att-missing-borders", { prototype: true });
    writeText(join(harness, "evidence", "wf-metrics", "prototype", "att-missing-borders", "design-metrics.json"), JSON.stringify(baseMetrics));
    writeText(
      join(harness, "evidence", "wf-metrics", "cp-1", "att-missing-borders", "design-metrics.json"),
      JSON.stringify({ overflow: { scrollWidth: 1440, innerWidth: 1440 }, card: { borderRadiusPx: 6 } }),
    );
    const missingBorders = expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: harness,
          runId: "wf-metrics",
          cp: "CP1",
          observationPath: obs,
          attemptId: "att-missing-borders",
          prototypeFile: proto,
          prototypeRevision: "p1",
          baseStatus: "feature-absent",
          baseReason: "New UI",
        }),
      "verify.design-metrics-failed",
    );
    expect((missingBorders.details.failures as Array<{ metric: string }>).map((row) => row.metric)).toEqual([
      "card.borders.top",
      "card.borders.right",
      "card.borders.bottom",
      "card.borders.left",
    ]);

    prepareCaptures(harness, "wf-metrics", "att-accent-only", { prototype: true });
    writeText(
      join(harness, "evidence", "wf-metrics", "cp-1", "att-accent-only", "design-metrics.json"),
      JSON.stringify({ overflow: { scrollWidth: 1440, innerWidth: 1440 }, card: { borders: ["0px", "0px", "0px", "3px"] } }),
    );
    const accentOnly = buildVerificationPacket({
      harnessRoot: harness,
      runId: "wf-metrics",
      cp: "CP1",
      observationPath: obs,
      attemptId: "att-accent-only",
      prototypeFile: proto,
      prototypeRevision: "p1",
      baseStatus: "feature-absent",
      baseReason: "New UI",
    });
    expect(readFileSync(accentOnly.packet_path, "utf8")).toContain("design_metrics: hard_failures=0, advisories=0");

    initVerification({ harnessRoot: harness, runId: "wf-metrics-beh", surface: "behavioral" });
    writeText(join(harness, "evidence", "wf-metrics-beh", "cp-1", "att-b1", "design-metrics.json"), "{broken");
    const behPkt = buildVerificationPacket({
      harnessRoot: harness,
      runId: "wf-metrics-beh",
      cp: "CP1",
      observationPath: obs,
      attemptId: "att-b1",
    });
    expect(readFileSync(behPkt.packet_path, "utf8")).toContain("## Live Feature Invariants (Preserve Over Mock Data)");

    prepareCaptures(harness, "wf-metrics", "att-rgba-border", { prototype: true });
    writeText(join(harness, "evidence", "wf-metrics", "prototype", "att-rgba-border", "design-metrics.json"), JSON.stringify(baseMetrics));
    writeText(
      join(harness, "evidence", "wf-metrics", "cp-1", "att-rgba-border", "design-metrics.json"),
      JSON.stringify({
        ...baseMetrics,
        card: { borderRadiusPx: 6, borders: ["1px solid rgba(0, 0, 0, 0)", "1px solid #00000000", "1px solid rgb(0 0 0 / 0)", "1px solid #333"] },
      }),
    );
    const invisibleBorders = expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: harness,
          runId: "wf-metrics",
          cp: "CP1",
          observationPath: obs,
          attemptId: "att-rgba-border",
          prototypeFile: proto,
          prototypeRevision: "p1",
          baseStatus: "feature-absent",
          baseReason: "New UI",
        }),
      "verify.design-metrics-failed",
    );
    expect((invisibleBorders.details.failures as Array<{ metric: string }>).map((row) => row.metric)).toEqual([
      "card.borders.top",
      "card.borders.right",
      "card.borders.bottom",
    ]);

    prepareCaptures(harness, "wf-metrics", "att-string-metric", { prototype: true });
    writeText(
      join(harness, "evidence", "wf-metrics", "cp-1", "att-string-metric", "design-metrics.json"),
      JSON.stringify({ controls: { inputPx: "36px" } }),
    );
    expectVerificationError(
      () =>
        buildVerificationPacket({
          harnessRoot: harness,
          runId: "wf-metrics",
          cp: "CP1",
          observationPath: obs,
          attemptId: "att-string-metric",
          prototypeFile: proto,
          prototypeRevision: "p1",
          baseStatus: "feature-absent",
          baseReason: "New UI",
        }),
      "verify.invalid-input",
    );
  });
});
