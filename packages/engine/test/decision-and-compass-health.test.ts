import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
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

function writeOverrideReviewLedger(harness: string, reviews: readonly Record<string, unknown>[]): void {
  writeFileSync(path.join(harness, "decision-override-reviews.json"), JSON.stringify({ version: 1, reviews }));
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

  test("counts unparseable and incomplete owner-decision blocks while parsing valid receipts", () => {
    const harness = tempDir("decision-skipped-blocks-");
    const bundle = path.join(harness, "notes", "2026-12-30", "mixed-blocks");
    mkdirSync(bundle, { recursive: true });
    writeFileSync(path.join(bundle, "owner-decisions.md"), [
      "# Owner Decisions",
      "",
      "```yaml",
      'decision_id: "dec-valid"',
      'receipt_id: "OD-001"',
      'bundle_id: "mixed-blocks"',
      'decision_key: "approve"',
      'target_revision: "r1"',
      'action: "revise"',
      'note: "Valid receipt"',
      'decided_at: "2026-12-30T01:00:00.000Z"',
      "```",
      "",
      "```yaml",
      "key: [unclosed",
      "```",
      "",
      "```yaml",
      'decision_id: "dec-incomplete"',
      "```",
      "",
    ].join("\n"));
    const result = scanDecisionOverrides(harness);
    expect(result.decisionsScanned).toBe(1);
    expect(result.skippedDecisionBlocks).toBe(2);
    expect(result.decisionOverrides.map((item) => item.receiptId)).toEqual(["OD-001"]);
  });

  test("filters a settled decisionId/receiptId/targetRevision triple and reports settledCount", () => {
    const harness = tempDir("decision-settlement-filter-");
    const bundle = path.join(harness, "notes", "2026-12-30", "bundle-demo");
    mkdirSync(bundle, { recursive: true });
    writeFileSync(path.join(bundle, "owner-decisions.md"), [
      "# Owner Decisions",
      "",
      receiptBlock({
        decision_id: "dec-demo-1",
        receipt_id: "OD-001",
        bundle_id: "bundle-demo",
        decision_key: "approve",
        target_revision: "r1",
        action: "revise",
        note: "Tighten the demo guardrail.",
        decided_at: "2026-12-30T01:00:00.000Z",
      }),
      receiptBlock({
        decision_id: "dec-demo-2",
        receipt_id: "OD-002",
        bundle_id: "bundle-demo",
        decision_key: "merge-policy",
        target_revision: "r1",
        action: "revise",
        note: "Review the merge policy.",
        decided_at: "2026-12-30T01:05:00.000Z",
      }),
    ].join("\n"));
    writeOverrideReviewLedger(harness, [
      {
        decisionId: "dec-demo-1",
        receiptId: "OD-001",
        bundleId: "bundle-demo",
        decisionKey: "approve",
        targetRevision: "r1",
        reviewer: "reviewer-a",
        reason: "reviewed",
        reviewedAt: "2026-12-30T02:00:00.000Z",
      },
      {
        decisionId: "dec-demo-2",
        receiptId: "OD-002",
        bundleId: "bundle-demo",
        decisionKey: "merge-policy",
        targetRevision: "r0",
        reviewer: "reviewer-a",
        reason: "reviewed",
        reviewedAt: "2026-12-30T02:00:00.000Z",
      },
    ]);

    const scan = scanDecisionOverrides(harness) as unknown as {
      decisionOverrides: readonly { receiptId: string }[];
      settledCount?: number;
    };
    expect(scan.decisionOverrides.map((item) => item.receiptId)).toEqual(["OD-002"]);
    expect(scan.settledCount).toBe(1);
  });

  test("fails open when the settlement ledger is missing or corrupt", () => {
    for (const ledger of [undefined, "{ corrupt"] as const) {
      const harness = tempDir("decision-settlement-open-");
      const bundle = path.join(harness, "notes", "2026-12-30", "bundle-demo");
      mkdirSync(bundle, { recursive: true });
      writeFileSync(path.join(bundle, "owner-decisions.md"), [
        "# Owner Decisions",
        "",
        receiptBlock({
          decision_id: "dec-demo-1",
          receipt_id: "OD-001",
          bundle_id: "bundle-demo",
          decision_key: "approve",
          target_revision: "r1",
          action: "revise",
          note: "Tighten the demo guardrail.",
          decided_at: "2026-12-30T01:00:00.000Z",
        }),
      ].join("\n"));
      if (ledger !== undefined) writeFileSync(path.join(harness, "decision-override-reviews.json"), ledger);

      const scan = scanDecisionOverrides(harness) as unknown as {
        decisionOverrides: readonly { receiptId: string }[];
        settledCount?: number;
      };
      expect(scan.decisionOverrides.map((item) => item.receiptId), String(ledger)).toEqual(["OD-001"]);
      expect(scan.settledCount, String(ledger)).toBe(0);
    }
  });
});

describe("checkCompassHealth", () => {
  test("throws audit.health.decisions-missing when the decisions corpus is absent", () => {
    const project = tempDir("decisions-empty-");
    expect(() => checkCompassHealth({ projectDir: project })).toThrow(CompassHealthError);
    try {
      checkCompassHealth({ projectDir: project });
    } catch (error) {
      expect((error as CompassHealthError).code).toBe("audit.health.decisions-missing");
    }
  });

  test("reports sync_commit status, missing files, router advisory, precedents and subsystem goals", () => {
    const project = tempDir("decisions-health-");
    const decisionsDir = path.join(project, ".agents", "decisions");
    mkdirSync(path.join(decisionsDir, "precedents"), { recursive: true });
    writeFileSync(path.join(decisionsDir, "principles.md"), [
      "---",
      'kind: "principles"',
      "---",
      "",
      "# Principles",
      "",
      "## P1",
      "",
      ...Array.from({ length: 82 }, (_, i) => `- Principle detail ${i + 1}`),
      "",
    ].join("\n"));
    writeFileSync(path.join(decisionsDir, "goals.md"), [
      "---",
      'kind: "goals"',
      'sync_commit: "not-a-sha"',
      "---",
      "",
      "# Project Goals",
      "",
      "## Subsystem Goals & Guardrails",
      "",
      "| Subsystem | Goal | Guardrail / Signal | Gate / Eval Pointer | Status | Target |",
      "| --- | --- | --- | --- | --- | --- |",
      "| Engine | Deterministic authority | Pure core | `bun test` | active | v7 |",
      "",
    ].join("\n"));
    writeFileSync(path.join(decisionsDir, "precedents", "2026-12-30-merge-policy.md"), [
      "---",
      "status: active",
      "principles:",
      "  - P1",
      "subsystems: []",
      'reconsider_trigger: "When merge policy changes."',
      "source_type: owner-decision",
      "---",
      "",
      "# Merge policy",
      "",
    ].join("\n"));
    writeFileSync(path.join(decisionsDir, "precedents", "2026-12-29-superseded.md"), [
      "---",
      "status: superseded",
      "principles:",
      "  - P2",
      "subsystems: []",
      'reconsider_trigger: "When superseded policy is revisited."',
      "source_type: override",
      "---",
      "",
      "# Superseded",
      "",
    ].join("\n"));

    const result = checkCompassHealth({ projectDir: project });
    expect(result.decisions.find((entry) => entry.id === "principles")?.syncStatus).toBe("missing");
    expect(result.decisions.find((entry) => entry.id === "goals")?.syncStatus).toBe("invalid");
    expect(result.decisions.find((entry) => entry.id === "autonomy")?.exists).toBe(false);
    expect(result.findings.some((entry) => entry.code === "decisions.sync-commit-missing")).toBe(true);
    expect(result.findings.some((entry) => entry.code === "decisions.sync-commit-invalid")).toBe(true);
    expect(result.findings.some((entry) => entry.code === "decisions.file-missing")).toBe(true);
    expect(result.findings.some((entry) => entry.code === "decisions.length-advisory" && entry.severity === "advisory")).toBe(true);
    expect(result.findings.some((entry) => entry.code === "decisions.router-missing" && entry.severity === "advisory")).toBe(true);
    expect(result.planboardCandidates.some((entry) => entry.suggestedCommand === "mstar harness init --decisions")).toBe(true);
    expect(result.precedents).toEqual({ active: 1, total: 2 });
    expect(result.subsystems).toEqual([{
      subsystem: "Engine",
      goal: "Deterministic authority",
      guardrail: "Pure core",
      gatePointer: "bun test",
      status: "active",
      target: "v7",
    }]);
  });

  test("reports stale sync_commit drift on active precedents", () => {
    const project = tempDir("decisions-precedent-stale-");
    const git = (...args: string[]): string =>
      execFileSync("git", ["-c", "user.email=test@example.com", "-c", "user.name=Test", ...args], {
        cwd: project,
        encoding: "utf8",
      }).trim();
    git("init", "-q", "-b", "main");
    writeFileSync(path.join(project, "README.md"), "# Fixture\n");
    git("add", "-A");
    git("commit", "-q", "-m", "init");
    const sha = git("rev-parse", "HEAD");
    const decisionsDir = path.join(project, ".agents", "decisions");
    mkdirSync(path.join(decisionsDir, "precedents"), { recursive: true });
    writeFileSync(path.join(decisionsDir, "principles.md"), `---\nkind: "principles"\nsync_commit: "${sha}"\ncovered_paths:\n  - README.md\n---\n\n# Principles\n\n## P1\n`);
    writeFileSync(path.join(decisionsDir, "goals.md"), `---\nkind: "goals"\nsync_commit: "${sha}"\ncovered_paths:\n  - README.md\n---\n\n# Goals\n\n## Subsystem Goals & Guardrails\n\n| Subsystem | Goal | Guardrail |\n| --- | --- | --- |\n| Engine | Deterministic | Pure core |\n`);
    writeFileSync(path.join(decisionsDir, "autonomy.md"), `---\nkind: "autonomy"\nsync_commit: "${sha}"\ncovered_paths:\n  - README.md\n---\n\n# Autonomy\n\n## L0\n\n## L1\n\n## Single-override revocation ledger\n`);
    writeFileSync(path.join(decisionsDir, "precedents", "2026-12-30-ruling.md"), `---\nstatus: active\nprinciples:\n  - P1\nsubsystems: []\nreconsider_trigger: "Revisit when policy changes."\nsource_type: owner-decision\nsync_commit: "${sha}"\ncovered_paths:\n  - README.md\n---\n\n# Ruling\n`);
    writeFileSync(path.join(project, "README.md"), "# Changed\n");
    git("add", "-A");
    git("commit", "-q", "-m", "change readme");

    const result = checkCompassHealth({ projectDir: project });
    expect(result.findings.some((entry) => entry.code === "decisions.precedent-sync-commit-stale" && entry.severity === "warning")).toBe(true);
    expect(result.planboardCandidates.some((entry) => entry.title === "Refresh precedent sync_commit")).toBe(true);
  });

  test("refuses a configured decisions_dir whose parent segment is a symlink", () => {
    const parent = tempDir("decisions-parent-");
    const project = path.join(parent, "repo");
    mkdirSync(project, { recursive: true });
    const outside = tempDir("decisions-linked-outside-");
    symlinkSync(outside, path.join(parent, "shared"));
    writeFileSync(path.join(project, ".mstarc"), "[config]\ndecisions_dir=../shared/decisions\n");
    try {
      checkCompassHealth({ projectDir: project });
      throw new Error("expected symlink refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(CompassHealthError);
      expect((error as CompassHealthError).code).toBe("audit.health.symlink-refused");
    }
  });

  test("refuses symlinked decisions paths with audit.health.symlink-refused", () => {
    const project = tempDir("decisions-sym-");
    const outside = tempDir("decisions-outside-");
    mkdirSync(path.join(project, ".agents"), { recursive: true });
    symlinkSync(outside, path.join(project, ".agents", "decisions"));
    try {
      checkCompassHealth({ projectDir: project });
      throw new Error("expected symlink refusal");
    } catch (error) {
      expect(error).toBeInstanceOf(CompassHealthError);
      expect((error as CompassHealthError).code).toBe("audit.health.symlink-refused");
    }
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

  test("reports the override-review recovery in pending findings and planboard candidates", () => {
    const project = tempDir("decisions-override-pending-");
    mkdirSync(path.join(project, ".agents", "decisions"), { recursive: true });
    writeFileSync(
      path.join(project, ".agents", "decisions", "principles.md"),
      "---\nkind: \"principles\"\n---\n\n# Principles\n\n## P1\n",
    );
    const harness = tempDir("decisions-override-harness-");
    const bundle = path.join(harness, "notes", "2026-12-30", "bundle-demo");
    mkdirSync(bundle, { recursive: true });
    writeFileSync(path.join(bundle, "owner-decisions.md"), [
      "# Owner Decisions",
      "",
      receiptBlock({
        decision_id: "dec-demo-1",
        receipt_id: "OD-001",
        bundle_id: "bundle-demo",
        decision_key: "approve",
        target_revision: "r1",
        action: "revise",
        note: "Tighten the demo guardrail.",
        decided_at: "2026-12-30T01:00:00.000Z",
      }),
    ].join("\n"));

    const result = checkCompassHealth({ projectDir: project, harnessRoot: harness });
    const finding = result.findings.find((entry) => entry.code === "decisions.decision-overrides-pending");
    expect(finding?.message).toContain("mstar audit override-review");
    const candidate = result.planboardCandidates.find((entry) => entry.reason.includes("mstar audit override-review"));
    expect(candidate?.reason).toContain("active decision(s)");
    for (const flag of ["--decision-id", "--receipt-id", "--target-revision", "--reviewer", "--reason"]) {
      expect(finding?.message).toContain(flag);
      expect(candidate?.reason).toContain(flag);
    }
    expect(candidate?.suggestedCommand.startsWith("mstar planboard add ")).toBe(true);
  });

  test("drops a settled override from findings, summary count, and planboard candidates", () => {
    const project = tempDir("decisions-override-settled-");
    mkdirSync(path.join(project, ".agents", "decisions"), { recursive: true });
    writeFileSync(
      path.join(project, ".agents", "decisions", "principles.md"),
      "---\nkind: \"principles\"\n---\n\n# Principles\n\n## P1\n",
    );
    const harness = tempDir("decisions-override-settled-harness-");
    const bundle = path.join(harness, "notes", "2026-12-30", "bundle-demo");
    mkdirSync(bundle, { recursive: true });
    writeFileSync(path.join(bundle, "owner-decisions.md"), [
      "# Owner Decisions",
      "",
      receiptBlock({
        decision_id: "dec-demo-1",
        receipt_id: "OD-001",
        bundle_id: "bundle-demo",
        decision_key: "approve",
        target_revision: "r1",
        action: "revise",
        note: "Tighten the demo guardrail.",
        decided_at: "2026-12-30T01:00:00.000Z",
      }),
    ].join("\n"));
    writeOverrideReviewLedger(harness, [
      {
        decisionId: "dec-demo-1",
        receiptId: "OD-001",
        bundleId: "bundle-demo",
        decisionKey: "approve",
        targetRevision: "r1",
        reviewer: "reviewer-a",
        reason: "reviewed",
        reviewedAt: "2026-12-30T02:00:00.000Z",
      },
    ]);

    const result = checkCompassHealth({ projectDir: project, harnessRoot: harness });
    expect(result.findings.some((entry) => entry.code === "decisions.decision-overrides-pending")).toBe(false);
    expect(result.decisionOverrideSummary.overrideCount).toBe(0);
    expect(result.planboardCandidates.some((entry) => entry.reason.includes("mstar audit override-review") || entry.suggestedCommand.includes("mstar audit override-review"))).toBe(false);
  });
});
