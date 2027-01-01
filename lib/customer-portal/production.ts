import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { cache } from 'react'
import { supabaseService } from '@/lib/supabase/service'
import type { CompensationLine, CompensationFee } from '@/lib/production/compensation'
import type { Document } from '@/lib/production/selfBilling'

/** PB.13: kundens egen produktion. Kund och bolag kommer bara från den inloggade kundens koppling. */
export type PortalProduction = {
  companyId: string; customerId: string; hasProduction: boolean; balanceOre: string
  vat: { status: 'exempt' | 'taxable' | 'outside_vat' | 'foreign_seller'; validFrom: string; vatNumber: string | null } | null
  months: Array<{ statementId: string; periodMonth: string; firstDay: string | null; lastDay: string | null; facilityId: string | null; lines: CompensationLine[]; fees: CompensationFee[]; compensationOre: string | null; feeOre: string | null; hold: string | null; contract: boolean; settled: boolean }>
  bookings: Array<{ kind: string; amountOre: string; periodMonth: string | null; invoiceId: string | null; invoiceNumber: string | null; bookedAt: string }>
  payouts: Array<{ amountOre: string; status: 'approved' | 'confirmed'; dueOn: string | null; accountLastDigits: string | null; completedAt: string | null }>
  documents: Document[]
}
type Context = { companyId: string | null; customerIds: readonly string[] }

/** Menyn och sidan delar samma läsning inom ett anrop. */
export const readPortalProduction = cache(async function readPortalProduction(context: Context): Promise<PortalProduction[]> {
  const { companyId } = context
  if (!companyId) return []
  return mapWithConcurrency(context.customerIds, 6, async customerId => {
    const { data, error } = await supabaseService.rpc('gridex_read_portal_production_v1' as never, { p_company_id: companyId, p_customer_id: customerId } as never)
    const value = data as unknown as PortalProduction | null
    if (error || !value || value.companyId !== companyId || value.customerId !== customerId) throw new Error('portal_production_unavailable')
    return value
  })
})
/** Menyvalet visas bara för den som har produktion. Ett fel här får aldrig stoppa resten av portalen. */
export async function portalHasProduction(context: Context): Promise<boolean> {
  try { return (await readPortalProduction(context)).some(entry => entry.hasProduction || entry.months.length > 0 || BigInt(entry.balanceOre) !== BigInt(0)) } catch { return false }
}

export type PortalProductionDay = { companyId: string; customerId: string; statementId: string; day: string; quarters: Array<{ start: string; end: string; kwh: string }> }
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
/** En dag kvart för kvart. Bara en månad som kunden själv ser i listan kan öppnas. */
export async function readPortalProductionDay(entry: Pick<PortalProduction, 'companyId' | 'customerId' | 'months'>, statementId: string, day: string): Promise<PortalProductionDay | null> {
  const month = entry.months.find(row => row.statementId === statementId)
  if (!month || !UUID.test(statementId) || !/^\d{4}-\d{2}-\d{2}$/.test(day) || !month.firstDay || !month.lastDay || day < month.firstDay || day > month.lastDay) return null
  const { data, error } = await supabaseService.rpc('gridex_read_portal_production_day_v1' as never, { p_company_id: entry.companyId, p_customer_id: entry.customerId, p_statement_id: statementId, p_day: day } as never)
  const value = data as unknown as PortalProductionDay | null
  if (error || !value || value.companyId !== entry.companyId || value.customerId !== entry.customerId || value.statementId !== statementId || !Array.isArray(value.quarters)) throw new Error('portal_production_unavailable')
  return value
}
