import { lastCompletedMeteringDay } from '@/lib/ediel/operations/meteringDeadlines'
import { supabaseService } from '@/lib/supabase/service'
import { shiftToBusinessDay } from '@/lib/ediel/rules/calendar/sfs1930_173'
import { addCalendarDays } from '@/lib/time/stockholm'
import { createDashboardAlert } from '@/lib/analytics/alerts'

// Daglig mätvärdeskontroll och bevakning av saknade serier (steg 9,
// G2-ELHANDEL-KONTROLLER och G2-SAKNADE-SERIER; matris v55 H-7.4.3-01).
// Mätintervallet använder UTC+01 enligt K06. Kl 09 följer svensk civil tid. Jobbets
// interna tolvdagarsgräns med helgflytt avgör inte enskilda fall M05/M06.

export type DailyMeteringControlResult = {
  companyId: string
  measurementDay: string
  created: number
  received: number
  /** Fulla dygn med preliminära värden. Saknas i svaret före migrering 20261223200000. */
  preliminary: number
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
      message: `Databasfunktionen ${rpc} saknas. Kontrollera att rätt migreringar är installerade och kör om kontrollen för bolaget.`,
      source: 'metering_daily_control',
    })
  } catch (error) {
    console.error(JSON.stringify({ source: 'metering_daily_control', event: 'metering_daily_control_alert_failed', companyId,
      code: (error as { code?: string } | null)?.code ?? null }))
  }
  throw new MeteringControlUnavailableError(rpc)
}

function checkedReceipt(data: unknown, companyId: string, measurementDay?: string) {
  if (!data || typeof data !== 'object' || Array.isArray(data) ||
    !('companyId' in data) || data.companyId !== companyId ||
    (measurementDay !== undefined && (!('measurementDay' in data) || data.measurementDay !== measurementDay))) {
    throw new Error('Mätkontrollens svar stämmer inte med anropet.')
  }
  return (key: string): number => {
    const value = (data as Record<string, unknown>)[key]
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
      throw new Error('Ogiltigt antal i mätkontrollens svar.')
    }
    return value
  }
}

/** Mätdygnet som kontrolleras vid `now` och den sista dagen för slutgiltiga värden. */
export function dailyMeteringControlDays(now: Date): { measurementDay: string; finalDueDate: string } {
  // K06. At 00:30 CEST the previous civil date is still an open measurement day.
  const measurementDay = lastCompletedMeteringDay(now)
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
  const count = checkedReceipt(data, input.companyId, measurementDay)
  return {
    companyId: input.companyId, measurementDay, created: count('created'), received: count('received'),
    preliminary: 'preliminary' in data ? count('preliminary') : 0,
    requested: count('requested'), overdue: count('overdue'), open: count('open'),
    quarantinedValues: count('quarantinedValues'), openAttributionAnomalies: count('openAttributionAnomalies'),
  }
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
  const count = checkedReceipt(data, input.companyId)
  return { companyId: input.companyId, closedSites: count('closedSites'), closedPermissions: count('closedPermissions') }
}

// Databasens klocka avgör vilka lås som behöver registreras.
// Läsningen prövar tidsgränserna även mellan körningarna.
export async function refreshMeteringPermissionLocks(companyId: string) {
  if (!companyId?.trim() || companyId !== companyId.trim()) throw new Error('Ogiltigt bolag')
  const rpc = 'gridex_refresh_metering_permission_locks_v1'
  const { data, error } = await supabaseService.rpc(rpc, { p_company_id: companyId })
    .then(result => result, () => { throw new Error('Kontrollen av tillstånd kunde inte köras.') })
  if (isMissingRpc(error)) return alarmUnavailable(companyId, rpc)
  if (error) {
    throw Object.assign(new Error('Kontrollen av tillstånd misslyckades.'), {
      code: /^[A-Z0-9]{5}$/.test(error.code) ? error.code : 'metering_permission_lock_failed',
    })
  }
  return { companyId, changed: checkedReceipt(data, companyId)('changed') }
}
