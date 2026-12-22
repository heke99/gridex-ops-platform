import { supabaseService } from '@/lib/supabase/service'

// Ett anläggnings-ID kan ha haft en tidigare kund i bolaget. Databasen avgör
// (gridex_facility_holder_v1): 'free' = den kundens leverans är slut, 'supply' =
// pågående eller beslutad leverans, 'registration' = registrering som inte är avslutad.

export type FacilityHolderStatus = 'none' | 'free' | 'supply' | 'registration'

export const FACILITY_WAITING_CODE = 'facility_waiting_for_previous_customer'
export const FACILITY_WAITING_MESSAGE = 'Anläggningen finns hos en annan kund i bolaget. Flyttar kunden in eller tar över: registrera utflytt eller avslut på den andra kunden. Bytet fortsätter när den leveransen har slutat. Ärendet ligger under Uppgifter.'
export const FACILITY_WAITING_CUSTOMER_MESSAGE = 'Vi kontrollerar anläggningen innan bytet kan fortsätta. Du behöver inte göra något just nu.'

/** An unreadable answer counts as an open registration: the facility is then treated as taken. */
export async function readFacilityHolderStatus(input: { companyId: string; customerId?: string | null; facilityId: string }): Promise<FacilityHolderStatus> {
  const { data, error } = await supabaseService.rpc('gridex_facility_holder_v1' as never, {
    p_company_id: input.companyId, p_customer_id: input.customerId ?? null, p_facility_id: input.facilityId,
  } as never)
  if (error) {
    console.error('[facility-holder] status could not be read', { companyId: input.companyId, code: (error as { code?: string }).code })
    return 'registration'
  }
  const status = (data as { status?: unknown } | null)?.status
  return status === 'none' || status === 'free' || status === 'supply' ? status : 'registration'
}

/** Gives a waiting registration its anläggnings-ID when the other customer's supply has ended. */
export async function applyWaitingFacilityClaim(input: { companyId: string; siteId: string }): Promise<void> {
  const { error } = await supabaseService.rpc('gridex_apply_waiting_facility_claims_v1' as never, {
    p_company_id: input.companyId, p_site_id: input.siteId,
  } as never)
  if (error) throw error
}
