import { supabaseService } from '@/lib/supabase/service'
import { shiftToBusinessDay } from '@/lib/ediel/rules/calendar/sfs1930_173'
import { stockholmToday } from '@/lib/customers/poaReadiness'
import { createDashboardAlert } from '@/lib/analytics/alerts'

// Daglig mätvärdeskontroll och bevakning av saknade serier (steg 9,
// G2-ELHANDEL-KONTROLLER och G2-SAKNADE-SERIER; matris v55 H-7.4.3-01).
// Mätdygnet är gårdagen i svensk tid. Preliminära värden ska ha kommit
// kl. 09.00 dagen efter mätdygnet (ingen helgflytt); slutgiltiga senast den
// tolfte dagen efter mätdygnet, med helgflytt enligt lag (1930:173) 2 §.

export type DailyMeteringControlResult = {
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

export type PermissionDayBoundaryResult = { companyId: string; closedSites: number; closedPermissions: number }

export class MeteringControlUnavailableError extends Error {
  readonly code = 'metering_daily_control_unavailable'
  constructor(readonly rpc: string) {
    super(`metering_daily_control_unavailable: ${rpc}`)
  }
}

function isMissingRpc(error: { code?: string } | null): boolean {
  return error?.code === 'PGRST202' || error?.code === '42883'
}

// Ägarbeslut 2026-12-10, punkt 8: saknas databasfunktionen (koden driftsatt
// före migreringen) larmar jobbet och fallerar för bolaget i stället för att
// tyst hoppa över kontrollen.
async function alarmUnavailable(companyId: string, rpc: string): Promise<never> {
  console.error(JSON.stringify({ source: 'metering_daily_control', event: 'metering_daily_control_unavailable', companyId, rpc }))
  try {
    await createDashboardAlert({
      companyId,
      alertType: 'metering_daily_control_unavailable',
      severity: 'critical',
      title: 'Daglig mätvärdeskontroll kunde inte köras',
      message: `Databasfunktionen ${rpc} saknas. Migreringarna för steg 9 är inte tillämpade; kontrollen av saknade serier och tillståndens dygnsskifte körs inte.`,
      source: 'metering_daily_control',
    })
  } catch (error) {
    console.error(JSON.stringify({ source: 'metering_daily_control', event: 'metering_daily_control_alert_failed', companyId,
      code: (error as { code?: string } | null)?.code ?? null }))
  }
  throw new MeteringControlUnavailableError(rpc)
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
  const rpc = 'gridex_metering_daily_control_v1'
  const { data, error } = await supabaseService.rpc(rpc, {
    p_company_id: input.companyId,
    p_measurement_day: measurementDay,
    p_final_due_date: finalDueDate,
    p_now: now.toISOString(),
  })
  if (isMissingRpc(error)) return alarmUnavailable(input.companyId, rpc)
  if (error) throw error
  return data as DailyMeteringControlResult
}

/**
 * Stänger platser och tillstånd vars dygnsskifte efter 327 har passerats.
 * Raderingen per tillstånd körs i gdpr-gallringsjobbet (lib/gdpr/dataAttributionRetention.ts).
 */
export async function runPermissionDayBoundarySweep(input: { companyId: string; now?: Date }): Promise<PermissionDayBoundaryResult> {
  const now = input.now ?? new Date()
  const rpc = 'gridex_close_permissions_at_day_boundary_v1'
  const { data, error } = await supabaseService.rpc(rpc, {
    p_company_id: input.companyId,
    p_now: now.toISOString(),
  })
  if (isMissingRpc(error)) return alarmUnavailable(input.companyId, rpc)
  if (error) throw error
  return data as PermissionDayBoundaryResult
}
