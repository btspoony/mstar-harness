import type {
  ViewDecisionOption,
  ViewEvidenceSummary,
  ViewPendingDecision,
} from "../../engine/src/domains/view/types";
import { classifyDecisionActionTone, isDecisionDecided, isReceiptStale, selectActiveReceipt } from "./decisions";

export type QuickNotesDecisionInput = ViewPendingDecision & { id: string };
export type QuickNotesReceiptInput = {
  id: string;
  recordId: string;
  decisionId: string;
  bundleId: string;
  targetRevision: string;
  action: string;
  selectedOption?: string;
  note: string;
  timestamp: string;
  status: "active" | "superseded";
};
export type QuickNotesInput = {
  bundleId: string;
  evidence?: ViewEvidenceSummary;
  decisions: readonly QuickNotesDecisionInput[];
  receipts: readonly QuickNotesReceiptInput[];
  apiMode: boolean;
  serverPending: ReadonlySet<string>;
};
export type QuickNotesPendingItem = {
  id: string;
  kind: ViewPendingDecision["kind"];
  title: string;
  prompt: string;
  targetRevision: string;
  options: ViewDecisionOption[];
  stale?: { from: string; to: string };
};
export type QuickNotesRecordedItem = {
  id: string;
  kind: ViewPendingDecision["kind"] | "receipt";
  title: string;
  targetRevision: string;
  action: string;
  selectedOption?: string;
  note: string;
  receiptId: string;
  receiptTargetRevision: string;
  timestamp: string;
};
export type QuickNotesBlocker =
  | {
      kind: "steering";
      id: string;
      title: string;
      prompt: string;
      targetRevision: string;
      stale?: { from: string; to: string };
    }
  | { kind: "evidence"; verdict: string; baseStatus?: string; baseReason?: string };
export type QuickNotesNextAction = {
  id: string;
  kind: ViewPendingDecision["kind"];
  title: string;
  targetRevision: string;
};
export type QuickNotesModel = {
  pending: QuickNotesPendingItem[];
  recorded: QuickNotesRecordedItem[];
  blockers: QuickNotesBlocker[];
  nextActions: QuickNotesNextAction[];
};

function toRecordedFromReceipt(
  id: string,
  kind: QuickNotesRecordedItem["kind"],
  title: string,
  targetRevision: string,
  receipt: QuickNotesReceiptInput,
): QuickNotesRecordedItem {
  return {
    id,
    kind,
    title,
    targetRevision,
    action: receipt.action,
    selectedOption: receipt.selectedOption,
    note: receipt.note,
    receiptId: receipt.id,
    receiptTargetRevision: receipt.targetRevision,
    timestamp: receipt.timestamp,
  };
}

export function buildQuickNotes(input: QuickNotesInput): QuickNotesModel {
  const decisions = input.decisions.filter((d) => d.bundleId === input.bundleId);
  const receipts = input.receipts.filter((r) => r.bundleId === input.bundleId);
  const decisionIds = new Set(decisions.map((d) => d.id));

  const pending: QuickNotesPendingItem[] = [];
  const recorded: QuickNotesRecordedItem[] = [];
  const blockers: QuickNotesBlocker[] = [];
  const nextActions: QuickNotesNextAction[] = [];

  for (const d of decisions) {
    const activeReceipt = selectActiveReceipt(receipts, d.id);
    const receipt = selectActiveReceipt(receipts, d.id, d.targetRevision);
    const decided = isDecisionDecided(d.id, receipt, d, {
      apiMode: input.apiMode,
      serverPending: input.serverPending,
    });
    const stale =
      activeReceipt && isReceiptStale(activeReceipt, d, input.apiMode)
        ? { from: activeReceipt.targetRevision, to: d.targetRevision }
        : undefined;

    if (d.kind === "steering") {
      blockers.push({
        kind: "steering",
        id: d.id,
        title: d.title,
        prompt: d.prompt,
        targetRevision: d.targetRevision,
        ...(stale ? { stale } : {}),
      });
    }

    if (decided) {
      if (receipt) {
        recorded.push(toRecordedFromReceipt(d.id, d.kind, d.title, d.targetRevision, receipt));
      }
      continue;
    }

    nextActions.push({
      id: d.id,
      kind: d.kind,
      title: d.title,
      targetRevision: d.targetRevision,
    });

    pending.push({
      id: d.id,
      kind: d.kind,
      title: d.title,
      prompt: d.prompt,
      targetRevision: d.targetRevision,
      options: d.options.map((option) => ({ ...option })),
      ...(stale ? { stale } : {}),
    });
  }

  for (const r of receipts) {
    if (r.status !== "active" || decisionIds.has(r.decisionId)) continue;
    recorded.push(toRecordedFromReceipt(r.id, "receipt", r.action, r.targetRevision, r));
  }

  if (input.evidence?.verdict && input.evidence.verdict !== "on-track") {
    blockers.push({
      kind: "evidence",
      verdict: input.evidence.verdict,
      baseStatus: input.evidence.baseStatus,
      baseReason: input.evidence.baseReason,
    });
  }

  return { pending, recorded, blockers, nextActions };
}

/** Count pending, changes-requested, and approved items honestly from a built QuickNotesModel. */
export function buildQuickNotesSummaryCounts(model: QuickNotesModel): {
  pending: number;
  changesRequested: number;
  approved: number;
} {
  let changesRequested = 0;
  let approved = 0;
  for (const item of model.recorded) {
    const tone = classifyDecisionActionTone(item.action);
    if (tone === "changes_requested") changesRequested += 1;
    else if (tone === "approved") approved += 1;
  }
  return {
    pending: model.pending.length,
    changesRequested,
    approved,
  };
}
