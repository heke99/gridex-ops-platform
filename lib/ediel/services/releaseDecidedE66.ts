import { supabaseService } from '@/lib/supabase/service'

/**
 * Mätvärdesfiler i de vanliga stegen som väntar på ett beslut om uppdrag eller energidelning
 * (gridex_hold_e66_service_decision_v1). Databasen prövar varje fils underlag på nytt. Har svaret
 * ändrats tas filen om av nästa körning, som lagrar värdena eller svarar nätägaren. Högst 50 filer
 * prövas per anrop, den som har väntat längst på en kontroll först. Utan bolag prövas alla bolag
 * där aktören får skriva mätvärden.
 */
export async function releaseDecidedE66(input: { environment: 'test' | 'production'; companyId: string | null; actorUserId: string }): Promise<number> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: 'gridex_release_decided_e66_v1', args: { p_environment: string; p_company: string | null; p_actor: string },
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>
  const { data, error } = await rpc('gridex_release_decided_e66_v1', {
    p_environment: input.environment, p_company: input.companyId, p_actor: input.actorUserId,
  })
  if (error) throw new Error(`e66_release_failed:${error.message}`)
  if (typeof data !== 'number') throw new Error('e66_release_receipt_invalid')
  return data
}
