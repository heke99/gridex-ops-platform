import { supabaseService } from '@/lib/supabase/service'
import { shiftToBusinessDay } from '@/lib/ediel/rules/calendar/sfs1930_173'
import { stockholmToday } from '@/lib/customers/poaReadiness'

// Daglig mätvärdeskontroll och bevakning av saknade serier (steg 9,
// G2-ELHANDEL-KONTROLLER och G2-SAKNADE-SERIER; matris v55 H-7.4.3-01).
// Mätdygnet är gårdagen i svensk tid. Preliminära värden ska ha kommit
// kl. 09.00 dagen efter mätdygnet (ingen helgflytt); slutgiltiga senast den
// tolfte dagen efter mätdygnet, med helgflytt enligt lag (1930:173) 2 §.

export type DailyMeteringControlResult = { skipped: true } | {
  companyId: string
  measurementDay: string
  created: number
  received: number
  requested: number
  overdue: number
  open: number
  quarantinedValues: number
  openAttributionAnomalies: number
}

// Koden kan driftsättas före migreringen 20261211000400/000500. En saknad
// funktion hoppas över (rapporteras som skipped) så att det dagliga
// datakvalitetsjobbet inte fallerar för alla bolag; andra fel kastas.
function isMissingRpc(error: { code?: string } | null): boolean {
  return error?.code === 'PGRST202' || error?.code === '42883'
}

function addDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10)
}

/** Mätdygnet som kontrolleras vid `now` och den sista dagen för slutgiltiga värden. */
export function dailyMeteringControlDays(now: Date): { measurementDay: string; finalDueDate: string } {
  const measurementDay = addDays(stockholmToday(now), -1)
  return { measurementDay, finalDueDate: shiftToBusinessDay(addDays(measurementDay, 12)) }
}

export async function runDailyMeteringControl(input: { companyId: string; now?: Date }): Promise<DailyMeteringControlResult> {
  const now = input.now ?? new Date()
  const { measurementDay, finalDueDate } = dailyMeteringControlDays(now)
  const { data, error } = await supabaseService.rpc('gridex_metering_daily_control_v1', {
    p_company_id: input.companyId,
    p_measurement_day: measurementDay,
    p_final_due_date: finalDueDate,
    p_now: now.toISOString(),
  })
  if (isMissingRpc(error)) return { skipped: true }
  if (error) throw error
  return data as DailyMeteringControlResult
}

export type PermissionLifecycleSweepResult = { skipped: true } | { companyId: string; permissions: number; meteringValues: number; normalizedValues: number }

/**
 * Stänger tillstånd vid dygnsskiftet efter 327 och raderar mätvärden per
 * tillstånd när tillståndets raderingstidsstämpel har passerats (matris v55 J1).
 * Utan stämpel raderas ingenting.
 */
export async function runPermissionLifecycleSweep(input: { companyId: string; now?: Date }): Promise<PermissionLifecycleSweepResult> {
  const now = input.now ?? new Date()
  const { data, error } = await supabaseService.rpc('gridex_purge_permission_data_v1', {
    p_company_id: input.companyId,
    p_now: now.toISOString(),
  })
  if (isMissingRpc(error)) return { skipped: true }
  if (error) throw error
  return data as PermissionLifecycleSweepResult
}
