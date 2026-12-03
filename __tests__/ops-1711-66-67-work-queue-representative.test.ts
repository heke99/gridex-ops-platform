// ops-finding: OPS-1711-66, OPS-1711-67
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

vi.mock('server-only', () => ({}))

const io = vi.hoisted(() => ({
  tables: {} as Record<string, Array<Record<string, unknown>>>,
  queue: [] as Array<Record<string, unknown>>,
  platform: false,
  permissions: [] as string[],
  facilityDiagnosticRpc: vi.fn(),
}))

vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async () => ({ userId: 'synthetic-operator', email: 'operator@example.test', permissions: io.permissions }),
  isPlatformAdminContext: () => io.platform,
}))
vi.mock('@/lib/tenant/scope', () => ({
  getOperationalCompanyScope: async () => ({ companyId: 'synthetic-company', companyName: 'Testbolag' }),
  isMissingRelationError: () => false,
}))
vi.mock('@/lib/tenant/adminScope', () => ({ resolveAdminTenantReadScope: async () => ({ companyId: 'synthetic-company', companyName: 'Testbolag', isPlatformAdmin: io.platform }) }))
vi.mock('@/lib/performance/companySummaries', () => ({ listCompanyWorkQueue: async () => io.queue }))
vi.mock('@/lib/ediel/operations/processNextAction', () => ({ readEdielProcessNextActions: async () => new Map() }))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    rpc: async (name: string, input: unknown) => {
      if (name === 'gridex_read_facility_request_diagnostics_v1') return io.facilityDiagnosticRpc(input)
      expect(name).toBe('gridex_read_staff_e66_import_progress_v1')
      return { data: [], error: null }
    },
    from: (table: string) => {
      const filters: Array<(row: Record<string, unknown>) => boolean> = []
      let start = 0, end = Infinity
      const query = {
        select: () => query,
        eq: (key: string, value: unknown) => { filters.push(row => row[key] === value); return query },
        in: (key: string, values: unknown[]) => { filters.push(row => values.includes(row[key])); return query },
        not: () => query,
        or: (filter: string) => {
          const terminal = filter.match(/^status\.is\.null,status\.not\.in\.\(([^)]*)\)$/)?.[1].split(',')
          if (terminal) filters.push(row => row.status === null || row.status === undefined || !terminal.includes(String(row.status)))
          // status.in.(a,b),and(task_type.eq.X,status.in.(c,d)) as sent for customer_operation_tasks.
          const task = filter.match(/^status\.in\.\(([^)]*)\),and\(task_type\.eq\.([^,]+),status\.in\.\(([^)]*)\)\)$/)
          if (task) {
            const [, statuses, type, typedStatuses] = task
            filters.push(row => statuses.split(',').includes(String(row.status)) || (row.task_type === type && typedStatuses.split(',').includes(String(row.status))))
          }
          return query
        },
        order: () => query,
        limit: (limit: number) => { end = limit - 1; return query },
        range: (from: number, to: number) => { start = from; end = to; return query },
        then: (resolve: (value: unknown) => unknown) => {
          const rows = (io.tables[table] ?? []).filter(row => filters.every(filter => filter(row)))
          return Promise.resolve({ data: rows.slice(start, end + 1), count: rows.length, error: null }).then(resolve)
        },
      }
      return query
    },
  }),
}))
vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children),
}))

import WorkQueuePage from '@/app/admin/work-queue/page'

const customer = {
  id: 'synthetic-customer', company_id: 'synthetic-company', customer_number: 'TEST-1',
  full_name: 'Syntetisk kund', first_name: null, last_name: null, company_name: null,
  email: 'customer@example.test', status: 'active', source: 'manual', created_at: '2026-10-13T10:00:00Z',
}
const base = {
  id: 'synthetic-action', company_id: 'synthetic-company', customer_id: customer.id,
  operation_id: 'synthetic-operation', created_at: '2026-10-13T10:00:00Z',
}

beforeEach(() => {
  io.tables = { customers: [customer] }
  io.queue = []
  io.platform = false
  io.facilityDiagnosticRpc.mockReset()
  io.permissions = ['metering.read', 'customers.read']
  vi.stubGlobal('React', React)
})

it('OPS-1711-66: a newer normal-priority action does not hide an older critical one for the same operation', async () => {
  io.tables.customer_operation_events = [{
    ...base, id: 'critical-event', status: 'action_required', action_required: true, title: 'Kritiskt hinder för bytet',
    message: 'Anläggningen är stängd.', severity: 'critical', action_url: null, occurred_at: '2026-10-13T10:00:00Z',
  }]
  io.tables.customer_info_requests = [{
    ...base, id: 'normal-request', status: 'needs_review', request_type: 'z01_customer_masterdata', target_party_type: 'grid_owner',
    blocker_reason: null, ediel_message_id: null, created_at: '2026-10-14T10:00:00Z',
  }]
  const html = renderToStaticMarkup(await WorkQueuePage())
  expect(html).toContain('Kritiskt hinder för bytet')
})

it('OPS-1711-66: between equal priorities the newest action represents the operation', async () => {
  io.tables.customer_operation_events = [{
    ...base, id: 'old-event', status: 'action_required', action_required: true, title: 'Äldre uppföljning',
    message: 'Äldre.', severity: 'warning', action_url: null, occurred_at: '2026-10-13T10:00:00Z',
  }, {
    ...base, id: 'new-event', status: 'action_required', action_required: true, title: 'Nyare uppföljning',
    message: 'Nyare.', severity: 'warning', action_url: null, occurred_at: '2026-10-14T10:00:00Z',
  }]
  const html = renderToStaticMarkup(await WorkQueuePage())
  expect(html).toContain('Nyare uppföljning')
  expect(html).not.toContain('Äldre uppföljning')
})

it('OPS-1711-67: a blocked operation task stays visible in the work queue', async () => {
  io.tables.customer_operation_tasks = [{
    ...base, id: '00000000-0000-4000-8000-000000000067', task_type: 'manual_customer_document_check', status: 'blocked',
    priority: 'normal', title: 'Blockerad driftuppgift', description: 'Underlaget behöver följas upp.',
  }]
  const html = renderToStaticMarkup(await WorkQueuePage())
  expect(html).toContain('Blockerad driftuppgift')
  expect(html).not.toContain('Inga aktiva driftuppgifter hittades')
})

it('OPS-1711-67: a resolved operation task is not shown', async () => {
  io.tables.customer_operation_tasks = [{
    ...base, id: '00000000-0000-4000-8000-000000000068', task_type: 'manual_customer_document_check', status: 'completed',
    priority: 'normal', title: 'Löst driftuppgift', description: 'Klar.',
  }]
  const html = renderToStaticMarkup(await WorkQueuePage())
  expect(html).not.toContain('Löst driftuppgift')
})

// finding: OPS-1711-65
it('OPS-1711-65: one data request in both the summary and the direct read is one action row', async () => {
  io.queue = [{
    id: 'request-65', companyId: 'synthetic-company', source: 'Uppgiftsbegäran', customerId: customer.id,
    customerLabel: 'Syntetisk kund', title: 'Uppgiftsbegäran behöver åtgärd', description: 'Granska.', status: 'needs_review',
    priority: 'high', createdAt: '2026-10-13T10:00:00Z', href: `/admin/customers/${customer.id}?tab=data-requests`, actionLabel: 'Öppna uppgiftsbegäran',
  }]
  io.tables.customer_info_requests = [{
    ...base, id: 'request-65', operation_id: 'operation-65', status: 'needs_review', request_type: 'z01_customer_masterdata',
    target_party_type: 'grid_owner', blocker_reason: null, ediel_message_id: null,
  }]
  const html = renderToStaticMarkup(await WorkQueuePage())
  expect(html.match(/Uppgiftsbegäran behöver åtgärd/g)).toHaveLength(1)
})

it('OPS-1711-65: two different requests in the same company stay two rows', async () => {
  io.queue = [{
    id: 'request-a', companyId: 'synthetic-company', source: 'Uppgiftsbegäran', customerId: customer.id,
    customerLabel: 'Syntetisk kund', title: 'Uppgiftsbegäran behöver åtgärd', description: 'Granska.', status: 'needs_review',
    priority: 'high', createdAt: '2026-10-13T10:00:00Z', href: '/x', actionLabel: 'Öppna',
  }]
  io.tables.customer_info_requests = [{
    ...base, id: 'request-b', operation_id: 'operation-b', status: 'needs_review', request_type: 'z01_customer_masterdata',
    target_party_type: 'grid_owner', blocker_reason: null, ediel_message_id: null,
  }]
  const html = renderToStaticMarkup(await WorkQueuePage())
  expect(html.match(/Uppgiftsbegäran behöver åtgärd/g)).toHaveLength(2)
})
