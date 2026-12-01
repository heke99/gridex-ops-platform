// API-65: a notification read batch is identified by its reference set, not
// by the order in which the client happened to list the references.
import { createClient } from '@supabase/supabase-js'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { publicReference } from '@/lib/integrations/publicReferences'

type Row = Record<string, unknown>

const fixture = vi.hoisted(() => ({
  ledger: null as Row | null,
  marks: [] as Row[],
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', async (original) => ({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  currentIntegrationApiResponseContext: () => null,
  logIntegrationApiRequest: vi.fn(),
}))
vi.mock('@/lib/customer-portal/externalApi', async (original) => ({
  ...await original<typeof import('@/lib/customer-portal/externalApi')>(),
  requireCustomerPortalApiContext: async () => ({
    ok: true, client: { id: 'client', company_id: 'company' }, identity: { customer_id: 'customer' }, startedAt: Date.now(),
  }),
}))

const ledgerScope = ['company_id', 'api_client_id', 'customer_id', 'route', 'idempotency_key']
const readAt = '2026-11-20T08:00:00.000Z'

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: createClient('https://database.synthetic.example', 'synthetic-key', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input))
        const method = init?.method ?? 'GET'
        const body = init?.body ? JSON.parse(String(init.body)) as Row : null
        if (url.pathname === '/rest/v1/rpc/gridex_resolve_customer_notification_references_v1') {
          const references = body?.p_references as string[]
          return Response.json(references.map((reference) => ({ id: `id-${reference}`, notification_reference: reference })))
        }
        if (url.pathname === '/rest/v1/rpc/gridex_mark_customer_notifications_read_v1') {
          fixture.marks.push(body as Row)
          const receipt = { status: 200, body: { data: { updated_count: (body?.p_references as string[]).length, notification_references: body?.p_references, read_at: readAt } } }
          fixture.ledger = { ...fixture.ledger, status: 'completed', response_status: 200, response_body: receipt.body }
          return Response.json(receipt)
        }
        expect(url.pathname).toBe('/rest/v1/customer_portal_write_idempotency')
        if (method === 'POST') {
          if (fixture.ledger && ledgerScope.every((column) => fixture.ledger?.[column] === body?.[column])) {
            return Response.json({ code: '23505', message: 'Synthetic existing claim' }, { status: 409 })
          }
          fixture.ledger = { ...body, id: 'ledger' }
          return Response.json(fixture.ledger, { status: 201 })
        }
        if (method === 'PATCH') {
          fixture.ledger = { ...fixture.ledger, ...body }
          return Response.json({ id: 'ledger', ...fixture.ledger })
        }
        const row = fixture.ledger
        return Response.json(row && ledgerScope.every((column) => url.searchParams.get(column) === `eq.${row[column]}`) ? [row] : [])
      },
    },
  }),
}))

import { POST } from '@/app/api/v1/customer/notifications/read/route'

const first = publicReference('notification', 'company', 'synthetic-first') as string
const second = publicReference('notification', 'company', 'synthetic-second') as string
const third = publicReference('notification', 'company', 'synthetic-third') as string

const markRead = (references: string[]) => POST(new NextRequest('https://app.synthetic.example/api/v1/customer/notifications/read', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'idempotency-key': 'synthetic-read-batch' },
  body: JSON.stringify({ notification_references: references }),
}))

// The hash the previous handler stored: canonical JSON of the deduplicated input order.
const legacyHash = (references: string[]) => createHash('sha256')
  .update(`{"notification_references":[${references.map((reference) => JSON.stringify(reference)).join(',')}]}`)
  .digest('hex')

beforeEach(() => {
  fixture.ledger = null
  fixture.marks = []
})

describe('notification read batches as reference sets (API-65)', () => {
  // API-178 (published request contract) rejects duplicate references before
  // any write; a reordered set without duplicates is the equivalent retry.
  it('replays the first receipt when the same set is resent in another order', async () => {
    expect((await markRead([first, second])).status).toBe(200)
    const retry = await markRead([second, first])
    expect(retry.status).toBe(200)
    expect((await retry.json()).data.notification_references).toEqual([first, second])
    expect(fixture.marks).toHaveLength(1)
  })

  it('still rejects a different set under the same key', async () => {
    expect((await markRead([first, second])).status).toBe(200)
    const changed = await markRead([first, third])
    expect(changed.status).toBe(409)
    expect(await changed.json()).toMatchObject({ error: { code: 'idempotency_conflict' } })
    expect(fixture.marks).toHaveLength(1)
  })

  it('replays a receipt stored under the previous order-sensitive hash in any order', async () => {
    fixture.ledger = {
      id: 'ledger', company_id: 'company', api_client_id: 'client', customer_id: 'customer',
      route: '/api/v1/customer/notifications/read', idempotency_key: 'synthetic-read-batch',
      request_hash: legacyHash([second, first]), status: 'completed', response_status: 200,
      response_body: { data: { updated_count: 2, notification_references: [second, first], read_at: readAt } },
    }
    for (const order of [[second, first], [first, second]]) {
      const replay = await markRead(order)
      expect(replay.status).toBe(200)
      expect((await replay.json()).data.notification_references).toEqual([second, first])
    }
    expect(fixture.marks).toHaveLength(0)
  })

  it('does not let a reordered request take over an older failed attempt it cannot prove equal', async () => {
    fixture.ledger = {
      id: 'ledger', company_id: 'company', api_client_id: 'client', customer_id: 'customer',
      route: '/api/v1/customer/notifications/read', idempotency_key: 'synthetic-read-batch',
      request_hash: legacyHash([second, first]), status: 'failed', response_status: null, response_body: null,
    }
    const reordered = await markRead([first, second])
    expect(reordered.status).toBe(409)
    expect(fixture.marks).toHaveLength(0)
    expect((await markRead([second, first])).status).toBe(200)
    expect(fixture.marks).toHaveLength(1)
  })
})
