import 'server-only'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'
import { lookupRegistryCertificates } from './lookupRegistryCertificates'
import { settleRegistryGridAreas } from './settleRegistryGridAreas'

const count = z.number().int().nonnegative()
const answer = z.discriminatedUnion('status', [
  z.strictObject({ status: z.enum(['idle', 'no_file', 'no_reviewer']) }),
  z.strictObject({ status: z.literal('done'), switching: count, metering: count, held: count, more: z.boolean() }),
])
// Two grid owners per call, so that the locks are short. What remains is taken by the next run.
const MAX_CALLS = 5

/** Tries again the grid owners that the publication stopped, once what was missing is in place:
 * a valid certificate, or a file that only declares UTILTS. The database decides everything.
 * Nothing is sent and no sending right is given. */
export async function recheckRegistryGridOwners(person: string | null = null, stopAt = Infinity) {
  const total = { switching: 0, metering: 0, held: 0 }
  // Grid areas follow the reviewed list. The next settlement then retires the old grid owner.
  if (Date.now() < stopAt) await settleRegistryGridAreas(person).catch((error: unknown) => {
    console.error('[ediel-settle-registry-grid-areas]', error instanceof Error ? error.message : 'failed')
  })
  // The schedule first fetches missing certificates, so that the same run can use them. A person who
  // publishes does not wait for the search. A failed search must not stop the rest.
  if (!person) await lookupRegistryCertificates(stopAt).catch((error: unknown) => {
    console.error('[ediel-registry-certificate-search]', error instanceof Error ? error.message : 'failed')
  })
  for (let n = 0; n < MAX_CALLS; n++) {
    if (Date.now() >= stopAt) return { ...total, stopped: 'time' }
    const { data, error }: { data: unknown; error: unknown } = await supabaseService.rpc(
      'ediel_recheck_registry_grid_owners_v1' as never, { p_person: person } as never)
    if (error) throw Error('ediel_recheck_registry_grid_owners_failed')
    const result = answer.parse(data)
    if (result.status !== 'done') return { ...total, stopped: result.status }
    for (const key of ['switching', 'metering', 'held'] as const) total[key] += result[key]
    if (!result.more) return { ...total, stopped: 'done' }
  }
  return { ...total, stopped: 'enough' }
}
