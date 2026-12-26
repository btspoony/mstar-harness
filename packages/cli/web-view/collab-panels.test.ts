import { afterEach, describe, expect, test } from "bun:test";
import { buildIssuesPath, loadIssueDetail, loadIssues, loadMilestones } from "./api";
import { assertOffline } from "./build";
import { dictionaries } from "./locale";
import { esc } from "./dom";
import {
  buildIssueListCommand,
  buildIssueShowCommand,
  filterIssues,
  issueProvider,
  renderIssuesPanel,
} from "./issues-panel";
import {
  computeMilestoneProgress,
  linkedMilestoneIssues,
  renderMilestonesPanel,
} from "./milestones-panel";
import { createDefaultIssueFilters, type IssueFilters } from "./state";
import type { CollabIssue, CollabIssueDetail, CollabMilestone, CollabMilestoneIssue } from "./types";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const ISSUES: CollabIssue[] = [
  { id: "ISS-1", title: "Alpha crash on open", severity: "critical", disposition: "open", kind: "bug", provider: "local", milestoneId: "m-1" },
  { id: "ISS-2", title: "Beta alignment glitch", severity: "high", disposition: "resolved", kind: "bug", provider: "github", milestoneId: "m-1" },
  { id: "ISS-3", title: "Gamma docs polish", severity: "nit", disposition: "waived", kind: "improvement", provider: "linear", milestoneId: "m-2" },
  { id: "ISS-4", title: "Delta caching idea", severity: "medium", disposition: "open", kind: "improvement", milestoneId: null },
];

const DETAILS: Record<string, CollabIssueDetail> = {
  "ISS-1": {
    ...ISSUES[0]!,
    provider: "local",
    impact: "Blocks opening the workbench",
    acceptance: "Workbench opens without crash",
  },
  "ISS-2": {
    ...ISSUES[1]!,
    provider: "github",
    impact: "Visual misalignment",
    acceptance: "Aligns at 1440px",
  },
};

const MILESTONES: CollabMilestone[] = [
  { milestoneId: "m-1", name: "Wave 1 Core", status: "active", effortSessions: 5, totalIssues: 2, openIssues: 1, resolvedIssues: 1 },
  { milestoneId: "m-2", name: "Wave 2 Polish", status: "planned", effortSessions: 2, totalIssues: 1, openIssues: 0, resolvedIssues: 0 },
];

const MILESTONE_ISSUES: CollabMilestoneIssue[] = [
  { id: "ISS-1", title: "Alpha crash on open", milestoneId: "m-1", disposition: "open" },
  { id: "ISS-2", title: "Beta alignment glitch", milestoneId: "m-1", disposition: "resolved" },
];

function filtersOf(patch: Partial<IssueFilters> = {}): IssueFilters {
  return { ...createDefaultIssueFilters(), ...patch };
}

function expectReadOnlyMarkup(html: string): void {
  expect(html).not.toMatch(/<form\b/i);
  expect(html).not.toMatch(/<textarea\b/i);
  expect(html).not.toMatch(/\b(action|method)\s*=/i);
  expect(html).not.toMatch(/\b(POST|PUT|PATCH|DELETE)\b/);
  expect(html).not.toContain("/api/decisions");
  expect(html).not.toMatch(/role="alert"/i);
  expect(() => assertOffline("rendered-panel", html)).not.toThrow();
}

describe("Issues read-only filters and CLI command generation", () => {
  test("filters independently by disposition, severity, provider, milestone, and query", () => {
    expect(filterIssues(ISSUES, filtersOf({ disposition: "all" })).map((i) => i.id)).toEqual(["ISS-1", "ISS-2", "ISS-3", "ISS-4"]);
    expect(filterIssues(ISSUES, filtersOf({ disposition: "resolved" })).map((i) => i.id)).toEqual(["ISS-2"]);
    expect(filterIssues(ISSUES, filtersOf({ disposition: "all", severity: "critical" })).map((i) => i.id)).toEqual(["ISS-1"]);
    expect(filterIssues(ISSUES, filtersOf({ disposition: "all", provider: "github" })).map((i) => i.id)).toEqual(["ISS-2"]);
    expect(filterIssues(ISSUES, filtersOf({ disposition: "all", milestone: "m-2" })).map((i) => i.id)).toEqual(["ISS-3"]);
    expect(filterIssues(ISSUES, filtersOf({ disposition: "all", milestone: "" })).map((i) => i.id)).toEqual(["ISS-4"]);
    expect(filterIssues(ISSUES, filtersOf({ disposition: "all", query: "  ALPHA " })).map((i) => i.id)).toEqual(["ISS-1"]);
    expect(filterIssues(ISSUES, filtersOf({ disposition: "all", query: "iss-4" })).map((i) => i.id)).toEqual(["ISS-4"]);
    expect(filterIssues(ISSUES, filtersOf({ disposition: "resolved", provider: "local" }))).toEqual([]);
    expect(issueProvider(ISSUES[3]!)).toBe("local");
  });

  test("builds read-only mstar issue list and show commands with safe shell quoting", () => {
    expect(buildIssueListCommand()).toBe("mstar issue list");
    expect(buildIssueListCommand({ disposition: "all", severity: "all", query: "  " })).toBe("mstar issue list");
    expect(
      buildIssueListCommand({ disposition: "open", severity: "high", query: "cache miss" }),
    ).toBe("mstar issue list --disposition open --severity high --query 'cache miss'");
    expect(buildIssueListCommand({ query: "owner's note" })).toBe("mstar issue list --query 'owner'\\''s note'");
    expect(buildIssueShowCommand("ISS-1")).toBe("mstar issue show --id ISS-1");
    expect(buildIssueShowCommand("issue 7")).toBe("mstar issue show --id 'issue 7'");
  });
});

describe("Issues panel HTML states and read-only boundary", () => {
  test("renders counts, filter controls, collapsed rows, and expanded detail with CLI copy", () => {
    const base = renderIssuesPanel({
      locale: "zh",
      items: ISSUES,
      total: 4,
      filters: filtersOf({ disposition: "all" }),
      expandedIssueId: "ISS-1",
      details: DETAILS,
      milestones: MILESTONES,
    });
    expect(base).toContain("Issues 状态视图");
    expect(base).toContain("ISS-1");
    expect(base).toContain("Alpha crash on open");
    expect(base).toContain("Blocks opening the workbench");
    expect(base).toContain("Workbench opens without crash");
    expect(base).toContain("Wave 1 Core");
    expect(base).toContain("mstar issue show --id ISS-1");
    expect(base).toContain('data-copy-cmd="mstar issue show --id ISS-1"');
    expect(base).not.toContain("Visual misalignment");
    expect(base).toContain('data-toggle-issue="ISS-1"');
    expect(base).toContain('aria-expanded="true"');
    expect(base).not.toContain('data-collab-state="empty"');
    expect(base).not.toContain('data-collab-state="unavailable"');
    expectReadOnlyMarkup(base);

    const filtered = renderIssuesPanel({
      locale: "en",
      items: ISSUES,
      total: 4,
      filters: filtersOf({ disposition: "all", provider: "github" }),
      milestones: MILESTONES,
    });
    expect(filtered).toContain("Beta alignment glitch");
    expect(filtered).not.toContain("Alpha crash on open");
    expect(filtered).not.toContain("Gamma docs polish");
    expectReadOnlyMarkup(filtered);
  });

  test("distinguishes empty, unavailable, and loading states without error banners", () => {
    const empty = renderIssuesPanel({
      locale: "zh", items: ISSUES, total: 4, filters: filtersOf({ disposition: "all", query: "no-such-token" }),
    });
    expect(empty).toContain('data-collab-state="empty"');
    expect(empty).toContain(dictionaries.zh.noIssues);
    expectReadOnlyMarkup(empty);

    const unavailable = renderIssuesPanel({
      locale: "en", items: [], total: 0, filters: filtersOf(), available: false,
    });
    expect(unavailable).toContain('data-collab-state="unavailable"');
    expect(unavailable).toContain(esc(dictionaries.en.issuesUnavailableBody));
    expect(unavailable).not.toContain('data-collab-state="empty"');
    expectReadOnlyMarkup(unavailable);

    const loading = renderIssuesPanel({
      locale: "zh", items: [], total: 0, filters: filtersOf(), loading: true,
    });
    expect(loading).toContain('data-collab-state="loading"');
    expectReadOnlyMarkup(loading);
  });

  test("escapes issue text and attributes instead of injecting markup", () => {
    const hostile: CollabIssue = {
      id: 'X"1', title: '<script>alert(1)</script>', severity: 'high" onmouseover="x', disposition: 'open',
    };
    const html = renderIssuesPanel({
      locale: "en", items: [hostile], total: 1, filters: filtersOf({ disposition: "all" }), expandedIssueId: 'X"1',
    });
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain('onmouseover="x"');
    expectReadOnlyMarkup(html);
  });
});

describe("Milestones read-only progress and linked-issue navigation", () => {
  test("computes progress and links issues for the target milestone only", () => {
    expect(computeMilestoneProgress(MILESTONES[0]!)).toEqual({ total: 2, resolved: 1, open: 1, percent: 50 });
    expect(computeMilestoneProgress({ totalIssues: 0, resolvedIssues: 0, openIssues: 0 }).percent).toBe(0);
    expect(computeMilestoneProgress({ totalIssues: 3, resolvedIssues: 1, openIssues: 2 }).percent).toBe(33);
    expect(linkedMilestoneIssues("m-1", MILESTONE_ISSUES).map((i) => i.id)).toEqual(["ISS-1", "ISS-2"]);
    expect(linkedMilestoneIssues("m-2", MILESTONE_ISSUES)).toEqual([]);
  });

  test("renders milestone fields, progress, linked count, jump target, and unassigned count", () => {
    const html = renderMilestonesPanel({
      locale: "zh",
      milestones: MILESTONES,
      issues: MILESTONE_ISSUES,
      unassignedIssues: 3,
      issuesTabAllowed: true,
    });
    expect(html).toContain("Wave 1 Core");
    expect(html).toContain("active");
    expect(html).toContain("effortSessions");
    expect(html).toContain("width:50%");
    expect(html).toContain("1/2 (50%)");
    expect(html).toContain('data-milestone-issues="m-1"');
    expect(html).toContain("查看关联 Issues (2)");
    expect(html).toContain(">3</span>");
    expect(html).not.toMatch(/disabled/);
    expectReadOnlyMarkup(html);

    const jumpTargetFilter = filtersOf({ disposition: "all", milestone: "m-1" });
    expect(linkedMilestoneIssues("m-1", MILESTONE_ISSUES)).toHaveLength(2);
    expect(filterIssues(ISSUES, jumpTargetFilter)).toHaveLength(2);

    const disabledJump = renderMilestonesPanel({
      locale: "en", milestones: MILESTONES, issues: MILESTONE_ISSUES, issuesTabAllowed: false,
    });
    expect(disabledJump).toMatch(/data-milestone-issues="m-1" disabled/);
    expectReadOnlyMarkup(disabledJump);
  });

  test("renders milestone empty, unavailable, and loading states read-only", () => {
    for (const [opts, marker] of [
      [{ available: true, loading: false, milestones: [] }, 'data-collab-state="empty"'],
      [{ available: false, loading: false, milestones: [] }, 'data-collab-state="unavailable"'],
      [{ available: true, loading: true, milestones: [] }, 'data-collab-state="loading"'],
    ] as const) {
      const html = renderMilestonesPanel({ locale: "en", ...opts });
      expect(html).toContain(marker);
      expectReadOnlyMarkup(html);
    }
  });
});

describe("collaboration API client GET and error normalization", () => {
  test("buildIssuesPath serializes only supported non-empty query fields", () => {
    expect(buildIssuesPath({ disposition: "open", severity: "high", q: "cache miss", limit: 50, offset: 10 })).toBe(
      "/api/issues?disposition=open&severity=high&q=cache+miss&limit=50&offset=10",
    );
    expect(buildIssuesPath({ disposition: "  ", q: "", limit: 0 })).toBe("/api/issues");
  });

  test("loadIssues issues GET requests and normalizes available true/false and HTTP/network errors", async () => {
    const seen: Array<{ url: string; method: string }> = [];
    const queue = [
      new Response(JSON.stringify({ available: true, items: [ISSUES[0]], total: 1, storeRevision: 7 }), { status: 200 }),
      new Response(JSON.stringify({ available: false, items: [], total: 0 }), { status: 200 }),
      new Response(JSON.stringify({ refusal: { code: "view.scope-issues-disabled" } }), { status: 403 }),
    ];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push({ url: String(input), method: init?.method ?? "GET" });
      return queue.shift()!;
    }) as typeof fetch;

    const ok = await loadIssues({ disposition: "open", limit: 200 });
    expect(ok).toMatchObject({ ok: true, available: true, total: 1 });
    const unavailable = await loadIssues({ disposition: "all", severity: "low" });
    expect(unavailable).toEqual({ ok: true, available: false, items: [], total: 0 });
    const refused = await loadIssues();
    expect(refused).toEqual({ ok: false, status: 403 });
    expect(seen).toEqual([
      { url: "/api/issues?disposition=open&limit=200", method: "GET" },
      { url: "/api/issues?severity=low", method: "GET" },
      { url: "/api/issues", method: "GET" },
    ]);

    globalThis.fetch = (async () => { throw new Error("offline socket"); }) as unknown as typeof fetch;
    const failed = await loadIssues();
    expect(failed.ok).toBe(false);
    if (!failed.ok) expect(failed.status).toBe(0);
  });

  test("loadIssueDetail and loadMilestones use GET and fail closed without throwing", async () => {
    const seen: string[] = [];
    const queue = [
      { available: true, issue: DETAILS["ISS-1"] },
      { available: false },
      { available: true, milestones: MILESTONES, issues: MILESTONE_ISSUES, unassignedIssues: 3 },
      { available: false, milestones: [], issues: [], unassignedIssues: 0 },
    ];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.method ?? "GET").toBe("GET");
      seen.push(String(input));
      return new Response(JSON.stringify(queue.shift()), { status: 200 });
    }) as typeof fetch;

    expect(await loadIssueDetail("ISS-1")).toMatchObject({ ok: true, available: true, issue: { id: "ISS-1" } });
    expect(await loadIssueDetail("MISS-1")).toEqual({ ok: true, available: false });
    expect(await loadMilestones()).toMatchObject({ ok: true, available: true, unassignedIssues: 3 });
    expect(await loadMilestones()).toEqual({ ok: true, available: false, milestones: [], issues: [], unassignedIssues: 0 });
    expect(seen).toEqual([
      "/api/issues/ISS-1",
      "/api/issues/MISS-1",
      "/api/milestones",
      "/api/milestones",
    ]);

    const invalid = await loadIssueDetail("../secret");
    expect(invalid).toMatchObject({ ok: false, status: 400 });
    expect(seen).toHaveLength(4);
  });
});
