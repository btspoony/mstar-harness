import type { ProviderOnlyIssue } from "../../engine/src/kernel/contracts";
import { loadIssues, loadMilestones, type LoadIssuesOutcome } from "./api";
import { ISSUE_DISPOSITION_OPTIONS } from "./issues-panel";
import {
  planCollabTabSwitch,
  resolveCollabTabAllowed,
  resolveNavigationTabs,
  type CollabGateInput,
  type NavTab,
} from "./state";
import type { CollabIssue, WorkbenchAppState } from "./types";

export type CollabLoaderDeps = {
  state: WorkbenchAppState;
  getGateInput: () => CollabGateInput;
  renderIssues?: () => void;
  renderMilestones?: () => void;
  loadIssues?: typeof loadIssues;
  loadMilestones?: typeof loadMilestones;
};

const ISSUE_PAGE_LIMIT = 200;
const ISSUE_MAX_PAGES = 5;

type CachedIssuePage = {
  items: CollabIssue[];
  providerIssues: ProviderOnlyIssue[];
  total: number;
  partial: boolean;
  truncated: boolean;
};

type BranchResult = {
  sawAvailable: boolean;
  complete: boolean;
  items: CollabIssue[];
  providerIssues: ProviderOnlyIssue[];
  total: number;
  truncated: boolean;
};

/** Owns OD-004-gated lazy loading for collaboration tabs; shared by app.ts and orchestration tests. */
export function createCollabLoader(deps: CollabLoaderDeps) {
  const { state } = deps;
  const fetchIssues = deps.loadIssues ?? loadIssues;
  const fetchMilestones = deps.loadMilestones ?? loadMilestones;
  const issuesPageCache = new Map<string, CachedIssuePage>();
  let issuesFetchSeq = 0;
  let loadingIssuesKey: string | null = null;

  function isAllowed(tab: "issues" | "milestones"): boolean {
    if (!state.apiMode) return false;
    const gate = deps.getGateInput();
    return (
      resolveCollabTabAllowed({ ...gate, tab }) &&
      resolveNavigationTabs(gate).includes(tab)
    );
  }

  function currentIssueServerParams(): {
    disposition?: string;
    severity?: string;
    limit: number;
  } {
    const filters = state.issueFilters;
    return {
      ...(filters.disposition !== "all" ? { disposition: filters.disposition } : {}),
      ...(filters.severity !== "all" ? { severity: filters.severity } : {}),
      limit: ISSUE_PAGE_LIMIT,
    };
  }

  async function loadDispositionBranch(params: {
    disposition: string;
    severity?: string;
    limit: number;
  }, signal?: AbortSignal): Promise<BranchResult> {
    const items: CollabIssue[] = [];
    const providerByKey = new Map<string, ProviderOnlyIssue>();
    let total = 0;
    let sawAvailable = false;

    for (let pageIndex = 0; pageIndex < ISSUE_MAX_PAGES; pageIndex++) {
      let result: LoadIssuesOutcome;
      try {
        if (signal?.aborted) {
          return { sawAvailable, complete: false, items, providerIssues: Array.from(providerByKey.values()), total: total || items.length, truncated: false };
        }
        result = await fetchIssues({ ...params, offset: items.length }, signal);
      } catch {
        return { sawAvailable, complete: false, items, providerIssues: Array.from(providerByKey.values()), total: total || items.length, truncated: false };
      }
      if (!result.ok) {
        return { sawAvailable, complete: false, items, providerIssues: Array.from(providerByKey.values()), total: total || items.length, truncated: false };
      }
      if (!result.available) {
        return { sawAvailable, complete: false, items, providerIssues: Array.from(providerByKey.values()), total: total || items.length, truncated: false };
      }

      sawAvailable = true;
      total = result.total;
      for (const item of result.items) items.push(item);
      for (const item of result.providerIssues) {
        providerByKey.set(`${item.identity.provider}:${item.identity.issueId}`, item);
      }
      if (result.items.length === 0 || items.length >= result.total) {
        return { sawAvailable: true, complete: true, items, providerIssues: Array.from(providerByKey.values()), total, truncated: false };
      }
    }

    return { sawAvailable: true, complete: true, items, providerIssues: Array.from(providerByKey.values()), total, truncated: items.length < total };
  }

  function applyIssuePageToState(page: CachedIssuePage, available: boolean, key: string): void {
    state.collabIssues = page.items;
    state.providerIssues = page.providerIssues;
    state.issuesTotal = page.total;
    state.issuesAvailable = available;
    state.issuesPartial = available && page.partial;
    state.issuesTruncated = available && page.truncated;
    state.issuesLoaded = true;
    state.issuesLoadedKey = key;
  }

  let issuesAbort: AbortController | null = null;

  async function ensureIssuesLoaded(force = false): Promise<void> {
    if (!isAllowed("issues")) return;
    const params = currentIssueServerParams();
    const key = JSON.stringify(params);
    if (!force) {
      const cached = issuesPageCache.get(key);
      if (cached && state.issuesLoadedKey !== key) {
        if (state.issuesLoading && loadingIssuesKey !== key) {
          issuesFetchSeq += 1;
          issuesAbort?.abort();
          issuesAbort = null;
          state.issuesLoading = false;
          loadingIssuesKey = null;
        }
        applyIssuePageToState(cached, true, key);
        if (state.navTab === "issues") deps.renderIssues?.();
        return;
      }
      if (state.issuesLoaded && state.issuesLoadedKey === key) {
        if (state.issuesLoading && loadingIssuesKey !== key) {
          issuesFetchSeq += 1;
          issuesAbort?.abort();
          issuesAbort = null;
          state.issuesLoading = false;
          loadingIssuesKey = null;
        }
        return;
      }
      if (state.issuesLoading && loadingIssuesKey === key) return;
    }

    const seq = ++issuesFetchSeq;
    issuesAbort?.abort();
    issuesAbort = new AbortController();
    const signal = issuesAbort.signal;
    state.issuesLoading = true;
    loadingIssuesKey = key;
    if (state.navTab === "issues") deps.renderIssues?.();

    const dispositions =
      params.disposition === undefined
        ? ISSUE_DISPOSITION_OPTIONS.filter((d) => d !== "all")
        : [params.disposition];
    const branches = await Promise.all(
      dispositions.map((disposition) => loadDispositionBranch({ ...params, disposition }, signal)),
    );
    const availableBranches = branches.filter((b) => b.sawAvailable);

    let page: CachedIssuePage | null = null;
    if (availableBranches.length > 0) {
      const byId = new Map<string, CollabIssue>();
      const providerByKey = new Map<string, ProviderOnlyIssue>();
      let total = 0;
      for (const branch of availableBranches) {
        total += branch.total;
        for (const item of branch.items) byId.set(item.id, item);
        for (const item of branch.providerIssues) {
          providerByKey.set(`${item.identity.provider}:${item.identity.issueId}`, item);
        }
      }
      page = {
        items: Array.from(byId.values()),
        providerIssues: Array.from(providerByKey.values()),
        total,
        partial: branches.some((b) => !b.complete),
        truncated: availableBranches.some((b) => b.truncated),
      };
    }

    if (seq !== issuesFetchSeq) return;
    issuesAbort = null;
    state.issuesLoading = false;
    if (loadingIssuesKey === key) loadingIssuesKey = null;

    if (page) {
      issuesPageCache.set(key, page);
      applyIssuePageToState(page, true, key);
    } else {
      state.collabIssues = [];
      state.providerIssues = [];
      state.issuesTotal = 0;
      state.issuesAvailable = false;
      state.issuesPartial = false;
      state.issuesTruncated = false;
      state.issuesLoaded = true;
      state.issuesLoadedKey = key;
    }
    if (state.navTab === "issues") deps.renderIssues?.();
  }

  async function ensureMilestonesLoaded(force = false): Promise<void> {
    if (!isAllowed("milestones")) return;
    if (!force && (state.milestonesLoaded || state.milestonesLoading)) return;
    state.milestonesLoading = true;
    if (state.navTab === "milestones") deps.renderMilestones?.();

    const result = await fetchMilestones();
    state.milestonesLoading = false;
    state.milestonesLoaded = true;
    if (result.ok && result.available) {
      state.milestonesAvailable = true;
      state.collabMilestones = result.milestones;
      state.milestoneIssues = result.issues;
      state.unassignedIssues = result.unassignedIssues;
    } else {
      state.milestonesAvailable = false;
      state.collabMilestones = [];
      state.milestoneIssues = [];
      state.unassignedIssues = 0;
    }
    if (state.navTab === "milestones") deps.renderMilestones?.();
  }

  async function ensureTabLoaded(tab: NavTab): Promise<void> {
    if (tab === "issues") await ensureIssuesLoaded();
    else if (tab === "milestones") await ensureMilestonesLoaded();
  }

  async function switchTab(tab: string, onRendered?: (next: NavTab) => void): Promise<NavTab> {
    const plan = planCollabTabSwitch({
      ...deps.getGateInput(),
      tab,
      issuesLoaded: state.issuesLoaded,
      milestonesLoaded: state.milestonesLoaded,
      issuesLoading: state.issuesLoading,
      milestonesLoading: state.milestonesLoading,
    });
    state.navTab = plan.tab;
    onRendered?.(plan.tab);
    await ensureTabLoaded(plan.tab);
    return plan.tab;
  }

  return { ensureIssuesLoaded, ensureMilestonesLoaded, ensureTabLoaded, switchTab };
}
