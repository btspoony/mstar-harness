import { esc } from "./dom";
import { dictionaries, type Locale } from "./locale";
import type { IssueFilters } from "./state";
import type { CollabIssue, CollabIssueDetail, CollabMilestone } from "./types";

export const ISSUE_DISPOSITION_OPTIONS = [
  "all",
  "open",
  "resolved",
  "waived",
  "duplicate",
  "superseded",
  "obsolete",
] as const;

export const ISSUE_SEVERITY_OPTIONS = [
  "all",
  "critical",
  "high",
  "medium",
  "low",
  "nit",
] as const;

export type IssuesPanelOptions = {
  locale: Locale;
  items: readonly CollabIssue[];
  total: number;
  filters: IssueFilters;
  expandedIssueId?: string | null;
  details?: Readonly<Record<string, CollabIssueDetail>>;
  detailLoadingId?: string | null;
  detailFailedIds?: ReadonlySet<string>;
  available?: boolean;
  loading?: boolean;
  milestones?: readonly CollabMilestone[];
};

export function issueProvider(issue: Pick<CollabIssue, "provider">): string {
  return issue.provider?.trim() || "local";
}

/** Consistent local filter over loaded issues; disposition/severity also narrow the server fetch. */
export function filterIssues<T extends CollabIssue>(
  items: readonly T[],
  filters: IssueFilters,
): T[] {
  const q = filters.query.trim().toLowerCase();
  return items.filter((item) => {
    if (filters.disposition !== "all" && item.disposition !== filters.disposition) return false;
    if (filters.severity !== "all" && item.severity !== filters.severity) return false;
    if (filters.provider !== "all" && issueProvider(item) !== filters.provider) return false;
    if (filters.milestone !== "all" && (item.milestoneId ?? "") !== filters.milestone) return false;
    if (!q) return true;
    return [item.id, item.title, item.kind ?? "", item.issueRef ?? "", item.impact ?? "", item.acceptance ?? ""]
      .some((field) => field.toLowerCase().includes(q));
  });
}

function quoteCliArg(value: string): string {
  if (/^[A-Za-z0-9._:/-]+$/.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function buildIssueListCommand(filters: Partial<IssueFilters> = {}): string {
  const parts = ["mstar", "issue", "list"];
  if (filters.disposition && filters.disposition !== "all") {
    parts.push("--disposition", filters.disposition);
  }
  if (filters.severity && filters.severity !== "all") {
    parts.push("--severity", filters.severity);
  }
  const query = filters.query?.trim();
  if (query) parts.push("--query", query);
  return parts.map(quoteCliArg).join(" ");
}

export function buildIssueShowCommand(id: string): string {
  return `mstar issue show --id ${quoteCliArg(id)}`;
}

function renderOptions(values: readonly string[], current: string, allLabel: string): string {
  return values
    .map(
      (value) =>
        `<option value="${esc(value)}"${value === current ? " selected" : ""}>${esc(value === "all" ? allLabel : value)}</option>`,
    )
    .join("");
}

function renderCliRow(command: string, copyLabel: string): string {
  return `<div class="collab-cli-row"><code>${esc(command)}</code><button type="button" class="btn btn-sm" data-copy-cmd="${esc(command)}">${esc(copyLabel)}</button></div>`;
}

export function renderIssuesPanel(options: IssuesPanelOptions): string {
  const dict = dictionaries[options.locale];
  const details = options.details ?? {};
  const filtered = filterIssues(options.items, options.filters);

  const providerSet = new Set<string>();
  for (const item of options.items) providerSet.add(issueProvider(item));
  for (const detail of Object.values(details)) providerSet.add(issueProvider(detail));
  if (options.filters.provider !== "all") providerSet.add(options.filters.provider);
  const providerValues = ["all", ...Array.from(providerSet).sort()];

  const milestoneMap = new Map<string, string>();
  for (const ms of options.milestones ?? []) milestoneMap.set(ms.milestoneId, ms.name);
  for (const item of options.items) {
    if (item.milestoneId && !milestoneMap.has(item.milestoneId)) milestoneMap.set(item.milestoneId, item.milestoneId);
  }
  if (options.filters.milestone !== "all" && !milestoneMap.has(options.filters.milestone)) {
    milestoneMap.set(options.filters.milestone, options.filters.milestone);
  }

  const milestoneOptions = [
    `<option value="all"${options.filters.milestone === "all" ? " selected" : ""}>${esc(dict.allFilter)}</option>`,
    ...Array.from(milestoneMap.entries())
      .sort((a, b) => a[1].localeCompare(b[1]))
      .map(
        ([id, name]) =>
          `<option value="${esc(id)}"${options.filters.milestone === id ? " selected" : ""}>${esc(name)}</option>`,
      ),
  ].join("");

  const listCmd = buildIssueListCommand(options.filters);
  const countText = dict.issuesMatchCount
    .replace("{count}", String(filtered.length))
    .replace("{total}", String(options.total));

  const filterBar = `<div class="collab-box collab-filters">
    <label class="collab-filter"><span>${esc(dict.fDisposition)}</span><select class="collab-select" data-issue-filter="disposition">${renderOptions(ISSUE_DISPOSITION_OPTIONS, options.filters.disposition, dict.allFilter)}</select></label>
    <label class="collab-filter"><span>${esc(dict.fSeverity)}</span><select class="collab-select" data-issue-filter="severity">${renderOptions(ISSUE_SEVERITY_OPTIONS, options.filters.severity, dict.allFilter)}</select></label>
    <label class="collab-filter"><span>${esc(dict.fProvider)}</span><select class="collab-select" data-issue-filter="provider">${renderOptions(providerValues, options.filters.provider, dict.allFilter)}</select></label>
    <label class="collab-filter"><span>${esc(dict.fMilestone)}</span><select class="collab-select" data-issue-filter="milestone">${milestoneOptions}</select></label>
    <label class="collab-filter collab-filter-query"><span>${esc(dict.fQuery)}</span><input type="search" class="collab-input" data-issue-filter="query" value="${esc(options.filters.query)}" placeholder="${esc(dict.queryPlaceholder)}" aria-label="${esc(dict.fQuery)}" /></label>
  </div>
  <div class="collab-meta-row">
    <span class="collab-muted num">${esc(countText)}</span>
    <button type="button" class="btn btn-sm" data-reset-issue-filters="1">${esc(dict.resetFilters)}</button>
  </div>
  <div class="collab-box collab-list-cli"><span class="collab-muted">${esc(dict.issueListCliLabel)}</span>${renderCliRow(listCmd, dict.copyCommand)}</div>`;

  let body = "";
  if (options.loading && options.items.length === 0) {
    body = `<div class="collab-box collab-muted" data-collab-state="loading" role="status">${esc(dict.loadingIssues)}</div>`;
  } else if (options.available === false) {
    body = `<div class="collab-box" data-collab-state="unavailable" role="status">
      <div class="collab-state-title">${esc(dict.issuesUnavailableTitle)}</div>
      <p class="collab-muted">${esc(dict.issuesUnavailableBody)}</p>
      <button type="button" class="btn btn-sm" data-retry-issues="1">${esc(dict.retryLoad)}</button>
    </div>`;
  } else if (filtered.length === 0) {
    body = `<div class="collab-box collab-muted" data-collab-state="empty">${esc(dict.noIssues)}</div>`;
  } else {
    body = filtered
      .map((item) => {
        const detail = details[item.id];
        const open = options.expandedIssueId === item.id;
        const provider = detail?.provider ?? issueProvider(item);
        const milestoneText = item.milestoneId
          ? (milestoneMap.get(item.milestoneId) ?? item.milestoneId)
          : dict.unassignedMilestone;
        const impact = detail?.impact ?? item.impact ?? "";
        const acceptance = detail?.acceptance ?? item.acceptance ?? "";
        const kind = detail?.kind ?? item.kind ?? "";
        const showCmd = buildIssueShowCommand(item.id);

        let detailHtml = "";
        if (open) {
          const detailNote =
            options.detailLoadingId === item.id
              ? `<p class="collab-muted" role="status">${esc(dict.detailLoading)}</p>`
              : options.detailFailedIds?.has(item.id) && !impact && !acceptance
                ? `<p class="collab-muted">${esc(dict.detailUnavailable)}</p>`
                : "";
          detailHtml = `<div class="issue-detail">
            <dl class="issue-kv">
              <dt>${esc(dict.kindLabel)}</dt><dd>${esc(kind || "-")}</dd>
              <dt>${esc(dict.providerLabel)}</dt><dd>${esc(provider)}</dd>
              <dt>${esc(dict.milestoneLabel)}</dt><dd>${esc(milestoneText)}</dd>
            </dl>
            ${detailNote}
            ${impact ? `<div class="issue-text-block"><strong>${esc(dict.impactLabel)}</strong><p>${esc(impact)}</p></div>` : ""}
            ${acceptance ? `<div class="issue-text-block"><strong>${esc(dict.acceptanceLabel)}</strong><p>${esc(acceptance)}</p></div>` : ""}
            <div class="collab-muted collab-cli-caption">${esc(dict.issueShowCliLabel)}</div>
            ${renderCliRow(showCmd, dict.copyCommand)}
          </div>`;
        }

        return `<article class="collab-box issue-card" data-issue-id="${esc(item.id)}">
          <button type="button" class="issue-row" data-toggle-issue="${esc(item.id)}" aria-expanded="${open}">
            <span class="mono collab-muted issue-id">${esc(item.id)}</span>
            <span class="issue-title">${esc(item.title)}</span>
            <span class="issue-badges">
              <span class="pill pill-neutral">${esc(item.severity)}</span>
              <span class="pill pill-neutral">${esc(item.disposition)}</span>
              <span class="pill pill-neutral">${esc(provider)}</span>
            </span>
          </button>
          ${detailHtml}
        </article>`;
      })
      .join("");
  }

  return `<div class="collab-panel" data-panel="issues">
    <div class="collab-head">
      <div><h2 class="collab-title">${esc(dict.issuesTitle)}</h2><p class="collab-muted">${esc(dict.issuesSub)}</p></div>
      <span class="pill pill-neutral">${esc(dict.readonlyBadge)}</span>
    </div>
    ${filterBar}
    <p class="collab-note">${esc(dict.readonlyBoundaryNote)}</p>
    ${body}
  </div>`;
}
