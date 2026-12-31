// Uppskattad förbrukning: handräknade belopp, delmånad, månad med byte till vintertid och kund utan historik.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const ports = vi.hoisted(() => ({ rpc: vi.fn(), estimate: vi.fn(), request: vi.fn(), price: vi.fn() }))
vi.mock('@/lib/supabase/service', () => {
  const query: Record<string, unknown> = {}
  for (const name of ['select', 'eq', 'is', 'order']) query[name] = () => query
  query.maybeSingle = async () => ({ data: { metering_point_id: 'EAN' }, error: null })
  query.limit = async () => ({ data: [], error: null })
  return { supabaseService: { rpc: ports.rpc, from: () => query } }
})
vi.mock('@/lib/onboarding/infoRequests', () => ({ createCustomerInfoRequest: ports.request }))
vi.mock('@/lib/ediel/inboundCases', () => ({ parseInboundProdatBusinessData: vi.fn() }))
vi.mock('@/lib/pricing/engine', () => ({ calculatePricingPreviewForUnderlay: ports.price }))
vi.mock('@/lib/billing/consumptionEstimate', async (original) => {
  const actual = await original<typeof import('@/lib/billing/consumptionEstimate')>()
  return { ...actual, estimateMissingConsumption: async (input: { windows: never[]; stepMs: number; annualKwh: number | null }) =>
    actual.estimateFromHistory({ ...input, history: [] }) }
})

import { estimateFromHistory, missingWindows } from '@/lib/billing/consumptionEstimate'
import { correctionAmounts, saveEstimateCorrections } from '@/lib/billing/estimateCorrections'
import { prepareConsumptionEstimate } from '@/lib/billing/estimatedConsumption'
import { estimateCorrectionLines, type OpenEstimateCorrection } from '@/lib/pricing/estimateCorrectionLines'
import { finalizePricingPreview } from '@/lib/pricing/pricePreviewBuilder'
import { stockholmMonthBounds } from '@/lib/time/stockholm'

const HOUR = 3_600_000
const correction = (extra: Partial<OpenEstimateCorrection> = {}): OpenEstimateCorrection => ({ correctionId: 'c', originalUnderlayId: 'u', revision: 1,
  billingMonth: '2026-11', billedKwh: '300', actualKwh: '240', partlyApplied: false, vatRate: 0.25, remainingExVat: -60, ...extra })
const line = (amountExVat: number, vatRate = 0.25, metadata = {}) => ({ lineType: 'x', description: 'El', quantity: 1, unit: 'st', unitPriceExVat: amountExVat,
  amountExVat, vatRate, vatAmount: 0, amountIncVat: 0, sortOrder: 1, metadata })
const invoice = (base: number, corrections: OpenEstimateCorrection[]) => {
  const lines = [line(base)]
  return finalizePricingPreview({ lines: [...lines, ...estimateCorrectionLines(corrections, finalizePricingPreview({ lines }).totalIncVat)] })
}

describe('rättelsen på nästa faktura', () => {
  it('avdrag: 300 kWh fakturerade, 240 kWh verkliga, 1 kr per kWh', () => {
    expect(correctionAmounts([line(240), line(49)], [line(300), line(49)])).toEqual([{ vatRate: 0.25, amountExVat: -60 }])
    const result = invoice(400, [correction()])
    // 400 − 60 = 340 exkl. moms, moms 85, totalt 425.
    expect(result).toMatchObject({ totalExVat: 340, vatAmount: 85, totalIncVat: 425 })
    expect(result.lines[1]).toMatchObject({ amountExVat: -60, vatAmount: -15, amountIncVat: -75 })
    expect(result.lines[1].description.replace(/−/g, '-')).toBe('Rättelse för november 2026: uppskattad 300 kWh, verklig 240 kWh, skillnad -60 kWh')
  })

  it('tillägg: 300 kWh fakturerade, 350 kWh verkliga', () => {
    expect(invoice(400, [correction({ actualKwh: '350', remainingExVat: 50 })])).toMatchObject({ totalExVat: 450, vatAmount: 112.5, totalIncVat: 562.5 })
  })

  it('periodens egen momssats behålls och engångsavgifter jämförs inte', () => {
    expect(correctionAmounts([line(240, 0), line(500, 0.25, { lifecycle: 'one_time' })], [line(300, 0), line(20, 0.25)])).toEqual([
      { vatRate: 0, amountExVat: -60 }, { vatRate: 0.25, amountExVat: -20 }])
    expect(invoice(400, [correction({ vatRate: 0 })])).toMatchObject({ totalExVat: 340, vatAmount: 100, totalIncVat: 440 })
  })

  it('ett avdrag som är större än fakturan gör den inte negativ', () => {
    const result = invoice(40, [correction()])
    expect(result.totalIncVat).toBeGreaterThanOrEqual(0)
    expect(result.totalIncVat).toBeLessThan(0.05)
    expect(result.lines[1].description).toContain('resten dras av på nästa faktura')
    expect(result.lines[1].amountExVat).toBeGreaterThan(-60)
  })
})

describe('beräkningen', () => {
  const month = (value: string) => { const { start, end } = stockholmMonthBounds(value); return { start: Date.parse(start), end: Date.parse(end) } }
  it('hela månaden får månadens andel, även när klockan ställs om', () => {
    for (const [value, hours, share] of [['2026-10', 745, 0.09], ['2027-03', 743, 0.1], ['2026-11', 720, 0.1]] as const) {
      const estimate = estimateFromHistory({ windows: [month(value)], stepMs: HOUR, history: [], annualKwh: 5000 })
      expect(estimate?.intervals).toHaveLength(hours)
      expect(estimate?.estimatedKwh).toBeCloseTo(5000 * share, 2)
    }
  })

  it('25 av 30 dagar finns: bara fem dygn uppskattas', () => {
    const { start, end } = month('2026-11')
    const rows = Array.from({ length: 25 * 24 }, (_, i) => ({ period_start: new Date(start + i * HOUR).toISOString(), period_end: new Date(start + (i + 1) * HOUR).toISOString(), quantity_kwh: 1 }))
    const windows = missingWindows(rows, new Date(start).toISOString(), new Date(end).toISOString())
    const estimate = estimateFromHistory({ windows, stepMs: HOUR, history: [], annualKwh: 5000 })
    expect(estimate?.intervals).toHaveLength(120)
    expect(estimate?.estimatedKwh).toBeCloseTo(5000 * 0.1 * 5 / 30, 2)
  })
})

describe('kund utan historik', () => {
  const { start, end } = stockholmMonthBounds('2026-11')
  const input = { companyId: 'a', actorUserId: 'person', billingMonth: '2026-11', customerId: 'k', meteringPointId: 'm', supplyPeriodId: 's', contractId: 'c',
    periodStart: start, periodEnd: end, windows: [{ start: Date.parse(start), end: Date.parse(end) }], stepMs: HOUR }
  let basis: Record<string, unknown>
  beforeEach(() => {
    vi.clearAllMocks()
    basis = { state: 'ready', customerType: 'private', annual: null, templateKwh: 5000, settings: { revision: 0 } }
    ports.rpc.mockImplementation(async (name: string) => ({ error: null, data: name === 'gridex_read_estimate_basis_v1' ? basis : 'sparad' }))
  })
  const calls = () => ports.rpc.mock.calls.map(([name]) => name)

  it('privatperson: schablonen används och årsförbrukningen begärs', async () => {
    const outcome = await prepareConsumptionEstimate(input)
    expect(outcome).toMatchObject({ kind: 'ready', estimate: { id: 'sparad', source: 'template', annualKwh: 5000 } })
    expect(ports.request).toHaveBeenCalledOnce()
  })

  it('företag: ingen faktura förrän en medarbetare har angett eller bekräftat', async () => {
    Object.assign(basis, { customerType: 'business', templateKwh: 20000 })
    expect(await prepareConsumptionEstimate(input)).toMatchObject({ kind: 'annual_missing' })
    expect(calls()).toContain('gridex_request_annual_consumption_v1')
    expect(calls()).not.toContain('gridex_save_consumption_estimate_v1')
    basis.annual = { source: 'grid_owner', annualKwh: 40000 }
    expect(await prepareConsumptionEstimate(input)).toMatchObject({ kind: 'ready', estimate: { source: 'grid_owner', annualKwh: 40000 } })
  })

  it.each(['waiting_deadline', 'waiting_reminder', 'limit_reached'])('%s: inget uppskattas', async (state) => {
    basis.state = state
    expect(await prepareConsumptionEstimate(input)).toMatchObject({ kind: 'wait' })
    expect(calls()).not.toContain('gridex_save_consumption_estimate_v1')
  })
})

describe('riktiga värden kommer', () => {
  const original = { underlayId: 'u', customerId: 'k', meteringPointId: 'm', supplyPeriodId: 's', contractId: 'c', periodStart: '2026-10-31T23:00:00Z', periodEnd: '2026-11-30T23:00:00Z',
    billedKwh: '300', pricingRunId: 'p', valueKey: null as string | null, lines: [line(300)] }
  it('sparar skillnaden en gång per värdeversion, och inget medan värden saknas', async () => {
    vi.clearAllMocks()
    const saved: Array<Record<string, unknown>> = []
    ports.rpc.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name === 'gridex_save_estimate_correction_v1') { saved.push(args); original.valueKey = args.p_value_key as string }
      return { error: null, data: name === 'gridex_read_correctable_estimates_v1' ? [original] : 0 }
    })
    ports.price.mockImplementation(async ({ actual }: { actual: { totalKwh: string } }) => ({ status: 'success', errors: [], totalExVat: Number(actual.totalKwh), lines: [line(Number(actual.totalKwh))] }))
    let values: Array<Record<string, unknown>> | null = null
    const run = () => saveEstimateCorrections({ companyId: 'a', actorUserId: null, beforeMonth: '2026-12', customerId: null, meteringPointId: null, loadActual: async () => values })
    await run()
    expect(saved).toHaveLength(0)
    values = [{ id: 'v1', quantity_kwh: '240' }]
    await run(); await run()
    expect(saved).toHaveLength(1)
    expect(saved[0]).toMatchObject({ p_actual_kwh: '240', p_amounts: [{ vatRate: 0.25, amountExVat: -60 }] })
    values = [{ id: 'v2', quantity_kwh: '270' }]
    await run()
    expect(saved[1]).toMatchObject({ p_amounts: [{ vatRate: 0.25, amountExVat: -30 }] })
  })
})
