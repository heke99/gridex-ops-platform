// ops-api-review: F7
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { postgrestOr, sortRows } from './helpers/postgrestOrFilter'

type Row = Record<string, unknown>
const m = vi.hoisted(() => ({
  invoices: [] as Record<string, unknown>[],
  contracts: [] as Record<string, unknown>[],
  limits: [] as number[],
  contractCap: 1000,
  contractPages: [] as number[],
  invoiceFilterSizes: [] as number[],
  invoiceResponses: 0,
  secondInvoicePage: undefined as { data: Row[] | null; error: unknown } | undefined,
  secondContractPage: undefined as { data: Row[] | null; error: unknown } | undefined,
  company: 'company_synthetic',
}))

vi.mock('@/lib/integrations/apiAuth', () => ({
  requireIntegrationApiAccess: vi.fn(async () => ({ ok: true, client: { id: 'client_synthetic', company_id: m.company } })),
  logIntegrationApiRequest: vi.fn(async () => {}),
}))

function databaseInstant(value: string | null | undefined) {
  if (value == null) return value
  const fraction = value.match(/\.(\d+)(?=Z|[+-])/)?.[1] ?? ''
  return `t${Date.parse(value)}${fraction.slice(3).padEnd(3, '0')}`
}

function invoiceFilter(expression: string) {
  const filter = postgrestOr(expression.replace(
    /(issued_at\.(?:lt|eq)\.)([^,()]+)/g,
    (_match, operator, value: string) => operator + databaseInstant(value),
  ))
  return (row: Row) => filter({ ...row, issued_at: databaseInstant(row.issued_at as string | null) })
}

vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from(table: string) {
      const filters: Array<(row: Row) => boolean> = []
      const orders: Array<{ column: string; ascending: boolean; nullsFirst?: boolean }> = []
      let limit = Infinity
      const customer = { id: 'c0000000-0000-4000-8000-000000000001', company_id: 'company_synthetic', customer_reference: 'customer_public', customer_type: 'private' }
      const site = { id: 's0000000-0000-4000-8000-000000000001', company_id: 'company_synthetic', customer_id: customer.id, facility_reference: 'site_public', site_type: 'consumption' }
      const builder: Record<string, unknown> = {
        select: () => builder,
        eq: (k: string, v: unknown) => { filters.push((row) => row[k] === v); return builder },
        gt: (k: string, v: string) => { filters.push((row) => String(row[k]) > v); return builder },
        gte: (k: string, v: string) => { filters.push((row) => row[k] !== null && new Date(String(row[k])) >= new Date(v)); return builder },
        lte: (k: string, v: string) => { filters.push((row) => row[k] !== null && String(row[k]) <= v); return builder },
        in: (k: string, values: unknown[]) => { filters.push((row) => values.includes(row[k])); return builder },
        lt: (k: string, v: string) => { filters.push((row) => row[k] !== null && new Date(String(row[k])) < new Date(v)); return builder },
        or: (expression: string) => {
          m.invoiceFilterSizes.push(new URLSearchParams({ or: expression }).toString().length)
          filters.push(invoiceFilter(expression))
          return builder
        },
        order: (column: string, options?: { ascending?: boolean; nullsFirst?: boolean }) => { orders.push({ column, ascending: options?.ascending ?? true, nullsFirst: options?.nullsFirst }); return builder },
        limit: (n: number) => { limit = n; if (table === 'customer_invoices') m.limits.push(n); return builder },
        async maybeSingle() {
          const row = table === 'customers' ? customer : site
          return { data: filters.every((f) => f(row)) ? row : null, error: null }
        },
        then(resolve: (v: unknown) => unknown) {
          if (table === 'customer_contracts') {
            const rows = sortRows(m.contracts.filter((row) => filters.every((f) => f(row))), orders)
              .slice(0, Math.min(limit, m.contractCap))
            m.contractPages.push(rows.length)
            const reply = m.contractPages.length === 2 ? m.secondContractPage : undefined
            return Promise.resolve(reply ?? { data: rows, error: null }).then(resolve)
          }
          m.invoiceResponses += 1
          if (m.invoiceResponses === 2 && m.secondInvoicePage) return Promise.resolve(m.secondInvoicePage).then(resolve)
          const candidates = m.invoices.filter((row) => filters.every((f) => f(row)))
          const original = new Map(candidates.map((row) => [row.id, row]))
          const rows = sortRows(candidates.map((row) => ({ ...row, issued_at: databaseInstant(row.issued_at as string | null) })), orders)
            .slice(0, limit).map((row) => original.get(row.id))
          return Promise.resolve({ data: rows, error: null }).then(resolve)
        },
      }
      return builder
    },
  },
}))

import { GET } from '@/app/api/partner/v1/[[...path]]/route'

const SITE = 's0000000-0000-4000-8000-000000000001'
const CUSTOMER = 'c0000000-0000-4000-8000-000000000001'
const TARGET_CONTRACT = 'a0000000-0000-4000-8000-000000000001'
const LEGACY_CONTRACT = 'a0000000-0000-4000-8000-000000000002'
const OTHER_CONTRACT = 'b0000000-0000-4000-8000-000000000001'
let seq = 0
function invoice(ref: string, issuedAt: string | null, contract: { customer?: string | null; legacy?: string | null }, extra: Row = {}): Row {
  seq += 1
  return {
    id: `e0000000-0000-4000-8000-${String(seq).padStart(12, '0')}`,
    company_id: 'company_synthetic', customer_id: CUSTOMER,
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
  seq = 0
  m.limits = []
  m.contractCap = 1000
  m.contractPages = []
  m.invoiceFilterSizes = []
  m.invoiceResponses = 0
  m.secondInvoicePage = undefined
  m.secondContractPage = undefined
  m.company = 'company_synthetic'
  m.contracts = [
    { id: TARGET_CONTRACT, company_id: 'company_synthetic', customer_id: CUSTOMER, customer_site_id: SITE },
    { id: LEGACY_CONTRACT, company_id: 'company_synthetic', customer_id: CUSTOMER, customer_site_id: SITE },
    { id: OTHER_CONTRACT, company_id: 'company_synthetic', customer_id: CUSTOMER, customer_site_id: 'other-site' },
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
    expect(m.limits.every((n) => n === 101)).toBe(true)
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
    expect([400, 404]).toContain(otherTenant!.status)
    const valid = await (async () => { m.company = 'company_synthetic'; return list(`?cursor=${encodeURIComponent(cursor)}`) })()
    expect(valid!.status).toBe(200)
    expect((await valid!.json()).invoices).toHaveLength(50)
  })
})


function siteContracts(count: number) {
  return Array.from({ length: count }, (_, index) => ({
    id: `a1000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
    company_id: 'company_synthetic',
    customer_id: CUSTOMER,
    customer_site_id: SITE,
  }))
}

it('finds an own-site invoice behind the 1000-contract API cap with bounded query filters', async () => {
  m.contracts = siteContracts(1001)
  m.invoices = [
    invoice('first_contract_invoice', day(1), { customer: String(m.contracts[0].id) }),
    invoice('last_contract_invoice', day(2), { legacy: String(m.contracts[1000].id) }),
  ]

  const response = (await list())!
  const body = await response.json()
  expect({ status: response.status, references: body.invoices?.map((row: Row) => row.entity_id) }).toEqual({
    status: 200,
    references: ['last_contract_invoice', 'first_contract_invoice'],
  })
  expect(response.headers.get('x-gridex-next-cursor')).toBeNull()
  expect(m.contractPages).toEqual([250, 250, 250, 250, 1, 0])
  expect(m.limits).toEqual(Array(21).fill(101))
  expect(Math.max(...m.invoiceFilterSizes)).toBeLessThan(4200)
})

it('merges short contract pages across the precise cursor, equal instants and null dates', async () => {
  m.contractCap = 23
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
  expect(m.contractPages).toEqual([23, 23, 5, 0])
  expect(m.limits).toEqual([101, 101])
  const cursor = firstPage.headers.get('x-gridex-next-cursor')
  expect(cursor).toBeTruthy()
  const next = (await list(`?cursor=${encodeURIComponent(cursor!)}`))!
  expect(next.status).toBe(200)
  expect((await next.json()).invoices.map((row: Row) => row.entity_id)).toEqual([
    'tie_second_contract', 'tie_first_contract', 'null_issued',
  ])
  expect(next.headers.get('x-gridex-next-cursor')).toBeNull()
})

it.each(['transport error', 'missing page', 'nonprogressing page'])('fails closed on a contract %s before reading invoices', async (failure) => {
  m.contractCap = 1
  m.contracts = siteContracts(2)
  if (failure === 'transport error') m.secondContractPage = { data: null, error: { code: '57014' } }
  if (failure === 'missing page') m.secondContractPage = { data: null, error: null }
  if (failure === 'nonprogressing page') m.secondContractPage = { data: [m.contracts[0]], error: null }
  m.invoices = [invoice('owned', day(1), { customer: String(m.contracts[0].id) })]

  const response = (await list())!
  expect(response.status).toBe(500)
  expect((await response.json()).error.code).toBe('partner_api_internal_error')
  expect(m.contractPages).toEqual([1, 1])
  expect(m.limits).toEqual([])
})

it('fails explicitly at the contract read budget instead of reporting an incomplete invoice page', async () => {
  m.contractCap = 1
  m.contracts = siteContracts(65)
  const response = (await list())!

  expect(response.status).toBe(500)
  expect((await response.json()).error.code).toBe('partner_api_internal_error')
  expect(m.contractPages).toEqual(Array(64).fill(1))
  expect(m.limits).toEqual([])
})


it('fails explicitly if complete discovery would require too many invoice batches', async () => {
  m.contracts = siteContracts(3151)
  const response = (await list())!

  expect(response.status).toBe(500)
  expect((await response.json()).error.code).toBe('partner_api_internal_error')
  expect(m.contractPages).toEqual([...Array(12).fill(250), 151])
  expect(m.limits).toEqual([])
})

it.each(['read error', 'duplicate row'])('rejects a %s across invoice batches without a partial result', async (failure) => {
  m.contracts = siteContracts(51)
  const first = invoice('owned', day(1), { customer: String(m.contracts[0].id) })
  m.invoices = [first]
  m.secondInvoicePage = failure === 'read error'
    ? { data: null, error: { code: '57014' } }
    : { data: [first], error: null }

  const response = (await list())!
  expect(response.status).toBe(500)
  const body = await response.json()
  expect(body.error.code).toBe('partner_api_internal_error')
  expect(body).not.toHaveProperty('invoices')
  expect(response.headers.get('x-gridex-next-cursor')).toBeNull()
})
