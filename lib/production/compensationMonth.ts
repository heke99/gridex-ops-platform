import { isSharedBillingFailure, leaveBillingReview } from '@/lib/billing/monthlyReview'
import { supabaseService } from '@/lib/supabase/service'
import { invoiceDecimal, multiplyInvoiceDecimals, subtractInvoiceDecimals } from '@/lib/pricing/exactInvoiceDecimal'
import { addCalendarDays, stockholmDateForInstant } from '@/lib/time/stockholm'
import { calculateCompensation, type CompensationInput, type CompensationResult } from './compensation'
import { productionPriceModelSchema } from './priceModel'
import type { CustomerVatStatus } from './vatStatus'

type Row = Record<string, unknown>
export type StatementBasis = {
  companyId: string; customerId: string; supplyPeriodId: string; meteringPointId: string
  periodMonth: string; firstDay: string; lastDay: string; cancelled: boolean; priceArea: string | null
  isAgent: boolean; contractId: string | null; contractSnapshotId: string | null; contractProduction: Row | null
  agentCoverage?: Record<string, string | null>
  signedTermVersionId?: null
  confirmedFeeVatPercent: string | null; exemptionWarningDistanceSek: string | null
  mandates: Array<{ id: string; sequence: number; validFrom: string; mandate: Record<string, { included: boolean }> | null }>
  models: Array<{ id: string; sequence: number; validFrom: string; model: Row | null
    selfBillingTerms: string | null; spotPaymentAccepted?: boolean }>
  vatStatuses: CustomerVatStatus[]
  intervals: Array<{ id: string; start: string; end: string; kwh: string; sourceMessageId: string | null
    sharing?: CompensationInput['intervals'][number]['sharing']; qualityEstablished: boolean; qualified: boolean; qualityStatus: string | null; billingStatus: string; billingGateStatus: string }>
  spotPrices: Array<{ id: string; start: string; orePerKwh: string; source: string }>
}
type Month = { companyId: string; billingMonth: string; actorUserId: string; automationRun?: { id: string; lockToken: string } }
type Receipt = { id: string; invoiceable: boolean; alert: 'over' | 'near' | null; replayed: boolean }
const nonempty = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0
const quarter = 900_000

function matchesSnapshot(snapshot: Row | null, price: string): boolean {
  if (!snapshot || snapshot.enabled !== true) return false
  const ore = snapshot.compensation_ore_per_kwh, sek = snapshot.compensation_sek_per_kwh
  if (ore == null && sek == null) return false
  const expected = invoiceDecimal(price)
  return [ore, sek].every((value, i) => {
    if (value == null) return true
    if (typeof value === 'number' ? !Number.isFinite(value) || value < 0 :
        typeof value !== 'string' || !/^\d+(\.\d+)?$/.test(value)) return false
    const actual = multiplyInvoiceDecimals(invoiceDecimal(String(value)), invoiceDecimal(i ? 100 : 1))
    return subtractInvoiceDecimals(actual, expected).numerator === BigInt(0)
  })
}

export function calculateStatement(b: StatementBasis): CompensationResult {
  const stop = (code: 'cancelled' | 'mandate_missing' | 'contract_price_unconfirmed' | 'production_values_invalid' | 'model_invalid', day = b.firstDay): CompensationResult => ({
    amountSekExVat: null, amountSekIncVat: null, feesSekIncVat: null, fees: [], lines: [], groups: [],
    holds: [{ code, day }], invoiceable: false,
  })
  if (b.cancelled) return stop('cancelled')
  if (typeof b.isAgent !== 'boolean') return stop('mandate_missing')
  const ids = new Set<string>()
  const sharingDays = new Set<string>()
  for (const row of b.intervals) {
    const start = Date.parse(row.start)
    if (!nonempty(row.id) || ids.has(row.id) || !nonempty(row.sourceMessageId) || row.qualified !== true ||
        row.qualityEstablished !== true || row.qualityStatus !== null || row.billingStatus !== 'billable' ||
        row.billingGateStatus !== 'eligible' || start % quarter !== 0 || Date.parse(row.end) - start !== quarter ||
        typeof row.kwh !== 'string') return stop('production_values_invalid')
    if (row.sharing !== undefined) sharingDays.add(stockholmDateForInstant(row.start))
    ids.add(row.id)
  }
  const models: CompensationInput['models'][number][] = []
  // A malformed price list belongs to this period. Don't let .filter throw
  // a TypeError, which the RPC boundary must treat as a possible lost reply.
  if (!Array.isArray(b.models)) throw new Error('production_period_models_invalid')
  const snapshot = b.contractId === null ? null : b.contractProduction
  const signedModel = snapshot?.price_model
  const locked = signedModel == null ? null : productionPriceModelSchema.safeParse(signedModel)
  for (let day = b.firstDay; day <= b.lastDay; day = addCalendarDays(day, 1)) {
    const current = b.models.filter(row => row.validFrom <= day).sort((a, z) => z.sequence - a.sequence)[0]
    if (!current) return stop('model_invalid')
    if (b.isAgent && b.agentCoverage?.[day] !== 'own') {
      const mandate = b.mandates.filter(row => row.validFrom <= day).sort((a, z) => z.sequence - a.sequence)[0]?.mandate
      if (!nonempty(b.agentCoverage?.[day]) || mandate?.calculation?.included !== true) return stop('mandate_missing', day)
    }
    const parsed = locked ?? productionPriceModelSchema.safeParse(current.model)
    if (!parsed.success) return stop('model_invalid')
    const model = parsed.data
    if (b.contractId !== null) {
      if (model.negativePrice === 'pay_negative_spot_only') return stop('contract_price_unconfirmed')
      if (!b.contractSnapshotId || snapshot?.enabled !== true) return stop('contract_price_unconfirmed')
      if (signedModel == null && (invoiceDecimal(model.monthlyFeeSekExVat).numerator !== BigInt(0) ||
          (model.sharedUnusedCompensated && sharingDays.has(day)))) return stop('contract_price_unconfirmed')
      // Legacy snapshots state a flat final price. Never silently add a second adjustment.
      if (signedModel == null || snapshot.compensation_ore_per_kwh != null || snapshot.compensation_sek_per_kwh != null) {
        if (model.kind !== 'fixed' || !matchesSnapshot(snapshot, model.fixedOrePerKwh) ||
            invoiceDecimal(model.adjustmentOrePerKwh).numerator !== BigInt(0)) return stop('contract_price_unconfirmed')
      }
    }
    if (models.at(-1)?.id === current.id) continue
    if (model.kind === 'quarter_hour' && (!b.priceArea || b.spotPrices.some(p =>
      !nonempty(p.source) || !nonempty(p.id) || typeof p.orePerKwh !== 'string' || !/^-?\d+(\.\d+)?$/.test(p.orePerKwh)))) return stop('model_invalid')
    models.push({ id: current.id, sequence: current.sequence, validFrom: current.validFrom, model, spotPaymentAccepted: current.spotPaymentAccepted === true })
  }
  return calculateCompensation({ ...b, models }, locked?.success ? locked.data : undefined)
}

export async function prepareProductionMonth(input: Month) {
  const scope = {
    p_company_id: input.companyId, p_period_month: input.billingMonth, p_actor_user_id: input.actorUserId,
    p_run_id: input.automationRun?.id ?? null, p_lock_token: input.automationRun?.lockToken ?? null,
  }
  const list = await supabaseService.rpc('ediel_production_compensation_periods_v1' as never, scope as never)
  if (list.error) throw list.error
  const periods = list.data as unknown as string[]
  if (!Array.isArray(periods) || !periods.every(nonempty) || new Set(periods).size !== periods.length)
    throw new Error('production_month_scope_invalid')
  type Step = 'read' | 'calculate' | 'save'
  type Failed = { id: null; invoiceable: false; failureStep: Step }
  const receipts: Array<(Receipt | Failed) & { supplyPeriodId: string }> = []
  const savedIds = new Set<string>()
  for (const id of periods) {
    let step: Step = 'read'
    try {
      const result = await supabaseService.rpc('ediel_production_compensation_inputs_v1' as never, {
        ...scope, p_supply_period_id: id,
      } as never)
      if (result.error) throw result.error
      const bases = result.data as unknown as StatementBasis[]
      const basis = bases?.[0]
      if (!Array.isArray(bases) || bases.length !== 1 || basis?.companyId !== input.companyId ||
          basis.supplyPeriodId !== id || basis.periodMonth !== input.billingMonth ||
          !nonempty(basis.customerId) || !nonempty(basis.meteringPointId) ||
          !basis.firstDay.startsWith(input.billingMonth+'-') || !basis.lastDay.startsWith(input.billingMonth+'-') ||
          (!basis.cancelled && basis.firstDay > basis.lastDay)) throw new Error('production_month_scope_invalid')
      step = 'calculate'
      const statement = calculateStatement(basis)
      step = 'save'
      const saved = await supabaseService.rpc('ediel_save_production_compensation_v1' as never, {
        ...scope, p_supply_period_id: basis.supplyPeriodId, p_basis: basis, p_result: statement,
      } as never)
      if (saved.error) throw saved.error
      const row = saved.data as unknown as Receipt
      if (!nonempty(row?.id) || typeof row.invoiceable !== 'boolean' || (row.invoiceable && !statement.invoiceable) ||
        savedIds.has(row.id) || typeof row.replayed !== 'boolean' || ![null, 'over', 'near'].includes(row.alert)) throw new Error('production_compensation_receipt_invalid')
      savedIds.add(row.id)
      receipts.push({ supplyPeriodId: basis.supplyPeriodId, id: row.id, invoiceable: row.invoiceable, alert: row.alert, replayed: row.replayed })
    } catch (error) {
      // Broken identity, authorization or lock ownership affects the entire run.
      const e = error as { code?: string; message?: string } | null
      if (isSharedBillingFailure(error) || /scope|(?:^|_)lock|receipt_invalid/i.test(e?.message ?? '')) throw error
      // Retain the period in the run metadata and the exclusion list for ordinary billing.
      receipts.push({ supplyPeriodId: id, invoiceable: false, id: null, failureStep: step })
      if (input.automationRun) await leaveBillingReview(input.companyId, { table: 'customer_supply_periods', id },
        `Kontrollera produktionsersättningen för ${input.billingMonth}. Beräkningen för leveransperiod ${id} kunde inte slutföras.`,
        input.actorUserId)
    }
  }
  return { receipts, blocked: receipts.filter(r => !r.invoiceable).length }
}
