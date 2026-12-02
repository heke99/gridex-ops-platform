// finding: K23
// Kund-API:t för utflytt använder den delade regeln (en aktiv anmälan per bolag,
// kund och anläggning) via gridex_submit_customer_move_out_v2 och svarar med en
// stabil 409 move_out_already_active när en annan anmälan redan är aktiv.
import { createClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>

const fixture = vi.hoisted(() => ({
  ledger: null as Row | null,
  rpcPaths: [] as string[],
  commands: [] as Row[],
  rpcError: null as Row | null,
  log: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', async (original) => ({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  currentIntegrationApiResponseContext: () => null,
  logIntegrationApiRequest: fixture.log,
}))
vi.mock('@/lib/customer-portal/externalApi', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/externalApi')>(),
  requireCustomerPortalApiContext: async () => ({
    ok: true, client: { id: 'client', company_id: 'company' }, identity: { customer_id: 'customer' }, startedAt: Date.now(),
  }),
}))

const completion = {
  completion_reference: 'moveout_020202020202020202020202',
  customer_reference: 'customer_020202020202020202020202',
  facility_reference: 'facility_020202020202020202020202',
  contract_reference: null,
  requested_move_out_date: '2027-02-28',
  submitted_at: '2026-12-02T09:00:00.000Z',
  status: 'submitted',
}

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: createClient('https://database.synthetic.example', 'synthetic-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input))
        const method = init?.method ?? 'GET'
        const body = init?.body ? JSON.parse(String(init.body)) as Row : null
        if (url.pathname.startsWith('/rest/v1/rpc/')) {
          fixture.rpcPaths.push(url.pathname)
          fixture.commands.push(body?.p_command as Row)
          if (fixture.rpcError) return Response.json(fixture.rpcError, { status: 409 })
          return Response.json({ ...completion, replayed: false })
        }
        expect(url.pathname).toBe('/rest/v1/customer_portal_write_idempotency')
        if (method === 'POST') {
          fixture.ledger = { ...body, id: 'synthetic-ledger' }
          return Response.json(fixture.ledger, { status: 201 })
        }
        if (method === 'PATCH') {
          fixture.ledger = { ...fixture.ledger, ...body }
          return Response.json({ id: 'synthetic-ledger' })
        }
        return Response.json([])
      },
    },
  }),
}))

import { POST } from '@/app/api/v1/customer/move-out/route'

const submit = () => POST(new NextRequest('https://app.synthetic.example/api/v1/customer/move-out', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'idempotency-key': 'synthetic-single-active-key' },
  body: JSON.stringify({ facility_reference: completion.facility_reference, requested_move_out_date: completion.requested_move_out_date }),
}))

beforeEach(() => {
  fixture.ledger = null
  fixture.rpcPaths = []
  fixture.commands = []
  fixture.rpcError = null
  fixture.log.mockClear()
})

describe('Customer move-out: one active submission per supply point', () => {
  it('submits through the shared single-active database command, bound to the verified tenant and customer', async () => {
    const response = await submit()
    expect(response.status).toBe(201)
    expect(fixture.rpcPaths).toEqual(['/rest/v1/rpc/gridex_submit_customer_move_out_v2'])
    expect(fixture.commands[0]).toMatchObject({
      company_id: 'company', customer_id: 'customer', api_client_id: 'client',
      idempotency_key: 'synthetic-single-active-key', facility_reference: completion.facility_reference,
    })
  })

  it('returns a stable 409 move_out_already_active when another move-out is active', async () => {
    fixture.rpcError = { code: '23505', message: 'move_out_already_active', details: null, hint: null }
    const response = await submit()
    expect(response.status).toBe(409)
    const body = await response.json()
    expect(body).toMatchObject({ error: { code: 'move_out_already_active' } })
    expect(JSON.stringify(body)).not.toContain('23505')
    expect(fixture.log).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 409, errorCode: 'move_out_already_active' }))
    expect(fixture.ledger).toMatchObject({ status: 'failed' })
  })

  it('documents the code in the public error registry and in both current OpenAPI contracts', () => {
    const registry = JSON.parse(readFileSync('lib/integrations/public-api-error-registry.json', 'utf8'))
    expect(registry.move_out_already_active).toMatchObject({
      http_status: 409, retryable: false, security_sensitive: false, routes: ['/api/v1/customer/move-out'],
    })
    for (const file of ['docs/openapi/customer-portal-v1.json', 'docs/openapi/website-integration-v1.json']) {
      expect(JSON.parse(readFileSync(file, 'utf8'))['x-error-codes']).toContain('move_out_already_active')
    }
    const spec = JSON.parse(readFileSync('docs/openapi/customer-portal-v1.json', 'utf8'))
    expect(spec.paths['/api/v1/customer/move-out'].post.responses['409'].description).toContain('move_out_already_active')
  })
})
