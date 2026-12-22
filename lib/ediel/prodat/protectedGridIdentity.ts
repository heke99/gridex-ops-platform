// R19. Which grid customer id, if any, may identify a protected customer towards
// one grid company for one metering point. Pure selection over the register rows
// that the export context has read for the same company and person.
export type ProtectedIdentityRow = {
  grid_owner_customer_id?: unknown; birth_date?: unknown; revoked_at?: unknown
  grid_owner_id?: unknown; metering_point_id?: unknown; protection_class?: unknown
}
export type ProtectedIdentityProjection = { grid_owner_customer_id: string | null; birth_date: unknown; revoked_at: null }

/** F12. Secrecy marking and fictitious details keep the ordinary id in market messages. Only protected population
 * registration replaces it, and a row whose type is missing or unknown counts as that. */
export const replacesOrdinaryIdentity = (row: ProtectedIdentityRow): boolean =>
  row.protection_class !== 'secrecy_marking' && row.protection_class !== 'fictitious_identity'

/** Returns false for a customer whose ordinary id is used. A protected customer without
 * an own binding keeps an empty projection, which every identity builder refuses. */
export function selectProtectedGridIdentity(all: readonly ProtectedIdentityRow[], point: { gridOwnerId?: string | null; meteringPointId?: string | null }): ProtectedIdentityProjection | false {
  const rows = all.filter(replacesOrdinaryIdentity)
  if (!rows.length) return false
  const own = point.gridOwnerId && point.meteringPointId
    ? rows.filter(row => row.grid_owner_id === point.gridOwnerId && row.metering_point_id === point.meteringPointId) : []
  if (own.length > 1) throw new Error('customer_protected_identity_ambiguous')
  // Two merged cards may both be registered. They must then say the same.
  const births = new Set(rows.filter(row => row.grid_owner_id == null).map(row => row.birth_date ?? null))
  if (births.size > 1) throw new Error('customer_protected_identity_ambiguous')
  const value = own[0]?.grid_owner_customer_id
  // An id that is not tied to a network is not proof of anything towards this one.
  if (typeof value === 'string' && value) return { grid_owner_customer_id: value, birth_date: null, revoked_at: null }
  return { grid_owner_customer_id: null, birth_date: [...births][0] ?? null, revoked_at: null }
}
