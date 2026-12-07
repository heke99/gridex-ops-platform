// masterplan: none (billing native proof)
// Finding variant proved here: a missing spot-price month at a summer-time month boundary (the billing
// month's fixed normal-time frame reaches local 00 h of the next month) is reported as a clear,
// interval-specific price-missing error, not as the database's proof_persist_input_coverage_mismatch.
// Owned offline native stack; real supply activation, UTILTS E66 ingest, spot import through the
// product importer with a synthetic provider (no egress), generateBillingUnderlaysForMonth and
// calculatePricingPreviewForUnderlay(persist).
import { describe, expect, it } from 'vitest'
import { activatedSupply, receiveHourlyE66, ingest, must } from '@/scripts/helpers/invoice-chain-native-fixture'
import { nativeSql as sql, literal } from '@/scripts/helpers/ediel-normal-switch-native-fixture'
import { syntheticSpotProvider } from '@/scripts/helpers/native-spot-provider'
import { importSpotPricesForMonth } from '@/lib/pricing/spot/spotPriceImporter'
import { lockSpotSettlementMonth } from '@/lib/pricing/spot/settlementLocker'
import { generateBillingUnderlaysForMonth } from '@/lib/billing/underlayEngine'
import { calculatePricingPreviewForUnderlay } from '@/lib/pricing/engine'

const SPOT_ONLY = [{ component_code: 'spot_markup', component_type: 'markup', name: 'Påslag', calculation_type: 'per_kwh', amount: 0, unit: 'ore_per_kwh', website_card_visible: true }]
const spotMonthRows = (month: string) => sql<number>(`SELECT to_jsonb(count(*)) FROM public.spot_price_intervals WHERE price_area='SE3'
  AND time_start>=(${literal(`${month}-01`)}::date::timestamp AT TIME ZONE 'Europe/Stockholm')
  AND time_start<((${literal(`${month}-01`)}::date + interval '1 month')::timestamp AT TIME ZONE 'Europe/Stockholm')`)

describe.sequential('spot month boundary on the owned native stack', () => {
  it('a missing next spot month at the summer-time boundary gives a clear price-missing error and a failed run, never a coverage mismatch', async () => {
    // The June billing month runs in fixed normal time to 2026-06-30T23:00Z, so local 1 July 00 h
    // (2026-06-30T22:00Z, 0 kWh here) is priced from July quarters. July is never imported in this suite.
    must(spotMonthRows('2026-07') === 0, 'july_spot_rows_present: the proof needs a missing next month')
    const { f } = await activatedSupply('2026-06-29', { contractType: 'variable_hourly', priceComponents: SPOT_ONLY })
    for (const day of [29, 30, 31]) {
      const result = await ingest(f, await receiveHourlyE66(f, 2026, 6, day, hour => (day === 29 ? '1' : '0'), { lateDelivery: true }))
      must(result.error === null, `ingest_${day}:${JSON.stringify(result)}`)
    }
    const juneLocked = () => sql<boolean>(`SELECT to_jsonb(EXISTS(SELECT FROM public.spot_price_monthly_summaries WHERE price_area='SE3' AND billing_month='2026-06' AND status='locked'))`)
    if (!juneLocked()) {
      const imported = await importSpotPricesForMonth({ billingMonth: '2026-06', priceAreas: ['SE3'], fetchImpl: syntheticSpotProvider })
      must(imported.result.SE3?.status !== 'incomplete', `spot_month_incomplete:${JSON.stringify(imported)}`)
      if (!juneLocked()) await lockSpotSettlementMonth({ priceArea: 'SE3', billingMonth: '2026-06', actorUserId: f.actorUserId, reason: 'synthetic native settlement' })
    }
    expect(spotMonthRows('2026-07')).toBe(0)

    const generated = await generateBillingUnderlaysForMonth({ companyId: f.companyId, billingMonth: '2026-06', createdBy: f.actorUserId })
    const ready = generated.results.find(result => result.status === 'ready_for_pricing')
    must(ready, `underlay:${JSON.stringify(generated)}`)
    const boundary = sql<{ kwh: number }>(`SELECT json_build_object('kwh',sum(quantity_kwh)) FROM public.billing_underlay_items WHERE company_id=${literal(f.companyId)}
      AND billing_underlay_id=${literal(String(ready.underlayId))} AND period_start='2026-06-30T22:00:00Z'`)
    expect(Number(boundary.kwh)).toBe(0)

    const priced = await calculatePricingPreviewForUnderlay({ companyId: f.companyId, billingUnderlayId: String(ready.underlayId), persist: true })
    // The operator sees exactly which interval lacks a spot price; the run is stored as failed.
    expect(priced.status).toBe('failed')
    expect(priced.errors).toContainEqual(expect.stringMatching(/^Spotpris saknas för mätintervallet 2026-06-30T22:00:00(\.000)?(Z|\+00:00)–2026-06-30T23:00:00(\.000)?(Z|\+00:00)/))
    expect(priced.errors.join(' ')).not.toContain('proof_persist_input_coverage_mismatch')
    const run = sql<{ status: string; ready: string | null }>(`SELECT json_build_object('status',r.status,'ready',u.invoice_readiness_status) FROM public.pricing_runs r
      JOIN public.billing_underlays u ON u.id=r.billing_underlay_id AND u.company_id=r.company_id WHERE r.company_id=${literal(f.companyId)} AND r.id=${literal(String(priced.pricingRunId))}`)
    expect(run.status).toBe('failed')
    // No success run: the underlay is never marked ready for invoicing.
    expect(run.ready).not.toBe('ready_for_invoice')
  }, 1_800_000)
})
