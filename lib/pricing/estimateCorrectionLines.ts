// Rättelsen av en uppskattad månad som egna rader på nästa faktura: en rad per momssats, med den rättade periodens
// pris och moms. Beloppen räknas i lib/billing/estimateCorrections.ts och tas ut när fakturans pris låses.
import { supabaseService } from '@/lib/supabase/service'
import type { UnfinalizedPricingLine } from './types'

export type OpenEstimateCorrection = {
  correctionId: string
  originalUnderlayId: string
  revision: number
  billingMonth: string
  billedKwh: string
  actualKwh: string
  partlyApplied: boolean
  /** Månaden fakturerades på mätvärden från nätägarens mejl, inte på en uppskattning. */
  measured?: boolean
  /** Originalfakturan är krediterad eller ersatt. Det som redan är rättat återförs. */
  reversal?: boolean
  vatRate: number
  remainingExVat: number
}

export async function readEstimateCorrections(companyId: string, underlayId: string): Promise<OpenEstimateCorrection[]> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  const { data, error } = await rpc('gridex_read_estimate_corrections_for_underlay_v1', { p_company_id: companyId, p_underlay_id: underlayId })
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('estimate_corrections_result_invalid')
  return data as OpenEstimateCorrection[]
}

const kwh = (value: number) => value.toLocaleString('sv-SE', { maximumFractionDigits: 3 })
const monthName = (month: string) => new Intl.DateTimeFormat('sv-SE', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${month}-15T12:00:00Z`))

/** `invoiceIncVat` är fakturans övriga belopp. Ett avdrag gör aldrig fakturan negativ; resten följer med till nästa. */
export function estimateCorrectionLines(corrections: OpenEstimateCorrection[], invoiceIncVat: number): UnfinalizedPricingLine[] {
  let left = Math.round(invoiceIncVat * 100)
  const lines: UnfinalizedPricingLine[] = []
  // Tilläggen först, så att de kan bära avdragen på samma faktura.
  for (const correction of [...corrections].sort((a, b) => Number(a.remainingExVat < 0) - Number(b.remainingExVat < 0))) {
    const whole = Math.round(correction.remainingExVat * 100)
    const factor = 1 + correction.vatRate
    let net = whole
    if (whole < 0 && Math.round(-whole * factor) > left) net = -Math.max(0, Math.floor((left - 1) / factor))
    if (net === 0) continue
    left += Math.round(net * factor)
    const billed = Number(correction.billedKwh), actual = Number(correction.actualKwh)
    const amount = net / 100
    lines.push({
      lineType: 'estimate_correction',
      description: correction.reversal
        ? `Återföring av tidigare rättelse för ${monthName(correction.billingMonth)}: fakturan för månaden är krediterad och ersätts av en ny` + (net !== whole ? ' (del av avdraget, resten dras av på nästa faktura)' : '')
        : `Rättelse för ${monthName(correction.billingMonth)}: ${correction.measured ? 'fakturerad' : 'uppskattad'} ${kwh(billed)} kWh, verklig ${kwh(actual)} kWh, skillnad ${kwh(Math.round((actual - billed) * 1e6) / 1e6)} kWh`
        + (net !== whole ? ' (del av avdraget, resten dras av på nästa faktura)' : correction.partlyApplied ? ' (återstår efter tidigare rättelse)' : ''),
      quantity: 1, unit: 'st', unitPriceExVat: amount, amountExVat: amount, vatRate: correction.vatRate, vatAmount: 0, amountIncVat: 0,
      sortOrder: 10_000 + lines.length,
      metadata: {
        vat_rate_explicit: true,
        estimate_correction: {
          correctionId: correction.correctionId, originalUnderlayId: correction.originalUnderlayId, revision: correction.revision,
          billingMonth: correction.billingMonth, billedKwh: correction.billedKwh, actualKwh: correction.actualKwh, ...(correction.reversal ? { reversal: true } : {}),
        },
      },
    })
  }
  return lines
}
