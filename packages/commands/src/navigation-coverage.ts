import { getCommandDefinitions } from "./definitions.js";
import type { TerminalReason } from "./families/navigation.js";
import type { CommandDefinition } from "./types.js";

/**
 * One command outcome's navigation contract: executable argv (the continuation
 * command) or the tested reason no lawful local argv exists.
 */
export type OutcomeCell = readonly string[] | TerminalReason;

export type CommandOutcomeCells = Readonly<{
  ok: OutcomeCell;
  refused: OutcomeCell;
}>;

export type OutcomeClassification = Readonly<Record<string, CommandOutcomeCells>>;

const TERMINAL_REASONS: Readonly<Record<TerminalReason, true>> = {
  "root-unresolved": true,
  "caller-decides": true,
  "usage-correction": true,
  "external-action-required": true,
  "peer-owned-surface": true,
};

const CALLER_DECIDES: CommandOutcomeCells = {
  ok: "caller-decides",
  refused: "caller-decides",
};

const DIAGNOSTIC: CommandOutcomeCells = {
  ok: "caller-decides",
  refused: "usage-correction",
};

const PEER_OWNED: CommandOutcomeCells = {
  ok: "peer-owned-surface",
  refused: "peer-owned-surface",
};

const PLAN_STATUS = ["mstar", "plan", "status", "--workflow", "<workflow-id>", "--plan", "<plan-id>"] as const;
const STATUS_VALIDATE = ["mstar", "status", "validate"] as const;
const RECOVER = [
  "mstar", "workflow", "resume", "--workflow", "<workflow-id>", "--recover",
  "--prior-session", "<holder-session-id>", "--reason", "<text>", "--operation", "<id>",
  "--attestation", "<absolute-attestation.json>",
] as const;

const OVERRIDES: Readonly<Record<string, CommandOutcomeCells>> = {
  schema: { ok: "caller-decides", refused: "usage-correction" },
  "session.run": {
    ok: ["mstar", "workflow", "status", "--workflow", "<workflow-id>"],
    refused: ["mstar", "plan", "run", "--plan-file", "<absolute-plan.md>"],
  },
  "plan.run": { ok: PLAN_STATUS, refused: ["mstar", "plan", "run", "--plan-file", "<absolute-plan.md>"] },
  "plan.prepare": { ok: PLAN_STATUS, refused: PLAN_STATUS },
  "plan.progress": { ok: PLAN_STATUS, refused: PLAN_STATUS },
  "plan.issue-add": { ok: PLAN_STATUS, refused: PLAN_STATUS },
  "plan.issue-close": { ok: PLAN_STATUS, refused: PLAN_STATUS },
  "plan.status": {
    ok: ["mstar", "plan", "progress", "--workflow", "<workflow-id>", "--plan", "<plan-id>", "--progress", "<json-progress-object>"],
    refused: PLAN_STATUS,
  },
  "plan.done": {
    ok: ["mstar", "workflow", "close", "--workflow", "<workflow-id>", "--reason", "<text>"],
    refused: STATUS_VALIDATE,
  },
  "workflow.status": { ok: PLAN_STATUS, refused: STATUS_VALIDATE },
  "workflow.resume": { ok: PLAN_STATUS, refused: RECOVER },
  "workflow.close": {
    ok: STATUS_VALIDATE,
    refused: ["mstar", "workflow", "close", "--workflow", "<workflow-id>", "--reason", "<text>"],
  },
  "workflow.cleanup": {
    ok: STATUS_VALIDATE,
    refused: ["mstar", "workflow", "cleanup", "--workflow", "<workflow-id>", "--reason", "<text>"],
  },
  "workflow.evidence": {
    ok: PLAN_STATUS,
    refused: ["mstar", "workflow", "evidence", "--workflow", "<workflow-id>", "--file", "<absolute-json>"],
  },
  "workflow.delivery-anchors": {
    ok: PLAN_STATUS,
    refused: ["mstar", "workflow", "delivery-anchors", "--workflow", "<workflow-id>", "--branch-target", "<branch>", "--reason", "<text>"],
  },
  "workflow.delivery-snapshot": {
    ok: PLAN_STATUS,
    refused: ["mstar", "workflow", "delivery-snapshot", "--workflow", "<workflow-id>", "--head-ref", "<ref>", "--head-sha", "<sha>", "--reason", "<text>"],
  },
  "workflow.compass-ref": { ok: PLAN_STATUS, refused: PLAN_STATUS },
  "worktree.register": { ok: ["mstar", "worktree", "verify"], refused: ["mstar", "worktree", "verify"] },
  "iteration.run": { ok: PLAN_STATUS, refused: PLAN_STATUS },
  "iteration.status": { ok: "caller-decides", refused: "caller-decides" },
  "iteration.next": { ok: "caller-decides", refused: "external-action-required" },
  "iteration.push-check": { ok: "caller-decides", refused: "caller-decides" },
  "workflow-note.append": { ok: PLAN_STATUS, refused: PLAN_STATUS },
};

const FAMILY_OUTCOMES: Readonly<Record<string, CommandOutcomeCells>> = {
  status: DIAGNOSTIC,
  persist: CALLER_DECIDES,
  plan: { ok: PLAN_STATUS, refused: PLAN_STATUS },
  workflow: { ok: STATUS_VALIDATE, refused: STATUS_VALIDATE },
  session: CALLER_DECIDES,
  iteration: CALLER_DECIDES,
  issue: CALLER_DECIDES,
  milestone: CALLER_DECIDES,
  planboard: DIAGNOSTIC,
  project: CALLER_DECIDES,
  "issue-sync": CALLER_DECIDES,
  store: CALLER_DECIDES,
  "workflow-note": CALLER_DECIDES,
  sdd: CALLER_DECIDES,
  audit: CALLER_DECIDES,
  dispatch: DIAGNOSTIC,
  worktree: CALLER_DECIDES,
  review: CALLER_DECIDES,
  pr: CALLER_DECIDES,
  process: CALLER_DECIDES,
  run: DIAGNOSTIC,
  dashboard: DIAGNOSTIC,
  report: DIAGNOSTIC,
  lint: DIAGNOSTIC,
  "design-md": DIAGNOSTIC,
  compound: DIAGNOSTIC,
  skill: DIAGNOSTIC,
  roles: DIAGNOSTIC,
  qc: DIAGNOSTIC,
  schema: DIAGNOSTIC,
  harness: PEER_OWNED,
  doctor: PEER_OWNED,
  plugin: PEER_OWNED,
  host: PEER_OWNED,
};

function buildOutcomeClassification(definitions: readonly CommandDefinition[]): OutcomeClassification {
  const inventory: Record<string, CommandOutcomeCells> = {};
  for (const definition of definitions) {
    const cells = OVERRIDES[definition.id] ?? FAMILY_OUTCOMES[definition.cli.path[0] ?? ""];
    if (cells !== undefined) inventory[definition.id] = cells;
  }
  return inventory;
}

/** The canonical catalogue's complete outcome inventory. */
export const OUTCOME_CLASSIFICATION: OutcomeClassification = buildOutcomeClassification(getCommandDefinitions());

function isOutcomeCell(value: unknown): value is OutcomeCell {
  if (typeof value === "string") return Object.hasOwn(TERMINAL_REASONS, value);
  return Array.isArray(value)
    && value.length > 0
    && value.every((token) => typeof token === "string" && token.length > 0);
}

/**
 * Refuse an inventory that does not classify exactly the live catalogue, or
 * that holds a malformed cell. A synthetic command's new id is a missing key.
 */
export function validateOutcomeClassification(
  definitions: readonly CommandDefinition[],
  classification: OutcomeClassification = OUTCOME_CLASSIFICATION,
): void {
  const liveIds = new Set(definitions.map((definition) => definition.id));
  const classifiedIds = new Set(Object.keys(classification));
  const missing = [...liveIds].filter((id) => !classifiedIds.has(id)).sort();
  const extra = [...classifiedIds].filter((id) => !liveIds.has(id)).sort();
  if (missing.length > 0 || extra.length > 0) {
    throw new Error(`outcome classification mismatch: unclassified [${missing.join(", ")}]; unknown [${extra.join(", ")}]`);
  }
  for (const [id, cells] of Object.entries(classification)) {
    for (const outcome of ["ok", "refused"] as const) {
      if (!isOutcomeCell(cells[outcome])) {
        throw new Error(`outcome classification for ${id}.${outcome} is not an argv or a TerminalReason`);
      }
    }
  }
}
