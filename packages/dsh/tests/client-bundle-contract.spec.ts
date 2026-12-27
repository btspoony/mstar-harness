/**
 * Task 7: the shipped client bundle's contract.
 *
 * This suite VERIFIES the artifact rather than adding anything:
 *
 * - the purity gate passes (a build that reaches the assertions has passed it);
 * - no `@deepseek-ai/*` VALUE import survived outside the loader table;
 * - no remote reference (offline, single artifact);
 * - the thin shell's plugin styles arrive through the `data-plugin-css` tag;
 * - the package no longer depends on `@mstar-harness/ui`;
 * - the size ceiling (500 KB) holds, and the measured size is reported.
 *
 * see packages/dsh/scripts/build-client-bundle.ts
 */

import { describe, expect, it } from 'bun:test'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { offTableDeepseekRequires } from '../scripts/build-client-bundle.ts'

/**
 * The artifact the plugin ships. This suite reads the BUILT bundle, so the run
 * order is: `bun run --cwd packages/dsh build` first, then this spec (the same
 * order the packed-artifact spec needs).
 */
const BUNDLE = join(import.meta.dir, '..', 'dist', 'client.js')
if (!existsSync(BUNDLE)) {
  throw new Error('dist/client.js is missing — run `bun run --cwd packages/dsh build-client` before this suite')
}
const text = readFileSync(BUNDLE, 'utf8')
const bytes = statSync(BUNDLE).size
const pkg = JSON.parse(readFileSync(join(import.meta.dir, '..', 'package.json'), 'utf8')) as {
  devDependencies?: Record<string, string>
  dependencies?: Record<string, string>
}

describe('client bundle — the shipped artifact', () => {
  it('stays under the 500 KB ceiling', () => {
    expect(bytes).toBeLessThanOrEqual(500 * 1024)
    // eslint-disable-next-line no-console
    console.log(`client bundle: ${bytes} B`)
  })

  it('carries no @deepseek-ai/* value import beyond the loader table', () => {
    expect(offTableDeepseekRequires(text)).toEqual([])
  })

  it('references no remote asset or endpoint', () => {
    expect(/https?:\/\//.test(text)).toBe(false)
  })

  it('inlines the thin shell styles through the plugin-tag mechanism', () => {
    expect(text).toContain('data-plugin-css')
  })

  it('carries no @mstar-harness/ui dependency or bundle reference', () => {
    expect(text).not.toContain('@mstar-harness/ui')
    expect(pkg.dependencies?.['@mstar-harness/ui']).toBeUndefined()
    expect(pkg.devDependencies?.['@mstar-harness/ui']).toBeUndefined()
  })
})
