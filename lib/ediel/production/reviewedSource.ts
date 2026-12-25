/** Underlaget som handläggaren granskade innan utkastet beställdes (r4456: 3.13). */
export type ReviewedSource = { sourceDigest: string; brpEdielId: string; at: string }
export const REVIEWED_SOURCE_CHANGED = 'production_reviewed_source_changed'

/** Null när underlaget är det granskade, annars ett stopp innan något reserveras eller skapas. */
export function reviewedSourceStop(reviewed: ReviewedSource | undefined, basis: { sourceDigest: string; brpEdielId: string; boundaryAt?: string; effectiveAt?: string }) {
  const at = Date.parse(basis.boundaryAt ?? basis.effectiveAt ?? '')
  if (!reviewed || (reviewed.sourceDigest && reviewed.sourceDigest === basis.sourceDigest
    && reviewed.brpEdielId === basis.brpEdielId && Date.parse(reviewed.at) === at)) return null
  return { status: 'held' as const, missing: [REVIEWED_SOURCE_CHANGED] }
}

/** En samtidig körning hann spara meddelandet först. Reservationen visar sedan vilket som gäller. */
export function savedByConcurrentRun(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  return 'code' in error && error.code === '23505'
    || error instanceof Error && error.message === 'canonical_outbound_existing_operation_wire_conflict'
}
