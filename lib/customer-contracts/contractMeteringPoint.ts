import 'server-only'
import { supabaseService } from '@/lib/supabase/service'

// A contract signed without a metering point gets it once. The database links it when the point becomes known
// (20261222995600); staff choose when the site has several, and the scheduled run takes what was left waiting.

const CHOICE: Record<string, { done: boolean; message: string }> = {
  linked: { done: true, message: 'Avtalet är kopplat till mätpunkten. Leverantörsbytet fortsätter av sig självt.' },
  already_set: { done: false, message: 'Avtalet har redan en annan mätpunkt. Den kan inte bytas på ett signerat avtal.' },
  not_applicable: { done: false, message: 'Mätpunkten kan bara väljas på ett signerat avtal om elleverans.' },
  point_not_on_site: { done: false, message: 'Mätpunkten kan inte användas för avtalet. Den ska vara öppen, ha ett mätpunkts-ID och höra till kunden och avtalets anläggning.' },
  price_area_mismatch: { done: false, message: 'Mätpunkten ligger i ett annat elområde än det avtalet är signerat för. Kontrollera anläggningen. Stämmer elområdet behöver kunden ett nytt avtal.' },
  supply_on_other_point: { done: false, message: 'Avtalet har redan en leverans på en annan mätpunkt.' },
  waiting_for_dispatch: { done: false, message: 'Ett leverantörsbyte håller på att skickas för avtalet. Mätpunkten kopplas automatiskt när det är skickat.' },
}

export async function chooseContractMeteringPoint(input: { companyId: string; customerId: string; contractId: string; meteringPointId: string; actorUserId: string }) {
  const { data, error } = await supabaseService.rpc('gridex_choose_contract_metering_point_v1', {
    p_company_id: input.companyId, p_customer_id: input.customerId, p_contract_id: input.contractId, p_metering_point_id: input.meteringPointId, p_actor_user_id: input.actorUserId,
  })
  if (error) throw error
  const outcome = CHOICE[String((data as { status?: unknown } | null)?.status)]
  if (!outcome) throw new Error('contract_metering_point_result_unknown')
  return outcome
}

export async function linkMissingContractMeteringPoints(limit: number): Promise<{ linked: number; failed: number }> {
  const { data, error } = await supabaseService.rpc('gridex_link_missing_contract_metering_points_v1', { p_limit: limit })
  if (error) throw error
  const result = data as { linked: number; failed: number }
  return { linked: Number(result.linked), failed: Number(result.failed) }
}
