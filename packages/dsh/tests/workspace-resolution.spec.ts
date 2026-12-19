/**
 * Workspace-root `{HARNESS_DIR}` resolution (the "never probe from the
 * process cwd" contract): the plugin resolves the harness dir from the
 * WORKSPACE root of the session whose agent drives each event — the session
 * cwd (`agent.session.header.cwd`) — never from `process.cwd()`.
 *
 * Covered:
 *  1. HarnessResolver unit semantics — explicit config wins outright; a
 *     missing workspace resolves to null (no process-cwd probe); the probe
 *     starts from the given workspace root; results are memoized per root.
 *  1b. Fixed-root resolution (ADR 2026-11-20) — the workspace names its Git
 *     main worktree: `.mstar` at that root resolves for a deep session
 *     workspace; a `.mstar` OUTSIDE the repo (the `~/.mstar`
 *     global-collision fixture) is never returned; a harness-less repo
 *     resolves null; explicit `config.harnessDir` stays authoritative.
 *  2. Pre-step catalog — no-config boot: an agent carrying a session cwd
 *     resolves the WORKSPACE's harness dir (and renders its state row); an
 *     agent-less event resolves no harness dir, so no row is composed even
 *     though the process cwd walk-up would reach a global `~/.mstar` on this
 *     machine (regression proof: the old code probed from `process.cwd()`).
 *  3. Status gate — no-config boot: an fs intent whose actor carries the
 *     session agent gates the WORKSPACE's status.json; an agent-less actor
 *     is inert (no harness dir).
 *  4. Change gate/staleness — an unchanged workspace does not re-inject the
 *     catalog row (change-driven re-emission); a NEW
 *     workspace resolves fresh on its own first use (independent cache +
 *     digest key).
 */
import { describe, expect, it, afterEach } from 'bun:test'
import { realpathSync } from 'node:fs'
import { mkdir, mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { type UserMessage } from '@deepseek-ai/dsh-llm'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import type { FsTarget } from '@deepseek-ai/dsh-fs'
import { HarnessResolver } from '../src/index.ts'
import { bootApp, gitInit, seedActiveWorkflow, seedHarness, type BootResult } from './harness.ts'
import { buildCatalogPayload } from '../src/gates/catalog.ts'

let booted: BootResult | undefined

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
})

/* ---------------------------------- helpers ---------------------------------- */

/** A fresh workspace root directory. */
async function makeWorkspace(prefix: string): Promise<string> {
  // why: The Git-reported main worktree is realpath'd (/var → /private/var on
  // macOS); fixtures compare against the canonical form.
  return realpathSync(await mkdtemp(join(tmpdir(), prefix)))
}

/** A pre-step payload whose agent carries a session cwd (the workspace). */
const stepPayload = (messages: UserMessage[], cwd?: string) => ({
  agent: cwd === undefined ? {} : { session: { header: { cwd } } },
  messages,
  turn: 1,
  step: 1,
  signal: new AbortController().signal,
} as never)

/** The loop's default pre-step decision: enter the step with the inbox messages. */
const defaultEnter = (messages: UserMessage[]): (() => Promise<PreStepDecision>) =>
  () => Promise.resolve<PreStepDecision>({ kind: 'enter', messages })

/** The last message of an enter decision (the appended rows when present). */
const lastMessage = (decision: { kind: 'enter'; messages: UserMessage[] }): UserMessage | undefined =>
  decision.messages.at(-1)

/** FsTarget for a local-backend path. */
const target = (path: string): FsTarget => ({ targetKey: path as FsTarget['targetKey'], displayPath: path })

/** Collect status-gate advisory emits on the app context. */
function captureStatusAdvisories(ctx: BootResult['ctx']): Array<{ result: { violations: Array<{ code: string }> } }> {
  const seen: Array<{ result: { violations: Array<{ code: string }> } }> = []
  ctx.on('mstar/status-gate', (payload) => { seen.push(payload) })
  return seen
}

/* ===========================================================================
 * 1. HarnessResolver — explicit wins, workspace-root probing, no cwd probe
 * ========================================================================== */

describe('HarnessResolver — explicit config wins; the probe starts from the workspace root, never the process cwd', () => {
  it('returns the explicit config outright (even for a nonexistent root — authoritative)', async () => {
    const ws = await makeWorkspace('dsh-ws-explicit-')
    const explicit = join(ws, '.custom-root')
    const resolver = new HarnessResolver(explicit)
    // Any workspace (or none) resolves to the explicit root.
    expect(resolver.forWorkspace(undefined)).toBe(explicit)
    expect(resolver.forWorkspace(join(ws, 'other'))).toBe(explicit)
    expect(resolver.forAgent({ session: { header: { cwd: ws } } })).toBe(explicit)
    expect(resolver.forAgent({})).toBe(explicit)
  })

  it('resolves null when no explicit config AND no workspace (never a process-cwd probe)', () => {
    const resolver = new HarnessResolver(undefined)
    expect(resolver.forWorkspace(undefined)).toBeNull()
    expect(resolver.forAgent({})).toBeNull()
    expect(resolver.forAgent({ session: {} })).toBeNull()
    expect(resolver.forAgent({ session: { header: {} } })).toBeNull()
  })

  it('probes from the WORKSPACE root (`.mstar` at the git main worktree, never the cwd)', async () => {
    const ws = await makeWorkspace('dsh-ws-probe-')
    gitInit(ws)
    await mkdir(join(ws, '.mstar'), { recursive: true })
    const resolver = new HarnessResolver(undefined)
    expect(resolver.forAgent({ session: { header: { cwd: ws } } })).toBe(join(ws, '.mstar'))
    // The workspace is derived from the agent's session cwd.
    expect(resolver.forWorkspace(ws)).toBe(join(ws, '.mstar'))
  })

  it('memoizes per workspace root', async () => {
    const ws = await makeWorkspace('dsh-ws-memo-')
    gitInit(ws)
    await mkdir(join(ws, '.mstar'), { recursive: true })
    const resolver = new HarnessResolver(undefined)
    const first = resolver.forWorkspace(ws)
    expect(first).toBe(join(ws, '.mstar'))
    expect(resolver.forWorkspace(ws)).toBe(first) // same value; cache path hit
    // A different workspace probes independently.
    const other = await makeWorkspace('dsh-ws-memo-other-')
    expect(resolver.forWorkspace(other)).toBeNull()
  })
})

/* ===========================================================================
 * 1b. Workspace-root boundary (roadmap §7c) — the probe stops AT the session
 * workspace; a harness dir anywhere above it is never returned, even when
 * the engine's default git boundary would have found it. The dsh boundary
 * is the probe start itself (`workspaceRoot = cwd`), NOT the git top-level.
 * ========================================================================== */

describe('HarnessResolver — fixed-root resolution: the session workspace names its Git main worktree', () => {
  it('a `.mstar` above the session workspace at the git main worktree resolves — the harness root is fixed, not a workspace-local probe', async () => {
    const home = await makeWorkspace('dsh-ws-boundary-')
    const repo = join(home, 'proj')
    gitInit(repo) // why: the Git main worktree
    await mkdir(join(repo, '.mstar'), { recursive: true }) // harness ABOVE the session workspace
    const ws = join(repo, 'packages', 'app') // the session workspace (deep)
    await mkdir(ws, { recursive: true })
    const resolver = new HarnessResolver(undefined)
    // why: The fixed root is the Git main worktree's `.mstar`: a deeper session
    // workspace in the same repo resolves it (the retired walk-up boundary
    // no longer applies — resolution is a Git question, not a probe).
    expect(resolver.forWorkspace(ws)).toBe(join(repo, '.mstar'))
    expect(resolver.forAgent({ session: { header: { cwd: ws } } })).toBe(join(repo, '.mstar'))
  })

  it('a `~/.mstar`-style fixture in the parent chain above the workspace is never returned (the global-collision regression)', async () => {
    const home = await makeWorkspace('dsh-ws-collision-')
    await mkdir(join(home, '.mstar'), { recursive: true }) // why: the "global" ~/.mstar fixture — outside the repo
    const repo = join(home, 'proj')
    gitInit(repo) // why: has NO .mstar: the workspace resolves no harness
    const ws = join(repo, 'nested', 'deep') // the session workspace, deep under the fixture home
    await mkdir(ws, { recursive: true })
    const resolver = new HarnessResolver(undefined)
    expect(resolver.forWorkspace(ws)).toBeNull()
    expect(resolver.forAgent({ session: { header: { cwd: ws } } })).toBeNull()
  })

  it('a workspace harness at its own `.mstar` resolves — the workspace is its own main worktree', async () => {
    const home = await makeWorkspace('dsh-ws-local-')
    const ws = join(home, 'proj')
    gitInit(ws) // why: the workspace is the Git main worktree
    await mkdir(join(ws, '.mstar'), { recursive: true }) // why: the fixed root
    const resolver = new HarnessResolver(undefined)
    expect(resolver.forWorkspace(ws)).toBe(join(ws, '.mstar'))
  })

  it('a RELATIVE session cwd still resolves the workspace harness (regression: a relative cwd must be canonicalized before the Git probe)', async () => {
    // why: Real-world geometry: the dsh process cwd sits ABOVE the session
    // workspace, so the session carries a relative cwd naming a subdirectory
    // (no leading `..`; see packages/dsh/src/gates/_shared.ts HarnessResolver).
    // The resolver canonicalizes it to an absolute path
    // before the Git probe. Reproduce it by chdir'ing to a synthetic
    // process cwd for this test only (restored after — this file's other
    // tests use absolute paths).
    const base = await makeWorkspace('dsh-ws-relbase-')
    const ws = join(base, 'packages', 'app')
    gitInit(ws)
    await mkdir(join(ws, '.mstar'), { recursive: true })
    const rel = relative(base, ws) // a nested relative path; see packages/dsh/src/gates/_shared.ts
    const prev = process.cwd()
    process.chdir(base)
    try {
      // After chdir the process cwd is the realpath'd form (`/private/var/…`
      // on macOS), so compare against the resolver's own canonical form.
      const abs = resolve(rel)
      const resolver = new HarnessResolver(undefined)
      expect(resolver.forWorkspace(rel)).toBe(join(abs, '.mstar'))
      expect(resolver.forAgent({ session: { header: { cwd: rel } } })).toBe(join(abs, '.mstar'))
    } finally {
      process.chdir(prev)
    }
  })

  it('explicit config.harnessDir stays authoritative outside the workspace repo', async () => {
    const home = await makeWorkspace('dsh-ws-explicit-outside-')
    await mkdir(join(home, '.mstar'), { recursive: true }) // why: outside the workspace repo
    const ws = join(home, 'proj', 'src')
    await mkdir(ws, { recursive: true })
    const resolver = new HarnessResolver(join(home, '.mstar'))
    expect(resolver.forWorkspace(ws)).toBe(join(home, '.mstar'))
    expect(resolver.forAgent({ session: { header: { cwd: ws } } })).toBe(join(home, '.mstar'))
  })
})

/* ===========================================================================
 * 2. Pre-step catalog — the harness dir resolves per session workspace (no config)
 * ========================================================================== */

describe('agent/pre-step — the harness dir resolves from the session workspace, never the process cwd', () => {
  it('agent with a session cwd → the WORKSPACE-resolved harness dir produces the state row', async () => {
    const ws = await makeWorkspace('dsh-ws-prestep-')
    // Two workspaces carry DISTINCT ACTIVE facts: the emitted row must witness
    // THIS workspace's lifecycle, so a pre-step that resolves the other
    // (equally initialized) harness dir cannot pass.
    const other = await makeWorkspace('dsh-ws-prestep-other-')
    await seedActiveWorkflow(join(ws, '.mstar'), 'ws-target', [
      { id: 'ws-target-plan', title: 'Target plan', file: 'plans/ws-target-plan.md', status: 'Todo' },
    ], {}, 'sess-target', ws)
    await seedActiveWorkflow(join(other, '.mstar'), 'ws-other', [
      { id: 'ws-other-plan', title: 'Other plan', file: 'plans/ws-other-plan.md', status: 'Todo' },
    ], {}, 'sess-other', other)
    booted = await bootApp({ harnessDir: null })

    const decision = await booted.ctx.waterfall('agent/pre-step', stepPayload([], ws), defaultEnter([]))

    expect(decision.kind).toBe('enter')
    if (decision.kind !== 'enter') return
    const catalog = lastMessage(decision)
    // The PERSISTED source is the producer-owned catalog source; the resolved
    // harness dir is payload data and is NOT persisted with it.
    expect(catalog?.source).toEqual({ kind: 'mstar-engine', form: 'catalog' })
    const text = catalog?.content[0]?.type === 'text' ? catalog.content[0].text : ''
    // The row the pre-step ACTUALLY emitted witnesses the target workspace's
    // ACTIVE lifecycle and plan row…
    expect(text).toContain('workflow: ws-target (active)')
    expect(text).toContain('plans: ws-target-plan(Todo)')
    // …and never the other workspace's, whose harness dir is just as valid.
    expect(text).not.toContain('ws-other')
    // The row no longer renders the harness-dir watermark (the rendered STATE
    // section is the workspace-resolution witness; a `state: null` payload —
    // no resolved harness dir — composes no row at all, see the case below).
    expect(text).not.toContain('harness dir:')
  })

  it('agent-less event → no harness dir resolves → no row is composed (regression: the old boot probe from process.cwd() reached the global ~/.mstar on this machine)', async () => {
    booted = await bootApp({ harnessDir: null })

    const decision = await booted.ctx.waterfall('agent/pre-step', stepPayload([]), defaultEnter([]))

    expect(decision.kind).toBe('enter')
    if (decision.kind !== 'enter') return
    // No explicit `harnessDir` config and an agent-less payload → the resolved
    // `{HARNESS_DIR}` is null, the payload's state is null, and the advisory
    // row is not composed at all.
    const payload = buildCatalogPayload(booted.ctx, null)
    expect(payload.harnessDir).toBeNull()
    expect(payload.state).toBeNull()
    expect(decision.messages).toEqual([])
    expect(lastMessage(decision)).toBeUndefined()
  })
})

/* ===========================================================================
 * 3. Status gate — gates the WORKSPACE's status.json (no config)
 * ========================================================================== */

describe('fs/write-intent — the status gate follows the session workspace (no config)', () => {
  // Disposition: status.json validation assertions are retired with the file-route gate; workspace resolution and inert-session behavior remain tested.

  it('agent-less actor → inert (no workspace, no harness dir — nothing to gate)', async () => {
    const ws = await makeWorkspace('dsh-ws-gate-inert-')
    await seedHarness(join(ws, '.mstar'), { 'status.json': '{ "version": 2, "updated_at": "2026-08-19", "workflows": "not-an-array" }' })
    booted = await bootApp({ harnessDir: null })
    const advisories = captureStatusAdvisories(booted.ctx)

    await booted.ctx.waterfall(
      'fs/write-intent',
      target(join(ws, '.mstar', 'status.json')),
      {},
      () => undefined,
    )

    expect(advisories).toHaveLength(0)
  })
})

/* ===========================================================================
 * 4. Staleness — catalog sources are stable per workspace after first use
 * ========================================================================== */

describe('agent/pre-step — per-workspace source staleness (no config)', () => {
  it('an unchanged workspace does not re-inject; a NEW workspace resolves fresh', async () => {
    const ws = await makeWorkspace('dsh-ws-stale-')
    await mkdir(join(ws, '.mstar'), { recursive: true })
    // An ACTIVE workflow in this workspace: the catalog row is injected only
    // for one, and this suite is about per-workspace resolution of that row.
    await seedActiveWorkflow(join(ws, '.mstar'), 'wf-ws-stale', [], {}, 'seed-ws-stale', ws)
    booted = await bootApp({ harnessDir: null })

    // First pre-step of ws: no compass yet → soft (cache built on first use).
    const first = await booted.ctx.waterfall('agent/pre-step', stepPayload([], ws), defaultEnter([]))
    expect(first.kind).toBe('enter')
    if (first.kind !== 'enter') return
    expect(lastMessage(first)?.source).toEqual({ kind: 'mstar-engine', form: 'catalog' })
    expect(buildCatalogPayload(booted.ctx, join(ws, '.mstar')).enforcement).toEqual({ hard: false, source: 'none' })

    // Same turn + unchanged → the change gate suppresses the identical row
    // (the row is simply not re-injected until its text or the panel
    // projection changes).
    const second = await booted.ctx.waterfall('agent/pre-step', stepPayload([], ws), defaultEnter([]))
    expect(second.kind).toBe('enter')
    if (second.kind !== 'enter') return
    expect(second.messages).toHaveLength(0)

    // A NEW workspace with the hard compass seeded BEFORE its first use
    // resolves fresh (per-workspace first-use build + independent digest).
    const ws2 = await makeWorkspace('dsh-ws-stale-2-')
    await seedActiveWorkflow(join(ws2, '.mstar'), 'wf-ws-stale-2', [], {}, 'seed-ws-stale-2', ws2)
    await seedHarness(join(ws2, '.mstar'), {
      'iterations/ws-stale-2/delivery-compass.md': '---\nstatus: active\nenforcement: hard\n---\n',
    })
    const third = await booted.ctx.waterfall('agent/pre-step', stepPayload([], ws2), defaultEnter([]))
    expect(third.kind).toBe('enter')
    if (third.kind !== 'enter') return
    expect(lastMessage(third)?.source).toEqual({ kind: 'mstar-engine', form: 'catalog' })
    expect(buildCatalogPayload(booted.ctx, join(ws2, '.mstar')).enforcement).toEqual({ hard: true, source: 'compass' })
  })
})
