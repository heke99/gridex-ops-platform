import { cache } from 'react'
import { supabaseService } from '@/lib/supabase/service'
import type { CompensationLine, CompensationFee } from '@/lib/production/compensation'
import type { Document } from '@/lib/production/selfBilling'

/** PB.13: kundens egen produktion. Kund och bolag kommer bara från den inloggade kundens koppling. */
export type PortalProduction = {
  companyId: string; customerId: string; hasProduction: boolean; balanceOre: string
  months: Array<{ statementId: string; periodMonth: string; firstDay: string | null; lastDay: string | null; facilityId: string | null; lines: CompensationLine[]; fees: CompensationFee[]; compensationOre: string | null; feeOre: string | null; hold: string | null; settled: boolean }>
  bookings: Array<{ kind: string; amountOre: string; periodMonth: string | null; invoiceId: string | null; invoiceNumber: string | null; bookedAt: string }>
  payouts: Array<{ amountOre: string; status: 'approved' | 'confirmed'; dueOn: string | null; accountLastDigits: string | null; completedAt: string | null }>
  documents: Document[]
}
type Context = { companyId: string | null; customerIds: readonly string[] }

/** Menyn och sidan delar samma läsning inom ett anrop. */
export const readPortalProduction = cache(async function readPortalProduction(context: Context): Promise<PortalProduction[]> {
  const { companyId } = context
  if (!companyId) return []
  return Promise.all(context.customerIds.map(async customerId => {
    const { data, error } = await supabaseService.rpc('gridex_read_portal_production_v1' as never, { p_company_id: companyId, p_customer_id: customerId } as never)
    const value = data as unknown as PortalProduction | null
    if (error || !value || value.companyId !== companyId || value.customerId !== customerId) throw new Error('portal_production_unavailable')
    return value
  }))
})
/** Menyvalet visas bara för den som har produktion. Ett fel här får aldrig stoppa resten av portalen. */
export async function portalHasProduction(context: Context): Promise<boolean> {
  try { return (await readPortalProduction(context)).some(entry => entry.hasProduction || entry.months.length > 0 || BigInt(entry.balanceOre) !== BigInt(0)) } catch { return false }
}
