import { supabaseService } from '@/lib/supabase/service'

// Ett anläggnings-ID kan ha haft en tidigare kund i bolaget. Databasen avgör
// (gridex_facility_holder_v1): 'free' = den kundens leverans är slut, 'supply' =
// pågående leverans (med endDate när slutet är bekräftat), 'registration' =
// registrering som inte är avslutad. Ett bekräftat slut räknas här som 'free': den nya
// kundens byte får anmälas i förväg och börjar tidigast dagen efter slutet.

export type FacilityHolderStatus = 'none' | 'free' | 'supply' | 'registration'

export const FACILITY_WAITING_CODE = 'facility_waiting_for_previous_customer'
export const FACILITY_WAITING_MESSAGE = 'Anläggningen finns hos en annan kund i bolaget. Flyttar kunden in eller tar över: registrera utflytt eller avslut på den andra kunden. Bytet fortsätter när slutdatumet är bekräftat och ligger före den nya starten. Ärendet ligger under Uppgifter.'
/** Stored on the switch, which the website can show: never mentions another customer. */
export const FACILITY_START_REVIEW_MESSAGE = 'Startdatumet kontrolleras på nytt innan bytet kan fortsätta.'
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
  const { status, endDate } = (data ?? {}) as { status?: unknown; endDate?: unknown }
  if (status === 'supply' && typeof endDate === 'string') return 'free'
  return status === 'none' || status === 'free' || status === 'supply' ? status : 'registration'
}

export type SupplyStartAfterOtherCustomer = { earliestStartDate: string | null; blocked: boolean }

/**
 * The first day this customer's supply can start because of another customer's supply at the
 * metering point. Blocked when that supply has no confirmed end, or when the answer cannot be read.
 */
export async function supplyStartAfterOtherCustomer(input: { companyId: string; customerId: string; meteringPointId: string }): Promise<SupplyStartAfterOtherCustomer> {
  const { data, error } = await supabaseService.rpc('gridex_supply_start_after_other_customer_v1' as never, {
    p_company_id: input.companyId, p_customer_id: input.customerId, p_metering_point_id: input.meteringPointId,
  } as never)
  if (error) {
    console.error('[facility-holder] other customer supply could not be read', { companyId: input.companyId, code: (error as { code?: string }).code })
    return { earliestStartDate: null, blocked: true }
  }
  const answer = (data ?? {}) as { open?: unknown; earliestStartDate?: unknown }
  return { earliestStartDate: typeof answer.earliestStartDate === 'string' ? answer.earliestStartDate : null, blocked: answer.open === true }
}

/** Gives a waiting registration its anläggnings-ID when the other customer's supply has a confirmed end. */
export async function applyWaitingFacilityClaim(input: { companyId: string; siteId: string }): Promise<void> {
  const { error } = await supabaseService.rpc('gridex_apply_waiting_facility_claims_v1' as never, {
    p_company_id: input.companyId, p_site_id: input.siteId,
  } as never)
  if (error) throw error
}
