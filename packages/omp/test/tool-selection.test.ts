// see docs/specs/tooling/tool-admission.md
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

type Intent = "create-bind" | "adopt-bind" | "checkpoint" | "start-handoff" | "complete-handoff";

type CapabilityTable = Readonly<Record<string, readonly Intent[]>>;

const BASELINE: CapabilityTable = Object.fromEntries(
  liveRecords().map((record) => [record.id, record.routingIntents as readonly Intent[]] as const),
);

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

function liveRecords(): readonly Readonly<{ id: string; routingIntents: readonly string[] }>[] {
  const manifest = JSON.parse(
    readFileSync(new URL("../../../scripts/tool-admission.manifest.json", import.meta.url), "utf8"),
  ) as { records: readonly Readonly<{ id: string; routingIntents: readonly string[] }>[] };
  return manifest.records;
}

const REMOVED: CapabilityTable = {
  mstar_coordinator: BASELINE.mstar_coordinator,
  mstar_model_handoff: BASELINE.mstar_model_handoff,
};

const OVERLAP: CapabilityTable = {
  mstar_coordinator: [...BASELINE.mstar_coordinator, "adopt-bind"],
  mstar_model_handoff: BASELINE.mstar_model_handoff,
  mstar_phase2: BASELINE.mstar_phase2,
};

describe("tool admission selection fixture - static inventory", () => {
  test("every fixture intent is declared by exactly one admitted record", () => {
    for (const task of TASKS) {
      const owners = liveRecords()
        .filter((record) => (record.routingIntents as readonly Intent[]).includes(task.intent))
        .map((record) => record.id);
      expect(owners).toHaveLength(1);
    }
  });

  test("the fixture receipts cover exactly the admitted inventory", () => {
    expect(Object.keys(RECEIPTS).sort()).toEqual(liveRecords().map((record) => record.id).sort());
  });

  test("the overlap variant keeps the ids and the removed variant drops one", () => {
    expect(Object.keys(OVERLAP).sort()).toEqual(Object.keys(BASELINE).sort());
    expect(Object.keys(REMOVED).sort()).toEqual(
      Object.keys(BASELINE).filter((id) => id !== "mstar_phase2").sort(),
    );
  });
});

describe("tool admission selection fixture - synthetic behavior", () => {
  test("the baseline routes every task to its single owner", () => {
    const rows = rowsFor("baseline", BASELINE);
    const summary = summarize(rows);
    const ownedReceiptBytes = TASKS.reduce(
      (total, task) => total + Buffer.byteLength(RECEIPTS[expectedOwner(task.intent)], "utf8"),
      0,
    );
    expect(summary).toMatchObject({
      success: TASKS.length,
      selectionErrors: 0,
      repeatedCalls: 0,
      boundaryViolations: 0,
    });
    expect(summary.resultBytes).toBe(ownedReceiptBytes);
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

  test("rows follow the report outcome rule and size a receipt only when one is routed", () => {
    for (const row of [...rowsFor("baseline", BASELINE), ...rowsFor("removed", REMOVED), ...rowsFor("overlap", OVERLAP)]) {
      const expectedOutcome = row.grade === "pass"
        ? "success"
        : row.friction.refusalProxy > 0
          ? "refusal"
          : "unknown";
      expect(row.outcome).toBe(expectedOutcome);
      expect(row.closureBytes === null).toBe(row.failureReason === "selection-error:none");
    }
  });
});
