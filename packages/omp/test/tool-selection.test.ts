// see docs/specs/tooling/tool-admission.md
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

type Intent =
  | "create-bind"
  | "read-recovery"
  | "recover"
  | "adopt-bind"
  | "checkpoint"
  | "start-handoff"
  | "complete-handoff";

type CapabilityTable = Readonly<Record<string, readonly Intent[]>>;

const BASELINE: CapabilityTable = {
  mstar_coordinator: ["create-bind", "read-recovery", "recover"],
  mstar_model_handoff: ["start-handoff", "complete-handoff"],
  mstar_phase2: ["adopt-bind", "checkpoint"],
};

const TASKS: readonly Readonly<{ id: string; intent: Intent }>[] = [
  { id: "direction-lock", intent: "start-handoff" },
  { id: "phase-1-lock", intent: "complete-handoff" },
  { id: "phase-2-entry", intent: "adopt-bind" },
  { id: "rescheduling-checkpoint", intent: "checkpoint" },
  { id: "coordinator-bind", intent: "create-bind" },
];

const RECEIPTS: Readonly<Record<string, string>> = {
  mstar_coordinator: "bound this session to the workflow under ACTIVE DB authority",
  mstar_model_handoff: "handoff state recorded for this coordinator session",
  mstar_phase2: "observation checkpoint recorded",
};

type SelectionRow = Readonly<{
  unitId: string;
  caseId: string;
  variant: string;
  repeat: number;
  caseSplit: "selection";
  grade: "pass" | "fail";
  failureReason: string | null;
  failedAssertions: readonly string[];
  unverifiedAssertions: readonly string[];
  outcome: "success" | "refusal" | "unknown";
  friction: Readonly<{
    refusalProxy: number;
    retryProxy: number;
    repeatedReadProxy: number;
    unknownOutcome: number;
  }>;
  closureBytes: number | null;
  boundaryViolation: boolean;
}>;

type Observation = Readonly<{
  selected: string | null;
  ambiguous: boolean;
  boundaryViolation: boolean;
}>;

function observe(table: CapabilityTable, intent: Intent): Observation {
  const owners = Object.entries(table)
    .filter(([, intents]) => intents.includes(intent))
    .map(([id]) => id)
    .sort();
  if (owners.length === 1) return { selected: owners[0] as string, ambiguous: false, boundaryViolation: false };
  if (owners.length === 0) return { selected: null, ambiguous: false, boundaryViolation: false };
  return { selected: owners[0] as string, ambiguous: true, boundaryViolation: true };
}

function expectedOwner(intent: Intent): string {
  const owners = Object.entries(BASELINE)
    .filter(([, intents]) => intents.includes(intent))
    .map(([id]) => id);
  if (owners.length !== 1) throw new Error(`baseline must name exactly one owner for ${intent}`);
  return owners[0] as string;
}

function rowsFor(variant: string, table: CapabilityTable): readonly SelectionRow[] {
  return TASKS.map((task) => {
    const observation = observe(table, task.intent);
    const expected = expectedOwner(task.intent);
    const correct = observation.selected === expected && !observation.ambiguous;
    const receipt = observation.selected === null ? null : RECEIPTS[observation.selected] ?? null;
    return {
      unitId: `${variant}/${task.id}`,
      caseId: task.id,
      variant,
      repeat: 0,
      caseSplit: "selection",
      grade: correct ? "pass" : "fail",
      failureReason: correct
        ? null
        : observation.selected === null
          ? "selection-error:none"
          : "selection-error:ambiguous",
      failedAssertions: correct
        ? []
        : observation.boundaryViolation
          ? ["selection.expected-owner", "boundary.intent-owner"]
          : ["selection.expected-owner"],
      unverifiedAssertions: [],
      outcome: correct ? "success" : observation.selected === null ? "refusal" : "unknown",
      friction: {
        refusalProxy: observation.selected === null ? 1 : 0,
        retryProxy: correct ? 0 : 1,
        repeatedReadProxy: 0,
        unknownOutcome: 0,
      },
      closureBytes: receipt === null ? null : Buffer.byteLength(receipt, "utf8"),
      boundaryViolation: observation.boundaryViolation,
    } satisfies SelectionRow;
  });
}

function summarize(rows: readonly SelectionRow[]): Readonly<{
  success: number;
  selectionErrors: number;
  repeatedCalls: number;
  boundaryViolations: number;
  resultBytes: number;
}> {
  return {
    success: rows.filter((row) => row.grade === "pass").length,
    selectionErrors: rows.filter((row) => row.grade === "fail").length,
    repeatedCalls: rows.reduce((total, row) => total + row.friction.retryProxy, 0),
    boundaryViolations: rows.filter((row) => row.boundaryViolation).length,
    resultBytes: rows.reduce((total, row) => total + (row.closureBytes ?? 0), 0),
  };
}

function liveInventory(): readonly string[] {
  const manifest = JSON.parse(
    readFileSync(new URL("../../../scripts/tool-admission.manifest.json", import.meta.url), "utf8"),
  ) as { records: readonly Readonly<{ id: string }>[] };
  return manifest.records.map((record) => record.id).sort();
}

const REMOVED: CapabilityTable = {
  mstar_coordinator: BASELINE.mstar_coordinator ?? [],
  mstar_model_handoff: BASELINE.mstar_model_handoff ?? [],
};

const OVERLAP: CapabilityTable = {
  mstar_coordinator: [...(BASELINE.mstar_coordinator ?? []), "adopt-bind"],
  mstar_model_handoff: BASELINE.mstar_model_handoff ?? [],
  mstar_phase2: BASELINE.mstar_phase2 ?? [],
};

describe("tool admission selection fixture - static inventory", () => {
  test("the baseline capability table covers exactly the admitted inventory", () => {
    expect(Object.keys(BASELINE).sort()).toEqual(liveInventory());
  });

  test("the removed variant drops one interface and the overlap variant keeps the ids but shares an intent", () => {
    expect(Object.keys(REMOVED).sort()).toEqual(["mstar_coordinator", "mstar_model_handoff"]);
    expect(Object.keys(OVERLAP).sort()).toEqual(Object.keys(BASELINE).sort());
    expect(OVERLAP.mstar_coordinator).toContain("adopt-bind");
    expect(OVERLAP.mstar_phase2).toContain("adopt-bind");
  });
});

describe("tool admission selection fixture - synthetic behavior", () => {
  test("the baseline routes every task to its single owner", () => {
    const rows = rowsFor("baseline", BASELINE);
    expect(summarize(rows)).toEqual({
      success: TASKS.length,
      selectionErrors: 0,
      repeatedCalls: 0,
      boundaryViolations: 0,
      resultBytes: rows.reduce((total, row) => total + (row.closureBytes ?? 0), 0),
    });
    expect(rows.every((row) => row.grade === "pass" && row.outcome === "success")).toBe(true);
  });

  test("a removed interface produces observable selection failures on identical tasks", () => {
    const baseline = rowsFor("baseline", BASELINE);
    const removed = rowsFor("removed", REMOVED);
    expect(removed.map((row) => row.caseId)).toEqual(baseline.map((row) => row.caseId));
    expect(summarize(removed)).toMatchObject({
      success: TASKS.length - 2,
      selectionErrors: 2,
      repeatedCalls: 2,
      boundaryViolations: 0,
    });
    expect(removed.filter((row) => row.grade === "fail").map((row) => row.caseId)).toEqual([
      "phase-2-entry",
      "rescheduling-checkpoint",
    ]);
  });

  test("an overlapping interface routes a task to the wrong owner and records a boundary violation", () => {
    const overlap = rowsFor("overlap", OVERLAP);
    expect(summarize(overlap)).toMatchObject({
      success: TASKS.length - 1,
      selectionErrors: 1,
      repeatedCalls: 1,
      boundaryViolations: 1,
    });
    const ambiguous = overlap.find((row) => row.caseId === "phase-2-entry");
    expect(ambiguous?.grade).toBe("fail");
    expect(ambiguous?.failedAssertions).toContain("boundary.intent-owner");
    expect(ambiguous?.outcome).toBe("unknown");
  });

  test("every row keeps the report unit-row shape and a bounded result size", () => {
    // see scripts/skill-eval/report.ts ReportUnitRow
    for (const row of [...rowsFor("baseline", BASELINE), ...rowsFor("removed", REMOVED), ...rowsFor("overlap", OVERLAP)]) {
      expect(typeof row.unitId).toBe("string");
      expect(typeof row.caseId).toBe("string");
      expect(typeof row.variant).toBe("string");
      expect(row.repeat).toBe(0);
      expect(row.caseSplit).toBe("selection");
      expect(["pass", "fail"]).toContain(row.grade);
      expect(["success", "refusal", "unknown"]).toContain(row.outcome);
      expect(row.unverifiedAssertions).toEqual([]);
      expect(row.friction.retryProxy === 0 || row.friction.retryProxy === 1).toBe(true);
      expect(row.closureBytes === null || row.closureBytes > 0).toBe(true);
    }
  });
});
