/**
 * Dashboard browser entry — bundled by `packages/cli/scripts/build-web.ts` into an offline
 * string served from `/assets/app.js`.
 *
 * This file is the **bootstrapping** layer and nothing else: it mounts one React
 * root, applies the two host contracts the shared package cannot decide for itself
 * (the colour scheme and the size container), and renders the shared shell. Route
 * resolution and the destination screens arrive in later tasks of this plan; the
 * entry deliberately carries no view code, so porting a screen never touches
 * bootstrapping.
 *
 * Two contracts are satisfied here rather than inside a component:
 *
 *  - `data-ms-theme` — the shared layer has no `"system"` arm (a host resolves
 *    "follow the OS" itself), so the dashboard states its scheme explicitly;
 *  - `ms-container` — every reflow rule in the shared package is
 *    `@container pane (…)`, so the named container has to exist on the wrapper.
 *
 * The stylesheets come from the bundle: importing the package pulls
 * `styles/tokens.css` and `styles/base.css`, and `Bun.build` emits them as the one
 * CSS asset the generator writes. There is no hand-maintained `style.css`.
 */
import { StrictMode, useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  DEFAULT_PROJECT_FEATURE,
  EmptyState,
  IssueDetail,
  Issues,
  IterationDetail,
  Iterations,
  LocaleProvider,
  MS_CONTAINER_CLASS,
  MS_PANE_HEAD_CLASS,
  MS_THEME_ATTRIBUTE,
  Nav,
  Notice,
  Overview,
  Pager,
  ProjectDetail,
  Projects,
  Runtime,
  WorkflowDetail,
  Workflows,
  DEFAULT_ITERATION_FILTERS,
  DEFAULT_WORKFLOW_FILTERS,
  parseIssueQuery,
  useCopy,
  type IterationFilters,
  type WorkflowFilters,
  type IssueQuery,
  type Locale,
} from "@mstar-harness/ui";

import "./shell.css";

import type { IssuePage } from "@mstar-harness/engine/kernel";

import { ABSENT_PROJECTION } from "./absent-projection";
import { browserStore, resolveLocale, resolveTheme, storeLocale, storeTheme, type Theme } from "./prefs";
import {
  iterationDetailCopy,
  iterationDetailOutcome,
  iterationsCopy,
  iterationsOutcome,
  readIterationDetail,
  readIterations,
  type IterationDetailOutcome,
} from "./iterations-data";
import {
  ISSUE_FILTER_OPTIONS,
  keepPreviousOnLoad,
  issueDetailCopy,
  issueDetailOutcome,
  issuesCopy,
  issuesOutcome,
  issuesPath,
  assignableOptions,
  readAssignableIssues,
  readIssueDetail,
  readIssues,
  startRead,
  type IssueDetailOutcome,
  type IssuesOutcome,
} from "./issues-data";
import { overviewCopy, overviewOutcome, readOverview, type OverviewOutcome } from "./overview-data";
import { issueFlowSeries, readIssueFlow } from "./issue-flow-data";
import type { IssueFlowSeries } from "@mstar-harness/ui";
import {
  createMilestoneDraftStore,
  milestoneDraftTargetKey,
  projectDetailCopy,
  projectIdentity,
  projectIdentityFor,
  projectOptions,
  projectsCopy,
  projectsOutcome,
  readProjectMilestones,
  readProjects,
  projectMilestonesOutcome,
  milestoneWriteIds,
  applyMilestoneFollowUp,
  milestoneWriteFollowUp,
  milestoneWriteStarted,
  writeMilestone,
  type AssignableIssuesRead,
  type MilestoneMutationRequest,
  type MilestonePageState,
  type MilestoneWriteSurface,
  type ProjectFeature,
  type ProjectMilestonesOutcome,
  type ProjectsOutcome,
} from "./projects-data";
import {
  readWorkflowDetail,
  readWorkflows,
  workflowDetailCatalogNotice,
  workflowDetailCopy,
  workflowDetailOutcome,
  workflowsCatalogNotice,
  workflowsCopy,
  workflowsOutcome,
  type WorkflowDetailOutcome,
} from "./workflows-data";
import {
  RUNTIME_PAGE_SIZE,
  readRuntime,
  runtimeCopy,
  runtimeOutcome,
  type RuntimeOutcome,
} from "./runtime-data";
import {
  detailReturnTarget,
  escapeTarget,
  initialAddress,
  parentAddress,
  parseRoute,
  routeFilters,
  routeHash,
  RUNTIME,
  type Address,
  type Route,
  type RuntimeBrowser,
} from "./route";
import {
  isNavDestination,
  navItemFor,
  navRoute,
  scopedIssuesTarget,
  shellChrome,
  skipToMain,
} from "./shell-chrome";

/**
 * Push a destination, or replace the current entry when only the filters changed.
 *
 * A route change pushes so Back steps through destinations; a filter change
 * replaces so Back does not step through keystrokes (the Preact dashboard's
 * behaviour, kept).
 */
function navigate(route: Route, query: string, mode: "push" | "replace"): void {
  const hash = routeHash(route, query);
  if (mode === "push") window.history.pushState(null, "", hash);
  else window.history.replaceState(null, "", hash);
  // `pushState`/`replaceState` do not fire `hashchange`; the listener below only
  // sees Back/Forward and hand-edited hashes.
  window.dispatchEvent(new HashChangeEvent("hashchange"));
}

/**
 * The aggregated read, once per mount of the Overview destination.
 *
 * The outcome is the host's, the model is the shared layer's: this hook never
 * unwraps a member or decides an absence — it fetches, hands the envelope over and
 * keeps the three outcomes apart.
 *
 * It runs where the page is: the shell used to make this read on EVERY navigation and
 * once more for "the first project", so opening Issues fetched a five-member aggregate
 * nobody displayed and the Overview's milestones were answered by a project the reader
 * never chose. The Overview is now its own destination's read, and no other page reads
 * it.
 */
function useOverview(): OverviewOutcome {
  const [outcome, setOutcome] = useState<OverviewOutcome>({ kind: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    void readOverview(fetch, controller.signal).then((result) => {
      if (current) setOutcome(overviewOutcome(result));
    });
    return () => {
      current = false;
      controller.abort();
    };
  }, []);
  return outcome;
}

/**
 * What the footer may state, established by the page it is under.
 *
 * The footer has two facts and one sentence: the store-wide open-issue count and the
 * revision the read was served at. Only the Overview's aggregate establishes both, and
 * only there can the two halves of that sentence come from one read — a filtered list or
 * one project's rows are a narrower authority, so a count beside their revision would
 * state two different scopes as one.
 */
type FooterFacts = { openIssues: number | null; revision: number | null };

/** The nothing-reported value: a page that established neither fact. */
const NO_FOOTER_FACTS: FooterFacts = { openIssues: null, revision: null };

/** A destination's report of the facts its own read established. */
type FooterReport = (addressKey: string, facts: FooterFacts) => void;

/**
 * Report this page's own facts for the footer.
 *
 * The report is keyed by the address that produced it, so a fact never survives onto a
 * page that did not read it: the next destination's key differs, and the footer shows
 * nothing until that page's own read answers.
 */
function useFooterFacts(addressKey: string, report: FooterReport, facts: FooterFacts): void {
  const { openIssues, revision } = facts;
  useEffect(() => {
    report(addressKey, { openIssues, revision });
  }, [addressKey, report, openIssues, revision]);
}

/** The project scope the address carries, or "" for all projects. */
function issueScope(address: Address): string {
  return address.route.name === "issues" ? parseIssueQuery(address.query).filters.project : "";
}

/** The landing page: the shared Overview behind its own aggregated read. */
function OverviewDestination(props: {
  query: string;
  addressKey: string;
  reportFacts: FooterReport;
  onOpenProject: (projectId: string) => void;
}) {
  const outcome = useOverview();
  const copy = useCopy();
  const residuals = outcome.kind === "ready" ? outcome.model.residuals : null;
  useFooterFacts(props.addressKey, props.reportFacts, {
    // The panel's own total, not a second read: the footer repeats what the page shows.
    openIssues: residuals !== null && residuals.kind === "populated" ? residuals.value.total : null,
    revision: outcome.kind === "ready" ? outcome.revision : null,
  });

  if (outcome.kind === "loading") return null;

  if (outcome.kind === "failed") {
    // A whole-read failure has nothing to render. One honest statement beats a page
    // whose every panel would be an absence arm for a read that never happened.
    return (
      <EmptyState
        arm="unavailable"
        labelWord={copy.state.unavailable.labelWord}
        heading={copy.overview.pageTitle}
        body={copy.state.unavailable.body}
        reason={outcome.message}
      />
    );
  }

  return (
    <Overview
      model={outcome.model}
      copy={overviewCopy(copy)}
      identity={{
        packageName: __MSTAR_PACKAGE__,
        version: __MSTAR_VERSION__,
        ...(document.documentElement.dataset.harnessDir === undefined ? {} : { harnessDir: document.documentElement.dataset.harnessDir }),
      }}
      onOpenProject={props.onOpenProject}
      onOpenIssues={(severity) => {
        // The residual row names a severity; the destination has to carry it, or the
        // link lands on the unfiltered list it was counted from.
        const filtered: IssueQuery = { ...DEFAULT_ISSUES, filters: { ...DEFAULT_ISSUES.filters, severity } };
        navigate({ name: "issues" }, issueQueryString(filtered), "push");
      }}
    />
  );
}

/** see packages/cli/web/main.tsx - The assign picker's own read: every open issue of one project, independent of the address bar and the list's page. `refreshToken` re-issues it after a write moves an issue's milestone or revision; `retry()` re-issues it after a failure. Three arms, never two: a rejected read is `failed` with the store's own reason, so the picker states the cause and offers the retry instead of spinning or vanishing. */
function useAssignableIssues(
  projectId: string | null,
  refreshToken: number,
): {
  read: { kind: "loading" } | { kind: "ready"; model: readonly IssuePage["items"][number][] } | { kind: "failed"; reason: string };
  retry: () => void;
} {
  const [read, setRead] = useState<
    { kind: "loading" } | { kind: "ready"; model: readonly IssuePage["items"][number][] } | { kind: "failed"; reason: string }
  >({ kind: "loading" });
  const [retryToken, setRetryToken] = useState(0);
  useEffect(() => {
    if (projectId === null) return;
    const controller = new AbortController();
    let current = true;
    setRead({ kind: "loading" });
    void readAssignableIssues(fetch, projectId, controller.signal).then((result) => {
      if (!current) return;
      setRead(
        result.status === "ready"
          ? { kind: "ready", model: result.envelope.data.items }
          : { kind: "failed", reason: result.message },
      );
    });
    return () => {
      current = false;
      controller.abort();
    };
  }, [projectId, refreshToken, retryToken]);
  return { read, retry: () => setRetryToken((token) => token + 1) };
}

function useIterationsRaw(): Parameters<typeof iterationsOutcome>[0] | null {
  const [raw, setRaw] = useState<Parameters<typeof iterationsOutcome>[0] | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    setRaw(null);
    void readIterations(fetch, controller.signal).then((result) => {
      if (current) setRaw(result);
    });
    return () => {
      current = false;
      controller.abort();
    };
  }, []);
  return raw;
}

function useIssues(query: IssueQuery, enabled = true, refreshToken = 0): IssuesOutcome {
  const [outcome, setOutcome] = useState<IssuesOutcome>({ kind: "loading" });
  const key = `${query.filters.disposition}|${query.filters.project}|${query.filters.kind}|${query.filters.severity}|${query.filters.q}|${query.offset}`;
  useEffect(() => {
    // A caller that already made this read passes its outcome in, and the hook then issues
    // nothing: a second identical request is free to disagree with the first.
    if (!enabled) return;
    const controller = new AbortController();
    let current = true;
    // Starting the next read keeps the painted rows: setting `loading` here unmounted
    // the list's search box between keystrokes, so focus died after every character.
    setOutcome(startRead);
    void readIssues(fetch, query, controller.signal).then((result) => {
      if (current) setOutcome((previous) => keepPreviousOnLoad(previous, issuesOutcome(result, query)));
    });
    return () => {
      current = false;
      controller.abort();
    };
    // see packages/cli/web/main.tsx - // The key is the request's identity: a new object with the same values must not
    // refetch on every render. `refreshToken` is the explicit re-issue a write asks
    // for (the store moved, so the painted rows are stale).
  }, [key, enabled, refreshToken]);
  return outcome;
}

/**
 * The Issues list at one scope.
 *
 * `scope` is a project id when a project detail renders it, and `null` for the
 * destination. It is applied to the request and to the query the screen reports,
 * so the project page owns exactly one authority over the scope.
 */
function IssueListScreen(props: {
  query: IssueQuery;
  projectIds: readonly string[];
  scope: string | null;
  onQueryChange: (query: IssueQuery) => void;
  onOpen?: (id: string) => void;
  /**
   * A read the caller already made. Supplying it keeps one read for two consumers — the
   * list's table and the caller's tab count — instead of two reads that can disagree.
   */
  outcome?: IssuesOutcome;
}) {
  const query = props.scope === null ? props.query : { ...props.query, filters: { ...props.query.filters, project: props.scope } };
  // The previous rows stay painted while the next read is in flight, so the search box
  // is never unmounted between keystrokes.
  const ownOutcome = useIssues(query, props.outcome === undefined);
  const outcome = props.outcome ?? ownOutcome;
  const copy = useCopy();
  // The prototype's issues screen carries the flow trend above its table, drawn from the
  // page's own series. It reads `/api/issue-flow` — the view that answers the series and
  // nothing else — instead of the whole aggregated page: one chart is not a reason to read
  // five members, and the aggregate's `issueFlow` was the store's, not a project tab's.
  const [trend, setTrend] = useState<IssueFlowSeries | null>(null);
  const scope = props.scope;
  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    setTrend(null);
    void readIssueFlow(fetch, scope, controller.signal).then((result) => {
      if (!current || result.status !== "ready") return;
      setTrend(issueFlowSeries(result.envelope));
    });
    return () => {
      current = false;
      controller.abort();
    };
  }, [scope]);
  if (outcome.kind === "loading") return null;
  if (outcome.kind === "failed") {
    return (
      <EmptyState
        arm="unavailable"
        labelWord={copy.state.unavailable.labelWord}
        heading={copy.issues.pageTitle}
        body={copy.state.unavailable.body}
        reason={outcome.message}
      />
    );
  }

  return (
    <Issues
      model={outcome.model}
      query={query}
      copy={issuesCopy(copy)}
      options={{ ...ISSUE_FILTER_OPTIONS, project: props.projectIds }}
      onQueryChange={props.onQueryChange}
      onOpen={props.onOpen}
      {...(trend === null ? {} : { trend, trendCopy: issuesTrendCopy(copy) })}
    />
  );
}

/**
 * The issues screen's trend panel strings.
 *
 * The chart's own words are the Overview's trend vocabulary: one series, one set of
 * names, wherever it is drawn. The dated-history table's five column labels are the
 * exception. The shared dictionary publishes no family for them — the Overview's own
 * table disclosure was dropped while the Issues screen kept its table — so each label
 * is taken from the section that already states that concept. That keeps the panel
 * translated in both locales instead of carrying English literals; an `issueFlow` label
 * family in `packages/ui/src/locale` would let all five read straight from it.
 */
function issuesTrendCopy(copy: ReturnType<typeof useCopy>) {
  return {
    heading: copy.overview.trendHeading,
    range: copy.overview.trendRange,
    chartTitle: copy.overview.trendChartTitle,
    captured: copy.overview.trendCaptured,
    retired: copy.overview.trendRetired,
    legend: copy.overview.trendLegend,
    tableSummary: copy.issues.trendTableSummary,
    table: {
      columns: {
        date: copy.issueDetail.historyColumns.recorded,
        captured: copy.overview.trendCaptured,
        retired: copy.overview.trendRetired,
        open: copy.projectDetail.milestones.countLabels.open,
        origin: copy.issueDetail.provenanceColumns.origin,
      },
    },
  };
}

function IssuesDestination(props: { address: Address; projectIds: readonly string[] }) {
  const query = routeFilters(props.address);
  return (
    <IssueListScreen
      query={query}
      projectIds={props.projectIds}
      scope={null}
      onQueryChange={(next) => {
        // A filter change replaces: Back should step through destinations, not
        // through every keystroke.
        navigate({ name: "issues" }, issueQueryString(next), "replace");
      }}
      onOpen={(id) => {
        // The filters travel with the reader: a detail that dropped them would send
        // them back to an unfiltered list.
        navigate({ name: "issue", id }, props.address.query, "push");
      }}
    />
  );
}

/** The query string for one query, through the shared pair's field order. */
function issueQueryString(query: IssueQuery): string {
  return issuesPath(query).split("?")[1] ?? "";
}

/** One issue, behind its own read. */
function IssueDetailDestination(props: { id: string }) {
  const copy = useCopy();
  const [outcome, setOutcome] = useState<IssueDetailOutcome>({ kind: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    setOutcome({ kind: "loading" });
    void readIssueDetail(fetch, props.id, controller.signal).then((result) => {
      if (current) setOutcome(issueDetailOutcome(result));
    });
    return () => {
      current = false;
      controller.abort();
    };
  }, [props.id]);

  if (outcome.kind === "loading") return null;
  if (outcome.kind === "failed") {
    return (
      <EmptyState
        arm="unavailable"
        labelWord={copy.state.unavailable.labelWord}
        heading={copy.issueDetail.identityHeading}
        body={copy.state.unavailable.body}
        reason={outcome.message}
      />
    );
  }

  return (
    <IssueDetail
      // `absent` has no envelope of its own: the record is not there, which is the
      // `absent` arm rather than an unreadable one. The projection passed alongside
      // is the list's honest "no generation" value only when a read failed, and a
      // 404 never carries one — so the screen is handed a null payload, which the
      // package-wide ruling reads as absent.
      read={
        outcome.kind === "absent"
          ? { data: null, projection: ABSENT_PROJECTION }
          : outcome.read
      }
      copy={issueDetailCopy(copy)}
      onBack={() => {
        const target = detailReturnTarget(parseRoute(window.location.hash));
        if (target !== null) navigate(target.route, target.query, "push");
      }}
    />
  );
}

/** The Workflows list, behind its own read. */
function WorkflowsDestination(props: { address: Address }) {
  const [raw, setRaw] = useState<Parameters<typeof workflowsOutcome>[0] | null>(null);
  const [filters, setFilters] = useState<WorkflowFilters>(DEFAULT_WORKFLOW_FILTERS);
  const copy = useCopy();
  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    void readWorkflows(fetch, controller.signal).then((result) => {
      if (current) setRaw(result);
    });
    return () => {
      current = false;
      controller.abort();
    };
  }, []);

  const outcome = workflowsOutcome(raw ?? { status: "loading" }, filters);
  if (outcome.kind === "loading") return null;
  if (outcome.kind === "failed") {
    return (
      <EmptyState
        arm="unavailable"
        labelWord={copy.state.unavailable.labelWord}
        heading={copy.workflows.pageTitle}
        body={copy.state.unavailable.body}
        reason={outcome.message}
      />
    );
  }

  const catalogNotice = workflowsCatalogNotice(outcome, copy);

  return (
    <>
      {catalogNotice === null ? null : <Notice lead={catalogNotice.lead} reason={catalogNotice.reason} />}
      <Workflows
        model={outcome.model}
        {...(raw !== null && raw.status === "ready" && raw.envelope.storeRevision !== null
          ? { storeRevision: raw.envelope.storeRevision }
          : {})}
        filters={filters}
        onFiltersChange={setFilters}
        copy={workflowsCopy(copy)}
        onOpen={(id) => {
          navigate({ name: "workflow", id }, props.address.query, "push");
        }}
      />
    </>
  );
}

/** One workflow, behind its own read. */
function WorkflowDetailDestination(props: { id: string }) {
  const [outcome, setOutcome] = useState<WorkflowDetailOutcome>({ kind: "loading" });
  const copy = useCopy();
  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    setOutcome({ kind: "loading" });
    void readWorkflowDetail(fetch, props.id, controller.signal).then((result) => {
      if (current) setOutcome(workflowDetailOutcome(result));
    });
    return () => {
      current = false;
      controller.abort();
    };
  }, [props.id]);

  if (outcome.kind === "loading") return null;
  if (outcome.kind === "failed") {
    return (
      <EmptyState
        arm="unavailable"
        labelWord={copy.state.unavailable.labelWord}
        heading={copy.workflowDetail.executionHeading}
        body={copy.state.unavailable.body}
        reason={outcome.message}
      />
    );
  }

  const catalogNotice = workflowDetailCatalogNotice(outcome, copy);

  return (
    <>
      {catalogNotice === null ? null : <Notice lead={catalogNotice.lead} reason={catalogNotice.reason} />}
      <WorkflowDetail
        model={outcome.model}
        copy={workflowDetailCopy(copy)}
        onBack={() => {
          const target = detailReturnTarget(parseRoute(window.location.hash));
          if (target !== null) navigate(target.route, target.query, "push");
        }}
      />
    </>
  );
}

/** The Iterations list, behind its own read. */
function IterationListScreen(props: { onOpen?: (id: string) => void }) {
  // The read is kept raw, so the model can be rebuilt from the data in hand. A filter
  // change must NOT re-fetch: it only re-derives the rows, which is what the screen
  // promises by keeping the filter state here.
  const raw = useIterationsRaw();
  const [filters, setFilters] = useState<IterationFilters>(DEFAULT_ITERATION_FILTERS);
  const copy = useCopy();

  // The model is derived at render time, so a filter change re-derives the rows from
  // the envelope already in hand instead of issuing a second read.
  const outcome = iterationsOutcome(raw ?? { status: "loading" }, filters);

  if (outcome.kind === "loading") return null;
  if (outcome.kind === "failed") {
    return (
      <EmptyState
        arm="unavailable"
        labelWord={copy.state.unavailable.labelWord}
        heading={copy.iterations.pageTitle}
        body={copy.state.unavailable.body}
        reason={outcome.message}
      />
    );
  }

  return (
    <Iterations
      model={outcome.model}
      copy={iterationsCopy(copy)}
      filters={filters}
      onFiltersChange={setFilters}
      {...(props.onOpen === undefined ? {} : { onOpen: props.onOpen })}
    />
  );
}

function IterationsDestination(props: { address: Address }) {
  return (
    <IterationListScreen
      onOpen={(id) => navigate({ name: "iteration", id }, props.address.query, "push")}
    />
  );
}

/**
 * The Runtime destination's own navigation: the graph, then its two list browsers.
 *
 * A destination set nested under Runtime is still a destination set, so it is the same
 * `Nav` the header mounts — same markup, same `aria-current`, same keyboard behaviour —
 * rather than a second widget that would have to re-earn both. The active entry is the
 * browser the address names, or the graph when it names none.
 */
function RuntimeNav(props: { browser: RuntimeBrowser | null }) {
  const copy = useCopy();
  return (
    <Nav
      items={[
        { id: "graph", label: copy.runtime.pageTitle },
        { id: "workflows", label: copy.shell.nav.workflows },
        { id: "iterations", label: copy.shell.nav.iterations },
      ]}
      activeId={props.browser ?? "graph"}
      label={copy.runtime.pageTitle}
      onSelect={(id) => {
        if (id === "workflows" || id === "iterations") navigate({ name: "runtime", browser: id }, "", "push");
        else navigate(RUNTIME, "", "push");
      }}
    />
  );
}

/**
 * The execution graph, behind its own page read.
 *
 * The offset is host state, so the screen takes the pager control and the host owns the
 * arithmetic. A page past the end is a truncated page disclosed from `total`, never an
 * idle graph — the shared model draws that distinction, this host only asks for the
 * window.
 */
function RuntimeDestination(props: { address: Address }) {
  const copy = useCopy();
  const [offset, setOffset] = useState(0);
  const [outcome, setOutcome] = useState<RuntimeOutcome>({ kind: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    setOutcome({ kind: "loading" });
    void readRuntime(fetch, offset, controller.signal).then((result) => {
      if (current) setOutcome(runtimeOutcome(result));
    });
    return () => {
      current = false;
      controller.abort();
    };
  }, [offset]);

  if (outcome.kind === "loading") return null;
  if (outcome.kind === "failed") {
    return (
      <EmptyState
        arm="unavailable"
        labelWord={copy.state.unavailable.labelWord}
        heading={copy.runtime.pageTitle}
        body={copy.state.unavailable.body}
        reason={outcome.message}
      />
    );
  }

  return (
    <Runtime
      model={outcome.model}
      copy={runtimeCopy(copy)}
      onOpenWorkflow={(id) => navigate({ name: "workflow", id }, props.address.query, "push")}
      pager={
        <Pager
          total={outcome.model.total}
          offset={offset}
          pageSize={RUNTIME_PAGE_SIZE}
          onOffsetChange={setOffset}
          previousLabel={copy.common.previous}
          nextLabel={copy.common.next}
          rangeLabel={copy.issues.range}
        />
      }
    />
  );
}

/** One iteration, behind its own read. */
function IterationDetailDestination(props: { id: string; address: Address }) {
  const [outcome, setOutcome] = useState<IterationDetailOutcome>({ kind: "loading" });
  const copy = useCopy();
  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    setOutcome({ kind: "loading" });
    void readIterationDetail(fetch, props.id, controller.signal).then((result) => {
      if (current) setOutcome(iterationDetailOutcome(result));
    });
    return () => {
      current = false;
      controller.abort();
    };
  }, [props.id]);

  if (outcome.kind === "loading") return null;
  if (outcome.kind === "failed") {
    return (
      <EmptyState
        arm="unavailable"
        labelWord={copy.state.unavailable.labelWord}
        heading={copy.iterationDetail.compassHeading}
        body={copy.state.unavailable.body}
        reason={outcome.message}
      />
    );
  }

  return (
    <IterationDetail
      model={outcome.model}
      copy={iterationDetailCopy(copy)}
      onBack={() => {
        const target = detailReturnTarget(parseRoute(window.location.hash));
        if (target !== null) navigate(target.route, target.query, "push");
      }}
      onOpenWorkflow={(id) => {
        navigate({ name: "workflow", id }, props.address.query, "push");
      }}
    />
  );
}

/**
 * The project list, read once for the whole shell.
 *
 * Obligation 2 of the shared package's README: a component cannot know how a host
 * enumerates projects, so the host supplies them. One read feeds both consumers —
 * the Issues filter bar's project vocabulary and the Projects destination — rather
 * than each fetching its own copy and disagreeing after one of them fails.
 */
function useProjects(): ProjectsOutcome {
  const [outcome, setOutcome] = useState<ProjectsOutcome>({ kind: "loading" });
  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    void readProjects(fetch, controller.signal).then((result) => {
      if (current) setOutcome(projectsOutcome(result));
    });
    return () => {
      current = false;
      controller.abort();
    };
  }, []);
  return outcome;
}

/** The Projects list. */
function ProjectsDestination(props: { outcome: ProjectsOutcome }) {
  const copy = useCopy();

  if (props.outcome.kind === "loading") return null;
  if (props.outcome.kind === "failed") {
    return (
      <EmptyState
        arm="unavailable"
        labelWord={copy.state.unavailable.labelWord}
        heading={copy.projects.pageTitle}
        body={copy.state.unavailable.body}
        reason={props.outcome.message}
      />
    );
  }

  return (
    <Projects
      model={props.outcome.model}
      copy={projectsCopy(copy)}
      onOpen={(projectId) => {
        // see packages/cli/web/main.tsx - // The default feature is the route model's: `#project/<id>` means the default.
        navigate({ name: "project", id: projectId, feature: DEFAULT_PROJECT_FEATURE }, "", "push");
      }}
    />
  );
}

/**
 * One project: the identity head, the milestone rollup as the default body, and
 * the two list features. `Issues` is the route's default and never "the first
 * feature with data".
 */
export function ProjectDetailDestination(props: { address: Address; feature: ProjectFeature; projectIds: readonly string[]; projects: ProjectsOutcome }) {
  const projectId = props.address.route.name === "project" ? props.address.route.id : "";
  const [outcome, setOutcome] = useState<ProjectMilestonesOutcome>({ kind: "loading" });
  /** see packages/cli/web/main.tsx - The forms' drafts live OUTSIDE the read's subtree (the overview read unmounts them on a re-read), so a typed name/effort survives an accepted write's re-read and a revision-conflict retry. */
  const [drafts] = useState(createMilestoneDraftStore);
  const [pageState, setPageState] = useState<MilestonePageState>({
    overviewReloadToken: 0,
    issuesRefreshToken: 0,
    writes: { busy: false, refusal: null, keepDraft: undefined },
    operationPending: false,
  });
  /** see packages/cli/web/main.tsx - One operation id per logical write, retained across a transport-ambiguous retry. */
  const [operationIds] = useState(milestoneWriteIds);
  // see packages/cli/web/main.tsx - // The scoped Issues list and the assignable read both follow an assignment: the
  // page state's `issuesRefreshToken` re-issues them (an assigned issue leaves the
  // offer set and its revision moves).
  /**
   * The list's read follows the address bar: a filter change navigates, the route
   * re-derives this query, and the rows read from it. A read frozen to the defaults
   * left every control inert while still painting its own value.
   */
  const query: IssueQuery = routeFilters(props.address);
  const scopedIssues: IssuesOutcome = useIssues(
    { ...query, filters: { ...query.filters, project: projectId } },
    projectId !== "",
    pageState.issuesRefreshToken,
  );
  /**
   * The project's size for the tab and head: the default `open` read over the whole
   * project, independent of the list's current filters.
   */
  const countIssues = useIssues(
    { ...DEFAULT_ISSUES, filters: { ...DEFAULT_ISSUES.filters, project: projectId } },
    projectId !== "",
  );
  const issuesCount = countIssues.kind === "ready" ? countIssues.model.total : undefined;
  const copy = useCopy();

  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    setOutcome({ kind: "loading" });
    void readProjectMilestones(fetch, projectId, controller.signal).then((result) => {
      if (!current) return;
      const next = projectMilestonesOutcome(result);
      setOutcome(next);
    });
    return () => {
      current = false;
      controller.abort();
    };
  }, [projectId, pageState.overviewReloadToken]);

  // see packages/cli/web/main.tsx - // The assign picker's options: the project's OPEN issues, read by its OWN query
  // (disposition only, every page) so the address bar's filters, search and page
  // window can never shrink the offer; the unassigned subset is the picker's rule.
  const assignable = useAssignableIssues(projectId === "" ? null : projectId, pageState.issuesRefreshToken);
  const assignableIssues: AssignableIssuesRead =
    assignable.read.kind === "ready"
      ? assignableOptions(assignable.read.model)
      : assignable.read.kind === "failed"
        ? { kind: "failed", reason: assignable.read.reason }
        : { kind: "loading" };

  /** see packages/cli/web/main.tsx - The milestone write channel: one write at a time, each carrying the store revision of the overview read that rendered the forms. A revision conflict re-reads (the read moved under the observation, so the re-armed channel gets the new revision and the operator's draft survives the re-mount); an input refusal wrote nothing and does not re-read. An ambiguous transport failure keeps its operation id and revision so a retry replays the engine's receipt. */
  const writes: MilestoneWriteSurface | undefined =
    outcome.kind !== "ready" || outcome.storeRevision === null
      ? undefined
      : {
          busy: pageState.writes.busy,
          refusal: pageState.writes.refusal,
          keepDraft: pageState.writes.keepDraft,
          create: (input) => runMilestoneWrite({ verb: "create", projectId, input }),
          update: (milestoneId, patch) => runMilestoneWrite({ verb: "update", projectId, milestoneId, patch }),
          assign: (issueId, issueRevision, milestoneId) =>
            runMilestoneWrite({ verb: "assign", projectId, issueId, milestoneId, issueRevision }),
          remove: (milestoneId) => runMilestoneWrite({ verb: "remove", projectId, milestoneId }),
        };

  function runMilestoneWrite(request: MilestoneMutationRequest): void {
    if (outcome.kind !== "ready" || outcome.storeRevision === null || pageState.writes.busy) return;
    const revision = outcome.storeRevision;
    setPageState(milestoneWriteStarted);
    const retained = operationIds.for(JSON.stringify(request), { expectedStoreRevision: revision });
    void writeMilestone(fetch, {
      ...request,
      operationId: retained.operationId,
      expectedStoreRevision: retained.request.expectedStoreRevision,
    }).then((result) => {
      // see packages/cli/web/main.tsx - // The whole policy lives in one asserted function: accepted → re-read and clear
      // the draft; conflict → re-read and KEEP it; input refusal → neither; ambiguous
      // transport failure → retain the operation for a replay.
      const followUp = milestoneWriteFollowUp(request, result);
      if (!followUp.retainOperation) operationIds.settled();
      // see docs/specs/architecture/overview.md - the draft is cleared HERE: the accepted write's
      // re-read unmounts the forms in the same batched render the verdict arrives in.
      if (result.status === "ok") drafts.clear(milestoneDraftTargetKey(projectId, draftTargetOf(request)));
      // see packages/cli/web/projects-data.ts - one pure transition owns the whole verdict.
      setPageState((current) => applyMilestoneFollowUp(current, followUp));
    });
  }

  /** see packages/ui/src/screens/ProjectDetail.tsx - the draft entry one write targets. */
  function draftTargetOf(request: MilestoneMutationRequest): string {
    return request.verb === "create" ? "create" : request.verb === "assign" ? "assign" : request.milestoneId;
  }

  // see packages/ui/src/view-model/projects.ts - the head's identity comes from the projects list.
  const identity = (() => {
    if (props.projects.kind === "ready" && props.projects.model.rows.kind === "populated") {
      const row = props.projects.model.rows.value.find((candidate) => candidate.projectId === projectId);
      if (row !== undefined) return projectIdentity(row);
    }
    return projectIdentityFor(projectId);
  })();

  if (outcome.kind === "loading") return null;
  if (outcome.kind === "failed") {
    return (
      <EmptyState
        arm="unavailable"
        labelWord={copy.state.unavailable.labelWord}
        heading={copy.projects.pageTitle}
        body={copy.state.unavailable.body}
        reason={outcome.message}
      />
    );
  }

  return (
    <ProjectDetail
      identity={identity}
      feature={props.feature}
      onFeatureChange={(feature) => {
        navigate({ name: "project", id: projectId, feature }, "", "push");
      }}
      milestones={outcome.milestones}
      issues={
        <IssueListScreen
          // The route carries the feature's own filter state; the table reads it, not
          // the default query those controls started from.
          query={query}
          projectIds={props.projectIds}
          scope={projectId}
          onQueryChange={(next) => {
            const target = scopedIssuesTarget(projectId, next);
            // `replace`: a filter change must not become a Back step per keystroke.
            navigate(target.route, target.query, "replace");
          }}
          outcome={scopedIssues}
          onOpen={(id) => {
            // The project is the only trace of the page this record was opened from:
            // without it the breadcrumb and Escape landed on the store-wide list.
            const params = new URLSearchParams(props.address.query);
            params.set("project", projectId);
            navigate({ name: "issue", id }, params.toString(), "push");
          }}
        />
      }
      {...(issuesCount === undefined ? {} : { issuesCount })}
      {...(writes === undefined ? {} : { writes })}
      assignableIssues={assignableIssues}
      onRetryAssignable={assignable.retry}
      drafts={drafts}
      copy={projectDetailCopy(copy)}
      onBack={() => {
        // The breadcrumb and Escape are one move from two places: a hardcoded
        // `projects` target here disagreed with `parentOf` there, so a non-default
        // feature left the project on one control and stayed in it on the other.
        const parent = parentAddress(props.address);
        if (parent !== null) navigate(parent.route, parent.query, "push");
      }}
      onClearScope={() => {
        // Clearing the scope is leaving the project, not merely dropping a filter.
        navigate({ name: "issues" }, "", "push");
      }}
    />
  );
}

/** The neutral query a project's Issues feature opens with. */
const DEFAULT_ISSUES: IssueQuery = {
  filters: { disposition: "open", project: "", kind: "", severity: "", q: "" },
  offset: 0,
};

/**
 * The one destination the address names.
 *
 * One component per route, mounted only for that route: a destination that is not here
 * does not run its read, which is what makes the shell's traffic demand-driven rather
 * than one fetch fan-out per navigation.
 */
function Destination(props: {
  address: Address;
  addressKey: string;
  reportFacts: FooterReport;
  projectIds: readonly string[];
  projects: ProjectsOutcome;
}) {
  const route = props.address.route;

  switch (route.name) {
    case "overview":
      return (
        <OverviewDestination
          query={props.address.query}
          addressKey={props.addressKey}
          reportFacts={props.reportFacts}
          onOpenProject={(projectId) =>
            navigate({ name: "project", id: projectId, feature: DEFAULT_PROJECT_FEATURE }, "", "push")
          }
        />
      );
    case "issues":
      return <IssuesDestination address={props.address} projectIds={props.projectIds} />;
    case "projects":
      return <ProjectsDestination outcome={props.projects} />;
    case "runtime":
      return (
        <>
          {/* The nested browsers are addressable and share Runtime's navigation entry:
              the graph is the destination, the two lists are its drilldowns. */}
          <RuntimeNav browser={route.browser} />
          {route.browser === "workflows" ? (
            <WorkflowsDestination address={props.address} />
          ) : route.browser === "iterations" ? (
            <IterationsDestination address={props.address} />
          ) : (
            <RuntimeDestination address={props.address} />
          )}
        </>
      );
    case "project":
      return (
        <ProjectDetailDestination
          address={props.address}
          feature={route.feature}
          projectIds={props.projectIds}
          projects={props.projects}
        />
      );
    case "issue":
      return <IssueDetailDestination id={route.id} />;
    case "workflow":
      return <WorkflowDetailDestination id={route.id} />;
    case "iteration":
      return <IterationDetailDestination id={route.id} address={props.address} />;
  }
}

/** The shell: skip link, header with the shared navigation, the main region, footer. */
function Shell(props: {
  locale: Locale;
  theme: Theme;
  /** Whether the two choices will survive this visit. */
  persisted: boolean;
  onThemeChange: (theme: Theme) => void;
  onLocaleChange: (locale: Locale) => void;
}) {
  const [address, setAddress] = useState<Address>(() =>
    initialAddress(window.location.hash, window.location.search),
  );
  const copy = useCopy();
  /**
   * The project vocabulary the header's scope control and the Issues filter bar need.
   *
   * One read for two consumers, and the same read the Projects destination displays, so
   * the three cannot disagree about which projects exist. It is the ONLY read the shell
   * makes on its own: it depends on nothing the reader navigates to, so it does not repeat.
   */
  const projects = useProjects();
  /**
   * The project ids two consumers ask for: the header's scope control here, and the
   * Issues filter vocabulary below. One derivation from the single project read, so a
   * destination and the chrome it sits under cannot disagree about which projects exist.
   */
  const projectIds = projects.kind === "ready" ? projectOptions(projects.model) : [];
  const addressKey = routeHash(address.route);
  // see packages/cli/web/main.tsx - The footer states the facts of the page it is under: each destination reports what its own read established, and the report is keyed by the address that produced it, so a fact never survives onto a page that did not read it.
  const [footerFacts, setFooterFacts] = useState<{ addressKey: string; facts: FooterFacts }>({
    addressKey: "",
    facts: NO_FOOTER_FACTS,
  });
  const reportFacts = useCallback<FooterReport>((key, facts) => {
    setFooterFacts((current) =>
      current.addressKey === key &&
      current.facts.openIssues === facts.openIssues &&
      current.facts.revision === facts.revision
        ? current
        : { addressKey: key, facts },
    );
  }, []);
  const facts = footerFacts.addressKey === addressKey ? footerFacts.facts : NO_FOOTER_FACTS;

  useEffect(() => {
    const onHashChange = (): void => {
      setAddress(parseRoute(window.location.hash));
      window.scrollTo({ top: 0 });
    };
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  /**
   * Escape goes to the parent destination with the query preserved: a reader who
   * filtered a list and opened a record returns to the same filtered list, not to
   * an unfiltered one. At the landing destination there is no parent and the key
   * does nothing, which is the honest answer rather than a no-op that looks like
   * a bug.
   */
  const onKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.key !== "Escape") return;
      // Only a detail has somewhere to go; in a list's search box the reader wants
      // the input cleared, not the page changed under them.
      const target = escapeTarget(address);
      if (target === null) return;
      event.preventDefault();
      navigate(target.route, target.query, "push");
    },
    [address],
  );

  // A list destination is active when the route is that list or one of its
  // details; the landing destination highlights nothing.
  const activeId = navItemFor(address.route);
  const chrome = shellChrome(copy);
  const mainRef = useRef<HTMLElement | null>(null);

  return (
    <div className="app-shell" onKeyDown={onKeyDown}>
      {/* The hash is the routing channel, so this must move focus rather than
          navigate: `#main` would resolve to Overview, scroll to top and discard the
          reader's filters. */}
      <a
        className="skip-link"
        href="#main"
        onClick={(event) => skipToMain(event, () => mainRef.current)}
      >
        {chrome.skipLink}
      </a>
      <header className={`app-header ${MS_PANE_HEAD_CLASS}`}>
        {/* The prototype's brand block: a star, the name, and the version. `app-title`
            was the whole of it here — no mark, no version. */}
        <div className="brand">
          <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true">
            <path
              fill="currentColor"
              d="M8 0l1.9 6.1L16 8l-6.1 1.9L8 16 6.1 9.9 0 8l6.1-1.9z"
            />
          </svg>
          <span className="brand-name">Morning Star</span>
          <span className="brand-ver">v{__MSTAR_VERSION__}</span>
        </div>
        <Nav
          items={chrome.navItems}
          activeId={activeId}
          onSelect={(id) => {
            // A destination change is a push: Back returns to where the reader was.
            // `Nav` is shared with the dsh host and hands back a plain string; an id
            // outside this host's table has no route here.
            if (isNavDestination(id)) navigate(navRoute(id), "", "push");
          }}
          label={copy.shell.nav.primary}
        />
        <div className="app-controls">
          {/* The prototype puts the project scope in the header, left of the language
              group (`design-v1.html:800-807`). It filters the issue list, the only
              destination whose address carries a project. */}
          <select
            className="ctl"
            aria-label={copy.shell.scope.label}
            value={address.route.name === "issues" ? issueScope(address) : ""}
            onChange={(event) => {
              const project = event.target.value;
              navigate({ name: "issues" }, project === "" ? "" : `project=${encodeURIComponent(project)}`, "push");
            }}
          >
            <option value="">{copy.shell.scope.all}</option>
            {projectIds.map((id) => (
              <option key={id} value={id}>
                {id}
              </option>
            ))}
          </select>
          {/* The prototype's treatment (`design-v1.html:179-196`): a segmented
              language group and a theme button carrying a shape per scheme — not
              two native selects. Both are real buttons, so both are reachable by
              keyboard and neither states its value by colour alone. */}
          <SegmentedControl
            label={copy.shell.language.label}
            value={props.locale}
            options={[
              { value: "en", label: copy.shell.language.en },
              { value: "zh", label: copy.shell.language.zh },
            ]}
            onChange={(value) => props.onLocaleChange(value === "zh" ? "zh" : "en")}
          />
          <ThemeButton
            label={copy.shell.theme.label}
            theme={props.theme}
            onChange={props.onThemeChange}
          />
          {props.persisted ? null : <p className="app-controls-note">{copy.shell.store.sessionOnly}</p>}
        </div>
      </header>
      {/* One destination per address: the mounted component is the only thing that reads,
          so navigating never fetches a page the reader is not looking at. */}
      {/* `tabIndex={-1}` makes the landmark a focus target; without it the skip
          link's focus() call is a no-op and the affordance silently does nothing. */}
      <main
        id="main"
        className="app-main"
        tabIndex={-1}
        ref={mainRef}
        data-ms-route={addressKey}
      >
        <Destination
          address={address}
          addressKey={addressKey}
          reportFacts={reportFacts}
          projectIds={projectIds}
          projects={projects}
        />
      </main>
      <footer className="app-footer">
        {/* Two segments, as the prototype has them: the count and the revision on the
            left, the read-only note on the right. Both left-hand facts are the displayed
            page's own read — no request exists to fill this line. */}
        <span>
          {facts.openIssues === null ? null : `${chrome.openIssueCount(facts.openIssues)} · `}
          <span data-ms-store-revision={facts.revision === null ? undefined : facts.revision}>
            {facts.revision === null ? null : chrome.storeRevision(facts.revision)}
          </span>
        </span>
        <span>{chrome.footer}</span>
      </footer>
    </div>
  );
}

/**
 * The two choices the reader owns, and the element that renders them.
 *
 * They are host controls, not shared components: which schemes exist and how a
 * choice is remembered are the host's business, while the shared package owns how a
 * scheme *looks* (its `[data-ms-theme="dark"]` token block) and what a language
 * *says* (its dictionary).
 */
function Boot() {
  // Resolved once: a browser that blocks storage gets a session-only one, and that
  // fact is disclosed rather than hidden — a reader who believes their choice was
  // remembered and finds it gone next visit has been misled by silence.
  const [{ store, persisted }] = useState(browserStore);
  const [theme, setTheme] = useState<Theme>(() => resolveTheme(store));
  const [locale, setLocale] = useState<Locale>(() => resolveLocale(store));

  useEffect(() => {
    // The attribute is the only channel: the shared package selects its dark tokens
    // through `[data-ms-theme="dark"]`, and a media query over product colours would
    // be a second mechanism that can disagree with this one.
    // Two places on purpose: `#app` is the product wrapper, and `:root` is where the
    // base sheet's `body` rules read the scheme. Setting only the wrapper left the page
    // canvas and inherited text light in a dark UI.
    document.getElementById("app")?.setAttribute(MS_THEME_ATTRIBUTE, theme);
    document.documentElement.setAttribute(MS_THEME_ATTRIBUTE, theme);
    // `color-scheme` is what makes native controls (the two selects) and the initial
    // canvas follow the theme; pinned to `light` they stayed light in a dark page.
    document.documentElement.style.colorScheme = theme;
    storeTheme(store, theme);
  }, [store, theme]);

  useEffect(() => {
    storeLocale(store, locale);
    // The document's language follows the switch. Rendered copy is only half of what
    // declares a language: assistive technology reads `<html lang>` for pronunciation
    // and translation tools read it for what to offer, so leaving it at the shell's
    // initial value tells both of them the wrong thing after a switch.
    document.documentElement.lang = locale;
  }, [store, locale]);

  return (
    <StrictMode>
      <LocaleProvider locale={locale}>
        <Shell
          locale={locale}
          theme={theme}
          persisted={persisted}
          onThemeChange={setTheme}
          onLocaleChange={setLocale}
        />
      </LocaleProvider>
    </StrictMode>
  );
}

/**
 * One choice among a few, as a segmented group: the prototype's `.seg`
 * (`design-v1.html:183-189`).
 *
 * The pressed button carries `aria-pressed`, so the choice is announced as state
 * and does not depend on the fill colour. The group is labelled from the
 * dictionary; each button's own text is its label, so nothing here is icon-only.
 */
function SegmentedControl(props: {
  label: string;
  value: string;
  options: readonly { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="app-seg" role="group" aria-label={props.label} data-ms-control="language">
      {props.options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={option.value === props.value}
          onClick={() => props.onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/**
 * The scheme switch, as the prototype's icon button (`design-v1.html:191-196`).
 *
 * The two icons are different SHAPES (a sun and a moon), and both are hidden from
 * assistive technology: the accessible name is the dictionary's label, and the
 * pressed state is announced. So the control reads the same in forced colors and
 * to a screen reader, and the icon is never the only channel.
 */
function ThemeButton(props: {
  label: string;
  theme: Theme;
  onChange: (theme: Theme) => void;
}) {
  const dark = props.theme === "dark";
  return (
    <button
      type="button"
      className="app-icon-btn"
      aria-label={props.label}
      aria-pressed={dark}
      data-ms-control="theme"
      onClick={() => props.onChange(dark ? "light" : "dark")}
    >
      <svg className="app-icon-sun" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3">
        <circle cx="8" cy="8" r="3.1" />
        <path d="M8 1v2M8 13v2M1 8h2M13 8h2M3.1 3.1l1.4 1.4M11.5 11.5l1.4 1.4M12.9 3.1l-1.4 1.4M4.5 11.5l-1.4 1.4" />
      </svg>
      <svg className="app-icon-moon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.3">
        <path d="M13.2 9.6A5.6 5.6 0 016.4 2.8a5.6 5.6 0 106.8 6.8z" />
      </svg>
    </button>
  );
}

/** see packages/cli/web/main.tsx - The wrapper the shell renders into, with both host contracts applied. Guarded on `document`: the module is imported by the page-render test (which has no DOM) as well as by the browser bundle. A missing document is not an error — there is simply nothing to mount. */
function mount(): void {
  if (typeof document === "undefined") return;
  const rootElement = document.getElementById("app");
  if (rootElement === null) return;
  rootElement.classList.add(MS_CONTAINER_CLASS);
  createRoot(rootElement).render(<Boot />);
}

mount();
