/**
 * see packages/dsh/src/gates/skill-lint.ts
 * Test coverage for skill-authoring lint on SKILL.md writes and direct lintSkillDoc/lintSkillWrite calls.
 */
import { describe, expect, it, afterEach } from 'bun:test'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import type { ValidationResult } from '@mstar-harness/engine/kernel'
import type { FsTarget } from '@deepseek-ai/dsh-fs'
import * as plugin from '../src/index.ts'
import { lintSkillDoc, lintSkillWrite, SkillLintVetoError, type SkillLintAdvisory } from '../src/index.ts'
import { bootApp, FakeLoaderRegistry, seedHarness, type BootOptions, type BootResult } from './harness.ts'

let booted: BootResult | undefined

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
})

const BODY = `# Temp Lint Skill

## Load Order

Load after the harness core skill.

## Workflow

Lint the document, then decide.

## Decision Rules

Never throw except as an intentional veto.

## Evidence

A failing test passes after the fix.

## References

Open the engine skill-authoring module.
`

const VALID_SKILL = `---
name: temp-lint-skill
description: Use when the harness lints skill writes in dev-time composition tests.
---

${BODY}
`

const NO_DESCRIPTION_SKILL = `---
name: temp-lint-skill
---

${BODY}
`

const BAD_TRIGGER_SKILL = `---
name: temp-lint-skill
description: Explains how to write plans with steps, tests, commits, and review gates.
---

${BODY}
`

const HOSTILE_SKILL = 'not a skill document at all\nno frontmatter, no sections\n'

const EPHEMERAL_SKILL = (citation: string) =>
  VALID_SKILL.replace('Lint the document, then decide.', `Lint the document, then decide. Calibrate against ${citation}.`)

const skillTarget = (root: string, name: string): FsTarget => {
  const path = join(root, name, 'SKILL.md')
  return { targetKey: path as FsTarget['targetKey'], displayPath: path }
}

async function seedSkill(root: string, name: string, content: string): Promise<void> {
  await mkdir(join(root, name), { recursive: true })
  await writeFile(join(root, name, 'SKILL.md'), content)
}

function captureAdvisories(ctx: BootResult['ctx'] | Context): SkillLintAdvisory[] {
  const advisories: SkillLintAdvisory[] = []
  ctx.on('mstar/skill-lint', (payload) => { advisories.push(payload) })
  return advisories
}

async function withTempRoot<T>(prefix: string, run: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), prefix))
  try {
    return await run(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

async function withSkillGate(
  opts: BootOptions & { useRootAs?: 'skillRoots' | 'bundledSkillDir' | 'none' },
  run: (ctx: { root: string; app: BootResult; advisories: SkillLintAdvisory[]; fire: (dir: string, name: string) => Promise<unknown> }) => Promise<void>,
): Promise<void> {
  const { useRootAs = 'skillRoots', ...bootOpts } = opts
  await withTempRoot('dsh-mstar-skilllint-', async (root) => {
    const config: BootOptions = useRootAs === 'skillRoots'
      ? { ...bootOpts, skillRoots: [root] }
      : useRootAs === 'bundledSkillDir'
        ? { ...bootOpts, bundledSkillDir: root }
        : bootOpts
    const app = booted = await bootApp(config)
    const advisories = captureAdvisories(app.ctx)
    const fire = (dir: string, name: string) =>
      app.ctx.waterfall('fs/write-intent', skillTarget(dir, name), {}, () => undefined)
    await run({ root, app, advisories, fire })
  })
}

function catchVeto(fn: () => unknown): SkillLintVetoError {
  let caught: unknown
  try {
    fn()
  } catch (error) {
    caught = error
  }
  expect(caught).toBeInstanceOf(SkillLintVetoError)
  return caught as SkillLintVetoError
}

describe('lintSkillDoc / lintSkillWrite — the lint core (incoming-doc branch)', () => {
  it('valid skill passes in both modes (no throw)', () => {
    expect(lintSkillDoc(VALID_SKILL).ok).toBe(true)
    expect(lintSkillWrite(VALID_SKILL, { target: '/s/SKILL.md', hard: true }).ok).toBe(true)
  })

  it.each([
    ['missing description', NO_DESCRIPTION_SKILL, 'lint.frontmatter.description.missing', true],
    ['bad trigger contract (workflow-summary description)', BAD_TRIGGER_SKILL, 'lint.frontmatter.description.workflow', false],
    ['hostile input (no frontmatter)', HOSTILE_SKILL, 'lint.frontmatter.missing', false],
  ])('%s → warn-mode gate and hard-mode typed veto', (_label, doc, expectedCode, assertVetoCode) => {
    const gate = lintSkillWrite(doc, { target: '/s/SKILL.md', hard: false })
    expect(gate.ok).toBe(false)
    expect(gate.violations.map((v) => v.code)).toContain(expectedCode)
    if (assertVetoCode) {
      const veto = catchVeto(() => lintSkillWrite(doc, { target: '/s/SKILL.md', hard: true }))
      expect(veto.code).toBe('skill-lint.veto')
      expect(veto.violations.map((v) => v.code)).toContain(expectedCode)
    } else if (expectedCode === 'lint.frontmatter.description.workflow') {
      expect(() => lintSkillWrite(doc, { target: '/s/SKILL.md', hard: true })).toThrow(SkillLintVetoError)
    }
  })

  it('five-question body violations join the frontmatter verdict', () => {
    const noSections = `---
name: temp-lint-skill
description: Use when the harness lints skill writes in dev-time composition tests.
---

# Only a heading
`
    const gate = lintSkillDoc(noSections)
    expect(gate.ok).toBe(false)
    const codes = gate.violations.map((v) => v.code)
    expect(codes).toContain('skill-authoring.five-question.workflow')
    expect(codes).toContain('skill-authoring.five-question.references')
    expect(codes).toContain('skill-authoring.five-question.load-order')
  })
})

describe('lintSkillDoc — ephemeral citation wiring', () => {
  it.each([
    ['concrete task-artifact citation', 'task-2-report', 'skill.ephemeral.task-artifact', true],
    ['concrete sdd-deeplink citation', '.mstar/sdd/00000816-example', 'skill.ephemeral.sdd-deeplink', false],
  ])('%s → %s (medium); warn gate / hard veto via lintSkillWrite', (_label, citation, expectedCode, checkWarn) => {
    const doc = EPHEMERAL_SKILL(citation)
    const gate = lintSkillDoc(doc)
    expect(gate.ok).toBe(false)
    const hit = gate.violations.find((v) => v.code === expectedCode)
    expect(hit).toBeDefined()
    expect(hit!.severity).toBe('medium')
    if (checkWarn) {
      expect(lintSkillWrite(doc, { target: '/s/SKILL.md', hard: false }).ok).toBe(false)
      const veto = catchVeto(() => lintSkillWrite(doc, { target: '/s/SKILL.md', hard: true }))
      expect(veto.violations.map((v) => v.code)).toContain(expectedCode)
    } else {
      expect(() => lintSkillWrite(doc, { target: '/s/SKILL.md', hard: true })).toThrow(SkillLintVetoError)
    }
  })

  it('both kinds on one line → both violations in source order, all medium', () => {
    const doc = EPHEMERAL_SKILL('.mstar/sdd/00000816-example/review/ cites task-3-report.md')
    const ephemeral = lintSkillDoc(doc).violations.filter((v) => v.code.startsWith('skill.ephemeral.'))
    expect(ephemeral.map((v) => v.code)).toEqual([
      'skill.ephemeral.sdd-deeplink',
      'skill.ephemeral.task-artifact',
    ])
    expect(ephemeral.every((v) => v.severity === 'medium')).toBe(true)
  })

  it('placeholder references (task-N-report, {SDD_DIR}, <plan-id>) pass the ephemeral check', () => {
    const gate = lintSkillDoc(EPHEMERAL_SKILL('task-N-report or {SDD_DIR}/task-N-report.md or <plan-id>'))
    expect(gate.ok).toBe(true)
    expect(gate.violations.filter((v) => v.code.startsWith('skill.ephemeral.'))).toEqual([])
  })

  it('real skills/ corpus sample: zero ephemeral violations', async () => {
    const skillsDir = fileURLToPath(new URL('../../../skills/', import.meta.url))
    const sample = [
      'mstar-sdd',
      'mstar-harness-core',
      'mstar-roles',
      'mstar-coding-behavior',
      'mstar-skill-authoring',
      'mstar-artifacts',
    ]
    for (const name of sample) {
      const doc = await readFile(join(skillsDir, name, 'SKILL.md'), 'utf8')
      expect(lintSkillDoc(doc).violations.filter((v) => v.code.startsWith('skill.ephemeral.'))).toEqual([])
    }
  })
})

describe('lintSkillDoc — classified profile, canonical fixture corpus (spec A4)', () => {
  type FixtureRow = {
    id: string
    skillId: string | null
    doc: string
    expectedKind: 'core' | 'runtime' | 'authoring'
    expectedMode: 'runtime' | 'authoring' | null
    expectedFiveQuestionCodes: string[] | null
    expectedFrontmatterCodes: string[]
  }
  const FIXTURES = JSON.parse(
    readFileSync(
      fileURLToPath(new URL('../../engine/test/fixtures/skill-lint-profiles.json', import.meta.url)),
      'utf8',
    ),
  ) as { schemaVersion: number; rows: FixtureRow[] }

  const fixtureById = (id: string) => FIXTURES.rows.find((r) => r.id === id)!
  const fiveQ = (gate: { violations: ValidationResult[] }) =>
    gate.violations.map((v) => v.code).filter((c) => c.startsWith('skill-authoring.five-question.'))
  const frontmatter = (gate: { violations: ValidationResult[] }) =>
    gate.violations.map((v) => v.code).filter((c) => c.startsWith('lint.frontmatter.'))

  it('every fixture row yields the canonical five-question + frontmatter decision for its skillId', () => {
    for (const row of FIXTURES.rows) {
      const gate = lintSkillDoc(row.doc, { skillId: row.skillId ?? undefined })
      expect(fiveQ(gate)).toEqual(row.expectedFiveQuestionCodes ?? [])
      expect(frontmatter(gate)).toEqual(row.expectedFrontmatterCodes)
      expect(gate.violations.filter((v) => v.code.startsWith('skill.ephemeral.'))).toEqual([])
    }
  })

  it('fence-quoted heading parity: fenced heading never covers while alias headings cover under runtime profile', () => {
    const fence = fixtureById('fence-only-headings-fail')
    const fenceGate = lintSkillDoc(fence.doc, { skillId: fence.skillId! })
    expect(fenceGate.ok).toBe(false)
    expect(fiveQ(fenceGate)).toEqual(['skill-authoring.five-question.workflow'])

    const alias = fixtureById('runtime-alias-pass')
    const aliasGate = lintSkillDoc(alias.doc, { skillId: alias.skillId! })
    expect(aliasGate.ok).toBe(true)
    expect(fiveQ(aliasGate)).toEqual([])
  })

  it('core row skip is the exemption at work: same body fails under non-mstar identity', () => {
    const core = fixtureById('core-exempt-frontmatter-stays')
    expect(fiveQ(lintSkillDoc(core.doc, { skillId: 'third-party-contrast' })).length).toBeGreaterThan(0)
    expect(fiveQ(lintSkillDoc(core.doc, { skillId: 'mstar-harness-core' }))).toEqual([])
  })

  it('doc-only calls stay strict authoring (no skillId = never loosened)', () => {
    for (const row of FIXTURES.rows) {
      expect(lintSkillDoc(row.doc)).toEqual(lintSkillDoc(row.doc, { skillId: undefined }))
    }
    const aliasRow = fixtureById('runtime-alias-pass')
    const docOnly = lintSkillDoc(aliasRow.doc)
    expect(docOnly.ok).toBe(false)
    expect(fiveQ(docOnly)).toEqual([
      'skill-authoring.five-question.workflow',
      'skill-authoring.five-question.decision-rules',
      'skill-authoring.five-question.evidence',
      'skill-authoring.five-question.references',
    ])
    expect(lintSkillDoc(aliasRow.doc, { skillId: aliasRow.skillId! }).violations).toEqual([])
  })

  it('lintSkillWrite derives the profile from the trusted resolved target basename', () => {
    const aliasRow = fixtureById('runtime-alias-pass')
    expect(lintSkillWrite(aliasRow.doc, { target: '/skills/mstar-alias-body/SKILL.md', hard: true }).ok).toBe(true)
    expect(() => lintSkillWrite(aliasRow.doc, { target: '/s/SKILL.md', hard: true })).toThrow(SkillLintVetoError)
  })

  it('blind slot lints with classified mode: runtime alias body on disk is a silent pass', async () => {
    await withSkillGate({}, async ({ root, advisories, fire }) => {
      await seedSkill(root, 'mstar-alias-body', fixtureById('runtime-alias-pass').doc)
      expect(await fire(root, 'mstar-alias-body')).toBeUndefined()
      expect(advisories).toHaveLength(0)
    })
  })

  it('content-blind hard intent keeps the repair escape on a classified-runtime doc', async () => {
    await withSkillGate({ enforcement: 'hard' }, async ({ root, advisories, fire }) => {
      await seedSkill(root, 'mstar-fence-skill', fixtureById('fence-only-headings-fail').doc)
      expect(await fire(root, 'mstar-fence-skill')).toBeUndefined()
      expect(advisories).toHaveLength(1)
      expect(advisories[0]!.hard).toBe(true)
      expect(advisories[0]!.repair).toBe(true)
      expect(advisories[0]!.result.violations.map((v) => v.code)).toContain('skill-authoring.five-question.workflow')
    })
  })
})

describe('skill lint gate — fs/write-intent listener (content-blind slot)', () => {
  it.each([
    {
      label: 'invalid on-disk SKILL.md (missing description) → warn advisory',
      skill: 'broken-skill',
      content: NO_DESCRIPTION_SKILL,
      enforcement: undefined,
      expectedCode: 'lint.frontmatter.description.missing',
      hard: false,
      repair: false,
      hardBlocked: false,
    },
    {
      label: 'bad trigger contract on disk → advisory with description.workflow',
      skill: 'bad-trigger',
      content: BAD_TRIGGER_SKILL,
      enforcement: undefined,
      expectedCode: 'lint.frontmatter.description.workflow',
      hard: false,
      repair: false,
      hardBlocked: false,
    },
    {
      label: 'valid skill on disk → silent pass',
      skill: 'good-skill',
      content: VALID_SKILL,
      enforcement: undefined,
      expectedCode: undefined,
      hard: false,
      repair: false,
      hardBlocked: false,
    },
    {
      label: 'missing SKILL.md (first create) → silent pass',
      skill: 'new-skill',
      content: undefined,
      enforcement: undefined,
      expectedCode: undefined,
      hard: false,
      repair: false,
      hardBlocked: false,
    },
    {
      label: 'hostile on-disk content → advisory (frontmatter.missing)',
      skill: 'hostile',
      content: HOSTILE_SKILL,
      enforcement: undefined,
      expectedCode: 'lint.frontmatter.missing',
      hard: false,
      repair: false,
      hardBlocked: false,
    },
    {
      label: 'hard mode + invalid on-disk → repair escape',
      skill: 'broken-skill',
      content: NO_DESCRIPTION_SKILL,
      enforcement: 'hard' as const,
      expectedCode: 'lint.frontmatter.description.missing',
      hard: true,
      repair: true,
      hardBlocked: true,
    },
    {
      label: 'hard mode + valid on-disk → silent pass',
      skill: 'good-skill',
      content: VALID_SKILL,
      enforcement: 'hard' as const,
      expectedCode: undefined,
      hard: true,
      repair: false,
      hardBlocked: false,
    },
  ])('$label', async ({ skill, content, enforcement, expectedCode, hard, repair, hardBlocked }) => {
    await withSkillGate(enforcement ? { enforcement } : {}, async ({ root, advisories, fire }) => {
      if (content !== undefined) await seedSkill(root, skill, content)
      expect(await fire(root, skill)).toBeUndefined()
      if (expectedCode === undefined) {
        expect(advisories).toHaveLength(0)
        return
      }
      expect(advisories).toHaveLength(1)
      const [advisory] = advisories
      expect(advisory!.operation).toBe('write')
      expect(advisory!.target).toBe(join(root, skill, 'SKILL.md'))
      expect(advisory!.canonical).toBe(`$DSH_BUNDLED_SKILL_DIR/${skill}/SKILL.md`)
      expect(advisory!.hard).toBe(hard)
      expect(advisory!.result.hardBlocked).toBe(hardBlocked)
      if (repair) expect(advisory!.repair).toBe(true)
      expect(advisory!.result.violations.map((v) => v.code)).toContain(expectedCode)
    })
  })

  it('hard via compass frontmatter (no Config override) → repair-escape advisory with hardBlocked', async () => {
    await withSkillGate({}, async ({ root, app, advisories, fire }) => {
      await seedHarness(app.harnessDir, {
        'iterations/v2.1.0/delivery-compass.md': '---\nstatus: active\nenforcement: hard\n---\n',
      })
      await seedSkill(root, 'broken-skill', NO_DESCRIPTION_SKILL)
      expect(await fire(root, 'broken-skill')).toBeUndefined()
      expect(advisories).toHaveLength(1)
      expect(advisories[0]!.hard).toBe(true)
      expect(advisories[0]!.repair).toBe(true)
      expect(advisories[0]!.result.hardBlocked).toBe(true)
    })
  })

  it('path-scoping: SKILL.md outside configured roots is untouched', async () => {
    await withSkillGate({}, async ({ advisories, fire }) => {
      await withTempRoot('dsh-mstar-skilllint-outside-', async (outside) => {
        await seedSkill(outside, 'unmanaged', NO_DESCRIPTION_SKILL)
        expect(await fire(outside, 'unmanaged')).toBeUndefined()
        expect(advisories).toHaveLength(0)
      })
    })
  })

  it('path-scoping: non-SKILL.md files under a configured root are untouched', async () => {
    await withSkillGate({}, async ({ root, app, advisories }) => {
      await mkdir(join(root, 'some-skill'), { recursive: true })
      const notesPath = join(root, 'some-skill', 'notes.md')
      await writeFile(notesPath, 'no frontmatter here')
      const notesTarget: FsTarget = { targetKey: notesPath as FsTarget['targetKey'], displayPath: notesPath }
      expect(await app.ctx.waterfall('fs/write-intent', notesTarget, {}, () => undefined)).toBeUndefined()
      expect(advisories).toHaveLength(0)
    })
  })

  it('bundledSkillDir roots are scoped too', async () => {
    await withSkillGate({ useRootAs: 'bundledSkillDir' }, async ({ root, advisories, fire }) => {
      await seedSkill(root, 'broken-skill', NO_DESCRIPTION_SKILL)
      await fire(root, 'broken-skill')
      expect(advisories).toHaveLength(1)
      expect(advisories[0]!.canonical).toBe('$DSH_BUNDLED_SKILL_DIR/broken-skill/SKILL.md')
    })
  })

  it('no skill roots configured → gate inert (no advisory)', async () => {
    await withSkillGate({ useRootAs: 'none' }, async ({ app, advisories, fire }) => {
      expect(await fire(app.root, 'unconfigured')).toBeUndefined()
      expect(advisories).toHaveLength(0)
    })
  })

  it('delegates to later deciders (single-slot waterfall composition)', async () => {
    await withSkillGate({}, async ({ root, app, fire }) => {
      await seedSkill(root, 'broken-skill', NO_DESCRIPTION_SKILL)
      let secondRan = false
      app.ctx.on('fs/write-intent', () => {
        secondRan = true
        return Promise.resolve({ kind: 'createIfAbsent' } as const)
      })
      expect(await fire(root, 'broken-skill')).toEqual({ kind: 'createIfAbsent' })
      expect(secondRan).toBe(true)
    })
  })

  it('unreadable on-disk document → degrade to allow with a degraded advisory', async () => {
    await withSkillGate({}, async ({ root, advisories, fire }) => {
      await mkdir(join(root, 'weird-skill', 'SKILL.md'), { recursive: true })
      expect(await fire(root, 'weird-skill')).toBeUndefined()
      expect(advisories).toHaveLength(1)
      expect(advisories[0]!.degraded).toBe(true)
      expect(advisories[0]!.hard).toBe(false)
      expect(advisories[0]!.repair).toBeUndefined()
      expect(advisories[0]!.result.ok).toBe(true)
      expect(advisories[0]!.canonical).toBe('$DSH_BUNDLED_SKILL_DIR/weird-skill/SKILL.md')
    })
  })

  it('a throwing advisory consumer is contained by the envelope', async () => {
    await withSkillGate({}, async ({ root, app, fire }) => {
      await seedSkill(root, 'broken-skill', NO_DESCRIPTION_SKILL)
      app.ctx.on('mstar/skill-lint', () => { throw new Error('consumer boom') })
      expect(await fire(root, 'broken-skill')).toBeUndefined()
    })
  })

  it('HMR disposal: fiber.dispose unwinds the listener; a reloaded fiber restores it', async () => {
    await withTempRoot('dsh-mstar-skilllint-', async (root) => {
      const ctx = new Context()
      new FakeLoaderRegistry(ctx)
      const advisories = captureAdvisories(ctx)
      try {
        await seedSkill(root, 'broken-skill', NO_DESCRIPTION_SKILL)
        const fiber = await ctx.plugin(plugin, { skillRoots: [root] })
        await ctx.waterfall('fs/write-intent', skillTarget(root, 'broken-skill'), {}, () => undefined)
        expect(advisories).toHaveLength(1)

        await fiber.dispose()
        const before = advisories.length
        expect(await ctx.waterfall('fs/write-intent', skillTarget(root, 'broken-skill'), {}, () => undefined)).toBeUndefined()
        expect(advisories.length).toBe(before)

        const reloaded = await ctx.plugin(plugin, { skillRoots: [root] })
        await ctx.waterfall('fs/write-intent', skillTarget(root, 'broken-skill'), {}, () => undefined)
        expect(advisories.length).toBe(before + 1)
        await reloaded.dispose()
      } finally {
        await ctx.fiber.dispose().catch(() => {})
      }
    })
  })
})
