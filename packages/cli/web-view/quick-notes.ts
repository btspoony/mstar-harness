import type {
  ViewDecisionOption,
  ViewEvidenceSummary,
  ViewPendingDecision,
} from "../../engine/src/domains/view/types";
import { isDecisionDecided, isReceiptStale, selectActiveReceipt } from "./decisions";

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
type QuickNotesPendingItem = {
  id: string;
  kind: ViewPendingDecision["kind"];
  title: string;
  prompt: string;
  targetRevision: string;
  options: ViewDecisionOption[];
  stale?: { from: string; to: string };
};
type QuickNotesRecordedItem = {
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
type QuickNotesBlocker =
  | {
      kind: "steering";
      id: string;
      title: string;
      prompt: string;
      targetRevision: string;
      stale?: { from: string; to: string };
    }
  | { kind: "evidence"; verdict: string; baseStatus?: string; baseReason?: string };
type QuickNotesNextAction = {
  id: string;
  kind: ViewPendingDecision["kind"];
  title: string;
  targetRevision: string;
};
type QuickNotesModel = {
  pending: QuickNotesPendingItem[];
  recorded: QuickNotesRecordedItem[];
  priorRecorded: QuickNotesRecordedItem[];
  blockers: QuickNotesBlocker[];
  nextActions: QuickNotesNextAction[];
};

export function isCurrentRoundReceipt(
  receipt: { decisionId: string; targetRevision: string; status: string },
  decisions: readonly { id: string; targetRevision: string }[],
): boolean {
  if (receipt.status !== "active") return false;
  return decisions.some(
    (d) => d.id === receipt.decisionId && d.targetRevision === receipt.targetRevision,
  );
}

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

  const pending: QuickNotesPendingItem[] = [];
  const recorded: QuickNotesRecordedItem[] = [];
  const priorRecorded: QuickNotesRecordedItem[] = [];
  const recordedReceipts = new Set<QuickNotesReceiptInput>();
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
        recordedReceipts.add(receipt);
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
    if (recordedReceipts.has(r)) continue;
    const owner = decisions.find((d) => d.id === r.decisionId);
    priorRecorded.push(
      toRecordedFromReceipt(
        r.id,
        owner?.kind ?? "receipt",
        owner?.title ?? r.action,
        owner?.targetRevision ?? r.targetRevision,
        r,
      ),
    );
  }

  if (input.evidence?.verdict && input.evidence.verdict !== "on-track") {
    blockers.push({
      kind: "evidence",
      verdict: input.evidence.verdict,
      baseStatus: input.evidence.baseStatus,
      baseReason: input.evidence.baseReason,
    });
  }

  return { pending, recorded, priorRecorded, blockers, nextActions };
}
