// R19. Which grid customer id, if any, may identify a protected customer towards
// one grid company for one metering point. Pure selection over the register rows
// that the export context has read for the same company and customer.
export type ProtectedIdentityRow = {
  grid_owner_customer_id?: unknown; birth_date?: unknown; revoked_at?: unknown
  grid_owner_id?: unknown; metering_point_id?: unknown
}
export type ProtectedIdentityProjection = { grid_owner_customer_id: string | null; birth_date: unknown; revoked_at: null }

/** Returns false for a customer without protection. A protected customer without
 * an own binding keeps an empty projection, which every identity builder refuses. */
export function selectProtectedGridIdentity(rows: readonly ProtectedIdentityRow[], point: { gridOwnerId?: string | null; meteringPointId?: string | null }): ProtectedIdentityProjection | false {
  if (!rows.length) return false
  const own = point.gridOwnerId && point.meteringPointId
    ? rows.filter(row => row.grid_owner_id === point.gridOwnerId && row.metering_point_id === point.meteringPointId) : []
  if (own.length > 1) throw new Error('customer_protected_identity_ambiguous')
  const base = rows.filter(row => row.grid_owner_id == null)
  if (base.length > 1) throw new Error('customer_protected_identity_ambiguous')
  const value = own[0]?.grid_owner_customer_id
  // An id that is not tied to a network is not proof of anything towards this one.
  if (typeof value === 'string' && value) return { grid_owner_customer_id: value, birth_date: null, revoked_at: null }
  return { grid_owner_customer_id: null, birth_date: base[0]?.birth_date ?? null, revoked_at: null }
}
