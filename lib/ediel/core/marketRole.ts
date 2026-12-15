import { UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES } from '@/lib/ediel/rulebook/utiltsApplicationReference'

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

// Match Supabase's configured row ceiling. Always request the exact total so
// that PostgREST truncation cannot make a competing profile disappear.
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

export function processActorRole(applicationReference: string | null | undefined): EdielActorRole | null {
  const reference = String(applicationReference ?? '')
    .trim()
    .toUpperCase()
  // Keep the historic family forms. A four-part reference must be an
  // exact field 311 entry, never merely a plausible role or S/T suffix.
  if (
    !/^23-(DDQ|DGI)-(PRODAT|UTILTS)$/.test(reference) &&
    !Object.values(UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES).some((values) => values.includes(reference))
  ) {
    return null
  }
  switch (reference.split('-')[1]) {
    case 'DDQ':
      return 'supplier'
    case 'DGI':
      return 'energy_service_company'
    default:
      return null
  }
}

/** Verified tenant market-role code that must back an actor profile role. */
export function tenantMarketRoleFor(role: EdielActorRole): 'electricity_supplier' | 'energy_service_company' {
  return role === 'supplier' ? 'electricity_supplier' : 'energy_service_company'
}
