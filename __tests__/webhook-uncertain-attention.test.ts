import { expect, it, vi } from 'vitest'
import { listWebhookDeliveries } from '@/lib/admin/websiteIntegrationOps'

const { company, statuses } = vi.hoisted(() => ({
  company: '11111111-1111-4111-8111-111111111111',
  statuses: ['queued', 'delivered', 'delivery_uncertain', 'failed', 'dead_letter'],
}))

vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  const supabaseService = createClient('https://local.invalid', 'synthetic-fixture-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      fetch: async (input, init) => {
        const url = new URL(String(input))
        expect(init?.method).toBe('GET')
        expect(url.origin + url.pathname).toBe('https://local.invalid/rest/v1/gridex_webhook_delivery_business_v')
        expect(url.searchParams.get('company_id')).toBe('eq.' + company)
        const filter = url.searchParams.get('status')
        const selected = filter === null ? statuses : filter.startsWith('eq.')
          ? [filter.slice(3)] : filter.match(/^in\.\(([^)]+)\)$/)?.[1].split(',')
        const rows = statuses.filter(status => selected?.includes(status))
          .slice(0, Number(url.searchParams.get('limit')))
          .map(status => ({ id: status, company_id: company, status }))
        return Response.json(rows)
      },
    },
  })
  return { supabaseService }
})

it('includes uncertain webhook outcomes alongside failures in the attention queue before limiting', async () => {
  const rows = await listWebhookDeliveries({ companyId: company, status: 'needs_attention', limit: 3 })
  expect(rows.map(row => row.status)).toEqual(['delivery_uncertain', 'failed', 'dead_letter'])
})

it('preserves the unfiltered delivery list and individual status filters', async () => {
  const rows = await listWebhookDeliveries({ companyId: company })
  expect(rows.map(row => row.status)).toEqual(statuses)
  for (const status of statuses) {
    const filtered = await listWebhookDeliveries({ companyId: company, status })
    expect(filtered.map(row => row.status)).toEqual([status])
  }
})
