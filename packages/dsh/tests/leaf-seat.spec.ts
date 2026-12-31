/**
 * see packages/dsh/src/gates/leaf-seat.ts
 * Test coverage for coordinator-seat derivation parity, published tool-name parsing, leaf attestation, and shell-env registration.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  foldedFamilyToolName,
  getCommandDefinitions,
  isCoordinatorSeatCommand,
} from '@mstar-harness/commands'
import { coordinatorSeatCommandFor } from '../src/gates/coordinator-seat.ts'
import {
  coordinatorIdentityFor,
  isLeafSeatHeader,
  leafSeatCoordinatorRefusal,
  leafSeatShellEnvOf,
  LEAF_SEAT_SHELL_ENV_DESCRIPTION,
  LEAF_SEAT_SHELL_ENV_KEY,
  registerLeafSeatShellEnv,
} from '../src/gates/leaf-seat.ts'

const SRC = join(import.meta.dir, '..', 'src')
const SEAT_SYMBOLS = ['coordinatorSeatCommandFor', 'isCoordinatorSeatCommand'] as const

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .map((entry) => join(dir, entry))
    .filter((file) => file.endsWith('.ts') || file.endsWith('.tsx'))
}

function peerImports(file: string): string[] {
  const source = readFileSync(file, 'utf8')
  return [...source.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+'@mstar-harness\/commands'/g)].flatMap((match) =>
    match[1]!
      .split(',')
      .map((entry) => entry.trim().replace(/^type\s+/, ''))
      .filter(Boolean),
  )
}

const leafAgent = (): NonNullable<Parameters<typeof leafSeatCoordinatorRefusal>[0]['agent']> =>
  ({ session: { header: { origin: 'subagent' } } }) as NonNullable<Parameters<typeof leafSeatCoordinatorRefusal>[0]['agent']>

const refusalOf = (name: string, action: string): string | undefined =>
  leafSeatCoordinatorRefusal({ name, arguments: { action }, agent: leafAgent() })

describe('the dsh coordinator-seat derivation mirrors the commands rule', () => {
  test('agrees with the commands derivation on every published definition', () => {
    let seats = 0
    for (const definition of getCommandDefinitions()) {
      const tool = foldedFamilyToolName(definition.cli.path[0] ?? definition.id.split('.')[0]!)
      const action = definition.id.slice(definition.id.indexOf('.') + 1)
      const expected = isCoordinatorSeatCommand(definition.id) ? definition.id : undefined
      expect(coordinatorSeatCommandFor(tool, action)).toBe(expected)
      if (expected !== undefined) seats += 1
    }
    expect(seats).toBe(4)
  })

  test('answers undefined for an unknown tool and for a non-string action', () => {
    expect(coordinatorSeatCommandFor('mstar_plan', 7)).toBeUndefined()
    expect(coordinatorSeatCommandFor('mstar_nope', 'append')).toBeUndefined()
  })

  test('the seat symbols never reach the dsh module graph through the peer', () => {
    const offenders = sourceFiles(SRC)
      .flatMap((file) => peerImports(file).filter((symbol) => (SEAT_SYMBOLS as readonly string[]).includes(symbol)).map((symbol) => `${file}: ${symbol}`))
    expect(offenders).toEqual([])
  })

  test('the local index reads the definitions and shared seat rule from commands', () => {
    expect(peerImports(join(SRC, 'gates', 'coordinator-seat.ts')).sort()).toEqual([
      'CommandDefinition',
      'actionOf',
      'getCommandDefinitions',
      'isSeatDefinition',
    ])
  })
})

describe('coordinatorIdentityFor attests the leaf fact from the shared predicate', () => {
  test.each([
    [{ origin: 'subagent' }, true],
    [{ delegationDepth: 2 }, true],
    [{ origin: 'team-lead' }, false],
    [undefined, false],
  ])('header %j → leafSeat=%s', (header, isLeaf) => {
    const identity = coordinatorIdentityFor(header, 's1', 'wf-1')
    if (isLeaf) {
      expect(identity).toEqual({
        source: 'host', sessionId: 's1', workflowId: 'wf-1', role: 'coordinator', leafSeat: true,
      })
    } else {
      expect(Object.hasOwn(identity, 'leafSeat')).toBe(false)
    }
  })
})

describe('the leaf-seat shell-env contributor', () => {
  test.each([
    [{ agent: { session: { header: { origin: 'subagent' } } } }, { [LEAF_SEAT_SHELL_ENV_KEY]: '1' }],
    [{ agent: { session: { header: { delegationDepth: 2 } } } }, { [LEAF_SEAT_SHELL_ENV_KEY]: '1' }],
    [{ agent: { session: { header: { origin: 'team-lead' } } } }, {}],
    [{}, {}],
    [{ agent: undefined }, {}],
  ])('resolve(%j) → %j', (execution, expected) => {
    expect(leafSeatShellEnvOf(execution)).toEqual(expected)
  })
})

describe('the deferred shell-env registration', () => {
  function registeredContributor() {
    const registrations: Array<{
      name: string
      variables: Record<string, { description: string }>
      resolve(execution: { agent?: unknown }): Record<string, string>
    }> = []
    const injected: string[][] = []
    const ctx = {
      inject(names: string[], callback: (child: unknown) => void) {
        injected.push(names)
        callback({ shellEnv: { register: (contributor: (typeof registrations)[number]) => registrations.push(contributor) } })
      },
    }
    registerLeafSeatShellEnv(ctx)
    return { injected, registrations }
  }

  test('injects shellEnv and registers one contributor delegating to the shared predicate', () => {
    const { injected, registrations } = registeredContributor()
    expect(injected).toEqual([['shellEnv']])
    expect(registrations).toHaveLength(1)
    const contributor = registrations[0]!
    expect(contributor.name).toBe('mstar-leaf-seat')
    expect(Object.keys(contributor.variables)).toEqual([LEAF_SEAT_SHELL_ENV_KEY])
    expect(contributor.variables[LEAF_SEAT_SHELL_ENV_KEY]!.description).toBe(LEAF_SEAT_SHELL_ENV_DESCRIPTION)
    expect(contributor.resolve({ agent: { session: { header: { origin: 'subagent' } } } })).toEqual({ [LEAF_SEAT_SHELL_ENV_KEY]: '1' })
    expect(contributor.resolve({ agent: { session: { header: { delegationDepth: 1 } } } })).toEqual({ [LEAF_SEAT_SHELL_ENV_KEY]: '1' })
    expect(contributor.resolve({ agent: { session: { header: { origin: 'team-lead' } } } })).toEqual({})
  })
})

describe('the index.ts wiring calls the deferred registration', () => {
  const indexSource = readFileSync(join(import.meta.dir, '..', 'src', 'index.ts'), 'utf8')

  test('index.ts imports registerLeafSeatShellEnv and delegates inject ownership', () => {
    expect(indexSource).toContain("from './gates/leaf-seat.ts'")
    expect(indexSource).toMatch(/import \{[^}]*registerLeafSeatShellEnv[^}]*\} from '\.\/gates\/leaf-seat\.ts'/)
    expect(indexSource).toContain('registerLeafSeatShellEnv(ctx)')
    expect(indexSource).not.toMatch(/ctx\.inject\(\['shellEnv'\]/)
    const helperSource = readFileSync(join(import.meta.dir, '..', 'src', 'gates', 'leaf-seat.ts'), 'utf8')
    expect(helperSource).toContain("ctx.inject(['shellEnv']")
  })
})
