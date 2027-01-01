/** see docs/knowledge/architecture-patterns/assignment-file-carrier.md */
import { afterAll, afterEach, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { dshFallbacksVersion } from '@mstar-harness/commands'
import { packageRoot } from '../scripts/bundle-harness-assets.ts'
import { runFallbacksAdvisory, setAdvisoryLogger, type AdvisoryLogLevel } from '../src/gates/fallbacks-advisory.ts'
import { FALLBACKS_ENTRY_NAME, fallbacksMounted } from '../src/gates/fallbacks-probe.ts'
import type { SubagentActivationSpecView } from '../src/gates/role-persona.ts'
import {
  FakeSubagentProvider,
  FakeSubagentService,
  bootApp,
  startActivationViaNativeChannel,
  type BootResult,
  type FakeLoaderRegistry,
} from './harness.ts'

const REPO_ROOT = resolve(import.meta.dir, '../../..')
const CLI_ENTRY = join(REPO_ROOT, 'packages/cli/src/index.ts')
const cliCwd = mkdtempSync(join(tmpdir(), 'dsh-cli-cwd-'))
execFileSync('git', ['init', '-q', '-b', 'main', cliCwd], { stdio: 'ignore' })
writeFileSync(join(cliCwd, '.mstarc'), `[collaboration]\nmode=local\nrepo_id=dsh-cli-cwd-${cliCwd.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').slice(-110)}\n`)
afterAll(() => rmSync(cliCwd, { recursive: true, force: true }))

const DSH_PROFILE = 'web'
const MSTAR_SPEC = '@mstar-harness/dsh'
const FALLBACKS_SPEC = `dsh-llm-fallbacks@${dshFallbacksVersion()}`
const SYNTHETIC_DRIFT_VERSION = '0.0.0-drifted'
const ROLE_PRESET = 'mstar-execute'

// see docs/knowledge/architecture-patterns/dsh-corridor-upgrade-adaptation-seams.md — DSH evaluates engines.dsh with includePrerelease: true; Bun.semver gates prereleases, so compare the interval bounds
function dshEnginesAllow(version: string, range: string): boolean {
  const bounds = /^>=\s*(\S+)\s+<\s*(\S+)$/.exec(range.trim())
  if (bounds === null) throw new Error(`unsupported engines.dsh range for the install-doctor-e2e guard: ${range}`)
  return Bun.semver.order(version, bounds[1]) >= 0 && Bun.semver.order(version, bounds[2]) < 0
}

const skipReason = await (async (): Promise<string | undefined> => {
  let dshProbe: { exitCode: number | null; stdout: Uint8Array } | undefined
  try {
    dshProbe = Bun.spawnSync(['dsh', '--version'], { stdout: 'pipe', stderr: 'pipe' })
  } catch {
    return 'dsh CLI not found on PATH (install @deepseek-ai/dsh first)'
  }
  if (dshProbe === undefined || dshProbe.exitCode !== 0) return 'dsh CLI not found on PATH (install @deepseek-ai/dsh first)'
  const dshVersion = dshProbe.stdout.toString().trim()
  const dshEngines = (JSON.parse(readFileSync(join(import.meta.dir, '..', 'package.json'), 'utf8')) as {
    engines?: { dsh?: string }
  }).engines?.dsh
  if (dshVersion !== '' && dshEngines !== undefined && !dshEnginesAllow(dshVersion, dshEngines)) {
    return `dsh CLI ${dshVersion} is outside this package's engines.dsh range (${dshEngines})`
  }
  try {
    const response = await fetch('https://registry.npmjs.org/@mstar-harness%2Fdsh/latest', {
      signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) return `npm registry probe failed (HTTP ${response.status})`
  } catch (error) {
    return `npm registry unreachable (${error instanceof Error ? error.message : String(error)})`
  }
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
  for (const line of text.split('\n').filter((entry) => entry.trim() !== '')) {
    console.log(`install-doctor-e2e: ${tag} | ${line}`)
  }
}

function runDsh(dshHome: string, args: string[], timeoutMs = 120_000): string {
  const proc = Bun.spawnSync(['dsh', ...args], { env: dshEnv(dshHome), stdout: 'pipe', stderr: 'pipe', timeout: timeoutMs })
  const stdout = proc.stdout.toString()
  if (proc.exitCode !== 0) throw new Error(`dsh ${args.join(' ')} failed (${proc.exitCode}): ${stdout}\n${proc.stderr.toString()}`)
  return stdout
}

function runCliInit(dshHome: string, extraArgs: string[] = [], timeoutMs = 300_000): string {
  const proc = Bun.spawnSync([process.execPath, 'run', CLI_ENTRY, 'init', '--target', 'dsh', '--no-global-cli', ...extraArgs], {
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

function runCliDoctor(dshHome: string, timeoutMs = 300_000): { exitCode: number | null; stdout: string } {
  const proc = Bun.spawnSync([process.execPath, 'run', CLI_ENTRY, 'doctor', '--target', 'dsh'], {
    cwd: cliCwd,
    env: dshEnv(dshHome),
    stdout: 'pipe',
    stderr: 'pipe',
    timeout: timeoutMs,
  })
  return { exitCode: proc.exitCode, stdout: proc.stdout.toString() }
}

const profileDir = (dshHome: string) => join(dshHome, 'profiles', DSH_PROFILE)
const installedMstarDir = (dshHome: string) => join(profileDir(dshHome), 'node_modules/@mstar-harness/dsh')

function hasShippedSurface(mstarPkgDir: string): boolean {
  const distIndex = join(mstarPkgDir, 'dist/index.js')
  if (!existsSync(distIndex) || !existsSync(join(mstarPkgDir, 'harness-agents'))) return false
  const dist = readFileSync(distIndex, 'utf8')
  return dist.includes('mstar seeds declared') && dist.includes('internal/get') && dist.includes('startActivation')
}

function sameSubagentCorridor(mstarPkgDir: string): boolean {
  const peers = (dir: string): Record<string, string> | undefined =>
    (JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { peerDependencies?: Record<string, string> }).peerDependencies
  return peers(mstarPkgDir)?.['@deepseek-ai/dsh-subagent'] === peers(packageRoot)?.['@deepseek-ai/dsh-subagent']
}

async function hostCopyInstalledMstar(dshHome: string): Promise<string> {
  const root = join(REPO_ROOT, 'node_modules/.mstar-e2e', `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
  const copy = join(root, 'dsh')
  await mkdir(copy, { recursive: true })
  await cp(realpathSync(installedMstarDir(dshHome)), copy, { recursive: true })
  const hostCordis = Bun.resolveSync('@deepseek-ai/cordis', import.meta.dir)
  const mstarCordis = Bun.resolveSync('@deepseek-ai/cordis', join(copy, 'dist/index.js'))
  expect(mstarCordis).toBe(hostCordis)
  return root
}

async function assertFallbacksAdvisoryOff(app: BootResult, harnessAgentsDir: string): Promise<void> {
  expect(fallbacksMounted(app.ctx)).toBe(false)
  const advisoryLogs: Array<[AdvisoryLogLevel, string]> = []
  const prior = setAdvisoryLogger((level, message) => { advisoryLogs.push([level, message]) })
  try {
    expect(await runFallbacksAdvisory(app.ctx, harnessAgentsDir)).toEqual({ ran: false, converged: false })
    expect(advisoryLogs).toEqual([])
  } finally {
    setAdvisoryLogger(prior)
  }
}

const ASSIGNMENT_PROMPT = ['---', 'execute_as: fullstack-dev', 'delegation: forbidden', 'task_category: logic', '---', '', 'Implement the assigned work.'].join('\n')
const LEGACY_BODY_LABEL_PROMPT = ['## Assignment', '', '**Execute as**: fullstack-dev', '**Delegation**: forbidden', '**Task category**: logic', '', 'Implement the assigned work.'].join('\n')
const activationSpec = (text: string): SubagentActivationSpecView => ({ provider: 'fake-spawn', prompt: [{ type: 'text', text }], parent: { session: { header: {} } } })
const disabledFallbacksEntry = { options: { name: FALLBACKS_ENTRY_NAME, config: {} }, disabled: true, fiber: {} }

let booted: BootResult | undefined
let dshHome: string | undefined
let hostCopyRoot: string | undefined

afterEach(async () => {
  await booted?.dispose()
  booted = undefined
  if (dshHome !== undefined) await rm(dshHome, { recursive: true, force: true })
  dshHome = undefined
  if (hostCopyRoot !== undefined) await rm(hostCopyRoot, { recursive: true, force: true })
  hostCopyRoot = undefined
})

describe.skipIf(skipReason !== undefined)('install-surface doctor three-state e2e ', () => {
  test('real CLI doctor: uninstalled (--no-fallbacks) / disabled (cordis.patch.yml) / mounted + dsh-side degradation', async () => {
    console.log('install-doctor-e2e: skip-guard probe ok (dsh bin + registry reachable)')
    dshHome = await mkdtemp(join(tmpdir(), 'dsh-doctor-home-'))
    runDsh(dshHome, ['plugin', '--profile', DSH_PROFILE, 'add', join(REPO_ROOT, 'packages/dsh')], 300_000)
    const pinnedDump = runDsh(dshHome, ['--profile', DSH_PROFILE, '--dump-config'], 30_000)
    expect((pinnedDump.match(/name: '@mstar-harness\/dsh'/g) ?? []).length, 'exactly one mstar loader row after the local install').toBe(1)

    logLines('cli(no-fallbacks)', runCliInit(dshHome, ['--no-fallbacks']))
    const presetChannelArmed = hasShippedSurface(installedMstarDir(dshHome)) && sameSubagentCorridor(installedMstarDir(dshHome))
    if (!presetChannelArmed) {
      console.log('install-doctor-e2e: installed artifact lacks the ported role-preset channel or predates this source tree\'s dsh corridor — cell1 dsh-side preset selection DISARMED (degradation facts still asserted)')
    }

    {
      const dump = runDsh(dshHome, ['--profile', DSH_PROFILE, '--dump-config'], 30_000)
      expect(dump).toContain(`name: '${MSTAR_SPEC}'`)
      expect(dump).not.toContain('name: dsh-llm-fallbacks')
      const doctor = runCliDoctor(dshHome)
      logLines('cell1 doctor', doctor.stdout)
      expect(doctor.exitCode).toBe(1)
      expect(doctor.stdout).toContain(`${MSTAR_SPEC}: mounted`)
      expect(doctor.stdout).toContain(`${FALLBACKS_SPEC}: uninstalled`)
      expect(doctor.stdout).toContain(`${FALLBACKS_SPEC} is uninstalled`)

      hostCopyRoot = await hostCopyInstalledMstar(dshHome)
      const pluginModule = await import(pathToFileURL(join(hostCopyRoot, 'dsh/dist/index.js')).href)
      booted = await bootApp({
        pluginModule,
        agentsService: 'fake',
        subagents: 'fake',
        agentPresetsService: [ROLE_PRESET],
        dispatchBinding: 'pm',
        rolePresets: { 'fullstack-dev': ROLE_PRESET },
      })
      await assertFallbacksAdvisoryOff(booted, join(hostCopyRoot, 'dsh/harness-agents'))
      if (presetChannelArmed) {
        const provider = new FakeSubagentProvider('fake-spawn', { agentPresetCapability: true })
        ;(booted.ctx.subagents as unknown as FakeSubagentService).registerProvider(provider)
        await startActivationViaNativeChannel(booted, activationSpec(LEGACY_BODY_LABEL_PROMPT)).then(
          () => { throw new Error('expected the retired body-label start to refuse') },
          () => {},
        )
        expect(provider.starts).toHaveLength(0)
        await startActivationViaNativeChannel(booted, activationSpec(ASSIGNMENT_PROMPT))
        expect(provider.starts[0]!.request.agentPreset).toBe(ROLE_PRESET)
      }
      await booted.dispose()
      booted = undefined
      await rm(hostCopyRoot, { recursive: true, force: true })
      hostCopyRoot = undefined
    }

    {
      logLines('cli(full)', runCliInit(dshHome))
      await writeFile(join(profileDir(dshHome), 'cordis.patch.yml'), '- id: llm-fallbacks\n  disabled: true\n')
      const dump = runDsh(dshHome, ['--profile', DSH_PROFILE, '--dump-config'], 30_000)
      expect(dump).toContain('name: dsh-llm-fallbacks')
      expect(dump).toContain('  disabled: true')
      const doctor = runCliDoctor(dshHome)
      logLines('cell2 doctor', doctor.stdout)
      expect(doctor.exitCode).toBe(1)
      expect(doctor.stdout).toContain(`${MSTAR_SPEC}: mounted`)
      expect(doctor.stdout).toContain(`${FALLBACKS_SPEC}: disabled`)
      expect(doctor.stdout).toContain(`${FALLBACKS_SPEC} is disabled`)

      hostCopyRoot = await hostCopyInstalledMstar(dshHome)
      const pluginModule = await import(pathToFileURL(join(hostCopyRoot, 'dsh/dist/index.js')).href)
      booted = await bootApp({ pluginModule, agentsService: 'fake', dispatchBinding: 'pm', rolePresets: { 'fullstack-dev': ROLE_PRESET } })
      ;(booted.ctx.get('loader') as unknown as FakeLoaderRegistry).entriesList = [disabledFallbacksEntry]
      await assertFallbacksAdvisoryOff(booted, join(hostCopyRoot, 'dsh/harness-agents'))
      await booted.dispose()
      booted = undefined
      await rm(hostCopyRoot, { recursive: true, force: true })
      hostCopyRoot = undefined
    }

    {
      await writeFile(join(profileDir(dshHome), 'cordis.patch.yml'), [
        '- insert:',
        '    - id: mstar-mcp',
        "      name: '@deepseek-ai/dsh-mcp-client'",
        '      config:',
        '        serverName: mstar',
        '        transport: stdio',
        '        command: npx',
        "        args: ['-y', '@mstar-harness/cli', 'mcp']",
        '',
      ].join('\n'))
      const bridgePackage = join(profileDir(dshHome), 'node_modules', '@deepseek-ai', 'dsh-mcp-client')
      await mkdir(bridgePackage, { recursive: true })
      await writeFile(join(bridgePackage, 'package.json'), JSON.stringify({ name: '@deepseek-ai/dsh-mcp-client', version: '0.0.0-e2e' }), 'utf8')
      const dump = runDsh(dshHome, ['--profile', DSH_PROFILE, '--dump-config'], 30_000)
      expect(dump).toContain(`name: '${MSTAR_SPEC}'`)
      expect(dump).toContain('name: dsh-llm-fallbacks')
      const doctor = runCliDoctor(dshHome)
      logLines('cell3 doctor', doctor.stdout)
      expect(doctor.exitCode).toBe(0)
      expect(doctor.stdout).toContain(`${MSTAR_SPEC}: mounted`)
      expect(doctor.stdout).toContain(`${FALLBACKS_SPEC}: mounted`)
      expect(doctor.stdout).toContain('"code":"doctor.ok"')
    }

    {
      const installedManifestPath = join(profileDir(dshHome), 'node_modules', 'dsh-llm-fallbacks', 'package.json')
      const installedManifest = JSON.parse(await readFile(installedManifestPath, 'utf8')) as Record<string, unknown>
      await writeFile(installedManifestPath, JSON.stringify({ ...installedManifest, version: SYNTHETIC_DRIFT_VERSION }), 'utf8')
      await rm(join(profileDir(dshHome), 'node_modules', '.modules.yaml'), { force: true })
      const driftDump = runDsh(dshHome, ['--profile', DSH_PROFILE, '--dump-config'], 30_000)
      expect(driftDump).toContain('name: dsh-llm-fallbacks')
      const doctor = runCliDoctor(dshHome)
      logLines('cell4 doctor', doctor.stdout)
      expect(doctor.exitCode).toBe(1)
      expect(doctor.stdout).toContain(`${MSTAR_SPEC}: mounted`)
      expect(doctor.stdout).toContain(`${FALLBACKS_SPEC}: drifted (installed ${SYNTHETIC_DRIFT_VERSION}, pinned ${dshFallbacksVersion()})`)
      expect(doctor.stdout).toContain(`${FALLBACKS_SPEC} is drifted`)
      expect(doctor.stdout).toContain('Run: mstar init --target dsh')

      const initRepair = runCliInit(dshHome)
      logLines('cli(repair)', initRepair)
      expect(initRepair).not.toContain(`skipped-existing: ${FALLBACKS_SPEC}`)
      expect(initRepair).toContain(`installed: ${FALLBACKS_SPEC}`)

      const repaired = runCliDoctor(dshHome)
      logLines('cell4 repaired doctor', repaired.stdout)
      expect(repaired.exitCode).toBe(0)
      expect(repaired.stdout).toContain(`${FALLBACKS_SPEC}: mounted`)
      expect(repaired.stdout).toContain('"code":"doctor.ok"')
    }
  }, { timeout: 600_000 })
})

if (skipReason !== undefined) {
  console.log(`install-doctor-e2e: SKIPPED — ${skipReason}`)
}
