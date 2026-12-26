// ops-api-review: F7
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { simulatePartnerSiteInvoicePage } from './helpers/partnerSiteInvoiceRpc'

type Row = Record<string, unknown>
const m = vi.hoisted(() => ({
  invoices: [] as Row[],
  contracts: [] as Row[],
  rpcCalls: [] as Array<{ method: string; pathname: string; args: Row }>,
  tableReads: [] as string[],
  rpcReply: undefined as { status: number; data: unknown } | undefined,
  authFailure: undefined as 401 | 403 | undefined,
  company: 'd0000000-0000-4000-8000-000000000001',
  siteCustomer: 'c0000000-0000-4000-8000-000000000001',
}))

vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: vi.fn(async () => {
    if (m.authFailure) return { ok: false, status: m.authFailure, error: 'Denied', errorCode: 'denied' }
    return { ok: true, client: { id: 'client_synthetic', company_id: m.company } }
  }),
  logIntegrationApiRequest: vi.fn(async () => {}),
}))

vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  const transport = createClient('https://f7-fixture.invalid', 'synthetic-fixture-key', {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: {
      async fetch(input, init) {
        const pathname = new URL(String(input)).pathname
        const args = JSON.parse(String(init?.body)) as Row
        m.rpcCalls.push({ method: String(init?.method), pathname, args })
        if (m.rpcReply) return Response.json(m.rpcReply.data, { status: m.rpcReply.status })
        return Response.json(simulatePartnerSiteInvoicePage(args, m.contracts, m.invoices))
      },
    },
  })
  return {
    supabaseService: {
      rpc: transport.rpc.bind(transport),
      from(table: string) {
        m.tableReads.push(table)
        if (table === 'customer_invoices') {
          // Att betala läses bara för sidans egna fakturor i det egna bolaget.
          return { select: () => ({ eq: (key: string, company: unknown) => {
            expect(key).toBe('company_id')
            return { in: async (column: string, ids: string[]) => {
              expect(column).toBe('id'); expect(ids.length).toBeLessThanOrEqual(100)
              return { data: m.invoices.filter(row => row.company_id === company && ids.includes(String(row.id))), error: null }
            } }
          } }) }
        }
        const customer = { id: CUSTOMER, company_id: COMPANY, customer_reference: 'customer_public' }
        const site = { id: SITE, company_id: COMPANY, customer_id: m.siteCustomer, facility_reference: 'site_public' }
        const row = table === 'customers' ? customer : table === 'customer_sites' ? site : null
        if (!row) throw new Error('unexpected table read')
        const filters: Array<(row: Row) => boolean> = []
        const builder = {
          select: () => builder,
          eq: (key: string, value: unknown) => {
            filters.push((item) => item[key] === value)
            return builder
          },
          async maybeSingle() {
            return { data: filters.every((filter) => filter(row)) ? row : null, error: null }
          },
        }
        return builder
      },
    },
  }
})

import { GET } from '@/app/api/partner/v1/[[...path]]/route'
import { encodePortalCursor } from '@/lib/customer-portal/keysetPagination'
import { logIntegrationApiRequest, requireIntegrationApiAccess } from '@/lib/integrations/apiAuth'

const COMPANY = 'd0000000-0000-4000-8000-000000000001'
const SITE = 'a0000000-0000-4000-8000-000000000004'
const CUSTOMER = 'c0000000-0000-4000-8000-000000000001'
const TARGET_CONTRACT = 'a0000000-0000-4000-8000-000000000001'
const LEGACY_CONTRACT = 'a0000000-0000-4000-8000-000000000002'
const OTHER_CONTRACT = 'b0000000-0000-4000-8000-000000000001'
let seq = 0
function invoice(ref: string, issuedAt: string | null, contract: { customer?: string | null; legacy?: string | null }, extra: Row = {}): Row {
  seq += 1
  return {
    id: `e0000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
    company_id: COMPANY, customer_id: CUSTOMER,
    invoice_reference: ref, invoice_number: ref, amount_inc_vat: 100, currency: 'SEK', due_date: '2026-10-30',
    issued_at: issuedAt, status: 'issued', customer_contract_id: contract.customer ?? null, contract_id: contract.legacy ?? null,
    ...extra,
  }
}
const day = (i: number) => new Date(Date.UTC(2026, 0, 1) + i * 3_600_000).toISOString()

async function list(query = '') {
  const path = ['customer', 'customer_public', 'site', 'site_public', 'invoice']
  return GET(new NextRequest(`https://example.invalid/api/partner/v1/${path.join('/')}${query}`), {
    params: Promise.resolve({ path }),
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  seq = 0
  m.rpcCalls = []
  m.tableReads = []
  m.rpcReply = undefined
  m.authFailure = undefined
  m.company = COMPANY
  m.siteCustomer = CUSTOMER
  m.contracts = [
    { id: TARGET_CONTRACT, company_id: COMPANY, customer_id: CUSTOMER, customer_site_id: SITE },
    { id: LEGACY_CONTRACT, company_id: COMPANY, customer_id: CUSTOMER, customer_site_id: SITE },
    { id: OTHER_CONTRACT, company_id: COMPANY, customer_id: CUSTOMER, customer_site_id: 'other-site' },
  ]
  m.invoices = []
})

describe('F7 Partner site invoices: site filter before the limit and keyset continuation', () => {
  it('200 newer invoices of another site no longer hide the requested site invoice', async () => {
    m.invoices = [
      ...Array.from({ length: 200 }, (_, i) => invoice(`other_${i}`, day(1000 + i), { customer: OTHER_CONTRACT })),
      invoice('target_invoice', day(1), { customer: TARGET_CONTRACT }),
    ]
    const response = await list()
    expect(response!.status).toBe(200)
    expect((await response!.json()).invoices.map((row: Row) => row.entity_id)).toEqual(['target_invoice'])
    expect(response!.headers.get('x-gridex-next-cursor')).toBeNull()
  })

  it('honours both contract columns: customer_contract_id wins, contract_id is the legacy fallback', async () => {
    m.invoices = [
      invoice('legacy_only', day(3), { legacy: LEGACY_CONTRACT }),
      invoice('modern', day(2), { customer: TARGET_CONTRACT, legacy: OTHER_CONTRACT }),
      invoice('modern_other_site', day(4), { customer: OTHER_CONTRACT, legacy: TARGET_CONTRACT }),
      invoice('no_contract', day(5), {}),
    ]
    const body = await (await list())!.json()
    expect(body.invoices.map((row: Row) => row.entity_id)).toEqual(['legacy_only', 'modern'])
  })

  it('keeps the V1 first page (newest 100, body shape unchanged) and continues with a cursor without gaps or duplicates', async () => {
    m.invoices = [
      ...Array.from({ length: 230 }, (_, i) => invoice(`site_${i}`, day(i % 50 === 0 ? 7 : i), { customer: TARGET_CONTRACT })),
      invoice('site_null_a', null, { customer: TARGET_CONTRACT }),
      invoice('site_null_b', null, { legacy: LEGACY_CONTRACT }),
      ...Array.from({ length: 50 }, (_, i) => invoice(`other_${i}`, day(5000 + i), { customer: OTHER_CONTRACT })),
    ]
    const seen: string[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const response = await list(cursor ? `?cursor=${encodeURIComponent(cursor)}` : '')
      expect(response!.status).toBe(200)
      const body = await response!.json()
      expect(Object.keys(body)).toEqual(['invoices'])
      if (pages === 0) {
        expect(body.invoices).toHaveLength(100)
        expect(body.invoices[0].entity_id).toBe('site_229')
      }
      seen.push(...body.invoices.map((row: Row) => String(row.entity_id)))
      cursor = response!.headers.get('x-gridex-next-cursor')
      pages += 1
    } while (cursor && pages < 10)
    expect(pages).toBe(3)
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen).toHaveLength(232)
    expect(seen.slice(-2).sort()).toEqual(['site_null_a', 'site_null_b'])
    expect(seen.some((ref) => ref.startsWith('other_'))).toBe(false)
    expect(m.rpcCalls).toHaveLength(3)
  })

  it('rejects tampered cursors and cursors from another site filter, customer or tenant', async () => {
    m.invoices = Array.from({ length: 150 }, (_, i) => invoice(`site_${i}`, day(i), { customer: TARGET_CONTRACT }))
    const first = await list()
    const cursor = first!.headers.get('x-gridex-next-cursor')!
    expect(cursor).toBeTruthy()
    const tampered = cursor.slice(0, -2) + (cursor.endsWith('AA') ? 'BB' : 'AA')
    for (const bad of [tampered, 'anything', Buffer.from('{"orderValue":"x","id":"y"}').toString('base64url')]) {
      const response = await list(`?cursor=${encodeURIComponent(bad)}`)
      expect(response!.status).toBe(400)
      expect((await response!.json()).error.code).toBe('invalid_cursor')
    }
    // Same tenant, other date filter: the cursor is bound to the original filter.
    const otherFilter = await list(`?from_date=2026-01-01&cursor=${encodeURIComponent(cursor)}`)
    expect(otherFilter!.status).toBe(400)
    // Another tenant cannot reuse the cursor (and never sees the customer).
    m.company = 'company_other'
    const otherTenant = await list(`?cursor=${encodeURIComponent(cursor)}`)
    expect(otherTenant!.status).toBe(404)
    expect(m.rpcCalls).toHaveLength(1)
    const valid = await (async () => { m.company = COMPANY; return list(`?cursor=${encodeURIComponent(cursor)}`) })()
    expect(valid!.status).toBe(200)
    expect((await valid!.json()).invoices).toHaveLength(50)
  })
})


function siteContracts(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `a1000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    company_id: COMPANY,
    customer_id: CUSTOMER,
    customer_site_id: SITE,
  }))
}

it('shows the amount to pay only on an invoice with a deduction', async () => {
  m.invoices = [invoice('plain', day(1), { customer: TARGET_CONTRACT }), invoice('deducted', day(2), { customer: TARGET_CONTRACT }, { amount_to_pay: 40 })]
  const { invoices } = await (await list())!.json()
  expect(invoices.map((row: Row) => [row.entity_id, row.amount, row.amount_to_pay])).toEqual([['deducted', 100, 40], ['plain', 100, undefined]])
})

it('returns the invoice on the 3,301st contract with one bounded native page read', async () => {
  m.contracts = siteContracts(3301)
  m.invoices = [
    invoice('first_contract_invoice', day(1), { customer: String(m.contracts[0].id) }),
    invoice('last_contract_invoice', day(2), { legacy: String(m.contracts[3300].id) }),
  ]

  const response = (await list())!
  const body = await response.json()
  expect({ status: response.status, references: body.invoices?.map((row: Row) => row.entity_id) }).toEqual({
    status: 200,
    references: ['last_contract_invoice', 'first_contract_invoice'],
  })
  expect(response.headers.get('x-gridex-next-cursor')).toBeNull()
  expect(m.tableReads).toEqual(['customers', 'customer_sites', 'customer_invoices'])
  expect(requireIntegrationApiAccess).toHaveBeenCalledExactlyOnceWith(expect.any(NextRequest), ['customer_invoices.read'])
  expect(m.rpcCalls).toEqual([{
    method: 'POST',
    pathname: '/rest/v1/rpc/gridex_read_partner_site_invoice_page_v1',
    args: {
      p_company_id: COMPANY, p_customer_id: CUSTOMER, p_site_id: SITE,
      p_from_issued_at: null, p_until_issued_at: null, p_after_issued_at: null, p_after_id: null,
    },
  }])
  expect(logIntegrationApiRequest).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    statusCode: 200, metadata: expect.objectContaining({ operation: 'invoice.list' }),
  }))
})

it('continues an exact microsecond cursor across equal instants and null dates', async () => {
  m.contracts = siteContracts(51)
  const first = String(m.contracts[0].id)
  const second = String(m.contracts[50].id)
  const latest = '2026-06-01T01:00:00.123456+01:00'
  const older = '2026-06-01T00:00:00.123455Z'
  const newer = Array.from({ length: 99 }, (_, index) =>
    invoice(`newer_${index}`, `2026-07-01T${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}:00Z`, {
      customer: index % 2 ? first : second,
    }))
  m.invoices = [
    ...newer,
    invoice('latest_microsecond', latest, { customer: second }),
    invoice('tie_first_contract', older, { customer: first }),
    invoice('tie_second_contract', '2026-06-01T00:00:00.123455+00:00', { legacy: second }),
    invoice('null_issued', null, { customer: first }),
  ]
  const firstPage = (await list())!
  expect(firstPage.status).toBe(200)
  expect((await firstPage.json()).invoices.map((row: Row) => row.entity_id)).toEqual([
    ...Array.from({ length: 99 }, (_, i) => `newer_${98 - i}`),
    'latest_microsecond',
  ])
  const cursor = firstPage.headers.get('x-gridex-next-cursor')
  expect(cursor).toBeTruthy()
  const next = (await list(`?cursor=${encodeURIComponent(cursor!)}`))!
  expect(next.status).toBe(200)
  expect((await next.json()).invoices.map((row: Row) => row.entity_id)).toEqual([
    'tie_second_contract', 'tie_first_contract', 'null_issued',
  ])
  expect(next.headers.get('x-gridex-next-cursor')).toBeNull()
  expect(m.rpcCalls[1].args.p_after_issued_at).toBe(latest)
  expect(m.rpcCalls[1].args.p_after_id).toBe(m.invoices[99].id)
})

it.each([
  ['2026-10-25T00:30:00.123456+00:00', '2026-10-25T00:30:00.123456+00:00'],
  ['issued_at:null', null],
])('accepts a previously issued V1 cursor with pivot %s unchanged', async (orderValue, expectedAt) => {
  const dated = invoice('same_midnight_hour', '2026-10-25T00:30:00.123455+00:00', { customer: TARGET_CONTRACT })
  const undated = invoice('older_undated', null, { customer: TARGET_CONTRACT })
  const pivotId = 'e0000000-0000-4000-8000-000000000010'
  m.invoices = [dated, undated]
  const cursor = encodePortalCursor({
    companyId: COMPANY, customerId: CUSTOMER, resource: `partner_site_invoices:${SITE}::`,
    tuple: { id: pivotId, orderValue },
  })
  const response = (await list(`?cursor=${encodeURIComponent(cursor)}`))!
  expect(response.status).toBe(200)
  expect((await response.json()).invoices.map((row: Row) => row.entity_id)).toEqual(
    expectedAt ? ['same_midnight_hour', 'older_undated'] : ['older_undated'],
  )
  expect(m.rpcCalls[0].args).toMatchObject({ p_after_issued_at: expectedAt, p_after_id: pivotId })
})

it('preserves Stockholm midnight arguments for a same-day range', async () => {
  const response = (await list('?from_date=2026-10-25&to_date=2026-10-25'))!
  expect(response.status).toBe(200)
  expect(m.rpcCalls[0].args).toMatchObject({
    p_from_issued_at: '2026-10-24T22:00:00.000Z', p_until_issued_at: '2026-10-25T23:00:00.000Z',
  })
})

// API-54 (finding IDs, not masterplan register IDs)
it('rejects a reversed date range with 422 in the standard envelope before the invoice RPC', async () => {
  m.invoices = [invoice('within_original_window', '2026-10-25T12:00:00Z', { customer: TARGET_CONTRACT })]
  const reversed = (await list('?from_date=2026-10-26&to_date=2026-10-24'))!
  expect(reversed.status).toBe(422)
  const body = await reversed.json()
  expect(body).toMatchObject({
    error: { code: 'invoice_date_range_invalid', field: 'from_date', message: 'from_date must be on or before to_date.' },
  })
  expect(typeof body.request_id).toBe('string')
  expect(reversed.headers.get('x-request-id')).toBe(body.request_id)
  expect(reversed.headers.get('x-gridex-next-cursor')).toBeNull()
  expect(m.rpcCalls).toEqual([])
  expect(logIntegrationApiRequest).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 422, errorCode: 'invoice_date_range_invalid' }))
})

it('documents the reversed-range error in the served Partner OpenAPI', async () => {
  const path = ['openapi.json']
  const response = await GET(new NextRequest('https://example.invalid/api/partner/v1/openapi.json'), { params: Promise.resolve({ path }) })
  const operation = (await response.json()).paths['/customer/{customer_id}/site/{site_id}/invoice'].get
  expect(operation.responses['422'].description).toContain('invoice_date_range_invalid')
})

it.each([401, 403] as const)('keeps %i authorization before resolving customer, site or invoice', async (status) => {
  m.authFailure = status
  const response = (await list())!
  expect(response.status).toBe(status)
  expect(m.tableReads).toEqual([])
  expect(m.rpcCalls).toEqual([])
})

it('preserves site/customer mismatch and date validation before the invoice RPC', async () => {
  m.siteCustomer = 'different_customer'
  const wrongSite = (await list())!
  expect(wrongSite.status).toBe(404)
  expect((await wrongSite.json()).error.code).toBe('site_not_found')
  m.siteCustomer = CUSTOMER
  const badDate = (await list('?from_date=2026-13-01'))!
  expect(badDate.status).toBe(422)
  expect(m.rpcCalls).toEqual([])
})

it.each(['timeout', 'missing RPC', 'null result', 'malformed row', 'too many rows', 'duplicate row'])(
  'uses the existing 500 envelope for %s without giving a partial page',
  async (failure) => {
    const row = invoice('owned', day(1), { customer: TARGET_CONTRACT })
    switch (failure) {
      case 'timeout': m.rpcReply = { status: 500, data: { code: '57014', message: 'query cancelled' } }; break
      case 'missing RPC': m.rpcReply = { status: 404, data: { code: 'PGRST202', message: 'RPC not found' } }; break
      case 'null result': m.rpcReply = { status: 200, data: null }; break
      case 'malformed row': m.rpcReply = { status: 200, data: [{ id: row.id }] }; break
      case 'too many rows': m.rpcReply = { status: 200, data: Array(102).fill(row) }; break
      case 'duplicate row': m.rpcReply = { status: 200, data: [row, row] }; break
    }
    const response = (await list())!
    expect(response.status).toBe(500)
    const body = await response.json()
    expect(body.error.code).toBe('partner_api_internal_error')
    expect(body).not.toHaveProperty('invoices')
    expect(response.headers.get('x-gridex-next-cursor')).toBeNull()
    expect(m.rpcCalls).toHaveLength(1)
  },
)
