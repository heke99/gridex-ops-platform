import { tenantDb } from '@/lib/supabase/tenantDb'
import { readGridOwnerChannels, type GridOwnerChannel } from './gridOwnerChannels'

export type GridOwnerRouteStatus = { edielId: string; name: string | null; agreements: boolean; metering: boolean; channel?: GridOwnerChannel }
type Row = { receiver_ediel_id: string | null; receiver_name: string | null; message_family: string | null; is_active: boolean | null; is_enabled: boolean | null; is_production_ready: boolean | null; production_mode: string | null }
const LIMIT = 1000

/** Bolagets vägar till nätägarna i drift. En väg är öppen först när den är godkänd och bolaget är live.
 * Registerfilen avgör vilka nätägare som visas. Vägar till gamla poster finns kvar men räknas inte. */
export async function readGridOwnerRouteStatus(companyId: string): Promise<GridOwnerRouteStatus[]> {
  const { data, error } = await tenantDb(companyId).unscoped().from('ediel_route_profiles')
    .select('receiver_ediel_id,receiver_name,message_family,is_active,is_enabled,is_production_ready,production_mode')
    .eq('company_id', companyId).eq('environment', 'production').in('message_family', ['PRODAT', 'UTILTS'])
    .not('receiver_ediel_id', 'is', null).order('id').limit(LIMIT)
  if (error) throw error
  const rows = (data ?? []) as Row[]
  // En avkortad lista skulle visa en öppen väg som stängd.
  if (rows.length === LIMIT) throw new Error('grid_owner_route_status_truncated')
  const owners = new Map<string, GridOwnerRouteStatus>()
  for (const row of rows) {
    const edielId = row.receiver_ediel_id?.trim()
    if (!edielId || edielId === '91100') continue
    const owner = owners.get(edielId) ?? { edielId, name: null, agreements: false, metering: false }
    owner.name ??= row.receiver_name
    const open = row.is_active !== false && row.is_enabled !== false && row.is_production_ready === true && row.production_mode === 'live'
    if (row.message_family === 'PRODAT') owner.agreements ||= open
    else owner.metering ||= open
    owners.set(edielId, owner)
  }
  const listed = await readGridOwnerChannels(companyId)
  const shown: GridOwnerRouteStatus[] = listed
    ? listed.map(channel => ({ ...(owners.get(channel.edielId) ?? { edielId: channel.edielId, agreements: false, metering: false }), name: channel.name, channel }))
    : [...owners.values()]
  return shown.sort((a, b) => (a.name ?? a.edielId).localeCompare(b.name ?? b.edielId, 'sv'))
}
