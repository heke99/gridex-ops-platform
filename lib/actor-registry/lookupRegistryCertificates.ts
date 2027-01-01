import 'server-only'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'

const rows = z.array(z.object({ actor_id: z.uuid(), ediel_id: z.string().regex(/^\d{5}$/) })).max(2)

/** Runs the ordinary certificate search for registry grid owners that the daily search never reaches:
 * it requires a finished route, and the route requires a certificate. The database picks the grid owners
 * and stops when the published address has several valid certificates or a revoked one. The search itself
 * keeps its own log and its own limit per address. Nothing is sent and no sending right is given. */
export async function lookupRegistryCertificates(stopAt = Infinity) {
  const total = { searched: 0, found: 0 }
  if (Date.now() >= stopAt) return total
  const { data, error }: { data: unknown; error: unknown } = await supabaseService.rpc('ediel_registry_certificate_candidates_v1' as never)
  if (error) throw Error('ediel_registry_certificate_candidates_failed')
  const found = rows.parse(data ?? [])
  if (!found.length) return total
  const { refreshCertificatesForActor } = await import('@/lib/ediel/certificates/actorCertificateRefresh')
  for (const row of found) {
    if (Date.now() >= stopAt) break
    const result = await refreshCertificatesForActor({ actorId: row.actor_id, triggeredBy: 'certificate_refresh' })
    total.searched += 1
    if (result.valid > 0) total.found += 1
  }
  return total
}
