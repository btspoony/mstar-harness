import { withNavigation, type NavigationScope, type TerminalReason } from "./families/navigation.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "./types.js";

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

const TERMINAL_DETAILS: Readonly<Record<TerminalReason, string>> = {
  "root-unresolved": "the named harness root does not resolve",
  "caller-decides": "the next step depends on the outcome facts the caller reads",
  "usage-correction": "correct the rejected input, then rerun the command",
  "external-action-required": "the next step is a provider or human action with no local argv",
  "peer-owned-surface": "this command is owned by the peer CLI-only surface outside the navigation layer",
};

const STATUS_VALIDATE = ["mstar", "status", "validate"] as const;
const PLAN_STATUS = ["mstar", "plan", "status", "--workflow", "<workflow-id>", "--plan", "<plan-id>"] as const;
const RECOVER = [
  "mstar", "workflow", "resume", "--workflow", "<workflow-id>", "--recover",
  "--prior-session", "<holder-session-id>", "--reason", "<text>", "--operation", "<id>",
  "--attestation", "<absolute-attestation.json>",
] as const;
const REVIEW_BUDGET = ["mstar", "review", "budget"] as const;

/**
 * Explicit per-command outcome cells. The catalogue validation in
 * `definitions.ts` refuses any live command without a row, or any stale row.
 */
export const OUTCOME_CLASSIFICATION: OutcomeClassification = {
  "status.validate": { ok: "caller-decides", refused: "caller-decides" },
  "status.findings-cleanup": { ok: "caller-decides", refused: "caller-decides" },
  "status.tech-debt": { ok: "caller-decides", refused: "caller-decides" },
  "persist.write": { ok: "caller-decides", refused: "caller-decides" },
  "persist.get": { ok: "caller-decides", refused: "caller-decides" },
  "persist.list": { ok: "caller-decides", refused: "caller-decides" },
  "persist.delete": { ok: "caller-decides", refused: "caller-decides" },
  "plan.prepare": { ok: PLAN_STATUS, refused: PLAN_STATUS },
  "plan.progress": { ok: PLAN_STATUS, refused: PLAN_STATUS },
  "plan.issue-add": { ok: PLAN_STATUS, refused: PLAN_STATUS },
  "plan.issue-close": { ok: PLAN_STATUS, refused: PLAN_STATUS },
  "plan.run": { ok: PLAN_STATUS, refused: ["mstar", "plan", "run", "--plan-file", "<absolute-plan.md>"] },
  "plan.status": { ok: ["mstar", "plan", "progress", "--workflow", "<workflow-id>", "--plan", "<plan-id>", "--progress", "<json-progress-object>"], refused: PLAN_STATUS },
  "plan.done": { ok: ["mstar", "workflow", "close", "--workflow", "<workflow-id>", "--reason", "<text>"], refused: STATUS_VALIDATE },
  "workflow.status": { ok: PLAN_STATUS, refused: STATUS_VALIDATE },
  "workflow.resume": { ok: PLAN_STATUS, refused: RECOVER },
  "workflow.close": { ok: STATUS_VALIDATE, refused: ["mstar", "workflow", "close", "--workflow", "<workflow-id>", "--reason", "<text>"] },
  "workflow.cleanup": { ok: STATUS_VALIDATE, refused: ["mstar", "workflow", "cleanup", "--workflow", "<workflow-id>", "--reason", "<text>"] },
  "session.run": { ok: ["mstar", "workflow", "status", "--workflow", "<workflow-id>"], refused: ["mstar", "plan", "run", "--plan-file", "<absolute-plan.md>"] },
  "iteration.run": { ok: "caller-decides", refused: "caller-decides" },
  "iteration.status": { ok: "caller-decides", refused: "caller-decides" },
  "iteration.next": { ok: "caller-decides", refused: "caller-decides" },
  "iteration.push-check": { ok: "caller-decides", refused: "caller-decides" },
  "workflow.evidence": { ok: PLAN_STATUS, refused: ["mstar", "workflow", "evidence", "--workflow", "<workflow-id>", "--file", "<absolute-json>"] },
  "workflow.delivery-anchors": { ok: PLAN_STATUS, refused: ["mstar", "workflow", "delivery-anchors", "--workflow", "<workflow-id>", "--branch-target", "<branch>", "--reason", "<text>"] },
  "workflow.delivery-snapshot": { ok: PLAN_STATUS, refused: ["mstar", "workflow", "delivery-snapshot", "--workflow", "<workflow-id>", "--head-ref", "<ref>", "--head-sha", "<sha>", "--reason", "<text>"] },
  "workflow.compass-ref": { ok: PLAN_STATUS, refused: PLAN_STATUS },
  "worktree.register": { ok: ["mstar", "worktree", "verify", "--workflow", "<workflow-id>", "--entry"], refused: "caller-decides" },
  "issue.add": { ok: "caller-decides", refused: "caller-decides" },
  "issue.list": { ok: "caller-decides", refused: "caller-decides" },
  "issue.show": { ok: "caller-decides", refused: "caller-decides" },
  "issue.occurrence": { ok: "caller-decides", refused: "caller-decides" },
  "issue.triage": { ok: "caller-decides", refused: "caller-decides" },
  "issue.close": { ok: "caller-decides", refused: "caller-decides" },
  "issue.reopen": { ok: "caller-decides", refused: "caller-decides" },
  "issue.move": { ok: "caller-decides", refused: "caller-decides" },
  "issue.waive": { ok: "caller-decides", refused: "caller-decides" },
  "issue.duplicate": { ok: "caller-decides", refused: "caller-decides" },
  "issue.supersede": { ok: "caller-decides", refused: "caller-decides" },
  "issue.link": { ok: "caller-decides", refused: "caller-decides" },
  "issue.export": { ok: "caller-decides", refused: "caller-decides" },
  "issue.batch": { ok: "caller-decides", refused: "caller-decides" },
  "milestone.add": { ok: "caller-decides", refused: "caller-decides" },
  "milestone.update": { ok: "caller-decides", refused: "caller-decides" },
  "milestone.assign": { ok: "caller-decides", refused: "caller-decides" },
  "milestone.list": { ok: "caller-decides", refused: "caller-decides" },
  "milestone.status": { ok: "caller-decides", refused: "caller-decides" },
  "planboard.check": { ok: "caller-decides", refused: "caller-decides" },
  "project.bind": { ok: "caller-decides", refused: "caller-decides" },
  "project.register": { ok: "caller-decides", refused: "caller-decides" },
  "project.update": { ok: "caller-decides", refused: "caller-decides" },
  "project.show": { ok: "caller-decides", refused: "caller-decides" },
  "issue-sync.pending": { ok: "external-action-required", refused: "caller-decides" },
  "issue-sync.apply": { ok: "caller-decides", refused: "caller-decides" },
  "issue-sync.ingest": { ok: "caller-decides", refused: "caller-decides" },
  "store.init": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.upgrade": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.migrate": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.backup": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.activate": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.retire": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.composite-abandon": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.collaboration.plan": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.collaboration.apply": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.collaboration.activate": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.collaboration.restore": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.collaboration.adopt": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.collaboration.migrate-export": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.collaboration.withdraw": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.collaboration.remote.status": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.remote.bind": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.collaboration.remote.observe": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.remote.adopt-issue": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.collaboration.remote.migrate-admit": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.collaboration.remote.migrate-dispatch": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.collaboration.remote.migrate-receipt": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.collaboration.remote.outbox-pending": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.remote.outbox-show": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.remote.outbox-dispatch": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.collaboration.remote.outbox-receipt": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.collaboration.remote.outbox-reconcile": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.collaboration.remote.outbox-resolve": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "store.collaboration.remote.outbox-abandon": { ok: STATUS_VALIDATE, refused: "caller-decides" },
  "workflow-note.append": { ok: "caller-decides", refused: "caller-decides" },
  "sdd.workspace": { ok: "caller-decides", refused: "caller-decides" },
  "sdd.task-brief": { ok: "caller-decides", refused: "caller-decides" },
  "sdd.review-package": { ok: "caller-decides", refused: "caller-decides" },
  "sdd.check-context": { ok: "caller-decides", refused: "caller-decides" },
  "sdd.checkpoint": { ok: "caller-decides", refused: "caller-decides" },
  "sdd.resume": { ok: "caller-decides", refused: "caller-decides" },
  "audit.report": { ok: "caller-decides", refused: "caller-decides" },
  "audit.scan": { ok: "caller-decides", refused: "caller-decides" },
  "dispatch.validate": { ok: "caller-decides", refused: "caller-decides" },
  "worktree.verify": { ok: "caller-decides", refused: "caller-decides" },
  "worktree.qc-alignment": { ok: "caller-decides", refused: "caller-decides" },
  "review.seats": { ok: "caller-decides", refused: "caller-decides" },
  "lint": { ok: "caller-decides", refused: "caller-decides" },
  "design-md.validate": { ok: "caller-decides", refused: "caller-decides" },
  "compound.validate": { ok: "caller-decides", refused: "caller-decides" },
  "skill.lint": { ok: "caller-decides", refused: "caller-decides" },
  "roles.validate": { ok: "caller-decides", refused: "caller-decides" },
  "roles.direct": { ok: "caller-decides", refused: "caller-decides" },
  "qc.validate-report": { ok: "caller-decides", refused: "caller-decides" },
  "review.run": { ok: REVIEW_BUDGET, refused: "caller-decides" },
  "review.prepare": { ok: REVIEW_BUDGET, refused: "caller-decides" },
  "review.size": { ok: "caller-decides", refused: "caller-decides" },
  "review.seat-prompt": { ok: "caller-decides", refused: "caller-decides" },
  "review.budget": { ok: "caller-decides", refused: "caller-decides" },
  "review.tally": { ok: "caller-decides", refused: "caller-decides" },
  "review.report-path": { ok: "caller-decides", refused: "caller-decides" },
  "review.verify": { ok: "caller-decides", refused: "caller-decides" },
  "pr.review.post": { ok: "external-action-required", refused: "caller-decides" },
  "pr.merge-gate": { ok: "caller-decides", refused: "external-action-required" },
  "sdd.exec": { ok: "caller-decides", refused: "caller-decides" },
  "worktree.cleanup": { ok: "caller-decides", refused: "caller-decides" },
  "run.origin": { ok: "caller-decides", refused: "caller-decides" },
  "harness.init": { ok: "peer-owned-surface", refused: "peer-owned-surface" },
  "harness.paths": { ok: "peer-owned-surface", refused: "peer-owned-surface" },
  "doctor": { ok: "peer-owned-surface", refused: "peer-owned-surface" },
  "plugin.validate": { ok: "peer-owned-surface", refused: "peer-owned-surface" },
  "host.detect": { ok: "peer-owned-surface", refused: "peer-owned-surface" },
  "host.skill-root": { ok: "peer-owned-surface", refused: "peer-owned-surface" },
  "dashboard": { ok: "caller-decides", refused: "caller-decides" },
  "report": { ok: "caller-decides", refused: "caller-decides" },
  "schema": { ok: "caller-decides", refused: "usage-correction" },
};

function isOutcomeCell(value: unknown): value is OutcomeCell {
  if (typeof value === "string") return Object.hasOwn(TERMINAL_REASONS, value);
  return Array.isArray(value)
    && value.length > 0
    && value.every((token) => typeof token === "string" && token.length > 0);
}

/**
 * The fail-closed gate: every live command must have exactly one explicit row,
 * with a well-formed argv or TerminalReason cell for each ok/refused path.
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

function navigationScope(input: unknown, context: InvocationContext): NavigationScope {
  const harness = input !== null && typeof input === "object" && "harness" in input && typeof input.harness === "string"
    ? input.harness
    : undefined;
  return {
    cwd: context.cwd,
    sessionId: context.sessionId,
    sessionIdSource: context.sessionIdSource,
    ...(harness === undefined ? {} : { harness }),
  };
}

/** Attach the explicit classified outcome only when the producer published none. */
export function withClassifiedNavigation<T extends CommandEnvelope>(envelope: T, scope: NavigationScope): T {
  if (envelope.status !== "ok" && envelope.status !== "refused") return envelope;
  if (envelope.next !== undefined || envelope.details?.navigation !== undefined) return envelope;
  const cells = OUTCOME_CLASSIFICATION[envelope.command];
  if (cells === undefined) throw new Error(`unclassified command outcome: ${envelope.command}`);
  const cell = cells[envelope.status];
  if (typeof cell === "string") {
    return withNavigation(envelope, { terminal: { reason: cell, detail: TERMINAL_DETAILS[cell] } }, scope);
  }
  return withNavigation(envelope, { next: [cell] }, scope);
}

/** Wrap one definition so every ok/refused outcome carries its classified navigation. */
export function wrapCommandNavigation<I, O>(definition: CommandDefinition<I, O>): CommandDefinition<I, O> {
  const execute = definition.execute;
  return {
    ...definition,
    async execute(input, context) {
      const envelope = await execute(input, context);
      return withClassifiedNavigation(envelope, navigationScope(input, context));
    },
  };
}

export function wrapCommandDefinitions(definitions: readonly CommandDefinition[]): readonly CommandDefinition[] {
  return definitions.map(wrapCommandNavigation);
}
