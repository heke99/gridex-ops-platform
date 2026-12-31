import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { describe, afterEach, expect, it, vi } from 'vitest'
import WorkQueuePage from '@/app/admin/work-queue/page'

const io = vi.hoisted(() => ({ platform: false, client: null as SupabaseClient | null }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/admin/guards', () => ({
  requireAdminPageKeyAccess: async () => ({ companyId: companyA, permissions: ['customers.read'] }),
  isPlatformAdminContext: () => io.platform,
}))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => io.client }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/ediel/operations/processNextAction', () => ({ readEdielProcessNextActions: vi.fn() }))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
afterEach(() => vi.unstubAllGlobals())

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0')
const companyA = id(1), companyB = id(2)
const first = { id: id(3), company_id: companyA, full_name: 'Första kunden', status: 'active' }
const second = { id: id(4), company_id: companyB, full_name: 'Andra kunden', status: 'active' }
const operation = { company_id: companyA, customer_id: first.id, operation_id: id(5) }
const request = { ...operation, id: id(6), status: 'needs_review', dispatch_status: 'failed', updated_at: '2026-09-02' }
const event = {
  ...operation, id: id(7), action_required: true, status: 'needs_review', severity: 'warning',
  title: 'Kontrollera anläggningen', message: 'Granska uppgifterna.', occurred_at: '2026-09-01',
}
const job = { ...operation, id: id(8), job_type: 'manual_customer_document_check', status: 'failed', created_at: '2026-09-03' }

// Use the session SDK with an in-memory transport. Return only the columns and
// IDs actually requested so an omitted association cannot pass the test.
type Row = Record<string, unknown>
function tableKeys(node: React.ReactNode): React.Key[] {
  if (Array.isArray(node)) return node.flatMap(tableKeys)
  if (!React.isValidElement<{ children?: React.ReactNode }>(node)) return []
  if (node.type === 'tr' && node.key !== null) return [node.key]
  return tableKeys(node.props.children)
}

async function render(platform: boolean, tables: Record<string, Row[]>) {
  vi.stubGlobal('React', React)
  io.platform = platform
  const diagnostics: string[] = []
  io.client = createClient('http://127.0.0.1:54321', 'synthetic-only', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input))
      const name = url.pathname.split('/').at(-1)!
      if (name === 'gridex_get_work_queue') return Response.json(tables[name] ?? [])
      if (name === 'gridex_read_facility_request_diagnostics_v1') {
        diagnostics.push(...JSON.parse(String(init?.body)).p_request_ids)
        return Response.json([])
      }
      let rows = tables[name] ?? []
      for (const [field, filter] of url.searchParams) {
        if (filter.startsWith('eq.')) rows = rows.filter(row => String(row[field]) === filter.slice(3))
        if (filter.startsWith('in.(')) rows = rows.filter(row => filter.slice(4, -1).split(',').includes(String(row[field])))
      }
      const columns = url.searchParams.get('select')!.split(',')
      return Response.json(rows.map(row => Object.fromEntries(columns.map(key => [key, row[key]]))),
        { headers: { 'Content-Range': '*/' + rows.length } })
    } },
  })
  const page = await WorkQueuePage()
  const html = renderToStaticMarkup(page)
  expect(html).not.toMatch(/Arbetskön är ofullständig|Arbetskön kunde inte läsas/)
  const rows = (html.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/g) ?? []).filter(row => row.includes('<td'))
  return { rows, diagnostics, keys: tableKeys(page) }
}

it.each([
  [false, companyA, true], [true, companyA, true], [false, companyB, false], [true, companyB, true],
] as const)('keeps customer links separate when two requests reuse an operation ID (platform %s, company %s)', async (platform, company, showBoth) => {
  const { rows, diagnostics } = await render(platform, {
    customers: [first, { ...second, company_id: company }],
    grid_owner_information_requests: [request, {
      ...request, id: id(9), company_id: company, customer_id: second.id, updated_at: '2026-09-03',
    }],
  })
  expect(rows).toHaveLength(showBoth ? 2 : 1)
  for (const customer of showBoth ? [first, second] : [first]) {
    const row = rows.find(row => row.includes(customer.full_name))
    expect(row).toContain(`href="/admin/customers/${customer.id}${platform ? '?tab=data-requests' : ''}"`)
  }
  expect(diagnostics).toEqual(platform ? [request.id, id(9)] : [])
})

it.each([false, true])('only lets an event suppress its own customer’s job (platform %s)', async platform => {
  const { rows, keys } = await render(platform, {
    customers: [first, { ...second, company_id: platform ? companyB : companyA }],
    customer_operation_events: [event],
    customer_operation_jobs: [job, { ...job, id: event.id, customer_id: second.id, company_id: platform ? companyB : companyA }],
  })
  expect(rows).toHaveLength(2)
  expect(new Set(keys).size).toBe(2)
  expect(rows.find(row => row.includes(event.title))).toContain(`href="/admin/customers/${first.id}"`)
  expect(rows.find(row => row.includes('Kontroll av dokument'))).toContain(`href="/admin/customers/${second.id}"`)
})

it.each([{ customer_id: id(99) }, { company_id: companyB }])('ignores an event without a verified customer (%o)', async mismatch => {
  const { rows } = await render(true, {
    customers: [first], customer_operation_events: [{ ...event, ...mismatch }], customer_operation_jobs: [job],
  })
  expect(rows).toHaveLength(1)
  expect(rows[0]).toContain('Kontroll av dokument')
})

it('rejects mismatched company associations before they can replace another action or load diagnostics', async () => {
  const mismatch = { ...operation, company_id: companyB, created_at: '2026-09-03' }
  const { rows, diagnostics } = await render(true, {
    customers: [first], grid_owner_information_requests: [request, { ...request, ...mismatch, id: id(10) }],
    customer_operation_jobs: [{ ...job, ...mismatch }],
    customer_info_requests: [{ ...mismatch, id: id(11), status: 'blocked' }],
    grid_owner_data_requests: [{ ...mismatch, id: id(12), status: 'failed' }],
    supplier_switch_requests: [{ ...mismatch, id: id(13), operation_id: null, status: 'draft' }],
  })
  expect(rows).toHaveLength(1)
  expect(rows[0]).toContain('Nätägarbegäran behöver granskning')
  expect(diagnostics).toEqual([request.id])
})

it.each(['warning', 'critical'])('keeps priority and recency across sources for a single customer (%s)', async severity => {
  const { rows } = await render(false, {
    customers: [first], customer_operation_events: [{ ...event, severity }], customer_operation_jobs: [job],
    grid_owner_information_requests: [request],
  })
  expect(rows).toHaveLength(1)
  expect(rows[0]).toContain(severity === 'critical' ? event.title : 'Nätägarbegäran behöver granskning')
})

const task = {
  id: id(20), company_id: companyA, customer_id: first.id, task_type: 'manual_customer_document_check',
  status: 'open', priority: 'high', title: 'Aktuell uppgift', description: 'Granska dokumentet.', created_at: '2026-09-01',
}
const summary = {
  ...task, source: 'Ärende', title: 'Sammanfattad uppgift', customer_label: first.full_name,
  href: '/admin/customers/' + first.id, action_label: 'Öppna kundkort',
}

it('preserves a summary outside the limited customer list', async () => {
  const { rows } = await render(true, { customers: [second], gridex_get_work_queue: [summary] })
  expect(rows).toHaveLength(1)
  expect(rows[0]).toContain(first.full_name)
  expect(rows[0]).toContain(summary.title)
})

it.each(['customer_blockers', 'customer_operation_tasks'])('drops %s for another company on the platform', async table => {
  const { rows } = await render(true, { customers: [first], [table]: [{ ...task, company_id: companyB }] })
  expect(rows).toEqual([])
})

it.each([true, false])('merges the same task from the summary and the direct read (platform %s)', async platform => {
  const { rows } = await render(platform, {
    customers: [first], gridex_get_work_queue: [summary], customer_operation_tasks: [task],
  })
  expect(rows).toHaveLength(1)
  expect(rows[0]).toContain(task.title)
  expect(rows[0]).toContain('href="/admin/operations/tasks?taskId=' + task.id + '"')
})

it.each([true, false])('only shows the task linked to the known company (mismatched direct read %s)', async direct => {
  const { rows } = await render(true, {
    customers: [first], gridex_get_work_queue: [direct ? summary : { ...summary, company_id: companyB }],
    customer_operation_tasks: [direct ? { ...task, company_id: companyB } : task],
  })
  expect(rows).toHaveLength(1)
  expect(rows[0]).toContain(direct ? summary.title : task.title)
  expect(rows[0]).toContain('href="/admin/operations/tasks?taskId=' + task.id + '"')
})

describe('uppgifter utan kund', () => {
  const unsent = { ...task, id: id(30), customer_id: null, task_type: 'ediel_outbox_unsent', title: 'Ett meddelande har inte sänts' }

  it.each([false, true])('visas bredvid kundens uppgifter och har en egen länk (plattform %s)', async platform => {
    const { rows } = await render(platform, {
      customers: [first], customer_operation_tasks: [task, unsent],
      grid_owner_information_requests: [request, { ...request, id: id(31), operation_id: null, customer_id: null }],
    })
    expect(rows).toHaveLength(4)
    const row = rows.find(row => row.includes(unsent.title))!
    expect(row).toContain('Bolagets uppgift')
    expect(row).toContain(`href="/admin/operations/tasks?taskId=${unsent.id}"`)
    expect(row).not.toContain('/admin/customers/')
    expect(rows.filter(row => row.includes('href="/admin/facility-requests"'))).toHaveLength(1)
    expect(rows.find(row => row.includes(task.title))).toContain(first.full_name)
  })

  it('visar aldrig ett annat bolags uppgift eller en uppgift med okänd kund', async () => {
    const { rows } = await render(false, {
      customers: [first], customer_operation_tasks: [unsent, { ...unsent, id: id(32), company_id: companyB }, { ...task, id: id(33), customer_id: id(99) }],
    })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toContain(unsent.title)
  })
})
