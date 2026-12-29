import { afterEach, describe, expect, test } from 'bun:test'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import SkillRegistry from '@deepseek-ai/dsh-skill'
import * as plugin from '../src/index.ts'
import { skillLocalConfig } from '../src/index.ts'
import { FakeLoaderRegistry } from './harness.ts'

const tempDirs: string[] = []

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true })
  }
})

describe('dsh workspace .agents/skills isolation', () => {
  test('keeps mstar provider strictly isolated with includeDefaultRoots false', () => {
    const payload = skillLocalConfig({ skillRoots: ['/custom/skills'] })
    expect(payload).toBeDefined()
    expect(payload!.providerName).toBe('mstar')
    expect(payload!.includeDefaultRoots).toBe(false)
  })

  test('loads workspace .agents/skills under a separate mstar-workspace provider, skips symlinks and plugin collisions', async () => {
    const workspace = await makeTempDir('dsh-ws-skills-')
    const outside = await makeTempDir('dsh-ws-outside-')
    const pluginSkillsDir = await makeTempDir('dsh-plugin-skills-')

    await mkdir(join(pluginSkillsDir, 'mstar-conventions'), { recursive: true })
    await writeFile(
      join(pluginSkillsDir, 'mstar-conventions', 'SKILL.md'),
      '---\nname: mstar-conventions\ndescription: Bundled plugin skill.\n---\n\n# Bundled\n',
    )

    await mkdir(join(workspace, '.agents', 'skills', 'repo-local-tool'), { recursive: true })
    await writeFile(
      join(workspace, '.agents', 'skills', 'repo-local-tool', 'SKILL.md'),
      '\uFEFF---\nname: repo-local-tool\ndescription: |\n  Repo-local helper skill\n  with multiline description.\n---\n\n# Repo Local Tool\n\nBody text.\n',
    )
    await mkdir(join(workspace, '.agents', 'skills', 'mstar-conventions'), { recursive: true })
    await writeFile(
      join(workspace, '.agents', 'skills', 'mstar-conventions', 'SKILL.md'),
      '---\nname: mstar-conventions\ndescription: Colliding repo copy.\n---\n\n# Colliding\n',
    )

    await mkdir(join(outside, 'escaped'), { recursive: true })
    await writeFile(
      join(outside, 'escaped', 'SKILL.md'),
      '---\nname: escaped\ndescription: Outside symlink.\n---\n\n# Escaped\n',
    )
    await symlink(join(outside, 'escaped'), join(workspace, '.agents', 'skills', 'escaped'))

    const ctx = new Context()
    new SkillRegistry(ctx)
    new FakeLoaderRegistry(ctx)
    try {
      const fiber = await ctx.plugin(plugin, { bundledSkillDir: pluginSkillsDir })
      const listed = await ctx.skills.list({ cwd: workspace })
      const repoSkill = listed.find((s) => s.name === 'repo-local-tool')
      expect(repoSkill).toBeDefined()
      expect(repoSkill!.provider).toBe('mstar-workspace')
      expect(repoSkill!.description).toContain('multiline description')
      expect(repoSkill!.description.trim()).not.toBe('|')
      expect(listed.some((s) => s.name === 'escaped')).toBe(false)

      const loaded = await ctx.skills.get('repo-local-tool', { cwd: workspace })
      expect(loaded).toBeDefined()
      expect(loaded!.provider).toBe('mstar-workspace')
      expect(loaded!.content).toContain('Body text.')

      const pluginSkill = await ctx.skills.get('mstar-conventions', { cwd: workspace })
      expect(pluginSkill).toBeDefined()
      expect(pluginSkill!.provider).toBe('mstar')
      expect(pluginSkill!.content).toContain('# Bundled')

      await fiber.dispose()
      expect(await ctx.skills.list({ cwd: workspace })).toEqual([])
    } finally {
      await ctx.fiber.dispose().catch(() => {})
    }
  })

  test('returns empty workspace list when .agents/skills does not exist', async () => {
    const workspace = await makeTempDir('dsh-ws-empty-')
    const pluginSkillsDir = await makeTempDir('dsh-plugin-empty-')
    const ctx = new Context()
    new SkillRegistry(ctx)
    new FakeLoaderRegistry(ctx)
    try {
      const fiber = await ctx.plugin(plugin, { bundledSkillDir: pluginSkillsDir })
      const listed = await ctx.skills.list({ cwd: workspace })
      expect(listed.filter((s) => s.provider === 'mstar-workspace')).toEqual([])
      await fiber.dispose()
    } finally {
      await ctx.fiber.dispose().catch(() => {})
    }
  })
})
