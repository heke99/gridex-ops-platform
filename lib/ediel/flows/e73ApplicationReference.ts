import { requireDataRequestStructure } from '@/lib/ediel/sources/dataRequestStructure'
import { utiltsBilateralKapabilitet } from '@/lib/ediel/utilts/bilateralaAvtal'
import { tenantDb } from '@/lib/supabase/tenantDb'
import type { EdielEnvironment } from '@/lib/ediel/types'

type E73ReferenceInput = {
  companyId: string; environment: EdielEnvironment; actorUserId: string; requestedMessageCode: string
  customerId: string | null; siteId: string | null; meteringPointId: string | null
  periodStart: string | null; periodEnd: string | null
  gridOwner: { ediel_id?: string | null; platform_market_actor_id?: string | null } | null
}

/** The application reference of an E73 that asks for E66, when the route has none of its own (U-02, VU-02): the role in the
 * one bilateral agreement that holds for the metering point, and the resolution of the values in its dated structure.
 * Null when the route decides, when the reference follows from the requested answer, or when nothing decides it: the
 * request is then stopped by the existing requirement of an explicit reference. Agreement and structure are checked
 * again, in full, before anything is created or sent. */
export async function selectE73ApplicationReference(input: E73ReferenceInput): Promise<string | null> {
  const networkActorId = input.gridOwner?.platform_market_actor_id, networkEdielId = input.gridOwner?.ediel_id
  if (input.requestedMessageCode !== 'E66' || !input.meteringPointId || !networkActorId || !networkEdielId) return null

  const db = tenantDb(input.companyId).unscoped()
  const routes = await db.from('ediel_route_profiles').select('application_reference').eq('company_id', input.companyId)
    .eq('environment', input.environment).eq('message_family', 'UTILTS').eq('receiver_ediel_id', networkEdielId).eq('is_enabled', true).limit(50)
  if (routes.error) throw routes.error
  if (!Array.isArray(routes.data) || routes.data.length === 0 || routes.data.some(route => route.application_reference?.trim())) return null

  const now = new Date().toISOString()
  const agreements = await db.from('tenant_bilateral_agreements').select('terms').eq('company_id', input.companyId)
    .eq('environment', input.environment).eq('counterparty_actor_id', networkActorId).eq('capability_code', utiltsBilateralKapabilitet('E73'))
    .eq('is_enabled', true).eq('terms->>seriesId', input.meteringPointId).eq('terms->>requestedType', 'E66')
    .lte('valid_from', now).or(`valid_to.is.null,valid_to.gt.${now}`).limit(2)
  if (agreements.error) throw agreements.error
  // Do not guess the role in the presence of multiple current agreements.
  if (agreements.data?.length !== 1) return null
  const terms = agreements.data[0].terms as { senderRole?: unknown; legalEdielId?: unknown } | null
  if (terms?.senderRole === 'DGI') return '23-DGI-E66-T' // V48-UTILTS-F02: the only one for an energy service company.
  if (terms?.senderRole !== 'DDQ' || typeof terms.legalEdielId !== 'string') return null
  const { resolution } = await requireDataRequestStructure({ companyId: input.companyId, actorUserId: input.actorUserId, environment: input.environment,
    customerId: input.customerId, siteId: input.siteId, meteringPointId: input.meteringPointId, periodStart: input.periodStart, periodEnd: input.periodEnd,
    legalSupplier: terms.legalEdielId, legalNetwork: networkEdielId })
  return resolution === '15' || resolution === '60' ? '23-DDQ-E66-T' : null
}
