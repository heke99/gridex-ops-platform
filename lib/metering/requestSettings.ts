import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'

/** Får månadsjobbet själv skicka begäran om mätvärden? Avstängt tills en superadmin har slagit på det. */
export async function automaticMeteringRequestsEnabled(companyId: string): Promise<boolean> {
  const { data, error } = await tenantSelect(companyId, 'metering_request_settings', 'sending_enabled').maybeSingle()
  // Före databasuppdateringen finns ingen inställning. Då skickas inget.
  if (error && ['42P01', 'PGRST205'].includes(error.code)) return false
  if (error) throw error
  return (data as unknown as { sending_enabled?: boolean } | null)?.sending_enabled === true
}

/** Databasen prövar att personen är superadmin och skriver ändringen i loggen. */
export async function setAutomaticMeteringRequests(input: { companyId: string; actorUserId: string; enabled: boolean }): Promise<void> {
  const { error } = await supabaseService.rpc('gridex_metering_request_set_sending_v1' as never, {
    p_company_id: input.companyId, p_actor_user_id: input.actorUserId, p_enabled: input.enabled,
  } as never)
  if (error) throw error
}

/** Bolagets driftläge avgör vilken väg till nätägaren som gäller. Okänt läge blir aldrig produktion. */
export async function meteringRequestEnvironment(companyId: string): Promise<'test' | 'production'> {
  // Bolagsregistret har ingen company_id; bolagets egen rad läses per id för driftläget.
  const { data, error } = await tenantDb(companyId).unscoped().from('companies').select('id,operating_environment').eq('id', companyId).maybeSingle()
  if (error) throw error
  if (data?.id !== companyId) throw new Error('metering_request_company_missing')
  return data.operating_environment === 'production' ? 'production' : 'test'
}
