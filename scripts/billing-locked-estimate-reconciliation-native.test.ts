// masterplan: none (billing scenario native proofs)
// Scenario/finding IDs proved here: OPS-1811C-13 / BILLNEG01.05 (an old estimate underlay in a locked month and later final
// readings: the next run holds reconciliation_credit_* needs_review per original, stores its ordinary underlays (the run is
// not stopped), creates no credit or re-debit underlay automatically and leaves the locked original unchanged).
// Owned offline native stack: real Z03/Z04 activation (two sites of one customer), UTILTS E66 ingest including late delivery,
// lockBillingPeriod, generateBillingUnderlaysForMonth. The legacy estimate originals are written through the native underlay
// writer (gridex_store_billing_underlay, non-ready branch) in the shape the retired estimate path produced (estimatedItems /
// estimatePayload): the legacy payload predates stored estimate IDs and the item guard admits only qualified sources,
// so one original keeps its qualified actual items and the other, a pure estimate, has no storable item.
import { describe, expect, it } from 'vitest'
import { activatedSupply, activatedAdditionalSite, receiveHourlyE66, ingest, must, type Ground } from '@/scripts/helpers/invoice-chain-native-fixture'
import { nativeSql as sql, literal } from '@/scripts/helpers/billing-normal-switch-native-fixture'
import { generateBillingUnderlaysForMonth } from '@/lib/billing/underlayEngine'
import { lockBillingPeriod } from '@/lib/billing/invoiceReadiness'
import { supabaseService } from '@/lib/supabase/service'
import type { ConsumptionEstimate } from '@/lib/billing/consumptionEstimate'

const START = '2026-10-28'
/** The original October segment: local 28 October 00:00 to 1 November 00:00. */
const ORIGINAL_START = '2026-10-27T23:00:00Z', ORIGINAL_END = '2026-10-31T23:00:00Z'

/** The retired estimate path's preliminary basis: 1 kWh per hour for every hour of the segment without a reading. */
function preliminaryEstimate(from: string, to: string): ConsumptionEstimate {
  const intervals = []
  for (let at = Date.parse(from); at < Date.parse(to); at += 3_600_000) intervals.push({ period_start: new Date(at).toISOString(), period_end: new Date(at + 3_600_000).toISOString(), quantity_kwh: 1 })
  return { method: 'annual_consumption_profile', seasonFactor: 1, referenceStart: null, referenceEnd: null, intervals, estimatedKwh: intervals.length }
}

/** Writes the locked month's legacy estimate original through the native underlay writer (exported, preliminary). */
async function legacyEstimateOriginal(f: Ground, periodId: string, input: { sourceSystem: string; actualFrom: string | null; estimate: ConsumptionEstimate }) {
  const snapshot = sql<{ id: string; plan: string }>(`SELECT json_build_object('id',s.id,'plan',s.price_plan_version_id) FROM public.contract_price_snapshots s JOIN public.customer_contracts c ON c.contract_price_snapshot_id=s.id AND c.company_id=s.company_id WHERE c.id=${literal(f.contractId)}`)
  const actual = input.actualFrom === null ? [] : sql<Array<{ id: string; start: string; end: string; kwh: string }>>(`SELECT coalesce(json_agg(json_build_object('id',id,'start',period_start,'end',period_end,'kwh',quantity_kwh::text) ORDER BY period_start),'[]')
    FROM public.normalized_metering_values WHERE company_id=${literal(f.companyId)} AND metering_point_id=${literal(f.pointId)} AND revision_status='current' AND billing_gate_status='eligible'
      AND period_start>=${literal(input.actualFrom)} AND period_end<=${literal(ORIGINAL_END)}`)
  const items = actual.map(row => ({ source_normalized_metering_value_id: row.id, source_table: 'normalized_metering_values', period_start: row.start, period_end: row.end,
    quantity: row.kwh, quantity_kwh: row.kwh, unit: 'kWh', customer_id: f.customerId, metering_point_id: f.pointId, contract_id: f.contractId, price_area: 'SE3', status: 'ready_for_pricing', warnings: [], metadata: {}, energy_direction: 'consumption', settlement_type: 'invoice' }))
  const actualKwh = actual.reduce((sum, row) => sum + Number(row.kwh), 0)
  const stored = await supabaseService.rpc('gridex_store_billing_underlay', { p_company_id: f.companyId, p_actor_user_id: f.actorUserId, p_items: items, p_underlay: {
    customer_id: f.customerId, site_id: f.siteId, customer_site_id: f.siteId, metering_point_id: f.pointId, supply_period_id: periodId, contract_id: f.contractId,
    pricing_snapshot_id: snapshot.id, contract_price_snapshot_id: snapshot.id, price_plan_version_id: snapshot.plan, price_area: 'SE3',
    underlay_year: 2026, underlay_month: 10, billing_period_start: ORIGINAL_START, billing_period_end: ORIGINAL_END,
    energy_direction: 'consumption', settlement_type: 'invoice', status: 'exported', readiness_status: 'estimated_preliminary',
    source_system: input.sourceSystem, total_kwh: actualKwh + input.estimate.estimatedKwh, source_meter_value_count: items.length,
    payload: { estimate: {
      // Frozen shape from 6cc679c33. A legacy original has no current estimate ID.
      method: input.estimate.method, reference_start: input.estimate.referenceStart, reference_end: input.estimate.referenceEnd,
      estimated_kwh: input.estimate.estimatedKwh, actual_kwh: actualKwh,
      estimated_interval_count: input.estimate.intervals.length, preliminary: true,
    }, legacy_estimate_original: true },
  } })
  expect(stored.error, JSON.stringify(stored.error)).toBeNull()
  return String(stored.data)
}

const frozen = (companyId: string) => sql<unknown>(`SELECT jsonb_build_object(
  'underlays',(SELECT jsonb_agg(to_jsonb(u)-ARRAY['updated_at'] ORDER BY u.id) FROM public.billing_underlays u WHERE u.company_id=${literal(companyId)} AND u.underlay_month=10),
  'items',(SELECT coalesce(jsonb_agg(jsonb_build_object('id',i.id,'source',i.source_normalized_metering_value_id,'kwh',i.quantity_kwh) ORDER BY i.id),'[]') FROM public.billing_underlay_items i JOIN public.billing_underlays u ON u.id=i.billing_underlay_id WHERE u.company_id=${literal(companyId)} AND u.underlay_month=10))`)

describe.sequential('OPS-1811C-13: locked legacy estimate and later final readings', () => {
  it('holds reconciliation_credit_* review per original, keeps the run and its ordinary underlays, creates no automatic credit', async () => {
    // One customer, two sites. Site 1's original mixed a real first day with an estimate; site 2's original was a pure estimate.
    const { f: one, periodId: periodOne } = await activatedSupply(START)
    const { f: two, periodId: periodTwo } = await activatedAdditionalSite(one, START)
    must((await ingest(one, await receiveHourlyE66(one, 2026, 10, 28, () => '1'))).error === null, 'one_ingest_28')
    const mixed = await legacyEstimateOriginal(one, periodOne, { sourceSystem: 'normalized_metering_values+consumption_estimate', actualFrom: ORIGINAL_START, estimate: preliminaryEstimate('2026-10-28T23:00:00Z', ORIGINAL_END) })
    const estimate = await legacyEstimateOriginal(two, periodTwo, { sourceSystem: 'consumption_estimate', actualFrom: null, estimate: preliminaryEstimate(ORIGINAL_START, ORIGINAL_END) })
    // October was finalized: the month is locked.
    await lockBillingPeriod({ companyId: one.companyId, billingMonth: '2026-10', actorUserId: one.actorUserId, reason: 'synthetic native locked estimate month' })
    expect(sql<string>(`SELECT to_jsonb(status) FROM public.billing_period_locks WHERE company_id=${literal(one.companyId)} AND billing_year=2026 AND billing_month=10`)).toBe('locked')
    const before = frozen(one.companyId)

    // The final readings arrive later (late delivery) for every estimated hour; November is received as normal.
    for (let day = 29; day <= 31; day++) must((await ingest(one, await receiveHourlyE66(one, 2026, 10, day, () => '3', { lateDelivery: true }))).error === null, `one_late_${day}`)
    for (let day = 28; day <= 31; day++) must((await ingest(two, await receiveHourlyE66(two, 2026, 10, day, () => '2', { lateDelivery: true }))).error === null, `two_late_${day}`)
    for (const f of [one, two]) for (let day = 1; day <= 30; day++) must((await ingest(f, await receiveHourlyE66(f, 2026, 11, day))).error === null, `nov_${day}`)

    // One product run per site (customer + metering point scope), each storing one month of one point.
    const run = (f: Ground) => generateBillingUnderlaysForMonth({ companyId: f.companyId, billingMonth: '2026-11', createdBy: f.actorUserId, customerId: f.customerId, meteringPointId: f.pointId })
    const expected: Array<[Ground, string, string]> = [[one, 'reconciliation_credit_issued_basis_required', mixed], [two, 'reconciliation_credit_origin_unavailable', estimate]]
    for (const [f, code, original] of expected) {
      const generated = await run(f)
      // The run is not stopped: the site's ordinary November underlay is stored and ready in the same run.
      expect(generated.results.filter(result => result.underlayId).map(result => result.status), JSON.stringify(generated)).toEqual(['ready_for_pricing'])
      expect(generated.readyForPricing).toBe(1)
      // The locked original is held for review with its reconciliation_credit_* reason; nothing else is reported.
      expect(generated.results.filter(result => !result.underlayId).map(result => [result.status, result.warnings]))
        .toEqual([['needs_review', [expect.stringMatching(new RegExp(`^${code}: .*${original}`))]]])
    }
    expect(sql<number>(`SELECT to_jsonb(count(*)) FROM public.billing_underlays WHERE company_id=${literal(one.companyId)} AND underlay_month=11 AND status='validated' AND readiness_status='ready'`)).toBe(2)
    // No automatic credit or re-debit: no reconciliation underlay, no consumption correction, no credit settlement.
    expect(sql<number>(`SELECT to_jsonb(count(*)) FROM public.billing_underlays WHERE company_id=${literal(one.companyId)} AND (payload ? 'reconciliation_of' OR source_system='consumption_estimate_reconciliation' OR energy_direction='consumption_correction' OR settlement_type='credit_invoice')`)).toBe(0)
    // The locked originals and their items are unchanged.
    expect(frozen(one.companyId)).toEqual(before)
    // A rerun gives the same held review and still writes no credit.
    for (const [f, code] of expected) {
      const again = await run(f)
      expect(again.results.filter(result => !result.underlayId).map(result => result.warnings[0].split(':')[0])).toEqual([code])
    }
    expect(sql<number>(`SELECT to_jsonb(count(*)) FROM public.billing_underlays WHERE company_id=${literal(one.companyId)} AND payload ? 'reconciliation_of'`)).toBe(0)
    expect(frozen(one.companyId)).toEqual(before)
  }, 2_400_000)
})
