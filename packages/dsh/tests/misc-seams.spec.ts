/**
 * see packages/dsh/src/gates/seams.ts
 */
import { describe, expect, it, afterEach } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { realpathSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { ROLE_MAPPING } from '@mstar-harness/engine/lint'
import { Context } from '@deepseek-ai/cordis'
import type { FsTarget } from '@deepseek-ai/dsh-fs'
import * as plugin from '../src/index.ts'
import {
  SeamVetoError,
  lintAuditWrite,
  lintCompoundWrite,
  lintDesignMdWrite,
  lintRolesWrite,
  type SeamLintAdvisory,
} from '../src/index.ts'
import { bootApp, gitInit, FakeLoaderRegistry, seedHarness, type BootResult } from './harness.ts'

let booted: BootResult | undefined
const tempRoots: string[] = []

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  await Promise.all(tempRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function makeTempRoot(prefix: string, canonical = false): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  const resolved = canonical ? realpathSync(dir) : dir
  tempRoots.push(resolved)
  return resolved
}

const target = (path: string): FsTarget => ({ targetKey: path as FsTarget['targetKey'], displayPath: path })

function captureAdvisories(ctx: BootResult['ctx'] | Context): SeamLintAdvisory[] {
  const seen: SeamLintAdvisory[] = []
  ctx.on('mstar/seam-lint', (payload) => { seen.push(payload) })
  return seen
}

async function seedFile(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, content)
}

const fireWrite = (ctx: BootResult['ctx'] | Context, path: string) =>
  ctx.waterfall('fs/write-intent', target(path), {}, () => undefined)

const reviewReportPath = (root: string, name = 'README.md'): string =>
  join(root, '.mstar', 'reviews', '2026-08-08-codebase-standard-1', name)

const DESIGN_VALID = `---
version: 0.1.0
name: "Fixture Design"
description: "A minimal valid design system fixture for seam tests."
colors:
  background-100: "#ffffff"
  gray-1000: "#171717"
typography:
  copy-16:
    fontFamily: Geist Sans
    fontSize: 16px
    fontWeight: 400
    lineHeight: 1.6
    letterSpacing: 0
spacing:
  base: 4px
  1: 4px
  2: 8px
rounded:
  sm: 6px
---
`

const DESIGN_DARK_VALID = DESIGN_VALID
  .replace('name: "Fixture Design"', 'name: "Fixture Design Dark"')
  .replace('"#ffffff"', '"#111111"')
  .replace('"#171717"', '"#f5f5f5"')

const DESIGN_BROKEN = DESIGN_VALID.replace('"#ffffff"', '"not-a-color"')
const DESIGN_DARK_PARITY_BROKEN = DESIGN_DARK_VALID.replace('  gray-1000: "#f5f5f5"\n', '')

const AUDIT_REPORT = `# Codebase audit — standard round 1

## Findings
Every order-list render issues 1+N queries.
`
const auditFixturePassword = randomBytes(24).toString('hex')
const AUDIT_SECRET = `${AUDIT_REPORT}\nconst password = "${auditFixturePassword}";\n`

const KNOWLEDGE_GOOD = `---
module: dispatch
date: 2026-08-08
problem_type: logic_error
category: logic-errors
severity: high
symptoms:
  - "Assignment parser returned null for a valid header"
root_cause: "The grammar regex required a trailing colon."
resolution_type: code_fix
---
`
const KNOWLEDGE_BROKEN = KNOWLEDGE_GOOD.replace('module: dispatch\n', '')
const KNOWLEDGE_MIXED_REF = `${KNOWLEDGE_GOOD}\nSee \`src/present.ts\` and \`src/missing.ts\`.\n`
const KNOWLEDGE_NONE = '# Knowledge\n\nBody only.\n'

async function seedRolesDir(
  root: string,
  options: { missing?: string[]; loadOrderOk?: boolean } = {},
): Promise<void> {
  const roles = join(root, 'mstar-roles')
  const references = join(roles, 'references')
  await mkdir(references, { recursive: true })
  const skill = [
    '---',
    'name: mstar-roles',
    'description: Fixture role hub.',
    '---',
    '',
    '## Load Order (Required)',
    '',
    '1. Read `mstar-harness-core` first (global entry; conflict authority).',
    '2. Read `references/<role>.md` **identity-first** — mission and NEVER rules before any skill list.',
    '3. Apply the Assignment `Skill presets:` decision: explicit `none` ⇒ identity only; omitted on a substantive round ⇒ `standard` preset; **role-owned** methods load regardless of preset; **unknown preset** ⇒ Needs Context / Blocked.',
    '',
    '## Role Reference Mapping',
    '',
    '| Agent id | Reference file |',
    '| --- | --- |',
    ...ROLE_MAPPING.map(({ agentId, reference }) => `| \`${agentId}\` | \`${reference}\` |`),
    '',
    '## Parameter Table (SSOT)',
    '',
    '### Dev track (`fullstack-dev` family)',
    '| role_id | track |',
    '| --- | --- |',
    '| `fullstack-dev` | `primary` |',
    '| `fullstack-dev-2` | `parallel_secondary` |',
    '',
    '### QC reviewer (`qc-specialist*` family)',
    '| role_id | reviewer_index | focus | report_suffix |',
    '| --- | --- | --- | --- |',
    '| `qc-specialist` | `1` | Architecture, contracts, and maintainability risk | `qc1` |',
    '| `qc-specialist-2` | `2` | Security, correctness, concurrency, and reliability risk | `qc2` |',
    '',
  ].join('\n')
  await writeFile(join(roles, 'SKILL.md'), skill)
  for (const file of new Set(ROLE_MAPPING.map(({ reference }) => basename(reference)))) {
    if (options.missing?.includes(file)) continue
    await writeFile(join(references, file), `# ${file}\n`)
  }
  const sibling = join(root, 'mstar-compound')
  await mkdir(sibling, { recursive: true })
  const loadOrder = options.loadOrderOk === false
    ? '## Load Order\n\n1. Nothing here.\n'
    : '## Load Order\n\n1. Read `mstar-harness-core` first.\n'
  await writeFile(join(sibling, 'SKILL.md'), `---\nname: mstar-compound\ndescription: Fixture sibling skill.\n---\n\n${loadOrder}`)
}

function expectVeto(fn: () => unknown, seam: SeamLintAdvisory['seam'], code: string): void {
  let veto: unknown
  try {
    fn()
  } catch (error) {
    veto = error
  }
  expect(veto).toBeInstanceOf(SeamVetoError)
  const typed = veto as SeamVetoError
  expect(typed.code).toBe('seam.veto')
  expect(typed.seam).toBe(seam)
  expect(typed.violations.map((v) => v.code)).toContain(code)
}

function expectAdvisoryMatch(
  advisories: SeamLintAdvisory[],
  expected: { seam: SeamLintAdvisory['seam']; code?: string; hard?: boolean; repair?: boolean; degraded?: boolean },
): void {
  expect(advisories).toHaveLength(1)
  const advisory = advisories[0]!
  expect(advisory.seam).toBe(expected.seam)
  if (expected.code !== undefined) {
    expect(advisory.result.violations.map((v) => v.code)).toContain(expected.code)
  }
  if (expected.hard !== undefined) {
    expect(advisory.hard).toBe(expected.hard)
    if (!expected.degraded) expect(advisory.result.hardBlocked).toBe(expected.hard)
  }
  if (expected.repair !== undefined) expect(advisory.repair).toBe(expected.repair)
  if (expected.degraded !== undefined) {
    expect(advisory.degraded).toBe(expected.degraded)
    expect(advisory.result.ok).toBe(true)
  }
}

describe('lint*Write — known-doc branch (warn gate; hard veto)', () => {
  it.each([
    ['design-md', () => lintDesignMdWrite(DESIGN_BROKEN, { target: '/d/DESIGN.md', hard: false }), () => lintDesignMdWrite(DESIGN_BROKEN, { target: '/d/DESIGN.md', hard: true }), 'design-md.tokens.color-format'],
    ['audit', () => lintAuditWrite(AUDIT_SECRET, { target: '/r/README.md', hard: false }), () => lintAuditWrite(AUDIT_SECRET, { target: '/r/README.md', hard: true }), 'audit.secrets.found'],
    ['compound', () => lintCompoundWrite(KNOWLEDGE_BROKEN, { target: '/k/doc.md', hard: false }), () => lintCompoundWrite(KNOWLEDGE_BROKEN, { target: '/k/doc.md', hard: true }), 'compound.schema.missing-field'],
  ] as const)('%s: broken doc warns in soft mode and throws SeamVetoError in hard mode', (seam, soft, hard, code) => {
    const gate = soft()
    expect(gate.ok).toBe(false)
    expect(gate.violations.map((v) => v.code)).toContain(code)
    expectVeto(hard, seam, code)
  })

  it('audit: a clean report passes', () => {
    const gate = lintAuditWrite(AUDIT_REPORT, { target: '/r/README.md', hard: true })
    expect(gate.ok).toBe(true)
    expect(gate.violations).toEqual([])
  })

  it('compound: missing referenced path is flagged when a project root is known', async () => {
    const root = await makeTempRoot('dsh-mstar-compound-')
    await seedFile(join(root, 'src', 'present.ts'), 'export const ok = true\n')
    const gate = lintCompoundWrite(KNOWLEDGE_MIXED_REF, { target: '/k/doc.md', hard: false, harnessDir: join(root, '.mstar') })
    expect(gate.ok).toBe(false)
    expect(gate.violations.map((v) => v.code)).toContain('compound.reference.missing-file')
    expect(gate.violations.some((v) => v.message.includes('src/present.ts'))).toBe(false)
  })

  it('roles: broken mapping warns and vetoes in hard mode', async () => {
    const root = await makeTempRoot('dsh-mstar-roles-')
    await seedRolesDir(root, { missing: ['fullstack-dev-shared.md'] })
    const targetPath = join(root, 'mstar-roles', 'SKILL.md')
    const gate = lintRolesWrite('ignored', { target: targetPath, hard: false })
    expect(gate.ok).toBe(false)
    expect(gate.violations.map((v) => v.code)).toContain('roles.mapping.reference.missing')
    expectVeto(() => lintRolesWrite('ignored', { target: targetPath, hard: true }), 'roles', 'roles.mapping.reference.missing')
  })

  it('roles: load-order violation in a sibling skill joins the verdict', async () => {
    const root = await makeTempRoot('dsh-mstar-roles-')
    await seedRolesDir(root, { loadOrderOk: false })
    const gate = lintRolesWrite('ignored', { target: join(root, 'mstar-roles', 'SKILL.md'), hard: false })
    expect(gate.ok).toBe(false)
    expect(gate.violations.map((v) => v.code)).toContain('roles.loadorder.core.missing')
  })

  it('roles: task-pack inventory violation joins verdict; inventory-less fixture passes', async () => {
    const root = await makeTempRoot('dsh-mstar-roles-')
    await seedRolesDir(root)
    const inventoryFile = join(root, 'mstar-harness-core', 'references', 'entry-inventory.md')
    await seedFile(
      inventoryFile,
      '# Entry inventory\n\n| Entry | Mode | View | Closure |\n|---|---|---|---|\n| `broken` skill (standalone pack) | `direct · read-only` | `none` | `pack` |\n',
    )
    const broken = lintRolesWrite('ignored', { target: join(root, 'mstar-roles', 'SKILL.md'), hard: false })
    expect(broken.violations.map((v) => v.code)).toContain('taskpack.inventory.stale')
    expect(broken.violations.some((v) => v.code === 'taskpack.inventory.stale' && v.message.includes('"broken skill"'))).toBe(true)
    await rm(inventoryFile, { force: true })
    const isolated = lintRolesWrite('ignored', { target: join(root, 'mstar-roles', 'SKILL.md'), hard: false })
    expect(isolated.violations.some((v) => v.code.startsWith('taskpack.'))).toBe(false)
  })

  it('roles: registered orche passes through the load-order gate', async () => {
    const root = await makeTempRoot('dsh-mstar-roles-')
    await seedRolesDir(root)
    await seedFile(
      join(root, 'mstar-harness-core', 'references', 'entry-inventory.md'),
      '# Entry inventory\n\n| Entry | Mode | View | Closure |\n|---|---|---|---|\n| `orche` skill (standalone pack) | `orchestration` | `none` | `pack` |\n',
    )
    const orche = '---\nname: orche\n---\n# Orche\n\n## Entry\n\n- Mode: `orchestration`; View: none.\n\n## Load Order\n\n'
      + '- Standalone task pack: stop and hand off to the lead entry on lifecycle or authorization needs.\n'
      + '- Closure: `skill=orche; unconditional=SKILL.md; excluded=mstar-harness-core+mstar-roles+mstar-host`\n'
    const orcheFile = join(root, 'orche', 'SKILL.md')
    await seedFile(orcheFile, orche)
    expect(lintRolesWrite('ignored', { target: join(root, 'mstar-roles', 'SKILL.md'), hard: false }).violations.map((v) => v.code))
      .not.toContain('roles.loadorder.standalone.missing')
    await seedFile(orcheFile, orche.replace('Standalone task pack: ', ''))
    expect(lintRolesWrite('ignored', { target: join(root, 'mstar-roles', 'SKILL.md'), hard: false }).violations.map((v) => v.code))
      .toContain('roles.loadorder.standalone.missing')
  })
})

describe('design-md gate — fs/write-intent listener', () => {
  type DesignCase = {
    name: string
    files?: Record<string, string>
    dirs?: string[]
    targetFile: string
    enforcement?: 'hard'
    compass?: string
    expected?: { code?: string; hard?: boolean; repair?: boolean; degraded?: boolean }
  }

  it.each<DesignCase>([
    { name: 'broken DESIGN.md → warn advisory', files: { 'DESIGN.md': DESIGN_BROKEN }, targetFile: 'DESIGN.md', expected: { code: 'design-md.tokens.color-format', hard: false } },
    { name: 'valid DESIGN.md → silent pass', files: { 'DESIGN.md': DESIGN_VALID, 'DESIGN.dark.md': DESIGN_DARK_VALID }, targetFile: 'DESIGN.md' },
    { name: 'parity violation (dark missing key)', files: { 'DESIGN.md': DESIGN_VALID, 'DESIGN.dark.md': DESIGN_DARK_PARITY_BROKEN }, targetFile: 'DESIGN.md', expected: { code: 'design-md.parity.missing-dark' } },
    { name: 'DESIGN.dark.md target scoped too', files: { 'DESIGN.md': DESIGN_VALID, 'DESIGN.dark.md': DESIGN_BROKEN }, targetFile: 'DESIGN.dark.md', expected: { code: 'design-md.tokens.color-format' } },
    { name: 'hard mode → repair escape', files: { 'DESIGN.md': DESIGN_BROKEN }, targetFile: 'DESIGN.md', enforcement: 'hard', expected: { hard: true, repair: true } },
    { name: 'hard via compass frontmatter → repair escape', files: { 'DESIGN.md': DESIGN_BROKEN }, targetFile: 'DESIGN.md', compass: '---\nstatus: active\nenforcement: hard\n---\n', expected: { hard: true, repair: true } },
    { name: 'missing DESIGN.md (first create) → silent pass', targetFile: 'DESIGN.md' },
    { name: 'non-DESIGN file untouched', files: { 'design-notes.md': DESIGN_BROKEN }, targetFile: 'design-notes.md' },
    { name: 'hostile content → missing-frontmatter', files: { 'DESIGN.md': 'no frontmatter at all\n' }, targetFile: 'DESIGN.md', expected: { code: 'design-md.tokens.missing-frontmatter' } },
    { name: 'directory named DESIGN.md → degraded allow', dirs: ['DESIGN.md'], targetFile: 'DESIGN.md', expected: { degraded: true, hard: false } },
  ])('$name', async ({ files = {}, dirs = [], targetFile, enforcement, compass, expected }) => {
    const root = await makeTempRoot('dsh-mstar-designmd-')
    booted = await bootApp(enforcement === undefined ? undefined : { enforcement })
    if (compass !== undefined) await seedHarness(booted.harnessDir, { 'iterations/v2.1.0/delivery-compass.md': compass })
    for (const [rel, body] of Object.entries(files)) await seedFile(join(root, rel), body)
    for (const rel of dirs) await mkdir(join(root, rel), { recursive: true })
    const advisories = captureAdvisories(booted.ctx)

    expect(await fireWrite(booted.ctx, join(root, targetFile))).toBeUndefined()
    if (expected === undefined) {
      expect(advisories).toHaveLength(0)
    } else {
      expect(advisories[0]!.operation).toBe('write')
      expectAdvisoryMatch(advisories, { seam: 'design-md', ...expected })
      if (expected.degraded) expect(advisories[0]!.repair).toBeUndefined()
    }
  })
})

describe('audit gate — fs/write-intent listener ({REVIEW_DIR} scope)', () => {
  type AuditCase = {
    name: string
    pathOf: (root: string) => string
    body: string
    bootOpts?: { enforcement?: 'hard'; harnessDir?: null }
    expected?: { code?: string; hard?: boolean; repair?: boolean }
  }

  it.each<AuditCase>([
    { name: 'secret in report → warn advisory', pathOf: (r) => reviewReportPath(r), body: AUDIT_SECRET, expected: { code: 'audit.secrets.found' } },
    { name: 'clean report → silent pass', pathOf: (r) => reviewReportPath(r), body: AUDIT_REPORT },
    { name: 'non-markdown sidecar untouched', pathOf: (r) => reviewReportPath(r, 'findings.json'), body: AUDIT_SECRET },
    { name: 'hard mode + secret → repair escape', pathOf: (r) => reviewReportPath(r), body: AUDIT_SECRET, bootOpts: { enforcement: 'hard' }, expected: { hard: true, repair: true } },
    { name: 'plan .md outside {REVIEW_DIR} untouched', pathOf: (r) => join(r, 'plans', '001-fix-n1.md'), body: AUDIT_SECRET },
    { name: 'run README.md is in scope', pathOf: (r) => reviewReportPath(r, 'README.md'), body: AUDIT_SECRET, expected: { code: 'audit.secrets.found' } },
    { name: 'no harness dir → reviews segment still scopes seam', pathOf: (r) => join(r, 'reviews', '2026-08-08-pr134', 'report.md'), body: AUDIT_SECRET, bootOpts: { harnessDir: null }, expected: { code: 'audit.secrets.found' } },
  ])('$name', async ({ pathOf, body, bootOpts, expected }) => {
    const root = await makeTempRoot('dsh-mstar-audit-', true)
    booted = await bootApp({ root, ...bootOpts })
    const file = pathOf(root)
    await seedFile(file, body)
    const advisories = captureAdvisories(booted.ctx)

    expect(await fireWrite(booted.ctx, file)).toBeUndefined()
    if (expected === undefined) expect(advisories).toHaveLength(0)
    else expectAdvisoryMatch(advisories, { seam: 'audit', ...expected })
  })
})

describe('compound gate — fs/write-intent listener ({HARNESS_DIR}/knowledge scope)', () => {
  type CompoundCase = {
    name: string
    relPath: string
    body: string
    underHarness?: boolean
    extraFiles?: Record<string, string>
    enforcement?: 'hard'
    expected?: { code?: string; hard?: boolean; repair?: boolean; absentText?: string }
  }

  it.each<CompoundCase>([
    { name: 'broken doc → warn advisory', relPath: 'knowledge/logic-errors/broken.md', body: KNOWLEDGE_BROKEN, expected: { code: 'compound.schema.missing-field' } },
    { name: 'valid doc → silent pass', relPath: 'knowledge/logic-errors/good.md', body: KNOWLEDGE_GOOD },
    { name: 'missing referenced path flagged', relPath: 'knowledge/logic-errors/refs.md', body: KNOWLEDGE_MIXED_REF, extraFiles: { 'src/present.ts': 'export const ok = true\n' }, expected: { code: 'compound.reference.missing-file', absentText: 'src/present.ts' } },
    { name: 'hard mode + broken → repair escape', relPath: 'knowledge/logic-errors/broken.md', body: KNOWLEDGE_BROKEN, enforcement: 'hard', expected: { hard: true, repair: true } },
    { name: 'markdown outside knowledge dir untouched', relPath: 'plans/001-fix.md', body: KNOWLEDGE_BROKEN, underHarness: true },
    { name: 'knowledge README.md index untouched', relPath: 'knowledge/README.md', body: '# Knowledge index\n' },
    { name: 'hostile (no frontmatter) → missing-frontmatter', relPath: 'knowledge/logic-errors/none.md', body: KNOWLEDGE_NONE, expected: { code: 'compound.schema.missing-frontmatter' } },
  ])('$name', async ({ relPath, body, underHarness, extraFiles = {}, enforcement, expected }) => {
    booted = await bootApp(enforcement === undefined ? undefined : { enforcement })
    for (const [rel, content] of Object.entries(extraFiles)) await seedFile(join(booted.root, rel), content)
    const base = underHarness ? booted.harnessDir : join(booted.root, '.agents')
    await seedHarness(base, { [relPath]: body })
    const advisories = captureAdvisories(booted.ctx)

    expect(await fireWrite(booted.ctx, join(base, relPath))).toBeUndefined()
    if (expected === undefined) {
      expect(advisories).toHaveLength(0)
    } else {
      expectAdvisoryMatch(advisories, { seam: 'compound', code: expected.code, hard: expected.hard, repair: expected.repair })
      if (expected.absentText !== undefined) {
        expect(advisories[0]!.result.violations.some((v) => v.message.includes(expected.absentText!))).toBe(false)
      }
    }
  })

  it('anchors the scope on the harness checkout, not the harness dir parent (nested harness)', async () => {
    const root = await makeTempRoot('dsh-mstar-nested-')
    gitInit(root)
    const nestedHarness = join(root, 'runtime', 'harness')
    await mkdir(nestedHarness, { recursive: true })
    booted = await bootApp({ root, harnessDir: nestedHarness })
    const doc = join(root, '.agents', 'knowledge', 'logic-errors', 'broken.md')
    await seedFile(doc, KNOWLEDGE_BROKEN)
    const advisories = captureAdvisories(booted.ctx)

    await fireWrite(booted.ctx, doc)
    expectAdvisoryMatch(advisories, { seam: 'compound', code: 'compound.schema.missing-field' })
  })
})

describe('roles gate — fs/write-intent listener (mstar-roles scope)', () => {
  type RolesCase = {
    name: string
    seed?: { missing?: string[]; loadOrderOk?: boolean }
    extraFile?: [string, string]
    targetRel: string
    enforcement?: 'hard'
    expected?: { code?: string; hard?: boolean; repair?: boolean }
  }

  it.each<RolesCase>([
    { name: 'broken mapping → warn advisory', seed: { missing: ['fullstack-dev-shared.md'] }, targetRel: 'mstar-roles/SKILL.md', expected: { code: 'roles.mapping.reference.missing' } },
    { name: 'complete roles dir → silent pass', seed: {}, targetRel: 'mstar-roles/SKILL.md' },
    { name: 'load-order violation in sibling skill', seed: { loadOrderOk: false }, targetRel: 'mstar-roles/SKILL.md', expected: { code: 'roles.loadorder.core.missing' } },
    { name: 'references/*.md targets scoped too', seed: { missing: ['architect.md'] }, extraFile: ['mstar-roles/references/project-manager.md', '# project-manager.md\n'], targetRel: 'mstar-roles/references/project-manager.md', expected: { code: 'roles.mapping.reference.missing' } },
    { name: 'hard mode + broken → repair escape', seed: { missing: ['fullstack-dev-shared.md'] }, targetRel: 'mstar-roles/SKILL.md', enforcement: 'hard', expected: { hard: true, repair: true } },
    { name: 'non-role file untouched', seed: { missing: ['fullstack-dev-shared.md'] }, targetRel: 'mstar-roles/notes.md' },
    { name: 'first create (no SKILL.md) → silent pass', targetRel: 'mstar-roles/SKILL.md' },
  ])('$name', async ({ seed, extraFile, targetRel, enforcement, expected }) => {
    const root = await makeTempRoot('dsh-mstar-roles-')
    if (seed !== undefined) await seedRolesDir(root, seed)
    else await mkdir(join(root, 'mstar-roles'), { recursive: true })
    if (extraFile !== undefined) await seedFile(join(root, extraFile[0]), extraFile[1])
    booted = await bootApp(enforcement === undefined ? undefined : { enforcement })
    const advisories = captureAdvisories(booted.ctx)

    expect(await fireWrite(booted.ctx, join(root, targetRel))).toBeUndefined()
    if (expected === undefined) expect(advisories).toHaveLength(0)
    else expectAdvisoryMatch(advisories, { seam: 'roles', ...expected })
  })
})

describe('shared envelope', () => {
  it('delegates to later deciders (single-slot waterfall composition)', async () => {
    const root = await makeTempRoot('dsh-mstar-seams-')
    booted = await bootApp()
    await seedFile(join(root, 'DESIGN.md'), DESIGN_BROKEN)
    let secondRan = false
    booted.ctx.on('fs/write-intent', () => {
      secondRan = true
      return Promise.resolve({ kind: 'createIfAbsent' } as const)
    })

    const intent = await fireWrite(booted.ctx, join(root, 'DESIGN.md'))
    expect(intent).toEqual({ kind: 'createIfAbsent' })
    expect(secondRan).toBe(true)
  })

  it('a throwing advisory consumer is contained by the envelope', async () => {
    const root = await makeTempRoot('dsh-mstar-seams-')
    booted = await bootApp()
    await seedFile(join(root, 'DESIGN.md'), DESIGN_BROKEN)
    booted.ctx.on('mstar/seam-lint', () => { throw new Error('consumer boom') })

    expect(await fireWrite(booted.ctx, join(root, 'DESIGN.md'))).toBeUndefined()
  })

  it('HMR disposal unwinds all listeners and a reloaded fiber restores them', async () => {
    const root = await makeTempRoot('dsh-mstar-seams-hmr-')
    const ctx = new Context()
    new FakeLoaderRegistry(ctx)
    const advisories = captureAdvisories(ctx)
    try {
      const harnessDir = join(root, '.mstar')
      await mkdir(harnessDir, { recursive: true })
      const audit = reviewReportPath(root)
      await seedFile(join(root, 'DESIGN.md'), DESIGN_BROKEN)
      await seedFile(audit, AUDIT_SECRET)

      const fiber = await ctx.plugin(plugin, { harnessDir })
      await fireWrite(ctx, join(root, 'DESIGN.md'))
      await fireWrite(ctx, audit)
      expect(advisories).toHaveLength(2)

      await fiber.dispose()
      const before = advisories.length
      expect(await fireWrite(ctx, join(root, 'DESIGN.md'))).toBeUndefined()
      expect(advisories.length).toBe(before)

      const reloaded = await ctx.plugin(plugin, { harnessDir })
      await fireWrite(ctx, join(root, 'DESIGN.md'))
      await fireWrite(ctx, audit)
      expect(advisories.length).toBe(before + 2)
      await reloaded.dispose()
    } finally {
      await ctx.fiber.dispose().catch(() => {})
    }
  })
})
