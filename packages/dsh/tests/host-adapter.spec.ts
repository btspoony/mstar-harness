/**
 * Task 2 — plugin HostAdapter implementation (host: dsh) (plan
 * ).
 *
 * The adapter is the host-facing facade over the P1 gate internals: the
 * `fs/write-intent` / `fs/edit-intent` / `tools/pre-execute` listeners and
 * the adapter hooks share ONE code path (`statusGate` / `dispatchGate`), so
 * violation codes are identical by construction. Parity is asserted
 * directly: the same input through the real waterfall (the booted plugin's
 * listeners) and through the adapter → the same codes.
 *
 * Hook semantics (documented decisions, see task-2-report.md):
 * - `beforeStatusWrite(path, doc)` validates the INCOMING document when the
 *   host provides it (the opencode consumer convention for this engine hook
 *   — the write's content is the meaningful signal for a direct writer);
 *   with `doc === undefined` it falls back to the current on-disk document
 *   at `path` via the gate's single-read `validateStatusDoc` semantics
 *   (missing file = first create = pass). Both inputs flow through the same
 *   `validateStatusValue` pipeline → same codes as the fs-intent gate.
 * - `beforeDispatch(assignment)` covers the dispatch gate validation path
 *   (validateAssignmentFields + branch gate + anti-recursion; read-only
 *   roles skip the branch gate). The lease gate stays in the
 *   `tools/pre-execute` listener, which owns the ToolExecution context
 *   (session id) — `beforeDispatch` has no exec by contract. The fields
 *   form is normalized to the engine's own header grammar and gated through
 *   the same text path.
 * - `beforeMerge(lease)` is a thin wrapper over the engine
 *   `validateIntegrationMergeLease` (reserve/validate integration merge
 *   lease — the testable subset now; P3 wires the reservation).
 */
import { describe, expect, it, afterEach } from 'bun:test'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import { storeDbPath, type HostAdapter } from '@mstar-harness/engine/kernel'
import { readAssignmentSource } from '@mstar-harness/engine/workflow'
import type { AssignmentFields } from '@mstar-harness/engine/kernel'
import type { IntegrationMergeLease } from '@mstar-harness/engine/kernel'
import type { FsTarget } from '@deepseek-ai/dsh-fs'
import type { PreToolDecision, ToolExecution, ToolExecutionToken } from '@deepseek-ai/dsh-tools'
import { DshHostAdapter, HarnessResolver, type Config } from '../src/index.ts'
import type { DispatchGateAdvisory, StatusGateAdvisory } from '../src/index.ts'
import { useCleanControlRoot, bootApp, VALID_STATUS_V2, seedActiveWorkflow, seedHarness, type BootResult } from './harness.ts'

useCleanControlRoot()
import { readAgentFlow } from '../src/gates/agent-flow.ts'
import { updateWorkflowSessionBinding } from '../src/engine-status-store.ts'

let booted: BootResult | undefined

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
})

/* ---------------------------------- fixtures ---------------------------------- */

/** Fully valid writable Assignment (mirrors the dispatch-gate spec). */
const VALID_WRITABLE = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: feature/dsh-host-adapter
task_budget: S — one focused implementer round
---

## Assignment

Do the thing, evidence-first.
`

/** Writable assignment with no branch form at all (field-gate violation). */
const MISSING_BRANCH = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
---

## Assignment

Do the thing.
`

/** Read-only orientation role — no branch form is legitimate. */
const SCOUT_NO_BRANCH = `---
execute_as: scout
delegation: n/a
task_category: deep
task_budget: XS — one orientation round
---

## Assignment

Survey the codebase, report only.
`

/** Existing-branch form on a default protected branch without an exception. */
const WORKING_BRANCH_MAIN = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: main
---

## Assignment

Do the thing.
`

/** Self-recursion: the Assignment's `Execute as` equals the dispatcher's own role. */
const SELF_RECURSION = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: feature/x
---

## Assignment

Do the thing.
`

/** Working branch on main with a BODY-QUOTED direct-on exception — both paths must ignore the body.*/
const BODY_QUOTED_BRANCH_POLICY = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: main
---

## Assignment

## Task

The task body quotes an example header line:
branch_policy: direct on main — hotfix quoted in the body
`

/** The fields-form equivalent of WORKING_BRANCH_MAIN (parsed input shape). */
const MAIN_FIELDS = {
  executeAs: 'fullstack-dev',
  delegation: 'forbidden',
  taskCategory: 'logic',
  workingBranch: 'main',
} satisfies AssignmentFields

/**
 * The canonical text form of MAIN_FIELDS (engine front matter grammar).
 * see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
 */
const MAIN_FIELDS_TEXT = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: main
---

## Assignment
`

/** A parsed-fields Assignment missing the `Execute as` core field — the
 * shape guard reads core KEYS, so the bare-fields-only shape of the retired
 * grammar was carried as the two-key form the conversion itself asserts.
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 */
const BARE_FIELDS = { delegation: 'forbidden', taskCategory: 'logic', workingBranch: 'feature/x' } satisfies AssignmentFields

/** The canonical text form of BARE_FIELDS. */
const BARE_FIELDS_TEXT = `---
delegation: forbidden
task_category: logic
working_branch: feature/x
---

## Assignment
`

/** Implement-round fields WITH a typed Task budget — the fields→text
 * normalization must round-trip the § A1 label (PR wave 3: the serializer
 * silently dropped it, false-firing `assignment.field.task-budget-missing`). */
const IMPLEMENT_FIELDS_WITH_BUDGET = {
  executeAs: 'fullstack-dev',
  delegation: 'forbidden',
  taskCategory: 'logic',
  workingBranch: 'feature/typed-budget',
  taskBudget: 'S — one focused implementer round',
} satisfies AssignmentFields

/**
 * The canonical text form of IMPLEMENT_FIELDS_WITH_BUDGET (engine front matter grammar).
 * see docs/knowledge/architecture-patterns/shared-frontmatter-declaration-reader.md
 */
const IMPLEMENT_FIELDS_WITH_BUDGET_TEXT = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
task_budget: S — one focused implementer round
working_branch: feature/typed-budget
---

## Assignment
`

/** The same implement round WITHOUT the Task budget — guards the gate itself. */
const IMPLEMENT_FIELDS_NO_BUDGET = {
  executeAs: 'fullstack-dev',
  delegation: 'forbidden',
  taskCategory: 'logic',
  workingBranch: 'feature/typed-budget',
} satisfies AssignmentFields

/** Review-seat fields WITH the typed round-bounding pair — same serializer
 * class as the Task budget drop (review seats read `budget` / `returnShape`). */
const REVIEW_SEAT_FIELDS = {
  executeAs: 'qc-specialist',
  delegation: 'forbidden',
  taskCategory: 'logic',
  workingBranch: 'feature/typed-budget',
  budget: '12 file opens or 10 minutes',
  returnShape: 'verdict + findings; a clean round returns findings: []',
} satisfies AssignmentFields

/** The canonical text form of REVIEW_SEAT_FIELDS. */
const REVIEW_SEAT_FIELDS_TEXT = `---
execute_as: qc-specialist
delegation: forbidden
task_category: logic
working_branch: feature/typed-budget
budget: 12 file opens or 10 minutes
return_shape: verdict + findings; a clean round returns findings: []
---

## Assignment
`

/* ---------------------------------- helpers ---------------------------------- */

/**
 * An adapter over an ISOLATED root context (default ctx logger, empty
 * Config). The booted app provides the app's single `ctx.dshHostAdapter`
 * service (Task 3: adapter attached on ctx) — direct constructions for
 * config-variant tests use a fresh context so the service name does not
 * collide with the provided instance.
 */
function makeAdapter(opts: { config?: Config; log?: (level: 'info' | 'warn' | 'error', msg: string) => void } = {}): DshHostAdapter {
  return new DshHostAdapter(new Context(), {
    // Explicit harness dir through the resolver (the boot app's configured
    // root — per-workspace probing is covered by workspace-resolution.spec).
    resolver: new HarnessResolver(booted!.harnessDir),
    config: opts.config ?? {},
    log: opts.log,
  })
}

/** FsTarget for `{HARNESS_DIR}/status.json` (local-backend shape). */
const statusTarget = (harnessDir: string): FsTarget => ({
  targetKey: join(harnessDir, 'status.json') as FsTarget['targetKey'],
  displayPath: join(harnessDir, 'status.json'),
})

/** Collect status-gate advisory emits on the app context. */
function captureStatusAdvisories(ctx: BootResult['ctx']): StatusGateAdvisory[] {
  const advisories: StatusGateAdvisory[] = []
  ctx.on('mstar/status-gate', (payload) => { advisories.push(payload) })
  return advisories
}

/** Collect dispatch-gate advisory emits on the app context. */
function captureDispatchAdvisories(ctx: BootResult['ctx']): DispatchGateAdvisory[] {
  const advisories: DispatchGateAdvisory[] = []
  ctx.on('mstar/dispatch-gate', (payload) => { advisories.push(payload) })
  return advisories
}

const statusCodes = (advisory: StatusGateAdvisory | undefined): string[] => advisory?.result.violations.map((v) => v.code) ?? []
const dispatchCodes = (advisory: DispatchGateAdvisory | undefined): string[] => advisory?.result.violations.map((v) => v.code) ?? []

/** One pending subagent tool call (dsh-tools registry pipeline shape). */
function subagentExec(prompt: string, agent?: unknown): ToolExecution {
  return {
    callId: 'c1' as ToolExecution['callId'],
    name: 'subagent',
    arguments: { description: 'probe', prompt },
    ...(agent === undefined ? {} : { agent: agent as ToolExecution['agent'] }),
    signal: new AbortController().signal,
    token: Symbol('dsh.tool.execution') as unknown as ToolExecutionToken,
  } as unknown as ToolExecution
}

/** The registry's bare default decision (the waterfall's terminal `next()`). */
const defaultAllow = (): Promise<PreToolDecision> => Promise.resolve<PreToolDecision>({ kind: 'allow' })

/* ---------------------------------- host identity + log ---------------------------------- */

describe('DshHostAdapter — host identity and log channel', () => {
  it('reports host === dsh and satisfies the engine HostAdapter contract', async () => {
    booted = await bootApp()
    const adapter = makeAdapter()

    expect(adapter.host).toBe('dsh')

    // Type-only interface conformance (engine host.ts — the dsh plugin is
    // the concrete adapter; the engine never imports host SDKs).
    const asHostAdapter: HostAdapter = adapter
    expect(asHostAdapter.host).toBe('dsh')
  })

  it('log routes every level to the configured sink', async () => {
    booted = await bootApp()
    const entries: Array<[string, string]> = []
    const adapter = makeAdapter({ log: (level, msg) => { entries.push([level, msg]) } })

    adapter.log('info', 'hello')
    adapter.log('warn', 'careful')
    adapter.log('error', 'boom')

    expect(entries).toEqual([
      ['info', 'hello'],
      ['warn', 'careful'],
      ['error', 'boom'],
    ])
  })

  it('log defaults to the dsh ctx logger (mstar/host-adapter scope) without throwing', async () => {
    booted = await bootApp()
    const adapter = makeAdapter()

    adapter.log('info', 'ctx logger path')
  })
})

/* ---------------------------------- beforeStatusWrite ---------------------------------- */

describe('beforeStatusWrite — ACTIVE authority veto', () => {
  it('refuses status.json writes with ACTIVE authority', async () => {
    const app = booted = await bootApp()
    await seedActiveWorkflow(app.harnessDir)
    const result = await makeAdapter().beforeStatusWrite(join(app.harnessDir, 'status.json'), VALID_STATUS_V2)
    expect(result.ok).toBe(false)
    expect(result.code).toBe('execution.direct-write-refused')
  })

  it('passes non-coordination files', async () => {
    const app = booted = await bootApp()
    await seedActiveWorkflow(app.harnessDir)
    const result = await makeAdapter().beforeStatusWrite(join(app.harnessDir, 'notes.json'), { version: 1 })
    expect(result.ok).toBe(true)
  })
})

/* ---------------------------------- beforeDispatch ---------------------------------- */

describe('beforeDispatch — dispatch gate validation path (same codes as tools/pre-execute)', () => {
  it('bad Assignment text → failing GateResult whose codes equal the gate advisory codes', async () => {
    const app = booted = await bootApp()
    const adapter = makeAdapter()

    const advisories = captureDispatchAdvisories(app.ctx)
    const decision = await app.ctx.waterfall('tools/pre-execute', subagentExec(MISSING_BRANCH), defaultAllow)
    expect(decision).toEqual({ kind: 'allow' })

    const result = await adapter.beforeDispatch(MISSING_BRANCH)

    expect(result.ok).toBe(false)
    expect(result.hardBlocked).toBe(false) // warn mode — the verdict is advisory
    expect(result.violations.map((v) => v.code)).toEqual(dispatchCodes(advisories[0]))
    expect(result.violations.map((v) => v.code)).toContain('assignment.field.branch-missing')
  })

  it('Working branch on main → dispatch.default-branch.protected, same code as the gate', async () => {
    const app = booted = await bootApp()
    const adapter = makeAdapter()

    const advisories = captureDispatchAdvisories(app.ctx)
    await app.ctx.waterfall('tools/pre-execute', subagentExec(WORKING_BRANCH_MAIN), defaultAllow)

    const result = await adapter.beforeDispatch(WORKING_BRANCH_MAIN)

    expect(result.ok).toBe(false)
    expect(result.violations.map((v) => v.code)).toEqual(dispatchCodes(advisories[0]))
    expect(result.violations.map((v) => v.code)).toContain('dispatch.default-branch.protected')
  })

  it('read-only role (scout) without branch form → no branch violation; the exec-less hook fails the caller closed like the gate', async () => {
    const app = booted = await bootApp({ dispatchBinding: 'qc-specialist' })
    const adapter = makeAdapter({ config: { dispatchBinding: 'qc-specialist' } })

    const advisories = captureDispatchAdvisories(app.ctx)
    const decision = await app.ctx.waterfall('tools/pre-execute', subagentExec(SCOUT_NO_BRANCH), defaultAllow)
    expect(decision).toEqual({ kind: 'allow' })
    // Neither path carries a calling session, so the caller is EMPTY (a
    // configured binding is a ROOT-session identity, never inferred here); the
    // branch gate stays skipped for the read-only role.
    expect(dispatchCodes(advisories[0])).toEqual(['dispatch.anti-recursion.empty-binding'])

    const result = await adapter.beforeDispatch(SCOUT_NO_BRANCH)
    expect(result.violations.map((v) => v.code)).toEqual(dispatchCodes(advisories[0]))
    expect(result.violations.map((v) => v.code)).not.toContain('assignment.field.branch-missing')
  })

  it('valid writable Assignment on the exec-less hook → only the fail-closed caller (the configured binding is not inherited)', async () => {
    booted = await bootApp({ dispatchBinding: 'qc-specialist' })
    const adapter = makeAdapter({ config: { dispatchBinding: 'qc-specialist' } })

    const result = await adapter.beforeDispatch(VALID_WRITABLE)
    expect(result.violations.map((v) => v.code)).toEqual(['dispatch.anti-recursion.empty-binding'])
    expect(result.hardBlocked).toBe(false) // warn mode — the verdict is advisory
  })

  it('anti-recursion on the exec-less hook → empty-binding (critical), never a borrowed self-type, same as the gate', async () => {
    // An explicit binding belongs to the ROOT session that dispatches; the hook
    // carries no calling session, so it cannot borrow that identity and the red
    // line fails closed exactly like the agent-less listener path.
    const app = booted = await bootApp({ dispatchBinding: 'fullstack-dev' })
    const adapter = makeAdapter({ config: { dispatchBinding: 'fullstack-dev' } })

    const advisories = captureDispatchAdvisories(app.ctx)
    await app.ctx.waterfall('tools/pre-execute', subagentExec(SELF_RECURSION), defaultAllow)

    const result = await adapter.beforeDispatch(SELF_RECURSION)

    expect(result.ok).toBe(false)
    expect(result.violations.map((v) => v.code)).toEqual(dispatchCodes(advisories[0]))
    expect(result.violations.map((v) => v.code)).toContain('dispatch.anti-recursion.empty-binding')
    expect(result.violations.map((v) => v.code)).not.toContain('dispatch.anti-recursion.self-type')
    const anti = result.violations.find((v) => v.code === 'dispatch.anti-recursion.empty-binding')
    expect(anti?.severity).toBe('critical')
  })

  it('hard enforcement → hardBlocked true, matching the waterfall deny decision', async () => {
    const app = booted = await bootApp({ enforcement: 'hard' })
    const adapter = makeAdapter({ config: { enforcement: 'hard' } })

    const decision = await app.ctx.waterfall('tools/pre-execute', subagentExec(MISSING_BRANCH), defaultAllow)
    expect(decision.kind).toBe('deny')

    const result = await adapter.beforeDispatch(MISSING_BRANCH)
    expect(result.ok).toBe(false)
    expect(result.hardBlocked).toBe(true)
    expect(result.violations.map((v) => v.code)).toContain('assignment.field.branch-missing')
  })

  it('an out-of-home pointer is a terminal refusal at the exec-less hook (hardBlocked with no hard setting)', async () => {
    booted = await bootApp()
    const adapter = makeAdapter()
    const outside = join(booted.root, 'outside-assignment.md')
    writeFileSync(outside, MAIN_FIELDS_TEXT)

    const result = await adapter.beforeDispatch(`Assignment file: ${outside}`)

    // No enforcement is configured: an ordinary violation would be advisory,
    // but a source refusal has no verified document to be advisory about.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    expect(result.ok).toBe(false)
    expect(result.hardBlocked).toBe(true)
    expect(result.violations.map((v) => v.code)).toContain('dispatch.assignment.path')
  })

  it('parsed AssignmentFields form → identical codes to the canonical text form', async () => {
    booted = await bootApp()
    const adapter = makeAdapter()

    const fromFields = await adapter.beforeDispatch(MAIN_FIELDS)
    const fromText = await adapter.beforeDispatch(MAIN_FIELDS_TEXT)

    expect(fromFields.ok).toBe(false)
    expect(fromFields.violations).toEqual(fromText.violations)
    expect(fromFields.violations.map((v) => v.code)).toContain('dispatch.default-branch.protected')

    const bare = await adapter.beforeDispatch(BARE_FIELDS)
    const bareText = await adapter.beforeDispatch(BARE_FIELDS_TEXT)
    expect(bare.violations).toEqual(bareText.violations)
    expect(bare.violations.map((v) => v.code)).toEqual(
      expect.arrayContaining([
        'assignment.field.execute-as',
      ]),
    )
    // The retired Slice-2 alias survives on the same violation row.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    expect(bare.violations.find((v) => v.code === 'assignment.field.execute-as')?.aliases)
      .toContain('assignment.presence.missing-execute-as')
  })

  it('a body-label Assignment is refused with dispatch.assignment.legacy-format (the only legacy fixture)', async () => {
    // D16 regression — the ONE body-label fixture of this spec: a carrier
    // whose fields live in the retired `**Label**` grammar must reach the
    // legacy-format refusal on the exec-less hook exactly as the gate does.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const LEGACY_BODY_LABEL = `## Assignment

**Execute as**: fullstack-dev
**Delegation**: forbidden
**Task category**: logic
**Working branch**: feature/dsh-host-adapter

Do the thing.
`
    booted = await bootApp()
    const adapter = makeAdapter()

    const result = await adapter.beforeDispatch(LEGACY_BODY_LABEL)

    expect(result.ok).toBe(false)
    expect(result.violations.map((v) => v.code)).toContain('dispatch.assignment.legacy-format')
  })

  it('typed Task budget survives the fields→text normalization (§ A1) — and its absence still fails the gate', async () => {
    // The exec-less hook carries no calling session, so its verdict ALWAYS
    // carries the fail-closed empty-binding; the budget codes are what this
    // case asserts.
    booted = await bootApp({ dispatchBinding: 'qc-specialist' })
    const adapter = makeAdapter({ config: { dispatchBinding: 'qc-specialist' } })

    // (a) fields WITH taskBudget round-trip losslessly — the rebuilt header
    // carries the canonical label, so no false task-budget-missing fires and
    // the codes match the equivalent hand-written text exactly.
    const withBudget = await adapter.beforeDispatch(IMPLEMENT_FIELDS_WITH_BUDGET)
    const withBudgetText = await adapter.beforeDispatch(IMPLEMENT_FIELDS_WITH_BUDGET_TEXT)
    expect(withBudget.violations.map((v) => v.code)).toEqual(['dispatch.anti-recursion.empty-binding'])
    expect(withBudget.violations.map((v) => v.code)).not.toContain('assignment.field.task-budget-missing')
    expect(withBudget.violations).toEqual(withBudgetText.violations)

    // (b) the same implement round WITHOUT the field — the gate itself must
    // still flag it (the serializer must not paper over a real omission).
    const noBudget = await adapter.beforeDispatch(IMPLEMENT_FIELDS_NO_BUDGET)
    expect(noBudget.ok).toBe(false)
    expect(noBudget.violations.map((v) => v.code)).toContain('assignment.field.task-budget-missing')
  })

  it('typed review-seat Budget / Return shape survive the same fields→text normalization', async () => {
    booted = await bootApp({ dispatchBinding: 'fullstack-dev' })
    const adapter = makeAdapter({ config: { dispatchBinding: 'fullstack-dev' } })

    const fromFields = await adapter.beforeDispatch(REVIEW_SEAT_FIELDS)
    const fromText = await adapter.beforeDispatch(REVIEW_SEAT_FIELDS_TEXT)
    expect(fromFields.violations.map((v) => v.code)).toEqual(['dispatch.anti-recursion.empty-binding'])
    expect(fromFields.violations).toEqual(fromText.violations)
    expect(fromFields.violations.map((v) => v.code)).not.toContain('assignment.field.budget-missing')
    expect(fromFields.violations.map((v) => v.code)).not.toContain('assignment.field.return-shape-missing')
  })

  it('header-region scoping holds for BOTH paths — a body-quoted direct-on exception is invisible to the listener AND the adapter (parity)', async () => {
    const app = booted = await bootApp()
    const adapter = makeAdapter()

    const advisories = captureDispatchAdvisories(app.ctx)
    await app.ctx.waterfall('tools/pre-execute', subagentExec(BODY_QUOTED_BRANCH_POLICY), defaultAllow)

    const result = await adapter.beforeDispatch(BODY_QUOTED_BRANCH_POLICY)

    // The waterfall listener and the adapter slice the engine header region
    // identically (dispatchGateCore), so the default-branch protection fires
    // with the same codes on both paths — the quoted exception is not a
    // direct-on override for either.
    expect(result.ok).toBe(false)
    expect(result.violations.map((v) => v.code)).toEqual(dispatchCodes(advisories[0]))
    expect(result.violations.map((v) => v.code)).toContain('dispatch.default-branch.protected')
  })
})

/* ---------------------------------- beforeMerge ---------------------------------- */

describe('beforeMerge — integration merge lease', () => {
  it('valid lease passes with ACTIVE authority and no recorded lease', async () => {
    const app = booted = await bootApp()
    await seedActiveWorkflow(app.harnessDir)
    const result = await makeAdapter().beforeMerge({
      holder: 'omp-session-holder',
      claimed_at: '2026-08-08T04:00:00Z',
      plan_id: '00000808-dsh-host-adapter',
      source_branch: 'feature/dsh-host-adapter',
      target_branch: 'iteration-stack/wf-1/s01',
    })
    expect(result.ok).toBe(true)
    expect(result.violations).toHaveLength(0)
  })

  it('invalid lease fields remain rejected with ACTIVE authority', async () => {
    const app = booted = await bootApp()
    await seedActiveWorkflow(app.harnessDir)
    const result = await makeAdapter().beforeMerge({ holder: 'h' } as IntegrationMergeLease)
    expect(result.ok).toBe(false)
    expect(result.violations.map((v) => v.code)).toContain('lease.merge-lease.missing-claimed-at')
  })

  it('non-object lease remains rejected with ACTIVE authority', async () => {
    const app = booted = await bootApp()
    await seedActiveWorkflow(app.harnessDir)
    const result = await makeAdapter().beforeMerge(null as never)
    expect(result.ok).toBe(false)
    expect(result.violations.map((v) => v.code)).toContain('lease.merge-lease.invalid')
  })
})


/* ===========================================================================
 * D4 — session hint derivation (the adapter is the store's composition edge)
 * ========================================================================== */

describe('dispatchGate — D4 session hint derivation', () => {
  /** An agent carrying the durable identity the binding store is keyed by. */
  const sessionAgent = (sessionId: string, cwd: string): unknown =>
    ({ id: sessionId, session: { header: { id: sessionId, cwd } } })

  /** Seed two actives so the selection NEEDS a binding to resolve. */
  async function seedTwoActives(harnessDir: string): Promise<void> {
    await seedActiveWorkflow(harnessDir, 'wf-a')
    await seedActiveWorkflow(harnessDir, 'wf-b')
  }

  it('folds the durable pick into the hint and routes the ledger row to that lifecycle only', async () => {
    const app = booted = await bootApp()
    await seedTwoActives(app.harnessDir)
    expect(updateWorkflowSessionBinding(app.harnessDir, 'sess-b', app.root, { excludedBeforeSeq: 0, selectedWorkflowId: 'wf-b' }).kind).toBe('written')
    const adapter = makeAdapter()

    const hintRead = adapter.sessionHintFor(sessionAgent('sess-b', app.root))
    expect(hintRead).toEqual({ kind: 'ok', hint: { cwd: app.root, sessionId: 'sess-b', selectedWorkflowId: 'wf-b' } })

    await adapter.dispatchGate(VALID_WRITABLE, subagentExec(VALID_WRITABLE, sessionAgent('sess-b', app.root)))

    expect(readAgentFlow(join(app.harnessDir, 'workflows/wf-b'), 'wf-b')!.events.map((e) => e.kind)).toEqual(['dispatch'])
    expect(readAgentFlow(join(app.harnessDir, 'workflows/wf-a'), 'wf-a')!.events).toEqual([])
  })

  it('an UNBOUND session writes no ledger row (the gate verdict still returns) and reports the discovery state honestly', async () => {
    const app = booted = await bootApp()
    await seedTwoActives(app.harnessDir)
    const adapter = makeAdapter()

    // No session at all (the exec-less host-hook shape) → omitted hint.
    expect(adapter.sessionHintFor(undefined)).toEqual({ kind: 'ok' })
    // A session that never picked → hint without a preference.
    expect(adapter.sessionHintFor(sessionAgent('sess-none', app.root))).toEqual({
      kind: 'ok',
      hint: { cwd: app.root, sessionId: 'sess-none' },
    })

    const result = await adapter.dispatchGate(VALID_WRITABLE, subagentExec(VALID_WRITABLE, sessionAgent('sess-none', app.root)))
    expect(result.ok).toBe(true) // the gate verdict still returns (the default binding admits a clean Assignment)
    expect(readAgentFlow(join(app.harnessDir, 'workflows/wf-a'), 'wf-a')!.events).toEqual([])
    expect(readAgentFlow(join(app.harnessDir, 'workflows/wf-b'), 'wf-b')!.events).toEqual([])
  })

  it('an unreadable binding store is UNAVAILABLE — reported, no ledger row, never a fabricated empty hint', async () => {
    const app = booted = await bootApp()
    await seedTwoActives(app.harnessDir)
    // A canonical store path that is not a readable regular store file: the
    // binding read must report the store's own refusal instead of treating the
    // untrustworthy authority as "no pick".
    const storePath = storeDbPath({ harnessDir: app.harnessDir })
    for (const suffix of ['', '-wal', '-shm']) rmSync(`${storePath}${suffix}`, { force: true })
    mkdirSync(storePath, { recursive: true })
    const logged: string[] = []
    const adapter = makeAdapter({ log: (level, msg) => logged.push(`${level}: ${msg}`) })

    const hintRead = adapter.sessionHintFor(sessionAgent('sess-x', app.root))
    expect(hintRead.kind).toBe('unavailable')
    if (hintRead.kind !== 'unavailable') throw new Error('unreachable')
    expect(hintRead.reason).toContain('store.corrupt')
    // The STRUCTURAL evidence survives (it is real), only the durable
    // preference is unknown.
    expect(hintRead.hint).toEqual({ cwd: app.root, sessionId: 'sess-x' })
    expect(logged.some((m) => m.startsWith('warn:') && m.includes('store.corrupt'))).toBe(true)

    await adapter.dispatchGate(VALID_WRITABLE, subagentExec(VALID_WRITABLE, sessionAgent('sess-x', app.root)))
    // The corrupt canonical store stays unavailable; no legacy ledger file is
    // created as a fallback, and the DB-backed reader does not invent an empty view.
    for (const workflowId of ['wf-a', 'wf-b']) {
      const workflowDir = join(app.harnessDir, 'workflows', workflowId)
      expect(existsSync(join(workflowDir, 'agent-flow.jsonl'))).toBe(false)
      expect(readAgentFlow(workflowDir, workflowId)).toBeNull()
    }
  })

  it('an exec-less dispatch in a UNIQUE active harness still records (the omitted hint is not a regression)', async () => {
    const app = booted = await bootApp({ seedV2: true })
    const adapter = makeAdapter()

    await adapter.dispatchGate(VALID_WRITABLE, subagentExec(VALID_WRITABLE))

    expect(readAgentFlow(join(app.harnessDir, 'workflows/wf-1'), 'wf-1')!.events.map((e) => e.kind)).toEqual(['dispatch'])
  })
})

/* ===========================================================================
 * ONE resolution per dispatch: the first read (success OR refusal)
 * is the only source for every stage. Deterministic regression seam: the
 * gate chain is microtask-only, so the provable swap lands BETWEEN the
 * first resolution and the decision via `dispatchGate`'s single-resolution
 * input — exactly what the `tools/pre-execute` listener threads in.
 * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
 * ========================================================================== */

describe('dispatchGate — ONE resolution per dispatch (swap and first-refusal regressions)', () => {
  /**
   * An agent carrying the durable identity the binding store is keyed by.
   * see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
   */
  const sessionAgent = (sessionId: string, cwd: string): unknown =>
    ({ id: sessionId, session: { header: { id: sessionId, cwd } } })

  /** Fully valid writable Assignment for the swap fixture — carrying a
   * standalone `Assignment file:` line inside a fenced example, so any stage
   * re-RESOLVING the resolved document (instead of consuming it verbatim)
   * refuses it `dispatch.assignment.ambiguous`: the regression proves the
   * resolution RESULT is what flows downstream, never the raw text.
   * see docs/knowledge/architecture-patterns/assignment-file-carrier.md
   */
  const SWAP_V1 = `---
execute_as: fullstack-dev
delegation: forbidden
task_category: logic
working_branch: feature/dsh-host-adapter
task_budget: S — one focused implementer round
---

## Assignment

Do the thing, evidence-first.

\\\`\\\`\\\`text
Assignment file: /home/example/assignments/example.md
\\\`\\\`\\\`
`

  it('a source swapped after the first resolution still yields the FIRST document’s decision and ledger record', async () => {
    const app = booted = await bootApp()
    await seedActiveWorkflow(app.harnessDir, 'wf-a')
    const adapter = makeAdapter()

    // The first read resolves v1: a clean writable assignment. v2 — a
    // document that can only violate (role swapped AND branch form dropped)
    // — lands AFTER the resolution, BEFORE the dispatch decides: any stage
    // re-reading the source would see v2.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    mkdirSync(join(app.harnessDir, 'assignments'), { recursive: true })
    const file = join(app.harnessDir, 'assignments', 'swap-after-resolution.md')
    writeFileSync(file, SWAP_V1)
    const firstResolution = readAssignmentSource(`Assignment file: ${file}`, { harnessDir: app.harnessDir })
    expect(firstResolution.ok).toBe(true)
    writeFileSync(file, SWAP_V1.replace('fullstack-dev', 'qc-specialist').replace('working_branch: feature/dsh-host-adapter\n', ''))

    const result = await adapter.dispatchGate(
      `Assignment file: ${file}`,
      subagentExec(`Assignment file: ${file}`, sessionAgent('sess-x', app.root)),
      undefined,
      undefined,
      firstResolution,
    )

    // The decision is v1's: clean, zero violations — a re-read downstream
    // would carry v2's missing branch form into the verdict.
    // see docs/adr/implemented/architecture/2026-11-26-frontmatter-declaration-layer.md
    expect(result.violations).toEqual([])
    expect(result.ok).toBe(true)

    // The ledger record agrees with the decision: ONE dispatch row, v1's
    // role, v1's clean verdict — a re-read would carry the swapped role.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const events = readAgentFlow(join(app.harnessDir, 'workflows', 'wf-a'), 'wf-a')?.events ?? []
    const dispatches = events.filter((event) => event.kind === 'dispatch')
    expect(dispatches).toHaveLength(1)
    expect(dispatches[0]).toMatchObject({ role: 'fullstack-dev', verdict: 'ok' })
  })

  it('a first refusal stays the single verdict when the file is fixed before the decision — nothing records', async () => {
    const app = booted = await bootApp()
    await seedActiveWorkflow(app.harnessDir, 'wf-a')
    const adapter = makeAdapter()

    // The first read CANNOT read the file: it does not exist. It then becomes
    // a perfectly VALID assignment BEFORE the dispatch decides — a re-read
    // downstream would succeed and split the verdict, recording a row the
    // first read refused.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    mkdirSync(join(app.harnessDir, 'assignments'), { recursive: true })
    const file = join(app.harnessDir, 'assignments', 'fixed-after-refusal.md')
    const firstResolution = readAssignmentSource(`Assignment file: ${file}`, { harnessDir: app.harnessDir })
    expect(firstResolution.ok).toBe(false)
    if (firstResolution.ok) throw new Error('unreachable')
    expect(firstResolution.code).toBe('dispatch.assignment.path')
    writeFileSync(file, VALID_WRITABLE)

    const result = await adapter.dispatchGate(
      `Assignment file: ${file}`,
      subagentExec(`Assignment file: ${file}`, sessionAgent('sess-x', app.root)),
      undefined,
      undefined,
      firstResolution,
    )

    // The verdict is the FIRST refusal alone: the one
    // `dispatch.assignment.path` violation, nothing else — a re-read would
    // gate the now-valid file instead.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    expect(result.ok).toBe(false)
    expect(result.violations.map((violation) => violation.code)).toEqual(['dispatch.assignment.path'])

    // Nothing records for an unresolved input: no ledger row in any workflow.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const events = readAgentFlow(join(app.harnessDir, 'workflows', 'wf-a'), 'wf-a')?.events ?? []
    expect(events.filter((event) => event.kind === 'dispatch')).toHaveLength(0)
  })
})
