import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { toPriceArea } from '@/lib/customer-contracts/manualPricingBasis'

/** Avtalets elområde från mätpunkten, annars anläggningen. Null när ingen av dem har ett elområde. */
export async function contractPriceArea(input: { companyId: string; siteId: string | null; meteringPointId: string | null }) {
  for (const [table, id] of [['metering_points', input.meteringPointId], ['customer_sites', input.siteId]] as const) {
    if (!id) continue
    const { data, error } = await tenantSelect(input.companyId, table, 'price_area_code').eq('id', id).maybeSingle()
    if (error) throw error
    const area = toPriceArea((data as { price_area_code?: string | null } | null)?.price_area_code)
    if (area) return area
  }
  return null
}
