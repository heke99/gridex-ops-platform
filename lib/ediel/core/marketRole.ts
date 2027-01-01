import { currentStockholmCalendarDate } from '@/lib/time/stockholm'
import { listedUtiltsReference } from '@/lib/ediel/rulebook/operationalGuideProjection'

/** Operational market role of the tenant's own actor profile for one process.
 * The role comes from the business process (its application reference), never
 * from a global default field: 23-DDQ-* is the supplier role, 23-DGI-* the
 * energy service company (ESCO) role. */
export type EdielActorRole = 'supplier' | 'energy_service_company'

// canonical_save_ediel_actor_profile stores both supplier spellings.
// Wire subaddresses, counterparty roles and mandate codes grant no profile.
export function storedProfileRole(value: unknown): EdielActorRole | null {
  if (value === 'supplier' || value === 'electricity_supplier') return 'supplier'
  return value === 'energy_service_company' ? value : null
}

// role is an optional mirror of actor_role in canonical_save_ediel_actor_profile.
// Other roles advertised by a company cannot replace its selected profile.
export function operationalProfileRole(profile: { actor_role?: unknown; role?: unknown }): EdielActorRole | null {
  const role = storedProfileRole(profile.actor_role)
  return profile.role == null || storedProfileRole(profile.role) === role ? role : null
}

export function isUtiltsReference(applicationReference: string | null | undefined): boolean {
  const reference = typeof applicationReference === 'string' ? applicationReference.trim().toUpperCase() : ''
  return /^23-(DDQ|DGI)-UTILTS$/.test(reference) || listedUtiltsReference(reference)
}

export function processActorRole(applicationReference: string | null | undefined): EdielActorRole | null {
  if (typeof applicationReference !== 'string') return null
  const reference = applicationReference.trim().toUpperCase()
  // Keep the legacy family forms. Detailed references must match field 311 exactly.
  if (!/^23-(DDQ|DGI)-(PRODAT|UTILTS)$/.test(reference) &&
      !listedUtiltsReference(reference)) {
    return null
  }
  switch (reference.split('-')[1]) {
    case 'DDQ': return 'supplier'
    case 'DGI': return 'energy_service_company'
    default: return null
  }
}

/** Verified tenant market-role code that must back an actor profile role. */
export function tenantMarketRoleFor(role: EdielActorRole): 'electricity_supplier' | 'energy_service_company' {
  return role === 'supplier' ? 'electricity_supplier' : 'energy_service_company'
}

export const ACTOR_PROFILE_LIMIT = 1000

export function currentActorProfiles<T extends {
  company_id?: string | null
  is_active?: boolean | null
  valid_from?: string | null
  valid_to?: string | null
}>(profiles: T[], count: number | null, companyId: string): T[] {
  if (count !== profiles.length) {
    throw new Error('incomplete_tenant_ediel_actor_settings')
  }
  // ediel_active_actor_settings_v uses DATE and an inclusive last day (UTC).
  const today = new Date().toISOString().slice(0, 10)
  return profiles.filter(row =>
    row.company_id === companyId && row.is_active === true &&
    (row.valid_from == null || row.valid_from <= today) &&
    (row.valid_to == null || row.valid_to >= today),
  )
}

/** Older materialized PRODAT profiles name the sender in metadata.
 * Null means unbound, false means explicitly inconsistent. */
export function routeActorBinding(route: { actor_setting_id?: unknown; metadata?: unknown }): string | null | false {
  const direct = route.actor_setting_id
  const metadata = route.metadata
  const materialized = metadata && typeof metadata === 'object' && 'sender_settings_id' in metadata
    ? metadata.sender_settings_id : null
  if (direct != null && materialized != null && direct !== materialized) return false
  const key = direct ?? materialized
  // The legacy actor_setting_id mirror can veto but never grant a binding.
  const mirror = metadata && typeof metadata === 'object' && 'actor_setting_id' in metadata
    ? metadata.actor_setting_id : null
  if (mirror != null && mirror !== key) return false
  if (key == null) return null
  return typeof key === 'string' && key.length > 0 && key === key.trim() ? key : false
}

/** Only for an explicitly selected pair, never a sender fallback. A route
 * cannot borrow a different profile's contact or mailbox when both exist. */
export function pairedProductionProfile<T extends Record<string, unknown>>(
  rows: readonly T[], companyId: string,
  selector: { onboarding: true } | { route: Record<string, unknown> | null; primaryId?: string | null },
): T | null {
  const [first, second] = rows
  if (rows.length !== 2 || !companyId || !first || !second || first.id === second.id) return null
  const legalId = first.ediel_id
  if (typeof legalId !== 'string' || !legalId || legalId !== legalId.trim()) return null
  if (rows.some(row => typeof row.id !== 'string' || !row.id || row.company_id !== companyId ||
    row.environment !== 'production' || row.is_active !== true ||
    row.ediel_id !== legalId || row.actor_ediel_id !== legalId)) return null
  const supplier = rows.find(row => operationalProfileRole(row) === 'supplier')
  const service = rows.find(row => operationalProfileRole(row) === 'energy_service_company')
  if (!supplier || !service) return null
  let selected = supplier
  if ('route' in selector) {
    const { route, primaryId } = selector
    if (!route || route.company_id !== companyId || route.environment !== 'production') return null
    const binding = routeActorBinding(route)
    if (!binding || (primaryId && primaryId !== binding)) return null
    if (binding === service.id) selected = service
    else if (binding !== supplier.id) return null
    const reference = route.application_reference
    if (reference != null && reference !== 'PRODAT' && reference !== 'UTILTS' &&
      (typeof reference !== 'string' || processActorRole(reference) !== operationalProfileRole(selected))) return null
  }
  const today = currentStockholmCalendarDate()
  if (selected.valid_from != null && (typeof selected.valid_from !== 'string' || selected.valid_from > today)) return null
  if (selected.valid_to != null && (typeof selected.valid_to !== 'string' || selected.valid_to < today)) return null
  return selected
}
