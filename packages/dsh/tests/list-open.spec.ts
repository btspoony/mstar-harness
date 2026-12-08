/**
 * Every list opens its own record type (plan dsh-panel-unification, final round).
 *
 * The lists' `onOpen` props were already on the shared screens; this suite pins
 * that the shell's `onOpen` wiring reaches the two Runtime browsers and that an
 * open record replaces the list body.
 *
 * Both lists are BROWSERS of the Runtime destination (`packages/cli/web/route.ts`):
 * they are reached through `browser`, never as a primary destination.
 */

import { describe, expect, it } from 'bun:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { WorkflowDTO } from '@mstar-harness/engine/application'
import { PanelShell, destinationReadParams } from '../src/client/panel/panel-shell.tsx'
import type { PanelSnapshot } from '../src/panel/panel-snapshot.ts'

const projection = { generation: 1, freshness: 'current', builtAt: null, checkedAt: '', diagnostics: [] }
const envelope = (data: unknown) => ({ kind: 'ok' as const, envelope: { data, projection } })

const SNAPSHOT = {
  enforcement: { hard: false, source: 'compass' },
  knowledge: null,
  selection: null,
  iteration: { state: 'not-applicable', reason: 'standalone' },
} as unknown as PanelSnapshot

const WORKFLOW = {
  id: 'wf-open',
  type: 'plan',
  status: 'running',
  phase: null,
  branch: { base: 'main', source: 's', target: 'main' },
  plans: [],
}

function render(browser: 'workflows' | 'iterations', detail: unknown): string {
  return renderToStaticMarkup(createElement(PanelShell, {
    snapshot: SNAPSHOT,
    workflow: { state: 'read', data: WORKFLOW as never },
    destination: 'runtime',
    browser,
    locale: 'en',
    navLabel: 'Morning Star Workflow',
    onSelect: () => {},
    select: null,
    body: envelope(browser === 'workflows'
      ? { items: [], total: 0 }
      : { items: [], total: 0, attribution: 'absent' }) as never,
    detail,
    onOpen: () => {},
    onBack: () => {},
  } as never))
}

describe('list → detail — the remaining lists open their record', () => {
  it('the workflow detail opens over the workflows list', () => {
    const open = render('workflows', {
      view: 'workflow-detail',
      id: 'wf-1',
      state: envelope({
        id: 'wf-1', type: 'plan', status: 'running', phase: null,
        branch: { base: 'main', source: 's', target: 'main' },
        startedAt: null, updatedAt: null, plans: [], document: null, badges: [],
      } satisfies Partial<WorkflowDTO>),
    })
    expect(open).toContain('data-ms-screen="workflow-detail"')
    expect(open).not.toContain('data-ms-screen="workflows"')
  })

  it('the iteration detail opens over the iterations list', () => {
    const open = render('iterations', {
      view: 'iteration-detail',
      id: 'iter-1',
      state: envelope({ iterationId: 'iter-1', document: null, compass: null, workflow: null, executionLifecycle: 'active', plans: [], gateStep: 2, badges: [] }),
    })
    expect(open).toContain('data-ms-screen="iteration-detail"')
    expect(open).not.toContain('data-ms-screen="iterations"')
  })
})

describe('the Iterations destination never caps silently', () => {
  const projection = { generation: 1, freshness: 'current', builtAt: null, checkedAt: '', diagnostics: [] }
  const envelope = (data: unknown) => ({ kind: 'ok' as const, envelope: { data, projection } })

  function renderIterations(items: number, total: number): string {
    const one = { iterationId: 'iter-1', document: null, compass: null, workflow: null, executionLifecycle: 'active', plans: [], gateStep: 2, badges: [] }
    return renderToStaticMarkup(createElement(PanelShell, {
      snapshot: SNAPSHOT,
      workflow: { state: 'read', data: WORKFLOW as never },
      destination: 'runtime',
      browser: 'iterations',
      locale: 'en',
      navLabel: 'Morning Star Workflow',
      onSelect: () => {},
      select: null,
      body: envelope({ items: Array.from({ length: items }, (_, index) => ({ ...one, iterationId: `iter-${index + 1}` })), total, attribution: 'absent' }) as never,
    } as never))
  }

  it('discloses its own page cap from the store total', () => {
    // A page of 50 out of 120: the reader shows a count, never a silent cap.
    const markup = renderIterations(50, 120)
    expect(markup).toContain('data-ms-truncated="120"')
    expect(markup).toContain('Showing 50 of 120')
  })

  it('says nothing when the whole store fits one page', () => {
    const markup = renderIterations(3, 3)
    expect(markup).not.toContain('data-ms-truncated')
  })

  it('the destination read carries an explicit limit', () => {
    expect(destinationReadParams('runtime', 'iterations')).toEqual({ limit: '200' })
    // see packages/engine/src/application/store-read.ts - the workflows read carries no
    // limit of its own, so the engine's default page applies; the `Workflows` screen
    // discloses the truncation from the store total (the sibling below), which is what
    // keeps that default honest.
    expect(destinationReadParams('runtime', 'workflows')).toEqual({})
  })
})

describe('the Workflows browser discloses the page the engine default caps it at', () => {
  // see packages/dsh/src/client/panel/panel-shell.tsx - the Workflows destination sends
  // no `limit`, so the engine answers one default page; the shared screen states the
  // truncation from the store's own `total`, and this pins that disclosure instead of
  // a silent cap.
  const projection = { generation: 1, freshness: 'current', builtAt: null, checkedAt: '', diagnostics: [] }
  const envelope = (data: unknown) => ({ kind: 'ok' as const, envelope: { data, projection } })
  const row = {
    id: 'wf-1',
    type: 'plan',
    status: 'running',
    phase: null,
    branch: { base: 'main', source: 's', target: 'main' },
    startedAt: null,
    updatedAt: null,
    plans: [],
    document: null,
    badges: [],
  }

  function renderWorkflows(items: number, total: number): string {
    return renderToStaticMarkup(createElement(PanelShell, {
      snapshot: SNAPSHOT,
      workflow: { state: 'read', data: WORKFLOW as never },
      destination: 'runtime',
      browser: 'workflows',
      locale: 'en',
      navLabel: 'Morning Star Workflow',
      onSelect: () => {},
      select: null,
      body: envelope({ items: Array.from({ length: items }, (_, index) => ({ ...row, id: `wf-${index + 1}` })), total }) as never,
    } as never))
  }

  it('states the truncation in the reader, from the store total', () => {
    const markup = renderWorkflows(50, 120)
    expect(markup).toContain('data-ms-truncated="120"')
    expect(markup).toContain('Showing 50 of 120')
  })

  it('says nothing when the whole store fits one page', () => {
    const markup = renderWorkflows(3, 3)
    expect(markup).toContain('data-ms-screen="workflows"')
    expect(markup).not.toContain('data-ms-truncated')
  })
})
