// finding: OPS-1811-29
// OPS-1811-29: emitDomainEvent publishes the event and its webhook fan-out job through
// one atomic database function instead of two separate table writes.
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Call = { table: string; op: string; value?: unknown }
const io = vi.hoisted(() => ({
  calls: [] as Call[],
  rpcCalls: [] as Array<{ name: string; args: unknown }>,
  rpcResult: { data: null, error: null } as { data: unknown; error: unknown },
}))

vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  rpc: async (name: string, args: unknown) => { io.rpcCalls.push({ name, args }); return io.rpcResult },
  from(table: string) {
    const query = {
      select: () => { io.calls.push({ table, op: 'select' }); return query },
      insert: (value: unknown) => { io.calls.push({ table, op: 'insert', value }); return query },
      update: (value: unknown) => { io.calls.push({ table, op: 'update', value }); return query },
      eq: () => query, in: () => query, lt: () => query, lte: () => query, order: () => query, limit: () => query,
      contains: () => query, maybeSingle: () => query, single: () => query,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(resolve),
    }
    return query
  },
} }))
vi.mock('@/lib/integrations/webhooks', () => ({ enqueueWebhookDeliveriesForEventDetailed: vi.fn() }))

import { emitDomainEvent } from '@/lib/events/domainEvents'

const event = { id: 'event-1', company_id: 'company-1', event_type: 'customer.updated', aggregate_type: 'customer',
  aggregate_id: 'customer-1', subject_customer_id: 'customer-1', actor_user_id: null, source: 'application',
  event_version: 1, idempotency_key: 'key-1', payload: { a: 1 }, occurred_at: '2026-12-02T00:00:00Z', created_at: '2026-12-02T00:00:00Z' }
const input = { companyId: 'company-1', eventType: 'customer.updated', aggregateType: 'customer', aggregateId: 'customer-1',
  subjectCustomerId: 'customer-1', payload: { a: 1 }, idempotencyKey: 'key-1' }

beforeEach(() => {
  io.calls = []
  io.rpcCalls = []
  io.rpcResult = { data: { event, replayed: false }, error: null }
})

describe('emitDomainEvent atomic publication (OPS-1811-29)', () => {
  it('writes event and fan-out job through one database function and never inserts them separately', async () => {
    await expect(emitDomainEvent(input)).resolves.toEqual(event)

    expect(io.rpcCalls).toEqual([{ name: 'gridex_publish_domain_event_v1', args: { p_event: {
      company_id: 'company-1', event_type: 'customer.updated', aggregate_type: 'customer', aggregate_id: 'customer-1',
      subject_customer_id: 'customer-1', actor_user_id: null, source: 'application', payload: { a: 1 }, idempotency_key: 'key-1',
    } } }])
    expect(io.calls.filter(call => call.op === 'insert')).toEqual([])
    // The fast path then processes only the durable job of this event.
    expect(io.calls.some(call => call.table === 'event_outbox' && call.op === 'select')).toBe(true)
  })

  it('returns the reused event of the same company on replay', async () => {
    io.rpcResult = { data: { event, replayed: true }, error: null }
    await expect(emitDomainEvent(input)).resolves.toEqual(event)
    expect(io.calls.filter(call => call.op === 'insert')).toEqual([])
  })

  it('fails closed without fan-out when the atomic write fails', async () => {
    io.rpcResult = { data: null, error: { code: '23514', message: 'domain_event_scope_mismatch' } }
    await expect(emitDomainEvent(input)).rejects.toMatchObject({ code: '23514', message: 'domain_event_scope_mismatch' })
    expect(io.calls).toEqual([])
  })

  it('reports a missing publish function as schema not ready and writes nothing', async () => {
    io.rpcResult = { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.gridex_publish_domain_event_v1(p_event) in the schema cache' } }
    await expect(emitDomainEvent(input)).rejects.toThrow('domain_event_schema_not_ready')
    expect(io.calls).toEqual([])
  })

  it('refuses a malformed function result instead of returning an unverified event', async () => {
    io.rpcResult = { data: { replayed: false }, error: null }
    await expect(emitDomainEvent(input)).rejects.toThrow('domain_event_publish_receipt_invalid')
    expect(io.calls).toEqual([])
  })
})
