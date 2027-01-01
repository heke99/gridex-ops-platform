import { createSupabaseServerClient } from '@/lib/supabase/server'

type Entry = { stopped: boolean; actor: string; changed_at: string; reason: string; revision: number }
export type Pause = { stopped: boolean; revision: number; history: Entry[] }

export async function readPause(): Promise<Pause> {
  const db = await createSupabaseServerClient() as unknown as {
    rpc(name: string): PromiseLike<{ data: Pause | null; error: unknown }>
  }
  const {data, error} = await db.rpc('gridex_outbound_pause_view_v1')
  if (error || !data || typeof data.stopped !== 'boolean' || !Number.isSafeInteger(data.revision)
    || !Array.isArray(data.history)) throw Error('pause_unavailable')
  return data
}
