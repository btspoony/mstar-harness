/**
 * Shared REAL-composition boot for `@mstar-harness/dsh` tests (
 * pattern, extended for the Task 3 status gate): boots the REAL-composition
 * app by mounting the seam rows directly with `ctx.plugin` in the exact
 * order the dsh app composes them (skill → system-prompt → tools → commands
 * → mstar), applying the plugin Config through the shipping schemastery
 * validation — entry/config semantics and fiber mounting are cordis's own
 * `ctx.plugin` path, with no `@cordisjs/plugin-loader` involved (the plugin
 * bundle carries no bare `cordis` dependency; only `@deepseek-ai/cordis`).
 *
 * Seam boundary: dev-time the dsh seam packages resolve from the npm registry
 * (into repo-root `node_modules/@deepseek-ai/`), but this suite deliberately drives the fs
 * intent waterfalls with a minimal typed harness — the same `ctx.waterfall`
 * dispatch the real `@deepseek-ai/dsh-tool-fs` write/edit tools perform
 * (`ctx.waterfall('fs/write-intent', target, exec, () => undefined)`).
 */
import { afterAll, beforeAll, spyOn } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import * as nodeOs from 'node:os'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { Context, Service, type Fiber } from '@deepseek-ai/cordis'
import { load as parseYaml } from 'js-yaml'
import { createScope } from '@deepseek-ai/dsh-scope'
import type { PromptContext, PromptSection } from '@deepseek-ai/dsh-system-prompt'
import { SESSION_FORMAT_VERSION, SessionId, SessionSeq, type Session } from '@deepseek-ai/dsh-session'
import { MessageId, type ToolCallId } from '@deepseek-ai/dsh-llm'
import type { ToolExecutionResult } from '@deepseek-ai/dsh-tools'
import {
  initializeCollaborationStore,
  initializeStore,
  probeCollaborationAuthority,
  resolveKnowledgeDir,
  writeCollaborationBinding,
  resolveCollaborationLocation,
  withCollaborationWrite,
} from '@mstar-harness/engine/kernel'
import {
  bindExecutionSession,
  createExecutionWorkflow,
  readExecutionState,
} from '@mstar-harness/engine/workflow'
import { captureIssue } from '@mstar-harness/engine/application/issue'
import { ensureCollaborationAuthority } from '@mstar-harness/engine/application'
import type {
  ExecutionCaller,
  ExecutionContext,
  ExecutionToken,
  CaptureInput,
} from '@mstar-harness/engine/kernel'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { JobDoneSnapshot } from '../src/gates/agent-flow.ts'
import type { LoaderEntryView } from '../src/gates/fallbacks-probe.ts'
import type { SubagentsServiceView } from '../src/gates/role-persona.ts'
import { updateWorkflowSessionBinding } from '../src/engine-status-store.ts'
import { resetExecutionBindingRootsForTests } from '../src/gates/execution-binding-roots.ts'
import {
  installExecutionBindingRootStore,
  type ExecutionBindingRootStore,
} from '../src/gates/execution-binding-roots-domain.ts'
import { ENGINE_STATUS_CONTEXT_NAME, HARNESS_RULES_SECTION_NAME } from '../src/gates/system-prompt.ts'
import * as plugin from '../src/index.ts'

/**
 * Local structural type for settled lifecycle events consumed by the plugin.
 * The pinned jobs package exports them through `jobs.events.subscribe`.
 */
type SettledJobEvent = { type: 'settled'; job: JobDoneSnapshot }

/** Terminal snapshot fixture shape driven through {@link FakeJobRegistry.fireDone}. */
export interface FakeJobSnapshot extends JobDoneSnapshot {
  /** The producer kind the job was registered with. */
  kind: string
  /** The producer-supplied one-line label. */
  label: string
  /** True once a completion reporter has committed the terminal notice. */
  reported: boolean
}

/**
 * Bun (JavaScriptCore) compatibility shim for the REAL dsh seam packages.
 *
 * The real packages' lossless-JSON guards (dsh-session `snapshotJsonValue`,
 * dsh-tools schema validation) detect intrinsic prototypes by comparing
 * `Function.prototype.toString` against V8's exact `function Object() { [native code] }`
 * format. JavaScriptCore (Bun) prints native functions with newlines
 * (`function Object() {\n    [native code]\n}`), so under Bun every plain
 * object is rejected as non-intrinsic and tool results/schemas fail
 * materialization. This normalizes the native-code format to the V8 spelling
 * the real packages compare against — test-runtime only (dsh hosts run Node).
 */
{
  const intrinsicToString = Function.prototype.toString
  Function.prototype.toString = function toStringCompat(this: Function): string {
    const rendered = intrinsicToString.call(this)
    return rendered.includes('[native code]')
      ? `function ${this.name || 'anonymous'}() { [native code] }`
      : rendered
  }
}

const FIXTURE_HOME = mkdtempSync(join(tmpdir(), 'dsh-mstar-home-'))
if (nodeOs.homedir() !== FIXTURE_HOME) {
  spyOn(nodeOs, 'homedir').mockImplementation(() => FIXTURE_HOME)
}
process.on('exit', () => rmSync(FIXTURE_HOME, { recursive: true, force: true }))

function fixtureRepoId(root: string): string {
  const slug = basename(root)
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
  return `dsh-${slug}`.slice(0, 128)
}

/**
 * Minimal in-memory `loader` service for the composition boot (plan
 *  Task 1 — Step 5 `inject: ['loader']`):
 * the mstar plugin's top-level `inject` now requires the `loader` service
 * before apply (the real dsh app always boots the profile loader first —
 * plugin-inventory precedent), so the harness mounts a structural fake that
 * answers `entries()` with a test-drivable entry list — the ONE contract the
 * Task 1 probe consumes (`fallbacksMounted` loader-entries fallback).
 * Mounted BEFORE the plugin row in every boot composition.
 */
export class FakeLoaderRegistry extends Service {
  /** Test-drivable entry list (the loader `EntryTree.entries()` contract). */
  entriesList: LoaderEntryView[] = []

  constructor(ctx: Context) {
    super(ctx, 'loader')
  }

  *entries(): Generator<LoaderEntryView> {
    yield* this.entriesList
  }
}

/**
 * Minimal jobs service fake for settle-pairing tests. It implements the
 * exported lifecycle-event subscription used by the plugin and lets tests
 * drive settled projections through {@link fireDone}.
 */
export class FakeJobRegistry extends Service {
  private listeners = new Set<(event: SettledJobEvent) => void>()

  constructor(ctx: Context) {
    super(ctx, 'jobs')
  }
  get subscriberCount(): number {
    return this.listeners.size
  }

  readonly events = {
    subscribe: (_filter: { owners: 'scope' }, listener: (event: SettledJobEvent) => void): (() => void) => {
      this.listeners.add(listener)
      return () => this.listeners.delete(listener)
    },
  }

  /** Test driver: emit a terminal lifecycle event. */
  fireDone(snapshot: FakeJobSnapshot): void {
    for (const listener of this.listeners) listener({ type: 'settled', job: snapshot })
  }
}
export interface SubagentStartPayload {
  /** Unique identity shared with the paired terminal event. */
  readonly runId: unknown
  /** Provider name recorded when the child was first created. */
  readonly provider: string
  /** The child agent's id. */
  readonly id: string
  /** Snapshot of whether the run's local agent was present when start fulfilled. */
  readonly local: boolean
}

/**
 * Recording subagent provider for the role-preset channel tests: registers on
 * a `subagents` service and records the RESOLVED request each `start`
 * receives — after the channel's preset selection and capability gate. The
 * run handle is the minimal contract the consumer reads (`id`, `result`);
 * it resolves `completed` with no output so the lifecycle pair emits and
 * settles without fixtures.
 *
 * Both gates the channel reads are drivable: `capabilities.agentPreset`
 * (independent preset selection support) and `inheritsParentContext` (a
 * provider that inherits its parent's conversation cannot accept an
 * independent composition).
 */
export class FakeSubagentProvider {
  /** Unique registry name (the `SubagentProvider.name` contract). */
  readonly name: string
  /** Start-time capabilities; only `agentPreset` is test-drivable. */
  readonly capabilities = {
    agentOptions: false,
    outputSchema: false,
    depthLimit: false,
    agentPreset: false,
  }
  /** Descriptive-only flag (`SubagentProvider.inheritsParentContext`). */
  readonly inheritsParentContext: boolean
  /** The forwarded activation specs, in start order (post-selection, post-gate). */
  readonly starts: Array<{ request: { agentPreset?: string; cwd?: string; prompt?: unknown } }> = []

  constructor(name: string, options: { agentPresetCapability?: boolean; inheritsParentContext?: boolean } = {}) {
    this.name = name
    this.capabilities.agentPreset = options.agentPresetCapability ?? false
    this.inheritsParentContext = options.inheritsParentContext ?? false
  }
  /**
   * Record the resolved request and resolve a settled run (the provider
   * contract: `provider.start(request)` — ONE argument, the request the
   * service resolved for this child).
   */
  start(request: { agentPreset?: string; cwd?: string; prompt?: unknown }): unknown {
    this.starts.push({ request })
    const id = SessionId(`fake-run-${this.starts.length}`)
    return {
      id,
      localAgent: undefined,
      result: Promise.resolve({ output: [], stopReason: 'completed' as const }),
      dispose: () => Promise.resolve(),
    }
  }
}

/**
 * Minimal in-memory `subagents` service: the registry contract the consumer
 * uses (`registerProvider` / `getProvider`) plus the ONE start surface of dsh
 * 0.2.1 (`startActivation(spec)` — which resolves the provider and delegates
 * to its `start`). Mounted as the `@deepseek-ai/dsh-subagents-fake` module row
 * (`bootApp({ subagents: 'fake' })`).
 *
 * The channel wraps the VALUE read through `ctx.subagents`, so a fake service
 * exercises the same interception path as the real runtime — without dragging
 * in the real continuation manager's composition (agents registry, working
 * directory, persistence).
 */
export class FakeSubagentService extends Service {
  /** Registered providers, in registration order (`getProvider` serves the gate read). */
  readonly providers: FakeSubagentProvider[] = []

  constructor(ctx: Context) {
    super(ctx, 'subagents')
  }

  /** Register one provider (the runtime's own registry contract). */
  registerProvider(provider: FakeSubagentProvider): void {
    this.providers.push(provider)
  }

  /** Look up a provider by name (the capability-gate read). */
  getProvider(name: string): FakeSubagentProvider | undefined {
    return this.providers.find((provider) => provider.name === name)
  }

  /**
   * Establish one child: fail loud the way the real runtime does for an
   * unknown provider (`NO_PROVIDER` — the channel deliberately does not shadow
   * it), otherwise delegate to the provider's `start`.
   *
   * Since dsh 0.2.2-rc.3 the activation spec EXTENDS the start request, so the
   * provider receives the forwarded spec (the request fields plus the
   * activation-only ones the provider ignores).
   */
  startActivation(spec: Parameters<SubagentsServiceView['startActivation']>[0]): Promise<unknown> {
    const provider = this.getProvider(spec.provider)
    if (provider === undefined) throw new Error(`NO_PROVIDER: no subagent provider registered as '${spec.provider}'`)
    return Promise.resolve(provider.start(spec))
  }
}

/** One fake teammate: the model-facing name and the child SessionId `subagent/end` carries. */
export interface FakeTeamMember {
  /** The name a delegation names (rc.3: a subagent-tree path). */
  name: string
  /** The child session that name resolves to. */
  childId: string
}

/** A complete Goal Contract section; `fields.goal_contract` replaces it (an
 * empty value states none) so an invalid-contract fixture stays explicit. The
 * criterion row repeats the declared revision, so a renewed fixture states it
 * in the same section.
 * see docs/adr/proposed/process/2026-12-11-goal-driven-delivery.md */
function goalContract(revision: string): string {
  return [
    '## Goal Contract',
    '### Goal',
    'One fixture deliverable the suite registers.',
    '### Target users',
    'The tests that render this plan.',
    '### Expected behavior change',
    'A rendered plan admits and advances.',
    '### Non-goals',
    'Anything past the fixture.',
    '### Success signals',
    '- G1: The rendered plan admits.',
    '### Assumptions',
    'The declarations stay in step with the plan schema.',
    '## Acceptance Criteria',
    '',
    '| ID | Contract revision | Goal items | Evidence type | Prototype revision | Definition |',
    '|---|---|---|---|---|---|',
    `| AC-1 | ${revision} | G1 | test | N/A | The rendered plan registers. |`,
  ].join('\n')
}

/** see docs/adr/proposed/process/2026-12-11-goal-driven-delivery.md - A visual or behavioral plan owes its confirmed
 * prototype revision, so those modes emit one; another plan emits the declarations only when a fixture asks for
 * them, and an explicit empty value stays in the fence so the invalid variant is visible. */
function prototypeDeclarations(fields: Record<string, string>): string[] {
  const visual = fields.ui_verification_mode === "visual-e2e" || fields.ui_verification_mode === "unit-lint";
  const revision = fields.prototype_revision ?? (visual ? "p1" : undefined);
  const confirmation = fields.prototype_confirmation ?? (visual ? "owner-confirmed" : undefined);
  return [
    ...(revision === undefined ? [] : [`prototype_revision: ${revision}`]),
    ...(confirmation === undefined ? [] : [`prototype_confirmation: ${confirmation}`]),
  ];
}

/** Render a plan markdown whose declarations live in the front matter fence.
 * The one shared plan-fixture renderer for dsh tests. */
export function planFrontMatter(planId: string, body: string, fields: Record<string, string> = {}): string {
  return [
    "---",
    `plan_id: ${planId}`,
    ...(fields.title === undefined ? [] : [`title: ${fields.title}`]),
    `execution: ${fields.execution ?? "sdd"}`,
    `working_branch: ${fields.working_branch ?? "main"}`,
    `main_worktree_branch: ${fields.main_worktree_branch ?? "main"}`,
    `delivery_kind: ${fields.delivery_kind ?? "development"}`,
    `ui_verification_mode: ${fields.ui_verification_mode ?? "N/A"}`,
    ...(fields.ui_verification_confirmation === undefined ? [] : [`ui_verification_confirmation: ${fields.ui_verification_confirmation}`]),
    ...prototypeDeclarations(fields),
    `goal_contract_revision: ${fields.goal_contract_revision ?? "r1"}`,
    `goal_contract_confirmed_revision: ${fields.goal_contract_confirmed_revision ?? "r1"}`,
    `goal_contract_confirmation: ${fields.goal_contract_confirmation ?? "owner-confirmed"}`,
    `goal_contract_confirmed_at: ${fields.goal_contract_confirmed_at ?? "2026-01-01"}`,
    `status: ${fields.status ?? "InProgress"}`,
    "---",
    "",
    ...(fields.goal_contract === "" ? [] : [fields.goal_contract ?? goalContract(fields.goal_contract_revision ?? "r1")]),
    body,
  ].join("\n");
}

/**
 * The two OPTIONAL rc.3 services the Agent Teams ledger reads, mounted by hand
 * on a bare `Context` or a booted app root (`ctx.provide` after apply works:
 * every read is per-call, never captured at apply):
 *
 * - `agentTeams` — the task-board service. rc.3 exposes the board only, so the
 *   ledger's presence probe is the WHOLE surface this fixture needs; there is
 *   deliberately no member/roster read to fake.
 * - `subagents` — the subagent-tree reads member identity resolves through
 *   (`namesOf` / `resolveName` / `listDescendants`). `resolveName` answers
 *   from the fixture's name → child-SessionId map, so an activation dispatch
 *   pairs to the exact child whose `subagent/end` the test emits.
 */
export function provideTeamServices(ctx: Context, members: readonly FakeTeamMember[] = []): void {
  const byName = new Map(members.map((member) => [member.name, member.childId]))
  ctx.provide('agentTeams' as never, { isEnabled: () => false, setEnabled: () => {} } as never)
  ctx.provide('subagents' as never, {
    namesOf: () => undefined,
    resolveName: (_caller: unknown, name: string) => byName.get(name),
    // Every fixture member is a DIRECT child of the session that asks: the
    // ledger confirms a resolved id against this read before keying a pairing.
    listDescendants: (rootSessionId: string) =>
      members.map((member) => ({ id: member.childId, parentId: rootSessionId })),
  } as never)
}

/**
 * One macrotask: the activation name → child-SessionId resolution is async
 * (`resolveName` is awaited before the pairing write), so a test that asserts
 * the pairing map — or wants the child end to arrive AFTER the pairing — yields
 * once here.
 */
export function activationTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0))
}

/**
 * Minimal in-memory `agentPresets` registry: the surface the channel reads
 * (`readDocument(id)` for apply-time id validation). The channel never
 * registers a preset itself — the deployment declares them — so a fake with a
 * declared-id set is enough. Mounted as the
 * `@deepseek-ai/dsh-agent-presets-fake` module row
 * (`bootApp({ agentPresetsService: ['<id>', …] })`).
 */
export class FakeAgentPresetRegistry extends Service {
  /** Ids the roster declares (any other id is `agent-preset/not-found`). */
  readonly declared: readonly string[]
  /** Every `readDocument` call, in order (the apply-time validation probe). */
  readonly reads: string[] = []

  constructor(ctx: Context, config: { declared?: readonly string[] } = {}) {
    super(ctx, 'agentPresets')
    this.declared = config.declared ?? []
  }

  /** Read one declared preset, failing loud for an undeclared id (the registry contract). */
  async readDocument(agentPreset: string): Promise<unknown> {
    this.reads.push(agentPreset)
    if (!this.declared.includes(agentPreset)) {
      throw new Error(`agent-preset/not-found: '${agentPreset}' is not declared (available: ${this.declared.join(', ')})`)
    }
    return { agentPreset, content: '' }
  }
}

/**
 * Start one run through the CHANNEL: `ctx.inject(['subagents'])` runs in a
 * plugin-fiber context, so the `ctx.subagents` read goes through the cordis
 * context proxy (plugin fibers carry a runtime) and reaches the channel's
 * `internal/get` wrapper — the same read path the real
 * tool-subagent's per-call `runtimeCtx.subagents.startActivation(spec)` takes.
 */
export function startActivationViaNativeChannel(
  app: BootResult,
  spec: Parameters<SubagentsServiceView['startActivation']>[0],
): Promise<unknown> {
  const { promise, resolve, reject } = Promise.withResolvers<unknown>()
  void app.ctx.inject(['subagents'], (sctx) => {
    const service = sctx.subagents as unknown as SubagentsServiceView | undefined
    if (service === undefined) {
      reject(new Error('subagents service unavailable in the inject scope'))
      return
    }
    try {
      Promise.resolve(service.startActivation(spec)).then(resolve, reject)
    } catch (error) {
      reject(error)
    }
  })
  return promise
}

/**
 * Minimal in-memory `agents` service  implements the contracts the plugin's seams consume — `get(id)`
 * child resolution (documented in the `@deepseek-ai/dsh-subagent` event
 * contract; the real registry's own admission boundary) — plus
 * `register(agent)` so a test can fake-register a child agent (the
 * hooks-claude-code coverage pattern). Mounted as the
 * `@deepseek-ai/dsh-agent-fake` module row (`bootApp({ agentsService: 'fake' })`).
 * The real `AgentRegistry` additionally owns factory/loop wiring and emits
 * `agent/created` / `agent/disposed` — none of it consumed by the plugin.
 *
 * `create(inputs)` supports the CONTINUABLE persona-channel tests (plan
 *  Task 3 fix round): the real
 * continuation manager materializes every continuable child through
 * `agents.create({ sessionId, parentAgent, meta, seed, inheritedEventCount,
 * agentOptions, signal, setup })`, and the creation `setup` appends the
 * `subagent/descriptor` event to the child session inside the creation
 * window. This fake RECORDS the creation inputs, invokes the supplied
 * `setup` against a fake child whose session records the appends, and
 * THROWS — the recorded appends are the earliest real observation point for
 * the resolved continuable request (the descriptor data is upstream-
 * composed; the fake only records what `setup` appends, never synthesizing
 * it), so the merged persona is observable without a live agent runtime. A
 * rejection here is the documented rollback boundary (creation owns
 * rollback before handle transfer), so the start call rejects cleanly.
 */
export class FakeAgentRegistry extends Service {
  private readonly live = new Map<string, Agent>()
  /** Recorded `agents.create` inputs (the continuable materialization observation point). */
  readonly createCalls: Array<{
    sessionId: unknown
    parentAgent?: unknown
    meta?: { parentSession?: string }
    seed?: Array<{ type: string; data?: Record<string, unknown> }>
    inheritedEventCount?: unknown
    agentOptions?: unknown
    signal?: unknown
    /** Events the creation `setup` callback appended to the child session, in append order. */
    events: Array<{ type: string; data?: Record<string, unknown> }>
  }> = []

  constructor(ctx: Context) {
    super(ctx, 'agents')
  }

  /** Record one live agent (the real registry's `register` contract). */
  register(agent: Agent): () => void {
    this.live.set(agent.id, agent)
    return () => {
      if (this.live.get(agent.id) === agent) this.live.delete(agent.id)
    }
  }

  /** Look up a live agent by id (the registry's ONE consumed surface). */
  get(id: string): Agent | undefined {
    return this.live.get(id)
  }

  /**
   * Record the creation inputs, run the creation `setup` against a fake
   * child (recording the events it appends to the child session), and
   * reject — capture-only (see class doc).
   */
  create(inputs: {
    sessionId: unknown
    parentAgent?: unknown
    meta?: { parentSession?: string }
    seed?: Array<{ type: string; data?: Record<string, unknown> }>
    inheritedEventCount?: unknown
    agentOptions?: unknown
    signal?: unknown
    setup?: (childCtx: unknown, child: { session: { append(type: string, data?: Record<string, unknown>): void } }) => void
  }): never {
    const call = { ...inputs, events: [] as Array<{ type: string; data?: Record<string, unknown> }> }
    this.createCalls.push(call)
    // The real continuation manager appends the descriptor (and any
    // delegation policy) INSIDE the creation window via `setup` — invoke it
    // against a fake child context/child whose session records the appends.
    // The child context is the minimal surface `applyChildComposition`
    // touches (no agentPresets service is composed in the boot; the
    // systemPrompt registrations are no-ops — the tests observe the
    // session events, not the scoped composition).
    inputs.setup?.(
      {
        get: () => undefined,
        systemPrompt: {
          getContextOrder: () => 0,
          getSectionOrder: () => 0,
          context: () => {},
          section: () => {},
        },
      } as never,
      {
        session: {
          append: (type: string, data?: Record<string, unknown>) => {
            call.events.push({ type, data })
          },
        },
      } as never,
    )
    throw new Error('fake agents create: capture-only harness (continuable materialization stops here)')
  }
}

/**
 * Minimal in-memory `sessions` service for the workflow-ledger consumer e2e
 * tests (the W-B2 run rows +
 * the P-c answer observation alongside the gate verdict rows): implements
 * the ONE contract the workflow-ledger consumer reads — `get(id)` /
 * `list()` over live sessions (the depth advisory + cold scan) — plus
 * `register(session)` and an `append(session, type, data)` driver that
 * pushes an envelope into the session's `log` and emits it on the
 * `session/event` firehose (the real store's append+emit contract). The
 * sessions are STRUCTURAL FAKES (plain objects): the consumer reads only
 * `header.id` / `header.cwd` / `header.delegationDepth` / `header.createdAt`
 * (the required `SessionHeader` creation stamp that carries the native log
 * incarnation) / `seq` / `eventAt(seq)` structurally, and
 * `@deepseek-ai/dsh-session` cannot
 * construct under Bun/JSC. Mounted as the `@deepseek-ai/dsh-session-fake`
 * module row (`bootApp({ sessionsService: 'fake' })`) so the plugin's REAL
 * `registerWorkflowLedger` wiring registers against it — the gate → session
 * event → consumer → ledger composition under test.
 */
export class FakeSessionsRegistry extends Service {
  private readonly app: Context
  private readonly live = new Map<string, unknown>()

  constructor(ctx: Context) {
    super(ctx, 'sessions')
    this.app = ctx
  }

  /** Record one live session (the real store's `create`/`enter` contract). */
  register(session: unknown): void {
    const rec = session as { id?: unknown; header?: { id?: unknown }; readonlyView?: unknown; log?: readonly unknown[] } | null | undefined
    if (rec !== null && typeof rec === 'object' && rec.log !== undefined && typeof rec.readonlyView !== 'function') {
      Object.assign(rec, { readonlyView: () => sessionReadonlyView(rec as { header: unknown; log: readonly unknown[] }) })
    }
    const id = typeof rec?.header?.id === 'string' && rec.header.id !== ''
      ? rec.header.id
      : typeof rec?.id === 'string' && rec.id !== ''
        ? rec.id
        : undefined
    if (id !== undefined) this.live.set(id, session)
  }

  /** Look up a live session by id (the consumer's depth-advisory read). */
  get(id: string): unknown {
    return this.live.get(id)
  }

  /** All live sessions, in registration order (the consumer's cold-scan read). */
  list(): unknown[] {
    return [...this.live.values()]
  }

  /**
   * Drive one append + `session/event` firehose emit — the real store's
   * append+emit contract (`seq = log.length`, push, then post-commit emit).
   * The CARRIER comes FIRST — the real store dispatches
   * `[carrier, 'session/event', session, event]` and cordis `dispatch`
   * shifts the leading object as `this` before the event name.
   */
  append(session: { log: unknown[]; header?: unknown; readonlyView?: unknown }, type: string, data: object): void {
    if (typeof session.readonlyView !== 'function') {
      Object.assign(session, { readonlyView: () => sessionReadonlyView(session as { header: unknown; log: readonly unknown[] }) })
    }
    const event = { type, seq: session.log.length, time: 1_700_000_000_000 + session.log.length, data }
    session.log.push(event)
    this.app.events.emit({}, 'session/event', session, event)
  }
}
/**
 * The cosmokit volatile-config write symbol (`Symbol.for` — the same global
 * registry symbol the @deepseek-ai fork uses, so the harness needs no
 * dependency on cosmokit to drive the protocol).
 */
const VOLATILE_WRITE = Symbol.for('cosmokit.volatile.write')

/** The fallbacks profile entry id (the upstream `FALLBACKS_PROFILE_ENTRY` —
 * the settings namespace the seeds writer mutates under the 0.8.x model). */
const FALLBACKS_PROFILE_ENTRY = 'llm-fallbacks'

/**
 * A live entry-config reference: the cosmokit volatile protocol the
 * schemastery fork hands the plugin when its `Config` schema is volatile —
 * `get()` reads the current validated config; the write symbol swaps the
 * underlying cell (that is how a settings edit reaches a running plugin
 * without a fiber restart).
 */
interface VolatileConfigRef {
  get(): Record<string, unknown>
}

/** One path-addressed edit to a namespace's user section (upstream `SettingsPathOp`). */
type SettingsPathOp =
  | { op: 'set'; path: readonly string[]; value: unknown }
  | { op: 'unset'; path: readonly string[] }

/** Apply the path ops to a cloned section; an `unset` on an array index removes that element. */
function applySettingsOps(section: unknown, ops: readonly SettingsPathOp[]): Record<string, unknown> {
  const root = (typeof section === 'object' && section !== null && !Array.isArray(section) ? section : {}) as Record<string, unknown>
  const next = structuredClone(root)
  for (const { path, ...change } of ops) {
    if (path.length === 0) continue
    let cursor: Record<string, unknown> | unknown[] = next
    let resolved = true
    for (const key of path.slice(0, -1)) {
      const child = (cursor as Record<string, unknown>)[key]
      if (typeof child !== 'object' || child === null) {
        resolved = false
        break
      }
      cursor = child as Record<string, unknown> | unknown[]
    }
    if (!resolved) continue
    const key = path[path.length - 1]!
    if (change.op === 'set') (cursor as Record<string, unknown>)[key] = change.value
    else if (Array.isArray(cursor) && /^\d+$/.test(key)) cursor.splice(Number(key), 1)
    else delete (cursor as Record<string, unknown>)[key]
  }
  return next
}

/**
 * In-memory `settings` service for the REAL-fallbacks compositions
 * (installed-deployment e2e + the boot-order regression): under the
 * loader-entry config model the upstream `dsh-llm-fallbacks` plugin keeps its
 * profile config ON the loader entry — the fork hands `apply` a LIVE volatile
 * config ref — and uses the settings service (`SettingsForms`) to edit that
 * entry config and to announce changes. The seeds manager persists declared
 * roles through `sctx.settings.mutate` on the `llm-fallbacks` profile entry
 * (path-addressed `set`/`unset` ops, 0.8.x contract) and reads the stored
 * section through `describe()`; it re-reads its effective taxonomy from the
 * live config (`source()` → `config.get()`), re-arming the role seam on the
 * `settings/document-updated` event. The real dsh app always provides the
 * service (`dsh-settings-file` row); without it the fallbacks seeds child
 * never binds `writeRoles` and no mstar seed can land.
 *
 * This fake models that CONSUMED contract: `mutate` applies the path ops to
 * the entry's live volatile cell — resolved per write through
 * {@link FakeSettingsRegistry.entryResolver}, which `bootApp` installs over
 * the mounted fallbacks row's `fiber.effectiveConfig` — and emits
 * `settings/document-updated` (ns first, revision second — the real service's
 * emit shape). Writes whose entry ref is not resolvable (a fallbacks row
 * mounted outside `bootApp`) degrade to the store: recorded and announced,
 * invisible to the plugin's config reads — the same shape as a write to an
 * entry the config editor does not own. Mounted as the
 * `@deepseek-ai/dsh-settings-fake` module row
 * (`bootApp({ settingsService: 'fake' | 'fake-deferred' })`), the same
 * structural-fake philosophy as the loader/jobs/agents/sessions fakes.
 * (The pre-0.6 `SettingsProvider.installSection` base-layer registration is
 * retired upstream (v0.6.0 moved the settings section onto the Loader entry
 * Config) and is deliberately NOT modeled.)
 */
export class FakeSettingsRegistry extends Service {
  /**
   * The live entry-config resolver for the current boot: returns the
   * fallbacks row's volatile config ref (`fiber.effectiveConfig`). `bootApp` installs
   * it before the row loop and resets it per boot — the resolver must be in
   * place before the rows activate, because the seeds writes fire inside the
   * fallbacks/settings activation window.
   */
  static entryResolver: (() => unknown) | undefined

  private readonly app: Context
  /** Sections written without a resolvable entry ref (spec readback only). */
  private readonly store = new Map<string, unknown>()

  constructor(ctx: Context) {
    super(ctx, 'settings')
    this.app = ctx
  }

  /** The live entry config for `namespace`, when the resolver provides one
   * (a volatile ref: `get()` reads the current validated config). */
  private entryConfig(namespace: string): VolatileConfigRef | undefined {
    if (namespace !== FALLBACKS_PROFILE_ENTRY) return undefined
    const resolved = FakeSettingsRegistry.entryResolver?.() as VolatileConfigRef | undefined
    return resolved !== undefined && typeof resolved.get === 'function' ? resolved : undefined
  }

  /**
   * Stored-section descriptors (the `SettingsForms.describe()` contract the
   * seeds writer reads: `ns` + the `user` section): rows over the live entry
   * config plus any store-only namespaces.
   */
  describe(): Array<{ ns: string; user: unknown }> {
    const rows: Array<{ ns: string; user: unknown }> = []
    const entry = this.entryConfig(FALLBACKS_PROFILE_ENTRY)
    if (entry !== undefined) rows.push({ ns: FALLBACKS_PROFILE_ENTRY, user: entry.get() })
    for (const [ns, user] of this.store) {
      if (ns !== FALLBACKS_PROFILE_ENTRY) rows.push({ ns, user })
    }
    return rows
  }

  /**
   * Apply field edits to one namespace (the real `mutate` path-op contract;
   * `unset` on an array index removes that element) and notify listeners
   * through the `settings/document-updated` event. A resolvable entry edits
   * the live volatile cell (the plugin's own config reads observe the write);
   * an unresolvable namespace degrades to the store.
   */
  mutate(namespace: string, ops: readonly SettingsPathOp[]): Promise<void> {
    const entry = this.entryConfig(namespace)
    if (entry !== undefined) {
      const next = applySettingsOps(entry.get(), ops)
      ;(entry as unknown as Record<symbol, (value: Record<string, unknown>) => void>)[VOLATILE_WRITE](next)
    } else {
      this.store.set(namespace, applySettingsOps(this.store.get(namespace), ops))
    }
    this.app.events.emit({}, 'settings/document-updated', namespace, 0)
    return Promise.resolve()
  }

  /** Read one namespace payload (spec readback — the live entry config when
   * resolvable, the raw store otherwise). */
  get(namespace: string): unknown {
    const entry = this.entryConfig(namespace)
    if (entry !== undefined) return entry.get()
    return this.store.get(namespace)
  }
}

let fakeChildSeq = 0

const fakeSessionViews = new WeakMap<object, Record<string, unknown>>()
/** One structural fake Session's stable read-only data view (projection-registry key). */
export function sessionReadonlyView(session: { header: unknown; log: readonly unknown[] }): Record<string, unknown> {
  const cached = fakeSessionViews.get(session)
  if (cached !== undefined) return cached
  const snapshot = (from = 0, to = session.log.length): readonly unknown[] =>
    session.log.slice(Number(from), Number(to))
  const view: Record<string, unknown> = {
    header: session.header,
    inheritedEventCount: 0,
    get seq() { return session.log.length },
    get isEmpty() { return session.log.length === 0 },
    readEvents: async (from = 0, to = session.log.length) => snapshot(from, to),
    eventAt: (seq: number) => session.log[Number(seq)],
    snapshotEvents: snapshot,
    // rc1's projection registry reads registered state cells through this
    // face (`view.getState(key)`); the structural fake holds no cells, so every
    // read is unregistered and the registry skips it.
    // See docs/knowledge/architecture-patterns/dsh-corridor-upgrade-adaptation-seams.md.
    getState: (_key: string): undefined => undefined,
    getStates: () => ({ asOfSeq: session.log.length - 1, states: {}, meta: {} }),
  }
  fakeSessionViews.set(session, view)
  return view
}

/** Attach the alpha.4 `Session.readonlyView()` face to a structural fake. */
export function withSessionView<T extends { log: readonly unknown[]; header: unknown }>(session: T): T & { readonlyView(): Record<string, unknown> } {
  return Object.assign(session, { readonlyView: () => sessionReadonlyView(session) })
}

/**
 * Seed a detached session carrying one `user/message` with `prompt` text —
 * the Assignment carrier shape the real tool-subagent hands to the subagent
 * runtime as the child's user message (and what the persona channel's role
 * parse reads through the start request's prompt blocks).
 */
export function seededSession(id: SessionId, prompt: string): Session {
  const event = {
    type: 'user/message',
    seq: SessionSeq(0),
    time: 1_700_000_000_000,
    data: {
      id: MessageId(`seed-${id}`),
      role: 'user',
      content: [{ type: 'text', text: prompt }],
      source: { kind: 'user' },
    },
    surfaceOp: 'append',
  }
  // Structural session carrier for the alpha.4 type-only session package,
  // see docs/knowledge/architecture-patterns/dsh-corridor-upgrade-adaptation-seams.md.
  return withSessionView({
    id,
    header: {
      version: SESSION_FORMAT_VERSION,
      id,
      createdAt: 1_700_000_000_000,
      cwd: process.cwd(),
      isSeeded: false,
    },
    log: [event],
    seq: 1,
    eventAt: (seq: SessionSeq) => (seq === SessionSeq(0) ? event : undefined),
  }) as unknown as Session
}

/**
 * Build a fake registered child around a caller-provided session: an
 * agent-scoped ctx (`createScope`, the dsh-scope primitive the agent runtime
 * uses) with `systemPrompt` injected, wrapped as the structural `Agent` a
 * test registers with the fake agents registry (the continuable persona
 * tests register it as the delegating parent; the real registry's
 * admission boundary is the same `agents.get(id)` identity read). The
 * `subagent/start` seam is driven directly (the hooks-claude-code coverage
 * pattern); the child's prompt assembly is viewed through `scopeKey`.
 */
export async function fakeChildWithSession(ctx: Context, session: Session): Promise<{ agent: Agent; scopeKey: object }> {
  const scopeKey = { id: session.id }
  let childCtx: Context | undefined
  await ctx.inject(['systemPrompt'], (scoped) => {
    childCtx = createScope(scoped, scopeKey).ctx
  })
  // `options` is part of the structural Agent surface the real runtime's
  // delegation-depth read consumes (`delegationDepthOf` /
  // `parentAgentOptionsForDelegation` read `agent.options.subagentDepth`).
  const agent = {
    id: session.id,
    ctx: childCtx!,
    session,
    options: {},
  } as unknown as Agent
  return { agent, scopeKey }
}

/** Build a fake registered child whose session is seeded with `prompt`. */
export async function fakeChild(ctx: Context, prompt: string): Promise<{ agent: Agent; scopeKey: object }> {
  const id = SessionId(`child-${fakeChildSeq++}`)
  return fakeChildWithSession(ctx, seededSession(id, prompt))
}

/** A structural `subagent/start` payload (the advisory decision-point listener's ignored shape). */
export function startInfo(id: string, provider = 'in-process'): SubagentStartPayload {
  return { runId: `run-${id}`, provider, id, local: true }
}

/**
 * The REAL `@deepseek-ai/dsh-system-prompt` module with ONE name-scoped
 * registration failure injected (see {@link BootOptions.systemPromptFailure}).
 * The service's own construction-time sections and every other row keep
 * working; only the mstar registration path throws — the contained failure
 * `registerHarnessPrompt`'s documented contract describes.
 */
function failingSystemPromptModule(
  Base: typeof import('@deepseek-ai/dsh-system-prompt').default,
  failure: 'section' | 'context',
): { default: unknown } {
  const FailingSystemPrompt = class extends Base {
    override section(section: PromptSection): () => void {
      if (failure === 'section' && section.name === HARNESS_RULES_SECTION_NAME) {
        throw new Error('system-prompt failure fixture: section registration refused')
      }
      return super.section(section)
    }

    override context(context: PromptContext): () => void {
      if (failure === 'context' && context.name === ENGINE_STATUS_CONTEXT_NAME) {
        throw new Error('system-prompt failure fixture: context registration refused')
      }
      return super.context(context)
    }
  }
  return { default: FailingSystemPrompt }
}

export interface BootOptions {
  /** `Enforcement` override for the plugin Config (`hard` | `soft`). */
  enforcement?: 'hard' | 'soft'
  /** Delegation tool names the dispatch gate matches (Config `dispatchTools`). */
  dispatchTools?: string[]
  /** The dispatching agent's own harness role (Config `dispatchBinding`). */
  dispatchBinding?: string
  /** Additional skill roots registered with skill-filesystem (Config `skillRoots`). */
  skillRoots?: string[]
  /** Bundled skill root registered with skill-filesystem (Config `bundledSkillDir`). */
  bundledSkillDir?: string
  /** Catalog cache refresh interval in ms (Config `catalogTtlMs`). */
  catalogTtlMs?: number
  /**
   * Omit the `@deepseek-ai/dsh-system-prompt` row — a host composition WITHOUT
   * the service (`registerHarnessPrompt` then fails open and registers neither
   * `mstar:harness-rules` nor `mstar:engine-status`). The engine-status row
   * must then carry the watermark trio itself (the finding-C fallback). The
   * `dsh-tools` row injects `systemPrompt`, so it simply never applies here;
   * the plugin's own tool seams are optional children.
   */
  withoutSystemPrompt?: boolean
  /**
   * Compose the REAL `system-prompt` service but make the MSTAR registration
   * throw, so a boot can model the scheduled-versus-landed distinction:
   * `registerHarnessPrompt` still returns `true` (the service exists and the
   * async inject child was scheduled), yet no prompt section carries the
   * watermark trio. `'section'` throws from `section()` for
   * `mstar:harness-rules`; `'context'` throws from `context()` for
   * `mstar:engine-status` (after the section landed). Only the mstar
   * registrations fail — the service's own construction-time sections and
   * every other row keep the real behaviour.
   */
  systemPromptFailure?: 'section' | 'context'
  /**
   * Mount the {@link FakeJobRegistry} as the `jobs` service (the
   * `@deepseek-ai/dsh-jobs-fake` row + module map) so the plugin's
   * `ctx.inject(['jobs'])` lifecycle-event subscription registers against it.
   */
  jobsService?: 'fake'
  /**
   * Mount the {@link FakeAgentRegistry} as the `agents` service (the
   * `@deepseek-ai/dsh-agent-fake` row + module map) so the seams that read
   * live agents resolve fake-registered children via
   * `ctx.get('agents')?.get(id)` (plan
   *  Task 2 — the real dsh app always
   * composes dsh-agent before the subagent seam). The REAL subagents row
   * also requires it: the runtime's constructor injects `agents` for its
   * continuation manager, and the continuable persona tests observe the
   * materialization through the fake's capture-only `create`.
   */
  agentsService?: 'fake'
  /**
   * Mount the {@link FakeSubagentService} as the `subagents` service (the
   * `@deepseek-ai/dsh-subagents-fake` row + module map): the role-preset
   * channel tests register a {@link FakeSubagentProvider} on it and drive
   * starts through {@link startActivationViaNativeChannel}. The fake carries
   * the runtime's own registry contract plus the SINGLE dsh 0.2.1 start
   * surface (`startActivation`), so the channel's `internal/get` wrapper is
   * exercised without the real continuation manager's composition.
   */
  subagents?: 'fake'
  /**
   * Mount the {@link FakeSessionsRegistry} as the `sessions` service (the
   * `@deepseek-ai/dsh-session-fake` row + module map) so the plugin's
   * `registerWorkflowLedger` consumer wiring registers against it — the W-B2
   * run rows + the P-c answer observation e2e (plan ; the real dsh app always composes dsh-session before the plugin).
   */
  sessionsService?: 'fake'
  /**
   * Mount the {@link FakeAgentPresetRegistry} as the `agentPresets` service
   * (the `@deepseek-ai/dsh-agent-presets-fake` row + module map) declaring the
   * listed preset ids. The role-preset channel needs the registry to select a
   * preset (and validates its configured ids against it); an absent row models
   * a composition that mounts no registry.
   */
  agentPresetsService?: readonly string[]
  /** Taxonomy bridge (Config `roleMap`): mstar role id → fallbacks role id. */
  roleMap?: Record<string, string>
  /** Role map (Config `rolePresets`): mstar role id → deployed agent preset id. */
  rolePresets?: Record<string, string>
  /** Dispatch-role gate mode (Config `roleGate`). */
  roleGate?: 'off' | 'warn' | 'hard'
  /** Workflow/ralph gate mode (Config `workflowGate`,). */
  workflowGate?: 'off' | 'warn' | 'ask' | 'hard'
  /** Workflow name allowlist (Config `workflowNames`; empty/absent ⇒ every name unknown). */
  workflowNames?: string[]
  /**
   * Seed a minimal v2 tree (root status.json + one active workflow snapshot)
   * under the boot harness dir BEFORE the plugin applies — the v3
   * write-path precondition for the agent-flow writer / workflow-ledger
   * consumer . Opt-in: tests that
   * assert the bare-harness degrade (no status.json → state null) must NOT
   * set it.
   */
  seedV2?: boolean
  /** App root override (default: a fresh temp dir). */
  root?: string
  /**
   * Path to a committed fixture `cordis.yml` to boot INSTEAD of the inline
   * row list (e2e-session.spec full-app composition). The fixture's last row
   * must be the mstar plugin row without a `config:` block — the same
   * boot-time config lines are appended after it (temp harness dir and the
   * options above are session state, not commit-time constants).
   */
  cordisYml?: string
  /**
   * Explicit harness-dir override: a string sets that value, `null` OMITS
   * the config key entirely (the plugin then resolves per session
   * workspace at event time — never from the process cwd — so boot-time
   * gates/catalog are explicit-only), `undefined` (default) uses the
   * temp `root/harness` dir.
   */
  harnessDir?: string | null
  /**
   * Module-source override for the `@mstar-harness/dsh` row (plan
   *  Task 1 — installed-deployment e2e): the
   * default is the src plugin (`../src/index.ts`); an installed-artifact
   * test passes the dist namespace imported from the real install. The
   * default behavior is unchanged when omitted.
   */
  pluginModule?: unknown
  /**
   * REAL `dsh-llm-fallbacks` row  * when set, a `dsh-llm-fallbacks` row is mounted AFTER the mstar row
   * with this module as its source (the real profile entry-list order is
   * mstar first, fallbacks second — the seeds inject child is armed at
   * mstar apply and fires when the fallbacks service appears). Absent by
   * default — existing compositions are untouched.
   */
  fallbacksModule?: unknown
  /**
   * Mount the {@link FakeSettingsRegistry} as the `settings` service (the
   * `@deepseek-ai/dsh-settings-fake` row + module map): the REAL
   * `dsh-llm-fallbacks` plugin writes its seed registry through
   * `sctx.settings.mutate` (the real dsh app always composes the
   * `dsh-settings-file` row), so a fallbacks composition without a
   * settings seam cannot persist seed declarations. Variants:
   * - `'fake'` (default) — mounted BEFORE the plugin layers so `writeRoles`
   *   binds at fallbacks apply (existing compositions are untouched).
   * - `'fake-deferred'` — mounted AFTER the `dsh-llm-fallbacks` row so the
   *   settings service becomes available to the provider only after its
   *   apply window (the realistic deployment shape the boot-order regression
   *   pins: the provider's settings children — `writeRoles` binding, the
   *   service provide, the preset self-declare — all settle one tick after
   *   apply). Requires `fallbacksModule` (the deferred row models that
   *   arrival).
   * Absent by default — existing compositions are untouched.
   */
  settingsService?: 'fake' | 'fake-deferred'
}

/** A booted app: context, temp root, resolved harness dir, and disposal. */
export interface BootResult {
  ctx: Context
  root: string
  harnessDir: string
  /**
   * The fallbacks row fiber (set
   * when `fallbacksModule` was mounted): the host may dispose it and
   * re-apply the row with a settings-derived config to model the real
   * app's config-stack re-composition (settings write → HMR re-apply).
   */
  fallbacksFiber?: Fiber
  /**
   * The mstar plugin row's own fiber: disposing it (without disposing the app
   * context) models an HMR reload of the plugin against a live host.
   */
  pluginFiber?: Fiber
  /** Dispose the app fiber and remove the temp root. */
  dispose(): Promise<void>
}

/** Minimal valid status.json (engine test fixture `status.empty.json` shape). */
export const VALID_STATUS = {
  version: 1,
  updated_at: '2026-08-08',
  plans: [],
  residual_findings: {},
  metadata: {},
}

/** A schema-valid v2 root status.json (the v2 fixture for the status gate). */
export const VALID_STATUS_V2 = {
  version: 2,
  updated_at: '2026-08-19',
  workflows: [],
}

/** A v2-shaped status.json that fails the v2 schema (`workflows` non-array). */
export const INVALID_STATUS_V2 = {
  version: 2,
  updated_at: '2026-08-19',
  workflows: 'not-an-array',
}

/** A minimal v2 root status.json (version 2 + active `workflows[]` only). */
export function v2Root(workflows: unknown[]): string {
  return JSON.stringify({ version: 2, updated_at: '2026-08-19', workflows })
}

/** One active v2 root `workflows[]` entry (harness-relative `dir`). */
export function v2WorkflowEntry(id: string, type: 'plan' | 'iteration' = 'plan'): Record<string, unknown> {
  return { id, type, started_at: '2026-08-19', dir: `workflows/${id}` }
}

/** A minimal workflow snapshot (schema_version 1) for the given workflow id. */
export function v2Snapshot(id: string, overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schema_version: 1,
    id,
    type: 'plan',
    status: 'running',
    started_at: '2026-08-19',
    updated_at: '2026-08-19',
    plans: [],
    ...overrides,
  })
}

/** A v2 workflow snapshot carrying plan rows (the Task 3 snapshot-read fixture shape). */
export function v2SnapshotWithPlans(id: string, plans: unknown[], overrides: Record<string, unknown> = {}): string {
  return v2Snapshot(id, { plans, ...overrides })
}

/** A minimal v2 root status.json with one ACTIVE workflow entry. */
export function v2RootWithWorkflow(workflowId = 'wf-1'): string {
  return v2Root([v2WorkflowEntry(workflowId)])
}

/** A minimal project register doc (`projects/<id>/residuals.json` — entries keyed by plan id). */
export function v2Register(entries: Record<string, unknown[]>): string {
  return JSON.stringify({ entries })
}

/** One register residual entry (the v1 residual entry verbatim + register provenance). */
export function v2ResidualEntry(id: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    title: 't',
    severity: 'medium',
    source: 'qc',
    scope: 'plan',
    decision: 'defer',
    owner: 'qa',
    target: 'n',
    tracking: null,
    source_plan: 'p1',
    registered_at: '2026-08-19',
    ...overrides,
  }
}

/**
 * Create the ACTIVE execution-store fixture used by host adapters and gates.
 * It writes no status.json or workflow snapshot; plan metadata enters through
 * catalog registration and the workflow is created by the engine producer.
 * @param harnessDir - the resolved `{HARNESS_DIR}`.
 * @param workflowId - the active workflow id (default `wf-1`).
 * @param plans - optional plan rows in the workflow's ACTIVE projection.
 */
const activeExecutionTokens = new Map<string, ExecutionToken>()
const activeExecutionGenerations = new Map<string, { storeId: string; epoch: number }>()

export function selectedGenerationFor(harnessDir: string): { storeId: string; epoch: number } {
  const generation = activeExecutionGenerations.get(realpathSync(harnessDir))
  if (generation === undefined) throw new Error(`No selected execution generation for ${harnessDir}`)
  return generation
}
export async function seedActiveWorkflow(
  harnessDir: string,
  workflowId = 'wf-1',
  plans: unknown[] = [],
  overrides: Record<string, unknown> = {},
  sessionId = `seed-${workflowId}`,
  cwd = dirname(harnessDir),
  selectedWorkflowId: string | null = workflowId,
): Promise<void> {
  // why: Canonicalize the harness root once: Git-reported paths are realpath'd
  // (/var → /private/var on macOS), and the durable session binding records
  // `harnessRoot` — the resolver's `executionBinding.harnessRoot !==
  // harnessDir` guard compares it against the Git-canonicalized root.
  await mkdir(harnessDir, { recursive: true })
  harnessDir = realpathSync(harnessDir)
  // why: `cwd` stays caller-given: the session's binding is keyed by the exact
  // cwd string the carrying session advertises.
  let expected: ExecutionToken | undefined = activeExecutionTokens.get(harnessDir)
  if (expected === undefined) {
    if (!existsSync(join(harnessDir, 'store.db'))) {
      const store = await initializeStore({ harnessDir })
      store.close()
    }
    ensureFixtureRepo(harnessDir)
    try {
      await ensureCollaborationAuthority({ harnessDir })
    } catch (error) {
      const probe = await probeCollaborationAuthority({ harnessDir })
      if (
        error instanceof Error
        && (error as { code?: string }).code === 'collaboration.stale-binding'
        && probe.kind === 'active'
      ) {
        await writeCollaborationBinding({ harnessDir }, probe.authority)
      } else {
        throw error
      }
    }
    const read = await readExecutionState({ harnessDir })
    expected = read.token
    activeExecutionGenerations.set(harnessDir, { storeId: read.storeId, epoch: read.epoch })
  }
  if (activeExecutionTokens.has(`${harnessDir}:${workflowId}`)) {
    throw new Error(`ACTIVE fixture workflow already exists: ${workflowId}`)
  }
  const sourcePlans = plans.length > 0 ? plans : Array.isArray(overrides.plans) ? overrides.plans : []
  const planRows = sourcePlans
    .filter((value): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value))
    .map((row): Record<string, unknown> => ({
      ...row,
      title: typeof row.title === 'string' ? row.title : String(row.id ?? 'plan'),
      file: typeof row.file === 'string' ? row.file : `plans/${String(row.id ?? 'plan')}.md`,
      status: typeof row.status === 'string' ? row.status : 'Todo',
    }))
  const snapshotOverrides = { ...overrides }
  delete snapshotOverrides.plans
  const snapshot = JSON.parse(v2SnapshotWithPlans(workflowId, planRows, snapshotOverrides)) as Record<string, unknown>
  const workflowType = snapshot.type === 'iteration' ? 'iteration' : 'plan'
  const caller = { sessionId, role: 'coordinator', workflowId } satisfies ExecutionCaller
  const context = { harnessDir, caller } satisfies ExecutionContext
  const receipt = await createExecutionWorkflow(
    context,
    {
      entry: v2WorkflowEntry(workflowId, workflowType) as never,
      snapshot: snapshot as never,
      expected,
      operationId: `seed-${workflowId}`,
    },
  ).catch((error: unknown) => {
    if (typeof error === 'object' && error !== null && 'details' in error) {
      const cause = error as { code?: string; message?: string; details: unknown }
      throw new Error(`${cause.code ?? 'execution.create-failed'}: ${cause.message ?? 'createExecutionWorkflow failed'}; details=${JSON.stringify(cause.details)}`)
    }
    throw error
  })
  activeExecutionTokens.set(harnessDir, receipt.token)
  activeExecutionTokens.set(`${harnessDir}:${workflowId}`, receipt.token)
  await mkdir(join(harnessDir, 'workflows', workflowId), { recursive: true })
  const workflow = receipt.data.workflows.find((candidate) => candidate.state.id === workflowId)
  if (workflow === undefined) throw new Error(`ACTIVE fixture workflow was not registered: ${workflowId}`)
  const binding = await bindExecutionSession(context, {
    workflowId,
    expected: workflow.workflowToken,
    operationId: `bind-${workflowId}-${sessionId}`,
  })
  gitInit(cwd)
  updateWorkflowSessionBinding(harnessDir, sessionId, cwd, {
    ...(selectedWorkflowId === null ? {} : { selectedWorkflowId }),
    executionBinding: {
      version: 1,
      harnessRoot: harnessDir,
      session: binding.data,
    },
    excludedBeforeSeq: 0,
  })
}

/** Well-formed JSON that fails the status schema (plans must be an array). */
export const INVALID_STATUS = {
  version: 1,
  updated_at: '2026-08-08',
  plans: 'not-an-array',
  residual_findings: {},
  metadata: {},
}

/**
 * `git init` a fixture workspace (idempotent): the harness root is fixed at
 * `<git main worktree>/.mstar`, so every fixture workspace that carries a
 * harness must be a real Git worktree — without `.git`, engine-side
 * resolution from the workspace answers null.
 */
export function gitInit(root: string): void {
  if (existsSync(join(root, '.git'))) return
  // why: Pin the default branch: CI runners do not configure `init.defaultBranch`,
  // and fixtures record `main` in their row scope.
  execFileSync('git', ['init', '-q', '-b', 'main', root], { stdio: 'ignore' })
}
/* ===========================================================================
 * Execution store fixtures (the authority the host readers consult)
 *
 * These build the REAL store through the engine's own domain verbs — the
 * actual `node:sqlite` database, real migrations, real legacy issue rows —
 * so a spec proves host behaviour against the authority instead of a mock.
 * see docs/specs/architecture/store-authority.md
 * ========================================================================== */

function ensureFixtureRepo(harnessDir: string): void {
  const resolved = realpathSync(harnessDir)
  const root = basename(resolved) === '.mstar' ? dirname(resolved) : resolved
  if (root === realpathSync(tmpdir())) {
    throw new Error(`fixture harness ${harnessDir} resolves to the shared temp root ${root}; pass a repo-scoped root (e.g. <projectRoot>/.mstar), not a bare temp dir`)
  }
  gitInit(root)
  const mstarc = join(root, '.mstarc')
  if (existsSync(mstarc)) return
  const slug = `${basename(dirname(root))}-${basename(root)}`
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+/, '')
  const repoId = `dsh-${slug}`.slice(0, 128)
  writeFileSync(mstarc, `[collaboration]\nmode=local\nrepo_id=${repoId}\n`)
  execFileSync('git', ['add', '.mstarc'], { cwd: root, stdio: 'ignore' })
  execFileSync('git', ['-c', 'user.email=fixture@example.invalid', '-c', 'user.name=fixture', 'commit', '-q', '-m', 'declare fixture collaboration identity'], { cwd: root, stdio: 'ignore' })
}

/** Initialize this checkout's authorities the way `store init` does: the
 * repository's ACTIVE collaboration lane first, then this checkout's execution
 * store (left alone when a fixture already created it). */
export async function seedStore(harnessDir: string): Promise<void> {
  ensureFixtureRepo(harnessDir)
  await ensureCollaborationAuthority({ harnessDir })
  if (!existsSync(join(harnessDir, 'store.db'))) {
    const handle = await initializeStore({ harnessDir })
    handle.close()
  }
}

/** Publish a STAGED-ONLY collaboration lane (built, never activated). */
export async function seedStagedCollaboration(harnessDir: string): Promise<void> {
  ensureFixtureRepo(harnessDir)
  await initializeCollaborationStore(resolveCollaborationLocation({ harnessDir }))
}

/** The collaboration database this harness resolves to (fixture corruption target). */
export function collaborationDbPathAt(harnessDir: string): string {
  return resolveCollaborationLocation({ harnessDir }).dbPath
}

/**
 * Capture ONE open issue through the engine's authorized capture verb and,
 * when `planId` is given, link it to that plan (the provenance the findings
 * cleanup gate reads). `actor` is the capture seat the contract reserves.
 * @returns the DB-allocated issue id (`I-000001`).
 */
export async function seedOpenIssue(
  harnessDir: string,
  options: { title: string; severity: CaptureInput['severity']; planId?: string; projectId?: string; operationId: string },
): Promise<string> {
  const input: CaptureInput = {
    projectId: options.projectId ?? '_default',
    title: options.title,
    kind: 'bug',
    severity: options.severity,
    impact: `${options.title} (fixture)`,
    acceptance: `${options.title} is verified fixed (fixture)`,
    sourceIdentity: `fixture/${options.operationId}`,
    rootCauseKey: `fixture/${options.operationId}`,
    acceptanceKey: `fixture/${options.operationId}`,
    occurrenceKey: `fixture/${options.operationId}`,
    sourceKind: 'spec',
    location: 'tests/harness.ts',
    observedBehavior: options.title,
    evidence: [`fixture:${options.operationId}`],
    discoveredAt: '2026-09-18T00:00:00Z',
  }
  const receipt = await captureIssue({ harnessDir }, input, {
    operationId: options.operationId,
    actor: 'project-manager',
  })
  if (options.planId !== undefined) {
    // The provenance row is seeded directly, exactly as the scoped writer
    // would leave it: the `linkIssue` verb re-verifies a live engine-issued
    // session envelope (issue contract §4), which a fixture cannot mint. The
    // read gate this helper feeds is what the plan-link fixture is for.
    const planId = options.planId
    const issueId = receipt.issueId
    await withCollaborationWrite({ harnessDir }, ({ db }) => {
      db.prepare("insert into provenance(issue_id, kind, target, source_hash) values (?, 'plan', ?, ?)").run(
        issueId,
        planId,
        `fixture:${planId}`,
      )
    })
  }
  return receipt.issueId
}

/** Write one knowledge document under the discovered knowledge root. */
export async function seedKnowledgeDoc(
  harnessDir: string,
  options: { relativePath: string; title: string },
): Promise<void> {
  const root = resolveKnowledgeDir(harnessDir, { create: false })
  const path = join(root, options.relativePath)
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `---\ntitle: ${options.title}\ndocument_kind: knowledge\n---\n\n# ${options.title}\n`)
}

/**
 * Seed files under the harness dir (the gate reads the on-disk document at
 * intent time, so seeding may happen any time before the intent dispatch).
 * @param harnessDir - the app's resolved `{HARNESS_DIR}`.
 * @param files - relative path → content map (intermediate dirs are created).
 */
export async function seedHarness(harnessDir: string, files: Record<string, string>): Promise<void> {
  for (const [rel, content] of Object.entries(files)) {
    const path = join(harnessDir, rel)
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, content)
  }
}

/**
 * Boot a REAL-composition app: mount the seam rows directly with
 * `ctx.plugin` in the dsh app's row order, applying the mstar plugin Config
 * through the shipping schemastery validation. No `@cordisjs/plugin-loader`:
 * the bundle depends only on `@deepseek-ai/cordis`.
 * @param options - config override and root placement.
 * @returns the booted app handle.
 */
export async function bootApp(options: BootOptions = {}): Promise<BootResult> {
  const root = options.root ?? await mkdtemp(join(tmpdir(), 'dsh-mstar-boot-'))
  if (resolve(root) === resolve(tmpdir()) || (existsSync(root) && realpathSync(root) === realpathSync(tmpdir()))) {
    throw new Error(`bootApp root resolves to the shared temp root ${root}; pass a repo-scoped root, not a bare temp dir`)
  }
  const harnessDir = join(root, '.mstar')
  await mkdir(harnessDir, { recursive: true })
  const mstarc = join(root, '.mstarc')
  if (!existsSync(mstarc)) {
    writeFileSync(mstarc, `[config]\n\n[collaboration]\nmode=local\nrepo_id=${fixtureRepoId(root)}\n`)
    // note: Identity is committable fixture state: a clean control root
    // (worktree.main.tracked-changes) requires it committed after gitInit.
    // The repository ignores its control harness (`/.mstar/`), and a dispatch
    // gates the checkout its session runs in — so the fixture ignores it too.
    // see docs/knowledge/architecture-patterns/assignment-file-carrier.md
    const gitignore = join(root, '.gitignore')
    if (!existsSync(gitignore)) writeFileSync(gitignore, '.mstar/\n')
    gitInit(root)
    execFileSync('git', ['add', '.mstarc', '.gitignore'], { cwd: root, stdio: 'ignore' })
    execFileSync('git', ['-c', 'user.email=fixture@example.invalid', '-c', 'user.name=fixture', 'commit', '-q', '-m', 'declare fixture collaboration identity'], { cwd: root, stdio: 'ignore' })
  }
  // why: Canonical spelling: the resolver answers the Git-reported (realpath'd)
  // root, and the boot config must name the SAME path the D4 resolution and
  // every binding comparison use.
  const bootHarnessDir = realpathSync(harnessDir)
  // why: The fixture is a real Git worktree whose harness is the fixed
  // `<main worktree>/.mstar`: engine-side resolution from this workspace
  // and the plugin's configured harness dir agree by construction (the
  // workflow-ledger target resolver in `workflow-selection.ts` only
  // receives the session workspace).
  gitInit(root)
  // Active workflow state is created through the engine store fixture; the
  // helper creates no legacy status.json or workflow snapshot documents.
  if (options.seedV2 === true) await seedActiveWorkflow(harnessDir)
  // The deferred settings row models the settings arrival AFTER the
  // fallbacks apply window (the declare-vs-binding race) — without a
  // fallbacks row there is no race to model; fail fast instead of booting a
  // composition whose ordering silently means nothing.
  if (options.settingsService === 'fake-deferred' && options.fallbacksModule === undefined) {
    throw new Error('settingsService: "fake-deferred" requires fallbacksModule (the deferred row models the settings arrival after the fallbacks apply window)')
  }
  // The deferred settings row is an INLINE-row-list construct (appended after
  // the fallbacks row above); a fixture cordis.yml REPLACES the inline list,
  // so the deferred row would be silently dropped and the composition would
  // mean nothing — fail fast (same philosophy as the guard above).
  if (options.settingsService === 'fake-deferred' && options.cordisYml !== undefined) {
    throw new Error('settingsService: "fake-deferred" is incompatible with cordisYml (the deferred settings row is an inline-row-list construct; a fixture composition would silently drop it)')
  }

  // The dsh skill registry row mounts first (real dsh app layout): the
  // `@mstar-harness/dsh` plugin mounts skill-filesystem as a child, which injects
  // the `skills` service. The tool/command registry rows mount before the
  // plugin so `ctx.tools` / `ctx.commands` exist when the v2 seams register
  // (the real dsh app always composes them).
  const inlineRows: ReadonlyArray<{ name: string; config?: Record<string, unknown> }> = [
    // The fake loader row mounts FIRST: the mstar plugin's top-level
    // `inject: ['loader']` 
    // requires the service before apply — the real dsh app always boots the
    // profile loader before composing plugin rows.
    { name: '@deepseek-ai/dsh-loader-fake' },
    { name: '@deepseek-ai/dsh-skill' },
    // dsh-system-prompt injects `sessionProjections` since 0.2.3-alpha.4 and
    // the projection registry injects `sessionData` since 0.3.0-rc.1, so the
    // persisted data provider mounts first, then the projection registry (the
    // real dsh app composes both in the base bundle). Without the provider the
    // projection row never activates and `ctx.tools` stays undefined.
    // See docs/knowledge/architecture-patterns/dsh-corridor-upgrade-adaptation-seams.md.
    { name: '@deepseek-ai/dsh-session-data-persisted' },
    { name: '@deepseek-ai/dsh-session-projection' },
    // The real dsh-tools ToolRegistry service injects `systemPrompt`
    // (unlike the removed peer-stub), so the system-prompt row mounts
    // before the tool registry row. `withoutSystemPrompt` models a host
    // composition that omits the service entirely.
    ...(options.withoutSystemPrompt === true ? [] : [{ name: '@deepseek-ai/dsh-system-prompt' }]),
    // The tool registry row mounts before the plugin so `ctx.tools` exists
    // when the v2 seams register their model-facing tools (the real dsh app
    // always composes dsh-tools).
    { name: '@deepseek-ai/dsh-tools' },
    // The native tool registry row: `ToolsService.execute` delegates the whole
    // batch to the mounted root registry (`setRoot`), and the real dsh app
    // composes this row after the registry (without one, every execute throws
    // TOOL_REGISTRY_UNAVAILABLE).
    // See docs/knowledge/architecture-patterns/dsh-corridor-upgrade-adaptation-seams.md.
    { name: '@deepseek-ai/dsh-tool-registry-native' },
    // The command registry row mounts before the plugin so `ctx.commands`
    // exists when the bundled mstar commands register (the real dsh app
    // always composes dsh-commands).
    { name: '@deepseek-ai/dsh-commands' },
    // The fake jobs service row (only when requested): provides `ctx.jobs` for
    // the plugin's deferred lifecycle-event subscription.
    ...(options.jobsService !== undefined ? [{ name: '@deepseek-ai/dsh-jobs-fake' }] : []),
    // The fake agents service row (only when requested): provides `ctx.get('agents')`
    // so the seams that read live agents resolve fake-registered children.
    ...(options.agentsService !== undefined ? [{ name: '@deepseek-ai/dsh-agent-fake' }] : []),
    // The fake subagents service row (only when requested): provides
    // `ctx.subagents` so the role-preset channel tests can register a fake
    // provider and drive starts through the channel. Mounted BEFORE the
    // mstar row (the real dsh app composes the subagent seam before the
    // plugin layers).
    ...(options.subagents !== undefined ? [{ name: '@deepseek-ai/dsh-subagents-fake' }] : []),
    // The fake agent-preset registry row (only when requested): provides
    // `ctx.agentPresets` so a role-matched start can select a preset and the
    // channel can validate its configured ids. Mounted BEFORE the mstar row
    // (the web/headless bundles compose the registry before the plugin
    // layers).
    ...(options.agentPresetsService !== undefined
      ? [{ name: '@deepseek-ai/dsh-agent-presets-fake', config: { declared: [...options.agentPresetsService] } }]
      : []),
    // The fake sessions service row (only when requested): provides
    // `ctx.get('sessions')` so the plugin's `registerWorkflowLedger`
    // consumer registers (workflow run rows + the P-c answer observation e2e).
    ...(options.sessionsService !== undefined ? [{ name: '@deepseek-ai/dsh-session-fake' }] : []),
    // The fake settings service row in the DEFAULT 'fake' variant: mounted
    // BEFORE the plugin layers
    // so the real fallbacks plugin's `ctx.inject(['settings'])` child
    // binds `writeRoles` at its own apply (the real dsh app composes the
    // `dsh-settings-file` row before the plugin layers). The 'fake-deferred'
    // variant mounts AFTER the fallbacks row instead (see below).
    ...(options.settingsService === 'fake' ? [{ name: '@deepseek-ai/dsh-settings-fake' }] : []),
    // The mstar plugin row (carries the boot-time Config below).
    { name: '@mstar-harness/dsh' },
    // The REAL fallbacks layer (only when requested): the real
    // dsh app's profile entry list puts `@mstar-harness/dsh` BEFORE
    // `dsh-llm-fallbacks` (probed on dsh 0.1.0-rc.6), so the seeds inject
    // child arms at mstar apply and fires when the fallbacks service
    // appears — the same sequence the seeds wiring test pins.
    ...(options.fallbacksModule !== undefined ? [{ name: 'dsh-llm-fallbacks' }] : []),
    // The DEFERRED fake settings row (settingsService: 'fake-deferred',
    // boot-order regression only): mounted AFTER the `dsh-llm-fallbacks`
    // row so the settings service becomes available to the provider only
    // after its apply window — the mstar declare fires on the
    // service-provide tick with `writeRoles` still the thrower (the live
    // declare-vs-binding race) and the provider's settings children settle
    // one tick later.
    ...(options.settingsService === 'fake-deferred' ? [{ name: '@deepseek-ai/dsh-settings-fake' }] : []),
  ]
  let rows: ReadonlyArray<{ name: string; config?: Record<string, unknown> }> = inlineRows
  if (options.cordisYml !== undefined) {
    // Full-app fixture composition (e2e-session.spec): the committed rows
    // replace the inline list; the boot-time config block is applied to the
    // trailing mstar row exactly as for the inline list.
    const parsed = parseYaml(await readFile(options.cordisYml, 'utf8'))
    if (!Array.isArray(parsed)) throw new Error(`fixture cordis.yml must be a row list: ${options.cordisYml}`)
    rows = parsed.map((row, index) => {
      if (typeof row !== 'object' || row === null || typeof (row as { name?: unknown }).name !== 'string') {
        throw new Error(`fixture row ${index} must declare a string name: ${options.cordisYml}`)
      }
      return { name: (row as { name: string }).name, config: (row as { config?: Record<string, unknown> }).config }
    })
    // The loader service is app-level in the real dsh app (the profile loader
    // boots the row composition), so it is prepended here for the fixture
    // composition too — the plugin's `inject: ['loader']` must resolve.
    rows = [{ name: '@deepseek-ai/dsh-loader-fake' }, ...rows]
  }

  const config: Record<string, unknown> = {}
  if (options.harnessDir !== null) config.harnessDir = options.harnessDir ?? bootHarnessDir
  if (options.enforcement !== undefined) config.enforcement = options.enforcement
  if (options.dispatchTools !== undefined) config.dispatchTools = options.dispatchTools
  if (options.dispatchBinding !== undefined) config.dispatchBinding = options.dispatchBinding
  if (options.skillRoots !== undefined) config.skillRoots = options.skillRoots
  if (options.bundledSkillDir !== undefined) config.bundledSkillDir = options.bundledSkillDir
  if (options.catalogTtlMs !== undefined) config.catalogTtlMs = options.catalogTtlMs
  if (options.roleMap !== undefined) config.roleMap = options.roleMap
  if (options.rolePresets !== undefined) config.rolePresets = options.rolePresets
  if (options.roleGate !== undefined) config.roleGate = options.roleGate
  if (options.workflowGate !== undefined) config.workflowGate = options.workflowGate
  if (options.workflowNames !== undefined) config.workflowNames = options.workflowNames

  const ctx = new Context()
  ctx.baseUrl = pathToFileURL(root).href + '/'
  // The entry-config seam: the fake settings service applies path ops to the
  // fallbacks row's LIVE volatile config ref on `mutate` (the real
  // SettingsForms writes the entry config through the config editor). The
  // resolver is installed BEFORE the rows activate and captures the fallbacks
  // fiber synchronously — the seeds writes fire inside the
  // fallbacks/settings activation window, before the row loop's awaits
  // settle. Reset per boot (tests boot sequentially and dispose in afterEach).
  const fallbacksFiberBox: { fiber?: unknown } = {}
  FakeSettingsRegistry.entryResolver =
    options.settingsService !== undefined
      ? () => (fallbacksFiberBox.fiber as { effectiveConfig?: unknown } | undefined)?.effectiveConfig
      : undefined
  // Module seams, keyed by row name. The seam packages export their plugin
  // function as `default` (CJS-style); the mstar plugin is named-only.
  const modules = new Map<string, unknown>([
    // `pluginModule` overrides the src default with an installed-artifact
    // module .
    ['@mstar-harness/dsh', options.pluginModule ?? plugin],
    // The REAL fallbacks row module (plan  Task 1;
    // only mounted when the option is set, see the row list above). The
    // seam unwrap handles the named-export plugin shape (`name`/`apply`/
    // `provide` namespace — same path as the mstar dist).
    ...(options.fallbacksModule !== undefined
      ? [['dsh-llm-fallbacks', options.fallbacksModule] as const]
      : []),
    // The `ctx.skills` registry seam — the REAL package, installed from the
    // npm registry; the host app provides it at runtime via peerDependencies.
    ['@deepseek-ai/dsh-skill', await import('@deepseek-ai/dsh-skill')],
    // The `ctx.sessionData` provider the projection registry injects since
    // 0.3.0-rc.1 — the REAL package (npm registry). Without it the projection
    // row never activates, so `ctx.systemPrompt` and `ctx.tools` stay absent.
    // See docs/knowledge/architecture-patterns/dsh-corridor-upgrade-adaptation-seams.md.
    ['@deepseek-ai/dsh-session-data-persisted', await import('@deepseek-ai/dsh-session-data-persisted')],
    // The `ctx.sessionProjections` registry seam the real dsh-system-prompt
    // injects since 0.2.3-alpha.4 — the REAL package (npm registry).
    // See docs/knowledge/architecture-patterns/dsh-corridor-upgrade-adaptation-seams.md.
    ['@deepseek-ai/dsh-session-projection', await import('@deepseek-ai/dsh-session-projection')],
    // The `ctx.systemPrompt` service seam the real dsh-tools ToolRegistry
    // injects — the REAL package (npm registry), optionally with the
    // mstar-registration failure injected (`systemPromptFailure`).
    ['@deepseek-ai/dsh-system-prompt', options.systemPromptFailure === undefined
      ? await import('@deepseek-ai/dsh-system-prompt')
      : failingSystemPromptModule((await import('@deepseek-ai/dsh-system-prompt')).default, options.systemPromptFailure)],
    // The `ctx.tools` registry seam — the REAL package (npm registry) whose
    // default export provides the ToolRegistry service (the host app provides
    // it at runtime via peerDependencies).
    ['@deepseek-ai/dsh-tools', await import('@deepseek-ai/dsh-tools')],
    // The registry row: `apply` calls `ctx.tools.setRoot(new
    // NativeToolRegistry())`, the only thing that makes `execute` runnable.
    // See docs/knowledge/architecture-patterns/dsh-corridor-upgrade-adaptation-seams.md.
    ['@deepseek-ai/dsh-tool-registry-native', await import('@deepseek-ai/dsh-tool-registry-native')],
    // The fake `subagents` service (only mounted when `subagents: 'fake'` is
    // set, see the row list) — a `{ default }` module so the seam unwrap
    // resolves the class.
    ...(options.subagents !== undefined
      ? [['@deepseek-ai/dsh-subagents-fake', { default: FakeSubagentService }] as const]
      : []),
    // The `ctx.commands` registry seam — the REAL package (npm registry) whose
    // named exports provide the CommandRuntime (the host app provides it at
    // runtime via peerDependencies).
    ['@deepseek-ai/dsh-commands', await import('@deepseek-ai/dsh-commands')],
    // The fake `loader` service  a `{ default }` module so the seam unwrap resolves the class.
    ['@deepseek-ai/dsh-loader-fake', { default: FakeLoaderRegistry }],
    // The fake `jobs` service  // a `{ default }` module so the seam unwrap resolves the class.
    ...(options.jobsService !== undefined
      ? [['@deepseek-ai/dsh-jobs-fake', { default: FakeJobRegistry }] as const]
      : []),
    // The fake `agents` service  a `{ default }` module so the seam unwrap resolves the class.
    ...(options.agentsService !== undefined
      ? [['@deepseek-ai/dsh-agent-fake', { default: FakeAgentRegistry }] as const]
      : []),
    // The fake `sessions` service  // a `{ default }` module so the seam unwrap resolves the class.
    ...(options.sessionsService !== undefined
      ? [['@deepseek-ai/dsh-session-fake', { default: FakeSessionsRegistry }] as const]
      : []),
    // The fake `agentPresets` registry (only mounted when
    // `agentPresetsService` is set, see the row list): a `{ default }` module
    // so the seam unwrap resolves the class.
    ...(options.agentPresetsService !== undefined
      ? [['@deepseek-ai/dsh-agent-presets-fake', { default: FakeAgentPresetRegistry }] as const]
      : []),
    // The fake `settings` service  // a `{ default }` module so the seam unwrap resolves the class.
    ...(options.settingsService !== undefined
      ? [['@deepseek-ai/dsh-settings-fake', { default: FakeSettingsRegistry }] as const]
      : []),
  ])
  let fallbacksFiber: Fiber | undefined
  let pluginFiber: Fiber | undefined
  for (const row of rows) {
    const mod = modules.get(row.name)
    if (mod === undefined) throw new Error(`unexpected boot row: ${row.name}`)
    const mountable = (mod as { default?: unknown }).default ?? mod
    // `ctx.plugin` validates a plain config object against the plugin's
    // schemastery `Config` (the same validation the loader applied to rows).
    // The fiber handle is captured SYNCHRONOUSLY (the plugin call returns the
    // wrapped fiber; the await only settles activation) — the entry-config
    // resolver above reads it from inside the activation window.
    const pending = ctx.plugin(mountable as Parameters<Context['plugin']>[0], row.name === '@mstar-harness/dsh' && Object.keys(config).length > 0 ? config : undefined)
    if (row.name === 'dsh-llm-fallbacks') fallbacksFiberBox.fiber = pending
    const fiber = await pending
    // The fallbacks row handle  the
    // e2e disposes it to model the host config-stack re-composition.
    if (row.name === 'dsh-llm-fallbacks') fallbacksFiber = fiber
    // The mstar row handle: a spec may dispose THIS row (and re-apply it) to
    // model an HMR plugin reload while the host composition — the typert
    // registry included — stays live.
    if (row.name === '@mstar-harness/dsh') pluginFiber = fiber
  }
  return {
    ctx,
    root,
    harnessDir: bootHarnessDir,
    fallbacksFiber,
    pluginFiber,
    async dispose() {
      await ctx.fiber.dispose()
      await rm(root, { recursive: true, force: true })
    },
  }
}

/* ------------------------ single tool call through the executor ------------------------ */

/** Distinguishes the default call ids of concurrent single-call batches. */
let singleCallSeq = 0

/**
 * Execute exactly one tool call through the mounted native executor and return
 * its settled `ToolExecutionResult`. The registry API is batch-shaped, so every
 * one-call spec site funnels through here instead of re-wrapping a batch.
 */
export async function executeToolCall(
  ctx: BootResult['ctx'],
  call: {
    name: string
    arguments: Record<string, unknown>
    callId?: ToolCallId
    agent?: Agent
    signal?: AbortSignal
  },
): Promise<ToolExecutionResult> {
  const batch = await ctx.tools.execute({
    calls: [{
      type: 'tool-call',
      id: call.callId ?? (`single-call-${++singleCallSeq}` as ToolCallId),
      name: call.name,
      arguments: JSON.stringify(call.arguments),
    }],
    signal: call.signal ?? new AbortController().signal,
    ...(call.agent === undefined ? {} : { agent: call.agent }),
  })
  if (batch.results.length !== 1) throw new Error(`single-call batch settled ${batch.results.length} results`)
  return batch.results[0]!.result
}

/**
 * Canonical value of one `mstar_*_validate` / `mstar_sdd_*` / seam tool
 * result. The dsh-tools seam types the successful `value` as lossless
 * `JsonValue` (includes `null` + primitives), so specs must narrow it to the
 * object contract the tools actually return before property access.
 */
export interface ToolResultValue {
  ok: boolean
  violations: Array<{ code: string; severity?: string; message?: string }>
  secrets?: Array<{ type: string }>
  level?: string
  level_missing?: string[]
  entry?: ToolResultValue
  exit?: ToolResultValue
  sdd_dir?: string
  brief_file?: string
  [key: string]: unknown
}

/** Narrow one successful tool result to its canonical value (throws on failure). */
export function valueOf(result: ToolExecutionResult): ToolResultValue {
  if (result.isError) throw new Error(`tool call failed: ${result.error?.message ?? 'unknown error'}`)
  return result.value as ToolResultValue
}

/* ------------------------ durable execution-binding root seam ------------------------ */

/** The durable medium behind the seam's store contract — one fake table for one medium. */
export function rootTableOf(medium: Map<string, string>): ExecutionBindingRootStore {
  return {
    get: (key) => medium.get(key),
    put: async (key, value) => { medium.set(key, value) },
    delete: async (key) => {
      const had = medium.has(key)
      medium.delete(key)
      return had
    },
  }
}

/** Every seam a suite installs, disposed in cleanup (an installed seam is process-global). */
export const seamDisposers: Array<() => void> = []

/**
 * The restart shape: drop the in-process receipts, KEEP the medium, install a
 * fresh seam over it. `previous` is the seam the dying process held (omitted
 * for the first install).
 */
export function restartSeam(medium: Map<string, string>, previous?: () => void): () => void {
  previous?.()
  resetExecutionBindingRootsForTests()
  const uninstall = installExecutionBindingRootStore(rootTableOf(medium))
  seamDisposers.push(uninstall)
  return uninstall
}

/* ------------------------ environment gates (CI vs local runs) ------------------------ */

/**
 * The one CI interpretation every environment-dependent test gate shares. Bun's
 * `test.if(cond)` then reports the gated cases as skips locally and executes them
 * unchanged in CI.
 *
 * `GITHUB_ACTIONS` is CI on its own: a child process that unsets `CI` still runs
 * on a runner, and reading only `CI` would silently demote the gated cases to
 * skips there. Nonempty-string semantics stay as they were — the literal
 * `"false"` is a set variable, not an unset one.
 */
export function isCiEnvironment(): boolean {
  return (process.env.CI ?? '') !== '' || (process.env.GITHUB_ACTIONS ?? '') !== ''
}

/**
 * Re-exported for the specs; the definition lives in the import-free leaf module
 * so the CI report gate can read it without loading this harness.
 */
export { LOCAL_SKILL_MOUNT_SKIP_REASON } from './skip-reasons.ts'

/**
 * Pin the process to a CLEAN fixture repo for the whole file: the dispatch
 * gate's control-root cleanliness check reads the Git main worktree of
 * `process.cwd()`, and this repository itself is the ambient checkout the
 * suite runs in (its own committable state is irrelevant to these specs).
 * The fixture repo is committed (`git status` clean), so the gate answers
 * "clean" and only the spec's own violations remain.
 */
export function useCleanControlRoot(): void {
  let dir: string | undefined
  let prev: string | undefined
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'dsh-clean-control-'))
    gitInit(dir)
    mkdirSync(join(dir, '.mstar'), { recursive: true })
    writeFileSync(join(dir, '.mstar', '.gitkeep'), '')
    for (const args of [
      ['config', 'user.email', 'fixture@example.invalid'],
      ['config', 'user.name', 'fixture'],
      ['add', '.mstar'],
    ]) execFileSync('git', args, { cwd: dir, stdio: 'ignore' })
    execFileSync('git', ['-c', 'commit.gpgsign=false', 'commit', '-qm', 'init'], { cwd: dir, stdio: 'ignore' })
    prev = process.cwd()
    process.chdir(dir)
  })
  afterAll(async () => {
    if (prev !== undefined) process.chdir(prev)
    if (dir !== undefined) await rm(dir, { recursive: true, force: true })
  })
}

/**
 * Pin the process into a committed, harness-LESS Git repo for the whole
 * file: specs that assert the inert/identity behaviour when no harness
 * resolves must not accidentally resolve THIS repository's harness (the
 * fixed root is the Git main worktree's `.mstar`, and the suite runs inside
 * a checkout of it).
 */
export function usePlainCwd(): void {
  let dir: string | undefined
  let prev: string | undefined
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'dsh-plain-cwd-'))
    gitInit(dir)
    writeFileSync(join(dir, '.gitkeep'), '')
    for (const args of [
      ['config', 'user.email', 'fixture@example.invalid'],
      ['config', 'user.name', 'fixture'],
      ['add', '.gitkeep'],
    ]) execFileSync('git', args, { cwd: dir, stdio: 'ignore' })
    execFileSync('git', ['-c', 'commit.gpgsign=false', 'commit', '-qm', 'init'], { cwd: dir, stdio: 'ignore' })
    prev = process.cwd()
    process.chdir(dir)
  })
  afterAll(async () => {
    if (prev !== undefined) process.chdir(prev)
    if (dir !== undefined) await rm(dir, { recursive: true, force: true })
  })
}
