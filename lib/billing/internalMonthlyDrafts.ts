import { isDeepStrictEqual } from 'node:util'
import { createHash } from 'node:crypto'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { lockedLinesHaveInvoiceFee } from '@/lib/customer-contracts/invoiceFeeRule'
import { calculateUnderlayPricingWithCore } from '@/lib/pricing/underlayPricingAdapter'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'
import { withBillingLease, type BillingLease } from './monthLease'
import type { Tables } from '@/supabase/database.types'
import { getBillingPeriodLock } from './invoiceReadiness'
import { readMonthlyDraftMode } from './monthlyDraftSettings'

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Det interna fakturautkastet behöver kontrolleras.')
}

async function source(companyId: string, billingMonth: string, billingUnderlayId: string) {
  const [year, month] = billingMonth.split('-').map(Number)
  const { data: row, error } = await tenantSelect(companyId, 'billing_underlays', 'id,customer_id,status,readiness_status,energy_direction,settlement_type,billing_period_start,billing_period_end,total_kwh,currency,missing_values_count,billing_block_reason,billing_blocked_by_case_id,invoice_readiness_status,invoice_export_locked_at,invoice_export_run_id,exported_at,contract_price_snapshot_id').eq('underlay_year', year).eq('underlay_month', month)
    .eq('id', billingUnderlayId).maybeSingle<Tables<'billing_underlays'>>()
  check(!error && row?.id === billingUnderlayId && row.customer_id && row.contract_price_snapshot_id &&
    row.currency === 'SEK' && row.status === 'validated' && row.readiness_status === 'ready' &&
    row.energy_direction === 'consumption' && row.settlement_type === 'invoice' && row.missing_values_count === 0 &&
    !row.billing_block_reason && !row.billing_blocked_by_case_id && !row.exported_at &&
    !row.invoice_export_locked_at && !row.invoice_export_run_id &&
    !['invoiced', 'exported', 'blocked'].includes(row.invoice_readiness_status ?? '') &&
    row.billing_period_start && row.billing_period_end && row.total_kwh !== null && Number.isFinite(row.total_kwh) && row.total_kwh >= 0)
  const { data, error: basisError } = await supabaseService.rpc('gridex_read_billing_underlay_source_basis_v1', {
    p_company_id: companyId, p_underlay_ids: [billingUnderlayId],
  })
  const basis = Array.isArray(data) && data.length === 1 ? data[0] : null
  check(!basisError && basis?.id === billingUnderlayId && basis.qualified === true &&
    basis.correctionRequired === false && Number(basis.totalKwh) === row.total_kwh &&
    typeof basis.sourceBasisHash === 'string' && /^[a-f0-9]{64}$/.test(basis.sourceBasisHash))
  const { requireInvoiceSourceCopiesAvailable } = await import('@/lib/ediel/retention/financeCopyRetention')
  await requireInvoiceSourceCopiesAvailable({ companyId, underlayId: billingUnderlayId })
  for (const table of ['customer_invoices', 'invoice_export_items', 'pricing_runs']) {
    const query = tenantSelect(companyId, table, 'id').eq('billing_underlay_id', billingUnderlayId)
    if (table === 'pricing_runs') query.eq('status', 'locked')
    const result = await query.limit(1)
    check(!result.error && result.data?.length === 0)
  }
  return {
    sourceBasisHash: String(basis.sourceBasisHash), snapshotId: String(row.contract_price_snapshot_id),
    periodStart: String(row.billing_period_start), periodEnd: String(row.billing_period_end), totalKwh: Number(row.total_kwh),
  }
}

// En beräkning för granskning. Att spara en ordinarie priskörning markerar underlaget som
// fakturerbart, så den enda permanenta skrivningen är månadskörningens eget slutkvitto.
async function calculate(companyId: string, billingMonth: string, billingUnderlayId: string, onceCharges: Set<string>) {
  const basis = await source(companyId, billingMonth, billingUnderlayId)
  const price = await calculateUnderlayPricingWithCore({ companyId, billingUnderlayId, persist: false, onceCharges })
  check(price.status === 'success' && !price.errors.length && price.underlayId === billingUnderlayId &&
    price.energyDirection === 'consumption' && price.settlementType === 'invoice' &&
    !price.locked && !price.pricingRunId && price.lines.length && !lockedLinesHaveInvoiceFee(price.lines))
  const lines = price.lines.map(line => ({
    label: line.componentLabel, quantity: line.quantity, unit: line.calculationUnit, unitPriceExVat: line.valueAmount,
    amountExVat: line.amountSekExVat, vatAmount: line.vatAmount, amountIncVat: line.amountIncVat,
  }))
  const amounts = { amountExVat: price.subtotalSekExVat, vatAmount: price.vatSek, amountIncVat: price.totalSekIncVat }
  for (const key of ['amountExVat', 'vatAmount', 'amountIncVat'] as const) {
    check(Number.isFinite(amounts[key]) && lines.every(line => Number.isFinite(line[key])) &&
      Math.abs(lines.reduce((sum, line) => sum + line[key], 0) - amounts[key]) < 0.005)
  }
  check(Math.abs(amounts.amountExVat + amounts.vatAmount - amounts.amountIncVat) < 0.005)
  const draft = { companyId, billingMonth, billingUnderlayId, ...basis, lines, ...amounts,
    status: 'draft', provider: null, pricingRunId: null, invoiceFee: 0, sentAt: null } as const
  const id = createHash('sha256').update(JSON.stringify(draft)).digest('hex')
  return { id, ...draft }
}
export type InternalMonthlyDraft = Awaited<ReturnType<typeof calculate>>

export async function prepareInternalMonthlyDrafts(lease: BillingLease, environment: string, ids: (string | null)[]) {
  const { companyId, periodMonth, runId, lockToken } = lease
  return withBillingLease(lease, async () => {
    await requireCompanyOperationalForWrites(companyId)
    const ready = await supabaseService.rpc('gridex_billing_month_ready_v1', {
      p_company_id: companyId, p_period_month: periodMonth, p_lock_token: lockToken, p_run_id: runId,
    })
    check(!ready.error && ready.data === true && new Set(ids).size === ids.length)
    const drafts: InternalMonthlyDraft[] = []
    const onceCharges = new Set<string>()
    for (const id of [...ids].sort()) {
      check(id)
      drafts.push(await calculate(companyId, periodMonth, id, onceCharges))
    }
    const current = await readMonthlyDraftMode(companyId)
    check(current.provider === null && current.environment === environment)
    return drafts
  })
}

// Visa bara månadens senaste avslutade körning. Spärra även sparade utkast
// om mätvärden, spärrar eller priskälla har ändrats efteråt.
export async function readInternalMonthlyDrafts(companyId: string, billingMonth: string, visibleUnderlays: string[]) {
  if (!visibleUnderlays.length) return []
  const { data, error } = await tenantSelect(companyId, 'billing_automation_runs', 'id,status,metadata').eq('period_month', billingMonth)
    .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1).maybeSingle<{ status: string; metadata: Record<string, unknown> | null }>()
  if (error) throw error
  if (data?.metadata?.source !== 'monthly_internal_drafts_v1' || !['completed', 'completed_with_blockers'].includes(data.status)) return []
  const drafts = data.metadata.internal_drafts
  check(Array.isArray(drafts))
  const period = await getBillingPeriodLock({ companyId, billingMonth })
  check(!period || !['locked', 'exported', 'closed'].includes(String(period.status)))
  const visible = new Set(visibleUnderlays)
  const result: InternalMonthlyDraft[] = []
  const onceCharges = new Set<string>()
  for (const draft of drafts) {
    if (!visible.has(draft?.billingUnderlayId)) continue
    const current = await calculate(companyId, billingMonth, draft.billingUnderlayId, onceCharges)
    check(isDeepStrictEqual(current, draft))
    result.push(draft)
  }
  return result
}
