// API-49, API-54 (finding IDs, not masterplan register IDs)
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>

const fx = vi.hoisted(() => ({
  invoices: [] as Row[],
  invoiceReads: [] as URL[],
  log: vi.fn(),
  access: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/integrations/apiAuth', async (original) => ({
  ...await original<typeof import('@/lib/integrations/apiAuth')>(),
  requireIntegrationApiAccess: fx.access,
  logIntegrationApiRequest: fx.log,
}))
vi.mock('@/lib/supabase/service', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  return {
    supabaseService: createClient('https://database.synthetic.example', 'synthetic-key', {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { fetch: postgrest },
    }),
  }
})

const COMPANY = '10000000-0000-4000-8000-000000000001'
const OTHER_COMPANY = '10000000-0000-4000-8000-000000000009'
const CUSTOMER = '10000000-0000-4000-8000-000000000002'
const OTHER_CUSTOMER = '10000000-0000-4000-8000-000000000003'

// ---- Minimal PostgREST evaluator for the operators used by the compat invoice list ----
function micros(value: string): bigint {
  const fraction = value.match(/\.(\d+)(?=Z|[+-])/)?.[1] ?? ''
  return BigInt(Date.parse(value)) * BigInt(1000) + BigInt(fraction.slice(3, 6).padEnd(3, '0'))
}
function unquote(value: string) {
  return value.startsWith('"') && value.endsWith('"') ? value.slice(1, -1) : value
}
function compare(column: string, left: unknown, right: string): number {
  if (column === 'issued_at') {
    const delta = micros(String(left)) - micros(right)
    return delta < BigInt(0) ? -1 : delta > BigInt(0) ? 1 : 0
  }
  return String(left) < right ? -1 : String(left) > right ? 1 : 0
}
function evalCondition(row: Row, column: string, op: string, raw: string): boolean {
  const value = unquote(raw)
  const cell = row[column]
  switch (op) {
    case 'is': return value === 'null' ? cell === null : false
    case 'in': return cell !== null && value.slice(1, -1).split(',').map(unquote).includes(String(cell))
    case 'eq': return cell !== null && compare(column, cell, value) === 0
    case 'lt': return cell !== null && compare(column, cell, value) < 0
    case 'gte': return cell !== null && compare(column, cell, value) >= 0
    default: throw new Error(`Unsupported operator ${op}`)
  }
}
function splitTopLevel(input: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quoted = false
  let current = ''
  for (const char of input) {
    if (char === '"') quoted = !quoted
    if (!quoted && char === '(') depth += 1
    if (!quoted && char === ')') depth -= 1
    if (!quoted && depth === 0 && char === ',') { parts.push(current); current = ''; continue }
    current += char
  }
  if (current) parts.push(current)
  return parts
}
function evalTree(row: Row, expression: string): boolean {
  const logical = /^(and|or)\((.*)\)$/.exec(expression)
  if (logical) {
    const results = splitTopLevel(logical[2]).map((part) => evalTree(row, part))
    return logical[1] === 'and' ? results.every(Boolean) : results.some(Boolean)
  }
  const match = /^([a-z_]+)\.([a-z]+)\.(.*)$/.exec(expression)
  if (!match) throw new Error(`Unparsable filter ${expression}`)
  return evalCondition(row, match[1], match[2], match[3])
}

async function postgrest(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : String(input))
  expect(init?.method ?? 'GET').toBe('GET')
  expect(url.searchParams.get('company_id')).toBe(`eq.${COMPANY}`)
  const table = url.pathname.split('/').at(-1)
  if (table === 'customers') return Response.json([{ id: CUSTOMER, customer_reference: 'customer_public' }])
  if (table !== 'customer_invoices') throw new Error(`Unexpected synthetic read ${url.pathname}`)
  fx.invoiceReads.push(url)
  let rows = [...fx.invoices]
  for (const [key, value] of url.searchParams) {
    if (['select', 'order', 'limit'].includes(key)) continue
    if (key === 'or') { rows = rows.filter((row) => evalTree(row, `or${value}`)); continue }
    const dot = value.indexOf('.')
    rows = rows.filter((row) => evalCondition(row, key, value.slice(0, dot), value.slice(dot + 1)))
  }
  const order = (url.searchParams.get('order') ?? '').split(',').filter(Boolean)
  rows.sort((left, right) => {
    for (const term of order) {
      const [column, direction, nulls] = term.split('.')
      const a = left[column]
      const b = right[column]
      if (a === null || b === null) {
        if (a === b) continue
        const nullsLast = nulls === 'nullslast' || (nulls === undefined && direction !== 'desc')
        return (a === null) === nullsLast ? 1 : -1
      }
      const result = compare(column, a, String(b))
      if (result !== 0) return direction === 'desc' ? -result : result
    }
    return 0
  })
  const limit = url.searchParams.get('limit')
  if (limit) rows = rows.slice(0, Number(limit))
  const columns = (url.searchParams.get('select') ?? '').split(',')
  return Response.json(rows.map((row) => Object.fromEntries(columns.map((column) => [column, row[column] ?? null]))))
}
// ---- end evaluator ----

import { GET } from '@/app/api/partner/v1/[[...path]]/route'
import { encodePortalCursor } from '@/lib/customer-portal/keysetPagination'

let seq = 0
function invoice(issuedAt: string | null, extra: Row = {}): Row {
  seq += 1
  const n = String(seq).padStart(12, '0')
  return {
    id: `e0000000-0000-4000-8000-${n}`,
    company_id: COMPANY, customer_id: CUSTOMER,
    invoice_reference: `inv_${n}`, invoice_number: `F${n}`,
    period_start: '2026-01-01', period_end: '2026-01-31', amount_inc_vat: 100, currency: 'SEK',
    due_date: '2026-02-28', issued_at: issuedAt, paid_at: null, status: 'issued',
    ...extra,
  }
}

async function list(query = '') {
  const path = ['customers', 'customer_public', 'invoices']
  return GET(new NextRequest(`https://app.synthetic.example/api/partner/v1/${path.join('/')}${query}`), {
    params: Promise.resolve({ path }),
  })
}

async function walk(query = '') {
  const seen: string[] = []
  let cursor: string | null = null
  let pages = 0
  do {
    const separator = query ? '&' : '?'
    const response = await list(cursor ? `${query}${separator}cursor=${encodeURIComponent(cursor)}` : query)
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.invoices.length).toBeLessThanOrEqual(100)
    seen.push(...body.data.invoices.map((row: Row) => String(row.invoice_reference)))
    cursor = response.headers.get('x-gridex-next-cursor')
    pages += 1
    expect(pages).toBeLessThan(20)
  } while (cursor)
  return { seen, pages }
}

beforeEach(() => {
  seq = 0
  fx.invoices = []
  fx.invoiceReads = []
  vi.clearAllMocks()
  fx.log.mockResolvedValue(undefined)
  fx.access.mockResolvedValue({ ok: true, client: { id: 'synthetic', company_id: COMPANY } })
})

describe('API-49 compatibility customer invoice list continuation', () => {
  it('walks more than 100 invoices with same-instant ties and undated invoices without loss or repetition', async () => {
    const tie = '2026-10-25T00:30:00.123456+00:00'
    for (let i = 0; i < 120; i += 1) fx.invoices.push(invoice(tie))
    for (let i = 0; i < 90; i += 1) fx.invoices.push(invoice(new Date(Date.UTC(2026, 0, 1) + i * 3_600_000).toISOString()))
    for (let i = 0; i < 15; i += 1) fx.invoices.push(invoice(null))
    fx.invoices.push(invoice('2026-05-01T00:00:00Z', { status: 'draft' }))
    fx.invoices.push(invoice('2026-05-01T00:00:00Z', { customer_id: OTHER_CUSTOMER }))
    fx.invoices.push(invoice('2026-05-01T00:00:00Z', { company_id: OTHER_COMPANY }))

    const first = await list()
    expect(first.status).toBe(200)
    expect((await first.json()).data.invoices).toHaveLength(100)
    expect(first.headers.get('x-gridex-next-cursor')).toBeTruthy()

    const { seen, pages } = await walk()
    expect(pages).toBe(3)
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen).toHaveLength(225)
    const expected = fx.invoices
      .filter((row) => row.status === 'issued' && row.customer_id === CUSTOMER && row.company_id === COMPANY)
      .map((row) => String(row.invoice_reference))
    expect([...seen].sort()).toEqual([...expected].sort())
    // Undated invoices are last; the dated ones are newest first.
    expect(seen.slice(-15).every((ref) => fx.invoices.find((row) => row.invoice_reference === ref)?.issued_at === null)).toBe(true)
  })

  it('keeps the first page identical to the uncapped V1 shape and omits the cursor when everything fits', async () => {
    for (let i = 0; i < 3; i += 1) fx.invoices.push(invoice(`2026-0${i + 1}-15T10:00:00Z`))
    const response = await list()
    expect(response.status).toBe(200)
    expect(response.headers.get('x-gridex-next-cursor')).toBeNull()
    const body = await response.json()
    expect(body.data.invoices.map((row: Row) => row.invoice_reference)).toEqual(['inv_000000000003', 'inv_000000000002', 'inv_000000000001'])
    expect(Object.keys(body.data.invoices[0]).sort()).toEqual([
      'amount', 'currency', 'due_date', 'invoice_date', 'invoice_number', 'invoice_reference', 'paid_at', 'period_end', 'period_start', 'status',
    ])
    expect(body.data.invoices[0]).not.toHaveProperty('id')
  })

  it('binds the cursor to the date filter and rejects a foreign or tampered cursor with 400 invalid_cursor', async () => {
    for (let i = 0; i < 130; i += 1) fx.invoices.push(invoice(new Date(Date.UTC(2026, 2, 1) + i * 3_600_000).toISOString()))
    const first = await list('?from_date=2026-03-01')
    const cursor = first.headers.get('x-gridex-next-cursor')!
    expect(cursor).toBeTruthy()

    const otherFilter = await list(`?from_date=2026-03-02&cursor=${encodeURIComponent(cursor)}`)
    expect(otherFilter.status).toBe(400)
    expect(await otherFilter.json()).toMatchObject({ error: { code: 'invalid_cursor', field: 'cursor' } })

    const foreign = encodePortalCursor({
      companyId: OTHER_COMPANY, customerId: CUSTOMER, resource: 'partner_customer_invoices::',
      tuple: { id: 'e0000000-0000-4000-8000-000000000001', orderValue: '2026-03-01T00:00:00Z' },
    })
    const foreignResponse = await list(`?cursor=${encodeURIComponent(foreign)}`)
    expect(foreignResponse.status).toBe(400)

    const tampered = await list(`?cursor=${encodeURIComponent(`${cursor.slice(0, -2)}AA`)}`)
    expect(tampered.status).toBe(400)
    expect(fx.log).toHaveBeenCalledWith(expect.objectContaining({ statusCode: 400, errorCode: 'invalid_cursor' }))
  })

  it('continues inside the date filter only', async () => {
    for (let i = 0; i < 300; i += 1) fx.invoices.push(invoice(new Date(Date.UTC(2026, 2, 1) + i * 1_800_000).toISOString()))
    for (let i = 0; i < 20; i += 1) fx.invoices.push(invoice(null))
    const { seen, pages } = await walk('?from_date=2026-03-02&to_date=2026-03-05')
    expect(pages).toBe(2)
    const expected = fx.invoices.filter((row) => {
      if (row.issued_at === null) return false
      const at = Date.parse(String(row.issued_at))
      return at >= Date.parse('2026-03-01T23:00:00Z') && at < Date.parse('2026-03-05T23:00:00Z')
    }).map((row) => String(row.invoice_reference))
    expect([...seen].sort()).toEqual([...expected].sort())
  })
})

describe('API-54 variant on the compatibility customer invoice list', () => {
  it('rejects a reversed date range with 422 before reading invoices', async () => {
    const response = await list('?from_date=2026-11-03&to_date=2026-11-02')
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ error: { code: 'invoice_date_range_invalid', field: 'from_date' } })
    expect(fx.invoiceReads).toEqual([])
  })

  it('keeps malformed dates at 422 invalid_date', async () => {
    const response = await list('?from_date=2026-02-30')
    expect(response.status).toBe(422)
    expect(await response.json()).toMatchObject({ error: { code: 'invalid_date' } })
  })
})
