import type { CompensationResult } from './compensation'
import { selfBillingRpc, type Document } from './selfBilling'

/**
 * Avdrag för produktion på elfakturor. Bara planeringen läser flaggan. En faktura som redan har ett avdrag
 * visas alltid med rätt belopp. Inget händer av sig självt: varje faktura och utbetalning godkänns av en person.
 */
export function productionOffsetEnabled(): boolean { return true }

/** Databasen har inte funktionen än. Då finns inget avdrag, och ersättningen ligger kvar till nästa körning. */
export const productionFunctionMissing = (error: { code?: string; message?: string }, name: string) =>
  error.code === 'PGRST202' || error.code === '42883' && Boolean(error.message?.includes(name))

/** Hur ett färdigt belopp når kunden. Databasen avgör i `settlement_form_v1`, ingen annan kod räknar ut det. */
export type SettlementForm = 'self_billing' | 'deduction_only'
export type SettlementHold = 'hold_own_invoice' | 'hold_vat_status' | 'hold_agreement'

export type ProductionPart = {
  statementId: string; supplyPeriodId: string; periodMonth: string; form: SettlementForm
  /** Ny ersättning och avgift, eller bara skillnaden vid rättelse. Inklusive moms, i öre. */
  productionOre: string; feeOre: string; correction: boolean
  /** Utan bolagets avgift: exklusive moms, moms och kWh för samma belopp. */
  amountOre: string; vatOre: string; kwh: string
  firstDay: string; lastDay: string; facilityId: string | null
  lines: CompensationResult['lines']; fees: CompensationResult['fees']; groups: CompensationResult['groups']
  /** Självfakturan, i fakturans egen del. Tom tills fakturan är godkänd och för `deduction_only`. */
  documents: Document[]
}
export type ProductionNotice = { code: string; periodMonth?: string; statementId?: string; kwh?: string | null }
export type ProductionOffset = {
  companyId: string; invoiceId: string; customerId: string; billingMonth: string; mode: 'deduct' | 'pay_out'
  electricityOre: string; productionOre: string; feeOre: string; carryInOre: string
  /** Det som dras av på fakturan. Negativt när avgift eller rättelse i stället ökar beloppet. */
  appliedOre: string
  carryOutOre: string; amountToPayOre: string
  statementIds: string[]; section: { heading: string; surplus?: 'next_invoice' | 'pay_out'; parts: ProductionPart[] }; notices: ProductionNotice[]
  sha256: string; frozenAt: string | null; reversedAt: string | null
}

type InvoiceAmounts = { amount_inc_vat: number | string | null; amount_to_pay?: number | string | null }
const number = (value: number | string | null | undefined) => value == null || value === '' ? null : Number(value)

/** Det kunden ska betala. Utan produktion är det fakturans belopp inklusive moms. */
export function amountToPay(invoice: InvoiceAmounts): number | null {
  const net = number(invoice.amount_to_pay)
  const value = net ?? number(invoice.amount_inc_vat)
  if (value !== null && !Number.isFinite(value)) throw new Error('invoice_amount_invalid')
  return value
}
export const hasProductionOffset = (invoice: { amount_to_pay?: number | string | null }) => invoice.amount_to_pay != null && invoice.amount_to_pay !== ''

/** Skicka bara fakturor där `amount_to_pay` finns. Tom lista ger inget anrop. */
export async function readProductionOffsets(companyId: string, invoiceIds: readonly string[]): Promise<Map<string, ProductionOffset>> {
  const ids = [...new Set(invoiceIds)], found = new Map<string, ProductionOffset>()
  for (let i = 0; i < ids.length; i += 500) {
    const chunk = ids.slice(i, i + 500)
    const rows = await selfBillingRpc<ProductionOffset[]>('gridex_read_invoice_production_offsets_v1', { p_company_id: companyId, p_invoice_ids: chunk })
    if (!Array.isArray(rows)) throw new Error('production_offset_invalid')
    for (const row of rows) {
      if (row.companyId !== companyId || !chunk.includes(row.invoiceId) || found.has(row.invoiceId) || !Array.isArray(row.section?.parts) ||
        BigInt(row.amountToPayOre) !== BigInt(row.electricityOre) - BigInt(row.appliedOre) || BigInt(row.amountToPayOre) < BigInt(0))
        throw new Error('production_offset_invalid')
      found.set(row.invoiceId, row)
    }
    if (chunk.some(id => !found.has(id))) throw new Error('production_offset_missing')
  }
  return found
}
