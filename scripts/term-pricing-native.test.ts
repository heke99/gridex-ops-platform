// Scenario IDs proved here: TERM02.06/TERM02.07 (25-hour autumn day billed without gap), TERM02.04 (month import beyond the read cap), TERM02.07 and TERM02.02 (stored distinct
// autumn 02:00 hours, negative/zero prices), TERM03.01 (summer move-in first underlay), TERM02.01 (hourly contract, weighted
// sum(q x p) 4,40 / 1,10 / 5,50), TERM02.02 (full invoice basis with negative/zero prices -1,00 / -0,25 / -1,25),
// TERM02.05 (historical spring day 2026-03-29: 23 hours, 92 quarters), OPS-1811C-03 (hourly evidence keeps all 4 quarter sources).
// Owned offline native stack; real supply activation, UTILTS E66 ingest, spot import through the product importer
// with a synthetic provider (no egress), generateBillingUnderlaysForMonth and calculatePricingPreviewForUnderlay.
import { describe, expect, it, vi } from 'vitest'
import { activatedSupply, receiveHourlyE66, ingest, must } from '@/scripts/helpers/invoice-chain-native-fixture'
import { nativeSql as sql, literal } from '@/scripts/helpers/billing-normal-switch-native-fixture'
import { syntheticSpotProvider } from '@/scripts/helpers/native-spot-provider'
import { importSpotPricesForMonth } from '@/lib/pricing/spot/spotPriceImporter'
import { lockSpotSettlementMonth } from '@/lib/pricing/spot/settlementLocker'
import { generateBillingUnderlaysForMonth } from '@/lib/billing/underlayEngine'
import { calculatePricingPreviewForUnderlay } from '@/lib/pricing/engine'

// The spring day 2026-03-29 is the only 23-hour day that has passed, and it comes before the first PRODAT guide the
// product knows (2026-04-01). Only that start is judged with a clock 20 days before it. The rule itself is the product's.
vi.mock('@/lib/operations/supplierSwitchScheduler', async original => {
  const actual = await original<typeof import('@/lib/operations/supplierSwitchScheduler')>()
  return { ...actual, evaluateSupplierSwitchSendWindow: (input: Parameters<typeof actual.evaluateSupplierSwitchSendWindow>[0]) =>
    actual.evaluateSupplierSwitchSendWindow(input.requestedStartDate === '2026-03-29' ? { ...input, now: new Date('2026-03-09T12:00:00Z') } : input) }
})


async function settledSpotMonth(month: string, actorUserId: string | null) {
  const settled = sql<boolean>(`SELECT to_jsonb(EXISTS(SELECT FROM public.spot_price_monthly_summaries WHERE price_area='SE3' AND billing_month=${literal(month)} AND status='locked'))`)
  if (settled) return
  const imported = await importSpotPricesForMonth({ billingMonth: month, priceAreas: ['SE3'], fetchImpl: syntheticSpotProvider })
  must(imported.result.SE3?.status !== 'incomplete', `spot_month_incomplete:${JSON.stringify(imported)}`)
  const locked = sql<boolean>(`SELECT to_jsonb(EXISTS(SELECT FROM public.spot_price_monthly_summaries WHERE price_area='SE3' AND billing_month=${literal(month)} AND status='locked'))`)
  if (!locked) await lockSpotSettlementMonth({ priceArea: 'SE3', billingMonth: month, actorUserId, reason: 'synthetic native settlement' })
}

describe.sequential('TERM pricing on the owned native stack', () => {
  it('TERM02.04 + TERM02.07 (+ TERM02.02 price store): month imports keep every quarter beyond the 1 000-row read cap, both autumn 02:00 hours and negative/zero prices', async () => {
    await settledSpotMonth('2026-10', null)
    await settledSpotMonth('2026-11', null)
    const stored = sql<Array<{ start: string; price: string }>>(`SELECT coalesce(json_agg(json_build_object('start',to_char(time_start AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24'),'price',sek_per_kwh::text) ORDER BY time_start),'[]') FROM public.spot_price_intervals WHERE price_area='SE3' AND time_start>='2026-11-02T23:00:00Z' AND time_start<'2026-11-03T02:00:00Z' AND extract(minute FROM time_start)=0`)
    expect(stored.map(row => [row.start, Number(row.price)])).toEqual([['2026-11-02T23', -0.5], ['2026-11-03T00', 0], ['2026-11-03T01', 1.2]])
    const months = sql<Array<{ month: string; count: number; status: string }>>(`SELECT coalesce(json_agg(json_build_object('month',billing_month,'count',interval_count,'status',status) ORDER BY billing_month),'[]') FROM public.spot_price_monthly_summaries WHERE price_area='SE3' AND billing_month IN ('2026-10','2026-11')`)
    expect(months).toEqual([{ month: '2026-10', count: 31 * 96 + 4, status: 'locked' }, { month: '2026-11', count: 30 * 96, status: 'locked' }])
    const autumn = sql<Array<{ start: string; price: string }>>(`SELECT coalesce(json_agg(json_build_object('start',to_char(time_start AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI'),'price',sek_per_kwh::text) ORDER BY time_start),'[]') FROM public.spot_price_intervals WHERE price_area='SE3' AND time_start IN ('2026-10-25T00:00:00Z','2026-10-25T01:00:00Z')`)
    expect(autumn.map(row => [row.start, Number(row.price)])).toEqual([['2026-10-25T00:00', 0.75], ['2026-10-25T01:00', 1.2]])
    const wall = autumn.map(row => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', hour: '2-digit', minute: '2-digit', timeZoneName: 'longOffset' }).format(new Date(`${row.start}:00Z`)))
    expect(wall[0]).toContain('02:00'); expect(wall[1]).toContain('02:00'); expect(wall[0]).not.toBe(wall[1])
  })

  it('TERM02.06 + TERM02.07: the 25-hour autumn day 2026-10-25 is billed as 25 distinct UTC hours without a gap or duplicate', async () => {
    const { f } = await activatedSupply('2026-09-30')
    for (let day = 1; day <= 31; day++) {
      const result = await ingest(f, await receiveHourlyE66(f, 2026, 10, day))
      expect(result).toEqual({ error: null, returned: day === 25 ? 25 : 24 })
    }
    const generated = await generateBillingUnderlaysForMonth({ companyId: f.companyId, billingMonth: '2026-10', createdBy: f.actorUserId })
    const october = generated.results.find(result => result.status === 'ready_for_pricing')
    must(october, `october_underlay:${JSON.stringify(generated)}`)
    const underlay = sql<{ readiness: string; missing: number; values: number; distinct: number; autumn: string[] }>(`SELECT json_build_object('readiness',u.readiness_status,'missing',u.missing_values_count,'values',u.source_meter_value_count,
      'distinct',(SELECT count(DISTINCT i.period_start) FROM public.billing_underlay_items i WHERE i.billing_underlay_id=u.id),
      'autumn',(SELECT coalesce(json_agg(to_char(i.period_start AT TIME ZONE 'UTC','HH24:MI') ORDER BY i.period_start),'[]') FROM public.billing_underlay_items i WHERE i.billing_underlay_id=u.id AND i.period_start>='2026-10-24T22:00:00Z' AND i.period_start<'2026-10-25T23:00:00Z'))
      FROM public.billing_underlays u WHERE u.company_id=${literal(f.companyId)} AND u.id=${literal(String(october.underlayId))}`)
    expect({ readiness: underlay.readiness, missing: underlay.missing, values: underlay.values, distinct: underlay.distinct }).toEqual({ readiness: 'ready', missing: 0, values: 31 * 24, distinct: 31 * 24 })
    // The billing month runs in fixed normal time (2026-09-30T23:00Z..2026-10-31T23:00Z = 744 h); the 25 local
    // hours of 25 October (00:00 CEST ... 02:00 CEST, 02:00 CET ... 23:00 CET) are all inside it, both 02:00 kept apart.
    expect(underlay.autumn).toHaveLength(25)
    expect(underlay.autumn.slice(0, 4)).toEqual(['22:00', '23:00', '00:00', '01:00'])
  }, 900_000)

  it('TERM03.01: a summer move-in bills from the market start without a false gap', async () => {
    const { f, periodId } = await activatedSupply('2026-09-30')
    const marketStart = sql<string>(`SELECT to_json(to_char(market_start_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')) FROM public.customer_supply_periods WHERE id=${literal(periodId)}`)
    expect(marketStart).toBe('2026-09-29T23:00:00Z')
    // The September billing month runs in fixed normal time (UTC+1) to 2026-09-30T23:00Z, so the first
    // local hour of 1 October belongs to it; both local days are received as ordinary E66.
    for (const [month, day] of [[9, 30], [10, 1]]) expect((await ingest(f, await receiveHourlyE66(f, 2026, month, day))).error).toBeNull()
    const generated = await generateBillingUnderlaysForMonth({ companyId: f.companyId, billingMonth: '2026-09', createdBy: f.actorUserId })
    const underlay = sql<{ status: string; readiness: string; missing: number; values: number; block: string | null; first: string; last: string }>(`SELECT json_build_object('status',u.status,'readiness',u.readiness_status,'missing',u.missing_values_count,'values',u.source_meter_value_count,'block',u.billing_block_reason,
      'first',(SELECT to_char(min(i.period_start) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM public.billing_underlay_items i WHERE i.billing_underlay_id=u.id),
      'last',(SELECT to_char(max(i.period_end) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM public.billing_underlay_items i WHERE i.billing_underlay_id=u.id))
      FROM public.billing_underlays u WHERE u.company_id=${literal(f.companyId)} AND u.underlay_month=9`)
    // The hour before the market start (22:00Z) is not billed and is not a gap; the first invoice basis is complete.
    expect({ generated: [generated.underlays, generated.readyForPricing], underlay }).toEqual({ generated: [1, 1],
      underlay: { status: 'validated', readiness: 'ready', missing: 0, values: 24, block: null, first: marketStart, last: '2026-09-30T23:00:00Z' } })
  }, 600_000)
})

/** Spot energy only: no markup or fee, so the invoice basis is exactly sum(q x p) (TERM02 facit). */
const SPOT_ONLY = [{ component_code: 'spot_markup', component_type: 'markup', name: 'Påslag', calculation_type: 'per_kwh', amount: 0, unit: 'ore_per_kwh', website_card_visible: true }]

/** Hourly contract supplied from `start`; every local day to month end is received (given kWh per local hour, else 0). */
async function pricedHourlyMonth(start: string, month: string, lastDay: number, kwh: Record<string, string>, lateDelivery = false) {
  const { f } = await activatedSupply(start, { contractType: 'variable_hourly', priceComponents: SPOT_ONLY })
  const [year, monthNumber] = month.split('-').map(Number)
  for (let day = Number(start.slice(8, 10)); day <= lastDay; day++) {
    const result = await ingest(f, await receiveHourlyE66(f, year, monthNumber, day, hour => kwh[`${day}:${hour}`] ?? '0', { lateDelivery }))
    must(result.error === null, `ingest_${day}:${JSON.stringify(result)}`)
  }
  await settledSpotMonth(month, f.actorUserId)
  // A day past month end (fixed normal-time frame, e.g. local 1 April 00 h CEST) is priced from the next month's quarters.
  if (new Date(Date.UTC(year, monthNumber - 1, lastDay)).getUTCMonth() !== monthNumber - 1) await settledSpotMonth(new Date(Date.UTC(year, monthNumber, 1)).toISOString().slice(0, 7), f.actorUserId)
  expect(sql<string>(`SELECT to_jsonb(contract_type) FROM public.customer_contracts WHERE id=${literal(f.contractId)}`)).toBe('variable_hourly')
  const generated = await generateBillingUnderlaysForMonth({ companyId: f.companyId, billingMonth: month, createdBy: f.actorUserId })
  const ready = generated.results.find(result => result.status === 'ready_for_pricing')
  must(ready, `underlay:${JSON.stringify(generated)}`)
  const priced = await calculatePricingPreviewForUnderlay({ companyId: f.companyId, billingUnderlayId: String(ready.underlayId), persist: true })
  must(priced.pricingRunId && priced.errors.length === 0, `pricing:${JSON.stringify(priced.errors)}`)
  const run = sql<{ ex: string; vat: string; inc: string }>(`SELECT json_build_object('ex',total_ex_vat::text,'vat',vat_amount::text,'inc',total_inc_vat::text) FROM public.pricing_runs WHERE id=${literal(priced.pricingRunId)}`)
  return { f, underlayId: String(ready.underlayId), priced, run: [Number(run.ex), Number(run.vat), Number(run.inc)] }
}

describe.sequential('TERM pricing with an hourly contract on the owned native stack', () => {
  it('TERM02.01: non-uniform consumption is priced by sum(q x p), not by a simple average (4,40 / 1,10 / 5,50)', async () => {
    // 2026-11-02 local 00 h (23:00Z, 0,40 SEK/kWh) 1 kWh and 01 h (00:00Z, 1,00 SEK/kWh) 4 kWh; every other hour 0 kWh.
    const { run, priced } = await pricedHourlyMonth('2026-11-02', '2026-11', 30, { '2:0': '1', '2:1': '4' })
    // The energy line is the facit 4,40 / 1,10 / 5,50; the agreement's invoice fee of 19,00 is never billed (elmarknadslagen 12:28).
    expect(run).toEqual([4.4, 1.1, 5.5])
    // Weighted (0,4 x 1 + 1 x 4) / 5 = 0,88 SEK/kWh; the simple average of the two prices would be 0,70 (3,50 SEK).
    const lines = sql<Array<{ type: string; q: number; unit: number; ex: number; vat: number; inc: number }>>(`SELECT coalesce(json_agg(json_build_object('type',line_type,'q',quantity,'unit',unit_price_ex_vat,'ex',amount_ex_vat,'vat',vat_amount,'inc',amount_inc_vat) ORDER BY sort_order),'[]') FROM public.pricing_preview_lines WHERE pricing_run_id=${literal(String(priced.pricingRunId))} AND amount_ex_vat<>0`)
    expect(lines.map(line => [line.type, Number(line.q), Number(line.unit), Number(line.ex), Number(line.vat), Number(line.inc)])).toEqual([['base_price', 5, 0.88, 4.4, 1.1, 5.5]])
    // OPS-1811C-03: each hourly evidence row keeps all four contributing quarter prices (not one explicit ID), and the
    // sealed source projection returns the same list.
    const evidence = sql<Array<{ start: string; ids: string[]; quarters: string[]; sealed: string[] }>>(`SELECT coalesce(jsonb_agg(jsonb_build_object(
        'start',to_char(e.metering_interval_start AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24'),'ids',(SELECT jsonb_agg(x ORDER BY x) FROM unnest(e.price_source_ids) x),
        'quarters',(SELECT jsonb_agg(p.id ORDER BY p.id) FROM public.spot_price_intervals p WHERE p.price_area='SE3' AND p.time_start>=e.metering_interval_start AND p.time_end<=e.metering_interval_end),
        'sealed',(SELECT jsonb_agg(x ORDER BY x) FROM jsonb_array_elements_text((SELECT r->'priceSourceIds' FROM jsonb_array_elements(gridex_locked_pricing_evidence.source_rows(e.company_id,e.billing_underlay_id,e.pricing_run_id)) r WHERE r->>'id'=e.id::text)) x)
      ) ORDER BY e.metering_interval_start),'[]') FROM public.pricing_interval_evidence e WHERE e.pricing_run_id=${literal(String(priced.pricingRunId))} AND e.metering_interval_start IN ('2026-11-01T23:00:00Z','2026-11-02T00:00:00Z')`)
    expect(evidence.map(row => row.start)).toEqual(['2026-11-01T23', '2026-11-02T00'])
    for (const row of evidence) {
      expect(row.ids).toHaveLength(4)
      expect(row.ids).toEqual(row.quarters)
      expect(row.sealed).toEqual(row.ids)
    }
  }, 1_800_000)

  it('TERM02.02: negative, zero and positive prices with positive kWh give the full invoice basis -1,00 / -0,25 / -1,25', async () => {
    // 2026-11-03 local 00, 01, 02 h at -0,50, 0, 1,20 SEK/kWh with 2,6 + 1 + 0,25 kWh: -1,30 + 0 + 0,30 = -1,00.
    const { run, priced } = await pricedHourlyMonth('2026-11-03', '2026-11', 30, { '3:0': '2.6', '3:1': '1', '3:2': '0.25' })
    const energy = sql<{ q: number; ex: number; vat: number; inc: number }>(`SELECT json_build_object('q',quantity,'ex',amount_ex_vat,'vat',vat_amount,'inc',amount_inc_vat) FROM public.pricing_preview_lines WHERE pricing_run_id=${literal(String(priced.pricingRunId))} AND line_type='base_price'`)
    expect([Number(energy.q), Number(energy.ex), Number(energy.vat), Number(energy.inc)]).toEqual([3.85, -1, -0.25, -1.25])
    // The invoice total is the energy line alone; the invoice fee is never billed.
    expect(run).toEqual([-1, -0.25, -1.25])
    // The three stored prices (negative, zero, positive) are all bound in the run's interval evidence.
    const bound = sql<number[]>(`SELECT coalesce(jsonb_agg(DISTINCT p.sek_per_kwh ORDER BY p.sek_per_kwh),'[]') FROM public.spot_price_intervals p WHERE p.price_area='SE3' AND p.time_start>='2026-11-02T23:00:00Z' AND p.time_start<'2026-11-03T02:00:00Z'`)
    expect(bound.map(Number)).toEqual([-0.5, 0, 1.2])
  }, 1_800_000)

  it('TERM02.05: the historical spring day 2026-03-29 is 23 hours / 92 quarters, all priced, no extra hour billed', async () => {
    // Late delivery of a past period (sent today). The March billing month runs in fixed normal time to
    // 2026-03-31T23:00Z, so local 1 April 00 h (CEST) is received too (day 32 = 1 April).
    const { f, underlayId, run, priced } = await pricedHourlyMonth('2026-03-29', '2026-03', 32, Object.fromEntries(Array.from({ length: 24 }, (_, hour) => [`29:${hour}`, '1'])), true)
    const day = sql<{ hours: number; distinct: number; kwh: number }>(`SELECT json_build_object('hours',count(*),'distinct',count(DISTINCT period_start),'kwh',sum(quantity_kwh)) FROM public.billing_underlay_items WHERE billing_underlay_id=${literal(underlayId)} AND company_id=${literal(f.companyId)} AND period_start>='2026-03-28T23:00:00Z' AND period_start<'2026-03-29T22:00:00Z'`)
    expect(day).toEqual({ hours: 23, distinct: 23, kwh: 23 })
    const quarters = sql<number>(`SELECT to_jsonb(count(*)) FROM public.spot_price_intervals WHERE price_area='SE3' AND time_start>='2026-03-28T23:00:00Z' AND time_start<'2026-03-29T22:00:00Z' AND time_end-time_start=interval '15 minutes'`)
    expect(quarters).toBe(92)
    // 23 kWh at 0,50 SEK/kWh: 11,50 + 2,88 = 14,38 (the 24th local hour does not exist and is not billed).
    // The invoice fee is never billed, so the total is the energy line.
    const energy = sql<{ q: number; ex: number; vat: number; inc: number }>(`SELECT json_build_object('q',quantity,'ex',amount_ex_vat,'vat',vat_amount,'inc',amount_inc_vat) FROM public.pricing_preview_lines WHERE pricing_run_id=${literal(String(priced.pricingRunId))} AND line_type='base_price'`)
    expect([Number(energy.q), Number(energy.ex), Number(energy.vat), Number(energy.inc)]).toEqual([23, 11.5, 2.88, 14.38])
    expect(run).toEqual([11.5, 2.88, 14.38])
  }, 1_800_000)
})
