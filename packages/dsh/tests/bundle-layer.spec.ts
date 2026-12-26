/** see packages/dsh/bundle/cordis.patch.yml */
import { describe, expect, it } from 'bun:test'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as plugin from '../src/index.ts'
import { readBundlePatch, type EntryRow, type PatchOp } from './bundle-patch.ts'

const PKG_DIR = join(import.meta.dir, '..')
const REPO_ROOT = join(PKG_DIR, '..', '..')
const CLI_ENTRY = join(REPO_ROOT, 'packages', 'cli', 'src', 'index.ts')
const STRIPPED_ENV = [
  'MSTAR_HARNESS_DIR',
  'MSTAR_CONTROL_ROOT',
  'SDD_DIR',
  'MSTAR_HOST_SESSION_ID',
  'MSTAR_EXECUTION_IDENTITY',
  'MSTAR_WRITE_GATE',
]

function readPkg(): Record<string, unknown> {
  return JSON.parse(readFileSync(join(PKG_DIR, 'package.json'), 'utf8')) as Record<string, unknown>
}

function applyPatch(entries: EntryRow[], patches: PatchOp[]): EntryRow[] {
  const out = entries.map((row) => ({ ...row }))
  for (const patch of patches) {
    if (patch.insert !== undefined) {
      out.push(...patch.insert.map((row) => ({ ...row })))
      continue
    }
    const target = out.find((row) => row.id === patch.id)
    if (target === undefined) continue
    if (patch.config !== undefined) target.config = structuredClone(patch.config)
  }
  return out
}

function loadBundlePatch(): PatchOp[] {
  const pkg = readPkg() as { dsh?: { bundle?: { patch?: string } } }
  expect(pkg.dsh?.bundle?.patch).toBe('./bundle/cordis.patch.yml')
  return readBundlePatch()
}

function bundleRows(): EntryRow[] {
  const patches = loadBundlePatch()
  expect(patches).toHaveLength(1)
  const rows = patches[0]?.insert
  expect(rows?.map((entry) => entry.id)).toEqual(['mstar', 'mstar-mcp'])
  return rows!
}

function bundleRow(id: 'mstar' | 'mstar-mcp'): EntryRow {
  const row = bundleRows().find((entry) => entry.id === id)
  expect(row).toBeDefined()
  return row!
}

describe('profile bundle layer (Task 4)', () => {
  it('declares dsh.bundle.patch in the manifest and ships the patch file', () => {
    const pkg = readPkg() as { dsh?: { bundle?: { patch?: string } }; files?: string[] }
    expect(pkg.dsh?.bundle?.patch).toBe('./bundle/cordis.patch.yml')
    expect(existsSync(join(PKG_DIR, pkg.dsh?.bundle?.patch ?? ''))).toBe(true)
    expect(pkg.files).toContain('bundle')
  })

  it('parses as a dsh-bundle patch mounting mstar and mstar-mcp with caller session identity opt-in', () => {
    const row = bundleRow('mstar')
    expect(row.id).toBe('mstar')
    expect(row.name).toBe('@mstar-harness/dsh')
    const mcp = bundleRow('mstar-mcp')
    expect(mcp.name).toBe('@deepseek-ai/dsh-mcp-client')
    const config = mcp.config as Record<string, unknown>
    expect(config.serverName).toBe('mstar')
    expect(config.transport).toBe('stdio')
    expect(config.command).toBe('npx')
    const args = config.args as string[]
    expect(args).toContain('--trust-caller-session-id')
    const { version } = readPkg() as { version: string }
    expect(args[0]).toBe('-y')
    expect(args[1]).toBe(`@mstar-harness/cli@${version}`)
    expect(args[2]).toBe('mcp')
  })

  it('ships exactly one MCP row and no mstar-owned Linear row or mcp-client dependency', () => {
    const pkg = readPkg() as { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; peerDependencies?: Record<string, string> }
    const rows = bundleRows()
    const mcpRows = rows.filter((entry) => JSON.stringify(entry).includes('@deepseek-ai/dsh-mcp-client'))
    expect(mcpRows.map((entry) => entry.id)).toEqual(['mstar-mcp'])
    expect(mcpRows[0]?.disabled).not.toBe(true)
    expect(JSON.stringify(rows)).not.toContain('linear-mcp')
    expect(JSON.stringify(rows)).not.toContain('MSTAR_LINEAR_TOKEN')
    expect(rows.some((entry) => (entry.config as Record<string, unknown> | undefined)?.serverName === 'linear')).toBe(false)
    expect(pkg.dependencies?.['@deepseek-ai/dsh-mcp-client']).toBeUndefined()
    expect(pkg.devDependencies?.['@deepseek-ai/dsh-mcp-client']).toBeUndefined()
    expect(pkg.peerDependencies?.['@deepseek-ai/dsh-mcp-client']).toBeUndefined()
  })

  it('defaults Enforcement OFF and ships no deployment-owned config keys', () => {
    const config = bundleRow('mstar').config as Record<string, unknown>
    expect(config).toBeDefined()
    for (const key of ['enforcement', 'harnessDir', 'dispatchTools', 'dispatchBinding', 'skillRoots', 'bundledSkillDir']) {
      expect(config[key]).toBeUndefined()
    }
  })

  it('accepts the shipped row config through the plugin Config schema', () => {
    const config = bundleRow('mstar').config
    expect(() => plugin.Config(config as never)).not.toThrow()
  })

  it('round-trips whole-config replacement over a dsh-base layer (no deep merge)', () => {
    const base: EntryRow[] = [
      { id: 'llm', name: '@deepseek-ai/dsh-llm' },
      { id: 'skill', name: '@deepseek-ai/dsh-skill' },
    ]
    const afterBundle = applyPatch(base, loadBundlePatch())
    const row = afterBundle.find((entry) => entry.id === 'mstar')
    expect(row?.name).toBe('@mstar-harness/dsh')
    expect(row?.config).toEqual({})
    const afterUser = applyPatch(afterBundle, [{ id: 'mstar', config: { enforcement: 'soft' } }])
    const finalRow = afterUser.find((entry) => entry.id === 'mstar')
    expect(finalRow?.config).toEqual({ enforcement: 'soft' })
    expect((finalRow?.config as Record<string, unknown>).bundledSkillDir).toBeUndefined()
  })
})

function rowServerArgv(): string[] {
  const config = bundleRow('mstar-mcp').config as { command?: unknown; args?: unknown }
  expect(typeof config.command).toBe('string')
  const args = config.args as string[]
  const packageIndex = args.findIndex((arg) => arg.startsWith('@mstar-harness/cli@'))
  expect(packageIndex).toBeGreaterThanOrEqual(0)
  return args.slice(packageIndex + 1)
}

type JsonRpcResponse = {
  id?: number
  result?: { content?: Array<{ text?: string }>; structuredContent?: unknown; isError?: boolean }
  error?: unknown
}

function startRowServer(argv: readonly string[], cwd: string) {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value === undefined || STRIPPED_ENV.includes(key)) continue
    env[key] = value
  }
  const child = spawn(process.execPath, ['run', CLI_ENTRY, ...argv], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] })
  const waiters = new Map<number, (response: JsonRpcResponse) => void>()
  let buffer = ''
  let stderr = ''
  let nextId = 0
  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')
  child.stdout.on('data', (chunk: string) => {
    buffer += chunk
    while (true) {
      const newline = buffer.indexOf('\n')
      if (newline === -1) break
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (line === '') continue
      const response = JSON.parse(line) as JsonRpcResponse
      const waiter = response.id === undefined ? undefined : waiters.get(response.id)
      if (waiter !== undefined) {
        waiters.delete(response.id!)
        waiter(response)
      }
    }
  })
  child.stderr.on('data', (chunk: string) => { stderr += chunk })
  return {
    request(method: string, params: unknown): Promise<JsonRpcResponse> {
      const id = nextId++
      return new Promise((resolve, reject) => {
        waiters.set(id, resolve)
        child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
        setTimeout(() => reject(new Error(`mcp ${method} timed out\n${stderr}`)), 60_000).unref?.()
      })
    },
    notify(method: string, params: unknown): void {
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method, params })}\n`)
    },
    stop(): void {
      child.stdin.end()
      child.kill()
    },
    stderr: (): string => stderr,
  }
}

describe('the shipped mstar-mcp row, launched', () => {
  it('answers a root-free call and refuses a root consumer when no root is declared', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'mstar-dsh-row-'))
    const server = startRowServer(rowServerArgv(), cwd)
    try {
      const handshake = await server.request('initialize', {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'dsh-row-test', version: '0.0.0' },
      })
      expect((handshake.result as unknown as { serverInfo?: { name?: string } }).serverInfo?.name).toBe('mstar-harness')
      server.notify('notifications/initialized', {})

      const listed = await server.request('tools/list', {})
      const names = ((listed.result as unknown as { tools?: Array<{ name: string }> }).tools ?? []).map((tool) => tool.name)
      expect(names).toContain('mstar_status')
      expect(names).toContain('mstar_schema')

      const discovery = await server.request('tools/call', { name: 'mstar_schema', arguments: { family: 'plan' } })
      expect(discovery.result?.isError).toBe(false)

      // see packages/cli/src/mcp/stdio.ts
      const refused = await server.request('tools/call', { name: 'mstar_status', arguments: { action: 'validate' } })
      expect(refused.result?.isError).toBe(true)
      const text = (refused.result?.content ?? []).map((block) => block.text ?? '').join('\n')
      expect(text).toContain('mcp.control-root-unresolved')
      expect(text).toContain('retry this call with the absolute')
      expect(text).toContain('mstar harness paths')
      expect(text).not.toContain('pinned')
      expect(text).not.toContain('`harness`')
    } finally {
      server.stop()
      rmSync(cwd, { recursive: true, force: true })
    }
  }, 120_000)
})
