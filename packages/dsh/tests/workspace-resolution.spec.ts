/**
 * see packages/dsh/src/gates/_shared.ts
 * Test coverage for workspace-root {HARNESS_DIR} resolution without process-cwd probing.
 */
import { describe, expect, it, afterEach } from 'bun:test'
import { realpathSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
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

async function withWorkspace<T>(prefix: string, run: (dir: string) => Promise<T>): Promise<T> {
  const dir = realpathSync(await mkdtemp(join(tmpdir(), prefix)))
  try {
    return await run(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const stepPayload = (messages: UserMessage[], cwd?: string) => ({
  agent: cwd === undefined ? {} : { session: { header: { cwd } } },
  messages,
  turn: 1,
  step: 1,
  signal: new AbortController().signal,
} as never)

const defaultEnter = (messages: UserMessage[]): (() => Promise<PreStepDecision>) =>
  () => Promise.resolve<PreStepDecision>({ kind: 'enter', messages })

const lastMessage = (decision: { kind: 'enter'; messages: UserMessage[] }): UserMessage | undefined =>
  decision.messages.at(-1)

const target = (path: string): FsTarget => ({ targetKey: path as FsTarget['targetKey'], displayPath: path })

function captureStatusAdvisories(ctx: BootResult['ctx']): Array<{ result: { violations: Array<{ code: string }> } }> {
  const seen: Array<{ result: { violations: Array<{ code: string }> } }> = []
  ctx.on('mstar/status-gate', (payload) => { seen.push(payload) })
  return seen
}

describe('HarnessResolver — explicit config wins; probe starts from workspace root, never process cwd', () => {
  it('returns the explicit config outright (even for a nonexistent root)', async () => {
    await withWorkspace('dsh-ws-explicit-', async (ws) => {
      const explicit = join(ws, '.custom-root')
      const resolver = new HarnessResolver(explicit)
      expect(resolver.forWorkspace(undefined)).toBe(explicit)
      expect(resolver.forWorkspace(join(ws, 'other'))).toBe(explicit)
      expect(resolver.forAgent({ session: { header: { cwd: ws } } })).toBe(explicit)
      expect(resolver.forAgent({})).toBe(explicit)
    })
  })

  it('resolves null when no explicit config AND no workspace', () => {
    const resolver = new HarnessResolver(undefined)
    expect(resolver.forWorkspace(undefined)).toBeNull()
    expect(resolver.forAgent({})).toBeNull()
    expect(resolver.forAgent({ session: {} })).toBeNull()
    expect(resolver.forAgent({ session: { header: {} } })).toBeNull()
  })

  it('probes from the workspace root and memoizes per workspace root', async () => {
    await withWorkspace('dsh-ws-probe-', async (ws) => {
      await withWorkspace('dsh-ws-memo-other-', async (other) => {
        gitInit(ws)
        await mkdir(join(ws, '.mstar'), { recursive: true })
        const resolver = new HarnessResolver(undefined)
        const expected = join(ws, '.mstar')
        expect(resolver.forAgent({ session: { header: { cwd: ws } } })).toBe(expected)
        const first = resolver.forWorkspace(ws)
        expect(first).toBe(expected)
        expect(resolver.forWorkspace(ws)).toBe(first)
        expect(resolver.forWorkspace(other)).toBeNull()
      })
    })
  })
})

describe('HarnessResolver — fixed-root resolution: session workspace names its Git main worktree', () => {
  it.each([
    ['.mstar at git main worktree resolves for a deeper session workspace', 'proj', ['packages', 'app'], true, false],
    ['.mstar outside the repo is never returned', 'proj', ['nested', 'deep'], false, true],
    ['workspace harness at its own .mstar resolves', 'proj', [], true, false],
  ])('%s', async (_label, repoName, subPath, repoHasHarness, homeHasHarness) => {
    await withWorkspace('dsh-ws-boundary-', async (home) => {
      if (homeHasHarness) await mkdir(join(home, '.mstar'), { recursive: true })
      const repo = join(home, repoName)
      gitInit(repo)
      if (repoHasHarness) await mkdir(join(repo, '.mstar'), { recursive: true })
      const ws = subPath.length > 0 ? join(repo, ...subPath) : repo
      await mkdir(ws, { recursive: true })
      const resolver = new HarnessResolver(undefined)
      const expected = repoHasHarness ? join(repo, '.mstar') : null
      expect(resolver.forWorkspace(ws)).toBe(expected)
      expect(resolver.forAgent({ session: { header: { cwd: ws } } })).toBe(expected)
    })
  })

  it('a RELATIVE session cwd still resolves the workspace harness', async () => {
    await withWorkspace('dsh-ws-relbase-', async (base) => {
      const ws = join(base, 'packages', 'app')
      gitInit(ws)
      await mkdir(join(ws, '.mstar'), { recursive: true })
      const rel = relative(base, ws)
      const prev = process.cwd()
      process.chdir(base)
      try {
        const abs = resolve(rel)
        const resolver = new HarnessResolver(undefined)
        expect(resolver.forWorkspace(rel)).toBe(join(abs, '.mstar'))
        expect(resolver.forAgent({ session: { header: { cwd: rel } } })).toBe(join(abs, '.mstar'))
      } finally {
        process.chdir(prev)
      }
    })
  })

  it('explicit config.harnessDir stays authoritative outside the workspace repo', async () => {
    await withWorkspace('dsh-ws-explicit-outside-', async (home) => {
      await mkdir(join(home, '.mstar'), { recursive: true })
      const ws = join(home, 'proj', 'src')
      await mkdir(ws, { recursive: true })
      const resolver = new HarnessResolver(join(home, '.mstar'))
      expect(resolver.forWorkspace(ws)).toBe(join(home, '.mstar'))
      expect(resolver.forAgent({ session: { header: { cwd: ws } } })).toBe(join(home, '.mstar'))
    })
  })
})

describe('agent/pre-step — harness dir resolves from the session workspace, never process cwd', () => {
  it('agent with a session cwd → the workspace-resolved harness dir produces the state row', async () => {
    await withWorkspace('dsh-ws-prestep-', async (ws) => {
      await withWorkspace('dsh-ws-prestep-other-', async (other) => {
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
        expect(catalog?.source).toEqual({ kind: 'mstar-engine', form: 'catalog' })
        const text = catalog?.content[0]?.type === 'text' ? catalog.content[0].text : ''
        expect(text).toContain('workflow: ws-target (active)')
        expect(text).toContain('plans: ws-target-plan(Todo)')
        expect(text).not.toContain('ws-other')
        expect(text).not.toContain('harness dir:')
      })
    })
  })

  it('agent-less event → no harness dir resolves → no row is composed', async () => {
    booted = await bootApp({ harnessDir: null })
    const decision = await booted.ctx.waterfall('agent/pre-step', stepPayload([]), defaultEnter([]))
    expect(decision.kind).toBe('enter')
    if (decision.kind !== 'enter') return
    const payload = buildCatalogPayload(booted.ctx, null)
    expect(payload.harnessDir).toBeNull()
    expect(payload.state).toBeNull()
    expect(decision.messages).toEqual([])
    expect(lastMessage(decision)).toBeUndefined()
  })
})

describe('fs/write-intent — status gate follows the session workspace (no config)', () => {
  it('agent-less actor → inert (no workspace, no harness dir)', async () => {
    await withWorkspace('dsh-ws-gate-inert-', async (ws) => {
      await seedHarness(join(ws, '.mstar'), { 'status.json': '{ "version": 2, "updated_at": "2026-08-19", "workflows": "not-an-array" }' })
      booted = await bootApp({ harnessDir: null })
      const advisories = captureStatusAdvisories(booted.ctx)
      await booted.ctx.waterfall('fs/write-intent', target(join(ws, '.mstar', 'status.json')), {}, () => undefined)
      expect(advisories).toHaveLength(0)
    })
  })
})

describe('agent/pre-step — per-workspace source staleness (no config)', () => {
  it('an unchanged workspace does not re-inject; a NEW workspace resolves fresh', async () => {
    await withWorkspace('dsh-ws-stale-', async (ws) => {
      await withWorkspace('dsh-ws-stale-2-', async (ws2) => {
        await seedActiveWorkflow(join(ws, '.mstar'), 'wf-ws-stale', [], {}, 'seed-ws-stale', ws)
        booted = await bootApp({ harnessDir: null })

        const first = await booted.ctx.waterfall('agent/pre-step', stepPayload([], ws), defaultEnter([]))
        expect(first.kind).toBe('enter')
        if (first.kind !== 'enter') return
        expect(lastMessage(first)?.source).toEqual({ kind: 'mstar-engine', form: 'catalog' })
        expect(buildCatalogPayload(booted.ctx, join(ws, '.mstar')).enforcement).toEqual({ hard: false, source: 'none' })

        const second = await booted.ctx.waterfall('agent/pre-step', stepPayload([], ws), defaultEnter([]))
        expect(second.kind).toBe('enter')
        if (second.kind !== 'enter') return
        expect(second.messages).toHaveLength(0)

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
  })
})
