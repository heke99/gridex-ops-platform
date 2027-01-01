import 'server-only'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'

const count = z.number().int().nonnegative()
const answer = z.discriminatedUnion('status', [
  z.strictObject({ status: z.enum(['idle', 'no_file', 'no_reviewer']) }),
  z.strictObject({ status: z.literal('done'), retired: count, contacts: count, verified: count, held: count, more: z.boolean() }),
])
// Two grid owners per call, so that the locks are short. What remains is taken by the next run.
const MAX_CALLS = 10

/** Brings the shared grid owners in line with the registry file that applies: retires
 * duplicates without an Ediel id, replaces old contact details and runs the ordinary
 * verification. The database decides everything. Nothing is sent and no route is opened. */
export async function settleRegistryGridOwners(person: string | null = null, stopAt = Infinity) {
  const total = { retired: 0, contacts: 0, verified: 0, held: 0 }
  for (let n = 0; n < MAX_CALLS; n++) {
    if (Date.now() >= stopAt) return { ...total, stopped: 'time' }
    const { data, error }: { data: unknown; error: unknown } = await supabaseService.rpc(
      'ediel_settle_registry_grid_owners_v1' as never, { p_person: person } as never)
    if (error) throw Error('ediel_settle_registry_grid_owners_failed')
    const result = answer.parse(data)
    if (result.status !== 'done') return { ...total, stopped: result.status }
    for (const key of ['retired', 'contacts', 'verified', 'held'] as const) total[key] += result[key]
    if (!result.more) return { ...total, stopped: 'done' }
  }
  return { ...total, stopped: 'enough' }
}
