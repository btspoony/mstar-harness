import type { GateResult, Severity, ValidationResult } from "../../kernel/core.js";
import {
  FindingsEvidenceError,
  contractViolation as violation,
  normalizeSeverity,
  type FindingsCleanupMode,
  type FindingsEvidenceCode,
  type StoreContext,
} from "../../kernel/contracts.js";
import { resolveCollaborationLocation } from "../../kernel/collaboration-identity.js";
import {
  openCollaborationStore,
  readCollaborationObservation,
  type CollaborationObservation,
} from "../../kernel/collaboration-store.js";
import { StoreError } from "../../kernel/contracts.js";
import { openRemoteReadView, remotePlanFindings } from "./collaboration-remote-read.js";

export { FindingsEvidenceError };
export type { FindingsCleanupMode, FindingsEvidenceCode };
export type { CollaborationObservation, CollaborationProviderScope, CollaborationScope } from "../../kernel/collaboration-store.js";

/** A complete plan-scoped findings observation: the open local issues it read. */
export type FindingsObservation = Extract<CollaborationObservation, { completeness: "complete" }> &
  Readonly<{ open: readonly { id: string; severity: Severity }[] }>;

/**
 * One complete plan-local findings observation (contract §Read/Completeness and
 * Gates): every OPEN **local** issue linked to the plan through `provenance`
 * (`kind='plan'`, `target=<plan-id>`, `origin='scoped'`; historical rows retain
 * the scoped default), read from the collaboration lane in ONE snapshot.
 *
 * Fail-closed: a missing (`collaboration.not-initialized`), corrupt
 * (`collaboration.unreadable`) or staged (`collaboration.not-active`) authority
 * refuses — an unreadable lane is never "no findings". A mirrored external row
 * is not a local finding; the gate counts the work this repo owes.
 */
export async function observePlanFindings(context: StoreContext, planId: string): Promise<FindingsObservation> {
  if (typeof planId !== "string" || planId.trim() === "") {
    throw new Error("observePlanFindings requires a non-empty plan id");
  }
  if (resolveCollaborationLocation(context).mode === "remote") {
    const view = await openRemoteReadView(context);
    const { observation, open } = remotePlanFindings(view, planId);
    if (observation.completeness !== "complete") {
      throw new StoreError(
        "collaboration.observation-incomplete",
        `The remote findings scope for plan ${planId} is ${observation.completeness}; a findings decision needs one complete observation of every selected project.`,
        { planId },
      );
    }
    return { ...observation, open };
  }
  const handle = await openCollaborationStore(context, "read");
  try {
    const db = handle.db;
    db.exec("begin");
    try {
      const observation = readCollaborationObservation(handle, { kind: "plan", key: planId });
      const rows = db
        .prepare(
          "select issues.id as id, issues.severity as severity from issues " +
            "join provenance on provenance.issue_id = issues.id and provenance.kind = 'plan' and provenance.target = ? and provenance.origin = 'scoped' " +
            "where issues.disposition = 'open' and issues.provider = 'local' order by issues.id asc",
        )
        .all(planId) as Array<{ id: string; severity: string }>;
      return {
        ...observation,
        open: rows.map((row) => ({ id: row.id, severity: normalizeSeverity(row.severity) as Severity })),
      };
    } finally {
      db.exec("commit");
    }
  } finally {
    handle.close();
  }
}

function findingsGateDecision(
  observation: FindingsObservation,
  mode: FindingsCleanupMode,
): GateResult {
  const violations: ValidationResult[] = [];
  for (const row of observation.open) {
    const label = row.id;
    if (row.severity === "critical") {
      violations.push(
        mode === "zero-residual"
          ? violation(
              "high",
              "findings.zero-residual-critical",
              `${label}: unresolved critical blocks approval under zero-residual \u2014 fix now or close via explicit risk acceptance`,
            )
          : violation("high", "findings.allow-residual-critical", `${label}: unresolved critical blocks Approve with residuals`),
      );
    } else if (mode === "zero-residual") {
      violations.push(
        violation(
          "medium",
          "findings.zero-residual-open-issue",
          `${label}: an open issue cannot remain under zero-residual \u2014 close it through the authorized disposition path before handoff`,
        ),
      );
    }
  }
  return { ok: violations.length === 0, violations };
}

/**
 * Findings cleanup gate (status-and-residuals.md § Findings cleanup modes;
 * issue-governance cutover G2a): the authoritative input is the collaboration
 * lane's issue rows. The gate returns the complete observation it decided on so
 * a consumer (completion evidence) can record the accepted scope, stamp,
 * revision and snapshot time; the legacy register is never consulted at
 * runtime (`validateProjectRegister` remains a migration-only validator).
 *
 * An unreadable, missing or staged authority refuses through
 * `observePlanFindings` — a mismatched or unavailable lane is never an empty
 * findings list.
 */
export async function findingsCleanupGate(
  context: StoreContext,
  planId: string,
  opts?: { mode?: FindingsCleanupMode },
): Promise<GateResult & { collaboration: FindingsObservation }> {
  const observation = await observePlanFindings(context, planId);
  const decision = findingsGateDecision(observation, opts?.mode ?? "allow-residual");
  return { ...decision, collaboration: observation };
}

/**
 * The pre-commit applicability re-sample of one findings decision: the complete
 * observation a gate decided on must still name the same plan scope, authority
 * stamp and revision.
 */
export async function assertPlanFindingsCurrent(
  context: StoreContext,
  observed: FindingsObservation,
): Promise<void> {
  const { scope } = observed;
  if (scope.kind !== "plan" || scope.key.trim() === "") {
    throw new FindingsEvidenceError(
      "collaboration.observation-incomplete",
      `The findings evidence names ${scope.kind} scope ${JSON.stringify(scope.key)}, which this gate cannot re-observe as a plan. Repeat the gate with the plan id it was decided for.`,
      { scope },
    );
  }
  const current = await observePlanFindings(context, scope.key);
  const { repoKey, mode, storeId, epoch } = observed.authority;
  const authority = current.authority;
  const selectionDrift =
    observed.source !== current.source ||
    observed.selectorCommit !== current.selectorCommit ||
    observed.generation !== current.generation;
  if (
    authority.repoKey !== repoKey ||
    authority.mode !== mode ||
    authority.storeId !== storeId ||
    authority.epoch !== epoch ||
    current.revision !== observed.revision ||
    selectionDrift
  ) {
    throw new FindingsEvidenceError(
      "collaboration.observation-stale",
      "The collaboration findings observation changed after the preflight gate; repeat the same gate against current scope so it is judged against a current complete observation.",
      {
        plan_id: scope.key,
        observed: {
          asOf: observed.asOf,
          authority: observed.authority,
          revision: observed.revision,
          selectorCommit: observed.selectorCommit ?? null,
          generation: observed.generation ?? null,
        },
        current: {
          asOf: current.asOf,
          authority: current.authority,
          revision: current.revision,
          selectorCommit: current.selectorCommit ?? null,
          generation: current.generation ?? null,
        },
      },
    );
  }
}
