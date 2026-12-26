import { recoveryAction, recoveryArgv } from "./refusal-recovery.js";
import { withNavigation, type NavigationScope, type TerminalReason, type TerminalNavigationAction } from "./families/navigation.js";
import type { CommandDefinition, CommandEnvelope, InvocationContext } from "./types.js";

/**
 * A navigation fallback reason. A producer owns its ok argv; the classification
 * carries no duplicate argv literal, and a covered refusal derives argv
 * dynamically from its code/details through the #1049 recovery registry
 * (`recoveryArgv`).
 */
export type OutcomeCell = TerminalReason;

type CommandOutcomeCells = Readonly<{
  ok: TerminalReason;
  refused: TerminalReason;
}>;

type OutcomeClassification = Readonly<Record<string, CommandOutcomeCells>>;

const TERMINAL_REASONS: Readonly<Record<TerminalReason, true>> = {
  "root-unresolved": true,
  "caller-decides": true,
  "usage-correction": true,
  "external-action-required": true,
  "peer-owned-surface": true,
};

/**
 * Explicit per-command outcome cells. No family-wide defaults and no static
 * argv: the catalogue validation in `definitions.ts` refuses any live command
 * without a row, any stale row, and any argv cell.
 */
export const OUTCOME_CLASSIFICATION: OutcomeClassification = {
  "status.validate": { ok: "caller-decides", refused: "caller-decides" },
  "status.snapshot": { ok: "caller-decides", refused: "caller-decides" },
  "plan.findings-cleanup": { ok: "caller-decides", refused: "caller-decides" },
  "issue.tech-debt": { ok: "caller-decides", refused: "caller-decides" },
  "persist.write": { ok: "caller-decides", refused: "caller-decides" },
  "persist.get": { ok: "caller-decides", refused: "caller-decides" },
  "persist.list": { ok: "caller-decides", refused: "caller-decides" },
  "persist.delete": { ok: "caller-decides", refused: "caller-decides" },
  "plan.prepare": { ok: "caller-decides", refused: "caller-decides" },
  "plan.progress": { ok: "caller-decides", refused: "caller-decides" },
  "plan.issue-add": { ok: "caller-decides", refused: "caller-decides" },
  "plan.issue-close": { ok: "caller-decides", refused: "caller-decides" },
  "plan.run": { ok: "caller-decides", refused: "caller-decides" },
  "plan.status": { ok: "caller-decides", refused: "caller-decides" },
  "plan.done": { ok: "caller-decides", refused: "caller-decides" },
  "workflow.status": { ok: "caller-decides", refused: "caller-decides" },
  "workflow.resume": { ok: "caller-decides", refused: "caller-decides" },
  "workflow.close": { ok: "caller-decides", refused: "caller-decides" },
  "workflow.cleanup": { ok: "caller-decides", refused: "caller-decides" },
  "session.run": { ok: "caller-decides", refused: "caller-decides" },
  "session.origin": { ok: "caller-decides", refused: "caller-decides" },
  "iteration.run": { ok: "caller-decides", refused: "caller-decides" },
  "iteration.status": { ok: "caller-decides", refused: "caller-decides" },
  "iteration.next": { ok: "caller-decides", refused: "caller-decides" },
  "iteration.push-check": { ok: "caller-decides", refused: "caller-decides" },
  "workflow.evidence": { ok: "caller-decides", refused: "caller-decides" },
  "workflow.config": { ok: "caller-decides", refused: "caller-decides" },
  "workflow.delivery-snapshot": { ok: "caller-decides", refused: "caller-decides" },
  "workflow.note": { ok: "caller-decides", refused: "caller-decides" },
  "worktree.register": { ok: "caller-decides", refused: "caller-decides" },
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
  "iteration.planboard": { ok: "caller-decides", refused: "caller-decides" },
  "issue-sync.pending": { ok: "external-action-required", refused: "external-action-required" },
  "issue-sync.apply": { ok: "caller-decides", refused: "caller-decides" },
  "issue-sync.ingest": { ok: "caller-decides", refused: "caller-decides" },
  "store.init": { ok: "caller-decides", refused: "caller-decides" },
  "store.upgrade": { ok: "caller-decides", refused: "caller-decides" },
  "store.backup": { ok: "caller-decides", refused: "caller-decides" },
  "store.composite-abandon": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.restore": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.adopt": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.bind": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.show": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.migrate-export": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.withdraw": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.remote.status": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.remote.bind": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.remote.observe": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.remote.adopt-issue": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.remote.migrate-admit": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.remote.migrate-dispatch": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.remote.migrate-receipt": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.remote.outbox-pending": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.remote.outbox-show": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.remote.outbox-dispatch": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.remote.outbox-receipt": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.remote.outbox-reconcile": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.remote.outbox-resolve": { ok: "caller-decides", refused: "caller-decides" },
  "store.collaboration.remote.outbox-abandon": { ok: "caller-decides", refused: "caller-decides" },
  "sdd.workspace": { ok: "caller-decides", refused: "caller-decides" },
  "sdd.task-brief": { ok: "caller-decides", refused: "caller-decides" },
  "sdd.review-package": { ok: "caller-decides", refused: "caller-decides" },
  "sdd.check-context": { ok: "caller-decides", refused: "caller-decides" },
  "sdd.checkpoint": { ok: "caller-decides", refused: "caller-decides" },
  "sdd.resume": { ok: "caller-decides", refused: "caller-decides" },
  "verify.init": { ok: "caller-decides", refused: "caller-decides" },
  "verify.packet": { ok: "caller-decides", refused: "caller-decides" },
  "verify.record": { ok: "caller-decides", refused: "caller-decides" },
  "verify.resolve-memo": { ok: "caller-decides", refused: "caller-decides" },
  "verify.status": { ok: "caller-decides", refused: "caller-decides" },
  "verify.lock-tests": { ok: "caller-decides", refused: "caller-decides" },
  "verify.unlock-tests": { ok: "caller-decides", refused: "caller-decides" },
  "verify.bootstrap": { ok: "caller-decides", refused: "caller-decides" },
  "verify.doctor": { ok: "caller-decides", refused: "caller-decides" },
  "verify.journey": { ok: "caller-decides", refused: "caller-decides" },
  "audit.report": { ok: "caller-decides", refused: "caller-decides" },
  "audit.scan": { ok: "caller-decides", refused: "caller-decides" },
  "audit.validate": { ok: "caller-decides", refused: "caller-decides" },
  "roles.dispatch": { ok: "caller-decides", refused: "caller-decides" },
  "worktree.verify": { ok: "caller-decides", refused: "caller-decides" },
  "worktree.qc-alignment": { ok: "caller-decides", refused: "caller-decides" },
  "review.seats": { ok: "caller-decides", refused: "caller-decides" },
  "lint": { ok: "caller-decides", refused: "caller-decides" },
  "roles.validate": { ok: "caller-decides", refused: "caller-decides" },
  "roles.direct": { ok: "caller-decides", refused: "caller-decides" },
  "review.validate-qc-report": { ok: "caller-decides", refused: "caller-decides" },
  "review.cleanup": { ok: "caller-decides", refused: "caller-decides" },
  "review.run": { ok: "caller-decides", refused: "caller-decides" },
  "review.prepare": { ok: "caller-decides", refused: "caller-decides" },
  "review.size": { ok: "caller-decides", refused: "caller-decides" },
  "review.seat-prompt": { ok: "caller-decides", refused: "caller-decides" },
  "review.budget": { ok: "caller-decides", refused: "caller-decides" },
  "review.tally": { ok: "caller-decides", refused: "caller-decides" },
  "review.report-path": { ok: "caller-decides", refused: "caller-decides" },
  "review.verify": { ok: "caller-decides", refused: "caller-decides" },
  "pr.review.post": { ok: "external-action-required", refused: "caller-decides" },
  "pr.checks": { ok: "caller-decides", refused: "caller-decides" },
  "pr.merge-gate": { ok: "caller-decides", refused: "external-action-required" },
  "sdd.exec": { ok: "caller-decides", refused: "caller-decides" },
  "worktree.cleanup": { ok: "caller-decides", refused: "caller-decides" },
  "harness.init": { ok: "peer-owned-surface", refused: "peer-owned-surface" },
  "harness.paths": { ok: "peer-owned-surface", refused: "peer-owned-surface" },
  "harness.config": { ok: "peer-owned-surface", refused: "peer-owned-surface" },
  "doctor": { ok: "peer-owned-surface", refused: "peer-owned-surface" },
  "host.plugin": { ok: "peer-owned-surface", refused: "peer-owned-surface" },
  "host.detect": { ok: "peer-owned-surface", refused: "peer-owned-surface" },
  "host.skill-root": { ok: "peer-owned-surface", refused: "peer-owned-surface" },
  "dashboard": { ok: "caller-decides", refused: "caller-decides" },
  "view.serve": { ok: "caller-decides", refused: "caller-decides" },
  "view.decisions": { ok: "caller-decides", refused: "caller-decides" },
  "view.list": { ok: "caller-decides", refused: "caller-decides" },
  "view.decide": { ok: "caller-decides", refused: "caller-decides" },
  "artifact.pack": { ok: "caller-decides", refused: "caller-decides" },
  "artifact.verify": { ok: "caller-decides", refused: "caller-decides" },
  "artifact.unpack": { ok: "caller-decides", refused: "caller-decides" },
  "harness.report": { ok: "caller-decides", refused: "caller-decides" },
  "schema": { ok: "caller-decides", refused: "usage-correction" },
};

function isTerminalReason(value: unknown): value is TerminalReason {
  return typeof value === "string" && Object.hasOwn(TERMINAL_REASONS, value);
}

function terminalDetail(command: string, reason: TerminalReason): string {
  if (reason === "caller-decides") return `${command}: the next step depends on the outcome facts the caller reads`;
  if (reason === "usage-correction") return `${command}: correct the rejected input before retrying`;
  if (reason === "external-action-required") return `${command}: the next step is a provider or human action with no local argv`;
  if (reason === "peer-owned-surface") return `${command}: this command is owned by the peer CLI-only surface outside the navigation layer`;
  return `${command}: the named harness root does not resolve`;
}

/** The classified terminal navigation plus the registry action reason when a terminal action owns the refusal. */
export function terminalActionNavigation(
  command: string,
  typedReason: string,
): Readonly<{ reason: TerminalReason; detail: string; action: TerminalNavigationAction }> | undefined {
  const cells = OUTCOME_CLASSIFICATION[command];
  if (cells === undefined) return undefined;
  return {
    reason: cells.refused,
    detail: terminalDetail(command, cells.refused),
    action: { kind: "terminal", reason: typedReason },
  };
}

/**
 * The fail-closed gate: every live command must have exactly one explicit row,
 * with TerminalReason ok and refused cells. Static argv cells are refused.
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
    if (!isTerminalReason(cells.ok)) {
      throw new Error(`outcome classification for ${id}.ok must be a TerminalReason; ok argv is producer-owned`);
    }
    if (!isTerminalReason(cells.refused)) {
      throw new Error(`outcome classification for ${id}.refused must be a TerminalReason; refused argv derives from recoveryArgv`);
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

/**
 * Fill only a genuinely missing navigation result. Producer-owned next is
 * always preserved. A refused outcome derives argv from its actual code and
 * details via the #1049 recovery registry before falling back to its explicit
 * terminal reason; an ok outcome never invents static argv.
 */
export function withClassifiedNavigation<T extends CommandEnvelope>(envelope: T, scope: NavigationScope): T {
  if (envelope.status === "ok") {
    if (envelope.next !== undefined || envelope.details?.navigation !== undefined) return envelope;
    const cells = OUTCOME_CLASSIFICATION[envelope.command];
    if (cells === undefined) throw new Error(`unclassified command outcome: ${envelope.command}`);
    return withNavigation(envelope, { terminal: { reason: cells.ok, detail: terminalDetail(envelope.command, cells.ok) } }, scope);
  }
  if (envelope.status === "refused") {
    if (envelope.next !== undefined || envelope.details?.navigation !== undefined) return envelope;
    const cells = OUTCOME_CLASSIFICATION[envelope.command];
    if (cells === undefined) throw new Error(`unclassified command outcome: ${envelope.command}`);
    const action = recoveryAction(envelope.code, envelope.details);
    if (action?.kind === "terminal") {
      if (action.next !== undefined && action.next.length > 0) {
        return withNavigation(envelope, { next: action.next }, scope);
      }
      const terminal = terminalActionNavigation(envelope.command, action.reason);
      if (terminal !== undefined) return withNavigation(envelope, { terminal }, scope);
    }
    const recovered = recoveryArgv(envelope.code, envelope.details);
    if (recovered !== undefined && recovered.length > 0) {
      return withNavigation(envelope, { next: recovered }, scope);
    }
    return withNavigation(envelope, {
      terminal: { reason: cells.refused, detail: terminalDetail(envelope.command, cells.refused) },
    }, scope);
  }
  return envelope;
}

/** Wrap one definition so every ok/refused outcome carries its navigation. */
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
