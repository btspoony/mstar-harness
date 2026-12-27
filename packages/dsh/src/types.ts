/**
 * `mstar-engine` catalog source + payload: the durable `catalog`-form
 * MessageSource the plugin appends to every composed step at `agent/pre-step`,
 * plus the NON-persisted payload that row is rendered from.
 *
 * see docs/knowledge/conventions/dsh-plugin-authoring.md
 *
 * @module @mstar-harness/dsh
 */

import type { ContextFormed } from '@deepseek-ai/dsh-llm'
import type { EnforcementFlag } from '@mstar-harness/engine/kernel'

/**
 * `MessageSourceMap` is merge-extensible and each producer declares its own
 * `kind` in its own module (dsh-agent's `model-selection` is the shipped
 * precedent); this is the engine-status catalog producer's declaration.
 *
 * see docs/knowledge/conventions/dsh-plugin-authoring.md
 */
declare module '@deepseek-ai/dsh-llm/types' {
  interface MessageSourceMap {
    /**
     * Engine-status catalog attribution; readers preserve the content without this producer,
     * and the kind imposes no validation, replay, or authority requirement on other readers.
     * @persistenceAttribution
     * see docs/knowledge/conventions/dsh-plugin-authoring.md
     */
    'mstar-engine': { kind: 'mstar-engine' } & ContextFormed
  }
}

/**
 * The ONE unified engine-status catalog row's `source`: the plugin's
 * producer-owned kind with a CLOSED member set — exactly these two keys,
 * never a third.
 *
 * dsh session-format V4 refuses the retired `{ kind: 'plugin', plugin }`
 * wrapper at message admission, so the kind itself identifies the producer
 * and `form: 'catalog'` declares the row's context form. Everything the row
 * publishes about the workspace lives in
 * {@link MstarEngineStatusPayload}, which never rides `source`.
 *
 * Read compatibility for PERSISTED logs (not a code-compat layer): rows
 * written by released builds carry the old wrapper in their V3 session logs,
 * and the V3→V4 migration lifts them to `{ kind: 'plugin:mstar-engine',
 * form: 'catalog' }` (or `plugin:mstar-engine-status` for the pre-rename
 * identity). The panel's anchor reader accepts both migrated kinds.
 */
export interface MstarEngineStatusSource {
  readonly kind: 'mstar-engine'
  readonly form: 'catalog'
}

/**
 * The engine-status payload the model-facing row is rendered from — the
 * facts the catalog publishes BESIDE the prose (a consumer presenting the row
 * must not re-parse the `<mstar_engine_status>` block, whose framing exists
 * for the model). Deliberately NOT persisted on the message `source`: the
 * source is the closed attribution tuple above, and a released session-format
 * edge refuses extra `source` members.
 */
export interface MstarEngineStatusPayload {
  /**
   * The unified mstar version: the `@mstar-harness/dsh` plugin package
   * version, which the single-version invariant pins to the bundled engine.
   * see packages/dsh/README.md
   */
  readonly version: string
  readonly harnessDir: string | null
  readonly enforcement: EnforcementFlag
  readonly iteration?: MstarIterationGateView
  readonly state: MstarHarnessState | null
}

/** JSON projection of one engine `ValidationResult` (lossless — `fix` omitted when absent). */
export interface IterationGateViolationView {
  severity: 'critical' | 'high' | 'medium' | 'low' | 'nit'
  code: string
  message: string
  fix?: string
}

/** JSON projection of one engine gate (`GateResult`). */
export interface IterationGateListView {
  ok: boolean
  violations: IterationGateViolationView[]
}

/**
 * JSON projection of the engine `PhaseGateResult` (snake_case to match the
 * model-facing tool vocabulary of the CLI's `mstar iteration next` — the
 * tool result shape reused verbatim by the pre-step catalog row).
 */
export interface IterationGateView {
  transition: 'phase-2-execute' | 'phase-3-close'
  all_plans_done: boolean
  ok: boolean
  entry: IterationGateListView
  exit: IterationGateListView
  violations: IterationGateViolationView[]
}

/** The iteration phase-gate section of the unified engine-status row. */
export interface MstarIterationGateView {
  readonly iterationId: string
  readonly compassPath: string
  readonly gate: IterationGateView
  /**
   * The steering compass frontmatter `status` (`'active' | 'locked'`);
   * omitted when absent (lossless JSON: `Session.append` rejects
   * undefined-valued properties), so old catalog rows keep compiling.
   * see packages/dsh/tests/catalog.spec.ts
   */
  readonly compassStatus?: 'active' | 'locked'
}

/** One registered plan row of the harness-state digest (id + status + completion date). */
export interface HarnessPlanView {
  readonly id: string
  readonly status: string
  /**
   * The ACTIVE plan row `done_at` (trimmed); missing/empty projects to `null`
   * — never an `undefined` property (lossless JSON).
   * see packages/dsh/tests/catalog.spec.ts
   */
  readonly doneAt: string | null
  readonly iterationRefs: string[]
}

/**
 * One open issue of the harness-state digest. `id` is the issue authority's own
 * id (`I-000001` — the actionable handle for `mstar issue show`). `planId` stays
 * the display's plan-linkage slot but is EMPTY for store-backed findings: an
 * issue is plan-independent (issue contract §6) and its plan/iteration/PR links
 * are provenance, not a register bucket — the digest never guesses one.
 */
export interface ResidualFindingView {
  readonly planId: string
  readonly id: string
  readonly severity: string
  readonly title: string
}

/** Open-issue counts by severity (non-zero severities only). */
export type HarnessResidualSeverity = 'critical' | 'high' | 'medium' | 'low' | 'nit'

/** Open-issue counts by severity (non-zero severities only). */
export interface HarnessResidualView {
  readonly severity: HarnessResidualSeverity
  readonly count: number
}

/**
 * Where the workspace-state digest's open-item facts came from, and whether
 * that read was whole. `kind: 'store'` means the issue rollup AND the knowledge
 * document digest were read (issues from the collaboration authority, knowledge
 * from discovery); `'unavailable'`
 * means that authority could not serve them (absent / staged / unreadable /
 * below-floor runtime) and `diagnostic` carries the refusal verbatim — never an
 * empty "no findings" rollup. `projection` is the read envelope's own
 * projection freshness (current | stale | unavailable), so a stale projection
 * is disclosed instead of being sold as current; `null` when no envelope was
 * read. `completeness`/`asOf` are that envelope's collaboration observation
 * for the rollup's own scope — projection health never stands in for them.
 *
 * ABSENT when a build ran without a store read (the synchronous
 * `buildCatalogPayload` callers — the `mstar:engine-status` context provider,
 * whose slim summary renders no open-item facts at all).
 */
export interface StoreFactsView {
  readonly kind: 'store' | 'unavailable'
  readonly projection: 'current' | 'stale' | 'unavailable' | null
  readonly storeRevision: number | null
  readonly completeness: 'complete' | 'partial' | 'unavailable' | null
  readonly asOf: string | null
  readonly diagnostic: string | null
}

/** One plan row's own recorded writable scope (worktree + branch). */
export interface HarnessRowScopeView {
  readonly planId: string
  readonly workingBranch: string
  readonly worktreePath: string | null
}

/**
 * Whether the store-backed milestone rollup answered or could not be read.
 * `present` covers an empty set — a store with no milestones is a successful
 * read, not a missing source; `unavailable` carries an actionable read failure
 * in `diagnostic`.
 */
export interface MilestoneSourceView {
  readonly kind: 'present' | 'unavailable'
  readonly diagnostic: string | null
}

/**
 * The catalog's workflow selection result (compass v3.0.0 § Catalog
 * selection rule): the lifecycle the state section aggregates, resolved by
 * the locked binding order — row scope (a plan row's `metadata.worktree_path`
 * containing the session cwd) → cwd (a
 * `control_worktree_path` containing it) → the session's durable
 * `selectedWorkflowId` → the only active entry. `terminal` = the latest
 * terminal snapshot by mtime (history view; reachable only when the active
 * registry is EMPTY); `error` = a clear selection failure (v1/unmigrated
 * root, no snapshots, or N>1 active lifecycles with no binding — then
 * `activeWorkflowIds` carries the picker rows) — never a root v1 read and
 * never the registry's first entry. Structured and panel-renderable (not
 * only a log line).
 */
export type WorkflowSelectionView =
  | {
      readonly kind: 'active'
      readonly workflowId: string
      /** Harness-relative workflow dir (e.g. `workflows/<id>`). see packages/dsh/tests/catalog.spec.ts */
      readonly dir: string
      readonly warning?: { readonly code: string; readonly message: string }
    }
  | {
      readonly kind: 'terminal'
      readonly workflowId: string
      readonly dir: string
    }
  | {
      readonly kind: 'error'
      readonly code: string
      readonly message: string
      readonly activeWorkflowIds?: readonly string[]
    }

/**
 * The workspace-state digest section of the unified engine-status row: the
 * plan registry, open residual counts and detail, branch/policy anchors and
 * row scopes, the milestone rollup, the knowledge document digest, the steering
 * compass direction one-liner and the agent-flow ledger view. All fields come
 * from the same per-workspace cached build as the rest of the row (one ACTIVE
 * execution graph / compass / document-listing read per cache refresh — the
 * TTL-bounded staleness tradeoff documented on
 * `buildCatalogPayload`).
 */
export interface MstarHarnessState {
  readonly selection: WorkflowSelectionView
  /**
   * The selected workflow snapshot's top-level `type` (`plan` / `iteration`),
   * loose `string`; missing/empty → `null` and `null` on selection error.
   * see packages/dsh/tests/catalog.spec.ts
   */
  readonly workflowType: string | null
  /**
   * The selected workflow snapshot's lifecycle `status` (`running` / `paused`;
   * a terminal word for a stale-but-registered entry).
   * see packages/dsh/tests/catalog.spec.ts
   */
  readonly workflowStatus: string | null
  /** Registered plan rows (`plan_id`/`id` + `status`), in snapshot `plans[]` order. see packages/dsh/tests/catalog.spec.ts */
  readonly plans: readonly HarnessPlanView[]
  readonly residuals: readonly HarnessResidualView[]
  /** see packages/dsh/src/gates/catalog.ts - Store-authoritative milestone names in deterministic catalog order, ordinal order within each milestone. Always-present (lossless). */
  readonly milestones: readonly string[]
  /** see packages/dsh/src/gates/catalog.ts - Whether the store-backed milestone rollup answered or could not be read. Always-present (lossless), including the explicit verdict. */
  readonly milestoneSource: MilestoneSourceView
  /**
   * Open issue detail rows, in the issue authority's order and capped at 10;
   * `null` when the store could not be read, `[]` when it was read and empty.
   * see packages/dsh/tests/harness-state.spec.ts
   */
  readonly residualFindings: readonly ResidualFindingView[] | null
  /** `metadata.iteration_base_branch` (compass frontmatter fallback), null when absent. see packages/dsh/README.md */
  readonly iterationBaseBranch: string | null
  /** `metadata.target_branch` (compass frontmatter fallback), null when absent. see packages/dsh/README.md */
  readonly targetBranch: string | null
  readonly deliveryHeadRef: string | null
  /** `metadata.push_policy`, null when absent. see packages/dsh/README.md */
  readonly pushPolicy: string | null
  /** `metadata.worktree_mode`, null when absent. see packages/dsh/README.md */
  readonly worktreeMode: string | null
  readonly deliveryWorktreePath: string | null
  readonly rowScopes: readonly HarnessRowScopeView[]
  readonly knowledge: { readonly docCount: number; readonly categories: readonly string[] } | null
  readonly storeFacts?: StoreFactsView
  readonly direction: string | null
  /**
   * Actual subagent flow evidence (the agent-flow ledger read): the latest
   * events (≤50) plus a role × outcome summary; `null` when the ledger is
   * missing or unreadable.
   * see docs/knowledge/architecture-patterns/dsh-agent-flow-ledger.md
   */
  readonly agentFlow: AgentFlowView | null
}

/**
 * One agent-flow ledger event in the catalog view. Optional fields (dispatch/
 * settle + the W-B2 `workflow-*` kinds) are OMITTED — never
 * `undefined`-valued properties; `Session.append` rejects non-lossless JSON
 * (the `iterationViolationView` omit pattern).
 * see docs/knowledge/architecture-patterns/dsh-agent-flow-ledger.md
 */
export interface AgentFlowEventView {
  readonly ts: number
  readonly kind: 'dispatch' | 'settle' | 'subagent-link' | 'workflow-run' | 'workflow-agent' | 'workflow-run-end' | 'workflow-verdict'
  readonly agent: string | null
  readonly role: string
  readonly planId: string | null
  readonly taskId: string | null
  readonly taskCategory: string | null
  readonly verdict?: 'ok' | 'advisory' | 'denied' | 'ask'
  readonly hard?: boolean
  readonly outcome?: 'ok' | 'error' | 'denied'
  readonly durationMs?: number | null
  readonly paired?: boolean
  readonly runId?: string
  readonly name?: string
  readonly seq?: number
  readonly label?: string
  readonly phase?: string
  readonly childId?: string
  readonly taskRef?: string
  readonly stopReason?: 'completed' | 'cancelled' | 'error'
  readonly tool?: 'workflow' | 'ralph'
  readonly workflow?: string
  readonly objective?: string
  readonly mode?: 'off' | 'warn' | 'ask' | 'hard'
  readonly code?: string
  readonly callId?: string
}

/**
 * The projected catalog view of the explicit unresolved-continuation marker
 * (the unresolved-continuation projection): a NONTERMINAL `continuation` row —
 * NOT a settle. A member of {@link AgentFlowView}'s event window ADDITIVELY:
 * every existing event view keeps its shape, and the client projection guards
 * each field read, so the added kind is a data member of the wire — not a
 * union break.
 */
export interface AgentFlowContinuationEventView {
  readonly ts: number
  readonly kind: 'continuation'
  readonly agent: string | null
  readonly role: string
  readonly planId: string | null
  readonly taskId: string | null
  /** Always null — the identity is the DISPATCH's. see docs/knowledge/architecture-patterns/dsh-agent-flow-ledger.md */
  readonly taskCategory: null
  readonly callId: string | null
  readonly state: 'unresolved'
  readonly reason: string
}

/** One role × outcome count of the agent-flow summary (count desc). */
export interface AgentFlowSummaryRow {
  readonly role: string
  readonly outcome: string
  readonly count: number
}

/** The catalog's agent-flow evidence: latest events first (≤ limit) + summary. The event element is the FULL projected union — dispatch/settle/workflow/link rows AND the nonterminal `continuation` rows the runtime emits (a typed consumer narrows per kind; no cast, no unsafe reads). */
export interface AgentFlowView {
  readonly events: readonly (AgentFlowEventView | AgentFlowContinuationEventView)[]
  readonly summary: readonly AgentFlowSummaryRow[]
}
