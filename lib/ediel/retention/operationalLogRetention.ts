// Steg 4: gallring av Ediels driftloggar med golv och tak. Databasen
// (ediel_retention_bounds) äger intervallen och avvisar värden utanför dem;
// TS-katalogen speglar dem så att ett fel syns innan anropet.
import { supabaseService } from '@/lib/supabase/service'

export const EDIEL_OPERATIONAL_RETENTION_BOUNDS = Object.freeze({
  ediel_inbound_poll_runs: Object.freeze({ floorDays: 90, ceilingDays: 400 }),
  ediel_drift_alarms_resolved: Object.freeze({ floorDays: 365, ceilingDays: 1096 }),
  ediel_rule_log_measurements: Object.freeze({ floorDays: 90, ceilingDays: 400 }),
})
export type EdielOperationalRetentionClass = keyof typeof EDIEL_OPERATIONAL_RETENTION_BOUNDS

/** Requested days must lie inside [floor, ceiling]; absent means the ceiling. */
export function edielRetentionDays(retentionClass: EdielOperationalRetentionClass, requested?: number | null): number {
  const bounds = EDIEL_OPERATIONAL_RETENTION_BOUNDS[retentionClass]
  const days = requested ?? bounds.ceilingDays
  if (!Number.isSafeInteger(days) || days < bounds.floorDays || days > bounds.ceilingDays) {
    throw new Error(`ediel_retention_outside_bounds:${retentionClass}:${bounds.floorDays}-${bounds.ceilingDays}`)
  }
  return days
}

export async function purgeEdielOperationalLogs(input: { now?: Date; days?: Partial<Record<EdielOperationalRetentionClass, number>> } = {}): Promise<Record<EdielOperationalRetentionClass, number>> {
  const now = (input.now ?? new Date()).toISOString()
  const call = supabaseService.rpc.bind(supabaseService) as unknown as (name: 'gridex_purge_ediel_operational_logs_v1', args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>
  const result = {} as Record<EdielOperationalRetentionClass, number>
  for (const retentionClass of Object.keys(EDIEL_OPERATIONAL_RETENTION_BOUNDS) as EdielOperationalRetentionClass[]) {
    const days = edielRetentionDays(retentionClass, input.days?.[retentionClass])
    const { data, error } = await call('gridex_purge_ediel_operational_logs_v1', { p_retention_class: retentionClass, p_retention_days: days, p_now: now })
    if (error) throw new Error(`ediel_retention_purge_failed:${retentionClass}`, { cause: error })
    result[retentionClass] = typeof data === 'number' ? data : 0
  }
  return result
}
