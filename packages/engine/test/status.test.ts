/**
 * Engine status module — status.json schema validation and residual severity
 * normalization.
 *
 * Spec sources:
 * - `skills/mstar-artifacts/references/status-and-residuals.md`
 *   (v2 schema, severity enum, lifecycle closure rules)
 * - `packages/engine/src/kernel/core.ts` (ValidationResult/GateResult shapes)
 */
import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createFsStore, setArtifactStore } from "../src/domains/workflow/store.js";
import {
  normalizeSeverity,
  resolveCompassEnforcement,
  resolveMstarcEnforcement,
  resolveRepoEnforcement,
  validatePlanRow,
  validateResidual,
  validateStatus,
  validateStatusV2,
} from "../src/domains/workflow/status.js";
import { writeJson } from "../src/kernel/core.js";
import type { GateResult } from "../src/kernel/core.js";

function tmpRoot(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function withHarness<T>(prefix: string, fn: (dir: string) => T | Promise<T>): T | Promise<T> {
  const dir = tmpRoot(prefix);
  setArtifactStore(createFsStore(dir));
  const cleanup = () => rmSync(dir, { recursive: true, force: true });
  try {
    const out = fn(dir);
    if (out instanceof Promise) return out.finally(cleanup);
    cleanup();
    return out;
  } catch (error) {
    cleanup();
    throw error;
  }
}

afterEach(() => {
  setArtifactStore(undefined);
});

const violationsOf = (result: GateResult): string[] => result.violations.map((v) => v.code);

function expectViolations(result: GateResult, ...expected: string[]): void {
  expect(result.ok).toBe(false);
  for (const code of expected) expect(violationsOf(result)).toContain(code);
}

const entry = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: "R1",
  title: "Finding title",
  severity: "low",
  source: "QC-#1 qc1.md F-101 @ <review-range>",
  scope: "src/example.ts",
  decision: "defer",
  owner: "@fullstack-dev",
  target: "Before plan 02",
  tracking: null,
  ...overrides,
});

const row = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: "plan-a",
  title: "Plan title",
  file: ".mstar/plans/plan-a.md",
  status: "Todo",
  ...overrides,
});

const doc = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  version: 1,
  updated_at: "2026-08-08",
  plans: [],
  residual_findings: {},
  metadata: {},
  ...overrides,
});

const v2doc = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  version: 2,
  updated_at: "2026-08-19",
  workflows: [],
  ...overrides,
});

const wfEntry = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: "wf-1",
  type: "plan",
  started_at: "2026-08-19T08:00:00Z",
  dir: "workflows/wf-1",
  ...overrides,
});

function writeSnapshot(harnessDir: string, id: string, status: "running" | "completed"): void {
  const dir = join(harnessDir, "workflows", id);
  mkdirSync(dir, { recursive: true });
  writeJson(join(dir, "snapshot.json"), {
    schema_version: 1,
    id,
    type: "plan",
    status,
    started_at: "2026-08-19T08:00:00Z",
    ...(status === "completed" ? { ended_at: "2026-08-19T09:00:00Z" } : {}),
    updated_at: "2026-08-19",
    plans: [],
  });
}

function omit<T extends Record<string, unknown>>(obj: T, key: string): Record<string, unknown> {
  const { [key]: _drop, ...rest } = obj;
  void _drop;
  return rest;
}

describe("normalizeSeverity", () => {
  test.each([
    ["warning", "warning"],
    [null, "medium"],
    ["", "medium"],
    ["critical", "critical"],
    ["high", "high"],
    ["medium", "medium"],
    ["low", "low"],
    ["nit", "nit"],
    ["Major", "Major"],
  ] as const)("normalizeSeverity(%j) -> %j", (input, expected) => {
    expect(normalizeSeverity(input)).toBe(expected);
  });
});

describe("validatePlanRow", () => {
  test("valid minimal row (canonical id key) passes", () => {
    expect(validatePlanRow(row()).violations).toEqual([]);
  });

  test.each([
    ["plan_id-only row", { ...omit(row(), "id"), plan_id: "plan-a" }, "status.plan-row.missing-id"],
    ["missing id", omit(row(), "id"), "status.plan-row.missing-id"],
    ["missing title", omit(row(), "title"), "status.plan-row.missing-title"],
    ["missing file", omit(row(), "file"), "status.plan-row.missing-file"],
    ["invalid status", row({ status: "Finished" }), "status.plan-row.invalid-status"],
    ["non-object metadata", row({ metadata: [] }), "status.plan-row.invalid-metadata"],
    ["empty-string id", row({ id: "  " }), "status.plan-row.invalid-id"],
  ] as const)("rejects %s", (_label, input, code) => {
    expectViolations(validatePlanRow(input), code);
  });
});

describe("validateResidual", () => {
  test("valid open and closed entries pass", () => {
    expect(validateResidual(entry()).violations).toEqual([]);
    expect(validateResidual(entry({ lifecycle: "open" })).ok).toBe(true);
    expect(
      validateResidual(entry({ lifecycle: "resolved", closed_at: "2026-08-07", closure_note: "fixed and verified" })).violations,
    ).toEqual([]);
  });

  test.each<[string, unknown]>([
    ["string", "R1"],
    ["number", 42],
    ["null", null],
    ["array", ["R1"]],
  ])("non-object entry (%s) is rejected", (_label, value) => {
    expectViolations(validateResidual(value), "status.residual.invalid");
  });

  test.each(["id", "title", "severity", "source", "scope", "decision", "owner", "target", "tracking"] as const)(
    "missing required field %s is rejected",
    (field) => {
      expectViolations(validateResidual(omit(entry(), field)), `status.residual.missing-${field}`);
    },
  );

  test.each([
    ["non-string id", entry({ id: 42 }), "status.residual.invalid-id"],
    ["retired severity warning", entry({ severity: "warning" }), "status.residual.invalid-severity"],
    ["unknown severity Major", entry({ severity: "Major" }), "status.residual.invalid-severity"],
    ["unknown severity info", entry({ severity: "info" }), "status.residual.invalid-severity"],
    ["null severity", entry({ severity: null }), "status.residual.invalid-severity"],
    ["invalid decision", entry({ decision: "maybe" }), "status.residual.invalid-decision"],
    ["invalid lifecycle", entry({ lifecycle: "closed" }), "status.residual.invalid-lifecycle"],
    ["invalid closed_at on resolved", entry({ lifecycle: "resolved", closed_at: "not-a-date", closure_note: "x" }), "status.residual.invalid-closed-at"],
    ["invalid closed_at on open", entry({ lifecycle: "open", closed_at: "2026/08/07" }), "status.residual.invalid-closed-at"],
  ] as const)("rejects %s", (_label, input, code) => {
    expectViolations(validateResidual(input), code);
  });

  test("closed lifecycles require closed_at + closure_note", () => {
    for (const lifecycle of ["resolved", "waived", "superseded", "duplicate"]) {
      expectViolations(validateResidual(entry({ lifecycle })), "status.residual.closed-missing-closed-at", "status.residual.closed-missing-closure-note");
    }
    const closedWithAtOnly = validateResidual(entry({ lifecycle: "resolved", closed_at: "2026-08-07" }));
    expect(violationsOf(closedWithAtOnly)).toContain("status.residual.closed-missing-closure-note");
    expect(violationsOf(closedWithAtOnly)).not.toContain("status.residual.closed-missing-closed-at");
  });
});

describe("validateStatusV2", () => {
  test("accepts parsed object, file path, and active workflow entries (incl. nested relative dir)", () => {
    expect(validateStatusV2(v2doc()).ok).toBe(true);
    expect(validateStatusV2(v2doc({ workflows: [wfEntry(), wfEntry({ id: "iter-1", type: "iteration", dir: "custom/workflows/iter-1" })] })).violations).toEqual([]);
    withHarness("status-v2-file-", (dir) => {
      const statusPath = join(dir, "status.json");
      writeFileSync(statusPath, JSON.stringify(v2doc()), "utf8");
      expect(validateStatusV2(statusPath).ok).toBe(true);
    });
  });

  test.each([
    ["v1 input", doc(), "status.migration-required"],
    ["v2 with root plans[]", v2doc({ plans: [] }), "status.migration-required"],
    ["v2 with root residual_findings entries", v2doc({ residual_findings: { "plan-a": [{ id: "R1" }] } }), "status.migration-required"],
    ["v2 with empty root residual_findings", v2doc({ residual_findings: {} }), "status.migration-required"],
    ["missing version", v2doc({ version: undefined }), "status.migration-required"],
    ["string version", v2doc({ version: "2" }), "status.migration-required"],
    ["version 3", v2doc({ version: 3 }), "status.migration-required"],
    ["null doc", null, "status.invalid-doc"],
    ["array doc", [], "status.invalid-doc"],
    ["missing updated_at", v2doc({ updated_at: undefined }), "status.missing-updated-at"],
    ["missing workflows", v2doc({ workflows: undefined }), "status.missing-workflows"],
    ["non-array workflows", v2doc({ workflows: {} }), "status.invalid-workflows"],
    ["timestamp updated_at", v2doc({ updated_at: "2026-08-08T00:00:00Z" }), "status.invalid-updated-at"],
    ["workflow missing id", v2doc({ workflows: [wfEntry({ id: undefined })] }), "status.workflow.missing-id"],
    ["workflow missing type", v2doc({ workflows: [wfEntry({ type: undefined })] }), "status.workflow.missing-type"],
    ["workflow invalid type", v2doc({ workflows: [wfEntry({ type: "sprint" })] }), "status.workflow.invalid-type"],
    ["workflow missing started_at", v2doc({ workflows: [wfEntry({ started_at: undefined })] }), "status.workflow.missing-started-at"],
    ["workflow missing dir", v2doc({ workflows: [wfEntry({ dir: undefined })] }), "status.workflow.missing-dir"],
    ["workflow abs dir", v2doc({ workflows: [wfEntry({ dir: "/abs/path" })] }), "status.workflow.invalid-dir"],
    ["workflow traversal dir", v2doc({ workflows: [wfEntry({ dir: "workflows/../escape" })] }), "status.workflow.invalid-dir"],
    ["workflow windows abs dir", v2doc({ workflows: [wfEntry({ dir: "C:\\abs\\path" })] }), "status.workflow.invalid-dir"],
    ["workflow duplicate id", v2doc({ workflows: [wfEntry(), wfEntry()] }), "status.workflow.duplicate-id"],
  ] as const)("rejects %s", (_label, input, code) => {
    expectViolations(validateStatusV2(input), code);
  });

  test("malformed JSON file yields a violation, not a throw", () => {
    withHarness("status-v2-invalid-json-", (dir) => {
      const file = join(dir, "status.json");
      writeFileSync(file, "{ not json", "utf8");
      expectViolations(validateStatusV2(file), "status.invalid-json");
    });
  });

  describe("removal-at-terminal invariant", () => {
    test("missing, terminal, active, and mismatched snapshot checks", () => {
      withHarness("status-v2-snap-", (dir) => {
        const statusPath = join(dir, "status.json");
        writeJson(statusPath, v2doc({ workflows: [wfEntry()] }));
        expectViolations(validateStatusV2(statusPath), "status.workflow.snapshot-missing");

        writeSnapshot(dir, "wf-1", "completed");
        expectViolations(validateStatusV2(statusPath), "status.workflow.terminal-listed");

        writeSnapshot(dir, "wf-1", "running");
        expect(validateStatusV2(statusPath).violations).toEqual([]);

        writeJson(statusPath, v2doc({ workflows: [wfEntry({ type: "iteration" })] }));
        expectViolations(validateStatusV2(statusPath), "status.workflow.mismatched-type");

        writeJson(statusPath, v2doc({ workflows: [wfEntry({ started_at: "2026-08-19T00:00:00Z" })] }));
        expectViolations(validateStatusV2(statusPath), "status.workflow.mismatched-started-at");
      });
    });

    test("doc input checks on-disk invariant only when harnessDir is supplied", () => {
      expect(validateStatusV2(v2doc({ workflows: [wfEntry()] })).ok).toBe(true);
      withHarness("status-v2-doc-harness-", (dir) => {
        expectViolations(validateStatusV2(v2doc({ workflows: [wfEntry()] }), { harnessDir: dir }), "status.workflow.snapshot-missing");
      });
    });

    test("symlink resolution is location-based (outside fails, inside passes)", () => {
      withHarness("status-v2-symlink-escape-", (dir) => {
        withHarness("status-v2-symlink-outside-", (outside) => {
          writeSnapshot(outside, "wf-1", "running");
          mkdirSync(join(dir, "workflows"));
          symlinkSync(join(outside, "workflows", "wf-1"), join(dir, "workflows", "wf-1"), "dir");
          const statusPath = join(dir, "status.json");
          writeJson(statusPath, v2doc({ workflows: [wfEntry()] }));
          expectViolations(validateStatusV2(statusPath), "status.workflow.snapshot-outside-harness");
        });
      });

      withHarness("status-v2-symlink-inside-", (dir) => {
        writeSnapshot(dir, "real-wf-1", "running");
        symlinkSync(join(dir, "workflows", "real-wf-1"), join(dir, "workflows", "wf-1"), "dir");
        const statusPath = join(dir, "status.json");
        writeJson(statusPath, v2doc({ workflows: [wfEntry()] }));
        expect(validateStatusV2(statusPath).violations).toEqual([]);
      });
    });
  });
});

describe("validateStatus", () => {
  test("is the relocated v2 validator (hard cutover, not a dual path)", () => {
    expect(validateStatus).toBe(validateStatusV2);
  });
});

describe("resolveCompassEnforcement — repo compass enforcement: hard", () => {
  const writeCompass = (harnessDir: string, iterationId: string, content: string): void => {
    const dir = join(harnessDir, "iterations", iterationId);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "delivery-compass.md"), content, "utf8");
  };
  const fm = (body: string) => `---\n${body}---\n\n# Delivery Compass\n`;

  test("missing harness or iterations dir returns none", () => {
    withHarness("mstar-compass-enf-", (root) => {
      expect(resolveCompassEnforcement(join(root, "no-harness"))).toEqual({ hard: false, source: "none" });
      const harness = join(root, "h");
      mkdirSync(harness, { recursive: true });
      expect(resolveCompassEnforcement(harness)).toEqual({ hard: false, source: "none" });
      mkdirSync(join(harness, "iterations", "20260808-demo"), { recursive: true });
      expect(resolveCompassEnforcement(harness)).toEqual({ hard: false, source: "none" });
    });
  });

  test.each([
    ["quoted active hard", [["20260808-demo", fm('iteration_id: 20260808-demo\nstatus: "active"\nenforcement: "hard"\n')]], { hard: true, source: "compass" }],
    ["unquoted active hard", [["20260808-demo", fm("iteration_id: 20260808-demo\nstatus: active\nenforcement: hard\n")]], { hard: true, source: "compass" }],
    ["comment inside frontmatter", [["20260808-demo", fm("iteration_id: 20260808-demo\nstatus: active\n# policy: opt-in hard gate\nenforcement: hard\n")]], { hard: true, source: "compass" }],
    ["flat-only flow list trailing separator", [["20260808-demo", fm("iteration_id: 20260808-demo\nstatus: active\nreview_targets: [a,]\nenforcement: hard\n")]], { hard: true, source: "compass" }],
    ["active without enforcement", [["20260808-demo", fm("iteration_id: 20260808-demo\nstatus: active\n")]], { hard: false, source: "none" }],
    ["active enforcement: soft", [["20260808-demo", fm("iteration_id: 20260808-demo\nstatus: active\nenforcement: soft\n")]], { hard: false, source: "none" }],
    ["completed hard + active hard", [
      ["20260701-a", fm("iteration_id: 20260701-a\nstatus: completed\nenforcement: hard\n")],
      ["20260808-b", fm("iteration_id: 20260808-b\nstatus: active\nenforcement: hard\n")],
    ], { hard: true, source: "compass" }],
    ["only completed hard compasses", [
      ["20260601-old", fm("iteration_id: 20260601-old\nstatus: completed\nenforcement: hard\n")],
      ["20260701-older", fm("iteration_id: 20260701-older\nstatus: completed\nenforcement: hard\n")],
    ], { hard: false, source: "none" }],
    ["completed hard + active soft", [
      ["20260601-old", fm("iteration_id: 20260601-old\nstatus: completed\nenforcement: hard\n")],
      ["20260808-now", fm("iteration_id: 20260808-now\nstatus: active\nenforcement: soft\n")],
    ], { hard: false, source: "none" }],
    ["locked hard", [["20260808-locked", fm("iteration_id: 20260808-locked\nstatus: locked\nenforcement: hard\n")]], { hard: true, source: "compass" }],
    ["status-less hard", [["20260808-demo", fm("iteration_id: 20260808-demo\nenforcement: hard\n")]], { hard: false, source: "none" }],
    ["body prose only", [["20260808-demo", "---\niteration_id: 20260808-demo\nstatus: active\n---\n\nenforcement: hard\n"]], { hard: false, source: "none" }],
  ] as const)("%s", (_label, compasses, expected) => {
    withHarness("mstar-compass-enf-", (root) => {
      const harness = join(root, "h");
      for (const [id, content] of compasses) writeCompass(harness, id, content);
      expect(resolveCompassEnforcement(harness)).toEqual(expected);
    });
  });
});

describe("resolveMstarcEnforcement / resolveRepoEnforcement", () => {
  test.each([
    ["enforcement=hard", "[config]\nenforcement=hard\n", { hard: true, source: "mstarc" }],
    ["enforcement=soft", "[config]\nenforcement=soft\n", { hard: false, source: "mstarc" }],
    ["missing .mstarc", undefined, { hard: false, source: "none" }],
    ["no enforcement key", "[config]\nplan_dir=plans\n", { hard: false, source: "none" }],
  ] as const)("resolveMstarcEnforcement: %s", (_label, content, expected) => {
    withHarness("mstar-rc-enf-", (root) => {
      if (content !== undefined) writeFileSync(join(root, ".mstarc"), content);
      expect(resolveMstarcEnforcement(join(root, ".mstar"))).toEqual(expected);
    });
  });

  test("a .mstarc above the repo root is never adopted", () => {
    withHarness("mstar-rc-enf-", (root) => {
      mkdirSync(join(root, "proj"), { recursive: true });
      writeFileSync(join(root, ".mstarc"), "[config]\nenforcement=hard\n");
      expect(resolveMstarcEnforcement(join(root, "proj", ".mstar"))).toEqual({ hard: false, source: "none" });
    });
  });

  test("resolveRepoEnforcement: .mstarc beats a hard compass; compass applies when no .mstarc", () => {
    withHarness("mstar-rc-enf-", (root) => {
      const harness = join(root, "h");
      const compassDir = join(harness, "iterations", "20260808-demo");
      mkdirSync(compassDir, { recursive: true });
      writeFileSync(join(compassDir, "delivery-compass.md"), "---\niteration_id: 20260808-demo\nstatus: active\nenforcement: hard\n---\n");

      expect(resolveRepoEnforcement(harness)).toEqual({ hard: true, source: "compass" });
      writeFileSync(join(root, ".mstarc"), "[config]\nenforcement=soft\n");
      expect(resolveRepoEnforcement(harness)).toEqual({ hard: false, source: "mstarc" });
      writeFileSync(join(root, ".mstarc"), "[config]\nenforcement=hard\n");
      expect(resolveRepoEnforcement(harness)).toEqual({ hard: true, source: "mstarc" });
    });
  });
});
