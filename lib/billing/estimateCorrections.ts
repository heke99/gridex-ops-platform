// När riktiga mätvärden kommer för en månad som fakturerats på uppskattad förbrukning räknas hela månaden om med
// samma avtal och pris. Skillnaden sparas och läggs som egen rad på kundens nästa faktura.
import { createHash } from 'node:crypto'
import { calculatePricingPreviewForUnderlay } from '@/lib/pricing/engine'
import { retainedV1NumberDecimal, sumUtiltsDecimals } from '@/lib/ediel/utilts/exactDecimal'
import { estimateRpc, onlyThisCustomer } from './estimatedConsumption'

type Row = Record<string, unknown>
type Line = { amountExVat: number | string; vatRate: number | string; metadata?: Row | null }
type Original = {
  underlayId: string; customerId: string; meteringPointId: string; supplyPeriodId: string; contractId: string
  periodStart: string; periodEnd: string; billedKwh: string; pricingRunId: string; valueKey: string | null; lines: Line[]
}
export type EstimateCorrectionIssue = { underlayId: string; customerId: string; meteringPointId: string; message: string }

/** Engångsavgifter och tidigare rättelser hör inte till månadens förbrukning och jämförs inte. */
function netByVatRate(lines: Line[], sign: 1 | -1, into: Map<number, number>) {
  for (const { amountExVat, vatRate, metadata } of lines) {
    if (metadata?.estimate_correction || ['once_per_contract', 'one_time', 'event_only'].includes(String(metadata?.lifecycle ?? ''))) continue
    const rate = Number(vatRate)
    into.set(rate, (into.get(rate) ?? 0) + sign * Math.round(Number(amountExVat) * 100))
  }
}

export function correctionAmounts(actual: Line[], billed: Line[]) {
  const amounts = new Map<number, number>()
  netByVatRate(actual, 1, amounts)
  netByVatRate(billed, -1, amounts)
  return [...amounts].sort(([a], [b]) => a - b).map(([vatRate, ore]) => ({ vatRate, amountExVat: ore / 100 }))
}

const issue = (original: Original, reason: string): EstimateCorrectionIssue => ({
  underlayId: original.underlayId, customerId: original.customerId, meteringPointId: original.meteringPointId,
  message: `Rättelsen av den uppskattade förbrukningen från ${original.periodStart.slice(0, 10)} ${reason}`,
})

export async function saveEstimateCorrections(input: {
  companyId: string
  actorUserId: string | null
  beforeMonth: string
  customerId: string | null
  meteringPointId: string | null
  /** Periodens gällande förbrukning, eller null så länge den inte är komplett och godkänd. */
  loadActual: (original: Original) => Promise<Row[] | null>
}): Promise<EstimateCorrectionIssue[]> {
  const issues: EstimateCorrectionIssue[] = []
  for (let after: string | null = null; ;) {
    const page: Original[] = await estimateRpc<Original[]>('gridex_read_correctable_estimates_v1', {
      p_company_id: input.companyId, p_before_month: input.beforeMonth, p_customer_id: input.customerId,
      p_metering_point_id: input.meteringPointId, p_after_id: after,
    })
    for (const original of page) {
      try {
        const values = await input.loadActual(original)
        if (!values) continue
        const valueKey = createHash('sha256').update(JSON.stringify(values.map((row) => [row.id, String(row.quantity_kwh)]).sort())).digest('hex')
        if (valueKey === original.valueKey) continue
        const totalKwh = sumUtiltsDecimals(values.map((row) => typeof row.quantity_kwh === 'number' ? retainedV1NumberDecimal(row.quantity_kwh) : String(row.quantity_kwh)))
        const priced = await calculatePricingPreviewForUnderlay({
          companyId: input.companyId, billingUnderlayId: original.underlayId, persist: false, actual: { totalKwh, items: values },
        })
        if (priced.status !== 'success') {
          issues.push(issue(original, `kunde inte prissättas: ${priced.errors.join(' ')}`))
          continue
        }
        await estimateRpc('gridex_save_estimate_correction_v1', {
          p_company_id: input.companyId, p_original_underlay_id: original.underlayId, p_value_ids: values.map((row) => row.id),
          p_value_key: valueKey, p_actual_kwh: totalKwh, p_amounts: correctionAmounts(priced.lines, original.lines),
          p_basis: { originalPricingRunId: original.pricingRunId, actualExVat: priced.totalExVat }, p_actor_user_id: input.actorUserId,
        })
      } catch (error) {
        if (!onlyThisCustomer(error)) throw error
        console.error('[estimate-corrections] customer correction failed', { companyId: input.companyId, underlayId: original.underlayId, error: error instanceof Error ? error.message : String((error as { message?: unknown })?.message ?? error) })
        issues.push(issue(original, 'kunde inte sparas. Kontrollera periodens mätvärden och avtal. Kundens nästa faktura innehåller inte rättelsen förrän felet är löst.'))
      }
    }
    if (page.length < 200) break
    after = page[page.length - 1].underlayId
  }
  // En kund som har slutat får ingen mer faktura. Då behövs en slutlig kredit eller debitering.
  await estimateRpc('gridex_open_final_estimate_corrections_v1', { p_company_id: input.companyId, p_actor_user_id: input.actorUserId })
  return issues
}
