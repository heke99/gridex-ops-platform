import { z } from 'zod'
import { supabaseService } from '@/lib/supabase/service'

const channel = z.enum(['electronic', 'mail'])
const channels = z.array(z.strictObject({ edielId: z.string(), name: z.string().nullable(), agreements: channel, metering: channel, mailAddress: z.boolean().nullable() })).nullable()
export type GridOwnerChannel = NonNullable<z.infer<typeof channels>>[number]

/** Alla elnätägare i den senaste registerfilen och deras kanal. null när ingen fil är publicerad.
 * Registret är gemensamt. Bolagets id behövs bara för bolagets egna mejladresser. Adressen lämnar aldrig databasen. */
export async function readGridOwnerChannels(companyId: string | null): Promise<GridOwnerChannel[] | null> {
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  const { data, error } = await rpc('gridex_grid_owner_channels_v1', { p_company_id: companyId })
  if (error) throw error
  return channels.parse(data)
}
