// Samlad åtgärdsplan 13 (3v) and AVT-060: the website quote shows the earliest
// supply start a consumer really gets (the day after the 14-day withdrawal
// period, signing today) unless early start is requested, and every discount
// line says how long the discount lasts. No invoice fee line is invented.
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const m = vi.hoisted(() => ({ row: null as Row | null, calls: 0, failNext: false, failDelete: false, calculate: vi.fn<() => Promise<unknown>>(), inputs: [] as Row[] }))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/audit/actionLogger', () => ({ scheduleUsageEvent: vi.fn(async () => undefined) }))
vi.mock('@/lib/integrations/apiAuth', () => ({
  logIntegrationApiRequest: vi.fn(async () => undefined),
  currentIntegrationApiResponseContext: vi.fn(() => null),
  requireIntegrationApiAccess: vi.fn(async () => ({
    ok: true,
    client: { id: 'client_synthetic', company_id: 'company_synthetic', metadata: {} },
    context: { companyId: 'company_synthetic', correlationId: 'correlation_synthetic' },
    rateLimit: { limit: 120, remaining: 119, resetAt: null },
  })),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  if (table !== 'integration_api_write_idempotency') throw Error(`unexpected table ${table}`)
  let action = 'read'
  let payload: Row = {}
  const filters: Row = {}
  const matches = () => Boolean(m.row) && Object.entries(filters).every(([key, value]) => m.row![key] === value)
  const terminal = async () => {
    if (action === 'insert') {
      if (m.row) return { data: null, error: { code: '23505' } }
      m.row = { ...payload, id: 'ledger_synthetic' }
      return { data: { id: 'ledger_synthetic' }, error: null }
    }
    if (action === 'update') {
      if (!matches()) return { data: null, error: null }
      Object.assign(m.row!, payload)
      return { data: { id: 'ledger_synthetic' }, error: null }
    }
    if (action === 'delete') {
      if (m.failDelete) return { data: null, error: { code: '08006' } }
      if (!matches()) return { data: null, error: null }
      const id = m.row!.id
      m.row = null
      return { data: { id }, error: null }
    }
    return { data: matches() ? m.row : null, error: null }
  }
  const builder = {
    insert(value: Row) { action = 'insert'; payload = value; return builder },
    update(value: Row) { action = 'update'; payload = value; return builder },
    delete() { action = 'delete'; return builder },
    select() { return builder },
    eq(key: string, value: unknown) { filters[key] = value; return builder },
    maybeSingle: terminal,
    then(resolve: (value: unknown) => unknown) { return terminal().then(resolve) },
  }
  return builder
} } }))
vi.mock('@/lib/pricing/offerQuote', async (original) => {
  const actual = await original<typeof import('@/lib/pricing/offerQuote')>()
  return {
    ...actual,
    calculateOfferQuote: async (input: Row) => {
      m.calls += 1
      m.inputs.push(input)
      if (m.calculate.getMockImplementation()) return m.calculate()
      if (m.failNext) { m.failNext = false; throw new Error('synthetic transient failure') }
      throw new actual.OfferQuoteError('Erbjudandet hittades inte.', 'offer_not_found', 404, 'offer_reference')
    },
  }
})

import { POST } from '@/app/api/v1/website/quote/route'
import { websiteQuoteEarliestStart } from '@/lib/pricing/websiteQuoteStart'
import { projectPublicWebsiteQuoteData } from '@/lib/pricing/publicWebsiteQuote'

let keyCounter = 0
function quote(fields: Row, prefer?: string) {
  keyCounter += 1
  return POST(new NextRequest('https://api.example.invalid/api/v1/website/quote', {
    method: 'POST',
    headers: {
      'idempotency-key': `synthetic_start_key_${String(keyCounter).padStart(4, '0')}`,
      'content-type': 'application/json',
      ...(prefer ? { prefer } : {}),
    },
    body: JSON.stringify({
      offer_reference: 'offer_a', resolution_id: '11111111-1111-4111-8111-111111111111', annual_consumption_kwh: 5000,
      invoice_delivery_method: 'email', selected_component_references: [], site_count: 1, ...fields,
    }),
  }))
}

function calculated(): Row {
  return {
    quote_reference: 'quote_a', offer_reference: 'offer_a', valid_until: '2030-01-01T00:00:00Z',
    offer: { contract_type: 'variable_monthly' },
    input: { resolution_id: '11111111-1111-4111-8111-111111111111', price_area: 'SE3' },
    price_option_reference: 'standard', invoice_delivery_method: 'email', site_count: 1, warnings: [],
    lines: [
      { component_code: 'monthly_fee', name: 'Fast månadsavgift', quantity: 1, unit: 'sek_month', calculation_type: 'fixed_monthly', amount_ex_vat: 39, metadata: {} },
      { component_code: 'campaign_discount', name: 'Kampanjrabatt Vinter', quantity: 5000 / 12, unit: 'ore_per_kwh', calculation_type: 'discount_per_kwh', amount_ex_vat: -41.67,
        metadata: { component_type: 'campaign_discount', duration_months: 6, starts_on_mode: 'contract_start', campaign_name: 'Vinter', campaign_code: 'VINTER26', lifecycle: 'limited_campaign', input_unit: 'ore_per_kwh' } },
    ],
  }
}

// Friday 18 December 2026, 10:00 Swedish time. Day 14 is Friday 1 January
// (nyårsdagen) -> Monday 4 January; supply from Tuesday 5 January.
const NOW = new Date('2026-12-18T09:00:00Z')

beforeEach(() => {
  m.row = null; m.calls = 0; m.inputs = []; m.calculate.mockReset()
  m.calculate.mockImplementation(async () => calculated())
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('earliest start rule', () => {
  it('a consumer without early start: the day after the withdrawal period', () => {
    const start = websiteQuoteEarliestStart({ customerType: 'private', now: NOW })
    expect(start).toMatchObject({
      date: '2027-01-05', basis: 'withdrawal_period', market_earliest_date: '2027-01-01',
      withdrawal_period_last_day: '2027-01-04', withdrawal_earliest_date: '2027-01-05', withdrawal_applies: 'yes', early_start_requested: false,
    })
    expect(start.note).toContain('2027-01-05')
  })
  it('a consumer with early start: the market lead time', () => {
    expect(websiteQuoteEarliestStart({ customerType: 'private', earlyStartRequested: true, now: NOW }))
      .toMatchObject({ date: '2027-01-01', basis: 'market_lead_time', withdrawal_earliest_date: null })
  })
  it('a business: the market date, with the sole-trader date as information', () => {
    const start = websiteQuoteEarliestStart({ customerType: 'business', now: NOW })
    expect(start).toMatchObject({ date: '2027-01-01', basis: 'market_lead_time', withdrawal_applies: 'sole_trader_only', withdrawal_earliest_date: '2027-01-05' })
    expect(start.note).toContain('enskild firma')
  })
})

describe('POST /api/v1/website/quote', () => {
  it('Prefer earliest-switch-start quotes a consumer from the day after the withdrawal period', async () => {
    const response = await quote({ customer_type: 'private' }, 'earliest-switch-start')
    expect(response.status).toBe(201)
    expect(m.inputs[0].startDate).toBe('2027-01-05')
    const body = await response.json()
    expect(body.data.earliest_start).toMatchObject({ date: '2027-01-05', basis: 'withdrawal_period' })
  })

  it('an explicit early-start request quotes from the market date', async () => {
    const response = await quote({ customer_type: 'private', early_start_requested: true }, 'earliest-switch-start')
    expect(response.status).toBe(201)
    expect(m.inputs[0].startDate).toBe('2027-01-01')
    expect((await response.json()).data.earliest_start).toMatchObject({ date: '2027-01-01', early_start_requested: true })
  })

  it('a requested date inside the withdrawal period is quoted with a warning', async () => {
    const response = await quote({ customer_type: 'private', start_date: '2027-01-02' })
    const body = await response.json()
    expect(m.inputs[0].startDate).toBe('2027-01-02')
    expect(body.data.warnings.join(' ')).toContain('tidigaste möjliga start 2027-01-05')
  })

  it('refuses a non-boolean early_start_requested', async () => {
    const response = await quote({ customer_type: 'private', early_start_requested: 'yes' })
    expect(response.status).toBe(400)
    expect((await response.json()).error).toMatchObject({ code: 'invalid_early_start_requested', field: 'early_start_requested' })
  })

  it('discount lines carry their period and campaign, and no invoice fee line appears', async () => {
    const body = await (await quote({ customer_type: 'private' })).json()
    const discount = body.data.lines.find((line: Row) => line.component_code === 'campaign_discount')
    expect(discount.discount_period).toEqual({
      duration_months: 6, starts_on_mode: 'contract_start', campaign_name: 'Vinter', campaign_code: 'VINTER26',
      text: 'i 6 månader räknat från den månad leveransen startar, därefter gäller avtalets pris utan rabatt',
    })
    expect(body.data.lines.find((line: Row) => line.component_code === 'monthly_fee').discount_period).toBeUndefined()
    expect(JSON.stringify(body.data.lines)).not.toMatch(/invoice_fee|fakturaavgift/i)
  })

  it('a replay keeps the earliest start and discount period', async () => {
    const first = calculated()
    const projected = projectPublicWebsiteQuoteData({ ...first, earliest_start: websiteQuoteEarliestStart({ customerType: 'private', now: NOW }) })
    const again = projectPublicWebsiteQuoteData(projected)
    expect(again.earliest_start).toEqual(projected.earliest_start)
    expect(again.lines).toEqual(projected.lines)
  })
})
