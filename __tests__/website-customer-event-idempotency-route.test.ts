// API-42, API-43: the mounted event routes write through one atomic, customer-scoped
// database function and a retry with the same key recovers a failed attempt.
import { createHash } from 'node:crypto'
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({
  ledger: [] as Row[],
  rpcCalls: [] as Array<{ name: string; args: Row }>,
  rpcFailures: 0,
  committedKeys: new Set<string>(),
  customerId: '',
  fanout: [] as string[],
}))

const TENANT = '0000000a-0000-4000-8000-000000000000'
const CLIENT = '0000000c-0000-4000-8000-000000000000'
const CUSTOMER_1 = '000000a1-0000-4000-8000-000000000000'
const CUSTOMER_2 = '000000a2-0000-4000-8000-000000000000'
const DOMAIN_EVENT = '000000d1-0000-4000-8000-000000000000'
const CUSTOMER_EVENT = '000000e1-0000-4000-8000-000000000000'

function ledgerQuery() {
  const filters: Array<(row: Row) => boolean> = []
  let mode: 'select' | 'insert' | 'update' | 'delete' = 'select'
  let pending: Row | null = null
  let patch: Row = {}
  let error: Row | null = null
  const unique = ['company_id', 'api_client_id', 'customer_id', 'route', 'idempotency_key']
  const q: Record<string, unknown> = {
    select: () => q,
    eq: (field: string, value: unknown) => { filters.push(row => row[field] === value); return q },
    is: (field: string, value: unknown) => { filters.push(row => (row[field] ?? null) === value); return q },
    insert: (value: Row) => {
      mode = 'insert'
      if (io.ledger.some(row => unique.every(field => row[field] === value[field]))) error = { code: '23505' }
      else { pending = { id: `ledger-${io.ledger.length + 1}`, ...value }; io.ledger.push(pending) }
      return q
    },
    update: (value: Row) => { mode = 'update'; patch = value; return q },
    delete: () => { mode = 'delete'; return q },
    maybeSingle: async () => {
      if (error) return { data: null, error }
      if (mode === 'insert') return { data: pending, error: null }
      const matched = io.ledger.filter(row => filters.every(filter => filter(row)))
      if (mode === 'update') matched.forEach(row => Object.assign(row, patch))
      if (mode === 'delete') io.ledger = io.ledger.filter(row => !matched.includes(row))
      return { data: matched[0] ?? null, error: null }
    },
    then: (resolve: (value: unknown) => unknown) => (q.maybeSingle as () => Promise<unknown>)().then(resolve),
  }
  return q
}

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      if (table !== 'customer_portal_write_idempotency') throw new Error(`Unexpected direct table write/read: ${table}`)
      return ledgerQuery()
    },
    rpc: async (name: string, args: Row) => {
      io.rpcCalls.push({ name, args })
      if (io.rpcFailures > 0) {
        io.rpcFailures -= 1
        return { data: null, error: { code: '08006', message: 'synthetic outbox write failure' } }
      }
      const durableKey = String((args.p_command as Row).idempotency_key)
      const replayed = io.committedKeys.has(durableKey)
      io.committedKeys.add(durableKey)
      return { data: { customer_event_id: CUSTOMER_EVENT, domain_event_id: DOMAIN_EVENT, replayed }, error: null }
    },
  },
}))
vi.mock('@/lib/events/domainEvents', () => ({
  attemptWebhookFanoutFastPath: async (eventId: string) => { io.fanout.push(eventId) },
  emitDomainEvent: async () => { throw new Error('separate domain event write is not allowed') },
  listDomainEventsForCompany: async () => [],
}))
vi.mock('@/lib/audit/actionLogger', () => ({ logUsageEvent: vi.fn(async () => ({ ok: true })) }))
vi.mock('@/lib/integrations/apiAuth', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/integrations/apiAuth')>(),
  requireIntegrationApiAccess: async () => ({
    ok: true, client: { id: CLIENT, company_id: TENANT, scopes: ['website_events.write'] }, context: { companyId: TENANT }, rateLimit: null,
  }),
  logIntegrationApiRequest: async () => undefined,
  currentIntegrationApiResponseContext: () => null,
}))
vi.mock('@/lib/customer-portal/customerResolver', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/customer-portal/customerResolver')>(),
  resolvePortalCustomer: async () => ({
    ok: true, binding: 'portal_account',
    customer: { id: null, company_id: TENANT, customer_id: io.customerId, external_customer_id: 'synthetic-external', customer_number: 'A-1', email: null, auth_user_id: null, customer_portal_user_id: null, match_strength: 'strong', match_method: 'test', provider: 'test' },
  }),
}))

const { logUsageEvent } = await import('@/lib/audit/actionLogger')
const { POST } = await import('@/app/api/v1/events/route')

const KEY = 'synthetic-event-key-0001-abcdefgh'
function send() {
  return POST(new NextRequest('https://app.gridex.se/api/v1/events', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': KEY },
    body: JSON.stringify({
      event_type: 'customer.synthetic_review', event_reference: 'synthetic-ref', occurred_at: '2026-11-01T08:00:00Z',
      customer: { external_customer_id: 'synthetic-external' }, subject: { type: 'customer' }, data: {},
    }),
  }))
}
const sha = (parts: string[]) => createHash('sha256').update(parts.join('|')).digest('hex')

beforeEach(() => {
  io.ledger = []
  io.rpcCalls = []
  io.rpcFailures = 0
  io.committedKeys = new Set()
  io.customerId = CUSTOMER_1
  io.fanout = []
  vi.mocked(logUsageEvent).mockClear()
})

describe('website customer event idempotency', () => {
  it('writes through one atomic call with a customer-scoped key and its legacy key', async () => {
    const response = await send()

    expect(response.status).toBe(200)
    expect(io.rpcCalls).toEqual([{ name: 'gridex_record_website_customer_event_v1', args: { p_command: expect.objectContaining({
      company_id: TENANT, api_client_id: CLIENT, customer_id: CUSTOMER_1,
      idempotency_key: sha([TENANT, CLIENT, CUSTOMER_1, '/api/v1/events', KEY]),
      legacy_idempotency_key: sha([TENANT, CLIENT, '/api/v1/events', KEY]),
      occurred_at: '2026-11-01T08:00:00Z',
    }) } }])
    expect(io.fanout).toEqual([DOMAIN_EVENT])
  })

  it('gives two customers of one company distinct durable keys for the same client key', async () => {
    await send()
    io.customerId = CUSTOMER_2
    await send()

    const keys = io.rpcCalls.map(call => (call.args.p_command as Row).idempotency_key)
    expect(new Set(keys).size).toBe(2)
  })

  it('recovers with the same key after a failed atomic write without a duplicate usage event', async () => {
    io.rpcFailures = 1
    const failed = await send()
    expect(failed.status).toBe(500)

    const recovered = await send()
    const replay = await send()

    expect(recovered.status).toBe(200)
    expect((await recovered.json()).data.event_resource_reference).toEqual(expect.any(String))
    expect(replay.status).toBe(200)
    expect(io.rpcCalls).toHaveLength(2)
    expect(vi.mocked(logUsageEvent)).toHaveBeenCalledTimes(1)
  })
})
