import { listedUtiltsReference } from '@/lib/ediel/rulebook/operationalGuideProjection'

/** Operational market role of the tenant's own actor profile for one process.
 * The role comes from the business process (its application reference), never
 * from a global default field: 23-DDQ-* is the supplier role, 23-DGI-* the
 * energy service company (ESCO) role. */
export type EdielActorRole = 'supplier' | 'energy_service_company'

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
