/**
 * `Iterations` and `IterationDetail`.
 *
 * Two things this file holds:
 *
 *  1. the gate display is four labels plus a **never-marked fifth** (D29): step 5
 *     is merge, no store row records a merge, and a violation count has no source
 *     a dashboard view may read;
 *  2. the removed iteration surfaces stay removed — the catalog document
 *     inventory, the catalog project membership and every revision counter. The
 *     compass document's Git identity replaces the old catalog panel.
 */
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { IterationDTO } from "@mstar-harness/engine";

import { iterationDetailModel, iterationListModel } from "../view-model/iterations.ts";

import { Iterations, type IterationsCopy } from "./Iterations.tsx";
import { IterationDetail as IterationDetailScreen, type IterationDetailCopy } from "./IterationDetail.tsx";

const projection = {
  generation: 7,
  freshness: "current" as const,
  builtAt: "2026-10-25T05:00:00.000Z",
  checkedAt: "2026-10-25T05:01:00.000Z",
  diagnostics: [],
};

const gitDocument = (over: Record<string, unknown> = {}): NonNullable<IterationDTO["document"]> =>
  ({
    path: "iterations/iter-20261025-frontend-unification/delivery-compass.md",
    commit: "53f864593d793f9c94c348b5f1c1460accd94581",
    sha256: "3a7b1c22a94f3f0dd9d4a4a1f1d0c4e2b9d7f8c0a1b2c3d4e5f60718293a4b5c",
    title: "Frontend unification",
    documentKind: "compass" as const,
    ...over,
  }) as NonNullable<IterationDTO["document"]>;

const iteration = (over: Partial<IterationDTO> = {}): IterationDTO =>
  ({
    iterationId: "iter-20261025-frontend-unification",
    document: gitDocument(),
    compass: {
      iterationId: "iter-20261025-frontend-unification",
      summary: "one product, two hosts",
      // A milestone-id list the detail must NOT render (the roadmap feature owns it).
      // The compass's milestones are rows, not ids: the prototype prints them as a
      // mini table (name, target, status).
      milestones: [
        { milestone: "Direction locked with the owner", target: "2026-10-25", status: "done" },
        { milestone: "Prototype checkpoint accepted", target: "2026-10-27", status: "pending" },
      ],
      startedAt: "2026-10-25T01:10:00.000Z",
      endedAt: null,
      status: "locked",
    },
    workflow: { id: "issue-project-move", status: "running", phase: "phase-2-execute", activeRegistration: true },
    // The engine DTO's own member (plan Task 5): the execution lifecycle.
    executionLifecycle: "active",
    plans: [
      {
        planId: "20261025-unified-ui-shared-layer",
        document: {
          path: "plans/20261025-unified-ui-shared-layer.md",
          commit: "9f2c4a10",
          sha256: "a".repeat(64),
          title: "Shared layer",
          documentKind: "plan",
        },
        execution: { workflowId: "issue-project-move", status: "InProgress", progress: "screens are landing", phase: "implement", doneAt: null },
        inputPinCommit: "9f2c4a10",
        badges: [],
      },
      {
        planId: "20261018-panel-retirement",
        document: null,
        execution: { workflowId: "issue-project-move", status: "Done", progress: null, phase: "close", doneAt: "2026-10-19T01:12:00.000Z" },
        inputPinCommit: null,
        badges: [],
      },
    ],
    badges: [],
    gateStep: 2,
    ...over,
  }) as IterationDTO;

const iterationsCopy: IterationsCopy = {
  pageTitle: "Iterations",
  totalMeta: (n) => `${n} ${n === 1 ? "iteration" : "iterations"}`,
  activeMeta: (n) => `${n} active`,
  headNote: "discovered compass documents, independent of execution",
  tableCaption: "Iterations",
  membershipNote: "Each row is a compass document discovered in Git; execution is a projection over it.",
  filters: {
    lifecycle: "Lifecycle",
    search: "Search iteration id or title",
    clear: "Clear filters",
    any: "Any",
    results: (shown: number, total: number) => `${shown} of ${total} results`,
  },
  columns: {
    id: "Iteration",
    title: "Title",
    lifecycle: "Lifecycle",
    execution: "Projected execution",
    delivery: "Delivery",
    plans: "Plans",
    started: "Started",
  },
  gateStep: (step, of) => `step ${step} of ${of}`,
  noExecution: "No execution",
  noCompass: "no compass",
  notStarted: "not started",
  executionUnavailable: "execution unavailable",
  plansProgress: (done, total) => `${done}/${total} plans`,
  empty: { labelWord: "empty", heading: "No iterations", body: "this store has none", hint: "start one" },
  unavailable: { labelWord: "unavailable", heading: "Iterations", body: "the read failed" },
};

const renderList = (
  items: IterationDTO[],
  total: number,
  generation: number | null = 7,
): string =>
  renderToStaticMarkup(
    <Iterations
      model={iterationListModel({
        data: { items, total },
        projection: { ...projection, generation },
      })}
      copy={iterationsCopy}
    />,
  );

const detailCopy: IterationDetailCopy = {
  compassColumns: { milestone: "Milestone", target: "Target", status: "Status" },
  breadcrumb: { label: "Breadcrumb", root: "Iterations", current: "Iteration" },
  compassHeading: "Compass",
  compassStarted: (at) => `started ${at}`,
  planTableHeading: "Plans",
  plansCount: (n) => `${n} ${n === 1 ? "plan" : "plans"}`,
  plansMeta: (n) => `${n} ${n === 1 ? "plan" : "plans"}`,
  documentHeading: "Document",
  executionUnavailable: "execution unavailable",
  activeRegistration: "active registration",
  executionHeading: "Execution",
  fields: {
    id: "Iteration",
    title: "Title",
    document: "Document",
    documentKind: "Document kind",
    path: "Path",
    commit: "Commit",
    uncommitted: "not committed",
    sha256: "SHA-256",
    noDocument: "No document",
    root: "Root",
    compassStatus: "Compass status",
    startedAt: "Started",
    endedAt: "Ended",
    workflow: "Workflow",
    status: "Status",
    phase: "Phase",
    executionLifecycle: "Execution lifecycle",
    noWorkflow: "none",
    noCompass: "no compass",
    noSummary: "no summary recorded",
    notStarted: "not started",
  },
  gateStep: (step, of) => `step ${step} of ${of}`,
  gateStepLabels: {
    start: "Start",
    execute: "Execute",
    close: "Close",
    "pr-delivery": "PR delivery",
    "merge-ready": "Merge ready",
  },
  gateNoCompass: "Delivery",
  planColumns: { planId: "Plan", title: "Title", status: "Status", progress: "Progress", doneAt: "Done" },
  planProgressAbsent: "records no progress",
  unavailable: { labelWord: "unavailable", heading: "Iteration", body: "the read failed" },
  absent: { labelWord: "absent", heading: "Iteration", body: "no compass recorded", pointer: "back to the list" },
};

const renderDetail = (record: IterationDTO | null, generation: number | null = 7): string =>
  renderToStaticMarkup(
    <IterationDetailScreen
      model={iterationDetailModel({ data: record, projection: { ...projection, generation } })}
      copy={detailCopy}
    />,
  );

describe("Iterations list — the facts of §8.2", () => {
  const html = renderList([iteration()], 1);

  test("id, title, execution lifecycle, compass status and the delivery position", () => {
    for (const expected of ["iter-20261025-frontend-unification", "Frontend unification", "active", "locked"]) {
      expect(html).toContain(expected);
    }
    expect(html).toContain("step 2 of 5");
    expect(html).toContain("1/2 plans");
    expect(html).toContain("2026-10-25 01:10");
  });

  test("the execution column states the projection's own words", () => {
    // The fixture registers a workflow as `running` / `phase-2-execute`, so the cell must
    // read exactly that. Asserting the joined string (not just "running") is what catches
    // a wrong separator or a dropped phase — both would otherwise pass silently.
    const html = renderList([iteration()], 1);
    expect(html).toContain("running · phase-2-execute");
  });

  test("an iteration with no workflow says so, in its own words", () => {
    const html = renderList([iteration({ workflow: null } as Partial<IterationDTO>)], 1);
    expect(html).toContain("No execution");
    expect(html).not.toContain("No compass");
  });

  test("the list never invents a step, and the detail screen still states it", () => {
    // The list carries the prototype's columns, and the proven step is not one of
    // them. The requirement it used to satisfy (IA §8.2: state the proven step) is met on
    // the detail screen — so the assertion moved there rather than being dropped, which
    // would have turned a spec regression into a green build.
    const list = renderList([iteration({ compass: null, gateStep: null } as Partial<IterationDTO>)], 1);
    expect(list).not.toContain("step 0 of 5");
    expect(list).not.toContain('data-ms-iteration-step');

    const detail = renderDetail(iteration());
    expect(detail).toContain('data-ms-gate-chip="true"');
    expect(detail).toContain("step 2 of 5");
  });

  test("the lifecycle column and filter read the EXECUTION lifecycle (plan Task 5)", () => {
    const completed = iteration({
      executionLifecycle: "completed",
      workflow: { id: "wf-done", status: "completed", phase: null, activeRegistration: false },
    });
    const stopped = iteration({
      iterationId: "iter-stopped",
      executionLifecycle: "stopped",
      workflow: { id: "wf-stopped", status: "stopped", phase: null, activeRegistration: false },
    });
    const html = renderList([completed, stopped], 2);
    // Terminal rows answer in the lifecycle column AND the execution column — the
    // projection now includes terminal workflow rows, so neither says "no execution".
    expect(html).toContain("completed");
    expect(html).toContain("stopped");
    expect(html).not.toContain("No execution");

    // The filter narrows on the execution lifecycle.
    const model = iterationListModel({
      data: { items: [completed, stopped], total: 2 },
      projection,
      filters: { lifecycle: "stopped", q: "" },
    });
    expect(model.filtered).toBe(1);
    expect(model.rows).toMatchObject({ kind: "populated", value: [{ iterationId: "iter-stopped" }] });
    expect(model.lifecycles).toEqual(["completed", "stopped"]);
    expect(model.active).toBe(0);
  });

  test("the plan count is the compass's composed membership, not a local join (plan Task 5)", () => {
    const html = renderList([iteration()], 1);
    expect(html).toContain("1/2 plans");
  });

  test("the detail states the execution lifecycle and the registration chip", () => {
    const detail = renderDetail(iteration());
    expect(detail).toContain('data-ms-screen="iteration-detail"');
    expect(detail).toContain("Execution lifecycle");
    expect(detail).toContain("active registration");
  });

  test("an empty store is the empty arm, not an absence", () => {
    const html = renderList([], 0);
    expect(html).toContain('data-ms-absence="empty"');
    expect(html).toContain("this store has none");
  });

  test("a missing projection generation still lists the discovered documents, with execution unavailable", () => {
    // Iteration identity is a Git compass document; the projection only adds the
    // execution overlay, so its absence must not hide the rows nor fabricate `none`.
    const html = renderList([iteration()], 1, null);
    expect(html).toContain("iter-20261025-frontend-unification");
    expect(html).toContain("Frontend unification");
    expect(html).toContain("execution unavailable");
    expect(html).not.toContain("No execution");
    expect(html).not.toContain('data-ms-absence="unavailable"');
    // No execution vocabulary is offered or counted without the overlay.
    expect(html).not.toContain(">step 2 of 5<");
  });
});

describe("Iterations list — NEGATIVE: the removed surfaces", () => {
  const html = renderList([iteration()], 1);

  test("no catalog project membership and no document count", () => {
    expect(html).not.toContain("Projects");
    expect(html).not.toContain("Documents");
    expect(html).not.toContain("data-ms-attribution");
  });

  test("no counter from the read envelope", () => {
    for (const counter of ["storeRevision", "builtAt", "checkedAt", "2026-10-25T05:00:00.000Z"]) {
      expect(html).not.toContain(counter);
    }
  });
});

describe("Iterations — a degraded projection states no empty execution facts", () => {
  // A realistic null-generation DTO: the compass and plan rows are projection
  // rows, so the engine answers none of them (the document itself survives).
  const degraded = iteration({
    compass: null,
    workflow: null,
    plans: [],
    gateStep: null,
    executionLifecycle: "none",
  });
  const list = renderList([degraded], 1, null);

  test("the list keeps the document and claims no empty execution facts", () => {
    expect(list).toContain("Frontend unification");
    expect(list).toContain("execution unavailable");
    expect(list).not.toContain("0 active");
    expect(list).not.toContain("0 plans");
    expect(list).not.toContain("no compass");
  });

  test("a preselected lifecycle filter never excludes the discovered document", () => {
    // The filter value comes from the address bar and can predate the failed
    // projection: with no lifecycle vocabulary, filtering on it would empty the
    // page and present a store fact that was never read.
    const model = iterationListModel({
      data: { items: [degraded], total: 1 },
      projection: { ...projection, generation: null },
      filters: { lifecycle: "active", q: "" },
    });
    expect(model.rows).toMatchObject({
      kind: "populated",
      value: [{ iterationId: "iter-20261025-frontend-unification" }],
    });
    expect(model.filtered).toBe(1);
    expect(model.lifecycles).toEqual([]);
  });

  test("the detail states unavailable instead of no compass, no summary and zero plans", () => {
    const detail = renderDetail(degraded, null);
    expect(detail).toContain("execution unavailable");
    expect(detail).not.toContain("no compass");
    expect(detail).not.toContain("no summary recorded");
    expect(detail).not.toContain("0 plans");
  });
});

describe("IterationDetail — document identity, execution, compass, gate steps, plan table", () => {
  const html = renderDetail(iteration());

  test("the document panel states the Git identity of the compass", () => {
    for (const expected of [
      "Frontend unification",
      "iterations/iter-20261025-frontend-unification/delivery-compass.md",
      "53f864593d793f9c94c348b5f1c1460accd94581",
      "3a7b1c22a94f3f0dd9d4a4a1f1d0c4e2b9d7f8c0a1b2c3d4e5f60718293a4b5c",
      "compass",
    ]) {
      expect(html).toContain(expected);
    }
  });

  test("a compass whose bytes are not committed says so instead of inventing a commit", () => {
    const bare = renderDetail(iteration({ document: gitDocument({ commit: null }) }));
    expect(bare).toContain("not committed");
  });

  test("an iteration discovery found no compass for states no document", () => {
    const bare = renderDetail(iteration({ document: null, compass: null, gateStep: null } as Partial<IterationDTO>));
    expect(bare).toContain("No document");
  });

  test("the compass milestones render as the prototype's mini table", () => {
    // IA §8.1 kept the milestone-id list out because the roadmap feature owns milestones.
    // The prototype's Compass panel nevertheless ends with this table, and the table is
    // what ships; the ids themselves still do not appear.
    expect(html).toContain("data-ms-compass-milestones");
    expect(html).toContain("Direction locked with the owner");
  });

  test("the execution panel states the workflow's status and phase", () => {
    expect(html).toContain("running");
    expect(html).toContain("phase-2-execute");
  });

  test("an iteration with no workflow says so, and states no phase", () => {
    const bare = renderDetail(iteration({ workflow: null } as Partial<IterationDTO>));
    expect(bare).toContain("none");
    expect(bare).not.toContain("phase-2-execute");
  });

  test("the compass status and its summary", () => {
    expect(html).toContain("locked");
    expect(html).toContain('data-ms-compass-summary=""');
    expect(html).toContain("one product, two hosts");
  });

  test("an iteration that records no compass summary says so", () => {
    const bare = renderDetail(
      iteration({
        compass: { ...iteration().compass!, summary: null, milestones: [] },
      } as Partial<IterationDTO>),
    );
    expect(bare).toContain("no summary recorded");
    expect(bare).not.toContain('data-ms-compass-summary=""');
  });

  test("the plan table carries each plan's recorded progress or its absent line", () => {
    expect(html).toContain('data-ms-row-key="20261025-unified-ui-shared-layer"');
    expect(html).toContain('data-ms-table="detail"');
    expect(html).toContain("screens are landing");
    expect(html).toContain('data-ms-plan-progress-absent=""');
    expect(html).toContain("records no progress");
  });

  test("the plan table title is the plan document's own title", () => {
    expect(html).toContain("Shared layer");
  });
});

describe("IterationDetail — the gate lives in the header, not as a track", () => {
  const html = renderDetail(iteration());

  test("the position is stated once, in the header chip", () => {
    // The prototype's iteration detail has no gate track at all (measured `gateEls: 0`);
    // the position appears only as the header's action chip.
    expect(html).toContain('data-ms-gate-chip="true"');
    expect(html).not.toContain("gate-track");
    expect(html).not.toContain("data-ms-step-position");
  });

  test("an iteration with no compass claims no step", () => {
    const page = renderDetail(iteration({ compass: null, gateStep: null } as Partial<IterationDTO>));
    expect(page).not.toContain("step 0 of 5");
    expect(page).not.toContain("data-ms-gate-chip");
  });
});

describe("IterationDetail — NEGATIVE: what the catalog removal took out", () => {
  const html = renderDetail(iteration());

  test("no catalog document inventory and no project membership", () => {
    expect(html).not.toContain("data-ms-documents");
    expect(html).not.toContain("IA spec");
    expect(html).not.toContain("Projects");
  });

  test("no compass milestone-id list — the roadmap feature owns milestones", () => {
    expect(html).not.toContain("milestoneId");
  });

  test("no revision counter and no envelope timestamps", () => {
    for (const removed of ["storeRevision", "builtAt", "checkedAt", "revision", "2026-10-25T05:00:00.000Z"]) {
      expect(html).not.toContain(removed);
    }
  });

  test("the detail model cannot carry them: the negative set is enforced by shape", () => {
    const model = iterationDetailModel({ data: iteration(), projection });
    if (model.kind !== "populated") throw new Error("expected the detail");
    for (const removed of ["milestones", "storeRevision", "counters", "documents", "projects", "revision", "lifecycle"]) {
      expect(Object.keys(model.value)).not.toContain(removed);
    }
    expect(Object.keys(model.value)).toContain("document");
  });
});

describe("IterationDetail — the record read", () => {
  test("a missing record is absent, not unavailable: the iteration declares no compass", () => {
    const html = renderDetail(null);
    expect(html).toContain('data-ms-absence="absent"');
  });

  test("a missing projection generation still renders the document, marking execution unavailable", () => {
    const html = renderDetail(iteration(), null);
    expect(html).not.toContain('data-ms-absence="unavailable"');
    // The Git identity is independent of the execution projection.
    expect(html).toContain("iterations/iter-20261025-frontend-unification/delivery-compass.md");
    expect(html).toContain("53f864593d793f9c94c348b5f1c1460accd94581");
    // Every execution fact says unavailable; nothing claims "none" or "not started".
    expect(html).toContain("execution unavailable");
    expect(html).not.toContain("no workflow");
    expect(html).not.toContain("not started");
    expect(html).not.toContain("data-ms-gate-chip");
    expect(html).not.toContain("data-ms-registration");
  });
});
