/**
 * Host adapter — the plugin's engine `HostAdapter` implementation (`host:
 * 'dsh'`), the host-facing facade over the gate internals.
 *
 * The adapter owns the SHARED status/dispatch gate cores (`statusGate` /
 * `dispatchGate` — the SAME validation paths the fs-intent listeners and the
 * `tools/pre-execute` listener run) plus the optional host hooks
 * (`beforeStatusWrite` / `beforeDispatch` / `beforeMerge`), so host hooks and
 * in-plugin gates share ONE code path. The status and dispatch modules import
 * only the `DshHostAdapter` TYPE from this module (erased at runtime — no
 * cycle; the adapter imports their values at runtime).
 *
 * Module boundary: no barrel — the entry imports by explicit relative path;
 * public exports (`DshHostAdapter`, `DshHostAdapterOptions`) are re-exported
 * verbatim by the entry.
 *
 * see docs/specs/architecture/store-authority.md
 */
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { Service, type Context } from '@deepseek-ai/cordis'
import { applyEnforcement, validateIntegrationMergeLease } from '@mstar-harness/engine/kernel'
import { assignmentFrontmatterParse, readAssignmentSource } from '@mstar-harness/engine/workflow'
import type {
  AssignmentFields,
  DocumentFrontmatterError,
  FrontmatterEntry,
  GateResult,
  HostAdapter,
  IntegrationMergeLease,
  ValidationResult,
} from '@mstar-harness/engine/kernel'
import type { AssignmentSourceResult } from '@mstar-harness/engine/workflow'
import type { ToolExecution } from '@deepseek-ai/dsh-tools'
import { sessionHintOf } from './_shared.ts'
import type { HarnessResolver, Config, SessionHintRead } from './_shared.ts'
import { readWorkflowSessionBinding } from '../engine-status-store.ts'
import { harnessDocKindOfTarget, validateStatusDoc, validateStatusValue, type HarnessDocKind } from './status.ts'
import { storeAuthorityRefusals } from './store-authority.ts'
import { readExecutionWorkflowSource } from './workflow-selection.ts'
import type { SessionHint } from './workflow-selection.ts'
import { DEFAULT_DISPATCH_TOOLS, TEAM_DISPATCH_TOOLS } from './dispatch.ts'
import { assignmentTextFromFields, isAssignmentShaped, planIdOfEntries, resolveDispatchHard } from './dispatch-assignment.ts'
import { dispatchGateCore, hasTerminalRefusal } from './dispatch-core.ts'
import { leaseGateViolations } from './dispatch-lease.ts'
import { recordDispatch, recordWorkflowVerdict as appendWorkflowVerdict, AGENT_FLOW_LOGGER } from './agent-flow.ts'
import type { AgentFlowPairing, WorkflowVerdictInput } from './agent-flow.ts'
import { teamServicePresent } from './team-identity.ts'
// P-c first-seen ask cache :
// apply-scoped, owned here (constructed with the adapter) so the dispatch
// gate and tests share ONE instance per plugin apply. workflow-policy
// imports `WorkflowGateInput` from dispatch-workflow.ts type-only — no
// runtime cycle.
import { WorkflowAskCache } from './workflow-policy.ts'
/** Logger label for the host adapter (dsh logger naming: `<scope>/<subject>`). */
const HOST_LOGGER = 'mstar/host-adapter'

/**
 * No-steal comparison for the integration merge lease: the passed lease and
 * the snapshot-stored lease must agree on every identity field (holder,
 * claimed_at, plan_id, source_branch, target_branch). `session_label` is
 * descriptive only and never part of the identity.
 */
function mergeLeasesMatch(left: unknown, right: unknown): boolean {
  const a = (left as Record<string, unknown> | null | undefined) ?? {}
  const b = (right as Record<string, unknown> | null | undefined) ?? {}
  return ['holder', 'claimed_at', 'plan_id', 'source_branch', 'target_branch'].every((key) => a[key] === b[key])
}
/** Options for {@link DshHostAdapter}. */
export interface DshHostAdapterOptions {
  /**
   * The per-workspace `{HARNESS_DIR}` resolver (explicit config wins; the
   * probe never starts from the process cwd). The exec-bound gate paths
   * resolve per the calling session's workspace.
   */
  readonly resolver: HarnessResolver
  /** The plugin Config the gates resolve enforcement + anti-recursion binding from. */
  readonly config: Config
  /**
   * The apply-scoped agent-flow pairing store (created by the entry `apply`,
   * shared with the settle listener): passed to `recordDispatch` so an
   * exec-bound dispatch registers `callId → dispatchRef` for the later
   * post-execute settle pairing. Absent (host-adapter tests / direct
   * construction) → no pairing registration (record-only).
   * see docs/knowledge/architecture-patterns/dsh-agent-flow-ledger.md
   */
  readonly pairing?: AgentFlowPairing
  /**
   * The P-c first-seen ask cache (workflow name → resolved decision),
   * apply-scoped. Absent (the entry relies on this default — `index.ts`
   * constructs the adapter without it) → the constructor builds ONE cache per
   * adapter per apply, shared by the gate and any answerer integration via
   * the readonly property. An explicit instance may be passed to share a
   * specific cache (host-adapter tests / direct construction).
   * see docs/knowledge/architecture-patterns/dsh-workflow-gate-implementation.md
   */
  readonly workflowAskCache?: WorkflowAskCache
  /**
   * Log sink for `HostAdapter.log`. Defaults to the dsh ctx logger scoped
   * `mstar/host-adapter` (dsh logger naming: `<scope>/<subject>`).
   */
  readonly log?: (level: 'info' | 'warn' | 'error', msg: string) => void
}

/**
 * The plugin's `HostAdapter` implementation (engine `host.ts` type-only
 * contract) — the HOST-FACING facade over the gate
 * internals: `host: 'dsh'`, `log` → dsh ctx logger, and the optional hooks
 * wired to the SAME code paths the in-plugin gates use, so host hooks and
 * gates share ONE validation path:
 *
 * - `beforeStatusWrite(path, doc)` — validates the incoming document when
 *   the host provides it (the write's content — the opencode consumer
 *   convention for this engine hook), else the current on-disk document at
 *   `path` via the gate's single-read `validateStatusDoc` semantics (missing
 *   file = first create = pass). The path is classified against the resolved
 *   harness dir (v2 root / workflow snapshot — the
 *   `harnessDocKindOfTarget` shape) and validated with the MATCHING
 *   engine validator; non-coordination paths pass. Both inputs flow through
 *   `validateStatusValue` — the same pipeline the fs-intent gate runs, so
 *   codes match by construction. Returns the FIRST violation: the engine
 *   hook shape is one `ValidationResult`; the gate's full violation list
 *   stays available on the fs-intent slot.
 * - `beforeDispatch(assignment)` — the dispatch gate validation path
 *   (engine `composeDispatchGate` — fields + branch gate + anti-recursion —
 *   plus worktree L1/L2 checks; read-only roles skip the branch gate). The lease gate
 *   stays listener-side: it binds the ToolExecution context (session id)
 *   this hook's contract does not carry. The parsed `AssignmentFields` form
 *   is normalized to the engine's own header grammar (lossless — the
 *   parsers read exactly these labels) and gated through the same text path.
 *   Enforcement is applied like the listener (opencode parity): the
 *   returned GateResult carries `hardBlocked` so a refusal-capable host can
 *   refuse the dispatch. On an ACTIVE/unreadable execution authority the
 *   registration selection's legacy file route is never read: the hook
 *   refuses with the engine's own code first.
 * - `beforeMerge(lease)` — thin wrapper over the engine
 *   `validateIntegrationMergeLease` plus the no-steal comparison against the
 *   ACTIVE snapshot's recorded lease.
 */
export class DshHostAdapter extends Service implements HostAdapter {
  /** Engine host identity (`HostId` union). */
  readonly host = 'dsh' as const

  private readonly resolver: HarnessResolver
  private readonly config: Config
  private readonly pairing: AgentFlowPairing | undefined
  /**
   * The P-c first-seen ask cache (apply-scoped with the adapter: the dispatch gate reads it
   * through `gateDispatch`, and tests/answerer integrations reach the same
   * instance via `ctx.dshHostAdapter.workflowAskCache`. Dies with the
   * fiber (no module-level reference — an HMR reload starts a fresh cache).
   */
  readonly workflowAskCache: WorkflowAskCache
  private readonly logSink: (level: 'info' | 'warn' | 'error', msg: string) => void

  constructor(ctx: Context, options: DshHostAdapterOptions) {
    // Provided as a dsh service (`ctx.dshHostAdapter`, same convention as
    // `ctx.dshMstar`): construction self-registers on the fiber.
    super(ctx, 'dshHostAdapter')
    this.resolver = options.resolver
    this.config = options.config
    this.pairing = options.pairing
    this.workflowAskCache = options.workflowAskCache ?? new WorkflowAskCache()
    this.logSink = options.log ?? ((level, msg) => {
      const logger = ctx.logger(HOST_LOGGER)
      if (level === 'warn') logger.warn(msg)
      else if (level === 'error') logger.error(msg)
      else logger.info(msg)
    })
  }

  /**
   * `HostAdapter.log` — the adapter's own reporting channel (the gates keep
   * their scoped loggers; this is the host-facing sink).
   * @param level - log level.
   * @param msg - message.
   */
  log(level: 'info' | 'warn' | 'error', msg: string): void {
    this.logSink(level, msg)
  }

  /**
   * Shared status-gate core (plugin-internal): the fs-intent listeners and
   * the `beforeStatusWrite` on-disk fallback route through this method —
   * ONE validation code path, kind-dispatched (v2 root / workflow snapshot
   *   — the matching engine validator per
   * {@link validateStatusValue}). Missing file = first create = pass (the
   * intent waterfall carries no incoming content, so the vetoable signal is
   * the pre-write on-disk state). ASYNC: the snapshot kind's findings-cleanup
   * extension reads the issue store (the engine's async domain boundary).
   * @param path - the canonical coordination-document path (the caller
   * classifies it against the resolved harness dir).
   * @param kind - the target's {@link HarnessDocKind}.
   * @param harnessDir - the resolved `{HARNESS_DIR}` (the store context of
   * the snapshot kind's cleanup extension).
   * see docs/knowledge/architecture-patterns/host-gate-post-state-validation.md
   */
  async statusGate(path: string, kind: HarnessDocKind, harnessDir: string | null): Promise<GateResult> {
    if (!existsSync(path)) return { ok: true, violations: [] }
    return await validateStatusDoc(path, kind, harnessDir)
  }

  /**
   * Derive the carrying session's workflow-selection hint for one event
   * (D4): the structural identity read off the agent (`session.header.cwd` /
   * `session.header.id`) folded with this session's DURABLE binding preference
   * from the engine-status store. Both gate reads and ledger writes route through
   * this ONE derivation, so a session is attributed consistently within a
   * single decision.
   *
   * The store is the plugin's only durable picker state, and it is read at
   * THIS composition edge: `dispatch-core.ts` (and the writers in `agent-flow.ts`)
   * receive plain hints and never touch the store — no circular
   * `agent-flow → store → agent-flow` import.
   *
   * Degrades honestly, never with a fabricated hint:
   * - no session at all (exec-less hook / agent stub) → `ok` without a hint,
   *   so the automatic rungs miss and only a unique active lifecycle
   *   resolves;
   * - a session without both id AND cwd → `ok` with what IS known (the
   *   lease/cwd rungs and the unique-active case still work — only the
   *   durable pick needs the session key);
   * - an unreadable/refused/cwd-mismatched binding record → `unavailable`
   *   (reported once through the adapter's log), so the callers keep the
   *   structural evidence for GATE validation but write no ledger row.
   * @param agent - the event's agent (`exec.agent`), structural read.
   */
  sessionHintFor(agent: unknown): SessionHintRead {
    const identity: SessionHint | undefined = sessionHintOf(agent)
    if (identity === undefined) return { kind: 'ok' }
    const { sessionId, cwd } = identity
    if (sessionId === undefined || cwd === undefined) return { kind: 'ok', hint: identity }
    const harnessDir = this.resolver.forAgent(agent)
    if (harnessDir === null) return { kind: 'ok', hint: identity }
    const read = readWorkflowSessionBinding(harnessDir, sessionId, cwd)
    if (read.kind === 'unavailable') {
      this.log(
        'warn',
        `session ${sessionId}: workflow selection binding ${read.reason} — attribution paused (no ledger write for this call)`,
      )
      return { kind: 'unavailable', reason: read.reason, hint: identity }
    }
    const selectedWorkflowId = read.binding?.selectedWorkflowId
    return {
      kind: 'ok',
      hint: selectedWorkflowId === undefined ? identity : { ...identity, selectedWorkflowId },
    }
  }

  /**
   * Shared dispatch-gate core (plugin-internal): the `tools/pre-execute`
   * listener and `beforeDispatch` route through this method — ONE
   * validation code path (field gate + anti-recursion + branch gate +
   * worktree L1/L2 checks; read-only roles skip the branch gate). The
   * listener passes `exec` so the lease gate (ToolExecution-bound: session
   * id, in-flight call) joins the same verdict; the host hook has no exec
   * context and therefore no calling session, so its anti-recursion caller is
   * always EMPTY — an explicit `dispatchBinding` is a ROOT-session identity and
   * is never inherited by that path, which fails closed with
   * `dispatch.anti-recursion.empty-binding` while still covering the
   * field/branch/worktree checks.
   * @param prompt - the Assignment text (engine header grammar).
   * @param exec - the in-flight delegation tool call (listener path only).
   * @param hard - the caller's ONE `resolveDispatchHard` resolution: passed in so the record block and
   * the caller's enforcement decision share a single compass resolution;
   * when omitted (external callers) the adapter resolves it itself.
   * @param hintRead - the caller's already-derived hint read (the
   * `tools/pre-execute` listener derives it once and shares it with the
   * workflow branch); omitted → derived here from `exec.agent`.
   * @param preResolved - the caller's ONE source resolution for this dispatch;
   * omitted → resolved here.
   * @param preEntries - the caller's ONE parse of that resolved document
   * ({@link assignmentFrontmatterEntries}), reused by the plan-id hint, the
   * worktree checks, the read-only-role read and the composition;
   * `null` (unparseable block) is a reuse too — the schema layer reports the
   * refusal. Omitted → parsed here.
   * @param preParseError - the structured refusal behind `preEntries: null`
   * ({@link assignmentFrontmatterParse}), carried into the composition so the
   * schema layer reports the line-numbered cause WITHOUT re-parsing the
   * rejected block. Omitted with a caller-supplied `null` → the schema layer
   * re-parses, as a host that kept no diagnostic always has.
   * @param extraViolations - caller-side violations merged into the verdict
   * BEFORE the ledger record, so a terminal spawn-target refusal still writes
   * its denied dispatch row.
   * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
   */
  async dispatchGate(prompt: string, exec?: ToolExecution, hard?: boolean, hintRead?: SessionHintRead, preResolved?: AssignmentSourceResult, preEntries?: Map<string, FrontmatterEntry> | null, preParseError?: DocumentFrontmatterError | null, extraViolations: readonly ValidationResult[] = []): Promise<GateResult> {
    const harnessDir = this.resolver.forAgent(exec?.agent)
    const session = hintRead ?? this.sessionHintFor(exec?.agent)
    const hint = session.hint
    // compass — the ONE resolution PER DISPATCH: an `Assignment file:
    // <abs>` pointer resolves exactly once, HERE (or at the caller, which
    // hands its own result in via `preResolved`), BEFORE the first
    // asynchronous step. The resolution RESULT — never a re-read of the
    // source — is what the plan-id hint, the workflow selection, the
    // enforcement resolution, the core, the lease gate and the ledger
    // record consume, so a source file swapped mid-dispatch cannot split
    // the decision from the record. On success the resolved document feeds
    // every stage verbatim (never the raw carrier: a document containing a
    // standalone `Assignment file:` line would reparse as another pointer
    // or an ambiguous input downstream); on refusal the same refusal is
    // the single verdict — the core reports it terminal, the lease adds
    // nothing, no workflow selection runs, and no ledger row is written
    // for the unresolved input. The Assignment names its plan row, and
    // that row belongs to exactly one ACTIVE lifecycle — evidence the
    // shared source must be resolved WITH, not ahead of: several active
    // lifecycles with no discriminating cwd is the ordinary
    // parallel-worktree case, not an unverifiable dispatch.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const assignmentSource = preResolved ?? readAssignmentSource(prompt, { harnessDir })
    const text = assignmentSource.ok ? assignmentSource.text : prompt
    // ONE parse per dispatch: the caller's (the listener parses before it
    // resolves enforcement), else this method's — the plan id needs it before
    // the core runs. The same entries then feed the plan id, the L1/L2
    // worktree checks, the read-only-role read and every composition leg
    // downstream; a failed parse keeps ITS diagnostic (`parseError`) instead
    // of a second read of the rejected block.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const parse = preEntries === undefined ? assignmentFrontmatterParse(text) : { entries: preEntries, parseError: preParseError ?? null }
    const entries = parse.entries
    const planId = assignmentSource.ok ? planIdOfEntries(entries) : undefined
    const selectionHint = planId === undefined ? hint : { ...hint, planId }
    const activeSource = harnessDir !== null && assignmentSource.ok && isAssignmentShaped(text)
      ? await readExecutionWorkflowSource({ harnessDir }, selectionHint)
      : undefined
    const { violations, writable } = await dispatchGateCore(this.config, harnessDir, text, assignmentSource, exec?.agent, hint, activeSource, { entries, planId, parseError: parse.parseError })
    violations.push(...extraViolations)
    if (exec !== undefined) {
      violations.push(...await leaseGateViolations(harnessDir, writable, assignmentSource, { entries, planId }, selectionHint, activeSource))
    }
    // Agent-flow ledger — the ONE recording point for both dispatch paths
    // (this shared core sits behind the `tools/pre-execute`
    // listener AND the host `beforeDispatch` hook). Recorded UNCONDITIONALLY
    // for Assignment-shaped text (verdict derivation covers clean / advisory
    // / hard deny) and advisory-only: `recordDispatch` is fully
    // try/catch-contained and this belt-and-braces guard keeps a ledger bug
    // from ever reaching the gate. The SHAPE GUARD lives here too: the listener path guards before calling, and the exec-less
    // host-hook path must stay equally silent for non-Assignment text — no
    // phantom records on either surface.
    // The apply-scoped `pairing` rides along: an exec-bound record registers
    // `callId → dispatchRef` inside `recordDispatch`, so the later
    // `tools/post-execute` for the same call can settle with the same
    // identity; the exec-less host-hook path has no callId → no pairing.
    // The hint carries which lifecycle this session writes under; an
    // UNREADABLE binding record skips the write entirely (the assignment
    // still gates, but no row is attributed to a session whose record cannot
    // be trusted — and no pairing is created, so no settle can be
    // synthesized for a dispatch that was never admitted).
    // The parsed document must also DECLARE its front matter: an opening
    // fence that never closes is refused by the schema
    // (`document.frontmatter.absent`), so nothing in it is a declaration —
    // recording the role/category the entries parser read from that
    // undeclared block would attribute the row to fields no document
    // declared. The verdict is the evidence; the ledger re-reads
    // nothing.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    if (harnessDir !== null && session.kind === 'ok' && assignmentSource.ok && isAssignmentShaped(text)
      && !violations.some((violation) => violation.code === 'document.frontmatter.absent')) {
      const source = activeSource
      if (source?.kind === 'active') {
        try {
          recordDispatch({
            harnessDir,
            exec,
            prompt: text,
            assignmentSource,
            // The dispatch's ONE parse and its derived plan id: the
            // ledger reads the decision's map — entries `null` (malformed
            // YAML) stays final and the gate's schema layer keeps carrying
            // the structured diagnostic.
            // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
            entries,
            planId,
            violations,
            hard: hard ?? resolveDispatchHard(harnessDir, this.config, text, entries),
            pairing: this.pairing,
            workflowId: source.workflowId,
            resolvedWorkflowDir: join(harnessDir, source.dir),
            selectedGeneration: { storeId: source.storeId, epoch: source.epoch },
            // Team carriers record only while the optional team service (the
            // board/inbox surface) is mounted — member identity comes from
            // `ctx.get('subagents')`, not from that service; both channels'
            // names are pairing-eligible, an unknown/custom exec-bound name
            // records its row but registers no pairing entry (item: a name the
            // settle seam declines leaves no in-memory state behind).
            teamPresent: teamServicePresent(this.ctx),
            pairingTools: [...(this.config.dispatchTools ?? [...DEFAULT_DISPATCH_TOOLS]), ...Object.keys(TEAM_DISPATCH_TOOLS)],
          })
        } catch (error) {
          this.ctx.logger(AGENT_FLOW_LOGGER).error(
            `agent-flow dispatch record failed (contained — dispatch proceeds): ${(error as Error).message}`,
          )
        }
      }
    }
    return { ok: violations.length === 0, violations }
  }

  /**
   * Record one workflow/ralph gate verdict row (the durable ledger row for
   * every gated workflow/ralph call: verdict + metaName/objective + mode,
   * via the ledger record path). `gateWorkflow` routes the record through
   * this adapter method so dispatch-workflow-branch.ts stays free of a runtime agent-flow
   * import (the ledger imports dispatch helpers — the adapter is the
   * acyclic junction, the same role it plays for `dispatchGate`). The
   * underlying record is fully try/catch-contained (a failing ledger write
   * logs and never reaches the gate) — this method never throws.
   * @param input - the gate's decision identity (harness dir + tool +
   *   workflow/objective + mode + verdict + code).
   * see docs/knowledge/architecture-patterns/dsh-agent-flow-ledger.md
   */
  recordWorkflowVerdict(input: WorkflowVerdictInput): void {
    appendWorkflowVerdict(input)
  }

  /**
   * `HostAdapter.beforeStatusWrite` — see the class doc for the doc-first /
   * on-disk-fallback semantics, now KIND-DISPATCHED: the path is classified
   * against the resolved harness dir (`harnessDocKindOfTarget` — root
   * status.json / workflow snapshot)
   * and validated with the matching engine validator
   * (`validateStatusValue`). The store-authority paths are decided
   * BEFORE that classification and refuse in BOTH enforcement modes — a hand
   * write of the store database (`store.direct-write-refused`) or of a
   * retired/unreadable coordination document (`execution.direct-write-refused` /
   * `store.authority-unavailable`) is an authority invariant, not a document
   * judgment. Other non-coordination paths (unclassifiable) still pass.
   * Never throws; a failing gate maps to its FIRST violation
   * (severity/code/message/fix preserved — failing gates always
   * carry ≥1 violation), a passing gate to
   * `host.beforeStatusWrite.ok` (the engine test convention for this hook).
   * @param path - the coordination-document target path.
   * @param doc - the document about to be written (undefined → validate the
   * on-disk document at `path`).
   * see docs/specs/architecture/store-authority.md
   */
  async beforeStatusWrite(path: string, doc: unknown): Promise<ValidationResult> {
    const harnessDir = this.resolver.forWorkspace(undefined)
    const kind = harnessDir === null ? null : harnessDocKindOfTarget(harnessDir, path)
    const authorityRefusals = await storeAuthorityRefusals({
      resolvedHarnessDir: harnessDir,
      directKind: kind,
      rawPath: path,
    })
    if (authorityRefusals.length > 0) {
      const first = authorityRefusals[0]!
      return { ok: false, severity: first.severity, code: first.code, message: first.message, fix: first.fix }
    }
    if (kind === null) {
      // Not a canonical harness coordination document — nothing to gate.
      return { ok: true, severity: 'low', code: 'host.beforeStatusWrite.ok', message: `status write to ${path} validated` }
    }
    const gate = doc !== undefined ? await validateStatusValue(doc, kind, harnessDir) : await this.statusGate(path, kind, harnessDir)
    if (!gate.ok) {
      const first = gate.violations[0]!
      return { ok: false, severity: first.severity, code: first.code, message: first.message, fix: first.fix }
    }
    return { ok: true, severity: 'low', code: 'host.beforeStatusWrite.ok', message: `status write to ${path} validated` }
  }

  /**
   * `HostAdapter.beforeDispatch` — the dispatch gate validation path (see
   * the class doc). Accepts the raw Assignment text (full fidelity: the
   * `Enforcement` header field participates in enforcement resolution) or the
   * parsed `AssignmentFields` (engine-typed hook input; normalized to the
   * engine's header grammar before gating). Returns the enforced GateResult
   * — `hardBlocked` mirrors the `tools/pre-execute` deny decision under the
   * same enforcement resolution.
   *
   * @param assignment - raw Assignment text or parsed header fields.
   */
  async beforeDispatch(assignment: AssignmentFields | string): Promise<GateResult> {
    const prompt = typeof assignment === 'string' ? assignment : assignmentTextFromFields(assignment)
    const harnessDir = this.resolver.forWorkspace(undefined)
    // The hook contract carries no exec/session context, so the harness dir
    // resolves to the explicit config or null (never a process-cwd probe) —
    // the exec-bound `tools/pre-execute` listener is the per-workspace path.
    // `hard` resolves ONCE off the RESOLVED document (a pointer's file
    // declares its own enforcement flag) and is shared by the record block
    // (via dispatchGate) and this enforcement decision — no duplicate compass
    // read per dispatch, and the same parse feeds both.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const hookSource = readAssignmentSource(prompt, { harnessDir })
    const hookText = hookSource.ok ? hookSource.text : prompt
    const hookParse = assignmentFrontmatterParse(hookText)
    const hard = resolveDispatchHard(harnessDir, this.config, hookText, hookParse.entries)
    const gate = await this.dispatchGate(prompt, undefined, hard, undefined, hookSource, hookParse.entries, hookParse.parseError)
    const applied = applyEnforcement(gate, { hard })
    // A terminal source refusal is a veto, not an advisory: no enforcement
    // setting can soften the absence of a verified document.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    return hasTerminalRefusal(applied.violations) ? { ...applied, hardBlocked: true } : applied
  }

  /**
   * Validate the supplied merge lease against ACTIVE workflow state when a
   * workflow is selected. File snapshots are never read as an execution source.
   */
  async beforeMerge(lease: IntegrationMergeLease): Promise<GateResult> {
    const violations = [...validateIntegrationMergeLease(lease).violations]
    const harnessDir = this.resolver.forWorkspace(undefined)
    if (harnessDir !== null) {
      const source = await readExecutionWorkflowSource({ harnessDir })
      if (source.kind === 'active') {
        const stored = source.snapshot.integration_merge_lease
        if (stored !== undefined) {
          violations.push(...validateIntegrationMergeLease(stored).violations)
          if (!mergeLeasesMatch(lease, stored)) {
            violations.push({
              ok: false,
              severity: 'high',
              code: 'lease.merge.snapshot-mismatch',
              message: `ACTIVE workflow ${source.workflowId}'s integration lease differs from the lease being reserved`,
              fix: 'merge only under the ACTIVE workflow-recorded integration lease',
            })
          }
        }
      } else if (source.kind === 'unavailable') {
        violations.push({
          ok: false,
          severity: 'high',
          code: source.code,
          message: `${source.message} — the ACTIVE integration merge lease cannot be verified`,
          fix: 'restore the ACTIVE execution authority, then retry the integration merge',
        })
      } else if (
        source.kind === 'error' &&
        !(source.selection.kind === 'error' && source.selection.code === 'workflow.selection.no-active')
      ) {
        violations.push({
          ok: false,
          severity: 'high',
          code: source.selection.kind === 'error' ? source.selection.code : 'workflow.selection.unavailable',
          message: `${source.selection.kind === 'error' ? source.selection.message : 'ACTIVE workflow selection failed'} — the integration merge lease cannot be verified`,
          fix: 'resolve the ACTIVE workflow selection before retrying the integration merge',
        })
      }
    }
    return { ok: violations.length === 0, violations }
  }
}

