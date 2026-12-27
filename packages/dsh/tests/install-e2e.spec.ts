/** see scripts/ci-packed-manifest-guard.ts */
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { load as parseYaml } from 'js-yaml'
import { checkHostBuild, HOST_BUILD_RECOVERY } from '../scripts/build-host.ts'
import { packageRoot } from '../scripts/bundle-harness-assets.ts'
import { subagentRoleIds } from '../src/gates/agent-personas.ts'
import { fallbacksService } from '../src/gates/fallbacks-probe.ts'
import { PERSONA_SEAM_EVENT } from '../src/gates/role-persona.ts'
import { bootApp, startInfo, type BootResult, type FakeSettingsRegistry } from './harness.ts'
import { packAndProbe } from './install-e2e-pack-probe.ts'

const REPO_ROOT = resolve(import.meta.dir, '../../..')
const CLI_ENTRY = join(REPO_ROOT, 'packages/cli/src/index.ts')
const cliCwd = mkdtempSync(join(tmpdir(), 'dsh-cli-cwd-'))
execFileSync('git', ['init', '-q', '-b', 'main', cliCwd], { stdio: 'ignore' })
writeFileSync(join(cliCwd, '.mstarc'), `[collaboration]\nmode=local\nrepo_id=dsh-cli-cwd-${cliCwd.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(-110)}\n`)
afterAll(() => rmSync(cliCwd, { recursive: true, force: true }))

const LOCAL_MIRROR = join(packageRoot, 'harness-agents')
const DSH_PROFILE = 'web'

let packRoot: string | undefined
let localTarball: string | undefined
const skipReason = await (async (): Promise<string | undefined> => {
  let dshProbe: ReturnType<typeof Bun.spawnSync> | undefined
  try {
    dshProbe = Bun.spawnSync(['dsh', '--version'], { stdout: 'pipe', stderr: 'pipe' })
  } catch {
    return 'dsh CLI not found on PATH (install @deepseek-ai/dsh first)'
  }
  if (dshProbe === undefined || dshProbe.exitCode !== 0) return 'dsh CLI not found on PATH (install @deepseek-ai/dsh first)'
  try {
    const response = await fetch('https://registry.npmjs.org/@mstar-harness%2Fdsh/latest', {
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) return `npm registry probe failed (HTTP ${response.status})`
  } catch (error) {
    return `npm registry unreachable (${error instanceof Error ? error.message : String(error)})`
  }
  const buildCheck = checkHostBuild()
  if (buildCheck.state !== 'current') {
    return `${buildCheck.input} is ${buildCheck.state} for packages/dsh/dist/index.js — run \`${HOST_BUILD_RECOVERY}\` first`
  }
  const repoVersion = await readVersion(join(packageRoot, 'package.json'))
  const result = await packAndProbe({ packageRoot, repoVersion, profile: DSH_PROFILE, env: dshEnv })
  if (!result.ok) return result.reason
  packRoot = result.packRoot
  localTarball = result.tarball
  return undefined
})()

function dshEnv(dshHome: string): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (key === 'MSTAR_HARNESS_DIR' || key === 'MSTAR_CONTROL_ROOT' || key === 'SDD_DIR' || key === 'MSTAR_WORKING_BRANCH') continue
    if (value !== undefined) env[key] = value
  }
  env.DSH_HOME = dshHome
  return env
}

function logLines(tag: string, text: string): void {
  for (const line of text.split('\n').filter((entry) => entry.trim() !== '')) console.log(`install-e2e: ${tag} | ${line}`)
}

function runDsh(dshHome: string, args: string[], timeoutMs = 120_000): string {
  const proc = Bun.spawnSync(['dsh', ...args], { env: dshEnv(dshHome), stdout: 'pipe', stderr: 'pipe', timeout: timeoutMs })
  const stdout = proc.stdout.toString()
  if (proc.exitCode !== 0) throw new Error(`dsh ${args.join(' ')} failed (${proc.exitCode}): ${stdout}\n${proc.stderr.toString()}`)
  return stdout
}

function runCliInit(dshHome: string, timeoutMs = 300_000): string {
  const proc = Bun.spawnSync([process.execPath, 'run', CLI_ENTRY, 'init', '--target', 'dsh'], {
    cwd: cliCwd,
    env: dshEnv(dshHome),
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: timeoutMs,
  })
  const stdout = proc.stdout.toString()
  if (proc.exitCode !== 0) throw new Error(`mstar-harness init --target dsh failed (${proc.exitCode}): ${stdout}\n${proc.stderr.toString()}`)
  return stdout
}

const profileDir = (dshHome: string) => join(dshHome, 'profiles', DSH_PROFILE)
const installedMstarDir = (dshHome: string) => join(profileDir(dshHome), 'node_modules/@mstar-harness/dsh')
const installedFallbacksDir = (dshHome: string) => join(profileDir(dshHome), 'node_modules/dsh-llm-fallbacks')

function readNestedString(value: unknown, keys: readonly string[]): string | undefined {
  let current: unknown = value
  for (const key of keys) {
    if (typeof current !== 'object' || current === null || !(key in current)) return undefined
    current = (current as Record<string, unknown>)[key]
  }
  return typeof current === 'string' ? current : undefined
}

function hasSeedsSurface(mstarPkgDir: string): boolean {
  const distIndex = join(mstarPkgDir, 'dist/index.js')
  if (!existsSync(distIndex) || !existsSync(join(mstarPkgDir, 'harness-agents'))) return false
  return readFileSync(distIndex, 'utf8').includes('mstar seeds declared')
}

/** see packages/dsh/src/gates/role-persona.ts */
function hasSeamProbeSurface(mstarPkgDir: string): boolean {
  const distIndex = join(mstarPkgDir, 'dist/index.js')
  if (!existsSync(distIndex)) return false
  const dist = readFileSync(distIndex, 'utf8')
  return dist.includes('role persona channel not installed') && dist.includes('startActivation')
}

async function readVersion(pkgJsonPath: string): Promise<string> {
  const parsed: unknown = JSON.parse(await readFile(pkgJsonPath, 'utf8'))
  const version = readNestedString(parsed, ['version'])
  if (version === undefined) throw new Error(`package.json at ${pkgJsonPath} carries no string version field`)
  return version
}

async function waitFor(label: string, predicate: () => boolean, timeoutMs = 20_000): Promise<void> {
  const start = Date.now()
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error(`waitFor[${label}] timed out`)
    const { promise, resolve } = Promise.withResolvers<void>()
    setTimeout(resolve, 25)
    await promise
  }
}

let booted: BootResult | undefined
let dshHome: string | undefined
let hostCopyRoot: string | undefined

function settingsRolesPayload(): { list: unknown[] } | undefined {
  const settings = booted?.ctx.get('settings') as FakeSettingsRegistry | undefined
  const raw = settings?.get('llm-fallbacks')
  if (typeof raw !== 'object' || raw === null || !('roles' in raw)) return undefined
  const roles = raw.roles
  if (typeof roles !== 'object' || roles === null || !('list' in roles) || !Array.isArray(roles.list)) return undefined
  return { list: roles.list }
}

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  if (dshHome !== undefined) await rm(dshHome, { recursive: true, force: true })
  dshHome = undefined
  if (hostCopyRoot !== undefined) await rm(hostCopyRoot, { recursive: true, force: true })
  hostCopyRoot = undefined
  if (packRoot !== undefined) await rm(packRoot, { recursive: true, force: true })
  packRoot = undefined
})

describe.skipIf(skipReason !== undefined)('installed-deployment e2e ', () => {
  test('CLI install → installed-artifact boot → the mstar roles seeded (AC-3)', async () => {
    console.log('install-e2e: skip-guard probe ok (dsh bin + registry reachable)')
    dshHome = await mkdtemp(join(tmpdir(), 'dsh-e2e-home-'))
    logLines('cli', runCliInit(dshHome))

    const dump = runDsh(dshHome, ['--profile', DSH_PROFILE, '--dump-config'], 30_000)
    expect(dump).toContain("name: '@mstar-harness/dsh'")
    expect(dump).toContain('name: dsh-llm-fallbacks')

    runDsh(dshHome, ['plugin', '--profile', DSH_PROFILE, 'add', `file:${localTarball}`], 300_000)
    expect(await readVersion(join(installedMstarDir(dshHome), 'package.json'))).toBe(await readVersion(join(packageRoot, 'package.json')))
    expect(hasSeedsSurface(installedMstarDir(dshHome))).toBe(true)

    const mstarSpec = readNestedString(JSON.parse(readFileSync(join(profileDir(dshHome), 'package.json'), 'utf8')), ['dependencies', '@mstar-harness/dsh'])
    expect(mstarSpec, 'profile manifest carries a string @mstar-harness/dsh spec').toBeDefined()
    expect(resolve(mstarSpec!.replace(/^file:/, '')), 'the installed row resolves to this invocation’s tarball').toBe(resolve(localTarball!))

    const lockText = readFileSync(join(profileDir(dshHome), 'pnpm-lock.yaml'), 'utf8')
    expect(lockText.includes(`specifier: file:${localTarball}`), 'the lockfile records this invocation’s tarball as the mstar specifier').toBe(true)
    const lockVersion = readNestedString(parseYaml(lockText), ['importers', '.', 'dependencies', '@mstar-harness/dsh', 'version'])
    expect(lockVersion, 'the lockfile records a resolved mstar version').toBeDefined()
    expect(resolve(profileDir(dshHome), lockVersion!.replace(/^file:/, '')), 'the lockfile resolution points at this invocation’s tarball').toBe(resolve(localTarball!))

    const pinnedDump = runDsh(dshHome, ['--profile', DSH_PROFILE, '--dump-config'], 30_000)
    expect((pinnedDump.match(/name: '@mstar-harness\/dsh'/g) ?? []).length, 'exactly one mstar loader row after the local overwrite').toBe(1)
    expect((pinnedDump.match(/name: dsh-llm-fallbacks/g) ?? []).length, 'exactly one fallbacks loader row after the local overwrite').toBe(1)
    expect(hasSeamProbeSurface(installedMstarDir(dshHome)), 'the locally packed artifact carries the role-preset channel surface').toBe(true)

    hostCopyRoot = join(packageRoot, 'node_modules/.mstar-e2e', `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
    const mstarCopy = join(hostCopyRoot, 'dsh')
    const fallbacksCopy = join(hostCopyRoot, 'fallbacks')
    await mkdir(mstarCopy, { recursive: true })
    await mkdir(fallbacksCopy, { recursive: true })
    await cp(installedMstarDir(dshHome), mstarCopy, { recursive: true })
    await cp(installedFallbacksDir(dshHome), fallbacksCopy, { recursive: true })
    const hostCordis = Bun.resolveSync('@deepseek-ai/cordis', import.meta.dir)
    const mstarCordis = Bun.resolveSync('@deepseek-ai/cordis', join(mstarCopy, 'dist/index.js'))
    const fallbacksCordis = Bun.resolveSync('@deepseek-ai/cordis', join(fallbacksCopy, 'dist/index.js'))
    expect(mstarCordis).toBe(hostCordis)
    expect(fallbacksCordis).toBe(hostCordis)
    console.log(`install-e2e: cordis single instance verified (${basename(hostCordis)})`)

    const pluginModule = await import(pathToFileURL(join(mstarCopy, 'dist/index.js')).href)
    const fallbacksModule = await import(pathToFileURL(join(fallbacksCopy, 'dist/index.js')).href)
    booted = await bootApp({ pluginModule, fallbacksModule, settingsService: 'fake', agentsService: 'fake', subagents: 'fake' })
    const expectedIds = subagentRoleIds(join(mstarCopy, 'harness-agents'))
    if (existsSync(LOCAL_MIRROR)) {
      const localIds = subagentRoleIds(LOCAL_MIRROR)
      console.log(`install-e2e: taxonomy ${JSON.stringify([...expectedIds].sort()) === JSON.stringify([...localIds].sort()) ? 'matches' : 'DIFFERS'}`)
    }

    const probed = Promise.withResolvers<{ dispatched: boolean; wrapper: unknown }>()
    void booted.ctx.inject(['subagents'], (sctx) => {
      try {
        let dispatched = false
        const disposeCanary = sctx.on(PERSONA_SEAM_EVENT, (_readCtx, _name, _error, next) => {
          dispatched = true
          return next()
        })
        let wrapper: unknown
        try {
          wrapper = (sctx as unknown as { subagents?: unknown }).subagents
        } finally {
          disposeCanary()
        }
        probed.resolve({ dispatched, wrapper })
      } catch (error) {
        probed.reject(error instanceof Error ? error : new Error(String(error)))
      }
    })
    const { dispatched, wrapper } = await probed.promise
    expect(dispatched, 'internal/get waterfall dispatches on the installed composition').toBe(true)
    expect(wrapper, 'the controlled read resolves a value').toBeDefined()
    const brand = Object.getOwnPropertySymbols(wrapper as object)
    expect(brand, 'the artifact wrapper carries exactly one brand symbol').toHaveLength(1)
    expect((wrapper as Record<symbol, unknown>)[brand[0]!], 'brand value').toBe(true)
    expect(Object.getOwnPropertyDescriptor(wrapper as object, brand[0]!)?.enumerable, 'brand non-enumerable').toBe(false)
    expect(Object.keys(wrapper as object).sort(), 'wrapper key surface unchanged').toEqual(['startActivation'])

    await waitFor('seeds-settings', () => {
      const list = settingsRolesPayload()?.list
      if (list === undefined) return false
      return expectedIds.every((id) => list.some((row) => typeof row === 'object' && row !== null && 'id' in row && row.id === id))
    })

    const rolesPayload = settingsRolesPayload()
    expect(rolesPayload, 'settings payload carries the materialized roles').toBeDefined()
    await booted.fallbacksFiber!.dispose()
    await booted.ctx.plugin(fallbacksModule, { ...fallbacksModule.defaultFallbacksConfig, roles: rolesPayload })
    booted.ctx.events.emit('subagent/start', startInfo('e2e-convergence'))

    await waitFor('seeds', () => {
      const service = fallbacksService(booted!.ctx)
      if (service === undefined) return false
      const rows = service.getEffectiveRoles().roles
      return expectedIds.every((id) => rows.some((row) => row.id === id && row.seeded))
    })

    const readback = fallbacksService(booted!.ctx)!.getEffectiveRoles()
    const byId = new Map(readback.roles.map((row) => [row.id, row]))
    for (const id of expectedIds) {
      const row = byId.get(id)
      expect(row, `effective role row for ${id}`).toBeDefined()
      expect(row!.seeded, `seeded source for ${id}`).toBe(true)
      expect(row!.persona?.trim(), `persona non-empty for ${id}`).not.toBe('')
      expect(row!.seedPersona?.trim(), `seedPersona non-empty for ${id}`).not.toBe('')
      expect(row!.personaOverridden, `default persona for ${id}`).toBe(false)
    }
  }, { timeout: 600_000 })
})

if (skipReason !== undefined) {
  console.log(`install-e2e: SKIPPED — ${skipReason}`)
  if (packRoot !== undefined) await rm(packRoot, { recursive: true, force: true })
  packRoot = undefined
}
