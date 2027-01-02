import type { OwnerDecisionRecord, OwnerDecisionState } from "../../engine/src/domains/view/types";
import type { Locale } from "./locale";
import type { DecisionTone } from "./types";

const STEERING_DISPOSITION_CLI: Record<string, string> = {
  "fix-reverify": "fixed-and-reverified",
  "owner-waive": "owner-waived",
  "reopen-plan": "plan-reopened",
};
const SAFE_CLI_ARG_RE = /^[A-Za-z0-9._:/-]+$/;

function shellArg(value: string): string {
  if (SAFE_CLI_ARG_RE.test(value)) return value;
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** Map a decision receipt action into the honest 3-state visual tone without green leaks. */
export function classifyDecisionActionTone(action: string): DecisionTone {
  switch (action) {
    case "approve":
    case "approve-promote":
    case "lock-direction":
    case "select":
    case "owner-waive":
      return "approved";
    case "request-changes":
    case "request-revision":
    case "fix-reverify":
    case "reopen-plan":
    case "keep-as-knowledge":
    case "dismiss":
      return "changes_requested";
    default:
      return "pending";
  }
}

/** Build a copy-only companion CLI command for a decided Steering Memo receipt. */
export function buildResolveMemoCommand(
  receipt: { action: string } | undefined,
  decision: { kind: string; bundleId: string; decisionKey: string } | undefined,
): string | null {
  if (!receipt || !decision || decision.kind !== "steering") return null;
  const cliDisposition = Object.hasOwn(STEERING_DISPOSITION_CLI, receipt.action)
    ? STEERING_DISPOSITION_CLI[receipt.action]
    : undefined;
  if (!cliDisposition) return null;
  const colonIdx = decision.bundleId.indexOf(":");
  const workflowId = (colonIdx === -1 ? decision.bundleId : decision.bundleId.slice(colonIdx + 1)).trim();
  const memoId = decision.decisionKey.replace(/^steering:/i, "").trim();
  if (!workflowId || !memoId) return null;
  return `mstar verify resolve-memo --workflow ${shellArg(workflowId)} --memo ${shellArg(memoId)} --disposition ${cliDisposition}`;
}

/** Build a copy-only companion CLI command for an approved skill-draft promotion receipt. */
export function buildPromoteDraftCommand(
  receipt: { action: string; selectedOption?: string } | undefined,
  decision: { kind: string; bundleId: string; preview?: { draftDir?: string } } | undefined,
): string | null {
  if (!receipt || !decision || decision.kind !== "skill-promotion") return null;
  const chosen = receipt.action === "select" ? receipt.selectedOption : receipt.action;
  if (chosen !== "approve-promote") return null;
  const resolvedDir = decision.preview?.draftDir?.trim();
  if (resolvedDir) return `mstar skill-draft promote ${shellArg(resolvedDir)} --to workflow-skill`;
  const relPath = decision.bundleId.startsWith("notes:") ? decision.bundleId.slice(6).trim() : decision.bundleId.trim();
  if (!relPath) return null;
  return `mstar skill-draft promote ${shellArg(`.mstar/notes/${relPath}`)} --to workflow-skill`;
}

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

export function isReceiptStale(
  receipt: { targetRevision: string },
  decision: { targetRevision: string },
  apiMode: boolean,
): boolean {
  return apiMode
    ? receipt.targetRevision !== decision.targetRevision
    : isDecisionStale(receipt.targetRevision, decision.targetRevision);
}

/** Index active receipts by decisionId while preserving append order. */
export function indexReceiptsByDecision<T extends { decisionId: string; status: string }>(
  receipts: readonly T[],
): Map<string, T[]> {
  const index = new Map<string, T[]>();
  for (let i = 0; i < receipts.length; i++) {
    const receipt = receipts[i]!;
    if (receipt.status !== "active") continue;
    let bucket = index.get(receipt.decisionId);
    if (!bucket) {
      bucket = [];
      index.set(receipt.decisionId, bucket);
    }
    bucket.push(receipt);
  }
  return index;
}

/** Return the latest active receipt for decisionId (optionally matching targetRevision) from a prebuilt index. */
export function selectActiveReceiptFromIndex<
  T extends { decisionId: string; targetRevision: string; status: string },
>(
  index: ReadonlyMap<string, readonly T[]>,
  decisionId: string,
  targetRevision?: string,
): T | undefined {
  const bucket = index.get(decisionId);
  if (!bucket || bucket.length === 0) return undefined;
  for (let i = bucket.length - 1; i >= 0; i--) {
    const receipt = bucket[i]!;
    if (receipt.status !== "active") continue;
    if (targetRevision === undefined || receipt.targetRevision === targetRevision) return receipt;
  }
  return undefined;
}

export function selectActiveReceipt<T extends { decisionId: string; targetRevision: string; status: string }>(
  receipts: readonly T[],
  decisionId: string,
  targetRevision?: string,
): T | undefined {
  for (let i = receipts.length - 1; i >= 0; i--) {
    const receipt = receipts[i]!;
    if (
      receipt.decisionId === decisionId &&
      receipt.status === "active" &&
      (targetRevision === undefined || receipt.targetRevision === targetRevision)
    ) {
      return receipt;
    }
  }
  return undefined;
}

export function priorActiveRecordId(
  records: readonly OwnerDecisionRecord[],
  decision: { bundleId: string; decisionKey: string; targetRevision?: string },
): string | undefined {
  const superseded = new Set(
    records.map((r) => r.supersedes).filter((id): id is string => typeof id === "string"),
  );
  const active = records.filter(
    (r) =>
      r.bundleId === decision.bundleId &&
      r.decisionKey === decision.decisionKey &&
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
  kind: "approval" | "steering" | "lock" | "skill-promotion",
): { kindLabel: string; primaryActionLabel: string; secondaryActionLabel: string; tertiaryActionLabel?: string } {
  if (kind === "approval") {
    return locale === "zh"
      ? { kindLabel: "修订审批", primaryActionLabel: "批准", secondaryActionLabel: "要求修改" }
      : { kindLabel: "Revision approval", primaryActionLabel: "Approve", secondaryActionLabel: "Request changes" };
  }
  if (kind === "lock") {
    return locale === "zh"
      ? { kindLabel: "方向锁定", primaryActionLabel: "锁定方向", secondaryActionLabel: "请求修订" }
      : { kindLabel: "Direction lock", primaryActionLabel: "Lock Direction", secondaryActionLabel: "Request Revision" };
  }
  if (kind === "skill-promotion") {
    return locale === "zh"
      ? { kindLabel: "技能晋升预览", primaryActionLabel: "批准晋升", secondaryActionLabel: "保留为知识", tertiaryActionLabel: "忽略" }
      : { kindLabel: "Skill promotion", primaryActionLabel: "Approve Promote", secondaryActionLabel: "Keep as Knowledge", tertiaryActionLabel: "Dismiss" };
  }
  return locale === "zh"
    ? { kindLabel: "方向决策", primaryActionLabel: "修复并复验", secondaryActionLabel: "Owner 豁免" }
    : { kindLabel: "Steering disposition", primaryActionLabel: "Fix & Reverify", secondaryActionLabel: "Owner waive" };
}

type DecisionResponseLists<T> = { pending: T[]; all: T[] };

export function decisionListsFromResponse<
  T extends { id?: string; bundleId: string; decisionKey: string },
>(body: unknown): DecisionResponseLists<T & { id: string }> {
  const payload =
    body !== null && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const withId = (item: T): T & { id: string } => ({
    ...item,
    id: item.id ?? `${item.bundleId}::${item.decisionKey}`,
  });
  const all = Array.isArray(payload.allDecisions) ? (payload.allDecisions as T[]).map(withId) : [];
  const pending = Array.isArray(payload.decisions) ? (payload.decisions as T[]).map(withId) : [];
  return { pending, all };
}

type SelfWriteWindow = {
  begin(now: number): void;
  finish(now: number, succeeded: boolean): void;
  shouldSuppress(now: number): boolean;
};

export function shouldSuppressSseEvent(event: string, window: SelfWriteWindow, now: number): boolean {
  if (event !== "owner-decision") return false;
  return window.shouldSuppress(now);
}

export function createSelfWriteWindow(windowMs: number): SelfWriteWindow {
  let startedAt: number | null = null;
  let armed = false;
  return {
    begin(now) {
      startedAt = now;
      armed = false;
    },
    finish(now, succeeded) {
      if (!succeeded || startedAt === null || now - startedAt > windowMs) {
        startedAt = null;
        armed = false;
        return;
      }
      armed = true;
    },
    shouldSuppress(now) {
      if (!armed || startedAt === null || now - startedAt > windowMs) {
        startedAt = null;
        armed = false;
        return false;
      }
      startedAt = null;
      armed = false;
      return true;
    },
  };
}
