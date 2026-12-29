/**
 * see docs/specs/architecture/document-corpus.md — workspace-scoped
 * `.agents/skills/<slug>/SKILL.md` provider for dsh. Keeps the `mstar` provider
 * isolated (`includeDefaultRoots: false`) while discovering repo-local skills
 * under `<cwd>/.agents/skills/` without plugin collisions or symlink escapes.
 */
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {
  SkillCandidate,
  SkillDefinition,
  SkillLookupOptions,
  SkillProvider,
} from '@deepseek-ai/dsh-skill'
import { extractFrontmatterAndBody, parseDocumentFrontmatter } from '@mstar-harness/engine/kernel'

const WORKSPACE_PROVIDER_NAME = 'mstar-workspace'
const WORKSPACE_PROJECT_AGENTS_RANK = 200

type ParsedWorkspaceFrontmatter = {
  name?: string
  description?: string
  body: string
}

function parseSkillFrontmatter(content: string, source = 'SKILL.md'): ParsedWorkspaceFrontmatter {
  const { frontmatter, body, fenced } = extractFrontmatterAndBody(content.replace(/^\uFEFF/, ''))
  if (!fenced || frontmatter.trim() === '') return { body: body.trim() }
  try {
    const parsed = parseDocumentFrontmatter(frontmatter, source)
    const name = typeof parsed.name === 'string' && parsed.name.trim() !== '' ? parsed.name.trim() : undefined
    const description =
      typeof parsed.description === 'string' && parsed.description.trim() !== ''
        ? parsed.description.trim()
        : undefined
    return {
      ...(name !== undefined ? { name } : {}),
      ...(description !== undefined ? { description } : {}),
      body: body.trim(),
    }
  } catch {
    return { body: body.trim() }
  }
}

function collectExcludedNames(pluginDirs: readonly string[]): Set<string> {
  const names = new Set<string>()
  for (const root of pluginDirs) {
    if (!existsSync(root)) continue
    let entries: string[]
    try {
      entries = readdirSync(root)
    } catch {
      continue
    }
    for (const entry of entries) {
      const skillDir = join(root, entry)
      const skillFile = join(skillDir, 'SKILL.md')
      try {
        const dirStat = lstatSync(skillDir)
        if (dirStat.isDirectory() && existsSync(skillFile)) names.add(entry)
        else if (dirStat.isFile() && entry.endsWith('.md')) names.add(entry.slice(0, -3))
      } catch {
        continue
      }
    }
  }
  return names
}

function listWorkspaceCandidates(cwd: string, excludedNames: ReadonlySet<string>): SkillCandidate[] {
  const workspaceRoot = resolve(cwd)
  const agentsDir = join(workspaceRoot, '.agents')
  const skillsDir = join(agentsDir, 'skills')
  if (!existsSync(skillsDir)) return []
  try {
    if (lstatSync(agentsDir).isSymbolicLink() || lstatSync(skillsDir).isSymbolicLink()) return []
  } catch {
    return []
  }
  let entries: string[]
  try {
    entries = readdirSync(skillsDir).sort()
  } catch {
    return []
  }
  const candidates: SkillCandidate[] = []
  for (const slug of entries) {
    const skillDir = join(skillsDir, slug)
    const skillFile = join(skillDir, 'SKILL.md')
    try {
      const dirStat = lstatSync(skillDir)
      if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) continue
      if (!existsSync(skillFile)) continue
      const fileStat = lstatSync(skillFile)
      if (fileStat.isSymbolicLink() || !fileStat.isFile()) continue
    } catch {
      continue
    }
    let content: string
    try {
      content = readFileSync(skillFile, 'utf8')
    } catch {
      continue
    }
    const parsed = parseSkillFrontmatter(content)
    const skillName = parsed.name ?? slug
    if (excludedNames.has(skillName)) continue
    candidates.push({
      name: skillName,
      description: parsed.description ?? '',
      path: skillFile,
      provider: WORKSPACE_PROVIDER_NAME,
      source: 'project-agents',
      rank: WORKSPACE_PROJECT_AGENTS_RANK,
      invocation: { modelInvocable: true, userInvocable: true },
      locator: { path: skillFile, directory: skillDir },
    })
  }
  return candidates
}

/**
 * Register a separate workspace-scoped skill provider (`mstar-workspace`) on
 * `ctx.skills`. Returns `[]` when `cwd` lacks `.agents/skills`, rejects
 * symlinks, and skips names already owned by the `mstar` plugin roots.
 */
export function registerWorkspaceSkillsProvider(ctx: Context, pluginSkillDirs: readonly string[]): void {
  const excludedNames = collectExcludedNames(pluginSkillDirs)
  ctx.inject(['skills'], (skillsCtx) => {
    const provider: SkillProvider = {
      name: WORKSPACE_PROVIDER_NAME,
      async list(options: SkillLookupOptions): Promise<readonly SkillCandidate[]> {
        if (options.cwd === undefined || options.cwd.trim() === '') return []
        return listWorkspaceCandidates(options.cwd, excludedNames)
      },
      async get(candidate: SkillCandidate): Promise<SkillDefinition | undefined> {
        const locator = candidate.locator as { path?: string } | undefined
        if (locator?.path === undefined || !existsSync(locator.path)) return undefined
        try {
          if (lstatSync(locator.path).isSymbolicLink()) return undefined
          const content = readFileSync(locator.path, 'utf8')
          const parsed = parseSkillFrontmatter(content)
          return {
            name: candidate.name,
            description: candidate.description,
            path: locator.path,
            provider: WORKSPACE_PROVIDER_NAME,
            source: 'project-agents',
            invocation: candidate.invocation,
            content: parsed.body,
          }
        } catch {
          return undefined
        }
      },
    }
    return skillsCtx.skills.registerProvider(() => provider)
  })
}
