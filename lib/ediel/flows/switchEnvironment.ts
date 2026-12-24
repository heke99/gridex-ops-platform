// Avgör om ett leverantörsbyte (PRODAT Z03) förbereds i test eller produktion. Bolagets sparade läge
// bestämmer, aldrig ett värde från webbläsaren. Okänt läge blir aldrig produktion.
import { resolveOutboundRuntimeEnvironment } from '@/lib/ediel/flows/shared'
import type { EdielEnvironment } from '@/lib/ediel/types'
import { supabaseService } from '@/lib/supabase/service'
import { isCompanyProductionApproved } from '@/lib/tenant/companyProductionStatus'

export async function resolveSwitchRuntimeEnvironment(params: {
  companyId: string
  preferredRouteId?: string | null
  /** Miljön som ett påbörjat ärende redan har på servern. Den kan aldrig lyfta ett bolag till produktion. */
  heldEnvironment?: EdielEnvironment | null
}): Promise<EdielEnvironment> {
  if (params.heldEnvironment === 'test') return 'test'

  const environment = await companyEnvironment(params)
  if (params.heldEnvironment === 'production' && environment !== 'production') {
    throw new Error('PRODAT Z03 stoppades: ärendet hör till produktion, men bolaget eller den valda rutten är inte i produktion. Inget Z03 har skapats.')
  }
  return environment
}

async function companyEnvironment(params: { companyId: string; preferredRouteId?: string | null }): Promise<EdielEnvironment> {
  // service-role-undantag PLATTFORMSTABELL_UTAN_COMPANY_ID: bolagsregistret har ingen company_id; bolagets egen rad läses per id för driftläget.
  const { data: company, error } = await supabaseService
    .from('companies')
    .select('id,operating_environment,ediel_production_status,ediel_production_enabled,live_ediel_enabled,live_approved_at')
    .eq('id', params.companyId)
    .maybeSingle()
  if (error) throw error
  if (!company || company.id !== params.companyId) {
    throw new Error('PRODAT Z03 stoppades: bolagets driftläge kunde inte läsas. Inget Z03 har skapats.')
  }
  if (company.operating_environment !== 'production') return 'test'

  // En vald testrutt förblir test även för ett bolag i produktion. En vald rutt som saknas, är
  // avstängd eller tillhör ett annat bolag stoppas här.
  if (params.preferredRouteId
    && await resolveOutboundRuntimeEnvironment({ companyId: params.companyId, preferredRouteId: params.preferredRouteId }) === 'test') {
    return 'test'
  }

  // Pausat eller spärrat bolag: stopp med skäl. Ärendet får inte tyst bli ett testmeddelande.
  if (!isCompanyProductionApproved(company)) {
    throw new Error('PRODAT Z03 stoppades: bolagets Ediel-produktion är inte aktiv (pausad, spärrad eller inte godkänd). Inget Z03 har skapats.')
  }
  return 'production'
}
