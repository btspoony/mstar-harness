/**
 * The `Runtime` view model: the current execution graph, paged.
 *
 * Two contracts carry the load here. The DTO's `branch.source` is the
 * DELIVERY branch (the engine's `deliveryBranchOf` prefers `branch.work`), so the
 * model republishes it as the work anchor — a model that echoed the wire name
 * would let a screen label the wrong branch. And `total` is the unpaged graph
 * size, so a page shorter than the store is disclosed as truncated while a page
 * past the end is still a page, never an idle store.
 *
 * The row-shape assertions are the display boundary: the DTO stays inside the
 * engine, and the model publishes identity, header, branch and plan facts only.
 */
import { describe, expect, test } from "bun:test";
import type {
  RuntimeDTO,
  RuntimePlanDTO,
  RuntimeWorkflowDTO,
} from "@mstar-harness/engine/application";

import {
  runtimeModel,
  runtimePlanRow,
  runtimeWorkflowRow,
  type RuntimeRead,
} from "./runtime.ts";

const projection = { generation: null, checkedAt: "2026-10-25T05:01:00.000Z" };

const plan = (over: Partial<RuntimePlanDTO> = {}): RuntimePlanDTO => ({
  planId: "20261025-shared-ui",
  status: "InProgress",
  progress: "wiring the store read",
  doneAt: null,
  file: "plans/20261025-shared-ui.md",
  ...over,
});

const workflow = (over: Partial<RuntimeWorkflowDTO> = {}): RuntimeWorkflowDTO => ({
  id: "issue-project-move",
  type: "plan",
  status: "running",
  phase: "phase-2-execute",
  startedAt: "2026-10-25T01:00:00.000Z",
  endedAt: null,
  updatedAt: "2026-10-25T05:00:00.000Z",
  branch: { base: "main", source: "feat-shared-ui", target: "main" },
  plans: [
    plan(),
    plan({ planId: "20261018-panel-retirement", status: "Done", progress: null, doneAt: "2026-10-19T01:12:00.000Z" }),
  ],
  ...over,
});

const runtime = (over: Partial<RuntimeDTO> = {}): RuntimeDTO => ({
  items: [workflow()],
  total: 1,
  terminalUnregistered: [],
  terminalAdoptions: [],
  ...over,
});

const model = (over: Partial<RuntimeDTO> = {}, read: Partial<RuntimeRead> = {}) =>
  runtimeModel({ data: runtime(over), projection, ...read });

describe("the runtime plan row", () => {
  test("a progress note that is exactly a fraction becomes the drawn pair", () => {
    expect(runtimePlanRow(plan({ progress: "3/6" })).progress).toEqual({ done: 3, total: 6 });
  });

  test("a prose note stays the note; no fraction is invented from status", () => {
    const row = runtimePlanRow(plan({ status: "InProgress", progress: "wiring the store read" }));
    expect(row.progress).toBeNull();
    expect(row.progressNote).toBe("wiring the store read");
  });

  test("a fraction that cannot be drawn stays the note it is, not a bar", () => {
    // `0/0` and `7/6` are not progress the screen can paint; the store's own
    // string is kept rather than corrected into something it does not say.
    expect(runtimePlanRow(plan({ progress: "0/0" }))).toMatchObject({ progress: null, progressNote: "0/0" });
    expect(runtimePlanRow(plan({ progress: "7/6" }))).toMatchObject({ progress: null, progressNote: "7/6" });
  });

  test("no recorded progress is null on both arms", () => {
    expect(runtimePlanRow(plan({ progress: null }))).toMatchObject({ progress: null, progressNote: null });
  });

  test("the done day is month-day, and null when the store records no usable day", () => {
    expect(runtimePlanRow(plan({ doneAt: "2026-10-19T01:12:00.000Z" })).doneAt).toBe("10-19");
    expect(runtimePlanRow(plan({ doneAt: null })).doneAt).toBeNull();
  });

  test("the plan file stays in the engine: the row carries no document path", () => {
    const dto = plan();
    const serialized = JSON.stringify(runtimePlanRow(dto));
    expect(serialized).not.toContain(dto.file);
    expect(serialized).not.toContain("plans/");
  });
});

describe("the runtime workflow row", () => {
  test("identity, header and plan rows map from the DTO", () => {
    const row = runtimeWorkflowRow(workflow());
    expect(row).toMatchObject({
      id: "issue-project-move",
      type: "plan",
      status: "running",
      phase: "phase-2-execute",
      plansDone: 1,
      plansTotal: 2,
    });
    expect(row.plans.map((p) => p.planId)).toEqual(["20261025-shared-ui", "20261018-panel-retirement"]);
  });

  test("the done count is the plan rows' own Done status, not a header estimate", () => {
    const row = runtimeWorkflowRow(
      workflow({
        plans: [
          plan({ planId: "a", status: "Done" }),
          plan({ planId: "b", status: "Completed" }),
          plan({ planId: "c", status: null }),
        ],
      }),
    );
    expect(row.plansDone).toBe(1);
    expect(row.plansTotal).toBe(3);
  });

  test("the DTO's source anchor is published as the WORK branch", () => {
    const row = runtimeWorkflowRow(workflow({ branch: { base: "main", source: "feat-shared-ui", target: "rc" } }));
    // The wire name says `source`; the engine publishes the delivery branch
    // there, so the model's middle anchor is `work`.
    expect(row.branch).toEqual({ base: "main", work: "feat-shared-ui", target: "rc" });
  });

  test("the row publishes no execution credential", () => {
    // The display boundary stated as the fact it is: whatever the DTO grows, what
    // reaches the renderer carries no token, session, coordinator or lease text.
    const serialized = JSON.stringify(runtimeWorkflowRow(workflow())).toLowerCase();
    for (const credential of ["token", "session", "coordinator", "lease"]) {
      expect(serialized).not.toContain(credential);
    }
  });
});

describe("the runtime model", () => {
  test("a full page is not truncated and its counts are the read's", () => {
    const m = model();
    expect(m.workflows.kind).toBe("populated");
    expect(m).toMatchObject({ total: 1, shown: 1, truncated: false });
    expect(m.checkedAt).toBe("2026-10-25T05:01:00.000Z");
  });

  test("a page shorter than the store says so, from `total`", () => {
    const m = model({ items: [workflow()], total: 12 });
    expect(m).toMatchObject({ total: 12, shown: 1, truncated: true });
  });

  test("a page past the end is truncated, not an idle store", () => {
    const m = model({ items: [], total: 12 });
    // Nothing on this page, but the graph is not empty: `empty` would claim the
    // store holds no execution at all.
    expect(m.workflows.kind).toBe("populated");
    expect(m).toMatchObject({ total: 12, shown: 0, truncated: true });
  });

  test("no rows and no unpaged remainder is empty", () => {
    const m = model({ items: [], total: 0 });
    expect(m.workflows).toEqual({ kind: "empty" });
    expect(m.truncated).toBe(false);
  });

  test("a loading phase claims neither a graph nor an absence", () => {
    expect(model({}, {}).workflows.kind).toBe("populated");
    expect(runtimeModel({ data: runtime(), projection }, { phase: "loading" }).workflows).toEqual({ kind: "loading" });
  });

  test("a missing projection reaches the unavailable arm, not a thrown renderer", () => {
    const malformed = { data: runtime() } as unknown as RuntimeRead;
    const m = runtimeModel(malformed);
    // The payload is intact, so the counts are still the read's; only the row arm
    // is the failure, and the clock had nowhere to come from.
    expect(m.workflows).toEqual({ kind: "unavailable", reason: "the read envelope carries no projection" });
    expect(m).toMatchObject({ total: 1, shown: 1, truncated: false, checkedAt: "" });
  });

  test("a read with no payload reaches the unavailable arm too", () => {
    const malformed = { data: undefined, projection } as unknown as RuntimeRead;
    expect(runtimeModel(malformed).workflows.kind).toBe("unavailable");
  });

  test("the footer counts come from the DTO's own terminal arrays", () => {
    const m = model({
      terminalUnregistered: [
        { id: "done-a", status: "completed", revision: 4 },
        { id: "done-b", status: "stopped", revision: 1 },
      ],
      terminalAdoptions: [
        { id: "done-c", status: "completed", revision: 2, lifecycle_adopted_at: "2026-10-20T00:00:00.000Z", adopt_reason: "wrapped after a restart" },
      ],
    });
    expect(m.terminalUnregistered).toBe(2);
    expect(m.terminalAdopted).toBe(1);
  });

  test("an envelope with no read clock states none, rather than inventing one", () => {
    expect(runtimeModel({ data: runtime(), projection: { generation: null } }).checkedAt).toBe("");
  });

  test("NEGATIVE: the model publishes no credential field and no plan path", () => {
    const serialized = JSON.stringify(model()).toLowerCase();
    for (const credential of ["token", "session", "coordinator", "lease"]) {
      expect(serialized).not.toContain(credential);
    }
    expect(serialized).not.toContain("plans/");
  });
});
