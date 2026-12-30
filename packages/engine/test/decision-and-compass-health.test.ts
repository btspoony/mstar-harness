import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import * as nodeOs from "node:os";
import path from "node:path";
import { checkCompassHealth, CompassHealthError, scanDecisionOverrides } from "@mstar-harness/engine/run";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function tempDir(prefix: string): string {
  const dir = mkdtempSync(path.join(nodeOs.tmpdir(), prefix));
  roots.push(dir);
  return dir;
}

function receiptBlock(fields: Record<string, string>): string {
  return [
    "## Owner decision",
    "",
    "```yaml",
    ...Object.entries(fields).map(([key, value]) => `${key}: ${JSON.stringify(value)}`),
    "```",
    "",
  ].join("\n");
}

describe("scanDecisionOverrides", () => {
  test("reads sibling delivery-compass.md, resolves latest chronological receipt, and skips symlinked notes dir", () => {
    const harness = tempDir("decision-miner-");
    const bundle = path.join(harness, "evidence", "run-alpha");
    mkdirSync(bundle, { recursive: true });
    writeFileSync(path.join(bundle, "delivery-compass.md"), [
      "---",
      "revision: r2",
      "decisions:",
      "  - key: merge-policy",
      "    options:",
      "      - label: Owner gated",
      "        recommended: true",
      "      - label: Reviewed auto",
      "---",
      "",
      "# Compass",
      "",
    ].join("\n"));
    writeFileSync(path.join(bundle, "owner-decisions.md"), [
      "# Owner Decisions",
      "",
      receiptBlock({
        decision_id: "dec-a",
        receipt_id: "OD-001",
        bundle_id: "run-alpha",
        decision_key: "merge-policy",
        target_revision: "r1",
        action: "decide",
        selected_option: "reviewed-auto",
        decided_at: "2026-12-30T01:00:00.000Z",
      }),
      receiptBlock({
        decision_id: "dec-b",
        receipt_id: "OD-002",
        bundle_id: "run-alpha",
        decision_key: "merge-policy",
        target_revision: "r2",
        action: "decide",
        selected_option: "owner-gated",
        decided_at: "2026-12-30T02:00:00.000Z",
      }),
      receiptBlock({
        decision_id: "dec-c",
        receipt_id: "OD-003",
        bundle_id: "run-alpha",
        decision_key: "steering:memo-001",
        target_revision: "r2",
        action: "decide",
        selected_option: "owner-waive",
        decided_at: "2026-12-30T02:05:00.000Z",
      }),
      receiptBlock({
        decision_id: "dec-d",
        receipt_id: "OD-004",
        bundle_id: "run-alpha",
        decision_key: "promote:example-skill",
        target_revision: "r1",
        action: "decide",
        selected_option: "keep-as-knowledge",
        decided_at: "2026-12-30T02:10:00.000Z",
      }),
    ].join("\n"));

    const outsideNotes = tempDir("outside-notes-");
    mkdirSync(path.join(outsideNotes, "secret-bundle"), { recursive: true });
    writeFileSync(path.join(outsideNotes, "secret-bundle", "owner-decisions.md"), receiptBlock({
      decision_id: "dec-leak",
      receipt_id: "OD-777",
      bundle_id: "secret-bundle",
      decision_key: "approve",
      target_revision: "r1",
      action: "revise",
      note: "Should be skipped",
      decided_at: "2026-12-30T03:00:00.000Z",
    }));
    symlinkSync(outsideNotes, path.join(harness, "notes"));

    const nestedHarnessDir = path.join(bundle, "fixture", ".mstar", "notes", "2026-01-01", "nested");
    mkdirSync(nestedHarnessDir, { recursive: true });
    writeFileSync(path.join(nestedHarnessDir, "owner-decisions.md"), receiptBlock({
      decision_id: "dec-nested",
      receipt_id: "OD-888",
      bundle_id: "nested",
      decision_key: "approve",
      target_revision: "r1",
      action: "revise",
      note: "Nested fixture must be skipped",
      decided_at: "2026-12-30T03:00:00.000Z",
    }));

    const result = scanDecisionOverrides(harness);
    expect(result.decisionsScanned).toBe(3);
    expect(result.decisionOverrides.map((item) => item.receiptId)).toEqual(["OD-004", "OD-003"]);
    expect(result.decisionOverrides[0]).toMatchObject({
      recommendedOption: "approve-promote",
      selectedOption: "keep-as-knowledge",
      signals: ["override-recommended"],
    });
    expect(result.decisionOverrides[1]).toMatchObject({
      recommendedOption: "fix-reverify",
      selectedOption: "owner-waive",
      signals: ["override-recommended"],
    });
  });

  test("detects overrides encoded only in action and request-revision lock receipts without notes", () => {
    const harness = tempDir("decision-action-override-");
    const bundle = path.join(harness, "notes", "2026-12-30", "lock-and-promote");
    mkdirSync(bundle, { recursive: true });
    writeFileSync(path.join(bundle, "owner-decisions.md"), [
      "# Owner Decisions",
      "",
      receiptBlock({
        decision_id: "dec-promote",
        receipt_id: "OD-001",
        bundle_id: "lock-and-promote",
        decision_key: "promote:my-skill",
        target_revision: "r1",
        action: "keep-as-knowledge",
        decided_at: "2026-12-30T01:00:00.000Z",
      }),
      receiptBlock({
        decision_id: "dec-lock-revise",
        receipt_id: "OD-002",
        bundle_id: "lock-and-promote",
        decision_key: "direction-lock",
        target_revision: "r1",
        action: "request-revision",
        decided_at: "2026-12-30T02:00:00.000Z",
      }),
      receiptBlock({
        decision_id: "dec-lock-confirm",
        receipt_id: "OD-003",
        bundle_id: "lock-and-promote",
        decision_key: "other-lock",
        target_revision: "r1",
        action: "lock-direction",
        decided_at: "2026-12-30T02:05:00.000Z",
      }),
    ].join("\n"));

    const result = scanDecisionOverrides(harness);
    expect(result.decisionsScanned).toBe(3);
    expect(result.decisionOverrides.map((item) => item.receiptId)).toEqual(["OD-002", "OD-001"]);
    const lockRevise = result.decisionOverrides.find((item) => item.receiptId === "OD-002");
    expect(lockRevise).toMatchObject({ signals: ["revise"] });
    expect(lockRevise?.selectedOption).toBeUndefined();
    const promote = result.decisionOverrides.find((item) => item.receiptId === "OD-001");
    expect(promote).toMatchObject({
      signals: ["override-recommended"],
      recommendedOption: "approve-promote",
      selectedOption: "keep-as-knowledge",
    });
  });

  test("normalizes uppercase option labels and ids across selected_option and action-encoded overrides", () => {
    const harness = tempDir("decision-case-norm-");
    const bundle = path.join(harness, "notes", "2026-12-30", "case-bundle");
    mkdirSync(bundle, { recursive: true });
    writeFileSync(path.join(bundle, "goal-contract.md"), [
      "---",
      "revision: r1",
      "decisions:",
      "  - key: choice-match",
      "    options:",
      "      - label: A",
      "        recommended: true",
      "      - label: B",
      "  - key: choice-action",
      "    options:",
      "      - label: A",
      "        recommended: true",
      "      - label: B",
      "  - key: choice-explicit-id",
      "    options:",
      "      - id: A",
      "        label: Option A",
      "        recommended: true",
      "      - id: B",
      "        label: Option B",
      "---",
      "",
      "# Case Bundle",
      "",
    ].join("\n"));
    writeFileSync(path.join(bundle, "owner-decisions.md"), [
      "# Owner Decisions",
      "",
      receiptBlock({
        decision_id: "dec-match-upper",
        receipt_id: "OD-001",
        bundle_id: "case-bundle",
        decision_key: "choice-match",
        target_revision: "r1",
        action: "select",
        selected_option: "A",
        decided_at: "2026-12-30T01:00:00.000Z",
      }),
      receiptBlock({
        decision_id: "dec-action-upper",
        receipt_id: "OD-002",
        bundle_id: "case-bundle",
        decision_key: "choice-action",
        target_revision: "r1",
        action: "B",
        decided_at: "2026-12-30T02:00:00.000Z",
      }),
      receiptBlock({
        decision_id: "dec-id-lower",
        receipt_id: "OD-003",
        bundle_id: "case-bundle",
        decision_key: "choice-explicit-id",
        target_revision: "r1",
        action: "select",
        selected_option: "a",
        decided_at: "2026-12-30T03:00:00.000Z",
      }),
    ].join("\n"));

    const result = scanDecisionOverrides(harness);
    expect(result.decisionsScanned).toBe(3);
    expect(result.decisionOverrides.map((item) => item.receiptId)).toEqual(["OD-002"]);
    expect(result.decisionOverrides[0]).toMatchObject({
      decisionKey: "choice-action",
      signals: ["override-recommended"],
      recommendedOption: "a",
      selectedOption: "b",
    });
  });

  test("ignores synthetic fixture and verification subdirs across notes/ and evidence/ while preserving real receipts", () => {
    const harness = tempDir("decision-fixture-filter-");
    const writeReceipt = (relDir: string, receiptId: string, bundleId: string): void => {
      const dir = path.join(harness, relDir);
      mkdirSync(dir, { recursive: true });
      writeFileSync(path.join(dir, "owner-decisions.md"), receiptBlock({
        decision_id: `dec-${receiptId.toLowerCase()}`,
        receipt_id: receiptId,
        bundle_id: bundleId,
        decision_key: "approve",
        target_revision: "r1",
        action: "revise",
        note: `Receipt ${receiptId}`,
        decided_at: "2026-12-30T01:00:00.000Z",
      }));
    };

    writeReceipt("notes/2026-12-30/real-note", "OD-REAL-1", "real-note");
    writeReceipt("evidence/run-real/plan-01", "OD-REAL-2", "plan-01");
    writeReceipt("evidence/cp-checkout", "OD-REAL-3", "cp-checkout");
    writeReceipt("evidence/base", "OD-REAL-4", "base");

    writeReceipt("evidence/run-a/_fixture/harness-template/notes/2026-12-25/demo", "OD-FAKE-1", "demo");
    writeReceipt("evidence/run-b/plan-02/fixture/notes/2026-12-30/sample", "OD-FAKE-2", "sample");
    writeReceipt("evidence/run-c/CP-1/fixture/.mstar/notes/2026-01-01/fake", "OD-FAKE-3", "fake");
    writeReceipt("evidence/run-d/steering", "OD-FAKE-4", "steering");
    writeReceipt("evidence/run-e/_temp", "OD-FAKE-5", "temp");
    writeReceipt("notes/2026-12-30/real-note/fixtures", "OD-FAKE-6", "fixtures");
    writeReceipt("notes/2026-12-30/real-note/packets", "OD-FAKE-7", "packets");
    writeReceipt("notes/2026-12-30/real-note/sealed", "OD-FAKE-8", "sealed");

    const result = scanDecisionOverrides(harness);
    expect(result.decisionsScanned).toBe(4);
    expect(result.decisionOverrides.map((item) => item.receiptId)).toEqual(["OD-REAL-4", "OD-REAL-3", "OD-REAL-2", "OD-REAL-1"]);
    expect(result.decisionOverrides.map((item) => item.sourcePath)).toEqual([
      "evidence/base/owner-decisions.md",
      "evidence/cp-checkout/owner-decisions.md",
      "evidence/run-real/plan-01/owner-decisions.md",
      "notes/2026-12-30/real-note/owner-decisions.md",
    ]);
  });
});

describe("checkCompassHealth", () => {
  test("throws CompassHealthError when neither compass skill exists", () => {
    const project = tempDir("compass-empty-");
    expect(() => checkCompassHealth({ projectDir: project })).toThrow(CompassHealthError);
  });

  test("reports fresh sync_commit as clean and flags missing or invalid sync_commit as warnings", () => {
    const project = tempDir("compass-sync-");
    const dpDir = path.join(project, ".agents", "skills", "design-principles");
    const pgDir = path.join(project, ".agents", "skills", "project-goals");
    mkdirSync(dpDir, { recursive: true });
    mkdirSync(pgDir, { recursive: true });
    writeFileSync(path.join(dpDir, "SKILL.md"), [
      "---",
      "name: design-principles",
      "---",
      "",
      "# Design Principles",
      "",
      "## Autonomy Tiers",
      "",
      "- L0",
      "",
    ].join("\n"));
    writeFileSync(path.join(pgDir, "SKILL.md"), [
      "---",
      "name: project-goals",
      'sync_commit: "not-a-sha"',
      "---",
      "",
      "# Project Goals",
      "",
    ].join("\n"));

    const result = checkCompassHealth({ projectDir: project });
    expect(result.compasses.find((entry) => entry.id === "design-principles")?.syncStatus).toBe("missing");
    expect(result.compasses.find((entry) => entry.id === "project-goals")?.syncStatus).toBe("invalid");
    expect(result.findings.some((entry) => entry.code === "compass.sync-commit-missing")).toBe(true);
    expect(result.findings.some((entry) => entry.code === "compass.sync-commit-invalid")).toBe(true);
    expect(result.findings.some((entry) => entry.code === "compass.design-principles.autonomy-tiers-missing")).toBe(false);
  });

  test("keeps distinct case-sensitive option ids separate while preserving unique case-insensitive fallback", () => {
    const harness = tempDir("decision-case-distinct-");
    const bundle = path.join(harness, "notes", "2026-12-30", "distinct-bundle");
    mkdirSync(bundle, { recursive: true });
    writeFileSync(path.join(bundle, "goal-contract.md"), [
      "---",
      "revision: r1",
      "decisions:",
      "  - key: dual-case",
      "    options:",
      "      - id: A",
      "        label: Upper A",
      "        recommended: true",
      "      - id: a",
      "        label: Lower a",
      "---",
      "",
      "# Distinct Case Bundle",
      "",
    ].join("\n"));
    writeFileSync(path.join(bundle, "owner-decisions.md"), [
      "# Owner Decisions",
      "",
      receiptBlock({
        decision_id: "dec-lower-override",
        receipt_id: "OD-001",
        bundle_id: "distinct-bundle",
        decision_key: "dual-case",
        target_revision: "r1",
        action: "select",
        selected_option: "a",
        decided_at: "2026-12-30T01:00:00.000Z",
      }),
    ].join("\n"));

    const result = scanDecisionOverrides(harness);
    expect(result.decisionsScanned).toBe(1);
    expect(result.decisionOverrides).toHaveLength(1);
    expect(result.decisionOverrides[0]).toMatchObject({
      receiptId: "OD-001",
      decisionKey: "dual-case",
      signals: ["override-recommended"],
      recommendedOption: "A",
      selectedOption: "a",
    });
  });
});
