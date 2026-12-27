import { afterEach, describe, expect, test } from "bun:test";
import { buildIssuesPath, loadIssueDetail, loadIssues, loadMilestones } from "./api";
import { assertOffline } from "./build";
import { dictionaries } from "./locale";
import { esc } from "./dom";
import {
  buildIssueListCommand,
  buildIssueShowCommand,
  filterIssues,
  issueFiltersForMilestone,
  issueProvider,
  renderIssuesPanel,
} from "./issues-panel";
import {
  computeMilestoneProgress,
  linkedMilestoneIssues,
  renderMilestonesPanel,
} from "./milestones-panel";
import type { IssueSummary, ProviderOnlyIssue } from "../../engine/src/kernel/contracts";
import { createCollabLoader } from "./collab-loader";
import { createDefaultIssueFilters, type IssueFilters } from "./state";
import type { CollabIssue, CollabIssueDetail, CollabMilestone, CollabMilestoneIssue, WorkbenchAppState } from "./types";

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

function providerOptionValues(html: string): string[] {
  const select = html.match(/<select[^>]*data-issue-filter="provider"[^>]*>([\s\S]*?)<\/select>/)?.[1] ?? "";
  return Array.from(select.matchAll(/<option value="([^"]*)"/g), (match) => match[1] ?? "");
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
    expect(issueProvider(ISSUES[3]!)).toBe("unknown");
  });

  test("CLI list command matches mstar issue list semantics including all dispositions", () => {
    expect(buildIssueListCommand()).toBe("mstar issue list");
    expect(buildIssueListCommand({ disposition: "open" })).toBe("mstar issue list --disposition open");
    expect(
      buildIssueListCommand({ disposition: "open", severity: "high", query: "cache miss" }),
    ).toBe("mstar issue list --disposition open --severity high --query 'cache miss'");
    expect(buildIssueListCommand({ query: "owner's note" })).toBe("mstar issue list --query 'owner'\\''s note'");
    expect(buildIssueShowCommand("ISS-1")).toBe("mstar issue show --id ISS-1");
    expect(buildIssueShowCommand("issue 7")).toBe("mstar issue show --id 'issue 7'");

    const allCmd = buildIssueListCommand({ disposition: "all", severity: "high", provider: "github", milestone: "m-1" });
    expect(allCmd).not.toContain("--provider");
    expect(allCmd).not.toContain("--milestone");
    const probe = Bun.spawnSync(["sh", "-c", `mstar() { printf '%s\\n' "CALL:mstar $*"; }; ${allCmd}`]);
    expect(probe.exitCode).toBe(0);
    const invocations = probe.stdout.toString().trim().split("\n");
    const covered = invocations.map((line) => line.match(/--disposition (\S+)/)?.[1]).sort();
    expect(covered).toEqual(["duplicate", "obsolete", "open", "resolved", "superseded", "waived"]);
    for (const line of invocations) {
      expect(line.startsWith("CALL:mstar issue list --disposition ")).toBe(true);
      expect(line).toContain("--severity high");
    }

    expect(dictionaries.en.issueListCliLabel).toContain("UI only");
    expect(dictionaries.zh.issueListCliLabel).toContain("界面生效");
    const panel = renderIssuesPanel({
      locale: "en",
      items: ISSUES,
      total: 4,
      filters: filtersOf({ disposition: "all", provider: "github" }),
    });
    expect(panel).toContain(esc(dictionaries.en.issueListCliLabel));
    expect(panel).not.toContain('data-copy-cmd="mstar issue list"');
    expectReadOnlyMarkup(panel);
  });

  test("search placeholder and query contract cover list summary fields only, never content", () => {
    expect(dictionaries.en.queryPlaceholder.toLowerCase()).toContain("title");
    expect(dictionaries.en.queryPlaceholder.toLowerCase()).toContain("id");
    expect(dictionaries.en.queryPlaceholder.toLowerCase()).not.toContain("content");
    expect(dictionaries.zh.queryPlaceholder).toContain("标题");
    expect(dictionaries.zh.queryPlaceholder).toContain("编号");
    expect(dictionaries.zh.queryPlaceholder).not.toContain("内容");

    const withDetailOnlyText: CollabIssue[] = [
      {
        id: "ISS-50", title: "Summary title", kind: "risk", issueRef: "GH-50",
        severity: "low", disposition: "open",
        impact: "occurrence-impact-only-token", acceptance: "acceptance-criteria-only-token",
      },
    ];
    expect(filterIssues(withDetailOnlyText, filtersOf({ disposition: "all", query: "summary title" }))).toHaveLength(1);
    expect(filterIssues(withDetailOnlyText, filtersOf({ disposition: "all", query: "gh-50" }))).toHaveLength(1);
    expect(filterIssues(withDetailOnlyText, filtersOf({ disposition: "all", query: "risk" }))).toHaveLength(1);
    expect(filterIssues(withDetailOnlyText, filtersOf({ disposition: "all", query: "occurrence-impact-only-token" }))).toEqual([]);
    expect(filterIssues(withDetailOnlyText, filtersOf({ disposition: "all", query: "acceptance-criteria-only-token" }))).toEqual([]);

    const html = renderIssuesPanel({
      locale: "en", items: withDetailOnlyText, total: 1, filters: filtersOf({ query: "occurrence-impact-only-token" }),
    });
    expect(html).toContain(`placeholder="${esc(dictionaries.en.queryPlaceholder)}"`);
    expect(html).toContain('data-collab-state="empty"');
  });
});

describe("Issues panel HTML states and read-only boundary", () => {
  test("provider options always include local, github, and linear, add unknown only when present, and filter enriched local rows", () => {
    const localOnly: CollabIssue[] = [
      { id: "ISS-301", title: "Enriched local row", severity: "high", disposition: "open", provider: "local", milestoneId: null },
    ];
    const localHtml = renderIssuesPanel({
      locale: "en",
      items: localOnly,
      total: 1,
      filters: filtersOf({ disposition: "all" }),
    });
    expect(providerOptionValues(localHtml)).toEqual(["all", "github", "linear", "local"]);
    expect(localHtml).not.toContain('value="unknown"');

    const localFiltered = renderIssuesPanel({
      locale: "en",
      items: localOnly,
      total: 1,
      filters: filtersOf({ disposition: "all", provider: "local" }),
    });
    expect(providerOptionValues(localFiltered)).toEqual(["all", "github", "linear", "local"]);
    expect(localFiltered).toContain('data-issue-id="ISS-301"');
    expect(localFiltered).toContain('<span class="pill pill-neutral">local</span>');
    expect(localFiltered).not.toContain("unknown");
    expectReadOnlyMarkup(localFiltered);

    const unknownRow: CollabIssue = { id: "ISS-302", title: "Unknown provider row", severity: "low", disposition: "open" };
    const unknownHtml = renderIssuesPanel({
      locale: "en",
      items: [unknownRow],
      total: 1,
      filters: filtersOf({ disposition: "all", provider: "local" }),
    });
    expect(providerOptionValues(unknownHtml)).toEqual(["all", "github", "linear", "local", "unknown"]);
    expect(unknownHtml).toContain('data-collab-state="empty"');
    expect(unknownHtml).not.toContain('data-issue-id="ISS-302"');
    expect(unknownHtml).not.toContain('<span class="pill pill-neutral">local</span>');
    expectReadOnlyMarkup(unknownHtml);
  });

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

  test("handles real IssueSummary rows without provider as unknown and renders provider-only rows read-only", async () => {
    const realSummary: IssueSummary = {
      id: "ISS-201",
      title: "Summary without provider",
      kind: "bug",
      severity: "high",
      disposition: "open",
      registeredAt: null,
      lastActivity: null,
      revision: 1,
      milestoneId: null,
      issueRef: "GH-201",
    };
    expect("provider" in realSummary).toBe(false);
    expect(issueProvider(realSummary)).toBe("unknown");
    expect(filterIssues([realSummary], filtersOf({ disposition: "all", provider: "unknown" }))).toHaveLength(1);
    expect(filterIssues([realSummary], filtersOf({ disposition: "all", provider: "local" }))).toHaveLength(0);
    expect(filterIssues([realSummary], filtersOf({ disposition: "all", provider: "github" }))).toHaveLength(0);

    const providerOnly: ProviderOnlyIssue[] = [
      {
        kind: "provider-only",
        issueRef: null,
        title: 'Remote <script>alert("p")</script> title',
        nativeStatus: "In Progress",
        providerUpdatedAt: "2026-12-26T00:00:00Z",
        identity: { provider: "linear", workspaceId: "w", teamId: "t", projectId: "p", issueId: 'LIN"42' },
      },
      {
        kind: "provider-only",
        issueRef: null,
        title: "Remote github issue",
        nativeStatus: "open",
        providerUpdatedAt: "2026-12-26T01:00:00Z",
        identity: { provider: "github", owner: "o", repo: "r", repositoryId: "repo-1", issueId: "77" },
      },
    ];

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          available: true,
          items: [realSummary],
          total: 1,
          storeRevision: 4,
          providerIssues: providerOnly,
        }),
        { status: 200 },
      )) as typeof fetch;
    const outcome = await loadIssues({ disposition: "open", limit: 200 });
    expect(outcome).toMatchObject({ ok: true, available: true });
    if (!outcome.ok || !outcome.available) throw new Error("expected available issues outcome");
    expect(outcome.providerIssues).toHaveLength(2);
    expect(outcome.providerIssues[0]!.identity.issueId).toBe('LIN"42');

    const loaderState = {
      apiMode: true,
      navTab: "issues",
      issueFilters: filtersOf({ disposition: "open" }),
      collabIssues: [],
      providerIssues: [],
      issuesLoaded: false,
      issuesLoading: false,
      issuesLoadedKey: null,
      collabMilestones: [],
      milestoneIssues: [],
      unassignedIssues: 0,
      milestonesLoaded: false,
      milestonesLoading: false,
      issuesTotal: 0,
    } as unknown as WorkbenchAppState;
    const gate = { scopeMode: "all", pathname: "/", capabilities: { collaboration: true, issues: true, milestones: true } };
    const loader = createCollabLoader({ state: loaderState, getGateInput: () => gate });
    await loader.ensureIssuesLoaded();
    expect(loaderState.collabIssues.map((i) => i.id)).toEqual(["ISS-201"]);
    expect(loaderState.providerIssues).toHaveLength(2);
    expect(loaderState.issuesLoaded).toBe(true);
    expect(issueProvider(loaderState.collabIssues[0]!)).toBe("unknown");

    const html = renderIssuesPanel({
      locale: "en",
      items: loaderState.collabIssues,
      providerIssues: loaderState.providerIssues,
      total: loaderState.issuesTotal,
      filters: filtersOf({ disposition: "all" }),
    });
    expect(html).toContain('value="unknown"');
    expect(html).not.toContain('data-provider-only="local"');
    expect(html).toContain('data-provider-only="linear"');
    expect(html).toContain('data-provider-issue-id="LIN&quot;42"');
    expect(html).toContain('data-provider-issue-id="77"');
    expect(html).toContain("Remote &lt;script&gt;alert(&quot;p&quot;)&lt;/script&gt; title");
    expect(html).not.toContain("<script>alert");
    expect(html).toContain("Summary without provider");
    const providerOnlySection = html.slice(html.indexOf('data-provider-only="linear"'), html.indexOf('data-issue-id='));
    expect(providerOnlySection).not.toContain("<button");
    expect(providerOnlySection).not.toContain("data-toggle-issue");
    expect(providerOnlySection).toContain("In Progress");
    expect(providerOnlySection).toContain("linear");
    expectReadOnlyMarkup(html);

    const linearFiltered = renderIssuesPanel({
      locale: "en",
      items: loaderState.collabIssues,
      providerIssues: loaderState.providerIssues,
      total: loaderState.issuesTotal,
      filters: filtersOf({ disposition: "all", provider: "linear" }),
    });
    expect(linearFiltered).toContain("Remote &lt;script&gt;alert");
    expect(linearFiltered).not.toContain("Remote github issue");
    expect(linearFiltered).not.toContain('data-issue-id="ISS-201"');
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

describe("collaboration loader pagination, partial failures, and milestone jump", () => {
  const gate = {
    scopeMode: "all",
    pathname: "/",
    capabilities: { collaboration: true, issues: true, milestones: true },
  };

  function loaderState(filters: IssueFilters): WorkbenchAppState {
    return {
      apiMode: true,
      navTab: "issues",
      issueFilters: filters,
      collabIssues: [],
      providerIssues: [],
      issuesLoaded: false,
      issuesLoading: false,
      issuesLoadedKey: null,
      issuesAvailable: null,
      issuesPartial: false,
      issuesTruncated: false,
      issuesTotal: 0,
      collabMilestones: MILESTONES,
      milestoneIssues: MILESTONE_ISSUES,
      unassignedIssues: 0,
      milestonesLoaded: true,
      milestonesLoading: false,
      milestonesAvailable: true,
    } as unknown as WorkbenchAppState;
  }

  test("paginates single disposition >200 rows and follows all-disposition pages up to the 1000-row cap with truncation notice", async () => {
    const pool: CollabIssue[] = [
      ...Array.from({ length: 450 }, (_, i) => ({
        id: `OPEN-${i}`,
        title: `Open issue ${i}`,
        severity: "medium",
        disposition: "open",
        milestoneId: null,
      })),
      ...Array.from({ length: 1200 }, (_, i) => ({
        id: `RES-${i}`,
        title: `Resolved issue ${i}`,
        severity: "low",
        disposition: "resolved",
        milestoneId: null,
      })),
    ];
    const calls: Array<{ disposition?: string; offset?: number; limit?: number }> = [];
    const fetchMock = async (params: { disposition?: string; offset?: number; limit?: number } = {}) => {
      calls.push(params);
      const matching = pool.filter((item) => !params.disposition || item.disposition === params.disposition);
      const offset = params.offset ?? 0;
      const limit = params.limit ?? 200;
      return {
        ok: true as const,
        available: true as const,
        items: matching.slice(offset, offset + limit),
        total: matching.length,
        providerIssues: [],
      };
    };

    const singleState = loaderState(filtersOf({ disposition: "open" }));
    const singleLoader = createCollabLoader({ state: singleState, getGateInput: () => gate, loadIssues: fetchMock });
    await singleLoader.ensureIssuesLoaded();
    expect(calls.filter((c) => c.disposition === "open").map((c) => c.offset)).toEqual([0, 200, 400]);
    expect(singleState.collabIssues).toHaveLength(450);
    expect(singleState.issuesTotal).toBe(450);
    expect(singleState.issuesTruncated).toBe(false);
    expect(singleState.issuesPartial).toBe(false);

    calls.length = 0;
    const allState = loaderState(filtersOf({ disposition: "all" }));
    const allLoader = createCollabLoader({ state: allState, getGateInput: () => gate, loadIssues: fetchMock });
    await allLoader.ensureIssuesLoaded();
    expect(calls.filter((c) => c.disposition === "open").map((c) => c.offset)).toEqual([0, 200, 400]);
    expect(calls.filter((c) => c.disposition === "resolved").map((c) => c.offset)).toEqual([0, 200, 400, 600, 800]);
    expect(allState.collabIssues).toHaveLength(1450);
    expect(allState.issuesTotal).toBe(1650);
    expect(allState.issuesTruncated).toBe(true);
    expect(allState.issuesAvailable).toBe(true);

    for (const locale of ["zh", "en"] as const) {
      const html = renderIssuesPanel({
        locale,
        items: allState.collabIssues,
        total: allState.issuesTotal,
        filters: allState.issueFilters,
        available: allState.issuesAvailable !== false,
        partial: allState.issuesPartial,
        truncated: allState.issuesTruncated,
      });
      expect(html).toContain('data-collab-warning="truncated"');
      expect(html).toContain(dictionaries[locale].issuesTruncatedNote);
      expect(html).not.toContain('data-collab-warning="partial"');
      expect(html).not.toContain('data-collab-state="unavailable"');
      expectReadOnlyMarkup(html);
    }
  });

  test("keeps successful rows with retry warning on partial/network failures and reserves unavailable for total/store failure", async () => {
    let failBranches = true;
    const pool = ISSUES.filter((item) => item.disposition !== "waived");
    const state = loaderState(filtersOf({ disposition: "all" }));
    const fetchMock = async (params: { disposition?: string } = {}) => {
      if (failBranches && params.disposition === "duplicate") throw new Error("socket reset");
      if (failBranches && params.disposition === "waived") return { ok: false as const, status: 503 };
      const matching = pool.filter((item) => !params.disposition || item.disposition === params.disposition);
      return { ok: true as const, available: true as const, items: matching, total: matching.length, providerIssues: [] };
    };
    const loader = createCollabLoader({ state, getGateInput: () => gate, loadIssues: fetchMock });
    await loader.ensureIssuesLoaded();

    expect(state.issuesAvailable).toBe(true);
    expect(state.issuesPartial).toBe(true);
    expect(state.collabIssues.map((i) => i.id).sort()).toEqual(pool.map((i) => i.id).sort());
    const partialHtml = renderIssuesPanel({
      locale: "en",
      items: state.collabIssues,
      total: state.issuesTotal,
      filters: state.issueFilters,
      available: state.issuesAvailable !== false,
      partial: state.issuesPartial,
    });
    expect(partialHtml).toContain('data-collab-warning="partial"');
    expect(partialHtml).toContain("data-retry-issues");
    expect(partialHtml).toContain("ISS-2");
    expect(partialHtml).not.toContain('data-collab-state="unavailable"');
    expectReadOnlyMarkup(partialHtml);

    failBranches = false;
    await loader.ensureIssuesLoaded(true);
    expect(state.issuesPartial).toBe(false);
    expect(state.issuesAvailable).toBe(true);

    const unavailableState = loaderState(filtersOf({ disposition: "all" }));
    const unavailableLoader = createCollabLoader({
      state: unavailableState,
      getGateInput: () => gate,
      loadIssues: async () => ({ ok: true as const, available: false as const, items: [], total: 0 as const }),
    });
    await unavailableLoader.ensureIssuesLoaded();
    expect(unavailableState.issuesAvailable).toBe(false);
    expect(unavailableState.issuesPartial).toBe(false);
    expect(unavailableState.collabIssues).toEqual([]);
  });

  test("milestone linked-issues jump resets query/severity/disposition and shows the full linked count", async () => {
    const prior = filtersOf({ disposition: "resolved", severity: "high", query: "no-such-issue-text", provider: "github" });
    const state = loaderState(prior);
    const fetchMock = async (params: { disposition?: string } = {}) => {
      const matching = ISSUES.filter((item) => !params.disposition || item.disposition === params.disposition);
      return { ok: true as const, available: true as const, items: matching, total: matching.length, providerIssues: [] };
    };
    const loader = createCollabLoader({ state, getGateInput: () => gate, loadIssues: fetchMock });
    await loader.ensureIssuesLoaded();
    expect(filterIssues(state.collabIssues, state.issueFilters).map((i) => i.id)).toEqual([]);

    state.issueFilters = issueFiltersForMilestone("m-1");
    expect(state.issueFilters).toEqual({
      disposition: "all",
      severity: "all",
      provider: "all",
      milestone: "m-1",
      query: "",
    });
    await loader.switchTab("issues");

    const visible = filterIssues(state.collabIssues, state.issueFilters);
    const linkedIds = linkedMilestoneIssues("m-1", MILESTONE_ISSUES).map((i) => i.id);
    expect(visible.map((i) => i.id).sort()).toEqual(linkedIds.slice().sort());
    expect(visible).toHaveLength(linkedIds.length);
    expect(state.issuesAvailable).toBe(true);
  });

  test("returning to a cached filter invalidates an in-flight request for another filter", async () => {
    const state = loaderState(filtersOf({ disposition: "open" }));
    const resolvedStarted = Promise.withResolvers<void>();
    const releaseResolved = Promise.withResolvers<unknown>();
    const fetchMock = async (params: { disposition?: string } = {}) => {
      const matching = ISSUES.filter((item) => !params.disposition || item.disposition === params.disposition);
      if (params.disposition === "resolved") {
        resolvedStarted.resolve();
        return await releaseResolved.promise;
      }
      return { ok: true as const, available: true as const, items: matching, total: matching.length, providerIssues: [] };
    };
    const loader = createCollabLoader({ state, getGateInput: () => gate, loadIssues: fetchMock });
    await loader.ensureIssuesLoaded();
    const openIds = ISSUES.filter((item) => item.disposition === "open").map((item) => item.id).sort();
    expect(state.collabIssues.map((item) => item.id).sort()).toEqual(openIds);

    state.issueFilters = filtersOf({ disposition: "resolved" });
    const pending = loader.ensureIssuesLoaded();
    await resolvedStarted.promise;
    state.issueFilters = filtersOf({ disposition: "open" });
    await loader.ensureIssuesLoaded();
    releaseResolved.resolve({
      ok: true as const,
      available: true as const,
      items: ISSUES.filter((item) => item.disposition === "resolved"),
      total: ISSUES.filter((item) => item.disposition === "resolved").length,
      providerIssues: [],
    });
    await pending;
    expect(state.issuesLoading).toBe(false);
    expect(state.collabIssues.map((item) => item.id).sort()).toEqual(openIds);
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
