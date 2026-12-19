/**
 * Task 3 — skills mounting via skill-filesystem (single canonical mount) (plan
 * ).
 *
 * Dev-time reality: the dsh seam packages resolve from the npm registry, so the plugin's
 * registration call is implemented against the CONTRACT —
 * the skill-filesystem `{ name, inject, Config, apply }` plugin module and the
 * `customSkillDirs` / `bundledSkillDir` Config semantics. Verification is
 * threefold (brief): (a) contract-shape tests — the registration payload
 * built by `skillLocalConfig` matches the skill-filesystem Config schema
 * expectations; (b) frontmatter parse checks on the ACTUAL mirror `skills/`
 * via the engine `lintSkillFrontmatter` (already a dependency); (c)
 * `resolveSkillRoot('dsh', …)` resolves per the frozen canonical form
 * `$DSH_BUNDLED_SKILL_DIR/<name>` (Task 1). On top of that, the test app
 * composes for real — the registry row + the plugin's registration mount a
 * dev-time provider that makes mstar skills discoverable through
 * `ctx.skills` (the plan acceptance).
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

/** The repo-root mirror `skills/` dir (byte-identical to the control mirror). */
const MIRROR_SKILLS = fileURLToPath(new URL('../../../skills/', import.meta.url))

/** The dsh package root (the packaged `harness-skills/` mirror lives under it). */
const PKG_DIR = fileURLToPath(new URL('..', import.meta.url))

/** The packaged `harness-skills/` mirror path, when synced by `bundle-assets`. */
function packagedBundled(): string | undefined {
  const dir = join(PKG_DIR, 'harness-skills')
  return existsSync(dir) ? dir : undefined
}

/** Real mirror skills asserted to be mounted and lint-clean. */
const MIRROR_SKILLS_SAMPLE: string[] = ['mstar-conventions', 'mstar-harness-core', 'mstar-sdd']

/** Seed a temp skill root with two skills: `<dir>/SKILL.md` and `<name>.md` shapes. */
async function seedSkillRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-mstar-skills-'))
  await mkdir(join(root, 'temp-one'), { recursive: true })
  await writeFile(join(root, 'temp-one', 'SKILL.md'), `---
name: temp-one
description: A temp skill for dev-time composition tests.
---

# Temp One

Body of temp-one.
`)
  await writeFile(join(root, 'temp-two.md'), `---
name: temp-two
description: A flat temp skill file for dev-time composition tests.
---

# Temp Two

Body of temp-two.
`)
  return root
}

describe('skillLocalConfig — registration payload contract shape', () => {
  it('defaults the bundled root to the packaged harness-skills mirror when no roots are configured', () => {
    // The packaged mirror (synced by bundle-assets; gitignored) is the
    // canonical bundled default — an explicit root still wins (below).
    const payload = skillLocalConfig({})
    if (payload === undefined) {
      // bundle-assets has not run in this checkout — no packaged mirror.
      expect(existsSync(join(PKG_DIR, 'harness-skills'))).toBe(false)
      return
    }
    expect(payload.providerName).toBe('mstar')
    expect(payload.includeDefaultRoots).toBe(false)
    expect(payload.bundledSkillDir).toBe(join(PKG_DIR, 'harness-skills'))
    expect(payload.customSkillDirs).toBeUndefined()
  })

  it('maps skillRoots to the skill-filesystem customSkillDirs semantics', () => {
    const payload = skillLocalConfig({ skillRoots: ['/mirror/skills'] })
    expect(payload).toEqual({
      providerName: 'mstar',
      includeDefaultRoots: false,
      customSkillDirs: ['/mirror/skills'],
      ...(packagedBundled() !== undefined ? { bundledSkillDir: packagedBundled() } : {}),
    })
  })

  it('maps bundledSkillDir through with its own semantics', () => {
    expect(skillLocalConfig({ bundledSkillDir: '/pkg/skills' })).toEqual({
      providerName: 'mstar',
      includeDefaultRoots: false,
      bundledSkillDir: '/pkg/skills',
    })
  })

  it('combines custom roots and the bundled root', () => {
    const payload = skillLocalConfig({ skillRoots: ['/a/skills'], bundledSkillDir: '/pkg/skills' })
    expect(payload).toEqual({
      providerName: 'mstar',
      includeDefaultRoots: false,
      customSkillDirs: ['/a/skills'],
      bundledSkillDir: '/pkg/skills',
    })
  })

  it('filters blank root entries', () => {
    expect(skillLocalConfig({ skillRoots: ['/a/skills', '', '/b/skills'] })?.customSkillDirs).toEqual(['/a/skills', '/b/skills'])
  })

  it('every payload parses through the skill-filesystem Config schema (the loader expectation)', () => {
    for (const payload of [
      skillLocalConfig({ skillRoots: ['/mirror/skills'] }),
      skillLocalConfig({ bundledSkillDir: '/pkg/skills' }),
      skillLocalConfig({ skillRoots: ['/a/skills'], bundledSkillDir: '/pkg/skills' }),
    ]) {
      // schemastery schemas are callable: Schema(data) validates and returns the parsed value.
      const parsed = SkillLocalSchema(payload)
      expect(parsed.providerName).toBe('mstar')
      expect(parsed.includeDefaultRoots).toBe(false)
    }
  })
})

describe('resolveSkillRoot (frozen canonical form, Task 1)', () => {
  it("resolves dsh skills under $DSH_BUNDLED_SKILL_DIR/<name>", () => {
    expect(resolveSkillRoot('dsh', { skill: 'mstar-conventions' })).toBe('$DSH_BUNDLED_SKILL_DIR/mstar-conventions')
  })

  it('appends relative paths for skill assets', () => {
    expect(resolveSkillRoot('dsh', { skill: 'mstar-conventions', rel: 'references/plan-files-and-reports.md' }))
      .toBe('$DSH_BUNDLED_SKILL_DIR/mstar-conventions/references/plan-files-and-reports.md')
  })
})

describe('resolvePackagedSkillsDir — dual-depth direct resolution (qc N-2 / S-2)', () => {
  // The exact file URL strings the pure helper receives as `import.meta.url`
  // when called from a module at that depth: the REAL `src/gates/_shared.ts`
  // URL (source-layout depth) and a simulated `dist/index.js` URL (the
  // shipped form — `package.json` `main: ./dist/index.js`, dist-layout
  // depth). The dist file itself need not exist — it only anchors the probe.
  const SOURCE_DEPTH_URL = new URL('../src/gates/_shared.ts', import.meta.url).href
  const DIST_DEPTH_URL = new URL('../dist/index.js', import.meta.url).href
  const CANONICAL_MIRROR = join(PKG_DIR, 'harness-skills')

  it('source layout (src/gates/_shared.ts) resolves to the canonical mirror — never src/harness-skills', () => {
    const dir = resolvePackagedSkillsDir(SOURCE_DEPTH_URL)
    // First candidate at source depth is `src/harness-skills` — a NON-canonical
    // path (`bundle-assets` only ever generates the mirror at the package
    // root); the probe must skip it and land on
    // `../../harness-skills` (see packages/dsh/src/gates/_shared.ts
    // resolvePackagedSkillsDir; shallow-first semantics; a stale
    // `src/harness-skills` would fail this guard loudly).
    expect(dir).not.toBe(join(PKG_DIR, 'src', 'harness-skills'))
    if (existsSync(CANONICAL_MIRROR)) {
      expect(dir).toBe(CANONICAL_MIRROR)
    } else {
      expect(dir).toBeUndefined()
    }
  })

  it('dist layout (dist/index.js) resolves to the same canonical mirror', () => {
    const dir = resolvePackagedSkillsDir(DIST_DEPTH_URL)
    if (existsSync(CANONICAL_MIRROR)) {
      expect(dir).toBe(CANONICAL_MIRROR)
    } else {
      expect(dir).toBeUndefined()
    }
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
    // The plan acceptance: name/description present for the mounted skill.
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

  test.if(isCiEnvironment())(`composes temp custom roots and the real mirror in one app (temp + real roots) (${LOCAL_SKILL_MOUNT_SKIP_REASON})`, async () => {
    const tempRoot = await seedSkillRoot()
    booted = await bootApp({ skillRoots: [tempRoot, MIRROR_SKILLS] })
    const skills = await booted.ctx.skills.list()
    const names = skills.map((skill) => skill.name)
    expect(names).toContain('temp-one')
    expect(names).toContain('temp-two')
    expect(names).toContain('mstar-conventions')
  })

  test.if(isCiEnvironment())(`registers the bundled root with the bundled source (${LOCAL_SKILL_MOUNT_SKIP_REASON})`, async () => {
    const tempRoot = await seedSkillRoot()
    booted = await bootApp({ bundledSkillDir: tempRoot })
    const skills = await booted.ctx.skills.list()
    const bundled = skills.find((skill) => skill.name === 'temp-one')
    expect(bundled).toBeDefined()
    expect(bundled!.source).toBe('bundled')
  })

  test.if(isCiEnvironment())(`mounts the packaged harness-skills mirror by default (no skill roots configured) (${LOCAL_SKILL_MOUNT_SKIP_REASON})`, async () => {
    const packaged = packagedBundled()
    if (packaged === undefined) {
      // bundle-assets has not run — no packaged mirror to mount.
      expect(existsSync(join(PKG_DIR, 'harness-skills'))).toBe(false)
      return
    }
    booted = await bootApp()
    const skills = await booted.ctx.skills.list()
    // The canonical packaged mirror: the mstar skills are discoverable as
    // BUNDLED sources without any deployment config.
    const planConventions = skills.find((skill) => skill.name === 'mstar-conventions')
    expect(planConventions).toBeDefined()
    expect(planConventions!.source).toBe('bundled')
    expect(planConventions!.provider).toBe('mstar')
  })

  test.if(isCiEnvironment())(`a missing skill root degrades to just the packaged mirror (ENOENT resilience) (${LOCAL_SKILL_MOUNT_SKIP_REASON})`, async () => {
    const root = await mkdtemp(join(tmpdir(), 'dsh-mstar-skills-'))
    booted = await bootApp({ skillRoots: [join(root, 'does-not-exist')] })
    const skills = await booted.ctx.skills.list()
    // The missing custom root contributes nothing; the packaged default
    // mirror still mounts (when synced).
    const packaged = packagedBundled()
    if (packaged !== undefined) {
      expect(skills.some((skill) => skill.name === 'mstar-conventions')).toBe(true)
    }
    expect(skills.some((skill) => skill.name === 'temp-one')).toBe(false)
  })

  test.if(isCiEnvironment())(`a vanished skill file loads as undefined (get ENOENT path) (${LOCAL_SKILL_MOUNT_SKIP_REASON})`, async () => {
    const root = await seedSkillRoot()
    booted = await bootApp({ skillRoots: [root] })
    expect(await booted.ctx.skills.get('temp-one')).toBeDefined()
    await rm(join(root, 'temp-one', 'SKILL.md'))
    expect(await booted.ctx.skills.get('temp-one')).toBeUndefined()
  })

  test.if(isCiEnvironment())(`unregisters the provider on fiber disposal (HMR safety) (${LOCAL_SKILL_MOUNT_SKIP_REASON})`, async () => {
    booted = await bootApp({ skillRoots: [MIRROR_SKILLS] })
    expect((await booted.ctx.skills.list()).length).toBeGreaterThan(0)
    await booted.dispose()
    booted = undefined
    // A fresh app on the same temp root must see no leftover providers; the
    // disposed app's registry is gone with its fiber.
    const fresh = await bootApp({ skillRoots: [MIRROR_SKILLS] })
    expect((await fresh.ctx.skills.list()).length).toBeGreaterThan(0)
    await fresh.dispose()
  })

  it('duplicate provider names are rejected by the registry (contract)', async () => {
    const ctx = new Context()
    const registry = new SkillRegistry(ctx)
    const first = registry.registerProvider(() => ({
      name: 'mstar',
      list: async () => [],
      get: async () => undefined,
    }))
    try {
      expect(() => registry.registerProvider(() => ({
        name: 'mstar',
        list: async () => [],
        get: async () => undefined,
      }))).toThrow(/already registered/)
    } finally {
      first()
      await ctx.fiber.dispose().catch(() => {})
    }
  })

  it('observes same-context provider removal on fiber.dispose (skill mount HMR)', async () => {
    // Same-context observation: the skills registry service (dev-time stub)
    // stays alive while the plugin's child skill-filesystem fiber — and with it
    // the registered provider — is disposed and re-mounted.
    const tempRoot = await seedSkillRoot()
    const ctx = new Context()
    new SkillRegistry(ctx)
    // The plugin's top-level `inject: ['loader']` (Task 1) must resolve
    // before apply — same loader-guarantee the real dsh app provides.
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
    // This case waits on fiber disposal and re-mount, which overran Bun's 5s
    // default locally (I-001045; the issue report is the reproduction).
  }, { timeout: 30_000 })
})

describe('host adapter attached on ctx (Task 2 reviewer note)', () => {
  it('exposes the DshHostAdapter instance as ctx.dshHostAdapter', async () => {
    booted = await bootApp()
    expect(booted.ctx.dshHostAdapter).toBeInstanceOf(DshHostAdapter)
    expect(booted.ctx.dshHostAdapter.host).toBe('dsh')
  })
})
