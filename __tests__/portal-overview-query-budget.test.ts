import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { writeFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
type Read = { resource: string; query: string; method?: string; args?: Row; responseBytes: number }
const io = vi.hoisted(() => ({
  user: null as { id: string; email: string } | null,
  tables: {} as Record<string, Row[]>,
  reads: [] as Read[],
  failures: {} as Record<string, { code: string; message: string }>,
  months: [] as Row[],
  currentReadings: [] as Row[],
  authCalls: 0,
}))

vi.mock('server-only', () => ({}))
vi.mock('next/navigation', () => ({ redirect: (url: string) => { throw new Error(`redirect:${url}`) } }))
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) =>
    React.createElement('a', { href, ...props }, children),
}))
vi.mock('@/lib/supabase/server', () => ({
  createSupabaseServerClient: async () => ({
    auth: { getUser: async () => { io.authCalls++; return { data: { user: io.user }, error: null } } },
  }),
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('http://127.0.0.1:54321', 'synthetic-unit-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        // Production context/loaders and SDK query construction remain real.
        // The finite transport enforces ordinary equality, order, scope and cap.
        fetch: async (input, init) => {
          const url = new URL(input instanceof Request ? input.url : String(input))
          const resource = url.pathname.split('/').at(-1)!
          const read: Read = { resource, query: url.searchParams.toString(), method: init?.method, responseBytes: 0 }
          io.reads.push(read)
          const reply = (value: unknown, status = 200) => {
            const body = JSON.stringify(value)
            read.responseBytes = Buffer.byteLength(body)
            return new Response(body, { status, headers: { 'content-type': 'application/json' } })
          }
          if (io.failures[resource]) return reply(io.failures[resource], 500)
          if (url.pathname.includes('/rpc/')) {
            read.args = JSON.parse(String(init?.body)) as Row
            if (resource === 'gridex_merged_read_ids_v1') {
              expect(read.args).toEqual({ p_company_id: company, p_root_ids: [customer] })
              return reply([customer])
            }
            if (resource === 'ediel_require_portal_retention_access_v1') {
              expect(read.args).toEqual({ p_company_id: company, p_customer_id: customer })
              return reply(null)
            }
            if (resource === 'gridex_portal_consumption_authority_v1') {
              // Detail values are shown inside the customer's confirmed delivery on its point.
              expect(read.args).toEqual({ p_company_id: company, p_customer_id: customer, p_site_ids: [site] })
              return reply({
                points: [{ id: point, company_id: company, customer_id: customer, site_id: site, customer_site_id: site }], point_count: 1,
                periods: [{ id: uuid(50), company_id: company, customer_id: customer, metering_point_id: point, status: 'active',
                  actual_start_date: '2026-09-01', actual_end_date: null, end_date: null, market_start_at: '2026-08-31T22:00:00.000Z', market_end_at: null }],
                period_count: 1,
              })
            }
            if (read.args.p_company_id !== company || JSON.stringify(read.args.p_customer_ids) !== JSON.stringify([customer])) {
              return reply({ code: '42501', message: 'Synthetic consumption scope refused' }, 403)
            }
            if (resource === 'gridex_read_supplier_switch_status_basis_v1') {
              const ready = Boolean(io.tables.powers_of_attorney.length && io.tables.customer_legal_acceptances.length)
              return reply({ ready, fullmakt: ready ? 'effective' : 'unverified' })
            }
            if (resource === 'gridex_portal_monthly_consumption_v2') return reply(io.months)
            if (resource === 'gridex_portal_consumption_page_v1') {
              return reply({ months: io.months, values: io.currentReadings.slice(0, 500) })
            }
            throw new Error(`Unexpected RPC: ${resource}`)
          }
          if (init?.method && init.method !== 'GET' && init.method !== 'HEAD') throw new Error(`Unexpected write: ${resource}`)
          if (!Object.hasOwn(io.tables, resource)) throw new Error(`Unexpected table: ${resource}`)
          let rows = [...io.tables[resource]]
          for (const [field, expression] of url.searchParams) {
            if (['select', 'order', 'limit'].includes(field)) continue
            const dot = expression.indexOf('.')
            const operator = expression.slice(0, dot), value = expression.slice(dot + 1)
            if (expression.startsWith('not.in.')) {
              rows = rows.filter(row => !expression.slice(8, -1).split(',').includes(String(row[field])))
              continue
            }
            rows = rows.filter(row => {
              if (row[field] == null) return false
              if (operator === 'eq') return String(row[field]) === value
              if (operator === 'in') return value.slice(1, -1).split(',').includes(String(row[field]))
              if (operator === 'gte') return Date.parse(String(row[field])) >= Date.parse(value)
              if (operator === 'lt') return Date.parse(String(row[field])) < Date.parse(value)
              throw new Error(`Unexpected query operator: ${operator}`)
            })
          }
          if (init?.method === 'HEAD') {
            expect(new Headers(init.headers).get('prefer')).toContain('count=exact')
            return new Response(null, { headers: { 'content-range': `*/${rows.length}` } })
          }
          const order = url.searchParams.get('order')?.split(',') ?? []
          rows.sort((a, b) => {
            for (const term of order) {
              const [field, direction, nullOrder] = term.split('.')
              const left = a[field], right = b[field]
              if (left == null && right == null) continue
              const nullFirst = nullOrder === 'nullsfirst' || (nullOrder === undefined && direction === 'desc')
              if (left == null) return nullFirst ? -1 : 1
              if (right == null) return nullFirst ? 1 : -1
              const difference = String(left).localeCompare(String(right)) * (direction === 'desc' ? -1 : 1)
              if (difference) return difference
            }
            return 0
          })
          const limit = url.searchParams.get('limit')
          if (limit) rows = rows.slice(0, Number(limit))
          const select = url.searchParams.get('select')
          if (select && select !== '*') rows = rows.map(row => Object.fromEntries(select.split(',').map(field => [field, row[field] ?? null])))
          return reply(rows)
        },
      },
    }),
  }
})

import * as portalDb from '@/lib/customer-portal/db'
import PortalPage from '@/app/portal/page'
import ConsumptionPage from '@/app/portal/forbrukning/page'
import PortalStatusPage from '@/app/portal/status/page'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const company = uuid(1), customer = uuid(2), user = uuid(3), site = uuid(4), point = uuid(5), gridOwner = uuid(6)
const foreignCompany = uuid(7), foreignCustomer = uuid(8)
const timestamp = '2026-10-01T12:00:00.000Z'

function rawRows(count: number): Row[] {
  return Array.from({ length: count }, (_, n) => ({
    id: uuid(1000 + n), company_id: company, customer_id: customer, site_id: site,
    metering_point_id: point, source_request_id: null, grid_owner_id: gridOwner,
    reading_type: 'consumption', value_kwh: 1, quality_code: 'measured',
    read_at: new Date(Date.UTC(2026, 9, 1, 0, n * 15)).toISOString(),
    period_start: new Date(Date.UTC(2026, 9, 1, 0, n * 15)).toISOString(),
    period_end: new Date(Date.UTC(2026, 9, 1, 0, (n + 1) * 15)).toISOString(),
    source_system: 'synthetic', created_at: timestamp,
  }))
}

beforeEach(() => {
  vi.stubGlobal('React', React)
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date('2026-10-14T12:00:00.000Z'))
  io.authCalls = 0
  io.reads = []
  io.failures = {}
  io.user = { id: user, email: 'synthetic@example.test' }
  io.months = [{ month_key: '2026-10', total_kwh: 700, value_count: 2500, is_complete: false }]
  io.currentReadings = []
  io.tables = {
    customer_portal_accounts: [{ user_id: user, customer_id: customer, company_id: company, is_active: true, activated_at: timestamp }],
    customers: [{ id: customer, company_id: company, customer_number: 'TEST-1', customer_type: 'private', status: 'active', full_name: 'Anna Test', email: 'synthetic@example.test', created_at: timestamp }],
    companies: [{ id: company, name: 'Testbolag', branding: {}, support_email: null, primary_contact_email: null, website: null }],
    customer_invoices: [{ id: uuid(10), company_id: company, customer_id: customer, invoice_number: 'TEST-1', status: 'sent', amount_inc_vat: 1000, total_kwh: 120, period_start: '2026-09-01', period_end: '2026-10-01', issued_at: timestamp, created_at: timestamp }],
    customer_sites: [{ id: site, company_id: company, customer_id: customer, facility_id: '735999000000000001', grid_owner_id: gridOwner, status: 'active', created_at: timestamp }],
    metering_points: [{ id: point, company_id: company, customer_id: customer, site_id: site, meter_point_id: '735999000000000001', grid_owner_id: gridOwner, status: 'active', created_at: timestamp }],
    metering_values: rawRows(250),
    customer_contracts: [{ id: uuid(11), company_id: company, customer_id: customer, site_id: site, status: 'signed', contract_name: 'Elavtal', contract_type: 'spot', created_at: timestamp }],
    powers_of_attorney: [{ id: uuid(12), company_id: company, customer_id: customer, site_id: site, status: 'signed', scope: 'supplier_switch', signed_at: timestamp, created_at: timestamp }],
    customer_legal_acceptances: ['terms', 'privacy_policy', 'withdrawal_info'].map((acceptance, n) => ({ id: uuid(20 + n), company_id: company, customer_id: customer, acceptance_type: acceptance, accepted_at: timestamp, created_at: timestamp })),
    website_customer_applications: [{ id: uuid(30), company_id: company, customer_id: customer, customer_site_id: site, metering_point_id: point, facility_data_verified_at: timestamp, payload: {}, response_payload: {}, created_at: timestamp }],
    customer_cases: [],
    customer_info_requests: [],
    supplier_switch_requests: [],
    customer_supply_periods: [],
  }
})
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals() })

async function overview() {
  const read = Reflect.get(portalDb, 'getPortalOverviewData') as (() => ReturnType<typeof portalDb.getPortalDashboardData>) | undefined
  // RED exercises the existing public loader rather than failing module import.
  // After implementation this always executes the new public overview export.
  return read ? read() : portalDb.getPortalDashboardData()
}

function observe(data: unknown) {
  const path = process.env.GRIDEX_P21_OBSERVATION_PATH
  if (!path) return
  if (!/^quality\/system-build-execution-2026-10-14\/A\/p21-(before|after)\.json$/.test(path)) throw new Error('Invalid finite observation path')
  writeFileSync(path, JSON.stringify({
    scope: 'Actual public loader and installed SDK against the same finite external transport fixture. Server loader JSON and adapter response bytes only; not browser/RSC/live latency.',
    fixed_clock: '2026-10-14T12:00:00.000Z', raw_fixture_rows: 250,
    auth_calls: io.authCalls, service_reads: io.reads.length,
    raw_metering_reads: io.reads.filter(read => read.resource === 'metering_values').length,
    loader_json_bytes: Buffer.byteLength(JSON.stringify(data)),
    transport_response_bytes: io.reads.reduce((total, read) => total + read.responseBytes, 0),
    reads: io.reads,
  }, null, 2) + '\n')
}

describe('actual portal overview query budget and preserved detail consumers', () => {
  it('keeps older scoped active evidence beyond the dashboard detail cap', async () => {
    const template = io.tables.customer_contracts[0]
    io.tables.customer_contracts = [
      ...Array.from({ length: 101 }, (_, index) => ({ ...template, id: uuid(1000 + index) })),
      { ...template, id: uuid(2000), status: 'active', created_at: '2026-09-01T00:00:00.000Z' },
      { ...template, id: uuid(2001), status: 'active', company_id: foreignCompany },
      { ...template, id: uuid(2002), status: 'active', customer_id: foreignCustomer },
    ]
    const data = await portalDb.getPortalDashboardData()
    expect(data.contracts).toHaveLength(100)
    expect(data.contracts.every(row => row.status === 'signed')).toBe(true)
    expect(data.customerStatus).toMatchObject({
      code: 'active', supplier_switch: { can_create_request: false, can_dispatch: false },
    })
    expect(io.reads.some(read => read.resource === 'gridex_read_supplier_switch_status_basis_v1')).toBe(false)
    const active = io.reads.find(read => new URLSearchParams(read.query).get('status') === 'eq.active')
    expect(active?.resource).toBe('customer_contracts')
    expect(new URLSearchParams(active?.query).get('limit')).toBe('1')

    io.tables.customer_contracts = io.tables.customer_contracts.filter(row => row.id !== uuid(2000))
    expect((await overview()).customerStatus).toMatchObject({
      code: 'pending_supplier_switch', supplier_switch: { can_dispatch: true },
    })
    expect(io.reads.filter(read => read.resource === 'gridex_read_supplier_switch_status_basis_v1')).toHaveLength(1)
  })

  it('renders the exact scoped contract count on Status without transferring contract details', async () => {
    const template = io.tables.customer_contracts[0]
    io.tables.customer_contracts = [
      ...Array.from({ length: 102 }, (_, index) => ({ ...template, id: uuid(1000 + index) })),
      { ...template, id: uuid(2001), company_id: foreignCompany },
      { ...template, id: uuid(2002), customer_id: foreignCustomer },
    ]
    const html = renderToStaticMarkup(await PortalStatusPage())
    expect(html).toMatch(/>Avtal<\/p><p[^>]*>102<\/p>/)
    const contractReads = io.reads.filter(read => read.resource === 'customer_contracts')
    expect(contractReads).toHaveLength(1)
    expect(contractReads[0]).toMatchObject({ method: 'HEAD', responseBytes: 0 })
    expect(new URLSearchParams(contractReads[0].query).get('select')).toBe('id')
  })

  it('reads no raw detail on overview while retaining native monthly totals and status basis', async () => {
    const data = await overview()
    observe(data)
    const points = io.reads.find(read => read.resource === 'metering_points')
    expect(new URLSearchParams(points?.query).get('company_id')).toBe(`eq.${company}`)
    expect(io.authCalls).toBe(1)
    expect(io.reads.filter(read => read.resource === 'gridex_merged_read_ids_v1')).toHaveLength(1)
    expect(io.reads.filter(read => read.resource === 'metering_values')).toEqual([])
    expect(data.consumptionMonths).toEqual([{ monthKey: '2026-10', label: '2026-10', totalKwh: 700, valueCount: 2500, complete: false }])
    expect(data.customerStatus).toMatchObject({
      code: 'pending_supplier_switch', issues: [],
      supplier_switch: { can_create_request: true, can_dispatch: true, blockers: [], next_action: 'dispatch_request' },
    })
    expect(data.portalDisplayName).toBe('Anna Test')
    expect(io.reads.filter(read => read.resource === 'gridex_read_supplier_switch_status_basis_v1')).toHaveLength(1)
  })

  it('returns the fields consumed by the overview without raw rows or internal status-source arrays', async () => {
    const data = await overview()
    expect(Object.keys(data).sort()).toEqual([
      'consumptionMonths', 'context', 'customerStatus', 'invoices', 'meteringPoints', 'portalDisplayName', 'sites',
    ])
  })

  it('renders overview cards and readiness with the actual minimal loader and no raw query', async () => {
    const html = renderToStaticMarkup(await PortalPage({}))
    expect(html).toContain('Välkommen, Anna Test')
    expect(html).toContain('700 kWh')
    expect(html).toContain('Vi förbereder bytet till oss')
    expect(html).toContain('Faktura TEST-1')
    expect(io.authCalls).toBe(1)
    expect(io.reads.filter(read => read.resource === 'gridex_merged_read_ids_v1')).toHaveLength(1)
    expect(io.reads.filter(read => read.resource === 'metering_values')).toEqual([])
  })

  it('E08/E10/E12: renders the per-site switch state of the own customer only', async () => {
    io.tables.supplier_switch_requests = [
      { id: uuid(40), company_id: company, customer_id: customer, site_id: site, metering_point_id: point, status: 'submitted', requested_start_date: '2026-12-01', created_at: timestamp },
      { id: uuid(41), company_id: foreignCompany, customer_id: customer, site_id: site, metering_point_id: point, status: 'rejected', created_at: '2026-10-02T12:00:00.000Z' },
      { id: uuid(42), company_id: company, customer_id: foreignCustomer, site_id: site, metering_point_id: point, status: 'rejected', created_at: '2026-10-02T12:00:00.000Z' },
    ]
    const html = renderToStaticMarkup(await PortalPage({}))
    expect(html).toContain('Vi väntar på nätbolaget')
    expect(html).toContain('1 december 2026')
    expect(html).not.toContain('Bytet kunde inte genomföras – vi utreder')
    expect(html).not.toContain('Vi förbereder bytet till oss')
    const switchRead = io.reads.find(read => read.resource === 'supplier_switch_requests')
    expect(new URLSearchParams(switchRead?.query).get('company_id')).toBe(`eq.${company}`)
    expect(new URLSearchParams(switchRead?.query).get('customer_id')).toBe(`in.(${customer})`)
  })

  it('E10: renders a rejected switch with the responsible party instead of the preparing text', async () => {
    io.tables.supplier_switch_requests = [
      { id: uuid(40), company_id: company, customer_id: customer, site_id: site, metering_point_id: point, status: 'rejected', rejection_reason_text: 'raw grid text', created_at: timestamp },
    ]
    const html = renderToStaticMarkup(await PortalPage({}))
    expect(html).toContain('Bytet kunde inte genomföras – vi utreder')
    expect(html).toContain('Vi går igenom orsaken')
    expect(html).not.toContain('raw grid text')
    expect(html).not.toContain('Vi förbereder bytet till oss')
  })

  it('keeps the readiness summary when the per-site supply read fails', async () => {
    io.failures.supplier_switch_requests = { code: '08006', message: 'Synthetic switch read failure' }
    const html = renderToStaticMarkup(await PortalPage({}))
    expect(html).toContain('Vi förbereder bytet till oss')
  })

  it('keeps rendering the overview when the exact switch basis is unavailable', async () => {
    io.failures.gridex_read_supplier_switch_status_basis_v1 = { code: '08006', message: 'Synthetic basis unavailable' }
    await expect(overview()).resolves.toMatchObject({
      portalDisplayName: 'Anna Test',
      customerStatus: { code: 'needs_review', supplier_switch: { can_create_request: false, can_dispatch: false } },
    })
    expect(io.reads.filter(read => read.resource === 'metering_values')).toEqual([])
  })

  it('does not make overview availability depend on an unused raw-detail transport', async () => {
    io.failures.metering_values = { code: '08006', message: 'Synthetic unused detail failure' }
    await expect(overview()).resolves.toMatchObject({ portalDisplayName: 'Anna Test' })
    expect(io.reads.some(read => read.resource === 'metering_values')).toBe(false)
  })

  it.each([
    ['powers_of_attorney', 'missing_power_of_attorney'],
    ['customer_legal_acceptances', 'missing_legal_acceptance'],
  ])('retains the operational status effect of %s', async (table, blocker) => {
    io.tables[table] = []
    const data = await overview()
    expect(data.customerStatus.supplier_switch.can_dispatch).toBe(false)
    expect(data.customerStatus.supplier_switch.blockers).toContain(blocker)
  })

  it.each([
    'customer_invoices', 'customer_sites', 'metering_points', 'customer_contracts',
    'powers_of_attorney', 'customer_legal_acceptances', 'website_customer_applications',
    'gridex_portal_monthly_consumption_v2',
  ])('still propagates a required %s read failure', async resource => {
    io.failures[resource] = { code: '08006', message: 'Synthetic required source unavailable' }
    await expect(overview()).rejects.toMatchObject({ code: '08006' })
  })

  it('keeps the existing compatibility dashboard export and its raw250/detail inputs', async () => {
    const data = await portalDb.getPortalDashboardData()
    expect(data.meteringValues).toHaveLength(250)
    expect(data.contracts).toHaveLength(1)
    expect(data.powersOfAttorney).toHaveLength(1)
    expect(data.legalAcceptances).toHaveLength(3)
    expect(data.websiteApplications).toHaveLength(1)
    expect(data.consumptionMonths[0].totalKwh).toBe(700)
  })

  it('preserves native totals and the 500-row cap for current consumption details', async () => {
    const meterPointNumber = '735999000000000001'
    io.currentReadings = rawRows(600).map(row => ({ ...row, meter_point_id: meterPointNumber }))
    const html = renderToStaticMarkup(await ConsumptionPage())
    expect(html).toContain('Senaste 500 aktuella värden.')
    expect(html).toContain('700 kWh')
    expect(html).toContain(`Mätpunkts-ID ${meterPointNumber}`)
    expect(html).not.toContain(point)
    const obsoleteReads = ['metering_values', 'gridex_portal_current_metering_values_v1', 'gridex_portal_monthly_consumption_v2']
    expect(io.reads.some(read => obsoleteReads.includes(read.resource))).toBe(false)
    const selected = io.reads.filter(read => read.resource === 'gridex_portal_consumption_page_v1')
    expect(selected).toHaveLength(1)
    expect(selected[0].args).toMatchObject({ p_company_id: company, p_customer_ids: [customer] })
  })

  it('uses the existing active-tenant selection without mixing a less recent foreign account', async () => {
    io.tables.customer_portal_accounts.push({ user_id: user, customer_id: foreignCustomer, company_id: foreignCompany, is_active: true, activated_at: '2026-09-01T00:00:00.000Z' })
    io.tables.customers.push({ id: foreignCustomer, company_id: foreignCompany, full_name: 'Foreign customer', created_at: '2026-09-01T00:00:00.000Z' })
    io.tables.customer_invoices.push({ id: uuid(40), company_id: foreignCompany, customer_id: foreignCustomer, status: 'paid', invoice_number: 'FOREIGN', issued_at: timestamp })
    const data = await overview()
    expect(data.context.companyId).toBe(company)
    expect(data.context.customerIds).toEqual([customer])
    expect(data.invoices.map(invoice => invoice.id)).toEqual([uuid(10)])
    expect(io.reads.find(read => read.resource === 'gridex_portal_monthly_consumption_v2')?.args).toMatchObject({ p_company_id: company, p_customer_ids: [customer] })
  })

  it('stops before any downstream reads if merged customer scope cannot be resolved', async () => {
    io.failures.gridex_merged_read_ids_v1 = { code: '08006', message: 'Synthetic scope unavailable' }
    await expect(overview()).rejects.toMatchObject({ code: '08006' })
    expect(io.reads.map(read => read.resource)).toEqual([
      'customer_portal_accounts', 'customers', 'gridex_merged_read_ids_v1',
    ])
  })

  it('keeps the unlinked empty page and skips downstream customer reads', async () => {
    io.tables.customer_portal_accounts = []
    const html = renderToStaticMarkup(await PortalPage({}))
    expect(html).toContain('Ditt konto är inte kopplat till ett elavtal ännu')
    expect(io.reads.map(read => read.resource)).toEqual(['customer_portal_accounts'])
  })

  it('preserves authentication redirect before any service data query', async () => {
    io.user = null
    await expect(overview()).rejects.toThrow('redirect:/login')
    expect(io.authCalls).toBe(1)
    expect(io.reads).toEqual([])
  })
})
