/** System-prompt Team contract follows the carrying agent's Team mode. see packages/dsh/README.md */
import { describe, expect, it } from 'bun:test'
import { registerHarnessPrompt } from '../src/gates/system-prompt.ts'
import type { HarnessResolver } from '../src/gates/_shared.ts'

function captureHarnessRules(teamEnabled: (agent: unknown) => boolean) {
  let section: { name: string; text: (context: object) => string } | undefined
  const systemPrompt = {
    section(input: { name: string; text: (context: object) => string }) {
      if (input.name === 'mstar:harness-rules') section = input
      return () => {}
    },
    context() { return () => {} },
  }
  const injected: Array<Promise<unknown>> = []
  const ctx = {
    get(name: string) {
      if (name === 'systemPrompt') return systemPrompt
      if (name === 'agentTeams') return { isEnabled: teamEnabled }
      return undefined
    },
    inject(_deps: string[], callback: (child: unknown) => unknown) {
      const child = { systemPrompt, effect(execute: () => Generator) { execute().next() } }
      const result = callback(child)
      if (result instanceof Promise) injected.push(result)
      return () => {}
    },
    logger() { return { debug() {}, warn() {}, error() {}, info() {} } },
  }
  const resolver = { forWorkspace: () => null, forAgent: () => null } as unknown as HarnessResolver
  registerHarnessPrompt(ctx as never, { resolver })
  return { getSection: () => section, injected }
}

describe('harness-rules Team contract follows agent Team mode', () => {
  it('omits the Team contract while Team mode is off and includes it when on', async () => {
    const off = captureHarnessRules(() => false)
    await Promise.all(off.injected)
    const offSection = off.getSection()
    expect(offSection).toBeDefined()
    const offText = offSection!.text({ agent: { id: 'agent-1' } })
    expect(offText).not.toContain('Agent Teams is mounted')
    expect(offText).not.toContain('workflow')

    const on = captureHarnessRules(() => true)
    await Promise.all(on.injected)
    const onSection = on.getSection()
    expect(onSection).toBeDefined()
    const onText = onSection!.text({ agent: { id: 'agent-1' } })
    expect(onText).toContain('Agent Teams is mounted')
    expect(onText).not.toContain('workflow')
    expect(onText).toContain('tools.subagent')
  })

  it('treats an agent-less prompt context as Team mode off', async () => {
    const on = captureHarnessRules(() => true)
    await Promise.all(on.injected)
    const onSection = on.getSection()
    expect(onSection).toBeDefined()
    expect(onSection!.text({})).not.toContain('Agent Teams is mounted')
  })
})
