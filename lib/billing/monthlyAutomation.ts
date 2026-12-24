import { requireTenantInvoiceProvider } from '@/lib/billing/providers/registry'
import { randomUUID } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { generateBillingUnderlaysForMonth } from '@/lib/billing/underlayEngine'
import { getBillingPeriodLock } from '@/lib/billing/invoiceReadiness'
import { prepareInvoiceDraftsForReview } from '@/lib/billing/invoiceReviewPrepare'
import { withAutomationLock } from '@/lib/automation/locks'
import { assertPlatformSchemaReady } from '@/lib/platform/schemaReadiness'
import { parseBillingMonth, previousStockholmBillingMonth } from '@/lib/time/stockholm'
import { prepareProductionMonth } from '@/lib/production/compensationMonth'
import { runMeteringMarketDataAutopilot, type MeteringAutopilotResult } from '@/lib/metering/monthlyAutopilot'

type JsonRecord = Record<string, unknown>
type MonthlyBillingAutomationStatus = 'running' | 'completed' | 'completed_with_blockers' | 'failed'

export type MonthlyBillingAutomationCompanyResult = {
  companyId: string
  billingMonth: string
  status: MonthlyBillingAutomationStatus
  automationRunId: string | null
  metering?: MeteringAutopilotResult | null
  underlayResult?: Awaited<ReturnType<typeof generateBillingUnderlaysForMonth>> | null
  preparation?: Awaited<ReturnType<typeof prepareInvoiceDraftsForReview>> | null
  prepared?: number
  blocked?: number
  failed?: number
  error?: string | null
}

function text(value: unknown): string | null { return typeof value === 'string' && value.trim() ? value.trim() : null }
function billingMonth(value: unknown): string { return parseBillingMonth(text(value) ?? previousStockholmBillingMonth()).value }

async function listCompanies(companyId?: string | null): Promise<JsonRecord[]> {
  const select = 'id,status,is_active,billing_automation_enabled,invoice_export_enabled,invoice_export_target_system,billing_provider_environment'
  if (companyId) {
    const response = await supabaseService.from('companies').select(select).eq('id', companyId).maybeSingle()
    if (response.error) throw response.error
    if (!response.data) throw new Error('Tenant saknas.')
    return [response.data as JsonRecord]
  }
  const rows: JsonRecord[] = []
  for (let from = 0; ; from += 200) {
    const response = await supabaseService.from('companies').select(select).eq('billing_automation_enabled', true).eq('is_active', true).eq('status', 'active').order('id', { ascending: true }).range(from, from + 199)
    if (response.error) throw response.error
    const page = (response.data ?? []) as JsonRecord[]
    rows.push(...page)
    if (page.length < 200) return rows
  }
}

function validateCompany(company: JsonRecord) {
  if (company.is_active !== true || String(company.status) !== 'active') throw new Error('Tenant är inte aktiv.')
  if (company.billing_automation_enabled !== true) throw new Error('Faktureringsautomation är inte aktiverad för tenant.')
  if (company.invoice_export_enabled !== true) throw new Error('Fakturaförberedelse är inte aktiverad för tenant.')
  return requireTenantInvoiceProvider(company)
}

async function insertRun(input: { companyId: string; periodMonth: string; actorUserId: string | null; lockKey: string; lockToken: string }) {
  const [year, month] = input.periodMonth.split('-').map(Number)
  const result = await supabaseService.from('billing_automation_runs').insert({ company_id: input.companyId, billing_year: year, billing_month: month, period_month: input.periodMonth, status: 'running', started_at: new Date().toISOString(), created_by: input.actorUserId, updated_by: input.actorUserId, lock_key: input.lockKey, lock_token: input.lockToken, export_requested: false, export_confirmed: false, metadata: { source: 'monthly_billing_prepare_only_v3', approval_required: true, metering_autopilot: true, run_id: randomUUID() } }).select('id').single()
  if (result.error) throw result.error
  return String(result.data.id)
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

export async function runMonthlyBillingAutomationForCompany(input: { companyId: string; billingMonth?: string | null; actorUserId?: string | null; companyConfig?: JsonRecord | null }): Promise<MonthlyBillingAutomationCompanyResult> {
  await assertPlatformSchemaReady()
  const periodMonth = billingMonth(input.billingMonth)
  const actorUserId = text(input.actorUserId) ?? text(process.env.GRIDEX_AUTOMATION_USER_ID)
  if (!actorUserId) throw new Error('GRIDEX_AUTOMATION_USER_ID krävs för mätvärdes- och faktureringsautopilot.')
  const company = input.companyConfig ?? (await listCompanies(input.companyId))[0]
  const { environment, provider } = validateCompany(company)
  const lockKey = `billing-monthly-prepare:${input.companyId}:${periodMonth}`

  return withAutomationLock({
    lockKey,
    companyId: input.companyId,
    ttlSeconds: 21_600,
    metadata: { domain: 'monthly_billing_prepare', billingMonth: periodMonth, meteringAutopilot: true },
    run: async (lock) => {
      const automationRunId = await insertRun({ companyId: input.companyId, periodMonth, actorUserId, lockKey: lock.lockKey, lockToken: lock.lockToken })
      const finishScope = { companyId: input.companyId, periodMonth, automationRunId, actorUserId, lockToken: lock.lockToken }
      const prepareRun = async (): Promise<{
        terminal: Omit<Parameters<typeof finishRun>[0], keyof typeof finishScope>
        result: MonthlyBillingAutomationCompanyResult
      }> => {
        try {
          const periodLock = await getBillingPeriodLock({ companyId: input.companyId, billingMonth: periodMonth })
          if (periodLock && ['locked', 'exported', 'closed'].includes(String(periodLock.status))) {
            return {
              terminal: { status: 'completed', totalPrepared: 0, metadata: { source: 'monthly_billing_prepare_only_v3', no_op: true, reason: 'billing_period_locked', period_lock_status: periodLock.status } },
              result: { companyId: input.companyId, billingMonth: periodMonth, status: 'completed', automationRunId, prepared: 0, blocked: 0, failed: 0 },
            }
          }

          const metering = await runMeteringMarketDataAutopilot({ companyId: input.companyId, billingMonth: periodMonth, actorUserId })
          const production = await prepareProductionMonth({
            companyId: input.companyId, billingMonth: periodMonth, actorUserId,
            automationRun: { id: automationRunId, lockToken: lock.lockToken },
          })
          const underlayResult = await generateBillingUnderlaysForMonth({
            companyId: input.companyId,
            billingMonth: periodMonth,
            createdBy: actorUserId,
            separateProductionPeriodIds: production.receipts.map(row => row.supplyPeriodId),
            automationRun: { id: automationRunId, lockToken: lock.lockToken },
          })
          const preparation = await prepareInvoiceDraftsForReview({
            companyId: input.companyId, billingMonth: periodMonth, environment, provider, actorUserId,
            priceTimelineReviewContractIds: underlayResult.priceTimelineReviewContractIds,
            ...(provider === 'file_export' && environment === 'test' ? {
              freshPriceableUnderlayIds: underlayResult.results.flatMap(row =>
                row.status === 'ready_for_pricing' && row.underlayId ? [row.underlayId] : []),
            } : {}),
          })
          const meteringBlockers = metering.review + metering.stopped + metering.requested
          // Historic locked estimates have no draft in the month being prepared.
          const reconciliationBlockers = underlayResult.lockedEstimateReconciliationReviewCount ?? 0
          // OPS-1811B-10: review cases that never became a stored underlay are invisible
          // to preparation; stored review underlays are already counted there.
          const unsavedReviewUnderlays = underlayResult.results.filter(row =>
            row.status === 'needs_review' && !row.underlayId).length
          const blocked = preparation.blocked + meteringBlockers + production.blocked +
            (preparation.timelineReviewsWithoutUnderlays ?? 0) + reconciliationBlockers + unsavedReviewUnderlays
          const status: MonthlyBillingAutomationStatus = blocked > 0 || preparation.failed > 0 ? 'completed_with_blockers' : 'completed'
          return {
            terminal: { status, totalUnderlays: preparation.underlays, totalBlocked: blocked, totalPrepared: preparation.created, metadata: { source: 'monthly_billing_prepare_only_v3', approval_required: true, metering_autopilot: metering, production: production.receipts, held_points: underlayResult.heldPoints ?? [], underlay_result: underlayResult, preparation } },
            result: { companyId: input.companyId, billingMonth: periodMonth, status, automationRunId, metering, underlayResult, preparation, prepared: preparation.created, blocked, failed: preparation.failed },
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : 'Okänt fel i månatlig fakturaförberedelse.'
          return {
            terminal: { status: 'failed', failureReason: message, metadata: { source: 'monthly_billing_prepare_only_v3', error: message } },
            result: { companyId: input.companyId, billingMonth: periodMonth, status: 'failed', automationRunId, error: message },
          }
        }
      }

      const { terminal, result } = await prepareRun()
      await finishRun({ ...finishScope, ...terminal })
      return result
    },
  })
}

export async function runMonthlyBillingAutomation(input: { companyId?: string | null; billingMonth?: string | null; actorUserId?: string | null } = {}) {
  await assertPlatformSchemaReady()
  const companies = await listCompanies(input.companyId)
  const results: MonthlyBillingAutomationCompanyResult[] = []
  for (const company of companies) {
    const companyId = text(company.id)
    if (!companyId) continue
    results.push(await runMonthlyBillingAutomationForCompany({ companyId, billingMonth: input.billingMonth, actorUserId: input.actorUserId, companyConfig: company }))
  }
  return { billingMonth: billingMonth(input.billingMonth), processed: results.length, completed: results.filter((row) => row.status === 'completed').length, completedWithBlockers: results.filter((row) => row.status === 'completed_with_blockers').length, failed: results.filter((row) => row.status === 'failed').length, results }
}
