/**
 * Wire-address parity spec for the sidebar's channels: the host registers ONE
 * endpoint descriptor per method and the browser half calls the same address.
 *
 * Covered: the literals live in exactly one module, each descriptor's endpoint
 * path is composed from them, and the client calls exactly that path on exactly
 * that channel (asserted through the real `connection.rpc.call` arguments, not
 * against a re-declared constant).
 *
 * see packages/dsh/src/engine-status-wire.ts
 */
import { describe, expect, it } from 'bun:test'
import {
  ENGINE_STATUS_CHANNEL,
  SELECT_WORKFLOW_ENDPOINT,
  VIEW_MOUNT_ENDPOINT,
} from '../src/engine-status-wire.ts'
import { mstarEngineStatusContribution } from '../src/engine-status-endpoint.ts'
import { requestViewMount } from '../src/client/panel/view-mount-client.ts'
import { gatewayOk, stubGateway } from './gateway-stub.ts'

/** Every endpoint path the package's one host contribution declares. */
function contributedEndpoints(): string[] {
  return mstarEngineStatusContribution().invocations.map((invocation) => `${invocation.namespace}/${invocation.method}`)
}

describe('panel wire addresses — one declaration, both halves', () => {
  it('the host contribution serves the picker write and the sidebar view mount', () => {
    expect(contributedEndpoints()).toEqual([SELECT_WORKFLOW_ENDPOINT, VIEW_MOUNT_ENDPOINT])
  })

  it('the sidebar client calls the shared viewMount literal on the host /api channel', async () => {
    const gateway = stubGateway(gatewayOk({ status: 'ready', url: 'http://127.0.0.1:1234/?token=t' }))
    const answer = await requestViewMount(gateway.connection, {
      sessionId: 's-wire',
      cwd: '/proj',
      origin: 'http://127.0.0.1:3000',
      theme: 'dark',
      lang: 'zh',
    })
    expect(answer).toEqual({ status: 'ready', url: 'http://127.0.0.1:1234/?token=t' })
    expect(gateway.calls).toHaveLength(1)
    expect(gateway.calls[0]!.channel).toBe(ENGINE_STATUS_CHANNEL)
    expect(gateway.calls[0]!.endpoint).toBe(VIEW_MOUNT_ENDPOINT)
    expect(gateway.calls[0]!.payload).toEqual({
      args: { sessionId: 's-wire', cwd: '/proj', origin: 'http://127.0.0.1:3000', theme: 'dark', lang: 'zh' },
    })
  })
})
