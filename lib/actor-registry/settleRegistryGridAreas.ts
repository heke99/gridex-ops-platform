import 'server-only'
import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'

const answer = z.discriminatedUnion('status', [
  z.strictObject({ status: z.enum(['idle', 'no_file', 'no_reviewer']) }),
  z.strictObject({ status: z.literal('done'), moved: z.number().int().nonnegative() }),
])
const missing = z.array(z.object({ area: z.string(), name: z.string().nullable() })).nullable()

/** Moves grid areas to the registry's grid owner according to the reviewed list in the database.
 * Customers and cases only move when the old grid owner is then retired. Nothing is sent. */
export async function settleRegistryGridAreas(person: string | null = null) {
  const { data, error }: { data: unknown; error: unknown } = await supabaseService.rpc(
    'ediel_settle_registry_grid_areas_v1' as never, { p_person: person } as never)
  if (error) throw Error('ediel_settle_registry_grid_areas_failed')
  return answer.parse(data)
}

/** Active grid areas that do not lead to a grid owner in the published registry file. Null when no file applies. */
export async function gridAreasWithoutOwner() {
  const { data, error }: { data: unknown; error: unknown } = await supabaseService.rpc('ediel_grid_areas_without_owner_v1' as never)
  if (error) throw Error('ediel_grid_areas_without_owner_failed')
  return missing.parse(data ?? null)
}
