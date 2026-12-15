// see docs/specs/tooling/tool-admission.md
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

type Intent = "create-bind";

const TASKS: readonly Readonly<{ id: string; intent: Intent }>[] = [
  { id: "coordinator-bind", intent: "create-bind" },
];

const RECEIPTS: Readonly<Record<string, string>> = {
  mstar_coordinator: "bound this session to the workflow under ACTIVE DB authority",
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
