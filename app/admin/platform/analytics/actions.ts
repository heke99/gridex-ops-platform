'use server'

import { randomUUID } from 'node:crypto'
import { revalidatePath } from 'next/cache'
import { requirePlatformAdminAccess } from '@/lib/admin/guards'
import { logAdminActionAndUsage } from '@/lib/audit/actionLogger'
import { listAnalyticsCompanyIds } from '@/lib/analytics/cron'
import { runAnalyticsCompanyBatch } from '@/lib/analytics/cronBatch'
import { buildCompanyMonthlyMetrics, hasCustomerAnalyticsData } from '@/lib/analytics/monthlyMetricsBuilder'
import { scanCompanyDataQuality } from '@/lib/analytics/dataQuality'
import { supabaseService } from '@/lib/supabase/service'
import { createForecastRun, ForecastRunSkippedError, generateForecastRunItems, runCompanyForecast } from '@/lib/forecasting/forecastRuns'
import { monthStart } from '@/lib/analytics/utils'

async function auditPlatformAnalyticsAction(input: {
  actorUserId: string
  action: string
  label: string
  companyId?: string | null
  operationId?: string
  metadata?: Record<string, unknown>
}) {
  const write = logAdminActionAndUsage({
    companyId: input.companyId ?? null,
    actorUserId: input.actorUserId,
    entityType: 'platform_analytics',
    entityId: input.operationId ?? input.companyId ?? 'platform',
    action: input.action,
    label: input.label,
    metadata: input.metadata ?? {},
    source: 'platform_analytics',
  })
  if (input.operationId) await write
  else await write.catch(() => undefined)
}

type ManualAnalyticsOutcome = 'completed' | 'partial' | 'failed' | 'skipped' | 'unconfirmed'

type ManualAnalyticsCounts = {
  companyCount: number
  completedCompanyCount: number
  partialCompanyCount: number
  failedCompanyCount: number
  skippedCompanyCount: number
  unconfirmedCompanyCount: number
}

export type ManualAnalyticsReceipt = {
  operationId: string
  status: ManualAnalyticsOutcome
  reason: 'inventory' | 'start_audit' | 'final_audit' | null
  counts: ManualAnalyticsCounts | null
}

type ManualAnalyticsCompanyResult =
  | { status: 'completed'; issues: number; metricsStatus: 'completed' | 'skipped' }
  | { status: 'completed'; forecastRunId: string; items: number; missing: number }
  | { status: 'partial'; errorCode: 'data_quality_failed'; metricsStatus: 'completed' }
  | { status: 'skipped'; reason: 'no_customer_data' }

const manualOutcomeLabels: Record<ManualAnalyticsOutcome | 'started', string> = {
  started: 'Startad',
  completed: 'Slutförd',
  partial: 'Delvis slutförd',
  failed: 'Misslyckad',
  skipped: 'Överhoppad',
  unconfirmed: 'Utfallet kunde inte bekräftas',
}

function companyStepFailure(code: 'monthly_metrics_failed' | 'data_quality_failed' | 'forecast_unconfirmed') {
  // The shared batch runner logs the thrown error. Only pass a fixed code.
  return Object.assign(new Error(code), { code })
}

async function runManualAnalyticsBatch(input: {
  action: 'platform_analytics_rebuilt' | 'platform_forecast_run'
  label: string
  forecastProgress?: ReadonlyMap<string, ForecastProgress>
  step: (companyId: string, month: string, actorUserId: string) => Promise<ManualAnalyticsCompanyResult>
}): Promise<ManualAnalyticsReceipt> {
  const admin = await requirePlatformAdminAccess()
  const month = monthStart()
  const operationId = randomUUID()
  const record = async (status: ManualAnalyticsOutcome | 'started', metadata: Record<string, unknown> = {}) => {
    try {
      await auditPlatformAnalyticsAction({
        actorUserId: admin.userId,
        operationId,
        action: status === 'completed' ? input.action : `${input.action}_${status}`,
        label: `${input.label} · ${manualOutcomeLabels[status]}`,
        metadata: { month, operationId, status, ...metadata },
      })
      return true
    } catch {
      return false
    }
  }

  const finish = async (
    status: ManualAnalyticsOutcome,
    counts: ManualAnalyticsCounts | null,
    reason: ManualAnalyticsReceipt['reason'],
    metadata: Record<string, unknown>
  ): Promise<ManualAnalyticsReceipt> => {
    if (await record(status, { ...(counts ?? { companyCount: null }), ...metadata })) {
      return { operationId, status, reason, counts }
    }
    return { operationId, status: 'unconfirmed', reason: 'final_audit', counts: null }
  }

  if (!(await record('started'))) {
    return { operationId, status: 'failed', reason: 'start_audit', counts: null }
  }
  try {
    let companyIds: string[]
    try {
      companyIds = await listAnalyticsCompanyIds()
    } catch {
      return await finish('failed', null, 'inventory', { failureStage: 'inventory' })
    }

    const { results, failed } = await runAnalyticsCompanyBatch(
      `analytics/manual/${input.action}`,
      companyIds,
      companyId => input.step(companyId, month, admin.userId)
    )
    const completedCompanyCount = results.filter(row => row.status === 'completed').length
    const partialCompanyCount = results.filter(row => row.status === 'partial').length
    const skippedCompanyCount = results.filter(row => row.status === 'skipped').length
    const unconfirmedCompanyCount = failed.filter(row => row.code === 'forecast_unconfirmed').length
    const failedCompanyCount = failed.length - unconfirmedCompanyCount

    let status: ManualAnalyticsOutcome
    if (partialCompanyCount > 0 || (completedCompanyCount > 0 && failed.length > 0)) status = 'partial'
    else if (unconfirmedCompanyCount > 0) status = 'unconfirmed'
    else if (failedCompanyCount > 0) status = 'failed'
    else if (completedCompanyCount > 0) status = 'completed'
    else status = 'skipped'

    const counts = {
      companyCount: companyIds.length,
      completedCompanyCount,
      partialCompanyCount,
      failedCompanyCount,
      skippedCompanyCount,
      unconfirmedCompanyCount,
    }

    return await finish(status, counts, null, {
      companyResults: [
        ...results,
        ...failed.map(row => ({
          companyId: row.companyId,
          status: row.code === 'forecast_unconfirmed' ? 'unconfirmed' : 'failed',
          errorCode: row.code,
          traceId: row.trace_id,
          ...input.forecastProgress?.get(row.companyId),
          ...(row.code === 'data_quality_failed' ? { metricsStatus: 'skipped' } : {}),
        })),
      ],
    })
  } finally {
    revalidatePath('/admin/platform/analytics')
    revalidatePath('/admin/audit')
  }
}

export async function rebuildPlatformAnalyticsAction() {
  return runManualAnalyticsBatch({
    action: 'platform_analytics_rebuilt',
    label: 'Manuell plattformsanalys',
    step: async (companyId, month) => {
      let metricsStatus: 'completed' | 'skipped'
      try {
        metricsStatus = await buildCompanyMonthlyMetrics(companyId, month, { receipt: true })
      } catch {
        throw companyStepFailure('monthly_metrics_failed')
      }
      try {
        const { issues } = await scanCompanyDataQuality(companyId, month)
        return { status: 'completed', issues, metricsStatus }
      } catch {
        if (metricsStatus === 'skipped') throw companyStepFailure('data_quality_failed')
        return { status: 'partial', errorCode: 'data_quality_failed', metricsStatus }
      }
    },
  })
}

// Keep the void/throw contract for callers that cannot display a receipt.
export async function runPlatformForecastAction(): Promise<void> {
  const receipt = await runPlatformForecastReceiptAction()
  if (receipt.status !== 'completed' && receipt.status !== 'skipped') {
    throw new Error(`Plattformsprognosen kunde inte slutföras för alla bolag. Körnings-ID ${receipt.operationId}`)
  }
}

type ForecastProgress = {
  forecastRunId: string
  lastConfirmedPhase: 'run_created' | 'items_persisted' | 'forecast_completed'
  persistedItems?: number
}

// An acknowledged run can be completed even when the subsequent metrics build failed.
// Read only that run after errors. Its state never proves the entire step succeeded.
async function confirmedForecastProgress(companyId: string, forecastRunId: string): Promise<ForecastProgress> {
  const created: ForecastProgress = { forecastRunId, lastConfirmedPhase: 'run_created' }
  try {
    const { data, error } = await supabaseService.from('forecast_runs')
      .select('id,status,forecast_run_items(count)')
      .eq('company_id', companyId)
      .eq('id', forecastRunId)
      .eq('forecast_run_items.company_id', companyId)
      .maybeSingle()
    if (error || data?.id !== forecastRunId) return created
    const count = data.forecast_run_items?.[0]?.count
    const persistedItems = typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : undefined
    return {
      forecastRunId,
      persistedItems,
      lastConfirmedPhase: data.status === 'completed' ? 'forecast_completed' : persistedItems ? 'items_persisted' : 'run_created',
    }
  } catch {
    return created
  }
}

export async function runPlatformForecastReceiptAction() {
  const forecastProgress = new Map<string, ForecastProgress>()
  return runManualAnalyticsBatch({
    action: 'platform_forecast_run',
    label: 'Manuell plattformsprognos',
    forecastProgress,
    step: async (companyId, month, actorUserId) => {
      let forecastRunId: string | undefined
      try {
        if (!(await hasCustomerAnalyticsData(companyId))) return { status: 'skipped', reason: 'no_customer_data' }
        forecastRunId = await createForecastRun({ companyId, periodStart: month, createdBy: actorUserId })
        const result = await generateForecastRunItems({ companyId, forecastRunId, periodStart: month })
        return { status: 'completed', forecastRunId, ...result }
      } catch {
        if (forecastRunId) forecastProgress.set(companyId, await confirmedForecastProgress(companyId, forecastRunId))
        throw companyStepFailure('forecast_unconfirmed')
      }
    },
  })
}

export async function rebuildCompanyAnalyticsAction(formData: FormData) {
  const admin = await requirePlatformAdminAccess()
  const companyId = String(formData.get('companyId') ?? '')
  if (!companyId) throw new Error('Bolag saknas.')
  const month = monthStart()
  await buildCompanyMonthlyMetrics(companyId, month)
  await scanCompanyDataQuality(companyId, month)
  await auditPlatformAnalyticsAction({
    actorUserId: admin.userId,
    action: 'company_analytics_rebuilt',
    label: 'Bolagsanalys ombyggd',
    companyId,
    metadata: { month },
  })
  revalidatePath(`/admin/platform/companies/${companyId}/analytics`)
}

export async function runCompanyForecastAction(formData: FormData) {
  const admin = await requirePlatformAdminAccess()
  const companyId = String(formData.get('companyId') ?? '')
  if (!companyId) throw new Error('Bolag saknas.')
  const month = monthStart()
  let skipped: ForecastRunSkippedError | null = null
  try {
    await runCompanyForecast({ companyId, periodStart: month, createdBy: admin.userId })
  } catch (error) {
    if (!(error instanceof ForecastRunSkippedError)) throw error
    skipped = error
  }
  await auditPlatformAnalyticsAction({
    actorUserId: admin.userId,
    action: 'company_forecast_run',
    label: skipped?.message ?? 'Bolagsprognos körd',
    companyId,
    metadata: { month, ...(skipped ? { skipped: skipped.reason } : {}) },
  })
  revalidatePath(`/admin/platform/companies/${companyId}/analytics`)
}
