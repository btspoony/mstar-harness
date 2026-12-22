import type { OwnerDecisionRecord, OwnerDecisionState } from "../../engine/src/domains/view/types";
import type { Locale } from "./locale";

export function isDecisionDecided(
  id: string,
  receipt: { targetRevision: string } | undefined,
  decision: { targetRevision: string } | undefined,
  options: { apiMode: boolean; serverPending: ReadonlySet<string> },
): boolean {
  if (options.apiMode) return !options.serverPending.has(id) && receipt !== undefined;
  if (!receipt) return false;
  if (decision && isDecisionStale(receipt.targetRevision, decision.targetRevision)) return false;
  return true;
}

export function isDecisionStale(approvedTargetRevision: string, currentTargetRevision: string): boolean {
  if (approvedTargetRevision === currentTargetRevision) return false;
  const parse = (value: string) =>
    Array.from(value.matchAll(/([A-Za-z]+)(\d+)/g), (match) => ({
      tag: match[1]!.toLowerCase(),
      num: Number(match[2]),
    }));
  const approved = parse(approvedTargetRevision);
  const current = parse(currentTargetRevision);
  if (approved.length === 0 || current.length === 0) return true;
  for (const cur of current) {
    const prev = approved.find((part) => part.tag === cur.tag);
    if (!prev || cur.num > prev.num) return true;
  }
  return false;
}

export function selectActiveReceipt<T extends { decisionId: string; targetRevision: string; status: string }>(
  receipts: readonly T[],
  decisionId: string,
  targetRevision?: string,
): T | undefined {
  return receipts
    .filter(
      (receipt) =>
        receipt.decisionId === decisionId &&
        receipt.status === "active" &&
        (targetRevision === undefined || receipt.targetRevision === targetRevision),
    )
    .at(-1);
}

export function priorActiveRecordId(
  records: readonly OwnerDecisionRecord[],
  decision: { bundleId: string; decisionKey: string; targetRevision: string },
): string | undefined {
  const superseded = new Set(
    records.map((r) => r.supersedes).filter((id): id is string => typeof id === "string"),
  );
  const active = records.filter(
    (r) =>
      r.bundleId === decision.bundleId &&
      r.decisionKey === decision.decisionKey &&
      r.targetRevision === decision.targetRevision &&
      !superseded.has(r.decisionId),
  );
  return active.at(-1)?.decisionId;
}

export function supersedeDecision(
  records: readonly OwnerDecisionRecord[],
  next: OwnerDecisionRecord,
): OwnerDecisionState {
  const supersededIds = (list: readonly OwnerDecisionRecord[]) =>
    new Set(list.map((r) => r.supersedes).filter((id): id is string => typeof id === "string"));
  const priorSuperseded = supersededIds(records);
  const priorActive = records.filter((record) => !priorSuperseded.has(record.decisionId));
  const prior = priorActive
    .filter((r) => r.bundleId === next.bundleId && r.decisionKey === next.decisionKey)
    .at(-1);

  const supersedes = next.supersedes ?? prior?.decisionId;
  const appended: OwnerDecisionRecord =
    supersedes !== undefined ? { ...next, supersedes } : { ...next };
  const allRecords = [...records, appended];
  const allSuperseded = supersededIds(allRecords);
  return {
    records: allRecords,
    active: allRecords.filter((record) => !allSuperseded.has(record.decisionId)),
  };
}

export function systemDecisionLabels(
  locale: Locale,
  kind: "approval" | "steering",
): { kindLabel: string; primaryActionLabel: string; secondaryActionLabel: string } {
  if (kind === "approval") {
    return locale === "zh"
      ? { kindLabel: "修订审批", primaryActionLabel: "批准", secondaryActionLabel: "要求修改" }
      : { kindLabel: "Revision approval", primaryActionLabel: "Approve", secondaryActionLabel: "Request changes" };
  }
  return locale === "zh"
    ? { kindLabel: "方向决策", primaryActionLabel: "修复并复验", secondaryActionLabel: "Owner 豁免" }
    : { kindLabel: "Steering disposition", primaryActionLabel: "Fix & Reverify", secondaryActionLabel: "Owner waive" };
}
