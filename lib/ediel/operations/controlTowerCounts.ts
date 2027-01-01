import { supabaseService } from '@/lib/supabase/service'

const fields = [
  'totalMessages', 'failedMessages', 'inbound24h', 'sent24h', 'queuedOutbound', 'ackOverdue',
  'missingContrl', 'missingAperak', 'duplicateBlocked', 'ackConflicts', 'unresolvedOutbound',
  'routeLessOutbound', 'failedPreflight', 'failedEvents', 'activeActorSettings', 'enabledRouteProfiles',
  'disabledRouteProfiles', 'activeRules', 'productionQueued', 'activeMailboxes', 'negativeAcks',
  'unresolvedEdielItems', 'outboundQueued',
] as const
export type ControlTowerCounts = Record<typeof fields[number], number>

/** A missing counter cannot be interpreted as a healthy zero. */
export async function controlTowerCounts(scope: 'tenant' | 'platform', companyId: string | null, since: string) {
  if (companyId === null ? scope !== 'platform' : !companyId.trim()) throw new Error('ediel_control_tower_company_required')
  try {
    const { data, error } = await supabaseService.rpc('gridex_control_tower_counts_v1', {
      p_company_id: companyId, p_platform: scope === 'platform' && companyId === null, p_since: since,
    })
    if (error || !data || fields.some(key => !Number.isSafeInteger(data[key]) || data[key] < 0)) return null
    return data as ControlTowerCounts
  } catch {
    return null
  }
}
