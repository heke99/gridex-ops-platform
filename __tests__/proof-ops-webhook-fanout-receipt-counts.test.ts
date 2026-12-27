// finding: OPS-1811-30
// The fan-out receipt separates matched subscriptions from delivery rows that
// were actually created and from existing rows reused by idempotency key.
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ existing: new Set<string>(), upserts: [] as Array<Record<string, unknown>>, rows: [] as Array<Record<string, unknown>> }))
vi.mock('@/lib/integrations/tenantContext', () => ({ loadExternalTenantReference: async () => 'organization_synthetic' }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: (table: string) => {
  if (table === 'webhook_subscriptions') {
    const q = { select: () => q, eq: () => q, in: () => q,
      then: (resolve: (v: unknown) => unknown) => resolve({ data: ['s1', 's2'].map(id => ({ id, company_id: 'c1', status: 'active',
        event_types: ['customer.updated'], endpoint_url: `https://${id}.example.invalid`, max_attempts: 3, api_client_id: null, metadata: {} })), error: null }) }
    return q
  }
  if (table !== 'webhook_deliveries') throw new Error(`unexpected_table_${table}`)
  return { upsert: (rows: Array<Record<string, unknown>>, options: Record<string, unknown>) => {
    io.upserts.push(options); io.rows = rows
    const created = rows.filter(row => !io.existing.has(String(row.idempotency_key)))
    created.forEach(row => io.existing.add(String(row.idempotency_key)))
    const result = { data: created.map((_, i) => ({ id: `d${i}` })), error: null }
    return { select: async () => result, then: (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null }) }
  } }
} } }))

import { enqueueWebhookDeliveriesForEventDetailed } from '@/lib/integrations/webhooks'

const event = { id: 'e1', company_id: 'c1', event_type: 'customer.updated', aggregate_type: 'customer', aggregate_id: 'x', payload: {}, occurred_at: '2026-12-01T00:00:00Z' } as never
beforeEach(() => { io.existing.clear(); io.upserts = [] })

it('reports created rows on the first fan-out and reused rows on a repeat, with the same matched count', async () => {
  expect(await enqueueWebhookDeliveriesForEventDetailed(event)).toEqual({ matched: 2, created: 2, reused: 0 })
  expect(await enqueueWebhookDeliveriesForEventDetailed(event)).toEqual({ matched: 2, created: 0, reused: 2 })
  expect(io.upserts.every(options => options.ignoreDuplicates === true && options.onConflict === 'idempotency_key')).toBe(true)
})

// r4456: 25.30
it('25.30: an event that waited keeps its due time on the delivery, and one without a due time uses the default', async () => {
  await enqueueWebhookDeliveriesForEventDetailed(event, { dueAt: '2026-12-01T00:15:00Z' })
  expect(io.rows.map(row => row.next_attempt_at)).toEqual(['2026-12-01T00:15:00Z', '2026-12-01T00:15:00Z'])
  await enqueueWebhookDeliveriesForEventDetailed(event)
  expect(io.rows.every(row => !('next_attempt_at' in row))).toBe(true)
})
