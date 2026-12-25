import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  appendOwnerDecision,
  buildPacketIndex,
  buildViewDeeplinkPath,
  encodeViewRelPath,
  extractDecisions,
  extractPendingDecisions,
  pickPrimaryViewFile,
  readOwnerDecisions,
  renderViewMarkdown,
  resolveViewResource,
  resolveViewRoots,
  type ViewPacket,
  type ViewRefusal,
  type ViewResourceResult,
  type ViewRoot,
  type ViewRoots,
} from "../src/domains/view/index.js";
import { resolveIterationDir, resolveNotesDir } from "../src/kernel/path.js";
import { initVerification, recordVerification } from "../src/domains/workflow/verification.js";

const tempRoots: string[] = [];

afterEach(() => {
  for (const dir of tempRoots.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function makeHarness(): string {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "mstar-view-")));
  tempRoots.push(root);
  const harnessDir = join(root, ".mstar");
  mkdirSync(join(harnessDir, "notes"), { recursive: true });
  mkdirSync(join(harnessDir, "iterations"), { recursive: true });
  mkdirSync(join(harnessDir, "evidence"), { recursive: true });
  return harnessDir;
}

function writeFixture(harnessDir: string, relPath: string, content: string): void {
  const absolute = join(harnessDir, relPath);
  mkdirSync(dirname(absolute), { recursive: true });
  writeFileSync(absolute, content, "utf8");
}

const GOAL_CONTRACT = `---
revision: r2
confirmation_status: pending-owner-confirmation
prototype_path: prototypes/p2.html
prototype_revision: p2
decisions:
  - key: timeout-ux
    title: Payment Timeout Recovery UX
    prompt: Select how checkout behaves after a payment provider timeout.
    options:
      - id: A
        label: Inline retry banner
        recommended: true
      - id: B
        label: Modal dialog with countdown
        recommended: false
---
# Goal Contract

## Goals

- Keep checkout coherent on mobile.
`;

const DELIVERY_COMPASS = `---
iteration_id: iter-20261220-billing
decisions:
  - key: lock-direction
    title: Lock Billing v2 Direction
    prompt: Confirm delivery-compass.md to authorize Layer 2 PRs.
    options:
      - id: lock
        label: Lock direction
        recommended: true
---
# Delivery Compass

## Layers
`;

const EVIDENCE_MANIFEST = {
  version: 1,
  workflow_id: "20261222-checkout-verify",
  plan_id: "20261222-checkout-ui",
  plan_path: ".mstar/plans/20261222-checkout-ui.md",
  verification_surface: "visual+behavioral",
  verification_cadence: "async-sidecar",
  verdict: "on-track",
  goal_contract_revision: "r2",
  prototype_revision: "p2",
  base_sha: "4e8a91c",
  declared_checkpoints: ["CP1", "CP2"],
  attempts: [
    {
      attempt_id: "a1",
      cp: "CP1",
      cp_sha: "abc1234",
      verdict: "on-track",
      packet_path: "packets/cp1.md",
      report_path: null,
      summary: "ok",
      base_observation_path: "captures/base.png",
      cp_observation_path: "captures/cp1.png",
      counterexample: null,
      gap: null,
      reusable_l4_scope: null,
      recorded_at: "2026-12-22T10:00:00Z",
    },
  ],
  memos: [],
};

const OPEN_MEMO = `---
memo_id: memo-001
status: open
cp: CP1
verdict: goal-or-assumption-break
disposition: pending
---
# Steering Memo memo-001

## Finding

CP1 \u5728 390px \u5BBD\u5EA6\u4E0B\u53D1\u73B0 12px \u91CD\u53E0\uFF0C\u8BF7\u51B3\u5B9A\u4FEE\u590D\u6216\u8C41\u514D\u3002
`;

const RESOLVED_MEMO = `---
memo_id: memo-002
status: resolved
cp: CP2
verdict: on-track
disposition: fixed-and-reverified
---
# Steering Memo memo-002

## Finding

Resolved counterexample should not surface as a pending decision.
`;

function seedHarness(harnessDir: string): void {
  writeFixture(harnessDir, "notes/2026-12-23/demo-checkout/goal-contract.md", GOAL_CONTRACT);
  writeFixture(harnessDir, "notes/2026-12-23/demo-checkout/lead-design.md", "# Lead Design\n\n## Layout\n");
  writeFixture(harnessDir, "notes/2026-12-23/demo-checkout/00-overview.md", "# Overview\n");
  writeFixture(harnessDir, "notes/2026-12-23/demo-checkout/track-api.md", "# API Track\n");
  writeFixture(harnessDir, "notes/2026-12-23/demo-checkout/prototypes/p1.html", "<!doctype html><html><body>p1</body></html>\n");
  writeFixture(harnessDir, "notes/2026-12-23/demo-checkout/prototypes/p2.html", "<!doctype html><html><body>p2</body></html>\n");
  writeFixture(harnessDir, "notes/2026-12-23/demo-checkout/process.json", "{\"internal\":true}\n");

  writeFixture(harnessDir, "iterations/iter-20261220-billing/delivery-compass.md", DELIVERY_COMPASS);
  writeFixture(harnessDir, "iterations/iter-20261220-billing/prototypes/pricing-matrix.html", "<!doctype html><html></html>\n");
  writeFixture(harnessDir, "iterations/iter-20261220-billing/guides/rollout.md", "# Rollout Guide\n");
  writeFixture(harnessDir, "iterations/iter-20261220-billing/specs/invoicing.md", "# Invoicing Specification\n");
  writeFixture(harnessDir, "iterations/iter-20261220-billing/process.json", "{\"internal\":true}\n");

  writeFixture(harnessDir, "evidence/20261222-checkout-verify/manifest.json", JSON.stringify(EVIDENCE_MANIFEST, null, 2));
  writeFixture(harnessDir, "evidence/20261222-checkout-verify/digest.md", "# Verification Digest\n");
  writeFixture(harnessDir, "evidence/20261222-checkout-verify/steering/memo-001.md", OPEN_MEMO);
  writeFixture(harnessDir, "evidence/20261222-checkout-verify/steering/memo-002.md", RESOLVED_MEMO);
  writeFixture(harnessDir, "evidence/20261222-checkout-verify/captures/base.png", "fake-png-base");
  writeFixture(harnessDir, "evidence/20261222-checkout-verify/captures/cp1.png", "fake-png-cp1");
  writeFixture(harnessDir, "evidence/20261222-checkout-verify/packets/attempt-1.json", "{\"internal\":true}\n");
}

function packetFor(roots: ViewRoots, root: ViewRoot): ViewPacket {
  const packet = buildPacketIndex(roots).find((entry) => entry.root === root);
  if (!packet) throw new Error(`missing packet for root ${root}`);
  return packet;
}

function expectRefusal(result: ViewResourceResult, code: ViewRefusal["code"]): ViewRefusal {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error("expected a refusal");
  expect(result.refusal.status).toBe(403);
  expect(result.refusal.code).toBe(code);
  expect(result.refusal.path.length).toBeGreaterThan(0);
  expect(result.refusal.reason.length).toBeGreaterThan(0);
  expect(result.refusal.recovery.length).toBeGreaterThan(0);
  return result.refusal;
}

describe("resolveViewRoots", () => {
  test("resolves notes, iterations, and evidence from the harness without store.db", () => {
    const harnessDir = makeHarness();
    const roots = resolveViewRoots(harnessDir);

    expect(roots.notes).toBe(realpathSync(resolveNotesDir(harnessDir, { harnessDir })));
    expect(roots.iterations).toBe(realpathSync(resolveIterationDir(harnessDir)));
    expect(roots.evidence).toBe(realpathSync(join(harnessDir, "evidence")));
    expect(existsSync(join(harnessDir, "store.db"))).toBe(false);
  });
});

describe("buildPacketIndex", () => {
  test("assembles the notes anchor packet by convention and hides raw JSON files", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    const roots = resolveViewRoots(harnessDir);
    const packet = packetFor(roots, "notes");

    expect(packet.bundleId.length).toBeGreaterThan(0);
    expect(packet.title.length).toBeGreaterThan(0);
    expect(packet.relPath).toBe("2026-12-23/demo-checkout");
    expect(packet.bundleDir).toBe(realpathSync(join(harnessDir, "notes/2026-12-23/demo-checkout")));

    const files = new Map(packet.files.map((file) => [file.relPath, file]));
    for (const expected of [
      "goal-contract.md",
      "lead-design.md",
      "00-overview.md",
      "track-api.md",
      "prototypes/p1.html",
      "prototypes/p2.html",
    ]) {
      expect(files.has(expected)).toBe(true);
    }
    expect(files.get("goal-contract.md")?.kind).toBe("markdown");
    expect(files.get("prototypes/p1.html")?.kind).toBe("prototype");
    expect(files.get("prototypes/p1.html")?.revision).toBe("p1");
    expect(files.get("prototypes/p2.html")?.revision).toBe("p2");
    expect(packet.files.some((file) => file.relPath.endsWith(".json"))).toBe(false);
  });

  test("assembles the iterations package by convention and hides raw JSON files", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    const roots = resolveViewRoots(harnessDir);
    const packet = packetFor(roots, "iterations");

    expect(packet.relPath).toBe("iter-20261220-billing");
    const files = new Map(packet.files.map((file) => [file.relPath, file]));
    for (const expected of [
      "delivery-compass.md",
      "prototypes/pricing-matrix.html",
      "guides/rollout.md",
      "specs/invoicing.md",
    ]) {
      expect(files.has(expected)).toBe(true);
    }
    expect(files.get("prototypes/pricing-matrix.html")?.kind).toBe("prototype");
    expect(packet.files.some((file) => file.relPath.endsWith(".json"))).toBe(false);
  });

  test("parses evidence manifest metadata while hiding every raw JSON file and keeping out-of-root pointers visible", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    const roots = resolveViewRoots(harnessDir);
    const packet = packetFor(roots, "evidence");

    expect(packet.relPath).toBe("20261222-checkout-verify");
    expect(packet.files.some((file) => file.relPath.endsWith(".json"))).toBe(false);
    const files = new Map(packet.files.map((file) => [file.relPath, file]));
    expect(files.has("digest.md")).toBe(true);
    expect(files.has("steering/memo-001.md")).toBe(true);
    expect(files.get("captures/base.png")?.kind).toBe("image");
    expect(files.get("captures/cp1.png")?.kind).toBe("image");
    expect(files.has("manifest.json")).toBe(false);

    expect(packet.evidence?.verdict).toBe("on-track");
    expect(packet.evidence?.verificationSurface).toBe("visual+behavioral");
    expect(packet.evidence?.verificationCadence).toBe("async-sidecar");
    expect(packet.evidence?.baseSha).toBe("4e8a91c");
    expect(packet.evidence?.checkpoints).toEqual(["CP1", "CP2"]);
    expect(packet.evidence?.goalContractRevision).toBe("r2");
    expect(packet.evidence?.prototypeRevision).toBe("p2");
    expect(packet.evidence?.planPath).toBe(".mstar/plans/20261222-checkout-ui.md");
  });

  test("includes evidence bundles that hold review files without manifest.json", () => {
    const harnessDir = makeHarness();
    writeFixture(harnessDir, "evidence/20261222-no-manifest/review/qc1.md", "# Review QC\n");
    const roots = resolveViewRoots(harnessDir);
    const packet = buildPacketIndex(roots).find((entry) => entry.root === "evidence");
    expect(packet?.relPath).toBe("20261222-no-manifest");
    expect(packet?.evidence).toBeUndefined();
    expect(packet?.files.some((file) => file.relPath === "review/qc1.md" && file.kind === "markdown")).toBe(true);
  });

  test("skips symlinked title, manifest, and steering files so outside content never enters packet metadata", () => {
    const harnessDir = makeHarness();
    const rootDir = dirname(harnessDir);
    const outsideTitle = join(rootDir, "outside-title.md");
    writeFileSync(outsideTitle, "# OUTSIDE-SECRET\n", "utf8");
    writeFixture(harnessDir, "notes/2026-12-23/demo-checkout/lead-design.md", "# Lead Design\n");
    mkdirSync(join(harnessDir, "notes/2026-12-23/demo-checkout"), { recursive: true });
    symlinkSync(outsideTitle, join(harnessDir, "notes/2026-12-23/demo-checkout/goal-contract.md"));

    const roots = resolveViewRoots(harnessDir);
    const notes = packetFor(roots, "notes");
    expect(notes.title).not.toContain("OUTSIDE-SECRET");
    expect(notes.title).toBe("2026-12-23/demo-checkout");
    expect(notes.files.some((file) => file.relPath === "goal-contract.md")).toBe(false);

    const outsideManifest = join(rootDir, "outside-manifest.json");
    writeFileSync(outsideManifest, JSON.stringify({ verdict: "OUTSIDE-SECRET" }), "utf8");
    writeFixture(harnessDir, "evidence/20261222-checkout-verify/digest.md", "# Digest\n");
    mkdirSync(join(harnessDir, "evidence/20261222-checkout-verify"), { recursive: true });
    symlinkSync(outsideManifest, join(harnessDir, "evidence/20261222-checkout-verify/manifest.json"));
    expect(packetFor(roots, "evidence").evidence).toBeUndefined();

    const harnessDir2 = makeHarness();
    seedHarness(harnessDir2);
    const outsideMemo = join(dirname(harnessDir2), "outside-memo.md");
    writeFileSync(outsideMemo, OPEN_MEMO.replace("memo_id: memo-001", "memo_id: memo-evil"), "utf8");
    mkdirSync(join(harnessDir2, "evidence/20261222-checkout-verify/steering"), { recursive: true });
    symlinkSync(outsideMemo, join(harnessDir2, "evidence/20261222-checkout-verify/steering/memo-evil.md"));
    const roots2 = resolveViewRoots(harnessDir2);
    const steering = extractPendingDecisions(packetFor(roots2, "evidence")).filter((decision) => decision.kind === "steering");
    expect(steering.some((decision) => decision.decisionKey === "steering:memo-evil")).toBe(false);
    expect(steering.some((decision) => decision.decisionKey === "steering:memo-001")).toBe(true);
  });

  test("orders notes, iterations, evidence, and the combined index newest-first by date, mtime, then relPath", () => {
    const harnessDir = makeHarness();
    const addBundle = (relDir: string, fileRel: string, content: string, mtimeMs: number): void => {
      writeFixture(harnessDir, `${relDir}/${fileRel}`, content);
      const when = new Date(mtimeMs);
      utimesSync(join(harnessDir, `${relDir}/${fileRel}`), when, when);
      utimesSync(join(harnessDir, relDir), when, when);
    };

    addBundle("notes/2026-12-20/old", "lead-design.md", "# Old\n", 1_000);
    addBundle("notes/2026-12-23/new", "lead-design.md", "# New\n", 5_000);
    addBundle("notes/2026-12-21/aaa", "lead-design.md", "# Aaa\n", 1_000);
    addBundle("notes/2026-12-21/mmm", "lead-design.md", "# Mmm\n", 3_000);
    addBundle("notes/2026-12-21/zzz", "lead-design.md", "# Zzz\n", 1_000);
    addBundle("iterations/iter-20261220-billing", "delivery-compass.md", "# Billing\n", 2_000);
    addBundle("iterations/iter-20261222-checkout", "delivery-compass.md", "# Checkout\n", 5_000);
    addBundle("evidence/20261222-checkout-verify", "digest.md", "# Verify\n", 3_000);
    addBundle("evidence/20261223-latest", "digest.md", "# Latest\n", 4_000);

    const roots = resolveViewRoots(harnessDir);
    const packets = buildPacketIndex(roots);
    const relPaths = (root: ViewRoot): string[] =>
      packets.filter((packet) => packet.root === root).map((packet) => packet.relPath);

    expect(relPaths("notes")).toEqual([
      "2026-12-23/new",
      "2026-12-21/mmm",
      "2026-12-21/zzz",
      "2026-12-21/aaa",
      "2026-12-20/old",
    ]);
    expect(relPaths("iterations")).toEqual(["iter-20261222-checkout", "iter-20261220-billing"]);
    expect(relPaths("evidence")).toEqual(["20261223-latest", "20261222-checkout-verify"]);
    expect(packets.map((packet) => `${packet.root}:${packet.relPath}`)).toEqual([
      "notes:2026-12-23/new",
      "evidence:20261223-latest",
      "iterations:iter-20261222-checkout",
      "evidence:20261222-checkout-verify",
      "notes:2026-12-21/mmm",
      "notes:2026-12-21/zzz",
      "notes:2026-12-21/aaa",
      "iterations:iter-20261220-billing",
      "notes:2026-12-20/old",
    ]);
  });

  test("indexes standalone dated Markdown notes alongside directory bundles with a browse-only marker", () => {
    const harnessDir = makeHarness();
    writeFixture(harnessDir, "notes/2026-12-23/lead-design.md", "# `mstar view` v1.1 Polish\n\nBody\n");
    writeFixture(harnessDir, "notes/2026-12-23/demo/lead-design.md", "# Demo Bundle\n");
    writeFixture(harnessDir, "notes/2026-12-23/notes.txt", "not markdown\n");

    const roots = resolveViewRoots(harnessDir);
    const notes = buildPacketIndex(roots).filter((packet) => packet.root === "notes");
    const standalone = notes.find((packet) => packet.relPath === "2026-12-23/lead-design.md");
    expect(standalone).toBeDefined();
    expect(standalone?.standalone).toBe(true);
    expect(standalone?.bundleId).toBe("notes:2026-12-23/lead-design.md");
    expect(standalone?.title).toBe("mstar view v1.1 Polish");
    expect(standalone?.bundleDir).toBe(realpathSync(join(harnessDir, "notes/2026-12-23")));
    expect(standalone?.files).toEqual([{ relPath: "lead-design.md", kind: "markdown" }]);

    const directoryBundle = notes.find((packet) => packet.relPath === "2026-12-23/demo");
    expect(directoryBundle?.standalone).toBeUndefined();
    expect(notes.some((packet) => packet.relPath.endsWith("notes.txt"))).toBe(false);
  });
  test("indexes standalone Markdown notes only under date-shaped notes directories", () => {
    const harnessDir = makeHarness();
    writeFixture(harnessDir, "notes/2026-12-23/kept.md", "# Kept Note\n");
    writeFixture(harnessDir, "notes/templates/template.md", "# Template Note\n");
    writeFixture(harnessDir, "notes/archive/old.md", "# Archived Note\n");

    const packets = buildPacketIndex(resolveViewRoots(harnessDir));
    const notes = packets.filter((packet) => packet.root === "notes");
    expect(notes.find((packet) => packet.relPath === "2026-12-23/kept.md")?.standalone).toBe(true);
    expect(notes.some((packet) => packet.relPath === "templates/template.md")).toBe(false);
    expect(notes.some((packet) => packet.relPath === "archive/old.md")).toBe(false);
  });

  test("excludes date-directory owner-decisions.md receipt logs from standalone notes", () => {
    const harnessDir = makeHarness();
    writeFixture(harnessDir, "notes/2026-12-23/owner-decisions.md", "# Owner Decisions\n");
    writeFixture(harnessDir, "notes/2026-12-23/note.md", "# Note\n");

    const notes = buildPacketIndex(resolveViewRoots(harnessDir)).filter((packet) => packet.root === "notes");
    expect(notes.some((packet) => packet.relPath === "2026-12-23/owner-decisions.md")).toBe(false);
    expect(notes.some((packet) => packet.relPath === "2026-12-23/note.md" && packet.standalone === true)).toBe(true);
  });

  test("excludes owner-decisions.md from bundle file lists under notes and evidence", () => {
    const harnessDir = makeHarness();
    writeFixture(harnessDir, "notes/2026-12-23/bundle/goal-contract.md", GOAL_CONTRACT);
    writeFixture(harnessDir, "notes/2026-12-23/bundle/owner-decisions.md", "# Owner Decisions\n");
    writeFixture(harnessDir, "notes/2026-12-23/bundle/nested/owner-decisions.md", "# Nested\n");
    writeFixture(harnessDir, "evidence/20261223-bundle/digest.md", "# Digest\n");
    writeFixture(harnessDir, "evidence/20261223-bundle/owner-decisions.md", "# Owner Decisions\n");

    const packets = buildPacketIndex(resolveViewRoots(harnessDir));
    const notesBundle = packets.find((packet) => packet.root === "notes" && packet.relPath === "2026-12-23/bundle");
    const evidenceBundle = packets.find((packet) => packet.root === "evidence" && packet.relPath === "20261223-bundle");
    expect(notesBundle?.files.some((file) => file.relPath === "goal-contract.md")).toBe(true);
    expect(notesBundle?.files.some((file) => file.relPath.endsWith("owner-decisions.md"))).toBe(false);
    expect(evidenceBundle?.files.some((file) => file.relPath === "digest.md")).toBe(true);
    expect(evidenceBundle?.files.some((file) => file.relPath.endsWith("owner-decisions.md"))).toBe(false);
  });

  test("does not index standalone notes that symlink outside the notes root", () => {
    const harnessDir = makeHarness();
    const outsideRoot = mkdtempSync(join(tmpdir(), "mstar-view-outside-"));
    tempRoots.push(outsideRoot);
    const outsideFile = join(outsideRoot, "escape.md");
    writeFileSync(outsideFile, "# Outside Secret\n", "utf8");
    mkdirSync(join(harnessDir, "notes/2026-12-23"), { recursive: true });
    symlinkSync(outsideFile, join(harnessDir, "notes/2026-12-23/escape.md"));
    writeFixture(harnessDir, "notes/2026-12-23/inside.md", "# Inside Note\n");

    const packets = buildPacketIndex(resolveViewRoots(harnessDir));
    expect(packets.some((packet) => packet.relPath === "2026-12-23/escape.md")).toBe(false);
    expect(
      packets.some((packet) => packet.relPath === "2026-12-23/inside.md" && packet.standalone === true),
    ).toBe(true);
  });

  test("excludes nested .mstar directories from packet file collection", () => {
    const harnessDir = makeHarness();
    writeFixture(harnessDir, "evidence/20261223-real/digest.md", "# Digest\n");
    writeFixture(harnessDir, "evidence/20261223-real/fixture/real.png", "fake-png");
    writeFixture(harnessDir, "evidence/20261223-real/fixture/.mstar/captures/fake.png", "fake-png");
    writeFixture(harnessDir, "evidence/20261223-real/fixture/.mstar/prototypes/p9.html", "<!doctype html><html></html>\n");
    writeFixture(harnessDir, "notes/2026-12-23/bundle/nested/.mstar/leak.md", "# Leak\n");
    writeFixture(harnessDir, "notes/2026-12-23/.mstar/bundle-leak/leak.md", "# Leak\n");

    const roots = resolveViewRoots(harnessDir);
    const packets = buildPacketIndex(roots);
    for (const packet of packets) {
      expect(packet.relPath.split("/")).not.toContain(".mstar");
      expect(packet.files.some((file) => file.relPath.split("/").includes(".mstar"))).toBe(false);
    }
    const evidence = packets.find((packet) => packet.relPath === "20261223-real");
    expect(evidence?.files.some((file) => file.relPath === "fixture/real.png")).toBe(true);
  });

  test("excludes .MSTAR and Owner-Decisions.md case-insensitively during packet indexing", () => {
    const harnessDir = makeHarness();
    writeFixture(harnessDir, "notes/2026-12-23/Owner-Decisions.md", "# Generated Log\n");
    writeFixture(harnessDir, "notes/2026-12-23/.MSTAR/hidden/leak.md", "# Hidden\n");
    writeFixture(harnessDir, "notes/2026-12-23/bundle/goal-contract.md", GOAL_CONTRACT);
    writeFixture(harnessDir, "notes/2026-12-23/bundle/Owner-Decisions.md", "# Owner Decisions\n");
    writeFixture(harnessDir, "notes/2026-12-23/bundle/.MSTAR/secret.md", "# Secret\n");

    const packets = buildPacketIndex(resolveViewRoots(harnessDir));
    expect(packets.some((packet) => packet.relPath.toLowerCase().includes(".mstar"))).toBe(false);
    expect(packets.some((packet) => packet.relPath.toLowerCase().endsWith("owner-decisions.md"))).toBe(false);
    const bundle = packets.find((packet) => packet.relPath === "2026-12-23/bundle");
    expect(bundle?.files.map((file) => file.relPath)).toEqual(["goal-contract.md"]);
  });

  test("orders packet files so the smart entry document is first", () => {
    const harnessDir = makeHarness();
    const cases: Array<{ slug: string; files: string[]; expected: string }> = [
      {
        slug: "goal-first",
        files: ["00-overview.md", "delivery-compass.md", "goal-contract.md", "digest.md"],
        expected: "goal-contract.md",
      },
      {
        slug: "overview-first",
        files: ["delivery-compass.md", "00-overview.md", "report.md"],
        expected: "00-overview.md",
      },
      {
        slug: "compass-first",
        files: ["direction-lock.md", "delivery-compass.md", "digest.md"],
        expected: "delivery-compass.md",
      },
      {
        slug: "lock-first",
        files: ["digest.md", "direction-lock.md"],
        expected: "direction-lock.md",
      },
      {
        slug: "digest-first",
        files: ["report.md", "assignments/task-1.md", "digest.md", "zeta.md"],
        expected: "digest.md",
      },
      {
        slug: "report-first",
        files: ["assignments/task-1.md", "zeta.md", "report.md"],
        expected: "report.md",
      },
      {
        slug: "top-level-first",
        files: ["assignments/task-1.md", "beta.md", "alpha.md"],
        expected: "alpha.md",
      },
      {
        slug: "markdown-fallback",
        files: ["guides/rollout.md", "assignments/task-1.md"],
        expected: "assignments/task-1.md",
      },
    ];
    for (const item of cases) {
      for (const file of item.files) {
        writeFixture(harnessDir, `notes/2026-12-23/${item.slug}/${file}`, "# Title\n");
      }
    }

    const roots = resolveViewRoots(harnessDir);
    const byRelPath = new Map(
      buildPacketIndex(roots)
        .filter((packet) => packet.root === "notes")
        .map((packet) => [packet.relPath, packet]),
    );
    for (const item of cases) {
      expect(byRelPath.get(`2026-12-23/${item.slug}`)?.files[0]?.relPath).toBe(item.expected);
    }
  });

  test("extracts clean H1 titles from overview, report, direction-lock, and standalone note files", () => {
    const harnessDir = makeHarness();
    writeFixture(harnessDir, "notes/2026-12-23/t-overview/00-overview.md", "# `Overview` Title\n");
    writeFixture(harnessDir, "notes/2026-12-23/t-report/report.md", "# Report `v2`\n");
    writeFixture(harnessDir, "notes/2026-12-23/t-lock/direction-lock.md", "# Direction `Lock`\n");
    writeFixture(harnessDir, "notes/2026-12-23/standalone-title.md", "# `Standalone` Note\n");

    const roots = resolveViewRoots(harnessDir);
    const byRelPath = new Map(
      buildPacketIndex(roots)
        .filter((packet) => packet.root === "notes")
        .map((packet) => [packet.relPath, packet]),
    );
    expect(byRelPath.get("2026-12-23/t-overview")?.title).toBe("Overview Title");
    expect(byRelPath.get("2026-12-23/t-report")?.title).toBe("Report v2");
    expect(byRelPath.get("2026-12-23/t-lock")?.title).toBe("Direction Lock");
    expect(byRelPath.get("2026-12-23/standalone-title.md")?.title).toBe("Standalone Note");
  });

  test("falls back to the latest attempt verdict when the evidence manifest has no top-level verdict", () => {
    const harnessDir = makeHarness();
    const manifestWithoutVerdict: Record<string, unknown> = { ...EVIDENCE_MANIFEST };
    delete manifestWithoutVerdict.verdict;
    manifestWithoutVerdict.attempts = [
      { attempt_id: "a1", cp: "CP1", verdict: "goal-or-assumption-break" },
      { attempt_id: "a2", cp: "CP2", verdict: "on-track" },
    ];
    const manifestWithTopLevel: Record<string, unknown> = {
      ...manifestWithoutVerdict,
      verdict: "passed",
    };
    const manifestWithoutAnyVerdict: Record<string, unknown> = { ...manifestWithoutVerdict, attempts: [] };

    writeFixture(harnessDir, "evidence/20261223-attempts/manifest.json", JSON.stringify(manifestWithoutVerdict));
    writeFixture(harnessDir, "evidence/20261223-attempts/digest.md", "# Attempts\n");
    writeFixture(harnessDir, "evidence/20261223-top/manifest.json", JSON.stringify(manifestWithTopLevel));
    writeFixture(harnessDir, "evidence/20261223-top/digest.md", "# Top\n");
    writeFixture(harnessDir, "evidence/20261223-none/manifest.json", JSON.stringify(manifestWithoutAnyVerdict));
    writeFixture(harnessDir, "evidence/20261223-none/digest.md", "# None\n");

    const roots = resolveViewRoots(harnessDir);
    const byRelPath = new Map(
      buildPacketIndex(roots)
        .filter((packet) => packet.root === "evidence")
        .map((packet) => [packet.relPath, packet]),
    );
    expect(byRelPath.get("20261223-attempts")?.evidence?.verdict).toBe("on-track");
    expect(byRelPath.get("20261223-top")?.evidence?.verdict).toBe("passed");
    expect(byRelPath.get("20261223-none")?.evidence?.verdict).toBeUndefined();
  });

  test("extracts base_status and base_reason from manifest while leaving missing fields undefined for historical bundles", () => {
    const harnessDir = makeHarness();
    const greenfieldManifest = {
      ...EVIDENCE_MANIFEST,
      base_status: "feature-absent",
      base_reason: "Workbench route did not exist at base commit.",
    };
    const historicalManifest = { ...EVIDENCE_MANIFEST };
    writeFixture(harnessDir, "evidence/20261223-greenfield/manifest.json", JSON.stringify(greenfieldManifest));
    writeFixture(harnessDir, "evidence/20261223-greenfield/digest.md", "# Greenfield\n");
    writeFixture(harnessDir, "evidence/20261223-historical/manifest.json", JSON.stringify(historicalManifest));
    writeFixture(harnessDir, "evidence/20261223-historical/digest.md", "# Historical\n");

    const byRelPath = new Map(
      buildPacketIndex(resolveViewRoots(harnessDir))
        .filter((packet) => packet.root === "evidence")
        .map((packet) => [packet.relPath, packet]),
    );
    expect(byRelPath.get("20261223-greenfield")?.evidence?.baseStatus).toBe("feature-absent");
    expect(byRelPath.get("20261223-greenfield")?.evidence?.baseReason).toBe(
      "Workbench route did not exist at base commit.",
    );
    expect(byRelPath.get("20261223-historical")?.evidence?.baseStatus).toBeUndefined();
    expect(byRelPath.get("20261223-historical")?.evidence?.baseReason).toBeUndefined();
  });
});

describe("renderViewMarkdown", () => {
  test("renders offline GFM, returns frontmatter data without injecting a card, heading TOC, and language-tagged code blocks", () => {
    const harnessDir = makeHarness();
    const roots = resolveViewRoots(harnessDir);
    const document = renderViewMarkdown({
      roots,
      root: "notes",
      relPath: "2026-12-23/demo-checkout/lead-design.md",
      source: `---
revision: r2
status: ready-for-review
---
# Lead Design

## Layout Architecture

| Layer | Status |
| --- | --- |
| L1 | Merged |

### Sticky Clearance Guard

\`\`\`ts
const gap = 12;
\`\`\`
`,
    });

    expect(document.frontmatter).toEqual({ revision: "r2", status: "ready-for-review" });
    expect(document.html).not.toContain("<details");
    expect(document.html).not.toContain("frontmatter");
    expect(document.html).not.toContain("ready-for-review");

    const layout = document.toc.find((entry) => entry.id === "layout-architecture");
    expect(layout?.text).toBe("Layout Architecture");
    expect(layout?.depth).toBe(2);
    const guard = document.toc.find((entry) => entry.id === "sticky-clearance-guard");
    expect(guard?.text).toBe("Sticky Clearance Guard");
    expect(guard?.depth).toBe(3);
    expect(document.html).toContain('id="layout-architecture"');

    expect(document.html).toContain('<div class="table-wrap"><table');
    expect(document.html).toContain("</table></div>");
    expect(document.html).toContain("<th");
    expect(document.html).toContain("<td");
    expect(document.html).toContain("Merged");
    expect(document.html).toContain("<pre");
    expect(document.html).toMatch(/<code[^>]*(language-ts|data-lang="ts")/);
  });

  test("renders blocked external links with data-blocked-url while keeping blocked images as blocked-resource", () => {
    const harnessDir = makeHarness();
    const roots = resolveViewRoots(harnessDir);
    const document = renderViewMarkdown({
      roots,
      root: "notes",
      relPath: "2026-12-23/demo-checkout/lead-design.md",
      source: [
        "[Secure](https://example.com/a?x=1&y=2)",
        "",
        "[Plain](http://example.org/b)",
        "",
        "[SchemeRel](//cdn.example.net/c)",
        "",
        "[RefLink][ext]",
        "",
        "![RemoteImg](https://example.com/pic.png)",
        "",
        "[ext]: https://example.net/ref",
      ].join("\n"),
    });

    expect(document.html).toContain('<span class="blocked-link" data-blocked-url="https://example.com/a?x=1&amp;y=2">Secure</span>');
    expect(document.html).toContain('<span class="blocked-link" data-blocked-url="http://example.org/b">Plain</span>');
    expect(document.html).toContain('<span class="blocked-link" data-blocked-url="//cdn.example.net/c">SchemeRel</span>');
    expect(document.html).toContain('<span class="blocked-link" data-blocked-url="https://example.net/ref">RefLink</span>');
    expect(document.html).toContain('<span class="blocked-resource">RemoteImg</span>');
    expect(document.html).not.toContain("<a ");
    expect(document.html).not.toContain("<img ");
    expect(document.links.filter((link) => link.kind === "blocked")).toHaveLength(5);
  });

  test("rewrites intra-root and cross-root links and blocks out-of-root and remote image sources", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    const roots = resolveViewRoots(harnessDir);
    const document = renderViewMarkdown({
      roots,
      root: "notes",
      relPath: "2026-12-23/demo-checkout/lead-design.md",
      source: [
        "# Lead Design",
        "",
        "![Diagram](captures/layout.png)",
        "",
        "See [Goal](./goal-contract.md).",
        "",
        "See [Evidence](../../../evidence/20261222-checkout-verify/digest.md).",
        "",
        "Blocked [Plan](../../../plans/20261222-checkout-ui.md).",
        "",
        "![Remote](https://example.com/x.png)",
      ].join("\n"),
    });

    const goalLink = document.links.find((link) => link.raw.includes("goal-contract.md"));
    expect(goalLink?.kind).toBe("internal");
    expect(goalLink?.root).toBe("notes");
    expect(goalLink?.relPath).toBe("2026-12-23/demo-checkout/goal-contract.md");

    const evidenceLink = document.links.find((link) => link.raw.includes("digest.md"));
    expect(evidenceLink?.kind).toBe("internal");
    expect(evidenceLink?.root).toBe("evidence");
    expect(evidenceLink?.relPath).toBe("20261222-checkout-verify/digest.md");

    const imageLink = document.links.find((link) => link.raw.includes("captures/layout.png"));
    expect(imageLink?.kind).toBe("internal");
    expect(imageLink?.root).toBe("notes");
    expect(imageLink?.relPath).toBe("2026-12-23/demo-checkout/captures/layout.png");

    const planLink = document.links.find((link) => link.raw.includes("plans/20261222-checkout-ui.md"));
    expect(planLink?.kind).toBe("blocked");

    const remoteImage = document.links.find((link) => link.raw.includes("example.com"));
    expect(remoteImage?.kind).toBe("blocked");

    expect(document.html).not.toContain('src="captures/layout.png"');
    expect(document.html).not.toContain('href="../../../plans/20261222-checkout-ui.md"');
    expect(document.html).not.toContain('src="https://example.com/x.png"');
    expect(document.html).not.toContain("src='https://example.com/x.png'");
  });

  test("preserves query and fragment suffixes when rewriting internal links", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    const roots = resolveViewRoots(harnessDir);
    const document = renderViewMarkdown({
      roots,
      root: "notes",
      relPath: "2026-12-23/demo-checkout/lead-design.md",
      source: [
        "# Lead Design",
        "",
        "[Layout](lead-design.md#layout-architecture)",
        "",
        "![Shot](captures/layout.png?w=1#top)",
      ].join("\n"),
    });

    expect(document.html).toContain('href="/view/notes/2026-12-23/demo-checkout/lead-design.md#layout-architecture"');
    expect(document.html).toContain('src="/view/notes/2026-12-23/demo-checkout/captures/layout.png?w=1#top"');
  });

  test("renders reference-style links and images and GFM task-list checked state", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    const roots = resolveViewRoots(harnessDir);
    const document = renderViewMarkdown({
      roots,
      root: "notes",
      relPath: "2026-12-23/demo-checkout/lead-design.md",
      source: [
        "# Lead Design",
        "",
        "[Goal][g]",
        "",
        "![Diagram][img]",
        "",
        "- [x] done",
        "- [ ] todo",
        "",
        "[g]: goal-contract.md",
        "[img]: captures/layout.png",
      ].join("\n"),
    });

    expect(document.html).toContain('<a href="/view/notes/2026-12-23/demo-checkout/goal-contract.md">Goal</a>');
    expect(document.html).toContain('<img src="/view/notes/2026-12-23/demo-checkout/captures/layout.png" alt="Diagram">');
    expect(document.html).toContain('<input type="checkbox" disabled checked>');
    expect(document.html).toContain('<input type="checkbox" disabled>');
    expect(document.links.some((link) => link.kind === "internal" && link.relPath === "2026-12-23/demo-checkout/goal-contract.md")).toBe(true);
    expect(document.links.some((link) => link.kind === "internal" && link.relPath === "2026-12-23/demo-checkout/captures/layout.png")).toBe(true);
  });

  test("blocks nested .mstar links and leading-whitespace javascript schemes", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    writeFixture(harnessDir, "notes/2026-12-23/demo-checkout/.mstar/secret.md", "# Secret\n");
    const roots = resolveViewRoots(harnessDir);
    const document = renderViewMarkdown({
      roots,
      root: "notes",
      relPath: "2026-12-23/demo-checkout/lead-design.md",
      source: [
        "[secret](./.mstar/secret.md)",
        "",
        "[Click](<  javascript:alert(1)>)",
      ].join("\n"),
    });

    const secretLink = document.links.find((link) => link.raw === "./.mstar/secret.md");
    expect(secretLink?.kind).toBe("blocked");
    const jsLink = document.links.find((link) => link.raw.includes("javascript:alert(1)"));
    expect(jsLink?.kind).toBe("blocked");
    expect(document.html).not.toContain("<a ");
  });
});

describe("extractPendingDecisions", () => {
  test("extracts authored choice decisions from goal-contract frontmatter", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    const roots = resolveViewRoots(harnessDir);
    const packet = packetFor(roots, "notes");
    const pending = extractPendingDecisions(packet);
    const choice = pending.find((decision) => decision.decisionKey === "timeout-ux");

    expect(choice?.kind).toBe("choice");
    expect(choice?.bundleId).toBe(packet.bundleId);
    expect(choice?.title).toBe("Payment Timeout Recovery UX");
    expect(choice?.prompt).toBe("Select how checkout behaves after a payment provider timeout.");
    expect(choice?.options.map((option) => option.id)).toEqual(["A", "B"]);
    expect(choice?.options.find((option) => option.id === "A")?.label).toBe("Inline retry banner");
    expect(choice?.options.find((option) => option.id === "A")?.recommended).toBe(true);
    expect(choice?.options.find((option) => option.id === "B")?.recommended).toBe(false);
  });

  test("returns no decisions for iteration packets and never reads their owner-decisions.md", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    const iteration = packetFor(resolveViewRoots(harnessDir), "iterations");
    const outside = join(dirname(harnessDir), "outside-iteration-decisions.md");
    writeFileSync(outside, "## Owner decision\n", "utf8");
    symlinkSync(outside, join(iteration.bundleDir, "owner-decisions.md"));

    expect(extractDecisions(iteration)).toEqual([]);
    expect(extractPendingDecisions(iteration)).toEqual([]);
  });

  test("keeps standalone dated notes browse-only without reading a shared owner-decisions.md", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    writeFixture(harnessDir, "notes/2026-12-23/standalone-note.md", "# Standalone Note\n");
    const roots = resolveViewRoots(harnessDir);
    const standalone = buildPacketIndex(roots).find(
      (packet) => packet.root === "notes" && packet.relPath === "2026-12-23/standalone-note.md",
    );
    expect(standalone?.standalone).toBe(true);
    if (!standalone) throw new Error("expected standalone note packet");
    const outside = join(dirname(harnessDir), "outside-standalone-decisions.md");
    writeFileSync(outside, "## Owner decision\n", "utf8");
    symlinkSync(outside, join(standalone.bundleDir, "owner-decisions.md"));

    expect(extractDecisions(standalone)).toEqual([]);
    expect(extractPendingDecisions(standalone)).toEqual([]);
  });

  test("extracts open steering memos verbatim while ignoring resolved memos", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    const roots = resolveViewRoots(harnessDir);

    const steering = extractPendingDecisions(packetFor(roots, "evidence")).filter(
      (decision) => decision.kind === "steering",
    );
    expect(steering.length).toBe(1);
    expect(steering[0].prompt).toContain("CP1 \u5728 390px \u5BBD\u5EA6\u4E0B\u53D1\u73B0 12px \u91CD\u53E0\uFF0C\u8BF7\u51B3\u5B9A\u4FEE\u590D\u6216\u8C41\u514D\u3002");
    expect(steering[0].prompt).not.toContain("Resolved counterexample");
    expect(steering[0].options.length).toBeGreaterThanOrEqual(2);
    expect(steering[0].options.map((option) => option.id)).toEqual(["fix-reverify", "owner-waive", "reopen-plan"]);
  });

  test("extractDecisions extracts Finding from a zh-rendered steering memo created by recordVerification", () => {
    const harnessDir = makeHarness();
    const isolatedHome = realpathSync(mkdtempSync(join(tmpdir(), "mstar-view-zh-memo-home-")));
    tempRoots.push(isolatedHome);
    const counterexample = "\u7ED3\u8D26\u6309\u94AE\u5728\u79FB\u52A8\u7AEF\u88AB\u906E\u6321\uFF0C\u65E0\u6CD5\u70B9\u51FB\u3002";

    initVerification({
      harnessRoot: harnessDir,
      workflowId: "wf-zh-memo",
      goal: "### Goal\n\nKeep mobile checkout button clickable.\n",
      cwd: harnessDir,
      lang: "zh",
      userHome: isolatedHome,
      env: {},
    });
    const recorded = recordVerification({
      harnessRoot: harnessDir,
      workflowId: "wf-zh-memo",
      cp: "CP1",
      cpSha: "sha-zh-1",
      verdict: "impl-drift",
      summary: "\u53D1\u73B0\u6309\u94AE\u906E\u6321",
      counterexample,
      cwd: harnessDir,
      lang: "zh",
      userHome: isolatedHome,
      env: {},
    });
    expect(recorded.memo?.status).toBe("open");
    const memoPath = join(harnessDir, "evidence", "wf-zh-memo", "steering", `${recorded.memo!.memo_id}.md`);
    const memoContent = readFileSync(memoPath, "utf8");
    expect(memoContent).toContain("## Finding");
    expect(memoContent).toContain("\u7EA0\u504F\u5907\u5FD8\u5F55");
    expect(memoContent).toContain("## \u8BC1\u636E\u6307\u9488");

    const roots = resolveViewRoots(harnessDir);
    const evidencePacket = buildPacketIndex(roots).find(
      (packet) => packet.root === "evidence" && packet.relPath === "wf-zh-memo",
    );
    if (!evidencePacket) throw new Error("expected evidence packet wf-zh-memo");
    const steering = extractDecisions(evidencePacket).filter((decision) => decision.kind === "steering");
    expect(steering).toHaveLength(1);
    expect(steering[0].decisionKey).toBe(`steering:${recorded.memo!.memo_id}`);
    expect(steering[0].prompt).toContain(counterexample);
  });

  test("honors authored lock kind or type and exposes no option cards", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    writeFixture(
      harnessDir,
      "notes/2026-12-23/demo-checkout/goal-contract.md",
      `---
revision: r2
decisions:
  - key: settlement-lock
    kind: lock
    title: Lock Settlement Direction
    prompt: Confirm the settlement direction lock.
  - key: release-lock
    type: lock
    title: Request Revision Lock
    prompt: Request a revision instead.
    options:
      - id: A
        label: Should be ignored
        recommended: true
---
# Lock Contract
`,
    );
    const roots = resolveViewRoots(harnessDir);
    const decisions = extractDecisions(packetFor(roots, "notes"));
    const settlement = decisions.find((decision) => decision.decisionKey === "settlement-lock");
    expect(settlement?.kind).toBe("lock");
    expect(settlement?.options).toEqual([]);
    expect(settlement?.title).toBe("Lock Settlement Direction");
    expect(settlement?.prompt).toBe("Confirm the settlement direction lock.");
    const release = decisions.find((decision) => decision.decisionKey === "release-lock");
    expect(release?.kind).toBe("lock");
    expect(release?.options).toEqual([]);
  });

  test("revision approvals expose approve and request-changes while choice options stay authored verbatim", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    const roots = resolveViewRoots(harnessDir);
    const pending = extractPendingDecisions(packetFor(roots, "notes"));
    const approval = pending.find((decision) => decision.kind === "approval");
    expect(approval?.approvalFile).toBe("goal-contract.md");
    expect(approval?.options.map((option) => option.id)).toEqual(["approve", "request-changes"]);
    expect(approval?.options.find((option) => option.id === "approve")?.recommended).toBe(true);
    const choice = pending.find((decision) => decision.decisionKey === "timeout-ux");
    expect(choice?.prompt).toBe("Select how checkout behaves after a payment provider timeout.");
    expect(choice?.options.map((option) => option.label)).toEqual(["Inline retry banner", "Modal dialog with countdown"]);
  });

  test("tags delivery-compass approvals with structured approvalFile metadata", () => {
    const harnessDir = makeHarness();
    writeFixture(
      harnessDir,
      "notes/2026-12-23/compass/delivery-compass.md",
      `---
iteration_id: iter-20261220-billing
decisions: []
---
# Delivery Compass
`,
    );
    const packet = packetFor(resolveViewRoots(harnessDir), "notes");
    const approvals = extractDecisions(packet).filter((decision) => decision.kind === "approval");
    expect(approvals.length).toBe(1);
    expect(approvals[0]?.decisionKey).toBe("approve");
    expect(approvals[0]?.approvalFile).toBe("delivery-compass.md");
    expect(approvals[0]?.targetRevision).toBe("r1");
  });

  test("extractDecisions keeps decided approvals while extractPendingDecisions filters them", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    const roots = resolveViewRoots(harnessDir);
    const packet = packetFor(roots, "notes");
    const approval = extractDecisions(packet).find((decision) => decision.kind === "approval");
    expect(approval).toBeDefined();
    if (!approval) throw new Error("expected approval decision");
    appendOwnerDecision(packet.bundleDir, {
      bundleId: packet.bundleId,
      decisionKey: approval.decisionKey,
      targetRevision: approval.targetRevision,
      action: "approve",
    });
    expect(extractPendingDecisions(packet).some((decision) => decision.decisionKey === approval.decisionKey)).toBe(false);
    const all = extractDecisions(packet).filter((decision) => decision.decisionKey === approval.decisionKey);
    expect(all.length).toBe(1);
    expect(all[0]?.targetRevision).toBe(approval.targetRevision);
    expect(all[0]?.options.map((option) => option.id)).toEqual(["approve", "request-changes"]);
  });

  test("omits revision approval for owner-confirmed or locked contracts while keeping authored choices", () => {
    const variants = [
      GOAL_CONTRACT.replace(
        "confirmation_status: pending-owner-confirmation",
        "confirmation_status: owner-confirmed",
      ),
      GOAL_CONTRACT.replace("confirmation_status: pending-owner-confirmation", "status: locked"),
    ];
    for (const contract of variants) {
      const harnessDir = makeHarness();
      seedHarness(harnessDir);
      writeFixture(harnessDir, "notes/2026-12-23/demo-checkout/goal-contract.md", contract);
      const roots = resolveViewRoots(harnessDir);
      const packet = packetFor(roots, "notes");
      expect(extractDecisions(packet).some((decision) => decision.kind === "approval")).toBe(false);
      expect(extractPendingDecisions(packet).some((decision) => decision.kind === "approval")).toBe(false);
      expect(extractPendingDecisions(packet).some((decision) => decision.decisionKey === "timeout-ux")).toBe(true);
    }
  });

  test("reopens approval when natural prototype ordering moves from p9 to p10", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    const roots = resolveViewRoots(harnessDir);
    writeFixture(harnessDir, "notes/2026-12-23/demo-checkout/prototypes/p9.html", "<!doctype html><html><body>p9</body></html>\n");
    let packet = packetFor(roots, "notes");
    let approval = extractPendingDecisions(packet).find((decision) => decision.kind === "approval");
    expect(approval?.targetRevision).toBe("r2+p9");
    if (!approval) throw new Error("expected approval");
    appendOwnerDecision(packet.bundleDir, {
      bundleId: packet.bundleId,
      decisionKey: approval.decisionKey,
      targetRevision: approval.targetRevision,
      action: "approve",
    });
    expect(extractPendingDecisions(packet).some((decision) => decision.kind === "approval")).toBe(false);

    writeFixture(harnessDir, "notes/2026-12-23/demo-checkout/prototypes/p10.html", "<!doctype html><html><body>p10</body></html>\n");
    packet = packetFor(roots, "notes");
    approval = extractPendingDecisions(packet).find((decision) => decision.kind === "approval");
    expect(approval?.targetRevision).toBe("r2+p10");
  });

  test("uses the declared prototype revision for named prototype files and reopens when it changes", () => {
    const harnessDir = makeHarness();
    const contract = `---
revision: r2
prototype_path: prototypes/pricing-matrix.html
prototype_revision: p2
---
# Pricing Contract
`;
    writeFixture(harnessDir, "notes/2026-12-23/named/goal-contract.md", contract);
    writeFixture(
      harnessDir,
      "notes/2026-12-23/named/prototypes/pricing-matrix.html",
      "<!doctype html><html><body>matrix</body></html>\n",
    );
    writeFixture(harnessDir, "notes/2026-12-23/named/prototypes/p1.html", "<!doctype html><html><body>stale p1</body></html>\n");
    const roots = resolveViewRoots(harnessDir);
    let packet = packetFor(roots, "notes");
    let approval = extractPendingDecisions(packet).find((decision) => decision.kind === "approval");
    expect(approval?.targetRevision).toBe("r2+p2");
    if (!approval) throw new Error("expected approval");
    appendOwnerDecision(packet.bundleDir, {
      bundleId: packet.bundleId,
      decisionKey: approval.decisionKey,
      targetRevision: approval.targetRevision,
      action: "approve",
    });
    expect(extractPendingDecisions(packet).some((decision) => decision.kind === "approval")).toBe(false);

    writeFixture(
      harnessDir,
      "notes/2026-12-23/named/goal-contract.md",
      contract.replace("prototype_revision: p2", "prototype_revision: p3"),
    );
    packet = packetFor(roots, "notes");
    approval = extractPendingDecisions(packet).find((decision) => decision.kind === "approval");
    expect(approval?.targetRevision).toBe("r2+p3");
  });

  test("prefers the declared prototype revision over a stale pN prototype filename and reopens when it changes", () => {
    const harnessDir = makeHarness();
    const contract = `---
revision: r1
prototype_revision: p2
---
# Declared Revision Contract
`;
    writeFixture(harnessDir, "notes/2026-12-23/declared/goal-contract.md", contract);
    writeFixture(harnessDir, "notes/2026-12-23/declared/prototypes/p1.html", "<!doctype html><html><body>stale p1</body></html>\n");
    const roots = resolveViewRoots(harnessDir);
    let packet = packetFor(roots, "notes");
    let approval = extractPendingDecisions(packet).find((decision) => decision.kind === "approval");
    expect(approval?.targetRevision).toBe("r1+p2");
    if (!approval) throw new Error("expected approval");
    appendOwnerDecision(packet.bundleDir, {
      bundleId: packet.bundleId,
      decisionKey: approval.decisionKey,
      targetRevision: approval.targetRevision,
      action: "approve",
    });
    expect(extractPendingDecisions(packet).some((decision) => decision.kind === "approval")).toBe(false);

    writeFixture(
      harnessDir,
      "notes/2026-12-23/declared/goal-contract.md",
      contract.replace("prototype_revision: p2", "prototype_revision: p3"),
    );
    packet = packetFor(roots, "notes");
    approval = extractPendingDecisions(packet).find((decision) => decision.kind === "approval");
    expect(approval?.targetRevision).toBe("r1+p3");
  });

  test("drops a decided item and reopens revision approval when a newer prototype or contract revision arrives", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    const roots = resolveViewRoots(harnessDir);

    let packet = packetFor(roots, "notes");
    let pending = extractPendingDecisions(packet);
    const choice = pending.find((decision) => decision.decisionKey === "timeout-ux");
    const approval = pending.find((decision) => decision.kind === "approval");
    expect(choice).toBeDefined();
    expect(approval).toBeDefined();
    if (!choice || !approval) throw new Error("expected choice and approval decisions");

    appendOwnerDecision(packet.bundleDir, {
      bundleId: packet.bundleId,
      decisionKey: choice.decisionKey,
      targetRevision: approval.targetRevision,
      action: "select",
      selectedOption: "A",
    });
    appendOwnerDecision(packet.bundleDir, {
      bundleId: packet.bundleId,
      decisionKey: approval.decisionKey,
      targetRevision: approval.targetRevision,
      action: "approve",
    });
    pending = extractPendingDecisions(packet);
    expect(pending.some((decision) => decision.decisionKey === choice.decisionKey)).toBe(false);
    expect(pending.some((decision) => decision.decisionKey === approval.decisionKey)).toBe(false);

    writeFixture(harnessDir, "notes/2026-12-23/demo-checkout/prototypes/p3.html", "<!doctype html><html><body>p3</body></html>\n");
    packet = packetFor(roots, "notes");
    pending = extractPendingDecisions(packet);
    const reopenedByPrototype = pending.find((decision) => decision.decisionKey === approval.decisionKey);
    expect(reopenedByPrototype).toBeDefined();
    expect(reopenedByPrototype?.targetRevision).toBe("r2+p3");
    if (!reopenedByPrototype) throw new Error("expected reopened approval");

    appendOwnerDecision(packet.bundleDir, {
      bundleId: packet.bundleId,
      decisionKey: approval.decisionKey,
      targetRevision: reopenedByPrototype.targetRevision,
      action: "approve",
    });
    expect(extractPendingDecisions(packet).some((decision) => decision.decisionKey === approval.decisionKey)).toBe(false);

    const contractPath = join(packet.bundleDir, "goal-contract.md");
    writeFileSync(contractPath, readFileSync(contractPath, "utf8").replace("revision: r2", "revision: r3"), "utf8");
    packet = packetFor(roots, "notes");
    const reopenedByContract = extractPendingDecisions(packet).find(
      (decision) => decision.decisionKey === approval.decisionKey,
    );
    expect(reopenedByContract).toBeDefined();
    expect(reopenedByContract?.targetRevision).not.toBe(reopenedByPrototype.targetRevision);
  });

  test("infers prefixed prototype revisions and reopens approval when a newer prefixed file arrives", () => {
    const harnessDir = makeHarness();
    const contract = `---
revision: r1
confirmation_status: pending-owner-confirmation
---
# Prefixed Prototype Contract
`;
    writeFixture(harnessDir, "notes/2026-12-23/prefixed/goal-contract.md", contract);
    writeFixture(
      harnessDir,
      "notes/2026-12-23/prefixed/prototypes/provider-model-picker-p1.html",
      "<!doctype html><html><body>p1</body></html>\n",
    );
    const roots = resolveViewRoots(harnessDir);
    let packet = packetFor(roots, "notes");
    let approval = extractPendingDecisions(packet).find((decision) => decision.kind === "approval");
    expect(approval?.targetRevision).toBe("r1+p1");
    if (!approval) throw new Error("expected approval");
    appendOwnerDecision(packet.bundleDir, {
      bundleId: packet.bundleId,
      decisionKey: approval.decisionKey,
      targetRevision: approval.targetRevision,
      action: "approve",
    });
    expect(extractPendingDecisions(packet).some((decision) => decision.kind === "approval")).toBe(false);

    writeFixture(
      harnessDir,
      "notes/2026-12-23/prefixed/prototypes/provider-model-picker-p2.html",
      "<!doctype html><html><body>p2</body></html>\n",
    );
    packet = packetFor(roots, "notes");
    approval = extractPendingDecisions(packet).find((decision) => decision.kind === "approval");
    expect(approval?.targetRevision).toBe("r1+p2");
  });

  test("adopts a newer prefixed prototype over a stale declared prototype revision", () => {
    const harnessDir = makeHarness();
    const contract = `---
revision: r1
confirmation_status: pending-owner-confirmation
prototype_revision: p1
---
# Stale Declared Contract
`;
    writeFixture(harnessDir, "notes/2026-12-23/stale-declared/goal-contract.md", contract);
    writeFixture(
      harnessDir,
      "notes/2026-12-23/stale-declared/prototypes/provider-model-picker-p2.html",
      "<!doctype html><html><body>p2</body></html>\n",
    );
    const roots = resolveViewRoots(harnessDir);
    const packet = packetFor(roots, "notes");
    const approval = extractPendingDecisions(packet).find((decision) => decision.kind === "approval");
    expect(approval?.targetRevision).toBe("r1+p2");
  });

  test("reopens approval after an r1 request-changes receipt when a prefixed p2 prototype arrives", () => {
    const harnessDir = makeHarness();
    const contract = `---
revision: r1
confirmation_status: pending-owner-confirmation
---
# Request Changes Contract
`;
    writeFixture(harnessDir, "notes/2026-12-23/request-changes/goal-contract.md", contract);
    const roots = resolveViewRoots(harnessDir);
    let packet = packetFor(roots, "notes");
    appendOwnerDecision(packet.bundleDir, {
      bundleId: packet.bundleId,
      decisionKey: "approve",
      targetRevision: "r1",
      action: "request-changes",
    });
    expect(extractPendingDecisions(packet).some((decision) => decision.kind === "approval")).toBe(false);

    writeFixture(
      harnessDir,
      "notes/2026-12-23/request-changes/prototypes/provider-model-picker-p2.html",
      "<!doctype html><html><body>p2</body></html>\n",
    );
    packet = packetFor(roots, "notes");
    const approval = extractPendingDecisions(packet).find((decision) => decision.kind === "approval");
    expect(approval?.targetRevision).toBe("r1+p2");
  });

  test("reopens approval for a stale owner-confirmed contract when a newer prefixed prototype arrives", () => {
    const harnessDir = makeHarness();
    const contract = `---
revision: r1
confirmation_status: owner-confirmed
prototype_revision: p1
---
# Stale Confirmation Contract
`;
    writeFixture(harnessDir, "notes/2026-12-23/stale-confirmed/goal-contract.md", contract);
    writeFixture(
      harnessDir,
      "notes/2026-12-23/stale-confirmed/prototypes/provider-model-picker-p1.html",
      "<!doctype html><html><body>p1</body></html>\n",
    );
    const roots = resolveViewRoots(harnessDir);
    let packet = packetFor(roots, "notes");
    expect(extractDecisions(packet).some((decision) => decision.kind === "approval")).toBe(false);

    writeFixture(
      harnessDir,
      "notes/2026-12-23/stale-confirmed/prototypes/provider-model-picker-p2.html",
      "<!doctype html><html><body>p2</body></html>\n",
    );
    packet = packetFor(roots, "notes");
    const approval = extractPendingDecisions(packet).find((decision) => decision.kind === "approval");
    expect(approval?.targetRevision).toBe("r1+p2");
  });

  test("reopens owner-confirmed approval when no prototype revision is declared and a prefixed prototype arrives", () => {
    const harnessDir = makeHarness();
    const contract = `---
revision: r1
confirmation_status: owner-confirmed
---
# Undeclared Prototype Contract
`;
    writeFixture(harnessDir, "notes/2026-12-23/undeclared-confirmed/goal-contract.md", contract);
    writeFixture(
      harnessDir,
      "notes/2026-12-23/undeclared-confirmed/prototypes/provider-model-picker-p2.html",
      "<!doctype html><html><body>p2</body></html>\n",
    );
    const roots = resolveViewRoots(harnessDir);
    const packet = packetFor(roots, "notes");
    const approval = extractPendingDecisions(packet).find((decision) => decision.kind === "approval");
    expect(approval?.targetRevision).toBe("r1+p2");
  });

  test("keeps an explicit unranked declared prototype revision over a prefixed prototype", () => {
    const harnessDir = makeHarness();
    const contract = `---
revision: r1
confirmation_status: owner-confirmed
prototype_revision: proto-2
decisions:
  - key: layout
    title: Layout
    prompt: Pick a layout.
    options:
      - id: A
        label: Compact
        recommended: true
---
# Unranked Declared Contract
`;
    writeFixture(harnessDir, "notes/2026-12-23/unranked-declared/goal-contract.md", contract);
    writeFixture(
      harnessDir,
      "notes/2026-12-23/unranked-declared/prototypes/provider-model-picker-p3.html",
      "<!doctype html><html><body>p3</body></html>\n",
    );
    const roots = resolveViewRoots(harnessDir);
    const packet = packetFor(roots, "notes");
    const decisions = extractDecisions(packet);
    expect(decisions.some((decision) => decision.kind === "approval")).toBe(false);
    expect(decisions[0]?.targetRevision).toBe("r1+proto-2");

    writeFixture(
      harnessDir,
      "notes/2026-12-23/unranked-declared/goal-contract.md",
      contract.replace("confirmation_status: owner-confirmed", "confirmation_status: pending-owner-confirmation"),
    );
    const pendingPacket = packetFor(roots, "notes");
    const pendingApproval = extractPendingDecisions(pendingPacket).find((decision) => decision.kind === "approval");
    expect(pendingApproval?.targetRevision).toBe("r1+proto-2");
  });

  test("ignores prefixed pN HTML files outside prototypes/ when inferring revision or reopening approval", () => {
    const harnessDir = makeHarness();
    const contract = `---
revision: r1
confirmation_status: owner-confirmed
prototype_revision: p1
---
# Scoped Prototype Inference
`;
    writeFixture(harnessDir, "notes/2026-12-23/scoped-proto/goal-contract.md", contract);
    writeFixture(
      harnessDir,
      "notes/2026-12-23/scoped-proto/prototypes/step-p1.html",
      "<!doctype html><html><body>p1</body></html>\n",
    );
    writeFixture(
      harnessDir,
      "notes/2026-12-23/scoped-proto/guides/step-p3.html",
      "<!doctype html><html><body>guide</body></html>\n",
    );
    const roots = resolveViewRoots(harnessDir);
    let packet = packetFor(roots, "notes");
    expect(extractDecisions(packet).some((decision) => decision.kind === "approval")).toBe(false);

    writeFixture(
      harnessDir,
      "notes/2026-12-23/scoped-proto/prototypes/step-p3.html",
      "<!doctype html><html><body>p3</body></html>\n",
    );
    packet = packetFor(roots, "notes");
    const reopened = extractPendingDecisions(packet).find((decision) => decision.kind === "approval");
    expect(reopened?.targetRevision).toBe("r1+p3");
  });

  test("guards evidence targetRevision against lone, leading, or trailing plus signs", () => {
    const harnessDir = makeHarness();
    writeFixture(harnessDir, "evidence/20261223-no-manifest/digest.md", "# No Manifest\n");
    writeFixture(harnessDir, "evidence/20261223-no-manifest/steering/memo-001.md", OPEN_MEMO);

    writeFixture(
      harnessDir,
      "evidence/20261223-goal-only/manifest.json",
      JSON.stringify({ version: 1, goal_contract_revision: "r2" }),
    );
    writeFixture(harnessDir, "evidence/20261223-goal-only/digest.md", "# Goal Only\n");
    writeFixture(harnessDir, "evidence/20261223-goal-only/steering/memo-001.md", OPEN_MEMO);

    writeFixture(
      harnessDir,
      "evidence/20261223-proto-only/manifest.json",
      JSON.stringify({ version: 1, prototype_revision: "p2" }),
    );
    writeFixture(harnessDir, "evidence/20261223-proto-only/digest.md", "# Proto Only\n");
    writeFixture(harnessDir, "evidence/20261223-proto-only/steering/memo-001.md", OPEN_MEMO);

    writeFixture(
      harnessDir,
      "evidence/20261223-both/manifest.json",
      JSON.stringify({ version: 1, goal_contract_revision: "r2", prototype_revision: "p2" }),
    );
    writeFixture(harnessDir, "evidence/20261223-both/digest.md", "# Both\n");
    writeFixture(harnessDir, "evidence/20261223-both/steering/memo-001.md", OPEN_MEMO);

    const packets = buildPacketIndex(resolveViewRoots(harnessDir));
    const revisionOfPacket = (relPath: string): string | undefined =>
      extractDecisions(packets.find((packet) => packet.root === "evidence" && packet.relPath === relPath)!).find(
        (decision) => decision.kind === "steering",
      )?.targetRevision;

    const noManifestRev = revisionOfPacket("20261223-no-manifest");
    expect(noManifestRev).toBe("r1");
    expect(noManifestRev).not.toBe("+");
    expect(noManifestRev?.startsWith("+")).toBe(false);
    expect(noManifestRev?.endsWith("+")).toBe(false);

    expect(revisionOfPacket("20261223-goal-only")).toBe("r2");
    expect(revisionOfPacket("20261223-proto-only")).toBe("p2");
    expect(revisionOfPacket("20261223-both")).toBe("r2+p2");
  });

  test("normalizes empty and whitespace-only revision fields so targetRevision never starts with +", () => {
    const harnessDir = makeHarness();
    writeFixture(
      harnessDir,
      "notes/2026-12-23/blank-rev/goal-contract.md",
      `---
revision: ""
prototype_revision: "   "
---
# Blank Revision
`,
    );
    writeFixture(
      harnessDir,
      "notes/2026-12-23/blank-rev/prototypes/p2.html",
      "<!doctype html><html><body>p2</body></html>\n",
    );
    writeFixture(
      harnessDir,
      "evidence/20261223-blank-ev/manifest.json",
      JSON.stringify({ verdict: "on-track", goal_contract_revision: "   ", prototype_revision: "p2" }),
    );
    writeFixture(harnessDir, "evidence/20261223-blank-ev/digest.md", "# Blank Evidence\n");

    const packets = buildPacketIndex(resolveViewRoots(harnessDir));
    const notePacket = packets.find((packet) => packet.relPath === "2026-12-23/blank-rev")!;
    const noteApproval = extractDecisions(notePacket).find((decision) => decision.kind === "approval");
    expect(noteApproval?.targetRevision).toBe("r1+p2");
    const evPacket = packets.find((packet) => packet.relPath === "20261223-blank-ev")!;
    expect(evPacket.evidence?.goalContractRevision).toBeUndefined();
    expect(evPacket.evidence?.prototypeRevision).toBe("p2");
  });

  test("omits approval for locked contracts with newer pN files and owner-confirmed contracts with no declared or inferred pN", () => {
    const harnessDir = makeHarness();
    writeFixture(
      harnessDir,
      "notes/2026-12-23/locked-newer/goal-contract.md",
      `---
revision: r1
status: locked
prototype_revision: p1
---
# Locked Contract
`,
    );
    writeFixture(
      harnessDir,
      "notes/2026-12-23/locked-newer/prototypes/step-p4.html",
      "<!doctype html><html><body>p4</body></html>\n",
    );
    writeFixture(
      harnessDir,
      "notes/2026-12-23/confirmed-no-proto/goal-contract.md",
      `---
revision: r1
confirmation_status: owner-confirmed
---
# Confirmed Without Prototype
`,
    );
    writeFixture(
      harnessDir,
      "notes/2026-12-23/confirmed-no-proto/prototypes/overview.html",
      "<!doctype html><html><body>overview</body></html>\n",
    );

    const packets = buildPacketIndex(resolveViewRoots(harnessDir));
    const locked = packets.find((packet) => packet.relPath === "2026-12-23/locked-newer")!;
    const confirmed = packets.find((packet) => packet.relPath === "2026-12-23/confirmed-no-proto")!;
    expect(extractDecisions(locked).some((decision) => decision.kind === "approval")).toBe(false);
    expect(extractDecisions(confirmed).some((decision) => decision.kind === "approval")).toBe(false);
  });

  test("normalizes uppercase and zero-padded prototype filenames canonically to pN", () => {
    for (const filename of ["P2.html", "p02.html"]) {
      const harnessDir = makeHarness();
      writeFixture(
        harnessDir,
        "notes/2026-12-23/canonical/goal-contract.md",
        `---
revision: r1
confirmation_status: pending-owner-confirmation
---
# Canonical Revision
`,
      );
      writeFixture(
        harnessDir,
        `notes/2026-12-23/canonical/prototypes/${filename}`,
        "<!doctype html><html><body>proto</body></html>\n",
      );
      const packet = packetFor(resolveViewRoots(harnessDir), "notes");
      const approval = extractPendingDecisions(packet).find((decision) => decision.kind === "approval");
      expect(approval?.targetRevision).toBe("r1+p2");
    }
  });

  test("does not infer prototype revisions from non-boundary filenames", () => {
    const harnessDir = makeHarness();
    const contract = `---
revision: r1
confirmation_status: pending-owner-confirmation
---
# Non-boundary Contract
`;
    writeFixture(harnessDir, "notes/2026-12-23/non-boundary/goal-contract.md", contract);
    for (const name of ["app2.html", "setup1.html", "pricing-matrix.html"]) {
      writeFixture(
        harnessDir,
        `notes/2026-12-23/non-boundary/prototypes/${name}`,
        "<!doctype html><html></html>\n",
      );
    }
    const roots = resolveViewRoots(harnessDir);
    let packet = packetFor(roots, "notes");
    let approval = extractPendingDecisions(packet).find((decision) => decision.kind === "approval");
    expect(approval?.targetRevision).toBe("r1");

    const declared = `---
revision: r1
confirmation_status: pending-owner-confirmation
prototype_revision: p2
---
# Non-boundary Contract
`;
    writeFixture(harnessDir, "notes/2026-12-23/non-boundary/goal-contract.md", declared);
    packet = packetFor(roots, "notes");
    approval = extractPendingDecisions(packet).find((decision) => decision.kind === "approval");
    expect(approval?.targetRevision).toBe("r1+p2");
  });
});

describe("owner-decisions append-only store", () => {
  test("appends records, preserves prior entries, and parses superseding history", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    const roots = resolveViewRoots(harnessDir);
    const packet = packetFor(roots, "notes");
    const decisionsPath = join(packet.bundleDir, "owner-decisions.md");

    expect(readOwnerDecisions(packet.bundleDir)).toEqual({ records: [], active: [] });

    const header = "# Owner Decisions\n\n";
    writeFileSync(decisionsPath, header, "utf8");
    const first = appendOwnerDecision(packet.bundleDir, {
      bundleId: packet.bundleId,
      decisionKey: "timeout-ux",
      targetRevision: "r2",
      action: "select",
      selectedOption: "A",
      note: "\u5148\u4FDD\u7559\u8868\u5355\u72B6\u6001\u3002",
    });
    expect(first.decisionId.length).toBeGreaterThan(0);
    expect(first.receiptId).toBe("OD-001");
    expect(first.decidedAt.length).toBeGreaterThan(0);

    const afterFirst = readFileSync(decisionsPath, "utf8");
    expect(afterFirst.startsWith(header)).toBe(true);
    expect(afterFirst).toContain("decision_id");
    expect(afterFirst).toContain(first.decisionId);
    expect(afterFirst).toContain('receipt_id: "OD-001"');

    let state = readOwnerDecisions(packet.bundleDir);
    expect(state.records.map((record) => record.decisionId)).toEqual([first.decisionId]);
    expect(state.records.map((record) => record.receiptId)).toEqual(["OD-001"]);
    expect(state.active.map((record) => record.decisionId)).toEqual([first.decisionId]);
    expect(state.records[0].selectedOption).toBe("A");
    expect(state.records[0].note).toBe("\u5148\u4FDD\u7559\u8868\u5355\u72B6\u6001\u3002");

    const second = appendOwnerDecision(packet.bundleDir, {
      bundleId: packet.bundleId,
      decisionKey: "timeout-ux",
      targetRevision: "r2",
      action: "select",
      selectedOption: "B",
      note: "\u6539\u4E3A\u5F39\u7A97\u5E76\u4FDD\u7559\u5012\u8BA1\u65F6\u3002",
      supersedes: first.decisionId,
    });

    const afterSecond = readFileSync(decisionsPath, "utf8");
    expect(afterSecond.startsWith(afterFirst)).toBe(true);
    expect(afterSecond).toContain("supersedes");
    expect(afterSecond).toContain(second.decisionId);
    expect(second.receiptId).toBe("OD-002");
    expect(afterSecond).toContain('receipt_id: "OD-002"');

    state = readOwnerDecisions(packet.bundleDir);
    expect(state.records.map((record) => record.decisionId)).toEqual([first.decisionId, second.decisionId]);
    expect(state.records.map((record) => record.receiptId)).toEqual(["OD-001", "OD-002"]);
    expect(state.records[0].selectedOption).toBe("A");
    expect(state.records[1].selectedOption).toBe("B");
    expect(state.records[1].supersedes).toBe(first.decisionId);
    expect(state.active.map((record) => record.decisionId)).toEqual([second.decisionId]);
  });

  test("parses explicit receipt_id values, ignores blocks without receipt_id, and counts only valid records", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    const roots = resolveViewRoots(harnessDir);
    const packet = packetFor(roots, "notes");
    const decisionsPath = join(packet.bundleDir, "owner-decisions.md");
    writeFileSync(
      decisionsPath,
      `# Owner Decisions

## Owner decision

\`\`\`yaml
decision_id: "dec-explicit"
receipt_id: "OD-007"
bundle_id: ${JSON.stringify(packet.bundleId)}
decision_key: "timeout-ux"
target_revision: "r2"
action: "select"
selected_option: "A"
decided_at: "2026-12-23T00:00:00.000Z"
\`\`\`

## Owner decision

\`\`\`yaml
decision_id: "dec-legacy"
bundle_id: ${JSON.stringify(packet.bundleId)}
decision_key: "approve"
target_revision: "r2"
action: "approve"
decided_at: "2026-12-23T00:01:00.000Z"
\`\`\`

## Owner decision

\`\`\`yaml
decision_id: "dec-explicit-two"
receipt_id: "OD-009"
bundle_id: ${JSON.stringify(packet.bundleId)}
decision_key: "approve"
target_revision: "r2"
action: "approve"
decided_at: "2026-12-23T00:02:00.000Z"
\`\`\`
`,
      "utf8",
    );
    let state = readOwnerDecisions(packet.bundleDir);
    expect(state.records.map((record) => record.receiptId)).toEqual(["OD-007", "OD-009"]);
    expect(state.records.map((record) => record.decisionKey)).toEqual(["timeout-ux", "approve"]);
    const next = appendOwnerDecision(packet.bundleDir, {
      bundleId: packet.bundleId,
      decisionKey: "timeout-ux",
      targetRevision: "r2",
      action: "select",
      selectedOption: "B",
    });
    expect(next.receiptId).toBe("OD-003");
    state = readOwnerDecisions(packet.bundleDir);
    expect(state.records.map((record) => record.receiptId)).toEqual(["OD-007", "OD-009", "OD-003"]);
  });

  test("refuses a symlinked owner-decisions.md and leaves the external target unchanged", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    const roots = resolveViewRoots(harnessDir);
    const packet = packetFor(roots, "notes");
    const external = join(dirname(harnessDir), "external-decisions.md");
    const externalContent = "# External\n\nkeep me\n";
    writeFileSync(external, externalContent, "utf8");
    symlinkSync(external, join(packet.bundleDir, "owner-decisions.md"));

    expect(() =>
      appendOwnerDecision(packet.bundleDir, {
        bundleId: packet.bundleId,
        decisionKey: "timeout-ux",
        targetRevision: "r2",
        action: "select",
        selectedOption: "A",
      }),
    ).toThrow();
    expect(() => readOwnerDecisions(packet.bundleDir)).toThrow();
    expect(readFileSync(external, "utf8")).toBe(externalContent);
  });
});

describe("resolveViewResource", () => {
  test("resolves in-root resources and refuses traversal, absolute, and symlink escapes with structured 403 objects", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    const roots = resolveViewRoots(harnessDir);

    const ok = resolveViewResource(roots, {
      root: "notes",
      relPath: "2026-12-23/demo-checkout/goal-contract.md",
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.root).toBe("notes");
      expect(ok.relPath).toBe("2026-12-23/demo-checkout/goal-contract.md");
      expect(ok.absolutePath).toBe(realpathSync(join(roots.notes, "2026-12-23/demo-checkout/goal-contract.md")));
    }

    const rootDir = dirname(harnessDir);
    const outsideFile = join(rootDir, "outside-secret.md");
    writeFileSync(outsideFile, "secret\n", "utf8");
    writeFixture(harnessDir, "plans/20261222-checkout-ui.md", "plan\n");

    expectRefusal(resolveViewResource(roots, { root: "notes", relPath: "../plans/20261222-checkout-ui.md" }), "view.out-of-root");
    expectRefusal(resolveViewResource(roots, { root: "notes", relPath: "../../outside-secret.md" }), "view.out-of-root");
    expectRefusal(resolveViewResource(roots, { root: "notes", relPath: outsideFile }), "view.out-of-root");

    const symlinkPath = join(roots.notes, "escaped.md");
    symlinkSync(outsideFile, symlinkPath);
    expectRefusal(resolveViewResource(roots, { root: "notes", relPath: "escaped.md" }), "view.out-of-root");
  });

  test("refuses sensitive files and raw JSON document routes with structured 403 objects", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    writeFixture(harnessDir, "notes/.env", "SECRET=1\n");
    writeFixture(harnessDir, "iterations/store.db", "sqlite");
    writeFixture(harnessDir, "evidence/.git/config", "[core]\n");
    const roots = resolveViewRoots(harnessDir);

    expectRefusal(resolveViewResource(roots, { root: "notes", relPath: ".env" }), "view.sensitive-path");
    expectRefusal(resolveViewResource(roots, { root: "iterations", relPath: "store.db" }), "view.sensitive-path");
    expectRefusal(resolveViewResource(roots, { root: "evidence", relPath: ".git/config" }), "view.sensitive-path");
    expectRefusal(
      resolveViewResource(roots, { root: "evidence", relPath: "20261222-checkout-verify/manifest.json" }),
      "view.raw-json",
    );
    expectRefusal(
      resolveViewResource(roots, { root: "notes", relPath: "2026-12-23/.mstar/missing.md" }),
      "view.sensitive-path",
    );
    expectRefusal(
      resolveViewResource(roots, { root: "notes", relPath: "2026-12-23/.MSTAR/missing.md" }),
      "view.sensitive-path",
    );
  });

  test("refuses modern private keys, credential files, and non-store databases", () => {
    const harnessDir = makeHarness();
    seedHarness(harnessDir);
    const sensitive = [
      "id_ed25519",
      "id_ecdsa",
      ".netrc",
      ".npmrc",
      ".git-credentials",
      "cert.p12",
      "cert.pfx",
      ".kube/config",
      ".docker/config",
      ".gnupg/pubring.kbx",
      "other.db",
      "other.db-wal",
    ];
    for (const relPath of sensitive) {
      writeFixture(harnessDir, `notes/2026-12-23/demo-checkout/${relPath}`, "secret\n");
    }
    const roots = resolveViewRoots(harnessDir);
    for (const relPath of sensitive) {
      expectRefusal(
        resolveViewResource(roots, { root: "notes", relPath: `2026-12-23/demo-checkout/${relPath}` }),
        "view.sensitive-path",
      );
    }
  });
});

describe("shared view helpers", () => {
  test("encodeViewRelPath and buildViewDeeplinkPath encode segments while preserving slashes", () => {
    expect(encodeViewRelPath("2026-12-23/demo plan/v1#draft")).toBe("2026-12-23/demo%20plan/v1%23draft");
    expect(buildViewDeeplinkPath("notes", "2026-12-23/demo plan/概览")).toBe(
      `/p/notes/2026-12-23/demo%20plan/${encodeURIComponent("概览")}`,
    );
    expect(buildViewDeeplinkPath("evidence", "20261222-checkout-verify")).toBe(
      "/p/evidence/20261222-checkout-verify",
    );
  });

  test("pickPrimaryViewFile prefers highest pN prototype, then goal-contract.md, then first markdown, then first visible", () => {
    const packetRel = "2026-12-23/bundle";
    const ownerDecisions = { relPath: `${packetRel}/owner-decisions.md`, kind: "markdown" as const };
    const guideHtml = { relPath: `${packetRel}/guides/demo.html`, kind: "prototype" as const, revision: "p99" };
    const unrankedProto = { relPath: `${packetRel}/prototypes/overview.html`, kind: "prototype" as const };
    const p2 = { relPath: `${packetRel}/prototypes/p2.html`, kind: "prototype" as const, revision: "p2" };
    const p10 = { relPath: `${packetRel}/prototypes/p10.html`, kind: "prototype" as const, revision: "p10" };
    const contract = { relPath: `${packetRel}/Goal-Contract.md`, kind: "markdown" as const };
    const digest = { relPath: `${packetRel}/digest.md`, kind: "markdown" as const };
    const shot = { relPath: `${packetRel}/captures/cp1.png`, kind: "image" as const };

    expect(
      pickPrimaryViewFile({
        relPath: packetRel,
        files: [ownerDecisions, guideHtml, unrankedProto, p2, p10, contract, digest, shot],
      }),
    ).toBe(p10);
    expect(
      pickPrimaryViewFile({
        relPath: packetRel,
        files: [ownerDecisions, guideHtml, unrankedProto, contract, digest],
      }),
    ).toBe(unrankedProto);
    expect(
      pickPrimaryViewFile({
        relPath: packetRel,
        files: [ownerDecisions, guideHtml, digest, contract, shot],
      }),
    ).toBe(contract);
    expect(
      pickPrimaryViewFile({
        relPath: packetRel,
        files: [ownerDecisions, guideHtml, shot, digest],
      }),
    ).toBe(digest);
    expect(
      pickPrimaryViewFile({
        relPath: packetRel,
        files: [ownerDecisions, shot],
      }),
    ).toBe(shot);
    expect(
      pickPrimaryViewFile({
        relPath: packetRel,
        files: [ownerDecisions],
      }),
    ).toBeUndefined();
  });
});

describe("packet summary metadata", () => {
  test("extracts latestCheckpoint and deduplicated openMemoCount across manifest memos and steering files", () => {
    const harnessDir = makeHarness();
    const manifest = {
      ...EVIDENCE_MANIFEST,
      attempts: [
        { attempt_id: "a1", cp: "CP1", verdict: "on-track" },
        { attempt_id: "a2", cp: "CP2", verdict: "on-track" },
      ],
      memos: [
        { memo_id: "memo-001", status: "open" },
        { memo_id: "memo-003", status: "open" },
        { memo_id: "   ", status: "open" },
        { memo_id: "memo-closed", status: "resolved" },
      ],
    };
    writeFixture(harnessDir, "evidence/20261224-dedup/manifest.json", JSON.stringify(manifest));
    writeFixture(harnessDir, "evidence/20261224-dedup/digest.md", "# Dedup\n");
    writeFixture(harnessDir, "evidence/20261224-dedup/steering/memo-001.md", OPEN_MEMO);
    writeFixture(harnessDir, "evidence/20261224-dedup/steering/memo-002.md", RESOLVED_MEMO);
    writeFixture(
      harnessDir,
      "evidence/20261224-dedup/steering/legacy-open.md",
      "# Legacy Memo\n\nmemo_id: memo-legacy\nstatus: open\n\n## Finding\n\nDetails.\n",
    );
    writeFixture(
      harnessDir,
      "evidence/20261224-dedup/steering/no-id.md",
      "---\nstatus: open\n---\n# Unnamed\n",
    );
    writeFixture(
      harnessDir,
      "evidence/20261224-steering-only/steering/only-open.md",
      OPEN_MEMO.replace("memo-001", "memo-only"),
    );
    writeFixture(
      harnessDir,
      "evidence/20261224-steering-only/steering/only-resolved.md",
      RESOLVED_MEMO,
    );
    writeFixture(harnessDir, "notes/2026-12-24/bundle/lead-design.md", "# Notes Bundle\n");
    writeFixture(harnessDir, "notes/2026-12-24/standalone.md", "# Standalone\n");
    writeFixture(harnessDir, "iterations/iter-20261224-demo/delivery-compass.md", "# Iter\n");

    const packets = buildPacketIndex(resolveViewRoots(harnessDir));
    const dedup = packets.find((p) => p.bundleId === "evidence:20261224-dedup");
    expect(dedup?.evidence?.latestCheckpoint).toBe("CP2");
    expect(dedup?.evidence?.openMemoCount).toBe(5);
    expect(dedup?.openMemoCount).toBe(5);

    const steeringOnly = packets.find((p) => p.bundleId === "evidence:20261224-steering-only");
    expect(steeringOnly?.evidence).toBeUndefined();
    expect(steeringOnly?.openMemoCount).toBe(1);

    expect(packets.find((p) => p.bundleId === "notes:2026-12-24/bundle")?.openMemoCount).toBe(0);
    expect(packets.find((p) => p.bundleId === "notes:2026-12-24/standalone.md")?.openMemoCount).toBe(0);
    expect(packets.find((p) => p.bundleId === "iterations:iter-20261224-demo")?.openMemoCount).toBe(0);
  });

  test("computes updatedAt from manifest.updated_at, owner-decisions.md mtime, and standalone file mtime while ignoring symlinks", () => {
    const harnessDir = makeHarness();
    const tOld = new Date("2026-12-01T00:00:00.000Z");
    const tDecisions = new Date("2026-12-05T12:00:00.000Z");
    const manifestIso = "2026-12-10T08:30:00.000Z";
    const tStandalone = new Date("2026-12-03T06:15:00.000Z");

    const notesDir = join(harnessDir, "notes/2026-12-24/decisions-mtime");
    writeFixture(harnessDir, "notes/2026-12-24/decisions-mtime/goal-contract.md", GOAL_CONTRACT);
    writeFixture(harnessDir, "notes/2026-12-24/decisions-mtime/owner-decisions.md", "# Decisions\n");
    utimesSync(join(notesDir, "goal-contract.md"), tOld, tOld);
    utimesSync(join(notesDir, "owner-decisions.md"), tDecisions, tDecisions);
    utimesSync(notesDir, tOld, tOld);

    const evidenceDir = join(harnessDir, "evidence/20261224-manifest-ts");
    writeFixture(
      harnessDir,
      "evidence/20261224-manifest-ts/manifest.json",
      JSON.stringify({ ...EVIDENCE_MANIFEST, updated_at: manifestIso }),
    );
    writeFixture(harnessDir, "evidence/20261224-manifest-ts/digest.md", "# Digest\n");
    utimesSync(join(evidenceDir, "manifest.json"), tOld, tOld);
    utimesSync(join(evidenceDir, "digest.md"), tOld, tOld);
    utimesSync(evidenceDir, tOld, tOld);

    const symlinkDir = join(harnessDir, "notes/2026-12-24/symlink-decisions");
    writeFixture(harnessDir, "notes/2026-12-24/symlink-decisions/lead-design.md", "# Lead\n");
    const outsideDecisions = join(dirname(harnessDir), "outside-decisions.md");
    writeFileSync(outsideDecisions, "# External\n", "utf8");
    const tFuture = new Date("2026-12-29T00:00:00.000Z");
    utimesSync(outsideDecisions, tFuture, tFuture);
    symlinkSync(outsideDecisions, join(symlinkDir, "owner-decisions.md"));
    utimesSync(join(symlinkDir, "lead-design.md"), tOld, tOld);
    utimesSync(symlinkDir, tOld, tOld);

    const standalonePath = join(harnessDir, "notes/2026-12-24/solo.md");
    writeFixture(harnessDir, "notes/2026-12-24/solo.md", "# Solo\n");
    utimesSync(standalonePath, tStandalone, tStandalone);

    const packets = buildPacketIndex(resolveViewRoots(harnessDir));
    expect(packets.find((p) => p.bundleId === "notes:2026-12-24/decisions-mtime")?.updatedAt).toBe(
      tDecisions.toISOString(),
    );
    expect(packets.find((p) => p.bundleId === "evidence:20261224-manifest-ts")?.updatedAt).toBe(
      manifestIso,
    );
    expect(packets.find((p) => p.bundleId === "notes:2026-12-24/symlink-decisions")?.updatedAt).toBe(
      tOld.toISOString(),
    );
    expect(packets.find((p) => p.bundleId === "notes:2026-12-24/solo.md")?.updatedAt).toBe(
      tStandalone.toISOString(),
    );
  });

  test("ignores invalid manifest.updated_at strings and symlinked steering memos", () => {
    const harnessDir = makeHarness();
    const tEpoch = new Date(0);
    const badDateDir = join(harnessDir, "evidence/20261224-bad-date");
    writeFixture(
      harnessDir,
      "evidence/20261224-bad-date/manifest.json",
      JSON.stringify({ ...EVIDENCE_MANIFEST, updated_at: "not-a-date", memos: [] }),
    );
    writeFixture(harnessDir, "evidence/20261224-bad-date/digest.md", "# Bad Date\n");
    writeFixture(harnessDir, "evidence/20261224-bad-date/steering/memo-ok.md", OPEN_MEMO);
    const outsideMemo = join(dirname(harnessDir), "outside-steering.md");
    writeFileSync(outsideMemo, OPEN_MEMO.replace("memo-001", "memo-symlink"), "utf8");
    symlinkSync(outsideMemo, join(badDateDir, "steering/memo-symlink.md"));
    utimesSync(join(badDateDir, "steering/memo-ok.md"), tEpoch, tEpoch);
    utimesSync(join(badDateDir, "steering"), tEpoch, tEpoch);
    utimesSync(join(badDateDir, "manifest.json"), tEpoch, tEpoch);
    utimesSync(join(badDateDir, "digest.md"), tEpoch, tEpoch);
    utimesSync(badDateDir, tEpoch, tEpoch);

    const packet = buildPacketIndex(resolveViewRoots(harnessDir)).find(
      (p) => p.bundleId === "evidence:20261224-bad-date",
    );
    expect(packet?.updatedAt).toBe(tEpoch.toISOString());
    expect(packet?.openMemoCount).toBe(1);
    expect(packet?.evidence?.openMemoCount).toBe(1);
  });
});
