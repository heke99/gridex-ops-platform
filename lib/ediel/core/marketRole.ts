import { UTILTS_25_A_3_STATIC_APPLICATION_REFERENCES } from '@/lib/ediel/rulebook/utiltsApplicationReference'

/** Operational market role of the tenant's own actor profile for one process.
 * The role comes from the business process (its application reference), never
 * from a global default field: 23-DDQ-* is the supplier role, 23-DGI-* the
 * energy service company (ESCO) role. */
export type EdielActorRole = 'supplier' | 'energy_service_company'

export function processActorRole(applicationReference: string | null | undefined): EdielActorRole | null {
  const reference = (typeof applicationReference === 'string' ? applicationReference : '')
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
