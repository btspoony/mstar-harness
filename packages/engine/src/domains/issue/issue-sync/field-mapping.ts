import {
  TERMINAL_DISPOSITIONS,
  type Disposition,
  type ProjectMilestoneStatus,
} from "../../../kernel/contracts.js";
import type { ProviderIssueState } from "./provider.js";

const TERMINAL: Record<string, true> = Object.fromEntries(TERMINAL_DISPOSITIONS.map((value) => [value, true]));

export function isTerminalDisposition(disposition: Disposition): boolean {
  return Object.hasOwn(TERMINAL, disposition);
}

const STATE_DISPOSITIONS: Record<string, Disposition> = {
  closed: "resolved",
  done: "resolved",
  completed: "resolved",
  resolved: "resolved",
  fixed: "resolved",
  canceled: "waived",
  cancelled: "waived",
  waived: "waived",
  rejected: "waived",
  declined: "waived",
  duplicate: "duplicate",
  superseded: "superseded",
  obsolete: "obsolete",
  archived: "obsolete",
  removed: "obsolete",
};

/** Native issue/milestone state name to local disposition. */
export function dispositionOfState(state: string): Disposition {
  return STATE_DISPOSITIONS[state.trim().toLowerCase()] ?? "open";
}

export function canonicalStateOfDisposition(disposition: Disposition): ProviderIssueState {
  return isTerminalDisposition(disposition) ? "closed" : "open";
}

/** Native issue state name to the canonical open/closed state compared in request hashes. */
export function canonicalStateOfState(state: string): ProviderIssueState {
  return canonicalStateOfDisposition(dispositionOfState(state));
}

const MILESTONE_STATES: Record<string, ProjectMilestoneStatus> = {
  closed: "delivered",
  completed: "delivered",
  done: "delivered",
  delivered: "delivered",
  resolved: "delivered",
  canceled: "dropped",
  cancelled: "dropped",
  dropped: "dropped",
  archived: "dropped",
  rejected: "dropped",
  active: "active",
  started: "active",
  "in progress": "active",
  in_progress: "active",
};

/** Native milestone state name to local milestone status. */
export function milestoneStatusOfState(state: string): ProjectMilestoneStatus {
  return MILESTONE_STATES[state.trim().toLowerCase()] ?? "planned";
}
