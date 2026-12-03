/**
 * `Workflows` and `WorkflowDetail`.
 *
 * Two things this file exists to hold:
 *
 *  1. the truncation disclosure is computed from the store's `total`, never from
 *     the page length — a regression the engine just spent a round fixing;
 *  2. the removed workflow surfaces stay removed: leases and terminal-adoption
 *     audit rows stay on the DTO and §8.1 removes the drawing of the audit rows.
 *     The catalog identity and its pin badges are gone from the DTO entirely; the
 *     Git document identity replaces them.
 */
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { WorkflowDTO, WorkflowListDTO } from "@mstar-harness/engine";

import { workflowDetailModel, workflowListModel } from "../view-model/workflows.ts";
import { Workflows, type WorkflowsCopy } from "./Workflows.tsx";
import { WorkflowDetail as WorkflowDetailScreen, type WorkflowDetailCopy } from "./WorkflowDetail.tsx";

const projection = {
  generation: 7,
  freshness: "current" as const,
  builtAt: "2026-10-25T05:00:00.000Z",
  checkedAt: "2026-10-25T05:01:00.000Z",
  diagnostics: [],
};

const gitDocument = (over: Record<string, unknown> = {}): NonNullable<WorkflowDTO["document"]> => ({
  path: "plans/20261025-unified-ui-shared-layer.md",
  commit: "53f864593d793f9c94c348b5f1c1460accd94581",
  sha256: "3a7b1c22a94f3f0dd9d4a4a1f1d0c4e2b9d7f8c0a1b2c3d4e5f60718293a4b5c",
  title: "Unified UI shared layer",
  documentKind: "plan",
  ...over,
}) as NonNullable<WorkflowDTO["document"]>;

const workflow = (over: Partial<WorkflowDTO> = {}): WorkflowDTO => ({
  id: "issue-project-move",
  type: "plan",
  status: "running",
  phase: "phase-2-execute",
  startedAt: "2026-10-25T01:00:00.000Z",
  endedAt: null,
  updatedAt: "2026-10-25T05:00:00.000Z",
  branch: { base: "main", source: "issue-project-move", integration: "issue-project-move", target: "main" },
  activeRegistration: true,
  document: gitDocument(),
  plans: [
    {
      workflowId: "issue-project-move",
      planId: "20261025-unified-ui-shared-layer",
      status: "InProgress",
      progress: "primitives are landing",
      phase: "implement",
      doneAt: null,
      inputPinCommit: "9f2c4a10",
      document: gitDocument(),
      leases: [
        {
          workflowId: "issue-project-move",
          planId: "20261025-unified-ui-shared-layer",
          kind: "execution",
          holder: "frontend-dev",
          worktreePath: "/tmp/wt-secret",
          expiresAt: "2026-10-26T00:00:00.000Z",
        },
      ],
      badges: [],
    },
    {
      workflowId: "issue-project-move",
      planId: "20261018-panel-retirement",
      status: "Done",
      progress: null,
      phase: "close",
      doneAt: "2026-10-19T01:12:00.000Z",
      inputPinCommit: null,
      document: null,
      leases: [],
      badges: [],
    },
  ],
  badges: [],
  ...over,
});

const workflowsCopy: WorkflowsCopy = {
  pageTitle: "Workflows",
  totalMeta: (n) => `${n} ${n === 1 ? "workflow" : "workflows"}`,
  activeRegistrationsMeta: (n) => `${n} active ${n === 1 ? "registration" : "registrations"}`,
  projectedFrom: (revision) => `projected from store rev ${revision}`,
  tableCaption: "Workflows",
  columns: { id: "ID", title: "Title", status: "Status", root: "Root", updated: "Updated", plans: "Plans" },
  plansProgress: (done, total) => `${done}/${total} plans`,
  filters: {
    status: "Status",
    type: "Type",
    search: "Search workflow id or title",
    clear: "Clear filters",
    any: "Any",
    results: (shown, total) => `${shown} of ${total} results`,
  },
  truncated: (shown, total) => `showing ${shown} of ${total}`,
  noTitle: "no document",
  noRoot: "—",
  executionUnavailable: "execution unavailable",
  empty: { labelWord: "empty", heading: "No workflows", body: "nothing is registered", hint: "start one" },
  unavailable: { labelWord: "unavailable", heading: "Workflows", body: "the read failed" },
  absent: { labelWord: "n/a", heading: "Workflows", body: "not declared", pointer: "see the project" },
};

const renderList = (
  items: WorkflowDTO[],
  total: number,
  generation: number | null = 7,
  storeRevision?: number,
): string =>
  renderToStaticMarkup(
    <Workflows
      model={workflowListModel({ data: { items, total } as WorkflowListDTO, projection: { ...projection, generation } })}
      copy={workflowsCopy}
      {...(storeRevision === undefined ? {} : { storeRevision })}
    />,
  );

const detailCopy: WorkflowDetailCopy = {
  leasesHeading: "Leases",
  leasesCount: (n) => `${n} active · exclusive`,
  leasesEmpty: "No lease is held on this workflow.",
  leaseColumns: { plan: "Plan", kind: "Lease kind", holder: "Holder", worktree: "Worktree path", expires: "Expires" },
  updatedMeta: (when) => `updated ${when}`,
  activeRegistration: "active registration",
  breadcrumb: { label: "Breadcrumb", root: "Workflows", current: "Workflow" },
  executionHeading: "Execution",
  planTableHeading: "Plans",
  documentHeading: "Document",
  fields: {
    id: "ID",
    type: "Type",
    status: "Status",
    phase: "Phase",
    startedAt: "Started",
    endedAt: "Ended",
    updatedAt: "Updated",
    branchBase: "Branch base",
    branchSource: "Branch source",
    branchIntegration: "Branch integration",
    branchTarget: "Branch target",
    title: "Title",
    documentKind: "Document kind",
    path: "Path",
    commit: "Commit",
    uncommitted: "not committed",
    sha256: "SHA-256",
    noDocument: "no document",
    notStarted: "not started",
  },
  planColumns: { planId: "Plan", title: "Title", status: "Status", progress: "Progress", doneAt: "Done", pin: "Pin" },
  planProgressAbsent: "records no progress",
  executionUnavailableLead: "Execution unavailable",
  absence: {
    "not-applicable": { labelWord: "n/a", heading: "Workflow", body: "no project resolves" },
    absent: { labelWord: "not declared", heading: "Workflow", body: "no such workflow here", pointer: "see the list" },
    empty: { labelWord: "empty", heading: "Workflow", body: "nothing recorded yet", hint: "start one" },
    unavailable: { labelWord: "unavailable", heading: "Workflow", body: "the read failed" },
  },
};

const renderDetail = (record: WorkflowDTO | null, generation: number | null = 7): string =>
  renderToStaticMarkup(
    <WorkflowDetailScreen
      model={workflowDetailModel({ data: record, projection: { ...projection, generation } })}
      copy={detailCopy}
    />,
  );

describe("Workflows list — the facts of §8.2", () => {
  const html = renderList([workflow()], 1);

  test("id, document title, status · phase, document path and projected updated", () => {
    expect(html).toContain("issue-project-move");
    expect(html).toContain("Unified UI shared layer");
    expect(html).toContain("running");
    expect(html).toContain("phase-2-execute");
    expect(html).toContain("plans/20261025-unified-ui-shared-layer.md");
    expect(html).toContain("2026-10-25 05:00");
    expect(html).toContain("1/2 plans");
  });

  test("a row discovery found no document for says so instead of inventing a title", () => {
    const orphan = renderList([workflow({ document: null })], 1);
    expect(orphan).toContain("no document");
    expect(orphan).not.toContain("Unified UI shared layer");
  });
});

describe("Workflows list — the truncation disclosure comes from `total`", () => {
  test("a truncated page discloses the store's total, not its own length", () => {
    const html = renderList([workflow()], 50);
    expect(html).toContain('data-ms-truncated="50"');
    expect(html).toContain("showing 1 of 50");
    // The engine just restored `total`; a page that echoed its own length here
    // would read "showing 1 of 1" and hide the truncation entirely.
    expect(html).not.toContain("showing 1 of 1");
  });

  test("a complete page discloses nothing", () => {
    const html = renderList([workflow()], 1);
    expect(html).not.toContain("data-ms-truncated");
    expect(html).not.toContain("showing");
  });

  test("the head states the store's count, the active registrations, and the revision", () => {
    // All three segments the prototype's head carries. The counts come from the model and
    // the rows; the revision comes from the read envelope.
    const html = renderList([workflow(), workflow({ id: "w2", activeRegistration: true })], 9, 7, 1224);
    expect(html).toContain('data-ms-count=""');
    expect(html).toContain("9 workflows");
    expect(html).toContain('data-ms-active-registrations=""');
    expect(html).toMatch(/\d+ active registrations/);
    expect(html).toContain("projected from store rev 1224");
  });

  test("the revision segment is omitted, not guessed, when the host cannot state it", () => {
    const html = renderList([workflow()], 1);
    expect(html).not.toContain("projected from");
    expect(html).not.toContain("data-ms-projected-from");
    // The other two segments are unaffected: a missing revision is not a missing count.
    expect(html).toContain('data-ms-count=""');
  });

  test("more rows than total is not called truncation", () => {
    // Defensive: the disclosure compares numbers, it does not count rows.
    const model = workflowListModel({
      data: { items: [workflow()], total: 1 } as WorkflowListDTO,
      projection,
    });
    expect(model.truncated).toBe(false);
    expect(model.total).toBe(1);
    expect(model.shown).toBe(1);
  });
});

describe("Workflows list — the state machine", () => {
  test("no valid projection is unavailable, and the store's message is carried", () => {
    const html = renderList([], 0, null);
    expect(html).toContain('data-ms-absence="unavailable"');
    expect(html).toContain("no valid generation");
  });

  test("an empty store is empty, with its own copy", () => {
    const html = renderList([], 0);
    expect(html).toContain('data-ms-absence="empty"');
    expect(html).toContain("nothing is registered");
  });
});

describe("Workflows list — NEGATIVE: the removed join bookkeeping", () => {
  const html = renderList([workflow()], 1);

  test("no join-badge column survives", () => {
    // The catalog badges no longer exist on the DTO; a column that kept rendering
    // them would be advertising a surface the store cannot answer.
    for (const badge of ["catalog-missing", "catalog-pin-missing", "catalog-pin-conflict"]) {
      expect(renderList([workflow({ badges: [badge] as never })], 1)).not.toContain(badge);
    }
  });

  test("no lease field reaches the row", () => {
    expect(html).not.toContain("/tmp/wt-secret");
    expect(html).not.toContain("frontend-dev");
    expect(html).not.toContain("execution");
  });

  test("the row model cannot carry them: the negative set is enforced by shape", () => {
    const model = workflowListModel({ data: { items: [workflow()], total: 1 } as WorkflowListDTO, projection });
    if (model.rows.kind !== "populated") throw new Error("expected rows");
    for (const removed of ["leases", "terminalUnregistered", "terminalAdoptions", "plans", "badges"]) {
      expect(Object.keys(model.rows.value[0] ?? {})).not.toContain(removed);
    }
  });

  test("execution-unavailable survives as a reason, not as a chip", () => {
    const degraded = renderList([workflow({ badges: ["execution-unavailable"] })], 1);
    expect(degraded).toContain("execution project");
    expect(degraded).toContain('role="status"');
  });
});

describe("WorkflowDetail — execution, anchors, document identity and the plan table", () => {
  const html = renderDetail(workflow());

  test("the execution facts and all three dates", () => {
    for (const expected of ["plan", "running", "phase-2-execute", "2026-10-25 01:00", "2026-10-25 05:00"]) {
      expect(html).toContain(expected);
    }
  });

  test("the registration chip states a fact, so an inactive workflow does not claim it", () => {
    // The prototype shows `active registration` because its sample record is one. The
    // chip is an assertion about the store, not decoration: a workflow the registry no
    // longer counts must render without it.
    expect(html).toContain('data-ms-registration');
    const inactive = renderDetail({ ...workflow(), activeRegistration: false });
    expect(inactive).not.toContain('data-ms-registration');
  });

  test("the detail screen carries no branch chain (the prototype's does not)", () => {
    expect(html).not.toContain("data-ms-branch-chain");
  });

  test("the document panel states the Git identity", () => {
    expect(html).toContain("plans/20261025-unified-ui-shared-layer.md");
    expect(html).toContain("53f864593d793f9c94c348b5f1c1460accd94581");
    expect(html).toContain("3a7b1c22a94f3f0dd9d4a4a1f1d0c4e2b9d7f8c0a1b2c3d4e5f60718293a4b5c");
  });

  test("a document whose bytes are not committed says so instead of inventing a commit", () => {
    const bare = renderDetail({ ...workflow(), document: gitDocument({ commit: null }) });
    expect(bare).toContain("not committed");
  });

  test("the plan table carries planId, title, status · phase, progress and done date", () => {
    // The plan table is `DataTable variant="detail"`, so rows carry the shared
    // table's row hook rather than a private one.
    expect(html).toContain('data-ms-row-key="20261025-unified-ui-shared-layer"');
    expect(html).toContain('data-ms-table="detail"');
    expect(html).toContain('data-ms-plan-progress=""');
    expect(html).toContain("primitives are landing");
    expect(html).toContain("2026-10-19T01:12:00.000Z");
  });

  test("the pin column carries the plan's frozen input commit", () => {
    expect(html).toContain('data-ms-plan-pin="9f2c4a10"');
  });

  test("the progress column is the RECORDED note, and says so when there is none", () => {
    // The second plan records no progress: it gets its own absent line, never a
    // derived step and never the banned "first uncompleted step" phrasing.
    expect(html).toContain('data-ms-plan-progress-absent=""');
    expect(html).toContain("records no progress");
    expect(html.toLowerCase()).not.toContain("first uncompleted");
    expect(html.toLowerCase()).not.toContain("next step");
  });
});

describe("WorkflowDetail — NEGATIVE: leases, adoption audit, catalog pins", () => {
  const html = renderDetail(workflow());

  test("the Leases card is rendered, as the prototype's detail has one", () => {
    // IA §8.1 kept leases out. The prototype's workflow detail has a Leases card and
    // the prototype is the acceptance criterion, so the card renders — from the leases
    // the projection attaches to each plan, which is where the store actually puts them.
    expect(html).toContain("data-ms-leases");
    expect(html).toContain("/tmp/wt-secret");
  });

  test("no terminal-adoption audit row", () => {
    for (const removed of ["lifecycle_adopted_at", "adopt_reason", "actor_session_id", "operation_id", "terminalAdoptions"]) {
      expect(html).not.toContain(removed);
    }
  });

  test("no catalog revision and no catalog pin badge", () => {
    for (const removed of ["catalogRevision", "catalogPinRevision", "catalog-missing", "catalog-pin-conflict"]) {
      expect(html).not.toContain(removed);
    }
  });

  test("execution-unavailable is stated as the reason where it applies", () => {
    const degraded = renderDetail(workflow({ badges: ["execution-unavailable"] }));
    expect(degraded).toContain("Execution unavailable");
    expect(degraded).toContain("execution project");
  });

  test("the detail model cannot carry them: the negative set is enforced by shape", () => {
    const model = workflowDetailModel({ data: workflow(), projection });
    if (model.kind !== "populated") throw new Error("expected the detail");
    for (const removed of ["terminalUnregistered", "terminalAdoptions", "pin", "catalog"]) {
      expect(Object.keys(model.value)).not.toContain(removed);
    }
    // `leases` sits on the detail model (the card needs it); the document identity
    // replaces the catalog panel.
    expect(Object.keys(model.value)).toContain("leases");
    expect(Object.keys(model.value)).toContain("document");
  });
});

describe("WorkflowDetail — the record read: null is absent, a failed read is unavailable", () => {
  test("a null record is the absent arm — with absent copy, not unavailable copy", () => {
    const html = renderDetail(null);
    expect(html).toContain('data-ms-absence="absent"');
    expect(html).not.toContain('data-ms-absence="unavailable"');
    // The attribute being right while the copy is wrong is exactly how this
    // regression stayed green: assert the words a reader sees.
    expect(html).toContain('data-ms-label-word="">not declared<');
    expect(html).toContain("no such workflow here");
    expect(html).toContain("see the list");
    expect(html).not.toContain('data-ms-label-word="">unavailable<');
    expect(html).not.toContain("the read failed");
  });

  test("a failed read is unavailable and states the reason", () => {
    const html = renderDetail(workflow(), null);
    expect(html).toContain('data-ms-absence="unavailable"');
    expect(html).toContain("could not be read");
  });
});
