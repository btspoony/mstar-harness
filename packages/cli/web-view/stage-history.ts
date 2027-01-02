import { buildResolveMemoCommand, classifyDecisionActionTone, systemDecisionLabels } from "./decisions";
import { dictionaries, formatCount, type Locale } from "./locale";
import { $, esc } from "./dom";
import type { AppState, Receipt } from "./types";

const historyHtmlCache = new WeakMap<HTMLElement, string>();

function setHistoryHtml(el: HTMLElement, html: string): void {
  if (historyHtmlCache.get(el) === html) return;
  el.innerHTML = html;
  historyHtmlCache.set(el, html);
}

export function actionDisplayLabel(action: string, locale: Locale): string {
  const dict = dictionaries[locale];
  switch (action) {
    case "approve":
      return dict.approve;
    case "request-changes":
      return dict.requestChanges;
    case "select":
      return dict.confirmChoice;
    case "lock-direction":
      return systemDecisionLabels(locale, "lock").primaryActionLabel;
    case "request-revision":
      return systemDecisionLabels(locale, "lock").secondaryActionLabel;
    case "fix-reverify":
      return systemDecisionLabels(locale, "steering").primaryActionLabel;
    case "owner-waive":
      return systemDecisionLabels(locale, "steering").secondaryActionLabel;
    case "reopen-plan":
      return dict.reopenPlan;
    case "approve-promote":
      return systemDecisionLabels(locale, "skill-promotion").primaryActionLabel;
    case "keep-as-knowledge":
      return systemDecisionLabels(locale, "skill-promotion").secondaryActionLabel;
    case "dismiss":
      return systemDecisionLabels(locale, "skill-promotion").tertiaryActionLabel ?? "Dismiss";
    default:
      return action;
  }
}

export function buildDecisionsMarkdown(receipts: readonly Receipt[], locale: Locale): string {
  const dict = dictionaries[locale];
  const lines = ["# owner-decisions.md", ""];
  for (const r of receipts) {
    const tone = classifyDecisionActionTone(r.action);
    const opt = r.selectedOption ? ` [${r.selectedOption}]` : "";
    lines.push(
      `- [${r.status} · ${tone}] ${r.id} (${r.recordId}) -> ${r.action}${opt} · ${r.targetRevision} · ${r.timestamp}`,
    );
    if (r.note) lines.push(`  - Note: ${r.note}`);
  }
  if (receipts.length === 0) lines.push(dict.noReceipts);
  return lines.join("\n");
}

function receiptToneBadge(receipt: Receipt, locale: Locale): { cls: string; label: string } {
  const dict = dictionaries[locale];
  if (receipt.status === "superseded") {
    return { cls: "tone-neutral", label: dict.superseded };
  }
  const tone = classifyDecisionActionTone(receipt.action);
  if (tone === "changes_requested") {
    return { cls: "tone-warning", label: dict.stateChangesRequested };
  }
  if (tone === "approved") {
    return { cls: "tone-success", label: dict.stateApproved };
  }
  return { cls: "tone-warning", label: dict.statePending };
}

export function renderHistoryPane(state: AppState, scopedReceipts: readonly Receipt[]): void {
  const dict = dictionaries[state.locale];
  const container = $("history-main");
  const supersededCount = scopedReceipts.filter((r) => r.status === "superseded").length;
  const supersededBanner =
    supersededCount > 0
      ? `<div class="ro-banner">${esc(
          formatCount(dict.historyPreserved, supersededCount, dict.historyPreservedSingular),
        )}</div>`
      : "";

  const rows = scopedReceipts
    .slice()
    .reverse()
    .map((r) => {
      const badge = receiptToneBadge(r, state.locale);
      const decision = state.decisions.find((d) => d.id === r.decisionId);
      const cmd = r.status === "active" ? buildResolveMemoCommand(r, decision) : null;
      const cardState =
        r.status === "superseded"
          ? "neutral"
          : classifyDecisionActionTone(r.action) === "changes_requested"
            ? "changes_requested"
            : classifyDecisionActionTone(r.action) === "approved"
              ? "approved"
              : "pending";
      const cmdBox = cmd
        ? `<div class="resolve-memo-box">
            <span class="hud-sub">${esc(dict.resolveMemoTitle)}</span>
            <div class="cmd-copy-row"><code>${esc(cmd)}</code><button type="button" class="btn btn-sm" data-copy-cmd="${esc(cmd)}">${esc(dict.copyCommand)}</button></div>
            <span class="hud-sub">${esc(dict.resolveMemoHint)}</span>
          </div>`
        : "";
      return `<article class="dcard" data-state="${cardState}">
        <div class="dcard-top">
          <span class="status ${badge.cls}"><span class="sdot ${badge.cls}"></span>${esc(badge.label)}</span>
          <span class="mono dcard-key">${esc(r.id)} · ${esc(r.recordId)} · ${esc(r.targetRevision)}</span>
        </div>
        <div class="dcard-title">${esc(actionDisplayLabel(r.action, state.locale))}${r.selectedOption ? ` — <span class="mono">${esc(r.selectedOption)}</span>` : ""}</div>
        <div class="dcard-foot mono">${esc(r.bundleId)}/owner-decisions.md · ${esc(r.timestamp)}</div>
        ${r.note ? `<p class="dcard-prompt">${esc(r.note)}</p>` : ""}
        ${cmdBox}
      </article>`;
    })
    .join("");

  const markdown = buildDecisionsMarkdown(scopedReceipts, state.locale);
  setHistoryHtml(
    container,
    `<h1>owner-decisions.md</h1>
    <p class="hud-sub">${esc(dict.appendOnly)}</p>
    ${supersededBanner}
    ${rows || `<div class="empty-state">${esc(dict.noReceipts)}</div>`}
    <h2>${esc(dict.copySummary)}</h2>
    <pre><code>${esc(markdown)}</code></pre>`,
  );
}
