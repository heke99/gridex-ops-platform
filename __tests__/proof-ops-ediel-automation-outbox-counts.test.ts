// finding: OPS-1711-26
// The automation overview counts outbox work with status-filtered totals in the
// database, so newer test history cannot crowd an older production failure out.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ fetch: vi.fn<typeof fetch>(), countFails: false }))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return { supabaseService: createClient('http://127.0.0.1:1', 'synthetic-service-test', {
    auth: { persistSession: false, autoRefreshToken: false }, global: { fetch: io.fetch },
  }) }
})
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminAccess: async () => ({ userId: 'operator', email: 'operator@example.invalid' }),
  isPlatformAdminContext: () => true,
}))
vi.mock('@/lib/tenant/scope', () => ({ getOperationalCompanyScope: async () => ({ companyId: 'company-a', companyName: 'A' }) }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: ({ title }: { title: string }) => React.createElement('h1', null, title) }))

import AutomationPage from '@/app/admin/ediel/automation/page'
import { getEdielAutomationDashboard } from '@/lib/ediel/operations/automationDashboard'

type Row = { id: string; company_id: string; environment: string; status: string; created_at: string }
const outbox: Row[] = [
  ...Array.from({ length: 100 }, (_, i) => ({ id: `t-${i}`, company_id: 'company-a', environment: 'test', status: 'sent', created_at: `2026-11-30T10:${String(i % 60).padStart(2, '0')}:00Z` })),
  { id: 'p-failed', company_id: 'company-a', environment: 'production', status: 'failed', created_at: '2026-11-01T10:00:00Z' },
  { id: 'p-queued', company_id: 'company-a', environment: 'production', status: 'queued', created_at: '2026-11-01T09:00:00Z' },
  { id: 'b-failed', company_id: 'company-b', environment: 'production', status: 'failed', created_at: '2026-11-01T10:00:00Z' },
]

beforeEach(() => {
  io.countFails = false
  io.fetch.mockReset().mockImplementation(async (value, init) => {
    const url = new URL(value instanceof Request ? value.url : String(value))
    const table = url.pathname.split('/').at(-1)
    if (table !== 'ediel_outbox') return Response.json([], { headers: { 'content-range': '*/0' } })
    const company = url.searchParams.get('company_id')?.replace(/^eq\./, '')
    const statuses = url.searchParams.get('status')?.match(/^in\.\((.*)\)$/)?.[1].split(',')
    const rows = outbox.filter(row => (!company || row.company_id === company) && (!statuses || statuses.includes(row.status)))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
    if (init?.method === 'HEAD') {
      if (io.countFails) return new Response(null, { status: 403 })
      return new Response(null, { headers: { 'content-range': rows.length ? `0-${rows.length - 1}/${rows.length}` : '*/0' } })
    }
    return Response.json(rows.slice(0, Number(url.searchParams.get('limit') ?? rows.length)))
  })
})

it('counts an older production failure and queued row behind 100 newer test sends, within the selected company', async () => {
  const dashboard = await getEdielAutomationDashboard({ companyId: 'company-a', limit: 50 })
  expect(dashboard.metrics.outboxFailed).toBe(1)
  expect(dashboard.metrics.outboxQueued).toBe(1)
  const html = renderToStaticMarkup(await AutomationPage())
  expect(html).toMatch(/Fel i utkorgen<\/p><p[^>]*>1<\/p>/)
})

it('shows an unavailable outbox count as unknown with a warning instead of zero', async () => {
  io.countFails = true
  const dashboard = await getEdielAutomationDashboard({ companyId: 'company-a', limit: 50 })
  expect(dashboard.metrics.outboxFailed).toBeNull()
  expect(dashboard.warnings.join(' ')).toContain('Utkorgens fel kunde inte räknas.')
  const html = renderToStaticMarkup(await AutomationPage())
  expect(html).toMatch(/Fel i utkorgen<\/p><p[^>]*>Okänt<\/p>/)
})
