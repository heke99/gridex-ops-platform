import { isReplacedUnderlay } from '@/lib/billing/underlayPeriodOverlap'
import 'server-only'

import { creditDeductionApprovedText, pendingCreditStatusText } from '@/lib/billing/creditDisplay'
import { readInvoiceCreditNotes, readInvoiceLineLabels } from '@/lib/billing/creditNotes'
import { readCustomerCreditBalance } from '@/lib/billing/customerCreditBalance'
import { readInvoiceRebillLinks, type InvoiceRebillLink } from '@/lib/billing/invoiceRebillLinks'
import { isFileProvider } from '@/lib/billing/providers/registry'
import { isUndeployedSchemaError } from '@/lib/customer-operations/optionalCronStep'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantInsert, tenantSelect } from '@/lib/supabase/tenantQuery'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

// N8: everything staff need to credit or correct one issued invoice, read within the invoice's company.

type Row = Record<string, unknown>
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null

export const CREDITABLE_INVOICE_STATUSES = ['issued', 'sent', 'paid', 'overdue'] as const
export const INVOICE_CORRECTION_TASK_TYPE = 'invoice_correction_manual'

export type CreditNoteSummary = {
  id: string; number: string; date: string; reason: string; amountExVat: string; vatAmount: string; amountIncVat: string
  /** How the note reaches the customer: deducted on the next invoice, or what it waits for. */
  deduction: string | null
}

export type CorrectionLeg = { underlayId: string; month: string; quantityKwh: string | null; invoiceNumber: string | null }
export type InvoiceCorrection =
  | { kind: 'none' }
  /** The corrected basis exists. `registration` is set when it can be bound to this invoice from here. */
  | { kind: 'prepared'; charge: CorrectionLeg | null; credit: CorrectionLeg | null; registration: { underlayId: string; sourceValueId: string } | null }
  | { kind: 'registered'; charge: CorrectionLeg | null; credit: CorrectionLeg | null; reason: string; registeredOn: string }

/** The customer withdrew and pays only for the electricity before that day: what to credit on this invoice. */
export type WithdrawalCreditAdvice = {
  kind: 'partial' | 'full' | 'none'; deliveredTo: string; creditIncVat: string; keepIncVat: string
  lines: Array<{ lineId: string; amountExVat: string }>
}

export type InvoiceCreditFlow = {
  invoiceId: string; invoiceNumber: string; customerId: string; originalUnderlayId: string | null; provider: 'capway' | 'file' | 'other'
  creditable: boolean
  lines: Array<{ id: string; label: string }>
  notes: CreditNoteSummary[]
  correction: InvoiceCorrection
  openTaskId: string | null
  /** The whole invoice is credited, so staff may invoice the period again. */
  fullyCredited: boolean
  rebill: InvoiceRebillLink | null
  withdrawal: WithdrawalCreditAdvice | null
}

async function readWithdrawalCreditAdvice(companyId: string, invoiceId: string): Promise<WithdrawalCreditAdvice | null> {
  const db = tenantDb(companyId).unscoped()
  const { data, error } = await (db.rpc.bind(db) as unknown as (fn: string, args: Row) => PromiseLike<{ data: unknown; error: unknown }>)(
    'gridex_withdrawal_credit_advice_v1', { p_company_id: companyId, p_invoice_id: invoiceId })
  // Before the migration there is no advice to give.
  if (error && isUndeployedSchemaError(error)) return null
  if (error) throw error
  const advice = data as (WithdrawalCreditAdvice & { kind: string }) | null
  return advice && ['partial', 'full', 'none'].includes(advice.kind) ? advice : null
}

async function readCorrection(companyId: string, invoiceId: string, underlayId: string, provider: string | null): Promise<InvoiceCorrection> {
  const [underlays, cases] = await Promise.all([
    tenantSelect(companyId, 'billing_underlays', 'id,payload,status,readiness_status,total_kwh,underlay_year,underlay_month,invoice_export_locked_at,energy_direction,settlement_type,billing_block_reason')
      .eq('source_system', 'consumption_estimate_reconciliation')
      .eq('payload->>reconciliation_of', underlayId).limit(20),
    tenantSelect(companyId, 'billing_adjustment_cases', 'id,reason,created_at,corrected_billing_underlay_id')
      .eq('original_invoice_id', invoiceId).eq('original_billing_underlay_id', underlayId)
      .order('created_at', { ascending: false }).limit(1),
  ])
  if (underlays.error) throw underlays.error
  if (cases.error) throw cases.error
  const rows = ((underlays.data ?? []) as unknown as Row[]).filter(row => !isReplacedUnderlay(row))
  const byRole = (role: string) => rows.filter(row => ((row.payload ?? {}) as Row).reconciliation_role === role)
  const charges = byRole('charge_final'), credits = byRole('credit_preliminary')
  const registered = (cases.data?.[0] ?? null) as Row | null
  const charge = charges.length === 1 ? charges[0] : null, credit = credits.length === 1 ? credits[0] : null
  if (!charge && !credit && !registered) return { kind: 'none' }

  const ids = [charge, credit].flatMap(row => row ? [String(row.id)] : [])
  const invoices = ids.length === 0 ? { data: [], error: null } : await tenantSelect(companyId, 'customer_invoices', 'billing_underlay_id,invoice_number,status')
    .in('billing_underlay_id', ids).limit(20)
  if (invoices.error) throw invoices.error
  const leg = (row: Row | null): CorrectionLeg | null => row ? {
    underlayId: String(row.id), month: `${row.underlay_year}-${String(row.underlay_month).padStart(2, '0')}`,
    quantityKwh: row.total_kwh === null || row.total_kwh === undefined ? null : String(row.total_kwh),
    invoiceNumber: text(((invoices.data ?? []) as unknown as Row[]).find(invoice => invoice.billing_underlay_id === row.id && invoice.status !== 'cancelled')?.invoice_number),
  } : null
  if (registered) {
    return { kind: 'registered', charge: leg(charge), credit: leg(credit), reason: String(registered.reason), registeredOn: stockholmDateForInstant(String(registered.created_at)) }
  }
  let registration: { underlayId: string; sourceValueId: string } | null = null
  // The registration binds the invoice file that was issued; a Capway invoice has no such file.
  if (charge && isFileProvider(provider) && charge.status === 'validated' && charge.readiness_status === 'ready' && !charge.invoice_export_locked_at) {
    const items = await tenantSelect(companyId, 'billing_underlay_items', 'source_normalized_metering_value_id')
      .eq('billing_underlay_id', String(charge.id)).eq('source_table', 'normalized_metering_values')
      .not('source_normalized_metering_value_id', 'is', null).order('period_start', { ascending: true }).order('id', { ascending: true }).limit(1)
    if (items.error) throw items.error
    const source = text((items.data?.[0] as unknown as Row | undefined)?.source_normalized_metering_value_id)
    if (source) registration = { underlayId: String(charge.id), sourceValueId: source }
  }
  return { kind: 'prepared', charge: leg(charge), credit: leg(credit), registration }
}

export async function readInvoiceCreditFlow(input: {
  companyId: string; invoice: Row; provider: string | null; underlayId: string | null
}): Promise<InvoiceCreditFlow> {
  const { companyId, invoice, provider, underlayId } = input
  const invoiceId = String(invoice.id), customerId = String(invoice.customer_id)
  const [lines, notes, balance, correction, rebills, withdrawal, task] = await Promise.all([
    readInvoiceLineLabels(companyId, invoiceId),
    readInvoiceCreditNotes(companyId, invoiceId),
    readCustomerCreditBalance(companyId, customerId),
    underlayId ? readCorrection(companyId, invoiceId, underlayId, provider) : { kind: 'none' } as const,
    readInvoiceRebillLinks(companyId, [invoiceId]),
    readWithdrawalCreditAdvice(companyId, invoiceId),
    tenantSelect(companyId, 'customer_operation_tasks', 'id').eq('customer_id', customerId)
      .eq('task_type', INVOICE_CORRECTION_TASK_TYPE).in('status', ['open', 'in_progress', 'blocked']).contains('metadata', { sourceId: invoiceId }).limit(1),
  ])
  if (task.error) throw task.error
  const deductions = new Map((balance?.notes ?? []).map(note => [note.creditNoteId, note]))
  return {
    invoiceId, invoiceNumber: String(invoice.invoice_number), customerId, originalUnderlayId: underlayId,
    provider: provider === 'capway_aptic' ? 'capway' : isFileProvider(provider) ? 'file' : 'other',
    creditable: (CREDITABLE_INVOICE_STATUSES as readonly unknown[]).includes(invoice.status),
    lines,
    notes: notes.map(note => {
      const pending = deductions.get(note.creditNoteId)
      return { id: note.creditNoteId, number: note.creditNumber, date: stockholmDateForInstant(note.issuedAt), reason: note.reason,
        amountExVat: note.amountExVat, vatAmount: note.vatAmount, amountIncVat: note.amountIncVat,
        deduction: pending ? [pendingCreditStatusText(pending), pending.approval
          ? creditDeductionApprovedText({ approvedByLabel: pending.approval.approvedByLabel, date: stockholmDateForInstant(pending.approval.approvedAt) }) : null].filter(Boolean).join('. ') : null }
    }),
    correction,
    openTaskId: text((task.data?.[0] as Row | undefined)?.id),
    fullyCredited: invoice.status === 'credited',
    rebill: rebills.get(invoiceId) ?? null,
    withdrawal,
  }
}

/** One open task per invoice, for a correction that Gridex cannot complete by itself. */
export async function createInvoiceCorrectionTask(input: { companyId: string; invoiceId: string; actorUserId: string; reason: string }): Promise<{ created: boolean }> {
  const found = await tenantSelect(input.companyId, 'customer_invoices', 'id,customer_id,invoice_number,status').eq('id', input.invoiceId).maybeSingle()
  if (found.error) throw found.error
  const invoice = found.data as unknown as Row | null
  const customerId = text(invoice?.customer_id), number = text(invoice?.invoice_number)
  if (!invoice || !customerId || !number) throw new Error('invoice_correction_task_invoice_missing')
  const existing = await tenantSelect(input.companyId, 'customer_operation_tasks', 'id').eq('customer_id', customerId)
    .eq('task_type', INVOICE_CORRECTION_TASK_TYPE).in('status', ['open', 'in_progress', 'blocked']).contains('metadata', { sourceId: input.invoiceId }).limit(1)
  if (existing.error) throw existing.error
  if (existing.data?.length) return { created: false }
  const { error } = await tenantInsert(input.companyId, 'customer_operation_tasks', {
    customer_id: customerId, task_type: INVOICE_CORRECTION_TASK_TYPE, status: 'open', priority: 'high',
    title: `Rätta faktura ${number}`,
    description: `${input.reason}\n\nKontrollera att det rätta beloppet kommer med på en ny faktura, och att den felaktiga delen av faktura ${number} har krediterats. Stäng uppgiften när båda är klara.`,
    metadata: { sourceId: input.invoiceId, source: 'invoice_correction', invoiceNumber: number },
    created_by: input.actorUserId, updated_by: input.actorUserId,
  })
  if (error) throw error
  return { created: true }
}
