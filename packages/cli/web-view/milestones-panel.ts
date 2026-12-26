import { esc } from "./dom";
import { dictionaries, type Locale } from "./locale";
import type { CollabMilestone, CollabMilestoneIssue } from "./types";

export type MilestonesPanelOptions = {
  locale: Locale;
  milestones: readonly CollabMilestone[];
  issues?: readonly CollabMilestoneIssue[];
  unassignedIssues?: number;
  available?: boolean;
  loading?: boolean;
  issuesTabAllowed?: boolean;
};

export function computeMilestoneProgress(
  milestone: Pick<CollabMilestone, "totalIssues" | "resolvedIssues" | "openIssues">,
): { total: number; resolved: number; open: number; percent: number } {
  const total = Math.max(0, milestone.totalIssues || 0);
  const resolved = Math.min(total, Math.max(0, milestone.resolvedIssues || 0));
  const open = Math.max(0, milestone.openIssues ?? total - resolved);
  const percent = total > 0 ? Math.round((resolved / total) * 100) : 0;
  return { total, resolved, open, percent };
}

export function linkedMilestoneIssues(
  milestoneId: string,
  issues: readonly CollabMilestoneIssue[] = [],
): CollabMilestoneIssue[] {
  return issues.filter((issue) => issue.milestoneId === milestoneId);
}

export function renderMilestonesPanel(options: MilestonesPanelOptions): string {
  const dict = dictionaries[options.locale];
  const issues = options.issues ?? [];
  const canOpenIssues = options.issuesTabAllowed !== false;

  let body = "";
  if (options.loading && options.milestones.length === 0) {
    body = `<div class="collab-box collab-muted" data-collab-state="loading" role="status">${esc(dict.loadingMilestones)}</div>`;
  } else if (options.available === false) {
    body = `<div class="collab-box" data-collab-state="unavailable" role="status">
      <div class="collab-state-title">${esc(dict.msUnavailableTitle)}</div>
      <p class="collab-muted">${esc(dict.msUnavailableBody)}</p>
      <button type="button" class="btn btn-sm" data-retry-milestones="1">${esc(dict.retryLoad)}</button>
    </div>`;
  } else if (options.milestones.length === 0) {
    body = `<div class="collab-box collab-muted" data-collab-state="empty">${esc(dict.noMilestones)}</div>`;
  } else {
    const cards = options.milestones
      .map((m) => {
        const p = computeMilestoneProgress(m);
        const linked = linkedMilestoneIssues(m.milestoneId, issues);
        const sessions = m.effortSessions === null || m.effortSessions === undefined ? "-" : String(m.effortSessions);
        const linkedIds = linked
          .slice(0, 8)
          .map((issue) => `<span class="mono collab-muted">${esc(issue.id)}</span>`)
          .join(", ");
        return `<article class="collab-box milestone-card" data-milestone-id="${esc(m.milestoneId)}">
          <div class="collab-card-head">
            <h3 class="milestone-name">${esc(m.name)}</h3>
            <div class="issue-badges">
              ${m.status ? `<span class="pill pill-neutral">${esc(m.status)}</span>` : ""}
              <span class="pill pill-neutral mono">${esc(dict.effortSessionsLabel)}: ${esc(sessions)}</span>
            </div>
          </div>
          <div class="ms-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${p.percent}" aria-label="${esc(dict.progressLabel)}"><div class="ms-progress-fill" style="width:${p.percent}%"></div></div>
          <div class="collab-meta-row">
            <span class="collab-muted">${esc(dict.progressLabel)} <strong class="mono">${p.resolved}/${p.total} (${p.percent}%)</strong></span>
            <span class="collab-muted">${esc(dict.openIssuesLabel)}: <span class="mono">${p.open}</span> · ${esc(dict.resolvedIssuesLabel)}: <span class="mono">${p.resolved}</span></span>
          </div>
          <div class="collab-meta-row">
            <span class="collab-muted">${esc(dict.linkedIssuesLabel)}: <strong class="mono">${linked.length}</strong></span>
            <button type="button" class="btn btn-sm" data-milestone-issues="${esc(m.milestoneId)}"${canOpenIssues ? "" : " disabled"}>${esc(dict.viewLinkedIssues)} (${linked.length})</button>
          </div>
          ${linkedIds ? `<div class="milestone-linked-ids">${linkedIds}</div>` : ""}
        </article>`;
      })
      .join("");
    body = `${cards}
      <div class="collab-meta-row collab-muted">
        <span>${esc(dict.unassignedIssuesLabel)}: <span class="mono">${options.unassignedIssues ?? 0}</span></span>
      </div>`;
  }

  return `<div class="collab-panel" data-panel="milestones">
    <div class="collab-head">
      <div><h2 class="collab-title">${esc(dict.msTitle)}</h2><p class="collab-muted">${esc(dict.msSub)}</p></div>
      <span class="pill pill-neutral">${esc(dict.readonlyBadge)}</span>
    </div>
    <p class="collab-note">${esc(dict.msReadonlyNote)}</p>
    ${body}
  </div>`;
}
