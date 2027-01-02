import { mapWithConcurrency } from '@/lib/performance/mapWithConcurrency'
import { ACTOR_FORBIDDEN_MESSAGE, closeMonthlyBillingActorCase, closeSettledMonthlyBillingActorCases, isMonthlyBillingActorForbidden, openMonthlyBillingActorCase } from '@/lib/billing/monthlyBillingActorCase'
import { requireTenantInvoiceProvider } from '@/lib/billing/providers/registry'
import { prepareInternalMonthlyDrafts, type InternalMonthlyDraft } from './internalMonthlyDrafts'
import { readMonthlyDraftMode } from './monthlyDraftSettings'
import { randomUUID } from 'node:crypto'
import { maintainBillingLease, renewMonthlyBillingLease } from './monthLease'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { generateBillingUnderlaysForMonth } from '@/lib/billing/underlayEngine'
import { reviewBrpDays } from './brpDayReview'
import { countMeteringStops, selectInternalDrafts } from './stoppedCustomers'
import { getBillingPeriodLock } from '@/lib/billing/invoiceReadiness'
import { prepareInvoiceDraftsForReview } from '@/lib/billing/invoiceReviewPrepare'
import { AutomationAlreadyRunningError, releaseAutomationLock } from '@/lib/automation/locks'
import { assertPlatformSchemaReady } from '@/lib/platform/schemaReadiness'
import { parseBillingMonth, previousStockholmBillingMonth } from '@/lib/time/stockholm'
import { prepareProductionMonth } from '@/lib/production/compensationMonth'
import { productionFunctionMissing, productionOffsetEnabled } from '@/lib/production/invoiceOffset'
import { runMeteringMarketDataAutopilot, type MeteringAutopilotResult } from '@/lib/metering/monthlyAutopilot'

type JsonRecord = Record<string, unknown>
type MonthlyBillingAutomationStatus = 'running' | 'completed' | 'completed_with_blockers' | 'failed'

export type MonthlyBillingAutomationCompanyResult = {
  companyId: string
  billingMonth: string
  status: MonthlyBillingAutomationStatus | 'busy'
  automationRunId: string | null
  metering?: MeteringAutopilotResult | null
  underlayResult?: Awaited<ReturnType<typeof generateBillingUnderlaysForMonth>> | null
  preparation?: Awaited<ReturnType<typeof prepareInvoiceDraftsForReview>> | null
  internalDrafts?: InternalMonthlyDraft[]
  prepared?: number
  blocked?: number
  failed?: number
  error?: string | null
}

function text(value: unknown): string | null { return typeof value === 'string' && value.trim() ? value.trim() : null }
function billingMonth(value: unknown): string { return parseBillingMonth(text(value) ?? previousStockholmBillingMonth()).value }

async function listCompanies(companyId?: string | null): Promise<JsonRecord[]> {
  const select = 'id,status,is_active,billing_automation_enabled,invoice_export_enabled,invoice_export_target_system,billing_provider_environment,billing_settings'
  const query = () => supabaseService.from('companies').select(select)
  if (companyId) {
    const response = await query().eq('id', companyId).maybeSingle()
    if (response.error) throw response.error
    if (!response.data) throw new Error('Tenant saknas.')
    return [response.data as JsonRecord]
  }
  const rows: JsonRecord[] = []
  for (let from = 0; ; from += 200) {
    const response = await query().eq('billing_automation_enabled', true).eq('is_active', true).eq('status', 'active').order('id', { ascending: true }).range(from, from + 199)
    if (response.error) throw response.error
    const page = (response.data ?? []) as JsonRecord[]
    rows.push(...page)
    if (page.length < 200) return rows
  }
}

/** Bolaget som väntat längst sedan sin senaste start kommer först. Ett bolag som aldrig körts är allra först. */
async function longestWaitingFirst(companies: JsonRecord[]): Promise<JsonRecord[]> {
  if (companies.length < 2) return companies
  const started = new Map<string, string>()
  for (let from = 0; from < companies.length; from += 25) {
    await mapWithConcurrency(companies.slice(from, from + 25), 6, async company => {
      const latest = await tenantSelect(String(company.id), 'billing_automation_runs', 'started_at')
        .order('started_at', { ascending: false }).limit(1).maybeSingle<{ started_at: string | null }>()
      if (latest.error) throw latest.error
      if (latest.data?.started_at) started.set(String(company.id), new Date(latest.data.started_at).toISOString())
    })
  }
  const waited = (company: JsonRecord) => started.get(String(company.id)) ?? ''
  return [...companies].sort((a, b) => waited(a).localeCompare(waited(b)) || String(a.id).localeCompare(String(b.id)))
}

async function validateCompany(companyId: string, company: JsonRecord) {
  if (company.id !== companyId) throw new Error('Fel bolag för månadskörningen.')
  if (company.is_active !== true || String(company.status) !== 'active') throw new Error('Tenant är inte aktiv.')
  if (company.billing_automation_enabled !== true) throw new Error('Faktureringsautomation är inte aktiverad för tenant.')
  const settings = company.billing_settings as JsonRecord | null
  if (company.invoice_export_enabled !== true || settings?.monthly_drafts !== undefined) {
    const mode = await readMonthlyDraftMode(companyId)
    if (company.invoice_export_target_system !== mode.provider ||
        company.billing_provider_environment !== (mode.provider === null ? null : mode.environment)) {
      throw new Error('Bolagets inställningar ändrades före körningen.')
    }
    return mode
  }
  return requireTenantInvoiceProvider(company)
}

async function finishRun(input: {
  companyId: string
  periodMonth: string
  automationRunId: string
  actorUserId: string
  lockToken: string
  status: MonthlyBillingAutomationStatus
  totalUnderlays?: number
  totalBlocked?: number
  totalPrepared?: number
  failureReason?: string | null
  metadata?: JsonRecord
}) {
  const args = {
    p_company_id: input.companyId,
    p_period_month: input.periodMonth,
    p_run_id: input.automationRunId,
    p_actor_user_id: input.actorUserId,
    p_lock_token: input.lockToken,
    p_status: input.status,
    p_total_underlays: input.totalUnderlays ?? null,
    p_total_blocked: input.totalBlocked ?? null,
    p_total_prepared: input.totalPrepared ?? null,
    p_failure_reason: input.failureReason ?? null,
    p_metadata: input.metadata ?? {},
  }
  const rpc = supabaseService.rpc.bind(supabaseService) as unknown as (
    name: 'gridex_finish_monthly_billing_run_v1',
    parameters: typeof args,
  ) => PromiseLike<{ data: unknown; error: { message: string } | null }>
  const result = await rpc('gridex_finish_monthly_billing_run_v1', args)
  if (result.error) throw result.error
  if (result.data !== input.automationRunId) throw new Error('Faktureringskörningen kunde inte slutföras atomiskt.')
}

/** Sena och rättade värden i äldre månader. Bara underlaget räknas om; en skickad elfaktura ändras aldrig. */
async function refreshOlderProductionMonths(input: { companyId: string; periodMonth: string; actorUserId: string; run: { id: string; lockToken: string } }) {
  if (!productionOffsetEnabled()) return null
  const { data, error } = await supabaseService.rpc('ediel_stale_production_periods_v1' as never, {
    p_company_id: input.companyId, p_run_month: input.periodMonth, p_actor_user_id: input.actorUserId, p_run_id: input.run.id, p_lock_token: input.run.lockToken,
  } as never)
  if (error && productionFunctionMissing(error, 'ediel_stale_production_periods_v1')) return null
  if (error) throw error
  const months = data as unknown as string[]
  if (!Array.isArray(months) || months.some(month => !/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || month >= input.periodMonth)) throw new Error('production_month_scope_invalid')
  let blocked = 0
  for (const billingMonth of months) {
    blocked += (await prepareProductionMonth({ companyId: input.companyId, billingMonth, actorUserId: input.actorUserId, automationRun: input.run })).blocked
  }
  return { months, blocked }
}

export async function runMonthlyBillingAutomationForCompany(input: { companyId: string; billingMonth?: string | null; actorUserId?: string | null; companyConfig?: JsonRecord | null; retryRunId?: string }): Promise<MonthlyBillingAutomationCompanyResult> {
  await assertPlatformSchemaReady()
  const periodMonth = billingMonth(input.billingMonth)
  const actorUserId = text(input.actorUserId) ?? text(process.env.GRIDEX_AUTOMATION_USER_ID)
  if (!actorUserId) throw new Error('GRIDEX_AUTOMATION_USER_ID krävs för mätvärdes- och faktureringsautopilot.')
  const company = input.companyConfig ?? (await listCompanies(input.companyId))[0]
  const { environment, provider } = await validateCompany(input.companyId, company)
  const lockKey = `billing-monthly-prepare:${input.companyId}:${periodMonth}`

  const lockToken = randomUUID()
  const started = await supabaseService.rpc('gridex_begin_monthly_billing_run_v1' as never, {
    p_company_id: input.companyId, p_period_month: periodMonth, p_actor_user_id: actorUserId,
    p_lock_token: lockToken, p_retry_id: input.retryRunId ?? null,
  } as never)
  if (started.error) throw started.error
  if (started.data === null) throw new AutomationAlreadyRunningError(lockKey)
  const automationRunId = text(started.data)
  if (!automationRunId) throw new Error('Månadskörningen kunde inte starta.')
  const lease = { companyId: input.companyId, periodMonth, lockToken, runId: automationRunId }
  try {
    const finishScope = { companyId: input.companyId, periodMonth, automationRunId, actorUserId, lockToken }
    const prepareRun = async (): Promise<{
      terminal: Omit<Parameters<typeof finishRun>[0], keyof typeof finishScope>
      result: MonthlyBillingAutomationCompanyResult
    }> => {
      try {
        const olderProduction = provider === null ? null : await refreshOlderProductionMonths({ companyId: input.companyId, periodMonth, actorUserId, run: { id: automationRunId, lockToken } })
        const older = olderProduction?.months.length ? { older_production: olderProduction } : {}
        const periodLock = await getBillingPeriodLock({ companyId: input.companyId, billingMonth: periodMonth })
        if (periodLock && ['locked', 'exported', 'closed'].includes(String(periodLock.status))) {
          return {
            terminal: { status: 'completed', totalPrepared: 0, metadata: { source: 'monthly_billing_prepare_only_v3', no_op: true, reason: 'billing_period_locked', period_lock_status: periodLock.status, ...older } },
            result: { companyId: input.companyId, billingMonth: periodMonth, status: 'completed', automationRunId, prepared: 0, blocked: 0, failed: 0 },
          }
        }

        const metering = await runMeteringMarketDataAutopilot({
          companyId: input.companyId, billingMonth: periodMonth, actorUserId,
          ...(provider === null ? { internalDrafts: true } : {}),
        })
        const production = provider === null ? { receipts: [], blocked: 0 } : await prepareProductionMonth({
          companyId: input.companyId, billingMonth: periodMonth, actorUserId,
          automationRun: { id: automationRunId, lockToken },
        })
        const underlayResult = await generateBillingUnderlaysForMonth({
          companyId: input.companyId,
          billingMonth: periodMonth,
          createdBy: actorUserId,
          separateProductionPeriodIds: production.receipts.map(row => row.supplyPeriodId),
          automationRun: { id: automationRunId, lockToken },
        })
        const brp = environment === 'production'
          ? await reviewBrpDays(input.companyId, automationRunId, lockToken, underlayResult.results)
          : { receipts: [], blocked: 0, missingReviewTasks: [] }
        // An older validated underlay can still exist after this customer's
        // measurement check or underlay refresh failed during this run.
        const failedCustomers = new Set([...(metering.failedCustomerIds ?? []), ...(underlayResult.failedCustomerIds ?? [])])
        if (provider === null) {
          const selection = await selectInternalDrafts(input.companyId, metering, underlayResult, failedCustomers)
          const globalStops = production.blocked + (olderProduction?.blocked ?? 0) + brp.blocked
          const pending = selection.blocked + globalStops
          const blockedIds = underlayResult.results.flatMap(row =>
            row.status === 'needs_review' && row.underlayId ? [row.underlayId] : [])
          if (blockedIds.length) {
            const { reviewDraftPointGaps } = await import('./monthlyMeteringWindows')
            await reviewDraftPointGaps(input.companyId, periodMonth, actorUserId, blockedIds)
          }
          const drafts = globalStops || (pending && !selection.ids.length)
            ? [] : await prepareInternalMonthlyDrafts(lease, environment, selection.ids)
          const status = pending ? 'completed_with_blockers' : 'completed'
          return {
            terminal: { status, totalUnderlays: underlayResult.results.length, totalBlocked: pending, totalPrepared: 0,
              metadata: { source: 'monthly_internal_drafts_v1', approval_required: true, internal_drafts: drafts, brp_days: brp.receipts } },
            result: { companyId: input.companyId, billingMonth: periodMonth, status, automationRunId,
              internalDrafts: drafts, prepared: drafts.length, blocked: pending, failed: 0 },
          }
        }
        // Nekade avtal för en redan utesluten kund räknas via den osparade raden.
        // Ett avtal utan sådan rad eller utan säker kundkoppling måste fortfarande prövas.
        const unsavedPrices = new Set(underlayResult.unsavedPriceReviewContractIds)
        const reviewContracts = underlayResult.priceTimelineReviewContractIds?.filter(id => {
          const owner = underlayResult.priceTimelineReviewOwners?.[id]
          return !owner || !failedCustomers.has(owner) || !unsavedPrices.has(id)
        })
        const preparation = await prepareInvoiceDraftsForReview({
          companyId: input.companyId, billingMonth: periodMonth, environment, provider, actorUserId,
          priceTimelineReviewContractIds: reviewContracts,
          ...(failedCustomers.size ? { failedCustomerIds: [...failedCustomers] } : {}),
          ...(provider === 'file_export' && environment === 'test' ? {
            freshPriceableUnderlayIds: underlayResult.results.flatMap(row =>
              row.status === 'ready_for_pricing' && row.underlayId ? [row.underlayId] : []),
          } : {}),
        }, { id: automationRunId, lockToken })
        const meteringBlockers = await countMeteringStops(input.companyId, metering, underlayResult, failedCustomers)
        // Reviews of locked estimates are already included in the unsaved
        // results. The separate reconciliation count is a breakdown only.
        // OPS-1811B-10: review cases that never became a stored underlay are invisible
        // to preparation; stored review underlays are already counted there.
        const unsavedReviewUnderlays = underlayResult.results.filter(row =>
          row.status === 'needs_review' && !row.underlayId).length
        const blocked = brp.blocked + preparation.blocked + meteringBlockers + production.blocked + (olderProduction?.blocked ?? 0) +
          (preparation.timelineReviewsWithoutUnderlays ?? 0) + unsavedReviewUnderlays
        const status: MonthlyBillingAutomationStatus = blocked > 0 || preparation.failed > 0 ? 'completed_with_blockers' : 'completed'
        return {
          terminal: { status, totalUnderlays: preparation.underlays, totalBlocked: blocked, totalPrepared: preparation.created, metadata: { source: 'monthly_billing_prepare_only_v3', approval_required: true, metering_autopilot: metering, production: production.receipts, ...older, ...(brp.receipts.length ? { brp_days: brp.receipts } : {}), ...(brp.missingReviewTasks.length ? { brp_review_tasks_failed: brp.missingReviewTasks } : {}), held_points: underlayResult.heldPoints ?? [], underlay_result: underlayResult, preparation } },
          result: { companyId: input.companyId, billingMonth: periodMonth, status, automationRunId, metering, underlayResult, preparation, prepared: preparation.created, blocked, failed: preparation.failed },
        }
      } catch {
        // Både körningshistoriken och svaret till schemaläggaren får samma fasta text.
        const message = 'Förberedelsen avbröts.'
        return {
          terminal: { status: 'failed', failureReason: message, metadata: { source: 'monthly_billing_prepare_only_v3', error: message } },
          result: { companyId: input.companyId, billingMonth: periodMonth, status: 'failed', automationRunId, error: message },
        }
      }
    }

    const { terminal, result } = await maintainBillingLease(lease, renewMonthlyBillingLease, prepareRun)
    await finishRun({ ...finishScope, ...terminal })
    return result
  } finally {
    try { await releaseAutomationLock({ lockKey, lockToken }) }
    catch { console.error('[monthly-billing] release_failed', { companyId: input.companyId, periodMonth }) }
  }
}

export async function runMonthlyBillingAutomation(input: { companyId?: string | null; billingMonth?: string | null; actorUserId?: string | null; startBefore?: number } = {}) {
  await assertPlatformSchemaReady()
  const periodMonth = billingMonth(input.billingMonth)
  const companies = await longestWaitingFirst(await listCompanies(input.companyId))
  let postponed = 0
  if (!text(input.actorUserId)) await closeSettledMonthlyBillingActorCases({
    runningCompanyIds: new Set(companies.filter(company => company.is_active === true && company.status === 'active' && company.billing_automation_enabled === true).map(company => String(company.id))),
    actorUserId: text(process.env.GRIDEX_AUTOMATION_USER_ID), companyId: text(input.companyId),
  })
  async function runOne(company: JsonRecord): Promise<MonthlyBillingAutomationCompanyResult | undefined> {
    const companyId = text(company.id)
    if (!companyId) return
    if (input.startBefore !== undefined && Date.now() >= input.startBefore) { postponed += 1; return }
    try {
      const result = await runMonthlyBillingAutomationForCompany({
        companyId, billingMonth: periodMonth, actorUserId: input.actorUserId, companyConfig: company,
      })
      // Rader och belopp visas bara i bolagets behörighetskontrollerade vy.
      if (result.internalDrafts) delete result.internalDrafts
      // Bara automationskontots egen start visar att kontot får köra för bolaget.
      if (!text(input.actorUserId)) await closeMonthlyBillingActorCase(companyId)
      return result
    } catch (error) {
      // A refused claim must never finish or replace the current owner's run.
      // Keep database details and lock tokens out of the scheduler response.
      if (error instanceof AutomationAlreadyRunningError) {
        return { companyId, billingMonth: periodMonth, status: 'busy', automationRunId: null,
          error: 'En månadskörning pågår redan för bolaget.' }
      } else if (!text(input.actorUserId) && isMonthlyBillingActorForbidden(error) && await openMonthlyBillingActorCase(companyId, periodMonth)) {
        return { companyId, billingMonth: periodMonth, status: 'failed', automationRunId: null, error: ACTOR_FORBIDDEN_MESSAGE }
      } else {
        console.error('[monthly-billing] company_failed', { companyId, periodMonth })
        return { companyId, billingMonth: periodMonth, status: 'failed', automationRunId: null,
          error: 'Månadskörningen kunde inte slutföras för bolaget.' }
      }
    }
  }
  // Ge den som har väntat längst förtur. Om tiden räcker efter det
  // första bolaget kan tre skilda bolagslås vara aktiva samtidigt.
  const first = companies.length ? await runOne(companies[0]) : undefined
  const rest = await mapWithConcurrency(companies.slice(1), input.startBefore === undefined ? 1 : 3, runOne)
  const results = [first, ...rest].filter((item): item is MonthlyBillingAutomationCompanyResult => item !== undefined)
  return {
    billingMonth: periodMonth,
    processed: results.length,
    postponed,
    completed: results.filter(row => row.status === 'completed').length,
    completedWithBlockers: results.filter(row => row.status === 'completed_with_blockers').length,
    busy: results.filter(row => row.status === 'busy').length,
    failed: results.filter(row => row.status === 'failed').length,
    results,
  }
}
