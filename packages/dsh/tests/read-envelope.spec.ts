/**
 * The collaboration observation this panel reads from the envelope, and the
 * answers it derives: the Overview downgrade, the list refusal, the issue
 * detail refusal, and the absent Issues trend.
 *
 * A `null` gap means "not disclosed", never "healthy".
 */

import { describe, expect, it } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { IssueFlow, OverviewDTO, ReadEnvelope } from '@mstar-harness/engine/application'
import {
  collaborationGap,
  issueFlowSeriesOf,
  overviewPayload,
  refusalState,
  requiredCollaborationRefusal,
} from '../src/client/panel/read-envelope.ts'
import { PanelShell } from '../src/client/panel/panel-shell.tsx'
import { parseDashboardViewRead } from '../src/client/panel/panel-snapshot-client.ts'
import type { MstarDashboardViewState } from '../src/client/panel/use-mstar-dashboard-view.ts'

const PARTIAL_CODE = 'test.partial-catalog'
const UNAVAILABLE_CODE = 'test.unreachable-authority'
const SCOPE = { kind: 'catalog', key: 'catalog' }

type ObservationArm = 'complete' | 'partial' | 'unavailable' | 'null' | 'absent'

const OBSERVATIONS = {
  complete: { completeness: 'complete', scope: SCOPE, asOf: '2026-01-01T00:00:00.000Z', authority: { source: 'local' }, revision: 3 },
  partial: { completeness: 'partial', scope: SCOPE, asOf: '2026-01-01T00:00:00.000Z', authority: { source: 'local' }, revision: 3, code: PARTIAL_CODE },
  unavailable: { completeness: 'unavailable', scope: SCOPE, asOf: null, authority: null, code: UNAVAILABLE_CODE },
  null: null,
} as const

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

function overviewDTO(): OverviewDTO {
  return {
    residuals: { state: 'read', data: { open: 2, bySeverity: { critical: 0, high: 1, medium: 1, low: 0, nit: 0 } } },
    milestones: { state: 'read', data: { milestones: [], issues: [], unassignedIssues: 0 } },
    issueFlow: { state: 'read', data: FLOW },
  }
}

describe('collaborationGap — named gap or not disclosed', () => {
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

describe('an envelope with no collaboration member is not disclosed', () => {
  it('keeps the absent arm distinct from null', () => {
    const envelope = envelopeOf({}, 'absent')
    expect('collaboration' in envelope).toBe(false)
    expect(collaborationGap(envelope)).toBeNull()
    expect(requiredCollaborationRefusal(envelope)).toBeNull()
  })

  it('keeps the member absent through parseDashboardViewRead', () => {
    const read = parseDashboardViewRead({ ok: true, value: { kind: 'ok', envelope: { data: {}, projection: PROJECTION } } })
    if (read.kind !== 'ok') throw new Error(`expected a settled read, got ${read.kind}`)
    expect('collaboration' in read.envelope).toBe(false)
    expect(collaborationGap(read.envelope)).toBeNull()
    expect(requiredCollaborationRefusal(read.envelope)).toBeNull()
  })
})

describe('requiredCollaborationRefusal — names cause', () => {
  it('states the completeness and store code', () => {
    const sentence = requiredCollaborationRefusal(envelopeOf({}, 'partial'))
    expect(sentence).toContain('partial')
    expect(sentence).toContain(PARTIAL_CODE)
  })

  it('answers null when there is nothing to disclose', () => {
    expect(requiredCollaborationRefusal(envelopeOf({}, 'complete'))).toBeNull()
  })
})

describe('refusalState — turns a gapped read into a refusal', () => {
  it('turns a readable payload into a refusal while preserving the sentence', () => {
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

describe('overviewPayload — degrades collaboration members together', () => {
  it('marks every readable collaboration member unavailable under one gap', () => {
    const payload = overviewPayload(envelopeOf(overviewDTO(), 'partial'))
    for (const member of [payload.residuals, payload.milestones, payload.issueFlow]) {
      expect(member.state).toBe('unavailable')
    }
    const reason = (payload.issueFlow as { reason: string }).reason
    expect(reason).toContain('partial')
    expect(reason).toContain(PARTIAL_CODE)
  })

  it('leaves a member that already answered its own arm alone', () => {
    const payload = overviewPayload(envelopeOf(
      { ...overviewDTO(), milestones: { state: 'unavailable' as const, reason: 'milestone read failed' } },
      'partial',
    ))
    expect(payload.milestones).toEqual({ state: 'unavailable', reason: 'milestone read failed' })
    expect(payload.residuals.state).toBe('unavailable')
  })

  it('hands a complete or undisclosed observation back untouched', () => {
    for (const arm of ['complete', 'absent', 'null'] as const) {
      const envelope = envelopeOf(overviewDTO(), arm)
      expect(overviewPayload(envelope)).toBe(envelope.data)
    }
  })
})

describe('issueFlowSeriesOf — trend requires a disclosed observation', () => {
  it('draws the series of a complete read with a real history', () => {
    const series = issueFlowSeriesOf(readOf(envelopeOf(FLOW, 'complete')))
    expect(series?.points).toHaveLength(2)
    expect(series?.recordedOpen).toBe(FLOW.currentOpen)
  })

  it('answers null under a gap, under a short history, and when no read settled', () => {
    expect(issueFlowSeriesOf(readOf(envelopeOf(FLOW, 'partial')))).toBeNull()
    expect(issueFlowSeriesOf(readOf(envelopeOf({ ...FLOW, buckets: FLOW.buckets.slice(0, 1) }, 'complete')))).toBeNull()
    expect(issueFlowSeriesOf({ kind: 'waiting' })).toBeNull()
  })
})

describe('collaboration reads fail closed', () => {
  const refusal = requiredCollaborationRefusal(envelopeOf({}, 'partial')) as string

  function shell(options: {
    destination: 'issues' | 'milestones'
    body?: MstarDashboardViewState
    detail?: { view: 'issue-detail'; id: string; state: MstarDashboardViewState } | null
  }): string {
    return renderToStaticMarkup(createElement(PanelShell, {
      destination: options.destination,
      locale: 'en',
      navLabel: 'Morning Star Workflow',
      onSelect: () => {},
      ...(options.body === undefined ? {} : { body: options.body }),
      ...(options.detail === undefined ? {} : { detail: options.detail }),
      onOpen: () => {},
      onBack: () => {},
    } as never))
  }

  it('the Issues list states the refusal instead of an empty list', () => {
    const markup = shell({
      destination: 'issues',
      body: readOf(envelopeOf({ items: [], total: 0 }, 'partial')),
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

  it('the milestones board states the refusal instead of an empty board', () => {
    const markup = shell({
      destination: 'milestones',
      body: readOf(envelopeOf({ milestones: [], issues: [], unassignedIssues: 0 }, 'partial')),
    })
    expect(markup).toContain(refusal)
    expect(markup).not.toContain('data-ms-screen="milestones"')
  })
})
