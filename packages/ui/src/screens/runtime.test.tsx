/**
 * see packages/ui/src/screens/Runtime.tsx - `Runtime`: the facts the execution-graph
 * screen must show, and the ones it must not.
 *
 * The load-bearing assertions are the branch label (the DTO's `branch.source` is
 * the DELIVERY/work branch, so the middle anchor reads "Work branch" and the
 * screen never says "source") and the truncation disclosure (a page shorter than
 * the store says so; the page length is never reported as the graph size). The
 * absence arms come from `runtimeModel`/`state.ts`; this screen only chooses the
 * copy, so each arm is asserted by its label word rather than by a bare heading.
 */
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { RuntimeDTO } from "@mstar-harness/engine/application";

import { runtimeModel, type RuntimeRead } from "../view-model/runtime.ts";
import { Runtime, type RuntimeCopy } from "./Runtime.tsx";

const projection = { generation: null, checkedAt: "2026-10-25T05:01:00.000Z" };

const runtime = (over: Partial<RuntimeDTO> = {}): RuntimeDTO => ({
  items: [
    {
      id: "issue-project-move",
      type: "plan",
      status: "running",
      phase: "phase-2-execute",
      startedAt: "2026-10-25T01:00:00.000Z",
      endedAt: null,
      updatedAt: "2026-10-25T05:00:00.000Z",
      branch: { base: "main", source: "feat-shared-ui", target: "main" },
      plans: [
        {
          planId: "20261025-shared-ui",
          status: "InProgress",
          progress: "3/6",
          doneAt: null,
          file: "plans/20261025-shared-ui.md",
        },
        {
          planId: "20261018-panel-retirement",
          status: "Done",
          progress: null,
          doneAt: "2026-10-19T01:12:00.000Z",
          file: "plans/20261018-panel-retirement.md",
        },
      ],
    },
  ],
  total: 1,
  terminalUnregistered: [],
  terminalAdoptions: [],
  ...over,
});

const runtimeCopy: RuntimeCopy = {
  pageTitle: "Runtime",
  totalMeta: (n) => `${n} ${n === 1 ? "workflow" : "workflows"}`,
  readAt: (clock) => `read ${clock}`,
  plansLabel: (n) => (n === 1 ? "plan" : "plans"),
  typeLabel: "Type",
  openWorkflow: "Open workflow",
  branchBase: "Base",
  branchWork: "Work branch",
  branchTarget: "Target",
  planColumns: { plan: "Plan", status: "Status", progress: "Progress", done: "Done" },
  planTableCaption: "Plans under this workflow",
  planStatusAbsent: "Status not recorded",
  planProgressAbsent: "Records no progress.",
  dash: "—",
  truncated: (shown, total) => `Showing ${shown} of ${total}`,
  registryNote: (terminal) => `${terminal} terminal workflows not in the active registry`,
  adoptedNote: (adopted) => `${adopted} terminal workflows adopted into the registry`,
  empty: { labelWord: "empty", heading: "Runtime", body: "the graph holds no execution right now", hint: "start a plan" },
  unavailable: { labelWord: "unavailable", heading: "Runtime", body: "the runtime read failed" },
  absent: { labelWord: "absent", heading: "Runtime", body: "this store declares no execution graph", pointer: "see the workflows" },
};

type RenderOptions = {
  read?: Partial<RuntimeRead>;
  model?: Parameters<typeof Runtime>[0]["model"];
  onOpenWorkflow?: (id: string) => void;
  pager?: Parameters<typeof Runtime>[0]["pager"];
};

const page = (over: Partial<RuntimeDTO> = {}, options: RenderOptions = {}): string =>
  renderToStaticMarkup(
    <Runtime
      model={options.model ?? runtimeModel({ data: runtime(over), projection, ...options.read })}
      copy={runtimeCopy}
      onOpenWorkflow={options.onOpenWorkflow}
      pager={options.pager}
    />,
  );

describe("Runtime — the graph as this read states it", () => {
  test("the screen states its own title and the read's count and clock", () => {
    const html = page();
    expect(html).toContain('data-ms-screen="runtime"');
    expect(html).toContain(">Runtime</h1>");
    expect(html).toContain("1 workflow");
    expect(html).toContain("read 05:01:00");
  });

  test("each workflow is one panel: its id, its plan count and its status", () => {
    const html = page();
    expect(html).toContain('id="ms-runtime-issue-project-move"');
    expect(html).toContain('data-ms-runtime-workflow="issue-project-move"');
    expect(html).toContain("2</span>");
    expect(html).toContain("plans");
    expect(html).toContain("running");
  });

  test("the type chip and phase are stated beside the id", () => {
    const html = page();
    expect(html).toContain("Type");
    expect(html).toContain('class="chip"');
    expect(html).toContain("phase-2-execute");
  });

  test("the branch line names the anchors in delivery order", () => {
    const html = page();
    expect(html).toContain("Base</span> <b>main</b>");
    expect(html).toContain("Work branch</span> <b>feat-shared-ui</b>");
    expect(html).toContain("Target</span> <b>main</b>");
    expect(html).toContain("→");
  });

  test("NEGATIVE: the DTO's source anchor is never labelled a source branch", () => {
    const html = page();
    expect(html).not.toContain("Source");
    expect(html).not.toContain("source branch");
  });

  test("an anchor the store does not carry is omitted, not drawn empty", () => {
    const single = runtime();
    single.items[0].branch = { base: null, source: "feat-shared-ui", target: null };
    const html = page({ items: single.items });
    expect(html).toContain("Work branch");
    expect(html).not.toContain("Base</span>");
    expect(html).not.toContain("Target</span>");
    expect(html).not.toContain("→");
  });

  test("the plan table carries its four columns and its accessible name", () => {
    const html = page();
    expect(html).toContain('aria-label="Plans under this workflow"');
    for (const header of ["Plan", "Status", "Progress", "Done"]) {
      expect(html).toContain(`>${header}</th>`);
    }
  });

  test("a fraction note is drawn as the pair and its bar", () => {
    const html = page();
    expect(html).toContain("3/6");
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-valuenow="3"');
    expect(html).toContain('aria-valuemax="6"');
  });

  test("a prose note is printed as the fact it is, without a bar", () => {
    const items = runtime().items;
    items[0].plans[0].progress = "wiring the store read";
    const html = page({ items });
    expect(html).toContain("wiring the store read");
    expect(html).not.toContain('role="progressbar"');
  });

  test("a plan with no status or no progress states each absence in words", () => {
    const items = runtime().items;
    items[0].plans[0].status = null;
    items[0].plans[0].progress = null;
    const html = page({ items });
    expect(html).toContain("Status not recorded");
    expect(html).toContain("Records no progress.");
  });

  test("the done cell is the month-day, and a dash when the store records none", () => {
    const html = page();
    expect(html).toContain("10-19");
    expect(html).toContain("—");
  });

  test("the open-workflow link appears only when the host can honour it", () => {
    expect(page()).not.toContain("Open workflow");
    const html = page({}, { onOpenWorkflow: () => {} });
    expect(html).toContain("Open workflow");
    expect(html).toContain('class="link"');
  });
});

describe("Runtime — the page is not the graph", () => {
  test("a page shorter than the store discloses the store's total", () => {
    const html = page({ total: 12 });
    expect(html).toContain('data-ms-truncated="12"');
    expect(html).toContain("Showing 1 of 12");
  });

  test("a full page discloses nothing", () => {
    expect(page()).not.toContain("data-ms-truncated");
  });

  test("the footer counts the terminal rows the registry does not carry, and the adopted ones", () => {
    const html = page({
      terminalUnregistered: [{ id: "done-a", status: "completed", revision: 4 }],
      terminalAdoptions: [
        {
          id: "done-c",
          status: "completed",
          revision: 2,
          lifecycle_adopted_at: "2026-10-20T00:00:00.000Z",
          adopt_reason: "wrapped after a restart",
        },
      ],
    });
    expect(html).toContain('data-ms-terminal-unregistered="1"');
    expect(html).toContain("1 terminal workflows not in the active registry");
    expect(html).toContain('data-ms-terminal-adopted="1"');
    expect(html).toContain("1 terminal workflows adopted into the registry");
  });

  test("with nothing terminal outside the registry the footer is absent", () => {
    const html = page();
    expect(html).not.toContain("data-ms-terminal-unregistered");
    expect(html).not.toContain("data-ms-terminal-adopted");
  });

  test("terminal rows stay disclosed when the active registry holds no workflow", () => {
    // see docs/specs/architecture/store-authority.md - the terminal rows are disclosed even when the active list
    // is empty, so a disclosure rendered only under a populated page hid finished work exactly then.
    const html = page({
      items: [],
      total: 0,
      terminalUnregistered: [{ id: "done-a", status: "completed", revision: 4 }],
      terminalAdoptions: [
        {
          id: "done-c",
          status: "completed",
          revision: 2,
          lifecycle_adopted_at: "2026-10-20T00:00:00.000Z",
          adopt_reason: "wrapped after a restart",
        },
      ],
    });
    expect(html).toContain('data-ms-absence="empty"');
    expect(html).toContain('data-ms-terminal-unregistered="1"');
    expect(html).toContain("1 terminal workflows not in the active registry");
    expect(html).toContain('data-ms-terminal-adopted="1"');
    expect(html).toContain("1 terminal workflows adopted into the registry");
  });

  test("the host's pager renders with the rows", () => {
    const html = page({}, { pager: <nav data-ms-pager="">next</nav> });
    expect(html).toContain('data-ms-pager=""');
  });
});

describe("Runtime — the absence arms", () => {
  test("an idle graph is the empty arm, with its own label word and hint", () => {
    const html = page({ items: [], total: 0 });
    expect(html).toContain('data-ms-absence="empty"');
    expect(html).toContain(">empty</span>");
    expect(html).toContain("the graph holds no execution right now");
    expect(html).toContain("start a plan");
    expect(html).not.toContain("data-ms-runtime-workflow");
    expect(html).toContain('data-ms-count=""');
    expect(html).toContain("0 workflows");
  });

  test("a page past the end is NOT the empty arm", () => {
    const html = page({ items: [], total: 12 });
    expect(html).not.toContain("data-ms-absence");
    expect(html).toContain("Showing 0 of 12");
  });

  test("a failed read is unavailable, carrying the read's own reason", () => {
    const html = page({}, { read: { projection: undefined as unknown as RuntimeRead["projection"] } });
    expect(html).toContain('data-ms-absence="unavailable"');
    expect(html).toContain("the read envelope carries no projection");
    expect(html).not.toContain("data-ms-count");
    expect(html).not.toContain("0 workflows");
  });

  test("a pending read claims no arm at all — and no count either", () => {
    const model = runtimeModel({ data: runtime(), projection }, { phase: "loading" });
    const html = page({}, { model });
    expect(html).toContain('data-ms-screen="runtime"');
    expect(html).not.toContain("data-ms-absence");
    expect(html).not.toContain("data-ms-runtime-workflow");
    expect(html).not.toContain("data-ms-count");
    expect(html).toContain('data-ms-read-at=""');
    expect(html).not.toContain("0 workflows");
  });
});
