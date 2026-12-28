/** see packages/dsh/bundle/cordis.patch.yml */
import { describe, expect, it } from 'bun:test'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import * as plugin from '../src/index.ts'
import { readBundlePatch, type EntryRow, type PatchOp } from './bundle-patch.ts'

const PKG_DIR = join(import.meta.dir, '..')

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
  expect(rows?.map((entry) => entry.id)).toEqual(['mstar'])
  return rows!
}

function bundleRow(id: 'mstar'): EntryRow {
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

  it('parses as a dsh-bundle patch mounting mstar only (0 default MCP tools)', () => {
    const row = bundleRow('mstar')
    expect(row.id).toBe('mstar')
    expect(row.name).toBe('@mstar-harness/dsh')
    const rows = bundleRows()
    expect(rows.some((entry) => JSON.stringify(entry).includes('dsh-mcp-client'))).toBe(false)
    expect(JSON.stringify(rows)).not.toContain('mcp')
  })

  it('ships no MCP row, Linear row, or mcp-client dependency', () => {
    const pkg = readPkg() as { dependencies?: Record<string, string>; devDependencies?: Record<string, string>; peerDependencies?: Record<string, string> }
    const rows = bundleRows()
    expect(rows.some((entry) => entry.id === 'mstar-mcp')).toBe(false)
    expect(JSON.stringify(rows)).not.toContain('@deepseek-ai/dsh-mcp-client')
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

