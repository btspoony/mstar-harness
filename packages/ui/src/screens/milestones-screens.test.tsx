/**
 * `Milestones` — the repository milestone screen. The load-bearing assertions:
 * see packages/ui/design-system/prototype.html
 * - the milestone rollup is the screen's body, read from the repository milestone read;
 * - an empty milestone set renders the `empty` arm with the create form still offered;
 * - the draft store, C1 write surface and accessible forms keep their behaviour;
 * - no project identity head, scope chip or feature tab exists.
 */
import { describe, expect, test } from "bun:test";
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
  type MilestoneDraft,
  type MilestoneDraftField,
  type MilestonesCopy,
  type MilestonesProps,
} from "./Milestones.tsx";

const milestoneRow = (
  over: Partial<MilestoneRead["milestones"][number]> = {},
): MilestoneRead["milestones"][number] => ({
  milestoneId: "9f2c4a10", name: "Release the shared layer", effortSessions: 12, status: "active",
  ordinal: 0, revision: 2, createdAt: "2026-10-01T00:00:00.000Z", updatedAt: "2026-10-02T00:00:00.000Z",
  totalIssues: 10, openIssues: 4, resolvedIssues: 6, otherRetiredIssues: 0,
  ...over,
});

const uncountedRow = (over: Partial<MilestoneRead["milestones"][number]> = {}) =>
  milestoneRow({ totalIssues: 0, openIssues: 0, resolvedIssues: 0, ...over });

const milestoneRead = (over: Partial<MilestoneRead> = {}): MilestoneRead => ({
  milestones: [milestoneRow()],
  issues: [
    { id: "I-000870", title: "Tone disagrees", acceptance: "", disposition: "open", revision: 1, milestoneId: "9f2c4a10" },
    { id: "I-000871", title: "Unassigned one", acceptance: "", disposition: "open", revision: 1, milestoneId: "" },
  ],
  unassignedIssues: 3,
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
  pageTitle: "Milestones", milestonesHeading: "Milestones", milestonesUnit: "milestones", unassignedUnit: "unassigned issues",
  milestoneOpen: (open) => `${open} open`,
  countLabels: { open: "open", resolved: "resolved", retired: "retired without resolution", total: "total" },
  effort: (sessions) => `${sessions} sessions`, unestimated: "unestimated", unassigned: (count) => `${count} unassigned`,
  writes: {
    create: "Create", nameLabel: "Milestone name", effortLabel: "Sessions",
    effortInvalid: "The session count must be a whole number of at least 1, or left empty.",
    statusLabel: "Status", edit: "Edit", save: "Save", cancel: "Cancel", assign: "Assign issues", unassign: "Unassign",
    assignCap: "Showing the first 50 unassigned open issues.", assignLoading: "Loading assignable issues…",
    assignFailed: "The assignable issues could not be read:", assignRetry: "Retry",
    remove: "Remove", removeConfirm: "Remove this milestone?", refusalLead: "The store refused the change:",
  },
  timelineUnassigned: "unassigned", timelineUnassignedIssues: (count) => `${count} issues`,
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

const storedMilestone = (): MilestonesModel["milestones"][number] => {
  const arm = armOf(milestoneRead());
  if (arm.kind !== "populated") throw new Error("the milestone fixture must read as populated");
  return arm.value.milestones[0]!;
};

const writeSurface = (over: Partial<NonNullable<MilestonesProps["writes"]>> = {}): NonNullable<MilestonesProps["writes"]> => ({
  busy: false,
  refusal: null,
  create: () => {},
  update: () => {},
  assign: () => {},
  remove: () => {},
  ...over,
});

const OFFERED_ISSUE = { id: "I-000900", title: "Loose end", severity: "low" as const, revision: 3 };

const createFormOf = (html: string): string => {
  const start = html.indexOf('data-ms-milestone-create=""');
  return html.slice(start, html.indexOf("</form>", start));
};

const renderRows = (rows: MilestoneRead["milestones"], unassignedIssues = 0): string =>
  renderMilestones({ milestones: armOf(milestoneRead({ milestones: rows, issues: [], unassignedIssues })) });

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
    const ordered = renderRows([
      uncountedRow({ milestoneId: "b-position", name: "Third position", effortSessions: 3, ordinal: 1 }),
      uncountedRow({ milestoneId: "a-position", name: "Second position", effortSessions: 5, status: "planned", ordinal: 1 }),
      uncountedRow({ milestoneId: "c-position", name: "First position", effortSessions: 4, status: "delivered", totalIssues: 2, resolvedIssues: 2 }),
    ], 1);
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
    const page = renderRows([
      uncountedRow({ milestoneId: "never", name: "Never estimated", effortSessions: null, status: "planned" }),
    ]);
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
    const page = renderRows([
      uncountedRow({ milestoneId: "never", name: "Never estimated", effortSessions: null, status: "planned" }),
      uncountedRow({ milestoneId: "estimated", name: "Estimated", effortSessions: 4 }),
    ]);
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
  type ArmCase = {
    name: string;
    milestones: Resolved<MilestonesModel>;
    present: string[];
    absent?: string[];
  };
  const cases: ArmCase[] = [
    {
      name: "empty read shows the empty arm without board or bar",
      milestones: armOf(milestoneRead({ milestones: [], issues: [], unassignedIssues: 0 })),
      present: ['data-ms-absence="empty"'],
      absent: ['data-ms-milestones=""', "progressbar"],
    },
    {
      name: "unassigned issues alone populate the body",
      milestones: armOf(milestoneRead({ milestones: [], issues: [], unassignedIssues: 4 })),
      present: ['data-ms-unassigned="4"'],
      absent: ['data-ms-absence="empty"'],
    },
    {
      name: "not-applicable states its reason",
      milestones: { kind: "not-applicable", reason: "no subject resolves for this read" },
      present: ['data-ms-absence="not-applicable"', "no subject resolves for this read"],
    },
    {
      name: "unavailable states the store message",
      milestones: milestonesArm({ state: "unavailable", reason: "the milestone read could not be completed" }),
      present: ['data-ms-absence="unavailable"', "the milestone read could not be completed"],
    },
    {
      name: "pending renders neither absence nor board",
      milestones: { kind: "loading" },
      present: [],
      absent: ["data-ms-absence=", 'data-ms-milestones=""'],
    },
  ];

  test.each(cases)("$name", ({ milestones, present, absent = [] }) => {
    const html = renderMilestones({ milestones });
    for (const marker of present) expect(html).toContain(marker);
    for (const marker of absent) expect(html).not.toContain(marker);
  });
});

describe("Milestones — the milestone write controls", () => {
  test("the create form, edit controls, assign picker and unassign buttons render", () => {
    const html = renderMilestones({ writes: writeSurface(), assignableIssues: [OFFERED_ISSUE] });
    for (const marker of [
      'data-ms-milestone-create=""',
      'data-ms-milestone-edit=""',
      'data-ms-milestone-assign=""',
      'data-ms-assign-issue="I-000900"',
      'data-ms-unassign-issue="I-000870"',
    ]) expect(html).toContain(marker);
    const createForm = createFormOf(html);
    expect(createForm).not.toContain("<select");
    expect(createForm).toContain('inputMode="numeric"');
    for (const forbidden of ['type="number"', 'type="date"']) expect(createForm).not.toContain(forbidden);
    expect(html).not.toContain('data-ms-assign-cap');
  });

  test("the assign picker's summary is the control, and the cap is stated when it applies", () => {
    const html = renderMilestones({ writes: writeSurface(), assignableIssues: [OFFERED_ISSUE] });
    expect(html).toContain('<summary class="link" data-ms-milestone-assign-toggle="9f2c4a10">Assign issues</summary>');
    expect(html).not.toMatch(/<summary[^>]*>\s*<button/);
    expect(html).not.toContain('tabindex="-1"');

    const assignableIssues = Array.from({ length: ASSIGNABLE_ISSUE_LIMIT }, (_, index) => ({
      ...OFFERED_ISSUE,
      id: `I-0009${String(index).padStart(2, "0")}`,
      title: `Issue ${index}`,
    }));
    const capped = renderMilestones({ writes: writeSurface(), assignableIssues });
    expect(capped).toContain(`data-ms-assign-cap="${ASSIGNABLE_ISSUE_LIMIT}"`);
    expect(capped).toContain("Showing the first 50 unassigned open issues.");
  });

  test("no write surface, no controls: the read-only page stays read-only", () => {
    const html = renderMilestones();
    expect(html).not.toContain('data-ms-milestone-create=""');
    expect(html).not.toContain("data-ms-unassign-issue");
    expect(html).not.toContain("data-ms-milestone-remove");
  });

  test("a refusal is surfaced verbatim and a busy write disables the controls", () => {
    const refused = renderMilestones({ writes: writeSurface({ refusal: "[milestone.revision-conflict] Store revision changed since it was observed." }) });
    expect(refused).toContain('data-ms-write-refusal=""');
    expect(refused).toContain("[milestone.revision-conflict] Store revision changed since it was observed.");
    const busy = renderMilestones({ writes: writeSurface({ busy: true }) });
    expect((busy.match(/disabled=""/g) ?? []).length).toBeGreaterThan(2);
  });

  test("the remove control arms a two-step confirm, not a direct delete", () => {
    const html = renderMilestones({ writes: writeSurface(), assignableIssues: [] });
    expect((html.match(/data-ms-milestone-remove=""/g) ?? []).length).toBe(1);
    expect(html).not.toContain('data-ms-milestone-remove="9f2c4a10"');
  });

});

describe("Milestones — the edit form's draft and patch contract", () => {
  const withDraftEdits = (over: Partial<MilestoneDraft>, fields: MilestoneDraftField[]) => {
    const milestone = storedMilestone();
    const base = milestoneDraft(milestone);
    const touched = fields.reduce((set, field) => withTouched(set, field), base.touched);
    return { milestone, draft: { ...base, ...over, touched } };
  };

  test("reopening after a discarded draft reseeds from the milestone, so a rename-only patch carries no effortSessions", () => {
    const { milestone, draft: reopened } = withDraftEdits({}, []);
    expect(milestone.effortSessions).toBe(12);
    expect(reopened).toEqual({ name: "Release the shared layer", effort: "12", status: "active", touched: new Set() });
    const { draft } = withDraftEdits({ name: "Renamed" }, ["name"]);
    expect(milestonePatch(milestone, draft)).toEqual({ name: "Renamed" });
  });

  const patchCases: Array<{ name: string; effort?: string; expected: Record<string, number | null> }> = [
    { name: "emptied effort emits null", effort: "", expected: { effortSessions: null } },
    { name: "untouched draft emits an empty patch", expected: {} },
    { name: "changed effort emits the new count", effort: "20", expected: { effortSessions: 20 } },
  ];
  test.each(patchCases)("$name", ({ effort, expected }) => {
    const { milestone, draft } = withDraftEdits(effort === undefined ? {} : { effort }, effort === undefined ? [] : ["effort"]);
    expect(milestonePatch(milestone, draft)).toEqual(expected);
  });

  test("a refresh leaves untouched fields out of the patch and keeps touched edits", () => {
    const milestone = storedMilestone();
    const refreshed = { ...milestone, name: "Renamed upstream", status: "delivered" } as typeof milestone;
    const base = { ...milestoneDraft(refreshed), effort: "20" };
    const effortOnly = { ...base, touched: withTouched(new Set(), "effort") };
    expect(milestonePatch(refreshed, effortOnly)).toEqual({ effortSessions: 20 });
    const withName = { ...base, name: "Local rename", touched: withTouched(effortOnly.touched, "name") };
    expect(milestonePatch(refreshed, withName)).toEqual({ name: "Local rename", effortSessions: 20 });
  });

  type EffortResult = { kind: "empty" } | { kind: "count"; sessions: number } | { kind: "invalid" };
  const effortCases: Array<{ name: string; text: string; parsed: EffortResult }> = [
    { name: "zero", text: "0", parsed: { kind: "count", sessions: 0 } },
    { name: "twelve", text: "12", parsed: { kind: "count", sessions: 12 } },
    { name: "blank", text: "  ", parsed: { kind: "empty" } },
    { name: "overflow digits", text: "9".repeat(309), parsed: { kind: "invalid" } },
    { name: "unsafe integer", text: "9007199254740993", parsed: { kind: "invalid" } },
    ...["1.5", "twelve", "12px", "-"].map((text) => ({ name: text, text, parsed: { kind: "invalid" } as const })),
  ];
  test.each(effortCases)("effort $name maps to its parsed count and create input", ({ text, parsed }) => {
    expect(effortInput(text)).toEqual(parsed);
    const expectedCreate = parsed.kind === "invalid"
      ? ({ kind: "invalid" } as const)
      : {
          kind: "input" as const,
          input: { name: "New milestone", effortSessions: parsed.kind === "empty" ? null : parsed.sessions, ordinal: 0 },
        };
    expect(milestoneCreateInput("New milestone", text, 0)).toEqual(expectedCreate);
  });

  test("a garbage effort text yields no effort patch", () => {
    const { milestone, draft } = withDraftEdits({ effort: "twelve" }, ["effort"]);
    expect(milestonePatch(milestone, draft)).toEqual({});
  });

  test("a NEW milestone takes one past the highest ordinal, never the count — gaps sort it last", () => {
    const gapped = [milestoneRow({ ordinal: 0 }), milestoneRow({ milestoneId: "b-position", ordinal: 2 })];
    expect(nextMilestoneOrdinal(gapped)).toBe(3);
    expect(nextMilestoneOrdinal([])).toBe(0);
    const created = milestoneCreateInput("New milestone", "12", nextMilestoneOrdinal(gapped));
    expect(created).toEqual({ kind: "input", input: { name: "New milestone", effortSessions: 12, ordinal: 3 } });
  });

  test("the rendered timeline places the gap-created milestone last", () => {
    const html = renderRows([
      uncountedRow({ milestoneId: "first-kept", ordinal: 0 }),
      uncountedRow({ milestoneId: "second-kept", ordinal: 2 }),
      uncountedRow({ milestoneId: "created-after", ordinal: 3 }),
    ]);
    const first = html.indexOf('data-ms-timeline-node="first-kept"');
    const second = html.indexOf('data-ms-timeline-node="second-kept"');
    const created = html.indexOf('data-ms-timeline-node="created-after"');
    expect(first).toBeGreaterThan(-1);
    expect(first).toBeLessThan(second);
    expect(second).toBeLessThan(created);
  });

  type DraftOutcome = Parameters<typeof draftAfterWrite>[1];
  const draftCases: Array<[string, Record<string, string>, DraftOutcome, boolean]> = [
    ["refusal keeps draft", { name: "Renamed", effort: "0", status: "active" }, { refusal: "[milestone.effort-range] Effort sessions must be a positive count." }, true],
    ["accepted write clears draft", { name: "Typed", effort: "4" }, { refusal: null }, false],
    ["keepDraft true wins over conflict", { name: "Typed before the conflict", effort: "4" }, { refusal: "[milestone.revision-conflict] the store moved", keepDraft: true }, true],
    ["keepDraft false clears on accepted", { name: "Typed", effort: "4" }, { refusal: null, keepDraft: false }, false],
    ["keepDraft true needs no refusal", { name: "Still mine", effort: "9", status: "active" }, { refusal: null, keepDraft: true }, true],
    ["keepDraft false beats terminal refusal", { name: "Typed", effort: "4" }, { refusal: "[milestone.invalid-input] Name must not be blank.", keepDraft: false }, false],
  ];
  test.each(draftCases)("%s", (_label, typed, outcome, keeps) => {
    if (keeps) expect(draftAfterWrite(typed, outcome)).toEqual(typed);
    else expect(draftAfterWrite(typed, outcome)).toBeNull();
  });
});

describe("Milestones — the write controls reach every answered arm", () => {
  const emptyRead = () => armOf(milestoneRead({ milestones: [], issues: [], unassignedIssues: 0 }));

  test.each([
    ["an EMPTY milestone set", emptyRead(), ['data-ms-absence="empty"', 'data-ms-milestone-create=""']],
    ["a populated board", armOf(milestoneRead()), ['data-ms-milestones-arm="populated"', 'data-ms-milestone-create=""']],
  ] as Array<[string, Resolved<MilestonesModel>, string[]]>)("%s with writes renders the create form beside its body", (_label, milestones, markers) => {
    const html = renderMilestones({ milestones, writes: writeSurface() });
    for (const marker of markers) expect(html).toContain(marker);
  });

  test("no write surface, no create form, whatever the arm", () => {
    for (const milestones of [emptyRead(), armOf(milestoneRead())]) {
      expect(renderMilestones({ milestones })).not.toContain("data-ms-milestone-create");
    }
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
    for (const target of ["create", "9f2c4a10"]) {
      expect(milestoneDraftTargetKey(undefined, target)).toBe(target);
    }
  });

  test("a re-mounted form seeds from the store: the draft survives the refresh", () => {
    const store = createMilestoneDraftStore();
    store.write(milestoneDraftTargetKey(undefined, "create"), { name: "Typed before the conflict", effort: "4" });
    const writes = writeSurface();
    const html = renderMilestones({ writes, drafts: store });
    expect(html).toContain('value="Typed before the conflict"');
    expect(html).toContain('value="4"');
    store.clear(milestoneDraftTargetKey(undefined, "create"));
    const empty = renderMilestones({ writes, drafts: store });
    expect(empty).toContain('data-ms-milestone-create=""');
    expect(empty).not.toContain('value="Typed before the conflict"');
  });

  test("a conflict retry sends only the field the operator touched, never a revert of the refreshed one", () => {
    const milestone = storedMilestone();
    const renamed = { ...milestoneDraft(milestone), name: "Renamed", touched: withTouched(milestoneDraft(milestone).touched, "name") };
    const refreshed = { ...milestone, effortSessions: 8 } as typeof milestone;
    expect(milestonePatch(refreshed, renamed)).toEqual({ name: "Renamed" });
    const cleared = { ...milestoneDraft(refreshed), effort: "", touched: withTouched(milestoneDraft(refreshed).touched, "effort") };
    expect(milestonePatch(refreshed, cleared)).toEqual({ effortSessions: null });
  });

  test("a touched status edit is emitted alongside other touched fields", () => {
    const m = storedMilestone();
    const base = milestoneDraft(m);
    const draft = { ...base, name: "Renamed", effort: "9", status: "delivered", touched: new Set(["name", "effort", "status"]) };
    expect(milestonePatch(m, draft)).toEqual({ name: "Renamed", effortSessions: 9, status: "delivered" });
  });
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
  const writes = writeSurface();
  const offered = [OFFERED_ISSUE];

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
  test("the timeline sits inside panel-body so the first dot clears the panel border", () => {
    const html = renderMilestones();
    expect(html).toContain('<div class="panel-body"><div class="timeline" data-ms-milestone-timeline=""');
  });
});
