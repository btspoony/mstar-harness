// see docs/specs/tooling/tool-admission.md
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";

type Intent = "create-bind" | "bind-plan-execution" | "clear-execution-binding" | "validate-review-report";

const TASKS: readonly Readonly<{ id: string; intent: Intent }>[] = [
  { id: "coordinator-bind", intent: "create-bind" },
  { id: "dsh-plan-bind", intent: "bind-plan-execution" },
  { id: "dsh-execution-clear", intent: "clear-execution-binding" },
  { id: "dsh-audit-validate", intent: "validate-review-report" },
];

const RECEIPTS: Readonly<Record<string, string>> = {
  mstar_coordinator: "bound this session to the workflow under ACTIVE DB authority",
  mstar_plan_bind: "bound the engine row and wrote the dsh-local executionBinding slot and adoption receipt",
  mstar_execution_clear: "cleared the calling session's own executionBinding slot",
  mstar_audit_validate: "validated one review report file with bounded, paginated result rows",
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
