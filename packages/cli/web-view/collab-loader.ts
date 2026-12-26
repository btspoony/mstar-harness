import type { ProviderOnlyIssue } from "../../engine/src/kernel/contracts";
import { loadIssues, loadMilestones } from "./api";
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

type CachedIssuePage = {
  items: CollabIssue[];
  providerIssues: ProviderOnlyIssue[];
  total: number;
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
      limit: 200,
    };
  }

  function applyIssuePageToState(page: CachedIssuePage, available: boolean, key: string): void {
    state.collabIssues = page.items;
    state.providerIssues = page.providerIssues;
    state.issuesTotal = page.total;
    state.issuesAvailable = available;
    state.issuesLoaded = true;
    state.issuesLoadedKey = key;
  }

  async function ensureIssuesLoaded(force = false): Promise<void> {
    if (!isAllowed("issues")) return;
    const params = currentIssueServerParams();
    const key = JSON.stringify(params);
    if (!force) {
      const cached = issuesPageCache.get(key);
      if (cached && state.issuesLoadedKey !== key) {
        applyIssuePageToState(cached, true, key);
        if (state.navTab === "issues") deps.renderIssues?.();
        return;
      }
      if (state.issuesLoaded && state.issuesLoadedKey === key) return;
      if (state.issuesLoading && loadingIssuesKey === key) return;
    }

    const seq = ++issuesFetchSeq;
    state.issuesLoading = true;
    loadingIssuesKey = key;
    if (state.navTab === "issues") deps.renderIssues?.();

    let page: CachedIssuePage | null = null;
    if (params.disposition === undefined) {
      const results = await Promise.all(
        ISSUE_DISPOSITION_OPTIONS.filter((d) => d !== "all").map((disposition) =>
          fetchIssues({ ...params, disposition }),
        ),
      );
      if (results.every((r) => r.ok && r.available)) {
        const byId = new Map<string, CollabIssue>();
        const providerByKey = new Map<string, ProviderOnlyIssue>();
        let total = 0;
        for (const r of results) {
          if (!r.ok || !r.available) continue;
          total += r.total;
          for (const item of r.items) byId.set(item.id, item);
          for (const item of r.providerIssues) {
            providerByKey.set(`${item.identity.provider}:${item.identity.issueId}`, item);
          }
        }
        page = {
          items: Array.from(byId.values()),
          providerIssues: Array.from(providerByKey.values()),
          total,
        };
      }
    } else {
      const result = await fetchIssues(params);
      if (result.ok && result.available) {
        page = { items: result.items, providerIssues: result.providerIssues, total: result.total };
      }
    }

    if (seq !== issuesFetchSeq) return;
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
