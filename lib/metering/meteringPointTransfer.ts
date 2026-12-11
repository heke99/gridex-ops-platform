import { supabaseService } from '@/lib/supabase/service'
import { stockholmToday } from '@/lib/customers/poaReadiness'

// Ny kund på samma mätpunkt i samma bolag (steg 9, E2E-fall 5; ägarbeslut
// 2026-12-10, punkt 4). En mätpunkt är en fysisk punkt per bolag. När en ny
// kund registreras på en punkt som redan finns hos bolaget flyttas punkten med
// gridex_transfer_metering_point_customer_v1, som kräver att den tidigare
// kundens leveransperioder har slutat före bytesdagen. Tidigare värden behåller
// den tidigare kunden genom sin period. Allt sker inom bolaget.

export type MeteringPointTransferOutcome =
  | { transferred: true; meteringPointId: string; previousCustomerId: string | null }
  | { transferred: false; reason: string; meteringPointId: string | null }

// Samma form som anläggnings-id i lib/validation/customerFields.ts.
const EXTERNAL_POINT = /^[A-Za-z0-9-]{6,35}$/

export async function transferMeteringPointToNewCustomer(input: {
  companyId: string
  externalMeteringPointId: string
  newCustomerId: string
  newCustomerSiteId: string | null
  effectiveDate?: string | null
}): Promise<MeteringPointTransferOutcome> {
  const external = input.externalMeteringPointId.trim()
  if (!EXTERNAL_POINT.test(external)) return { transferred: false, reason: 'metering_point_id_invalid', meteringPointId: null }
  // Samma normalisering som den genererade kolumnen (gridex_normalize_metering_point_id).
  const normalized = external.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  const found = await supabaseService
    .from('metering_points')
    .select('id,customer_id')
    .eq('company_id', input.companyId)
    .eq('normalized_metering_point_id', normalized)
    .limit(2)
  if (found.error) throw found.error
  const rows = (found.data ?? []) as Array<{ id: string; customer_id: string | null }>
  if (rows.length !== 1) return { transferred: false, reason: rows.length ? 'metering_point_ambiguous' : 'metering_point_not_found', meteringPointId: null }
  const point = rows[0]
  const effectiveDate = input.effectiveDate?.slice(0, 10) || stockholmToday()
  const { data, error } = await supabaseService.rpc('gridex_transfer_metering_point_customer_v1' as never, {
    p_company_id: input.companyId,
    p_metering_point_id: point.id,
    p_new_customer_id: input.newCustomerId,
    p_new_customer_site_id: input.newCustomerSiteId,
    p_effective_date: effectiveDate,
  } as never)
  if (error) {
    const message = String((error as { message?: string }).message ?? '')
    const reason = /previous_supply_period_not_ended|metering_point_transfer_requires_active_mode|metering_point_transfer_effective_date_in_future|customer_not_in_company|customer_site_not_owned_by_customer|metering_point_not_found/.exec(message)?.[0]
    if (reason) return { transferred: false, reason, meteringPointId: point.id }
    throw error
  }
  const result = (data ?? {}) as { transferred?: boolean; reason?: string; previousCustomerId?: string | null }
  if (!result.transferred) return { transferred: false, reason: result.reason ?? 'not_transferred', meteringPointId: point.id }
  return { transferred: true, meteringPointId: point.id, previousCustomerId: result.previousCustomerId ?? point.customer_id }
}
