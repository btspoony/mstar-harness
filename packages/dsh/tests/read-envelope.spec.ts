/**
 * The collaboration observation this panel reads from the envelope, and the four
 * answers it derives: the Overview downgrade, the list refusal, the Workflows
 * catalog disclosure and the absent Issues trend.
 *
 * The rule has TWO HOMES. The CLI host owns the same decisions
 * (`packages/cli/web/read-envelope.ts`), and this panel's client bundle cannot
 * import that module, so the panel keeps a copy. This suite pins the copy's
 * behaviour AND locks it to the CLI's on the same envelopes, so the two copies
 * cannot answer one observation differently without a red test.
 *
 * A `null` gap means "not disclosed", never "healthy" — every arm below keeps
 * that distinction.
 */

import { describe, expect, it } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { IssueFlow, OverviewDTO, ReadEnvelope } from '@mstar-harness/engine/application'
import { en as uiEn } from '@mstar-harness/ui'
import {
  collaborationGap,
  issueFlowSeriesOf,
  overviewPayload,
  refusalState,
  requiredCollaborationRefusal,
} from '../src/client/panel/read-envelope.ts'
import { overviewMemberOf, PanelShell } from '../src/client/panel/panel-shell.tsx'
import { parseDashboardViewRead } from '../src/client/panel/panel-snapshot-client.ts'
import type { MstarDashboardViewState } from '../src/client/panel/use-mstar-dashboard-view.ts'
import {
  collaborationGap as cliCollaborationGap,
  requiredCollaborationRefusal as cliRequiredCollaborationRefusal,
} from '../../cli/web/read-envelope.ts'

/** see packages/dsh/src/client/panel/read-envelope.ts - the gap carries the store's own `code`, so these two are synthetic and no assertion depends on a real catalog entry. */
const PARTIAL_CODE = 'test.partial-catalog'
const UNAVAILABLE_CODE = 'test.unreachable-authority'

const SCOPE = { kind: 'catalog', key: 'catalog' }

/**
 * The observation arms one envelope can carry.
 *
 * `absent` is an ARM, never a value: that envelope has no `collaboration` member at
 * all (see `observationOf`), which is the shape a transport predating the member
 * delivers - see packages/dsh/src/client/panel/panel-snapshot-client.ts.
 */
type ObservationArm = 'complete' | 'partial' | 'unavailable' | 'null' | 'absent'

const ARMS: readonly ObservationArm[] = ['complete', 'partial', 'unavailable', 'null', 'absent']

/** see packages/dsh/src/client/panel/read-envelope.ts - the disclosed shapes; `absent` has no entry because it has no member. */
const OBSERVATIONS = {
  complete: { completeness: 'complete', scope: SCOPE, asOf: '2026-01-01T00:00:00.000Z', authority: { source: 'local' }, revision: 3 },
  partial: { completeness: 'partial', scope: SCOPE, asOf: '2026-01-01T00:00:00.000Z', authority: { source: 'local' }, revision: 3, code: PARTIAL_CODE },
  unavailable: { completeness: 'unavailable', scope: SCOPE, asOf: null, authority: null, code: UNAVAILABLE_CODE },
  /** see packages/dsh/src/client/panel/read-envelope.ts - an explicit `null` member is the engine's "no observation" shape. */
  null: null,
} as const

/**
 * see packages/dsh/src/client/panel/read-envelope.ts - the `undefined` arm.
 * One envelope's observation: the arm's member, or NO KEY for `absent`.
 * A defaulted parameter cannot express that arm - passing `undefined` applies the
 * default and answers the `null` arm instead.
 */
function observationOf(arm: ObservationArm): { collaboration: unknown } | Record<string, never> {
  return arm === 'absent' ? {} : { collaboration: OBSERVATIONS[arm] }
}

const PROJECTION = { generation: 1, freshness: 'current', builtAt: null, checkedAt: '', diagnostics: [] }

function envelopeOf<T>(data: T, arm: ObservationArm = 'null'): ReadEnvelope<T> {
  return { data, projection: PROJECTION, storeRevision: 1, execution: null, ...observationOf(arm) } as unknown as ReadEnvelope<T>
}

const readOf = (envelope: ReadEnvelope<unknown>): MstarDashboardViewState => ({ kind: 'ok', envelope })

const FLOW: IssueFlow = {
  buckets: [
    { date: '2026-01-01', capturedCumulative: 2, retiredCumulative: 0, openDifference: 2, origin: 'store' },
    { date: '2026-01-02', capturedCumulative: 3, retiredCumulative: 1, openDifference: 1, origin: 'store' },
  ],
  unknownCaptureDates: 0,
  unknownClosureDates: 0,
  currentOpen: 3,
  incompleteHistory: false,
}

/** see packages/dsh/src/client/panel/read-envelope.ts - `overviewPayload` rewrites exactly these four members when a gap is disclosed. */
function overviewDTO(): OverviewDTO {
  return {
    projectId: 'p-1',
    projects: { state: 'read', data: { items: [], total: 0 } },
    residuals: { state: 'read', data: { open: 2, bySeverity: { critical: 0, high: 1, medium: 1, low: 0, nit: 0 } } },
    milestones: { state: 'read', data: { projectId: 'p-1', milestones: [], issues: [], unassignedIssues: 0 } },
    issueFlow: { state: 'read', data: FLOW },
  }
}

describe('collaborationGap - the named gap, or "not disclosed"', () => {
  it('reports the named gap of a partial or unavailable observation', () => {
    expect(collaborationGap(envelopeOf({}, 'partial'))).toEqual({ completeness: 'partial', code: PARTIAL_CODE })
    expect(collaborationGap(envelopeOf({}, 'unavailable'))).toEqual({
      completeness: 'unavailable',
      code: UNAVAILABLE_CODE,
    })
  })

  it('answers null for a complete observation and for the two undisclosed shapes', () => {
    for (const arm of ['complete', 'absent', 'null'] as const) {
      expect({ arm, gap: collaborationGap(envelopeOf({}, arm)) }).toEqual({ arm, gap: null })
    }
  })
})

describe('an envelope with NO collaboration member is "not disclosed"', () => {
  it('the absent arm really lacks the member, so it is not the null arm renamed', () => {
    const envelope = envelopeOf({}, 'absent')
    // see packages/dsh/src/client/panel/read-envelope.ts - without this the two arms
    // below would test one branch twice: a defaulted parameter turns an explicit
    // `undefined` into `null`, which is the defect this arm exists to prevent.
    expect('collaboration' in envelope).toBe(false)
    expect(collaborationGap(envelope)).toBeNull()
    expect(requiredCollaborationRefusal(envelope)).toBeNull()
  })

  it('keeps the member absent through the transport that delivers it', () => {
    // see packages/dsh/src/client/panel/panel-snapshot-client.ts - parseDashboardViewRead
    // passes an engine envelope through on `'data' in envelope` alone, so a pre-split
    // engine answer reaches the panel with no observation at all. What makes this
    // able to fail: dropping `collaborationGap`'s `undefined` arm (or answering an
    // absent member as `unavailable`) turns every collaboration destination into a
    // refusal on such an envelope, and the drift lock's `absent` arm goes red too.
    const read = parseDashboardViewRead({ ok: true, value: { kind: 'ok', envelope: { data: {}, projection: PROJECTION } } })
    if (read.kind !== 'ok') throw new Error(`expected a settled read, got ${read.kind}`)
    expect('collaboration' in read.envelope).toBe(false)
    expect(collaborationGap(read.envelope)).toBeNull()
    expect(requiredCollaborationRefusal(read.envelope)).toBeNull()
  })
})

describe('the panel copy answers exactly as the CLI host does', () => {
  // see packages/cli/web/read-envelope.ts - both implementations are asked the same
  // question on the same envelope. A divergence in either (the sentence, the
  // completeness arms, the "not disclosed" rule) fails here instead of reaching one
  // host's reader.
  for (const arm of ARMS) {
    it(`${arm}: same gap and same refusal sentence as packages/cli/web/read-envelope.ts`, () => {
      const envelope = envelopeOf({}, arm)
      expect(collaborationGap(envelope)).toEqual(cliCollaborationGap(envelope))
      expect(requiredCollaborationRefusal(envelope)).toBe(cliRequiredCollaborationRefusal(envelope))
    })
  }
})

describe('requiredCollaborationRefusal - the sentence names the cause', () => {
  it('states the completeness the authority answered AND the store code', () => {
    const sentence = requiredCollaborationRefusal(envelopeOf({}, 'partial'))
    expect(sentence).toContain('partial')
    expect(sentence).toContain(PARTIAL_CODE)
  })

  it('answers null when there is nothing to disclose', () => {
    expect(requiredCollaborationRefusal(envelopeOf({}, 'complete'))).toBeNull()
  })
})

describe('refusalState - a settled read with a gap is a refusal', () => {
  it('turns a readable payload into the refusal it is, keeping the sentence', () => {
    const refused = refusalState(readOf(envelopeOf({}, 'partial')))
    expect(refused.kind).toBe('unavailable')
    if (refused.kind !== 'unavailable') return
    expect(refused.reason).toBe(requiredCollaborationRefusal(envelopeOf({}, 'partial')) as string)
  })

  it('passes a complete read and a non-answer through unchanged', () => {
    const complete = readOf(envelopeOf({}, 'complete'))
    expect(refusalState(complete)).toBe(complete)
    const waiting: MstarDashboardViewState = { kind: 'waiting' }
    expect(refusalState(waiting)).toBe(waiting)
  })
})

describe('overviewPayload - the collaboration members degrade together', () => {
  it('marks every readable collaboration member unavailable under one gap', () => {
    const payload = overviewPayload(envelopeOf(overviewDTO(), 'partial'))
    for (const member of [payload.projects, payload.residuals, payload.milestones, payload.issueFlow]) {
      expect(member.state).toBe('unavailable')
    }
    const reason = (payload.issueFlow as { reason: string }).reason
    expect(reason).toContain('partial')
    expect(reason).toContain(PARTIAL_CODE)
  })

  it('leaves a member that already answered its own arm alone', () => {
    // see packages/dsh/src/client/panel/read-envelope.ts - `overviewPayload` degrades
    // only a member the collaboration gap could withhold; a `not-applicable` milestone
    // member is the store's answer about its subject, not such a row.
    const payload = overviewPayload(envelopeOf(
      { ...overviewDTO(), milestones: { state: 'not-applicable' as const, reason: 'no project resolved' } },
      'partial',
    ))
    expect(payload.milestones).toEqual({ state: 'not-applicable', reason: 'no project resolved' })
    expect(payload.projects.state).toBe('unavailable')
  })

  it('hands a complete or undisclosed observation back untouched', () => {
    for (const arm of ['complete', 'absent', 'null'] as const) {
      const envelope = envelopeOf(overviewDTO(), arm)
      expect(overviewPayload(envelope)).toBe(envelope.data)
    }
  })
})

describe('issueFlowSeriesOf - the trend stands behind a disclosed observation only', () => {
  it('draws the series of a complete read with a real history', () => {
    const series = issueFlowSeriesOf(readOf(envelopeOf(FLOW, 'complete')))
    expect(series?.points).toHaveLength(2)
    expect(series?.recordedOpen).toBe(FLOW.currentOpen)
  })

  it('answers null under a gap, under a short history and when no read settled', () => {
    expect(issueFlowSeriesOf(readOf(envelopeOf(FLOW, 'partial')))).toBeNull()
    expect(issueFlowSeriesOf(readOf(envelopeOf({ ...FLOW, buckets: FLOW.buckets.slice(0, 1) }, 'complete')))).toBeNull()
    expect(issueFlowSeriesOf({ kind: 'waiting' })).toBeNull()
  })
})

describe('overviewMemberOf - Focus takes the downgraded payload', () => {
  it('degrades the project panels under the same gap the Overview destination uses', () => {
    const { member, phase } = overviewMemberOf(readOf(envelopeOf(overviewDTO(), 'partial')))
    expect(phase).toBe('loaded')
    if (member.state !== 'read') throw new Error(`expected a read member, got ${member.state}`)
    expect(member.data.projects.state).toBe('unavailable')
    expect(member.data.residuals.state).toBe('unavailable')
    expect(member.data.milestones.state).toBe('unavailable')
    expect(member.data.issueFlow.state).toBe('unavailable')
  })

  it('keeps a complete observation readable', () => {
    const { member } = overviewMemberOf(readOf(envelopeOf(overviewDTO(), 'complete')))
    if (member.state !== 'read') throw new Error(`expected a read member, got ${member.state}`)
    expect(member.data.projects.state).toBe('read')
    expect(member.data.residuals.state).toBe('read')
    expect(member.data.issueFlow.state).toBe('read')
  })
})

const SNAPSHOT = {
  enforcement: { hard: false, source: 'compass' },
  knowledge: null,
  selection: null,
  iteration: { state: 'not-applicable', reason: 'standalone' },
}

const WORKFLOW = { id: 'wf-1', type: 'plan', status: 'running', phase: null, branch: { base: 'main', source: 's', target: 'main' }, plans: [] }

const WORKFLOW_RECORD = {
  id: 'wf-1', type: 'plan', status: 'running', phase: null,
  branch: { base: 'main', source: 's', target: 'main' },
  startedAt: null, updatedAt: null, plans: [], document: null, badges: [],
}

const ITERATION_RECORD = {
  iterationId: 'iter-1', document: null, compass: null, workflow: null,
  executionLifecycle: 'active', plans: [], gateStep: 2, badges: [],
}

function shell(options: {
  destination: 'runtime' | 'issues'
  browser?: 'workflows' | 'iterations' | null
  body?: MstarDashboardViewState
  detail?: { view: string; id: string; state: MstarDashboardViewState } | null
}): string {
  return renderToStaticMarkup(createElement(PanelShell, {
    snapshot: SNAPSHOT,
    workflow: { state: 'read', data: WORKFLOW },
    destination: options.destination,
    browser: options.browser ?? null,
    locale: 'en',
    navLabel: 'Morning Star Workflow',
    onSelect: () => {},
    onBrowse: () => {},
    select: null,
    ...(options.body === undefined ? {} : { body: options.body }),
    ...(options.detail === undefined ? {} : { detail: options.detail }),
    onOpen: () => {},
    onBack: () => {},
  } as never))
}

describe('the Workflows browser discloses the catalog gap instead of refusing', () => {
  it('keeps the rows and states the same notice the CLI host shows', () => {
    const markup = shell({
      destination: 'runtime',
      browser: 'workflows',
      body: readOf(envelopeOf({ items: [], total: 0 }, 'partial')),
      detail: null,
    })
    // see packages/dsh/src/client/panel/destinations.tsx - the Workflows browser
    // discloses an optional gap and keeps its rows; only a refusal loses them.
    expect(markup).toContain('data-ms-screen="workflows"')
    expect(markup).toContain(uiEn.state.unavailable.body)
    expect(markup).toContain(PARTIAL_CODE)
  })

  it('carries the same notice onto the record a row opens', () => {
    const markup = shell({
      destination: 'runtime',
      browser: 'workflows',
      body: readOf(envelopeOf({ items: [], total: 0 }, 'complete')),
      detail: { view: 'workflow-detail', id: 'wf-1', state: readOf(envelopeOf(WORKFLOW_RECORD, 'partial')) },
    })
    expect(markup).toContain('data-ms-screen="workflow-detail"')
    expect(markup).toContain(uiEn.state.unavailable.body)
    expect(markup).toContain(PARTIAL_CODE)
  })

  it('says nothing above the rows when the observation is complete', () => {
    const list = shell({
      destination: 'runtime',
      browser: 'workflows',
      body: readOf(envelopeOf({ items: [], total: 0 }, 'complete')),
      detail: null,
    })
    expect(list).toContain('data-ms-screen="workflows"')
    expect(list).not.toContain(PARTIAL_CODE)
    expect(list).not.toContain(uiEn.state.unavailable.body)
  })
})

describe('the reads whose rows require collaboration fail closed', () => {
  const refusal = requiredCollaborationRefusal(envelopeOf({}, 'partial')) as string

  it('the Issues list states the refusal instead of an empty list', () => {
    const markup = shell({
      destination: 'issues',
      body: readOf(envelopeOf({ items: [], total: 0, projectCount: 0 }, 'partial')),
    })
    expect(markup).toContain(refusal)
    expect(markup).not.toContain('data-ms-screen="issues"')
  })

  it('the issue detail is a refusal, never a record or an absence', () => {
    const markup = shell({
      destination: 'issues',
      detail: { view: 'issue-detail', id: 'I-1', state: readOf(envelopeOf({ id: 'I-1' }, 'partial')) },
    })
    expect(markup).toContain(refusal)
    expect(markup).not.toContain('data-ms-screen="issue-detail"')
    expect(markup).not.toContain('data-ms-absence')
  })

  it('the iteration detail is a refusal, never a record', () => {
    const markup = shell({
      destination: 'runtime',
      browser: 'iterations',
      detail: { view: 'iteration-detail', id: 'iter-1', state: readOf(envelopeOf(ITERATION_RECORD, 'partial')) },
    })
    expect(markup).toContain(refusal)
    expect(markup).not.toContain('data-ms-screen="iteration-detail"')
  })

  it('the same iteration detail renders as a record on a complete observation', () => {
    const markup = shell({
      destination: 'runtime',
      browser: 'iterations',
      detail: { view: 'iteration-detail', id: 'iter-1', state: readOf(envelopeOf(ITERATION_RECORD, 'complete')) },
    })
    expect(markup).toContain('data-ms-screen="iteration-detail"')
    expect(markup).not.toContain(refusal)
  })
})
