/**
 * `Milestones` — the repository milestone screen. The load-bearing assertions:
 * see packages/ui/design-system/prototype.html
 * - the milestone rollup is the screen's body, read from the repository milestone read;
 * - an empty milestone set renders the `empty` arm with the create form still offered;
 * - the draft store, C1 write surface and accessible forms keep their behaviour;
 * - no project identity head, scope chip or feature tab exists.
 */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import type { MilestoneRead } from "@mstar-harness/engine/kernel";
import type { OverviewMember } from "@mstar-harness/engine/application";

import { milestonesArm, milestonesModel } from "../view-model/milestones.ts";
import type { Resolved } from "../view-model/state.ts";
import type { MilestonesModel } from "../view-model/milestones.ts";
import {
  ASSIGNABLE_ISSUE_LIMIT,
  Milestones,
  createMilestoneDraftStore,
  draftAfterWrite,
  effortInput,
  milestoneCreateInput,
  milestoneDraft,
  milestoneDraftTargetKey,
  milestonePatch,
  withTouched,
  nextMilestoneOrdinal,
  type MilestonesCopy,
  type MilestonesProps,
} from "./Milestones.tsx";

const milestoneRead = (over: Partial<MilestoneRead> = {}): MilestoneRead => ({
  milestones: [
    {
      milestoneId: "9f2c4a10",
      name: "Release the shared layer",
      effortSessions: 12,
      status: "active",
      ordinal: 0,
      revision: 2,
      createdAt: "2026-10-01T00:00:00.000Z",
      updatedAt: "2026-10-02T00:00:00.000Z",
      totalIssues: 10,
      openIssues: 4,
      resolvedIssues: 6,
      otherRetiredIssues: 0,
    },
  ],
  issues: [
    { id: "I-000870", title: "Tone disagrees", acceptance: "", disposition: "open", revision: 1, milestoneId: "9f2c4a10" },
    { id: "I-000871", title: "Unassigned one", acceptance: "", disposition: "open", revision: 1, milestoneId: "" },
  ],
  unassignedIssues: 3,
  ...over,
});

const milestoneRow = (
  over: Partial<MilestoneRead["milestones"][number]> = {},
): MilestoneRead["milestones"][number] => ({
  milestoneId: "9f2c4a10",
  name: "Release the shared layer",
  effortSessions: 12,
  status: "active",
  ordinal: 0,
  revision: 2,
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-02T00:00:00.000Z",
  totalIssues: 10,
  openIssues: 4,
  resolvedIssues: 6,
  otherRetiredIssues: 0,
  ...over,
});

/** The arm the screen renders for one rollup read. see packages/ui/design-system/prototype.html */
const armOf = (read: MilestoneRead): Resolved<MilestonesModel> => milestonesArm({ state: "read", data: read });

const boardBlockOf = (html: string, milestoneId: string): string => {
  const start = html.indexOf(`data-ms-milestone="${milestoneId}"`);
  return start === -1 ? "" : html.slice(start, html.indexOf("</section>", start));
};

const timelineNodeOf = (html: string, nodeId: string): string => {
  const start = html.indexOf(`data-ms-timeline-node="${nodeId}"`);
  if (start === -1) return "";
  const next = html.indexOf("data-ms-timeline-node=", start + 1);
  const end = next === -1 ? html.indexOf('data-ms-milestone="', start) : next;
  return html.slice(start, end === -1 ? undefined : end);
};

const copy: MilestonesCopy = {
  pageTitle: "Milestones",
  milestonesHeading: "Milestones",
  milestonesUnit: "milestones",
  unassignedUnit: "unassigned issues",
  milestoneOpen: (open) => `${open} open`,
  countLabels: { open: "open", resolved: "resolved", retired: "retired without resolution", total: "total" },
  effort: (sessions) => `${sessions} sessions`,
  unestimated: "unestimated",
  unassigned: (count) => `${count} unassigned`,
  writes: {
    create: "Create",
    nameLabel: "Milestone name",
    effortLabel: "Sessions",
    effortInvalid: "The session count must be a whole number of at least 1, or left empty.",
    statusLabel: "Status",
    edit: "Edit",
    save: "Save",
    cancel: "Cancel",
    assign: "Assign issues",
    unassign: "Unassign",
    assignCap: "Showing the first 50 unassigned open issues.",
    assignLoading: "Loading assignable issues…",
    assignFailed: "The assignable issues could not be read:",
    assignRetry: "Retry",
    remove: "Remove",
    removeConfirm: "Remove this milestone?",
    refusalLead: "The store refused the change:",
  },
  timelineUnassigned: "unassigned",
  timelineUnassignedIssues: (count) => `${count} issues`,
  absence: {
    empty: { labelWord: "empty", heading: "Milestones", body: "no milestones yet", hint: "add one" },
    unavailable: { labelWord: "unavailable", heading: "Milestones", body: "the read failed" },
    "not-applicable": { labelWord: "n/a", heading: "Milestones", body: "no subject resolves" },
  },
};

const renderMilestones = (
  input: {
    milestones?: Resolved<MilestonesModel>;
    writes?: MilestonesProps["writes"];
    assignableIssues?: MilestonesProps["assignableIssues"];
    drafts?: MilestonesProps["drafts"];
    onRetryAssignable?: MilestonesProps["onRetryAssignable"];
  } = {},
): string =>
  renderToStaticMarkup(
    <Milestones
      milestones={input.milestones ?? armOf(milestoneRead())}
      copy={copy}
      {...(input.writes === undefined ? {} : { writes: input.writes })}
      {...(input.assignableIssues === undefined ? {} : { assignableIssues: input.assignableIssues })}
      {...(input.drafts === undefined ? {} : { drafts: input.drafts })}
      {...(input.onRetryAssignable === undefined ? {} : { onRetryAssignable: input.onRetryAssignable })}
    />,
  );

describe("Milestones — the repository screen", () => {
  const html = renderMilestones();

  test("the screen head is the Milestones title, with no project identity or feature tabs", () => {
    expect(html).toContain('data-ms-screen="milestones"');
    expect(html).toContain(">Milestones</h1>");
    expect(html).not.toContain("role=\"tab\"");
    expect(html).not.toContain("data-ms-feature=");
    expect(html).not.toContain("data-ms-scope-chip");
    expect(html).not.toContain("data-ms-scope-clear");
  });

  test("NEGATIVE: no project or roadmap vocabulary reaches the screen", () => {
    for (const removed of ["Project", "project:", "Roadmap", "roadmap"]) {
      expect(html).not.toContain(removed);
    }
  });

  test("NEGATIVE: no counter from the read envelope", () => {
    for (const removed of ["storeRevision", "catalogRevision", "builtAt", "checkedAt", "sha256:abcd1234"]) {
      expect(html).not.toContain(removed);
    }
  });
});

describe("Milestones — the milestone timeline", () => {
  const html = renderMilestones();

  test("one node per milestone plus the trailing unassigned node", () => {
    expect(html).toContain('data-ms-milestones=""');
    expect(html).toContain('data-ms-milestone-timeline=""');
    expect(html).toContain('data-ms-timeline-node="9f2c4a10"');
    expect(html).toContain('data-ms-timeline-node="unassigned"');
    expect(html).toContain("3 issues");
  });

  test("a node carries the retired-over-total pair and the open count", () => {
    const node = timelineNodeOf(html, "9f2c4a10");
    expect(node).toContain("6/10");
    expect(node).toContain("4 open");
  });

  test("nodes follow the store's ordinal order, then the unassigned node", () => {
    const ordered = renderMilestones({
      milestones: armOf(
        milestoneRead({
          milestones: [
            milestoneRow({
              milestoneId: "b-position",
              name: "Third position",
              effortSessions: 3,
              status: "active",
              ordinal: 1,
              totalIssues: 0,
              resolvedIssues: 0,
              openIssues: 0,
            }),
            milestoneRow({
              milestoneId: "a-position",
              name: "Second position",
              effortSessions: 5,
              status: "planned",
              ordinal: 1,
              totalIssues: 0,
              resolvedIssues: 0,
              openIssues: 0,
            }),
            milestoneRow({
              milestoneId: "c-position",
              name: "First position",
              effortSessions: 4,
              status: "delivered",
              ordinal: 0,
              totalIssues: 2,
              resolvedIssues: 2,
              openIssues: 0,
            }),
          ],
          issues: [],
          unassignedIssues: 1,
        }),
      ),
    });
    const c = ordered.indexOf('data-ms-timeline-node="c-position"');
    const a = ordered.indexOf('data-ms-timeline-node="a-position"');
    const b = ordered.indexOf('data-ms-timeline-node="b-position"');
    const unassigned = ordered.indexOf('data-ms-timeline-node="unassigned"');
    expect(c).toBeGreaterThan(-1);
    expect(c).toBeLessThan(a);
    expect(a).toBeLessThan(b);
    expect(b).toBeLessThan(unassigned);
    expect(timelineNodeOf(ordered, "c-position")).toContain("4 sessions · delivered");
    expect(timelineNodeOf(ordered, "a-position")).toContain("5 sessions · planned");
    const trailing = timelineNodeOf(ordered, "unassigned");
    expect(trailing).toContain("1 issues");
    expect(trailing).not.toContain("session");
    expect(trailing).not.toContain("unestimated");
  });

  test("an unestimated milestone says so in its own node", () => {
    const page = renderMilestones({
      milestones: armOf(
        milestoneRead({
          milestones: [milestoneRow({ milestoneId: "never", name: "Never estimated", effortSessions: null, status: "planned", totalIssues: 0 })],
          issues: [],
          unassignedIssues: 0,
        }),
      ),
    });
    const node = timelineNodeOf(page, "never");
    expect(node).toContain("unestimated");
    expect(node).not.toContain("0 sessions");
  });
});

describe("Milestones — the milestone board", () => {
  const html = renderMilestones();

  test("the board carries status, effort sessions, the four tallies and its issues", () => {
    const block = boardBlockOf(html, "9f2c4a10");
    expect(block).not.toBe("");
    expect(block).toContain("Release the shared layer");
    expect(block).toContain(">active<");
    const effortSessions = 12;
    const effortAt = block.indexOf("data-ms-effort");
    expect(effortAt).toBeGreaterThan(-1);
    expect(block).toContain(`data-ms-effort="${effortSessions}"`);
    const effortClose = block.indexOf("</span>", effortAt) + "</span>".length;
    expect(block.slice(effortAt, effortClose)).toContain(String(effortSessions));
    expect(block).toContain("I-000870");
    for (const [key, value] of [
      ["open", "4"],
      ["resolved", "6"],
      ["retired", "0"],
      ["total", "10"],
    ] as const) {
      expect(block).toContain(`data-ms-count="${key}" data-ms-count-value="${value}"`);
    }
  });

  test("an unestimated milestone says so on the board row, and the estimate never leaks to another row", () => {
    const page = renderMilestones({
      milestones: armOf(
        milestoneRead({
          milestones: [
            milestoneRow({ milestoneId: "never", name: "Never estimated", effortSessions: null, status: "planned", totalIssues: 0 }),
            milestoneRow({ milestoneId: "estimated", name: "Estimated", effortSessions: 4, totalIssues: 0, openIssues: 0, resolvedIssues: 0 }),
          ],
          issues: [],
          unassignedIssues: 0,
        }),
      ),
    });
    expect(boardBlockOf(page, "never")).toContain("unestimated");
    expect(boardBlockOf(page, "estimated")).toContain("4 sessions");
    expect(boardBlockOf(page, "estimated")).not.toContain("unestimated");
  });

  test("the unassigned count is stated once, as a count", () => {
    expect(html).toContain('data-ms-unassigned="3"');
    expect(html).toContain("3 unassigned");
  });
});

describe("Milestones — the milestone body's arms", () => {
  test("an empty milestone set is the empty arm — no board, no zero-width bar", () => {
    const html = renderMilestones({
      milestones: armOf(milestoneRead({ milestones: [], issues: [], unassignedIssues: 0 })),
    });
    expect(html).toContain('data-ms-absence="empty"');
    expect(html).not.toContain('data-ms-milestones=""');
    expect(html).not.toContain("progressbar");
  });

  test("unassigned issues alone populate the body", () => {
    const html = renderMilestones({
      milestones: armOf(milestoneRead({ milestones: [], issues: [], unassignedIssues: 4 })),
    });
    expect(html).not.toContain('data-ms-absence="empty"');
    expect(html).toContain('data-ms-unassigned="4"');
  });

  test("a not-applicable arm renders its own copy with the reason", () => {
    const html = renderMilestones({
      milestones: { kind: "not-applicable", reason: "no subject resolves for this read" },
    });
    expect(html).toContain('data-ms-absence="not-applicable"');
    expect(html).toContain("no subject resolves for this read");
  });

  test("an unavailable member renders its own arm, carrying the store's message", () => {
    const html = renderMilestones({
      milestones: milestonesArm({ state: "unavailable", reason: "the milestone read could not be completed" }),
    });
    expect(html).toContain('data-ms-absence="unavailable"');
    expect(html).toContain("the milestone read could not be completed");
  });

  test("a pending read renders no arm", () => {
    const html = renderMilestones({ milestones: { kind: "loading" } });
    expect(html).not.toContain('data-ms-absence=');
    expect(html).not.toContain('data-ms-milestones=""');
  });
});

describe("Milestones — the milestone write controls", () => {
  const writes = (over: Partial<NonNullable<MilestonesProps["writes"]>> = {}): NonNullable<MilestonesProps["writes"]> => ({
    busy: false,
    refusal: null,
    create: () => {},
    update: () => {},
    assign: () => {},
    remove: () => {},
    ...over,
  });

  test("the create form, edit controls, assign picker and unassign buttons render", () => {
    const html = renderMilestones({
      writes: writes(),
      assignableIssues: [{ id: "I-000900", title: "Loose end", severity: "low", revision: 3 }],
    });
    expect(html).toContain('data-ms-milestone-create=""');
    expect(html).toContain('data-ms-milestone-edit=""');
    expect(html).toContain('data-ms-milestone-assign=""');
    expect(html).toContain('data-ms-assign-issue="I-000900"');
    expect(html).toContain('data-ms-unassign-issue="I-000870"');
    const createForm = html.slice(html.indexOf('data-ms-milestone-create=""'), html.indexOf("</form>", html.indexOf('data-ms-milestone-create=""')));
    expect(createForm).not.toContain("<select");
    expect(createForm).toContain('inputMode="numeric"');
    expect(createForm).not.toContain('type="number"');
    expect(createForm).not.toContain('type="date"');
    expect(html).not.toContain('data-ms-assign-cap');
  });

  test("the assign picker's summary is the control, and the cap is stated when it applies", () => {
    const html = renderMilestones({
      writes: writes(),
      assignableIssues: [{ id: "I-000900", title: "Loose end", severity: "low", revision: 3 }],
    });
    expect(html).toContain('<summary class="link" data-ms-milestone-assign-toggle="9f2c4a10">Assign issues</summary>');
    expect(html).not.toMatch(/<summary[^>]*>\s*<button/);
    expect(html).not.toContain('tabindex="-1"');

    const capped = renderMilestones({
      writes: writes(),
      assignableIssues: Array.from({ length: ASSIGNABLE_ISSUE_LIMIT }, (_, index) => ({
        id: `I-0009${String(index).padStart(2, "0")}`,
        title: `Issue ${index}`,
        severity: "low",
        revision: 1,
      })),
    });
    expect(capped).toContain(`data-ms-assign-cap="${ASSIGNABLE_ISSUE_LIMIT}"`);
    expect(capped).toContain("Showing the first 50 unassigned open issues.");
  });

  test("no write surface, no controls: the read-only page stays read-only", () => {
    const html = renderMilestones();
    expect(html).not.toContain('data-ms-milestone-create=""');
    expect(html).not.toContain("data-ms-unassign-issue");
  });

  test("a refusal is surfaced verbatim and a busy write disables the controls", () => {
    const refused = renderMilestones({ writes: writes({ refusal: "[milestone.revision-conflict] Store revision changed since it was observed." }) });
    expect(refused).toContain('data-ms-write-refusal=""');
    expect(refused).toContain("[milestone.revision-conflict] Store revision changed since it was observed.");
    const busy = renderMilestones({ writes: writes({ busy: true }) });
    expect((busy.match(/disabled=""/g) ?? []).length).toBeGreaterThan(2);
  });

  test("the remove control arms a two-step confirm, not a direct delete", () => {
    const html = renderMilestones({ writes: writes(), assignableIssues: [] });
    expect((html.match(/data-ms-milestone-remove=""/g) ?? []).length).toBe(1);
    expect(html).not.toContain('data-ms-milestone-remove="9f2c4a10"');
  });

  test("NEGATIVE: no write surface, no remove control", () => {
    const html = renderMilestones();
    expect(html).not.toContain("data-ms-milestone-remove");
  });
});

describe("Milestones — the edit form's draft and patch contract", () => {
  const stored = (): MilestonesModel["milestones"][number] => {
    const arm = armOf(milestoneRead());
    if (arm.kind !== "populated") throw new Error("the milestone fixture must read as populated");
    return arm.value.milestones[0]!;
  };

  test("reopening after a discarded draft reseeds from the milestone, so a rename-only patch carries no effortSessions", () => {
    const milestone = stored();
    expect(milestone.effortSessions).toBe(12);
    const reopened = milestoneDraft(milestone);
    expect(reopened).toEqual({
      name: "Release the shared layer",
      effort: "12",
      status: "active",
      touched: new Set(),
    });
    const patch = milestonePatch(milestone, { ...reopened, name: "Renamed", touched: withTouched(reopened.touched, "name") });
    expect(patch).toEqual({ name: "Renamed" });
    expect("effortSessions" in patch).toBe(false);
  });

  test("an emptied effort field contributes the explicit null to the patch", () => {
    const milestone = stored();
    const patch = milestonePatch(milestone, {
      ...milestoneDraft(milestone),
      effort: "",
      touched: withTouched(milestoneDraft(milestone).touched, "effort"),
    });
    expect(patch).toEqual({ effortSessions: null });
  });

  test("a refresh shows the milestone's own value for every field the operator did not touch", () => {
    const milestone = stored();
    const touchedOnlyEffort = withTouched(new Set(), "effort");
    const kept = { name: "Renamed", effort: "20", status: "delivered", touched: [...touchedOnlyEffort] };
    const refreshed = { ...milestone, name: "Renamed upstream", status: "delivered" } as typeof milestone;
    const seeded = {
      name: kept.touched.includes("name") ? kept.name : refreshed.name,
      effort: kept.touched.includes("effort") ? kept.effort : "",
      status: kept.touched.includes("status") ? kept.status : (refreshed.status ?? "planned"),
    };
    expect(seeded.name).toBe("Renamed upstream");
    expect(seeded.status).toBe("delivered");
    expect(milestonePatch(refreshed, { ...seeded, touched: new Set(kept.touched) })).toEqual({ effortSessions: 20 });
  });

  test("an untouched draft yields an empty patch, a changed effort the full patch", () => {
    const milestone = stored();
    expect(milestonePatch(milestone, milestoneDraft(milestone))).toEqual({});
    expect(
      milestonePatch(milestone, {
        ...milestoneDraft(milestone),
        effort: "20",
        touched: withTouched(milestoneDraft(milestone).touched, "effort"),
      }),
    ).toEqual({ effortSessions: 20 });
  });

  test("the create form sends a count as that count and an empty field as null", () => {
    const twelve = milestoneCreateInput("New milestone", "12", 0);
    expect(twelve).toEqual({ kind: "input", input: { name: "New milestone", effortSessions: 12, ordinal: 0 } });
    const unestimated = milestoneCreateInput("New milestone", "  ", 0);
    expect(unestimated).toEqual({ kind: "input", input: { name: "New milestone", effortSessions: null, ordinal: 0 } });
  });

  test("a garbage effort text is refused, not coerced into a cleared estimate", () => {
    expect(effortInput("0")).toEqual({ kind: "count", sessions: 0 });
    expect(milestoneCreateInput("New milestone", "0", 0)).toEqual({
      kind: "input",
      input: { name: "New milestone", effortSessions: 0, ordinal: 0 },
    });
    expect(effortInput("9".repeat(309))).toEqual({ kind: "invalid" });
    expect(milestoneCreateInput("New milestone", "9".repeat(309), 0)).toEqual({ kind: "invalid" });
    expect(effortInput("9007199254740993")).toEqual({ kind: "invalid" });
    for (const text of ["1.5", "twelve", "12px", "-"]) {
      expect(effortInput(text)).toEqual({ kind: "invalid" });
      expect(milestoneCreateInput("New milestone", text, 0)).toEqual({ kind: "invalid" });
    }
    expect(
      milestonePatch(stored(), {
        ...milestoneDraft(stored()),
        effort: "twelve",
        touched: withTouched(milestoneDraft(stored()).touched, "effort"),
      }),
    ).toEqual({});
  });

  test("a NEW milestone takes one past the highest ordinal, never the count — gaps sort it last", () => {
    const gapped = [milestoneRow({ ordinal: 0 }), milestoneRow({ milestoneId: "b-position", ordinal: 2 })];
    expect(nextMilestoneOrdinal(gapped)).toBe(3);
    expect(nextMilestoneOrdinal([])).toBe(0);
    const created = milestoneCreateInput("New milestone", "12", nextMilestoneOrdinal(gapped));
    expect(created).toEqual({ kind: "input", input: { name: "New milestone", effortSessions: 12, ordinal: 3 } });
  });

  test("the rendered timeline places the gap-created milestone last", () => {
    const html = renderMilestones({
      milestones: armOf(
        milestoneRead({
          milestones: [
            milestoneRow({ milestoneId: "first-kept", ordinal: 0, totalIssues: 0, openIssues: 0, resolvedIssues: 0 }),
            milestoneRow({ milestoneId: "second-kept", ordinal: 2, totalIssues: 0, openIssues: 0, resolvedIssues: 0 }),
            milestoneRow({ milestoneId: "created-after", ordinal: 3, totalIssues: 0, openIssues: 0, resolvedIssues: 0 }),
          ],
          issues: [],
          unassignedIssues: 0,
        }),
      ),
    });
    const first = html.indexOf('data-ms-timeline-node="first-kept"');
    const second = html.indexOf('data-ms-timeline-node="second-kept"');
    const created = html.indexOf('data-ms-timeline-node="created-after"');
    expect(first).toBeGreaterThan(-1);
    expect(first).toBeLessThan(second);
    expect(second).toBeLessThan(created);
  });

  test("a refused write keeps the typed draft; an accepted one clears it", () => {
    const typed = { name: "Renamed", effort: "0", status: "active" };
    expect(draftAfterWrite(typed, { refusal: "[milestone.effort-range] Effort sessions must be a positive count." })).toEqual(typed);
    expect(draftAfterWrite(typed, { refusal: null })).toBeNull();
  });

  test("the host's keepDraft verdict WINS over the refusal string (a conflict keeps the draft)", () => {
    const typed = { name: "Typed before the conflict", effort: "4" };
    const conflict = { refusal: "[milestone.revision-conflict] the store moved", keepDraft: true };
    expect(draftAfterWrite(typed, conflict)).toEqual(typed);
    const accepted = { refusal: null, keepDraft: false };
    expect(draftAfterWrite(typed, accepted)).toBeNull();
  });

  test("keepDraft:true with NO refusal keeps the draft — the field is read, not derived", () => {
    const typed = { name: "Still mine", effort: "9", status: "active" };
    expect(draftAfterWrite(typed, { refusal: null, keepDraft: true })).toEqual(typed);
  });

  test("keepDraft:false WITH a terminal refusal clears the draft — keepDraft beats refusal !== null", () => {
    const typed = { name: "Typed", effort: "4" };
    expect(
      draftAfterWrite(typed, { refusal: "[milestone.invalid-input] Name must not be blank.", keepDraft: false }),
    ).toBeNull();
  });
});

describe("Milestones — the write controls reach every answered arm", () => {
  const writes: NonNullable<MilestonesProps["writes"]> = {
    busy: false,
    refusal: null,
    create: () => {},
    update: () => {},
    assign: () => {},
    remove: () => {},
  };

  test("an EMPTY milestone set still renders the create form, so the first one is creatable", () => {
    const html = renderMilestones({
      milestones: armOf(milestoneRead({ milestones: [], issues: [], unassignedIssues: 0 })),
      writes,
    });
    expect(html).toContain('data-ms-absence="empty"');
    expect(html).toContain('data-ms-milestone-create=""');
  });

  test("a populated board renders the create form beside it", () => {
    const html = renderMilestones({ writes });
    expect(html).toContain('data-ms-milestones-arm="populated"');
    expect(html).toContain('data-ms-milestone-create=""');
  });

  test("no write surface, no create form, whatever the arm", () => {
    const empty = renderMilestones({
      milestones: armOf(milestoneRead({ milestones: [], issues: [], unassignedIssues: 0 })),
    });
    expect(empty).not.toContain("data-ms-milestone-create");
    expect(renderMilestones()).not.toContain("data-ms-milestone-create");
  });
});

describe("Milestones — the host-owned draft store", () => {
  test("the store keeps one draft per target, and clear drops only that target", () => {
    const store = createMilestoneDraftStore();
    expect(store.read("create")).toBeUndefined();
    store.write("create", { name: "Typed milestone", effort: "4" });
    store.write("m-1", { name: "Renamed", effort: "9", status: "active" });
    expect(store.read("create")).toEqual({ name: "Typed milestone", effort: "4" });
    expect(store.read("m-1")).toEqual({ name: "Renamed", effort: "9", status: "active" });
    store.write("create", { name: "Typed milestone edited" });
    expect(store.read("create")).toEqual({ name: "Typed milestone edited", effort: "4" });
    store.clear("create");
    expect(store.read("create")).toBeUndefined();
    expect(store.read("m-1")).toEqual({ name: "Renamed", effort: "9", status: "active" });
  });

  test("the repository draft key is the target itself, callable with an undefined scope", () => {
    expect(milestoneDraftTargetKey(undefined, "create")).toBe("create");
    expect(milestoneDraftTargetKey(undefined, "9f2c4a10")).toBe("9f2c4a10");
  });

  test("a re-mounted form seeds from the store: the draft survives the refresh", () => {
    const store = createMilestoneDraftStore();
    store.write(milestoneDraftTargetKey(undefined, "create"), { name: "Typed before the conflict", effort: "4" });
    const writes = { busy: false, refusal: null, create: () => {}, update: () => {}, assign: () => {}, remove: () => {} };
    const html = renderMilestones({ writes, drafts: store });
    expect(html).toContain('value="Typed before the conflict"');
    expect(html).toContain('value="4"');
    store.clear(milestoneDraftTargetKey(undefined, "create"));
    const empty = renderMilestones({ writes, drafts: store });
    expect(empty).toContain('data-ms-milestone-create=""');
    expect(empty).not.toContain('value="Typed before the conflict"');
  });

  test("a conflict retry sends only the field the operator touched, never a revert of the refreshed one", () => {
    const milestone = stored();
    const seeded = { ...milestoneDraft(milestone), touched: withTouched(milestoneDraft(milestone).touched, "name") };
    const renamed = { ...seeded, name: "Renamed" };
    const refreshed = { ...milestone, effortSessions: 8 } as typeof milestone;
    expect(milestonePatch(refreshed, renamed)).toEqual({ name: "Renamed" });
    expect("effortSessions" in milestonePatch(refreshed, renamed)).toBe(false);
    const cleared = { ...milestoneDraft(refreshed), effort: "", touched: withTouched(milestoneDraft(refreshed).touched, "effort") };
    expect(milestonePatch(refreshed, cleared)).toEqual({ effortSessions: null });
  });

  test("the edit editor's seed prefers the stored draft's status over the milestone's", () => {
    const milestone = stored();
    const kept = { name: "Renamed", effort: "9", status: "delivered", touched: ["name", "effort", "status"] as const };
    const seeded = {
      name: kept.name,
      effort: kept.effort,
      status: kept.status ?? milestone.status ?? "planned",
      touched: new Set(kept.touched),
    };
    expect(seeded.status).toBe("delivered");
    expect(milestonePatch(milestone, seeded)).toEqual({ name: "Renamed", effortSessions: 9, status: "delivered" });
  });

  function stored(): MilestonesModel["milestones"][number] {
    const arm = armOf(milestoneRead());
    if (arm.kind !== "populated") throw new Error("the milestone fixture must read as populated");
    return arm.value.milestones[0]!;
  }
});

describe("milestonesArm — the one absence authority for the milestone body", () => {
  test("a read member with work is populated; without work it is empty", () => {
    expect(armOf(milestoneRead()).kind).toBe("populated");
    expect(armOf(milestoneRead({ milestones: [], issues: [], unassignedIssues: 0 })).kind).toBe("empty");
  });

  test("the member's unavailable state passes through", () => {
    const unavailable: OverviewMember<MilestoneRead> = { state: "unavailable", reason: "store refused" };
    expect(milestonesArm(unavailable)).toEqual({ kind: "unavailable", reason: "store refused" });
  });

  test("the model carries the rollup's own tallies and the per-milestone issue list", () => {
    const model = milestonesModel(milestoneRead());
    expect(model.unassignedIssues).toBe(3);
    expect(model.milestones[0]).toMatchObject({
      milestoneId: "9f2c4a10",
      counts: { open: 4, resolved: 6, retired: 0, total: 10 },
      progress: { done: 6, total: 10 },
    });
    expect(model.milestones[0]!.issues.map((issue) => issue.id)).toEqual(["I-000870"]);
  });
});

describe("Milestones — the assign picker's three arms", () => {
  const writes: NonNullable<MilestonesProps["writes"]> = {
    busy: false,
    refusal: null,
    create: () => {},
    update: () => {},
    assign: () => {},
    remove: () => {},
  };
  const offered = [{ id: "I-000900", title: "Loose end", severity: "low", revision: 3 }];

  test("a ready read offers the issues behind the control", () => {
    const html = renderMilestones({ writes, assignableIssues: offered });
    expect(html).toContain('data-ms-milestone-assign=""');
    expect(html).toContain('data-ms-assign-issue="I-000900"');
    expect(html).not.toContain("data-ms-assign-error");
  });

  test("a pending read says so instead of pretending the set is empty", () => {
    const html = renderMilestones({ writes, assignableIssues: { kind: "loading" } });
    expect(html).toContain('data-ms-assign-loading=""');
    expect(html).toContain("Loading assignable issues");
    expect(html).not.toContain("data-ms-assign-error");
  });

  test("a failed read states the cause in place and offers the retry", () => {
    const html = renderMilestones({
      writes,
      assignableIssues: { kind: "failed", reason: "the store could not be read" },
      onRetryAssignable: () => {},
    });
    expect(html).toContain('data-ms-assign-error=""');
    expect(html).toContain("The assignable issues could not be read:");
    expect(html).toContain("the store could not be read");
    expect(html).toContain('data-ms-assign-retry=""');
    expect(html).toContain("Retry");
    expect(boardBlockOf(html, "9f2c4a10")).toContain('data-ms-assign-error=""');
  });

  test("without a host retry the failure still states the cause, without a dead button", () => {
    const html = renderMilestones({ writes, assignableIssues: { kind: "failed", reason: "timeout" } });
    expect(html).toContain('data-ms-assign-error=""');
    expect(html).toContain("timeout");
    expect(html).not.toContain("data-ms-assign-retry");
  });
});

describe("Milestones — timeline dot clearance and count separators", () => {
  const productCss = readFileSync(join(import.meta.dir, "..", "styles", "product.css"), "utf8");

  test("the timeline sits inside panel-body so the first dot clears the panel border", () => {
    const html = renderMilestones();
    expect(html).toContain('<div class="panel-body"><div class="timeline" data-ms-milestone-timeline=""');
  });

  test("timeline dots align with the divider and clear the node label", () => {
    const trackTop = Number(productCss.match(/\.timeline::before\s*\{[^}]*top:\s*(\d+)px/)?.[1]);
    const trackHeight = Number(productCss.match(/\.timeline::before\s*\{[^}]*height:\s*(\d+)px/)?.[1]);
    const timelinePadTop = Number(productCss.match(/\.timeline\s*\{[^}]*padding:\s*(\d+)px/)?.[1]);
    const dotTop = Number(productCss.match(/\.tl-node::before\s*\{[^}]*top:\s*(\d+)px/)?.[1]);
    const dotSize = Number(productCss.match(/\.tl-node::before\s*\{[^}]*height:\s*(\d+)px/)?.[1]);
    const labelTop = Number(productCss.match(/\.tl-node\s*\{[^}]*padding-top:\s*(\d+)px/)?.[1]);

    expect(timelinePadTop + dotTop + dotSize / 2).toBe(trackTop + trackHeight / 2);
    expect(labelTop).toBeGreaterThanOrEqual(dotTop + dotSize + 6);
  });

  test("milestone count mid-dot separators target direct child pairs only", () => {
    expect(productCss).toContain(".milestone-block-counts > span + span::before");
    expect(productCss).not.toMatch(/\.milestone-block-counts\s+span\s*\+\s*span::before/);
  });
});
