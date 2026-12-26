/**
 * see packages/dsh/src/gates/_shared.ts
 * Test coverage for skill-filesystem registration, root resolution, mirror frontmatter, and plugin skill mounting.
 */
import { describe, expect, it, test, afterEach } from 'bun:test'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import { resolveSkillRoot } from '@mstar-harness/engine/kernel'
import { lintSkillFrontmatter } from '@mstar-harness/engine/lint'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import { Config as SkillLocalSchema } from '@deepseek-ai/dsh-skill-filesystem'
import * as plugin from '../src/index.ts'
import { DshHostAdapter, skillLocalConfig } from '../src/index.ts'
import { resolvePackagedSkillsDir } from '../src/gates/_shared.ts'
import { bootApp, FakeLoaderRegistry, isCiEnvironment, LOCAL_SKILL_MOUNT_SKIP_REASON, type BootResult } from './harness.ts'

let booted: BootResult | undefined

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
})

const MIRROR_SKILLS = fileURLToPath(new URL('../../../skills/', import.meta.url))
const PKG_DIR = fileURLToPath(new URL('..', import.meta.url))
const MIRROR_SKILLS_SAMPLE: string[] = ['mstar-conventions', 'mstar-harness-core', 'mstar-sdd']

function packagedBundled(): string | undefined {
  const dir = join(PKG_DIR, 'harness-skills')
  return existsSync(dir) ? dir : undefined
}

async function withTempDir<T>(run: (root: string) => Promise<T>): Promise<T> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-mstar-skills-'))
  try {
    return await run(root)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

async function withSkillRoot<T>(run: (root: string) => Promise<T>): Promise<T> {
  return withTempDir(async (root) => {
    await mkdir(join(root, 'temp-one'), { recursive: true })
    await writeFile(
      join(root, 'temp-one', 'SKILL.md'),
      '---\nname: temp-one\ndescription: A temp skill for dev-time composition tests.\n---\n\n# Temp One\n\nBody of temp-one.\n',
    )
    await writeFile(
      join(root, 'temp-two.md'),
      '---\nname: temp-two\ndescription: A flat temp skill file for dev-time composition tests.\n---\n\n# Temp Two\n\nBody of temp-two.\n',
    )
    return run(root)
  })
}

describe('skillLocalConfig — registration payload contract shape', () => {
  it('defaults the bundled root to the packaged harness-skills mirror when no roots are configured', () => {
    const payload = skillLocalConfig({})
    if (payload === undefined) {
      expect(existsSync(join(PKG_DIR, 'harness-skills'))).toBe(false)
      return
    }
    expect(payload.providerName).toBe('mstar')
    expect(payload.includeDefaultRoots).toBe(false)
    expect(payload.bundledSkillDir).toBe(join(PKG_DIR, 'harness-skills'))
    expect(payload.customSkillDirs).toBeUndefined()
  })

  it.each([
    [
      'maps skillRoots to customSkillDirs',
      { skillRoots: ['/mirror/skills'] },
      () => ({
        providerName: 'mstar',
        includeDefaultRoots: false,
        customSkillDirs: ['/mirror/skills'],
        ...(packagedBundled() !== undefined ? { bundledSkillDir: packagedBundled() } : {}),
      }),
    ],
    [
      'maps bundledSkillDir through',
      { bundledSkillDir: '/pkg/skills' },
      () => ({ providerName: 'mstar', includeDefaultRoots: false, bundledSkillDir: '/pkg/skills' }),
    ],
    [
      'combines custom roots and bundled root',
      { skillRoots: ['/a/skills'], bundledSkillDir: '/pkg/skills' },
      () => ({ providerName: 'mstar', includeDefaultRoots: false, customSkillDirs: ['/a/skills'], bundledSkillDir: '/pkg/skills' }),
    ],
  ])('%s', (_label, input, expected) => {
    expect(skillLocalConfig(input)).toEqual(expected())
  })

  it('filters blank root entries', () => {
    expect(skillLocalConfig({ skillRoots: ['/a/skills', '', '/b/skills'] })?.customSkillDirs).toEqual(['/a/skills', '/b/skills'])
  })

  it('every payload parses through the skill-filesystem Config schema', () => {
    for (const payload of [
      skillLocalConfig({ skillRoots: ['/mirror/skills'] }),
      skillLocalConfig({ bundledSkillDir: '/pkg/skills' }),
      skillLocalConfig({ skillRoots: ['/a/skills'], bundledSkillDir: '/pkg/skills' }),
    ]) {
      const parsed = SkillLocalSchema(payload)
      expect(parsed.providerName).toBe('mstar')
      expect(parsed.includeDefaultRoots).toBe(false)
    }
  })
})

describe('resolveSkillRoot (frozen canonical form, Task 1)', () => {
  it.each([
    [{ skill: 'mstar-conventions' }, '$DSH_BUNDLED_SKILL_DIR/mstar-conventions'],
    [
      { skill: 'mstar-conventions', rel: 'references/plan-files-and-reports.md' },
      '$DSH_BUNDLED_SKILL_DIR/mstar-conventions/references/plan-files-and-reports.md',
    ],
  ])('resolves %j → %s', (args, expected) => {
    expect(resolveSkillRoot('dsh', args)).toBe(expected)
  })
})

describe('resolvePackagedSkillsDir — dual-depth direct resolution', () => {
  const SOURCE_DEPTH_URL = new URL('../src/gates/_shared.ts', import.meta.url).href
  const DIST_DEPTH_URL = new URL('../dist/index.js', import.meta.url).href
  const CANONICAL_MIRROR = join(PKG_DIR, 'harness-skills')

  it.each([
    ['source layout (src/gates/_shared.ts)', SOURCE_DEPTH_URL, true],
    ['dist layout (dist/index.js)', DIST_DEPTH_URL, false],
  ])('%s resolves to the canonical mirror', (_label, url, rejectSrcMirror) => {
    const dir = resolvePackagedSkillsDir(url)
    if (rejectSrcMirror) expect(dir).not.toBe(join(PKG_DIR, 'src', 'harness-skills'))
    expect(dir).toBe(existsSync(CANONICAL_MIRROR) ? CANONICAL_MIRROR : undefined)
  })

  it('both depths agree — a single canonical mount from either layout', () => {
    expect(resolvePackagedSkillsDir(SOURCE_DEPTH_URL)).toBe(resolvePackagedSkillsDir(DIST_DEPTH_URL))
  })
})

describe('mirror skills/ frontmatter contract (engine lintSkillFrontmatter)', () => {
  it.each(MIRROR_SKILLS_SAMPLE)('lintSkillFrontmatter passes for the real %s SKILL.md', async (skillName) => {
    const text = await Bun.file(join(MIRROR_SKILLS, skillName, 'SKILL.md')).text()
    const gate = lintSkillFrontmatter(text)
    expect(gate.ok, JSON.stringify(gate.violations)).toBe(true)
    expect(gate.violations).toHaveLength(0)
  })
})

describe('skills mount via the plugin (real composition)', () => {
  test.if(isCiEnvironment())(`mounts the mirror skills/ through the plugin Config and lists them on ctx.skills (${LOCAL_SKILL_MOUNT_SKIP_REASON})`, async () => {
    booted = await bootApp({ skillRoots: [MIRROR_SKILLS] })
    const skills = await booted.ctx.skills.list()
    const planConventions = skills.find((skill) => skill.name === 'mstar-conventions')
    expect(planConventions).toBeDefined()
    expect(planConventions!.provider).toBe('mstar')
    expect(planConventions!.source).toBe('custom')
    expect(skills.some((skill) => skill.name === 'mstar-harness-core')).toBe(true)
    expect(skills.some((skill) => skill.name === 'pm')).toBe(true)
  })

  test.if(isCiEnvironment())(`loads the full skill body through ctx.skills.get (${LOCAL_SKILL_MOUNT_SKIP_REASON})`, async () => {
    booted = await bootApp({ skillRoots: [MIRROR_SKILLS] })
    const definition = await booted.ctx.skills.get('mstar-conventions')
    expect(definition).toBeDefined()
    expect(definition!.content).toContain('{HARNESS_DIR}')
    expect(definition!.path).toBe(join(MIRROR_SKILLS, 'mstar-conventions', 'SKILL.md'))
  })

  test.if(isCiEnvironment())(`composes temp custom roots and the real mirror in one app (${LOCAL_SKILL_MOUNT_SKIP_REASON})`, async () => {
    await withSkillRoot(async (tempRoot) => {
      booted = await bootApp({ skillRoots: [tempRoot, MIRROR_SKILLS] })
      const names = (await booted.ctx.skills.list()).map((skill) => skill.name)
      expect(names).toContain('temp-one')
      expect(names).toContain('temp-two')
      expect(names).toContain('mstar-conventions')
    })
  })

  test.if(isCiEnvironment())(`registers the bundled root with the bundled source (${LOCAL_SKILL_MOUNT_SKIP_REASON})`, async () => {
    await withSkillRoot(async (tempRoot) => {
      booted = await bootApp({ bundledSkillDir: tempRoot })
      const bundled = (await booted.ctx.skills.list()).find((skill) => skill.name === 'temp-one')
      expect(bundled).toBeDefined()
      expect(bundled!.source).toBe('bundled')
    })
  })

  test.if(isCiEnvironment())(`mounts the packaged harness-skills mirror by default (${LOCAL_SKILL_MOUNT_SKIP_REASON})`, async () => {
    if (packagedBundled() === undefined) {
      expect(existsSync(join(PKG_DIR, 'harness-skills'))).toBe(false)
      return
    }
    booted = await bootApp()
    const planConventions = (await booted.ctx.skills.list()).find((skill) => skill.name === 'mstar-conventions')
    expect(planConventions).toBeDefined()
    expect(planConventions!.source).toBe('bundled')
    expect(planConventions!.provider).toBe('mstar')
  })

  test.if(isCiEnvironment())(`a missing skill root degrades to just the packaged mirror (${LOCAL_SKILL_MOUNT_SKIP_REASON})`, async () => {
    await withTempDir(async (root) => {
      booted = await bootApp({ skillRoots: [join(root, 'does-not-exist')] })
      const skills = await booted.ctx.skills.list()
      if (packagedBundled() !== undefined) {
        expect(skills.some((skill) => skill.name === 'mstar-conventions')).toBe(true)
      }
      expect(skills.some((skill) => skill.name === 'temp-one')).toBe(false)
    })
  })

  test.if(isCiEnvironment())(`a vanished skill file loads as undefined (${LOCAL_SKILL_MOUNT_SKIP_REASON})`, async () => {
    await withSkillRoot(async (root) => {
      booted = await bootApp({ skillRoots: [root] })
      expect(await booted.ctx.skills.get('temp-one')).toBeDefined()
      await rm(join(root, 'temp-one', 'SKILL.md'))
      expect(await booted.ctx.skills.get('temp-one')).toBeUndefined()
    })
  })

  test.if(isCiEnvironment())(`unregisters the provider on fiber disposal (${LOCAL_SKILL_MOUNT_SKIP_REASON})`, async () => {
    booted = await bootApp({ skillRoots: [MIRROR_SKILLS] })
    expect((await booted.ctx.skills.list()).length).toBeGreaterThan(0)
    await booted.dispose()
    booted = undefined
    const fresh = await bootApp({ skillRoots: [MIRROR_SKILLS] })
    try {
      expect((await fresh.ctx.skills.list()).length).toBeGreaterThan(0)
    } finally {
      await fresh.dispose()
    }
  })

  it('duplicate provider names are rejected by the registry (contract)', async () => {
    const ctx = new Context()
    const registry = new SkillRegistry(ctx)
    const provider = () => ({ name: 'mstar', list: async () => [], get: async () => undefined })
    const first = registry.registerProvider(provider)
    try {
      expect(() => registry.registerProvider(provider)).toThrow(/already registered/)
    } finally {
      first()
      await ctx.fiber.dispose().catch(() => {})
    }
  })

  it('observes same-context provider removal on fiber.dispose (skill mount HMR)', async () => {
    await withSkillRoot(async (tempRoot) => {
      const ctx = new Context()
      new SkillRegistry(ctx)
      new FakeLoaderRegistry(ctx)
      try {
        const fiber = await ctx.plugin(plugin, { skillRoots: [tempRoot] })
        expect((await ctx.skills.list()).map((skill) => skill.name)).toContain('temp-one')

        await fiber.dispose()
        expect(await ctx.skills.list()).toEqual([])

        const reloaded = await ctx.plugin(plugin, { skillRoots: [tempRoot] })
        expect((await ctx.skills.list()).map((skill) => skill.name)).toContain('temp-one')
        await reloaded.dispose()
        expect(await ctx.skills.list()).toEqual([])
      } finally {
        await ctx.fiber.dispose().catch(() => {})
      }
    })
  }, { timeout: 30_000 })
})

describe('host adapter attached on ctx', () => {
  it('exposes the DshHostAdapter instance as ctx.dshHostAdapter', async () => {
    booted = await bootApp()
    expect(booted.ctx.dshHostAdapter).toBeInstanceOf(DshHostAdapter)
    expect(booted.ctx.dshHostAdapter.host).toBe('dsh')
  })
})
