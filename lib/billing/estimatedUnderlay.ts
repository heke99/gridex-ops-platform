import { trackPreliminaryBilling } from '@/lib/customer-legal/preliminaryBilling'
import { sumUtiltsDecimals } from '@/lib/ediel/utilts/exactDecimal'
import type { ConsumptionEstimate } from '@/lib/billing/consumptionEstimate'
import { isPriceArea } from '@/lib/pricing/types'
import { supabaseService } from '@/lib/supabase/service'
import { stockholmMonthBounds } from '@/lib/time/stockholm'
import { object, quantityKwh, text, type JsonRecord } from './underlayIntervals'

// N26: the underlay of a period without (all) metering values, once staff have approved the estimate. The approval in
// the database is the evidence of every estimated row (20261224892000); nothing is estimated here.

type Entry = { start: string; end: string; period: JsonRecord; contract: JsonRecord | null; snapshot: JsonRecord | null; priceTimeline: unknown }
type Command = { companyId: string; billingMonth: string; createdBy?: string | null; proposeEstimates?: boolean }

/** What staff are asked to approve: the exact period and intervals of the billing engine. */
export type EstimateProposal = {
  supplyPeriodId: string; start: string; end: string
  method: ConsumptionEstimate['method']; referenceStart: string | null; referenceEnd: string | null; annualKwh: number | null
  estimatedKwh: number; intervals: Array<[string, string, string]>
}

export type ApprovedEstimate = {
  approvalId: string; customerId: string; supplyPeriodId: string; contractId: string; measured: boolean; intervals: Array<[string, string, string]>
}

// Not in the generated types yet.
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>
export const estimateRpc: Rpc = (name, args) => (supabaseService.rpc.bind(supabaseService) as unknown as Rpc)(name, args)

const decimal = (value: number) => value.toFixed(6).replace(/\.?0+$/, '')

export function estimateProposal(command: Command, entry: Entry, estimate: ConsumptionEstimate): { estimateProposal?: EstimateProposal } {
  const supplyPeriodId = text(entry.period.id)
  if (!command.proposeEstimates || !supplyPeriodId || !(estimate.estimatedKwh > 0)) return {}
  return { estimateProposal: {
    supplyPeriodId, start: entry.start, end: entry.end, method: estimate.method, referenceStart: estimate.referenceStart,
    referenceEnd: estimate.referenceEnd, annualKwh: estimate.annualKwh ?? null, estimatedKwh: estimate.estimatedKwh,
    intervals: estimate.intervals.map(interval => [interval.period_start, interval.period_end, decimal(interval.quantity_kwh)]),
  } }
}

async function readApprovedEstimate(companyId: string, meteringPointId: string, start: string, end: string): Promise<ApprovedEstimate | null> {
  const { data, error } = await estimateRpc('gridex_read_consumption_estimate_v1', {
    p_company_id: companyId, p_metering_point_id: meteringPointId, p_period_start: start, p_period_end: end })
  if (error) throw error
  const row = object(data)
  return text(row.approvalId) && Array.isArray(row.intervals) ? row as unknown as ApprovedEstimate : null
}

const REFUSALS: Record<string, string> = {
  billing_estimate_replaced_by_meter_values: 'Mätvärden har kommit för en del av tiden. Räkna fram en ny uppskattning eller använd mätvärdena.',
  billing_estimate_period_not_covered: 'Uppskattningen och mätvärdena täcker inte hela perioden. Räkna fram en ny uppskattning.',
  billing_underlay_estimate_approval_required: 'Godkännandet gäller inte längre för perioden. Räkna fram en ny uppskattning.',
  billing_source_finalized_underlay_requires_correction: 'Perioden har redan ett låst underlag och behöver rättas i stället.',
  billing_meter_value_already_billed: 'Ett mätvärde i perioden är redan fakturerat i ett annat underlag.',
  billing_underlay_supply_contract_price_basis_required: 'Avtalets leverans-, avtals- eller prisunderlag täcker inte perioden.',
  billing_underlay_qualified_supply_source_required: 'Leveransperioden saknar verifierat underlag från elnätet.',
  billing_underlay_qualified_source_mismatch: 'Ett mätvärde i perioden får inte faktureras ännu.',
}

/**
 * The stored underlay of a period with a valid approval, or null when there is none and the period waits as before.
 * `rows` are the period's own metering values; `warnings` anything that would stop them in an ordinary underlay.
 */
export async function approvedEstimateResult(input: {
  command: Command; entry: Entry; meteringPointId: string; priceArea: string | null; rows: JsonRecord[]; warnings: readonly string[]
}) {
  const { command, entry, meteringPointId, rows } = input
  const { period, contract, snapshot } = entry
  const customerId = text(period.customer_id), contractId = text(period.contract_id), supplyPeriodId = text(period.id)
  if (!customerId || !contractId || !supplyPeriodId || !contract || !snapshot || input.warnings.length > 0) return null
  const approval = await readApprovedEstimate(command.companyId, meteringPointId, entry.start, entry.end)
  if (!approval || approval.measured || approval.supplyPeriodId !== supplyPeriodId || approval.contractId !== contractId
    || approval.customerId !== customerId) return null

  const siteId = text(rows[0]?.site_id) ?? text(rows[0]?.customer_site_id) ?? text(period.site_id) ?? text(period.customer_site_id)
  const customerSiteId = text(rows[0]?.customer_site_id) ?? text(period.customer_site_id) ?? siteId
  const base = {
    customer_id: customerId, customer_site_id: customerSiteId, site_id: siteId, metering_point_id: meteringPointId, contract_id: contractId,
    price_plan_id: text(contract.price_plan_id) ?? text(snapshot.price_plan_id), price_plan_version_id: text(snapshot.price_plan_version_id),
    price_book_id: text(snapshot.price_book_id), campaign_id: text(snapshot.campaign_version_id), price_area: input.priceArea,
    energy_direction: 'consumption', settlement_type: 'invoice', unit: 'kWh', status: 'ready_for_pricing', warnings: [],
  }
  const measured = rows.map(row => ({
    ...base, source_normalized_metering_value_id: text(row.id), source_table: 'normalized_metering_values', facility_id: text(row.facility_id),
    grid_area: text(row.grid_area), source_transaction_reference: text(row.source_transaction_reference), source_line_reference: text(row.source_line_reference),
    period_start: row.period_start, period_end: row.period_end, quantity: quantityKwh(row), quantity_kwh: quantityKwh(row),
    product_code: text(row.product_code), register_code: text(row.register_code), quality_code: text(row.quality_status), resolution: text(row.resolution),
    metadata: { source_row_id: text(row.id), source_metering_value_id: text(row.source_metering_value_id), source_message_id: text(row.source_message_id),
      revision_number: row.revision_number ?? null, billing_gate_snapshot: object(row.billing_gate_snapshot), source_basis: row.billing_source_basis,
      energy_direction: 'consumption', original_quantity_kwh: quantityKwh(row) },
  }))
  const estimated = approval.intervals.map(([start, end, kwh]) => ({
    ...base, source_normalized_metering_value_id: null, source_table: 'consumption_estimate', period_start: start, period_end: end,
    quantity: kwh, quantity_kwh: kwh, quality_code: 'estimated', resolution: null, metadata: { estimated: true, estimate_approval_id: approval.approvalId },
  }))
  const items = [...measured, ...estimated]
  const bounds = stockholmMonthBounds(command.billingMonth), now = new Date().toISOString()
  const preliminary = await trackPreliminaryBilling({
    companyId: command.companyId, customerId, meteringPointId, contractId, supplyPeriodId, periodStart: entry.start, periodEnd: entry.end })
  const stored = await estimateRpc('gridex_store_estimated_billing_underlay_v1', {
    p_company_id: command.companyId, p_approval_id: approval.approvalId, p_actor_user_id: command.createdBy ?? null, p_items: items,
    p_underlay: {
      customer_id: customerId, site_id: siteId, customer_site_id: customerSiteId, metering_point_id: meteringPointId, supply_period_id: supplyPeriodId,
      contract_id: contractId, customer_contract_id: contractId, pricing_snapshot_id: text(snapshot.id), contract_price_snapshot_id: text(snapshot.id),
      price_plan_id: base.price_plan_id, price_plan_version_id: base.price_plan_version_id, price_book_id: base.price_book_id, campaign_id: base.campaign_id,
      price_area: isPriceArea(input.priceArea) ? input.priceArea : null, energy_direction: 'consumption', settlement_type: 'invoice',
      underlay_month: bounds.month, underlay_year: bounds.year, billing_period_start: entry.start, billing_period_end: entry.end,
      status: 'validated', readiness_status: 'ready', readiness_issues: [], total_kwh: sumUtiltsDecimals(items.map(item => String(item.quantity_kwh))),
      currency: 'SEK', source_meter_value_count: measured.length,
      payload: { ...(entry.priceTimeline ? { contract_price_timeline: entry.priceTimeline } : {}), billing_month: command.billingMonth,
        source_row_ids: measured.map(item => item.source_normalized_metering_value_id), supply_period_id: supplyPeriodId,
        generated_from: 'consumption_estimate', energy_direction: 'consumption', settlement_type: 'invoice', timezone: 'Europe/Stockholm' },
      pricing_snapshot: object(snapshot.snapshot_json), received_at: now, validated_at: now,
    },
  })
  const result = { sourceTable: 'normalized_metering_values' as const, sourceRows: rows.length }
  if (stored.error) {
    const code = stored.error.message ?? ''
    if (!REFUSALS[code]) throw stored.error
    return { ...result, underlayId: null, status: 'needs_review' as const, warnings: [`${code}: ${REFUSALS[code]}`] }
  }
  if (typeof stored.data !== 'string') throw new Error('billing_estimate_store_result_invalid')
  return { ...result, underlayId: stored.data, status: 'ready_for_pricing' as const, warnings: preliminary.warning ? [preliminary.warning] : [] }
}
