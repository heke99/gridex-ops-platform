// API-130: an event without a matching active subscription completes without the
// tenant reference lookup, so that lookup being unavailable cannot force a retry.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DomainEventRow } from '@/lib/events/domainEvents'

const io = vi.hoisted(() => ({ subscriptions: [] as Record<string, unknown>[], lookups: 0, upserts: 0 }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {
  from(table: string) {
    const query = {
      select: () => query, eq: () => query, in: () => query,
      upsert: () => { io.upserts += 1; return query },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(
        table === 'webhook_subscriptions' ? { data: io.subscriptions, error: null } : { data: null, error: null },
      ).then(resolve),
    }
    return query
  },
} }))
vi.mock('@/lib/integrations/tenantContext', () => ({ loadExternalTenantReference: async () => {
  io.lookups += 1
  throw new Error('synthetic tenant reference outage')
} }))
import { enqueueWebhookDeliveriesForEvent } from '@/lib/integrations/webhooks'

const event = { id: 'event-1', company_id: 'company-1', event_type: 'customer.updated', aggregate_type: 'customer',
  aggregate_id: 'customer-1', payload: {}, created_at: '2026-12-01T00:00:00Z' } as unknown as DomainEventRow

beforeEach(() => { io.subscriptions = []; io.lookups = 0; io.upserts = 0 })

describe('webhook fan-out without subscribers', () => {
  it('returns 0 without a tenant reference lookup when no subscription exists', async () => {
    await expect(enqueueWebhookDeliveriesForEvent(event)).resolves.toBe(0)
    expect(io.lookups).toBe(0)
  })

  it('returns 0 without a lookup when active subscriptions do not match the event type', async () => {
    io.subscriptions = [{ id: 's-1', company_id: 'company-1', status: 'active', event_types: ['invoice.issued'] }]
    await expect(enqueueWebhookDeliveriesForEvent(event)).resolves.toBe(0)
    expect(io.lookups).toBe(0)
  })

  it('still needs the reference when a matching subscription exists', async () => {
    io.subscriptions = [{ id: 's-1', company_id: 'company-1', status: 'active', event_types: ['customer.updated'] }]
    await expect(enqueueWebhookDeliveriesForEvent(event)).rejects.toThrow('synthetic tenant reference outage')
    expect(io.lookups).toBe(1)
    expect(io.upserts).toBe(0)
  })
})
