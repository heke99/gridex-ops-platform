// Two-tenant matrix EDI-02: the admin Ediel message list (/admin/messages) is a
// server component that reads ediel_messages, pre-message outbound_requests and
// grid_owner_data_requests with the service client. It must filter every read
// to the admin's selected company. The real page renders over an in-memory
// table fake that evaluates every filter the page sends; an admin of company B
// sees none of company A's rows, an admin of company A sees them.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Row } from './helpers/supabaseMock'

const id = (n: number) => `1a000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = id(0xa), companyB = id(0xb)
const rowsOf = (company: string, n: number) => ({
  message: id(n + 1), outbound: id(n + 2), gridOwnerRequest: id(n + 3), customer: id(n + 4),
  company,
})
const a = rowsOf(companyA, 0xa0), b = rowsOf(companyB, 0xb0)

const io = vi.hoisted(() => ({ companyId: '' as string, tables: {} as Record<string, Row[]> }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/admin/guards')>(),
  requireAdminPageKeyAccess: async () => ({ userId: `admin-of-${io.companyId.slice(-1)}`, roles: ['admin'], permissions: [],
    companyId: io.companyId, isPlatformAdmin: false }),
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createFakeSupabase } = await import('./helpers/supabaseMock')
  return {
    supabaseService: {
      from(table: string) {
        const builder = createFakeSupabase({ tables: io.tables }).client.from(table)
        // The status exclusion of terminal outbound rows does not affect tenant scope.
        return Object.assign(builder, { not: () => builder })
      },
    },
  }
})
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: ({ title }: { title: string }) => React.createElement('header', null, title) }))
vi.mock('@/components/admin/ui/AdminActionsMenu', () => ({ default: () => null }))

let MessagesPage: typeof import('@/app/admin/messages/page').default
beforeAll(async () => {
  ({ default: MessagesPage } = await import('@/app/admin/messages/page'))
}, 120_000)

function tenantRows(r: typeof a, label: string) {
  return {
    ediel_messages: [{ id: r.message, company_id: r.company, direction: 'outbound', message_family: 'PRODAT', message_code: 'Z03',
      status: 'sent', customer_id: r.customer, created_at: '2026-11-01T00:00:00Z' }],
    outbound_requests: [{ id: r.outbound, company_id: r.company, status: 'failed', customer_id: r.customer, request_type: 'supplier_switch',
      created_at: '2026-11-01T00:00:00Z' }],
    grid_owner_data_requests: [{ id: r.gridOwnerRequest, company_id: r.company, status: 'pending', customer_id: r.customer,
      request_scope: 'historical', created_at: '2026-11-01T00:00:00Z' }],
    customers: [{ id: r.customer, company_id: r.company, full_name: `${label} Kund` }],
  }
}

beforeEach(() => {
  vi.stubGlobal('React', React)
  const left = tenantRows(a, 'CompanyA'), right = tenantRows(b, 'CompanyB')
  io.tables = Object.fromEntries(Object.keys(left).map(table => [table,
    [...left[table as keyof typeof left], ...right[table as keyof typeof right]]]))
})

async function render(companyId: string) {
  io.companyId = companyId
  return renderToStaticMarkup(await MessagesPage({ searchParams: Promise.resolve({}) }))
}

describe('EDI-02 /admin/messages list', () => {
  it('shows a company B admin no ediel message, outbound request or data request of company A', async () => {
    const html = await render(companyB)
    // Exactly B's own message, outbound request and data request are listed.
    expect(html).toContain('1 meddelande · 2 utskick under förberedelse')
    expect(html).not.toContain(a.message)
    expect(html).not.toContain(a.customer)
    expect(html).not.toContain('CompanyA Kund')
    expect(html).toContain(b.message)
    expect(html).toContain('CompanyB Kund')
  })

  it('shows a company A admin the company A rows (positive control)', async () => {
    const html = await render(companyA)
    expect(html).toContain('1 meddelande · 2 utskick under förberedelse')
    expect(html).toContain(a.message)
    expect(html).toContain('CompanyA Kund')
    expect(html).not.toContain(b.message)
  })
})
