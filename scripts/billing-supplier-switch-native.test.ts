// masterplan: none (billing scenario native proofs)
// Scenario/finding IDs proved here: TERM03.05 / OPS-1811B-15 (supplier switch without double billing: company A's supply on one
// metering point ends with a real market_end_at from the grid owner's Z05, company B on the same point and grid owner starts the
// next day; each company's underlay, pricing and invoice draft cover only its own days, A's final debit is not stopped).
// Owned offline native stack: real Z03/Z04 activation for both companies, real inbound Z05 (mailbox -> canonical decision ->
// processInboundEdielMessage -> supply-end follow-up sweep), UTILTS E66 ingest, product spot import (synthetic provider),
// generateBillingUnderlaysForMonth -> calculatePricingPreviewForUnderlay(persist) -> lockPricingPreview -> prepareInvoiceDraftsForReview.
import { describe, expect, it } from 'vitest'
import { activatedSupply, endSupplyBySwitchZ05, receiveHourlyE66, ingest, must, type Ground } from '@/scripts/helpers/invoice-chain-native-fixture'
import { nativeSql as sql, literal } from '@/scripts/helpers/billing-normal-switch-native-fixture'
import { syntheticSpotProvider } from '@/scripts/helpers/native-spot-provider'
import { importSpotPricesForMonth } from '@/lib/pricing/spot/spotPriceImporter'
import { lockSpotSettlementMonth } from '@/lib/pricing/spot/settlementLocker'
import { generateBillingUnderlaysForMonth } from '@/lib/billing/underlayEngine'
import { calculatePricingPreviewForUnderlay, lockPricingPreview } from '@/lib/pricing/engine'
import { prepareInvoiceDraftsForReview } from '@/lib/billing/invoiceReviewPrepare'
import { selectTenantInvoiceProvider, saveNordfinClientId, setTenantInvoiceDispatchEnabled } from '@/lib/billing/providers/registry'
import { seedCompanyBillingSettingsNative } from '@/scripts/helpers/billing-settings-native'

const MONTH = '2026-11'
const A_START = '2026-11-01', SWITCH_DAY = '2026-11-16'
/** Local 00:00 of 16 November (CET) = the instant A's supply ends and B's begins. */
const SWITCH_AT = '2026-11-15T23:00:00Z', MONTH_START = '2026-10-31T23:00:00Z', MONTH_END = '2026-11-30T23:00:00Z'
/** Every local hour of a day carries 1 kWh in A's series and 2 kWh in B's, so a stray day is visible in the totals. */
const A_KWH = () => '1', B_KWH = () => '2'

async function settledSpotMonth(month: string, actorUserId: string) {
  const locked = () => sql<boolean>(`SELECT to_jsonb(EXISTS(SELECT FROM public.spot_price_monthly_summaries WHERE price_area='SE3' AND billing_month=${literal(month)} AND status='locked'))`)
  if (locked()) return
  const imported = await importSpotPricesForMonth({ billingMonth: month, priceAreas: ['SE3'], fetchImpl: syntheticSpotProvider })
  must(imported.result.SE3?.status !== 'incomplete', `spot_month_incomplete:${JSON.stringify(imported)}`)
  if (!locked()) await lockSpotSettlementMonth({ priceArea: 'SE3', billingMonth: month, actorUserId, reason: 'synthetic native settlement' })
}

type UnderlayFacts = { id: string; status: string; readiness: string; contract: string; supply: string; kwh: number; values: number; distinct: number; first: string; last: string }
const underlays = (f: Ground) => sql<UnderlayFacts[]>(`SELECT coalesce(jsonb_agg(jsonb_build_object('id',u.id,'status',u.status,'readiness',u.readiness_status,'contract',u.contract_id,'supply',u.supply_period_id,
    'kwh',u.total_kwh,'values',(SELECT count(*) FROM public.billing_underlay_items i WHERE i.billing_underlay_id=u.id),
    'distinct',(SELECT count(DISTINCT i.period_start) FROM public.billing_underlay_items i WHERE i.billing_underlay_id=u.id),
    'first',(SELECT to_char(min(i.period_start) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM public.billing_underlay_items i WHERE i.billing_underlay_id=u.id),
    'last',(SELECT to_char(max(i.period_end) AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') FROM public.billing_underlay_items i WHERE i.billing_underlay_id=u.id)) ORDER BY u.id),'[]')
  FROM public.billing_underlays u WHERE u.company_id=${literal(f.companyId)} AND u.underlay_year=2026 AND u.underlay_month=11`)
const billedHours = (f: Ground) => sql<string[]>(`SELECT coalesce(jsonb_agg(DISTINCT to_char(i.period_start AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI') ORDER BY to_char(i.period_start AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI')),'[]')
  FROM public.billing_underlay_items i JOIN public.billing_underlays u ON u.id=i.billing_underlay_id AND u.company_id=i.company_id WHERE u.company_id=${literal(f.companyId)} AND u.underlay_month=11`)

describe.sequential('TERM03.05 / OPS-1811B-15: two-company supplier switch on one metering point', () => {
  it('A ends with a real market_end_at, B starts the next day; each company bills, prices and prepares only its own days', async () => {
    // Company A: ordinary supply from 1 November; the grid owner later delivers 1..16 November to A (16 = B's first day).
    const { f: a, periodId: aPeriod } = await activatedSupply(A_START)
    for (let day = 1; day <= 16; day++) must((await ingest(a, await receiveHourlyE66(a, 2026, 11, day, A_KWH))).error === null, `a_ingest_${day}`)
    // Another supplier takes over: the grid owner's Z05 (reason Z22) ends A's supply at local 00:00 of 16 November.
    const { sourceId: endSource } = await endSupplyBySwitchZ05(a, SWITCH_DAY)
    const aEnded = sql<Record<string, unknown>>(`SELECT jsonb_build_object('status',p.status,'end',p.end_date,'marketEnd',to_char(p.market_end_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),
        'source',p.source_end_message_id,'contract',c.status,'reason',c.termination_reason) FROM public.customer_supply_periods p JOIN public.customer_contracts c ON c.id=p.contract_id AND c.company_id=p.company_id WHERE p.id=${literal(aPeriod)}`)
    expect(aEnded).toEqual({ status: 'ended', end: SWITCH_DAY, marketEnd: SWITCH_AT, source: endSource, contract: 'terminated', reason: 'supply_end' })

    // Company B: same metering point and grid owner, its own supply from 16 November; the grid owner delivers 15..30 November to B.
    const { f: b, periodId: bPeriod } = await activatedSupply(SWITCH_DAY, { external: a.external, gridOwner: { receiver: a.receiver, marketActorId: a.marketActorId } })
    expect([b.companyId === a.companyId, b.external, b.receiver]).toEqual([false, a.external, a.receiver])
    expect(sql<string>(`SELECT to_json(to_char(market_start_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"')) FROM public.customer_supply_periods WHERE id=${literal(bPeriod)}`)).toBe(SWITCH_AT)
    for (let day = 15; day <= 30; day++) must((await ingest(b, await receiveHourlyE66(b, 2026, 11, day, B_KWH))).error === null, `b_ingest_${day}`)

    await settledSpotMonth(MONTH, a.actorUserId)
    const generatedA = await generateBillingUnderlaysForMonth({ companyId: a.companyId, billingMonth: MONTH, createdBy: a.actorUserId })
    const generatedB = await generateBillingUnderlaysForMonth({ companyId: b.companyId, billingMonth: MONTH, createdBy: b.actorUserId })
    const stored = (generated: typeof generatedA) => generated.results.filter(result => result.underlayId).map(result => result.status)
    expect([stored(generatedA), generatedA.readyForPricing, stored(generatedB), generatedB.readyForPricing], JSON.stringify({ generatedA, generatedB }))
      .toEqual([['ready_for_pricing'], 1, ['ready_for_pricing'], 1])
    // A's copy of B's first day (delivered to A after its end) has no A supply: it is a review item, never part of A's invoice.
    expect(generatedA.results.filter(result => !result.underlayId).map(result => result.warnings)).toEqual([[expect.stringMatching(/^24 faktureringsgodkända mätvärden saknar en entydig leveransperiod/)]])
    expect(generatedB.results.filter(result => !result.underlayId)).toEqual([])

    // A: exactly 1..15 November (15 x 24 h x 1 kWh), ending at its market end; B: exactly 16..30 November (15 x 24 h x 2 kWh).
    const [underlayA] = underlays(a), [underlayB] = underlays(b)
    expect(underlayA).toMatchObject({ status: 'validated', readiness: 'ready', contract: a.contractId, supply: aPeriod, values: 360, distinct: 360, first: MONTH_START, last: SWITCH_AT })
    expect(Number(underlayA.kwh)).toBe(360)
    expect(underlayB).toMatchObject({ status: 'validated', readiness: 'ready', contract: b.contractId, supply: bPeriod, values: 360, distinct: 360, first: SWITCH_AT, last: MONTH_END })
    expect(Number(underlayB.kwh)).toBe(720)
    // One allocation per hour of the point: the two companies' billed hours are disjoint and together cover the month once.
    const hoursA = billedHours(a), hoursB = billedHours(b)
    expect(hoursA.filter(hour => hoursB.includes(hour))).toEqual([])
    expect(hoursA.length + hoursB.length).toBe(30 * 24)
    // The other company's delivered day exists as metering data but is never billed by the wrong supplier.
    expect(sql<number>(`SELECT to_jsonb(count(*)) FROM public.normalized_metering_values WHERE company_id=${literal(a.companyId)} AND period_start>=${literal(SWITCH_AT)}`)).toBeGreaterThan(0)
    expect(sql<number>(`SELECT to_jsonb(count(*)) FROM public.normalized_metering_values WHERE company_id=${literal(b.companyId)} AND period_start<${literal(SWITCH_AT)}`)).toBeGreaterThan(0)

    // A's final debit is priced and prepared (not stopped by the ended supply/terminated contract); so is B's first invoice.
    for (const [f, underlayId] of [[a, underlayA.id], [b, underlayB.id]] as const) {
      const priced = await calculatePricingPreviewForUnderlay({ companyId: f.companyId, billingUnderlayId: underlayId, persist: true })
      must(priced.pricingRunId && priced.errors.length === 0, `pricing:${JSON.stringify(priced.errors)}`)
      await lockPricingPreview({ companyId: f.companyId, pricingRunId: priced.pricingRunId, actorUserId: f.actorUserId })
      sql(`UPDATE public.customer_contracts SET invoice_recipient='Synthetic Own Customer',invoice_email='invoice-'||customer_id||'@example.invalid' WHERE company_id=${literal(f.companyId)} AND id=${literal(f.contractId)}; SELECT to_jsonb(true)`)
      // Each company connects its own invoice provider (readiness freezes terms only for a company with a ready connection)
      // and saves its own payment terms and invoice profile through the OPS writer before preparing.
      await selectTenantInvoiceProvider({ companyId: f.companyId, provider: 'nordfin', environment: 'test', actorUserId: f.actorUserId })
      await saveNordfinClientId({ companyId: f.companyId, environment: 'test', clientId: '48', actorUserId: f.actorUserId })
      await setTenantInvoiceDispatchEnabled({ companyId: f.companyId, enabled: true, actorUserId: f.actorUserId })
      const settings = await seedCompanyBillingSettingsNative(f.companyId)
      const prepared = await prepareInvoiceDraftsForReview({ companyId: f.companyId, billingMonth: MONTH, environment: 'test', provider: 'nordfin', actorUserId: f.actorUserId })
      expect([prepared.created, prepared.failed, prepared.errors], JSON.stringify(prepared)).toEqual([1, 0, []])
      // The underlay froze exactly this company's own profile, never the other supplier's.
      expect(sql<string>(`SELECT to_jsonb(billing_configuration_snapshot#>>'{invoice_profile,profileId}') FROM public.billing_underlays WHERE company_id=${literal(f.companyId)} AND id=${literal(underlayId)}`)).toBe(settings.profileId)
      const base = sql<{ kwh: number }>(`SELECT json_build_object('kwh',sum(quantity)) FROM public.pricing_preview_lines WHERE pricing_run_id=${literal(priced.pricingRunId)} AND line_type='base_price'`)
      expect(Number(base.kwh)).toBe(f === a ? 360 : 720)
    }
    const drafts = (f: Ground) => sql<Array<{ customer: string; contract: string; underlay: string; kwh: number }>>(`SELECT coalesce(jsonb_agg(jsonb_build_object('customer',i.customer_id,'contract',i.customer_contract_id,'underlay',i.billing_underlay_id,'kwh',i.total_kwh) ORDER BY i.id),'[]')
      FROM public.invoice_export_items i WHERE i.company_id=${literal(f.companyId)}`)
    expect(drafts(a).map(row => [row.contract, row.underlay, Number(row.kwh)])).toEqual([[a.contractId, underlayA.id, 360]])
    expect(drafts(b).map(row => [row.contract, row.underlay, Number(row.kwh)])).toEqual([[b.contractId, underlayB.id, 720]])
  }, 1_800_000)
})
