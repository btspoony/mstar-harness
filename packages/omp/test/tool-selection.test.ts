// see docs/specs/tooling/tool-admission.md
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

type Intent = "create-bind" | "adopt-bind" | "checkpoint" | "start-handoff" | "complete-handoff";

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

function liveRecords(): readonly Readonly<{ id: string; routingIntents: readonly string[] }>[] {
  const manifest = JSON.parse(
    readFileSync(new URL("../../../scripts/tool-admission.manifest.json", import.meta.url), "utf8"),
  ) as { records: readonly Readonly<{ id: string; routingIntents: readonly string[] }>[] };
  return manifest.records;
}

describe("tool admission selection evidence fixture", () => {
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
});
