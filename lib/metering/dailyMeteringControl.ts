import { supabaseService } from '@/lib/supabase/service'
import { shiftToBusinessDay } from '@/lib/ediel/rules/calendar/sfs1930_173'
import { stockholmToday } from '@/lib/customers/poaReadiness'
import { addCalendarDays } from '@/lib/time/stockholm'
import { createDashboardAlert } from '@/lib/analytics/alerts'

// Daglig mätvärdeskontroll och bevakning av saknade serier (steg 9,
// G2-ELHANDEL-KONTROLLER och G2-SAKNADE-SERIER; matris v55 H-7.4.3-01).
// Följ SQL-funktionens civila dygn tills båda intervallen stöder K06. Jobbets
// interna tolvdagarsgräns med helgflytt avgör inte enskilda fall M05/M06.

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

function checkedResult<T extends { companyId: string }>(data: unknown, companyId: string, counts: string[], measurementDay?: string): T {
  const row = data as Record<string, unknown> | null
  if (!row || row.companyId !== companyId || (measurementDay !== undefined && row.measurementDay !== measurementDay)
    || !counts.every(key => typeof row[key] === 'number' && Number.isSafeInteger(row[key]) && row[key] >= 0)) {
    throw new Error('Mätkontrollens svar stämmer inte med anropet.')
  }
  return { companyId, ...(measurementDay === undefined ? {} : { measurementDay }),
    ...Object.fromEntries(counts.map(key => [key, row[key]])) } as T
}

/** Mätdygnet som kontrolleras vid `now` och den sista dagen för slutgiltiga värden. */
export function dailyMeteringControlDays(now: Date): { measurementDay: string; finalDueDate: string } {
  const measurementDay = addCalendarDays(stockholmToday(now), -1)
  return { measurementDay, finalDueDate: shiftToBusinessDay(addCalendarDays(measurementDay, 12)) }
}

export async function runDailyMeteringControl(input: { companyId: string; now?: Date }): Promise<DailyMeteringControlResult> {
  if (!input.companyId?.trim() || input.companyId !== input.companyId.trim()) throw new Error('Ogiltigt bolag')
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
  return checkedResult<DailyMeteringControlResult>(data, input.companyId,
    ['created', 'received', 'requested', 'overdue', 'open', 'quarantinedValues', 'openAttributionAnomalies'], measurementDay)
}

/**
 * Stänger platser och tillstånd vars dygnsskifte efter 327 har passerats.
 * Raderingen per tillstånd körs i gdpr-gallringsjobbet (lib/gdpr/dataAttributionRetention.ts).
 */
export async function runPermissionDayBoundarySweep(input: { companyId: string; now?: Date }): Promise<PermissionDayBoundaryResult> {
  if (!input.companyId?.trim() || input.companyId !== input.companyId.trim()) throw new Error('Ogiltigt bolag')
  const now = input.now ?? new Date()
  const rpc = 'gridex_close_permissions_at_day_boundary_v1'
  const { data, error } = await supabaseService.rpc(rpc, {
    p_company_id: input.companyId,
    p_now: now.toISOString(),
  })
  if (isMissingRpc(error)) return alarmUnavailable(input.companyId, rpc)
  if (error) throw error
  return checkedResult<PermissionDayBoundaryResult>(data, input.companyId, ['closedSites', 'closedPermissions'])
}
