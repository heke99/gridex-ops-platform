// r4456: 14.5. Endast lokala analys- och kontrolljobb kan köras om.
import { supabaseService } from '@/lib/supabase/service'
import { runCompanyForecast } from '@/lib/forecasting/forecastRuns'
import { runDailyMeteringControl } from '@/lib/metering/dailyMeteringControl'
import { buildCompanyMonthlyMetrics, hasCustomerAnalyticsData, refreshMeteringActuals } from './monthlyMetricsBuilder'
import { refreshDashboardAlerts } from './alerts'
import { scanCompanyDataQuality } from './dataQuality'
import { addMonths, monthStart } from './utils'
import { stockholmDateForInstant, strictIsoDate } from '@/lib/time/stockholm'
import { isUuid } from '@/lib/validation/uuid'

export const internalJobNames = {
  'analytics/daily': 'Dagsanalys',
  'analytics/monthly': 'Månadsanalys',
  'forecast/run': 'Prognos',
  'data-quality/scan': 'Datakvalitet',
  'metering/deadline': 'Mätvärdeskontroll',
} as const
export type InternalJob = keyof typeof internalJobNames
type Run = { mode: 'scheduled' | 'watch' } | { mode: 'manual', actorUserId: string, reason: string, period: string }
type Period = { day: string, dueAt: string, current: boolean }

async function work(companyId: string, job: InternalJob, month: string, at: Date): Promise<Record<string, unknown>> {
  switch (job) {
    case 'analytics/daily': {
      await buildCompanyMonthlyMetrics(companyId, month)
      // Sena värden och bakdaterade ändringar påverkar även förra månaden.
      await buildCompanyMonthlyMetrics(companyId, addMonths(month, -1))
      // gridex_scan_data_quality_v1 already reconciles both findings and
      // dashboard alerts in its transaction. A second scan is redundant.
      const quality = await scanCompanyDataQuality(companyId, month)
      return { issues: quality.issues }
    }
    case 'analytics/monthly':
      // The month itself, including its consumption, is built once in the next step.
      await refreshMeteringActuals(companyId, addMonths(month, -11), addMonths(month, -1))
      await buildCompanyMonthlyMetrics(companyId, month)
      return {}
    case 'forecast/run':
      if (!(await hasCustomerAnalyticsData(companyId))) return { items: 0, missing: 0, skipped: 'no_customer_data' }
      return { ...await runCompanyForecast({ companyId, periodStart: month }) }
    case 'metering/deadline':
      await runDailyMeteringControl({ companyId, now: at })
      return {}
    case 'data-quality/scan':
      return scanCompanyDataQuality(companyId, month)
  }
}

// En uttrycklig månad i äldre analysanrop ersätter aldrig ett schemakvitto.
export function runAnalyticsRequest(companyId: string, job: InternalJob, explicitMonth: string | null) {
  return explicitMonth ? work(companyId, job, explicitMonth, new Date()) : runInternalJob(companyId, job)
}

export async function runInternalJob(companyId: string, job: InternalJob, run: Run = { mode: 'scheduled' }) {
  const { data, error } = await supabaseService.rpc('gridex_internal_job_claim_v1', {
    p_company_id: companyId, p_job: job, p_mode: run.mode,
    ...(run.mode === 'manual' ? { p_period: run.period, p_actor_user_id: run.actorUserId, p_reason: run.reason } : {}),
  })
  if (error) throw error
  const periods: Period[] = data?.periods
  if (!Array.isArray(periods)) throw Error('Körningens perioder saknas.')
  if (periods.length === 0) return { skipped: 'no_available_period' }
  if (data.companyId !== companyId || data.job !== job || !isUuid(data.token) ||
    periods.length > (run.mode === 'scheduled' ? 2 : 1) ||
    periods.some((p,i) => strictIsoDate(p.day) !== stockholmDateForInstant(p.dueAt) || typeof p.current !== 'boolean'
      || (i > 0 && (!p.current || periods[i-1].day >= p.day)) || (run.mode === 'manual' && p.day !== run.period))) {
    throw Error('Perioderna stämmer inte med körningen.')
  }
  let result: Record<string, unknown> = {}
  const failures: unknown[] = []
  for (const period of periods) {
    const month = job === 'analytics/monthly' ? addMonths(period.day,-1) : monthStart(period.day)
    let succeeded = false
    try {
      result = await work(companyId, job, month, new Date(period.dueAt))
      succeeded = true
    } catch (failure) {
      // En äldre lucka får inte hindra dagens ordinarie arbete.
      failures.push(failure)
    }
    const finish = await supabaseService.rpc('gridex_internal_job_finish_v1', {
      p_company_id: companyId, p_job: job, p_token: data.token, p_period: period.day, p_success: succeeded,
    })
    if (finish.error) throw finish.error
    if (finish.data !== true) throw Error('Körningen äger inte längre perioden.')
  }
  if (failures.length) throw failures[0]
  return { ...result, periods: periods.map(p => p.day) }
}

export async function watchInternalJobs(deadlineMs: number) {
  const { data, error } = await supabaseService.rpc('gridex_internal_job_watch_v1', {})
  if (error) throw error
  if (!Array.isArray(data?.work) || !Number.isSafeInteger(data.alarms)) throw Error('Körningarnas status saknas.')
  let completed = 0, failed = 0
  for (const { companyId, job } of data.work) {
    if (Date.now() >= deadlineMs) break
    if (!isUuid(companyId) || !Object.hasOwn(internalJobNames,job)) throw Error('Ogiltig period för återtag.')
    try {
      const result = await runInternalJob(companyId, job, { mode: 'watch' })
      if ('periods' in result) completed++
    } catch {
      console.error('[internal-jobs] period failed', { companyId, job })
      failed++
    }
  }
  return { alarms: data.alarms, completed, failed }
}
