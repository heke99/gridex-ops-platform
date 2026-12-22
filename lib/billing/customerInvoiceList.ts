import 'server-only'

import { readInvoiceRebillLinks, type InvoiceRebillLink } from '@/lib/billing/invoiceRebillLinks'
import { registeredPaymentText, type InvoicePaymentStatus } from '@/lib/billing/invoicePaymentStatus'
import { readInvoicePayments } from '@/lib/billing/invoicePayments'
import { withInvoiceCreditTotals } from '@/lib/customer-portal/invoiceCreditTotals'
import { invoiceStatusLabel, PORTAL_PUBLISHED_INVOICE_STATUSES } from '@/lib/customer-portal/format'
import { PRICE_SERIES_TEST_INVOICE_SOURCE } from '@/lib/customer-portal/types'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { stockholmDateForInstant } from '@/lib/time/stockholm'
import { priceNumber } from '@/lib/pricing/priceNumber'

// FK-08: the customer's invoices on the staff customer card, read within the customer's own company.

type Row = Record<string, unknown>
const text = (value: unknown) => typeof value === 'string' && value.trim() ? value.trim() : null

export type CustomerInvoiceListRow = {
  id: string; number: string | null; periodStart: string | null; periodEnd: string | null; dueDate: string | null
  statusLabel: string; amountIncVat: number | null
  /** Credit notes deducted on this invoice. Null when nothing was deducted or it could not be read. */
  deductedIncVat: number | null; amountToPay: number | null
  /** Credit notes issued against this invoice. */
  creditedIncVat: number | null
  payment: string
  /** Payments staff register. Null while they cannot be read. */
  payments: InvoicePaymentStatus | null
  hasPdf: boolean
  /** The whole invoice is credited, so staff may invoice the period again unless it is already replaced. */
  fullyCredited: boolean
  rebill: InvoiceRebillLink | null
}

const PROVIDER_PAYMENT: Record<string, string> = {
  paid: 'Betald', partially_paid: 'Delvis betald', unpaid: 'Obetald', overdue: 'Obetald, förfallen', disputed: 'Bestridd',
  credited: 'Krediterad hos fakturaleverantören', cancelled: 'Makulerad hos fakturaleverantören',
}

export function invoicePaymentText(input: { status: unknown; paidAt: unknown; providerStatus: unknown }): string {
  const paidAt = text(input.paidAt)
  if (paidAt) return `Betald ${stockholmDateForInstant(paidAt)}`
  const provider = PROVIDER_PAYMENT[text(input.providerStatus) ?? '']
  if (provider) return provider
  if (input.status === 'paid') return 'Betald'
  if (['issued', 'sent', 'overdue'].includes(String(input.status))) return 'Ingen betalning rapporterad'
  return '–'
}

export const CUSTOMER_INVOICE_LIST_LIMIT = 100

export async function readCustomerInvoiceList(companyId: string, customerId: string): Promise<CustomerInvoiceListRow[]> {
  const invoices = await tenantSelect(companyId, 'customer_invoices',
    'id,invoice_number,period_start,period_end,due_date,status,amount_inc_vat,paid_at,source_system,invoice_export_item_id,canonical_export_item_id')
    .eq('customer_id', customerId).neq('status', 'failed')
    .order('issued_at', { ascending: false, nullsFirst: true }).order('created_at', { ascending: false }).limit(CUSTOMER_INVOICE_LIST_LIMIT)
  if (invoices.error) throw invoices.error
  const rows = (invoices.data ?? []) as unknown as Row[]
  if (rows.length === 0) return []
  const itemId = (row: Row) => text(row.canonical_export_item_id) ?? text(row.invoice_export_item_id)
  const itemIds = [...new Set(rows.flatMap(row => itemId(row) ?? []))]
  const [items, credited, rebills, payments] = await Promise.all([
    itemIds.length === 0 ? { data: [], error: null } : tenantSelect(companyId, 'invoice_export_items', 'id,provider_status').in('id', itemIds),
    withInvoiceCreditTotals(companyId, rows),
    readInvoiceRebillLinks(companyId, rows.map(row => String(row.id))),
    readInvoicePayments(companyId, rows.map(row => String(row.id))),
  ])
  if (items.error) throw items.error
  const provider = new Map(((items.data ?? []) as unknown as Row[]).map(item => [String(item.id), item.provider_status]))
  return credited.map((row: Row) => {
    const deducted = priceNumber(row.credit_deducted_amount), creditedAmount = priceNumber(row.credited_amount)
    return {
      id: String(row.id), number: text(row.invoice_number), periodStart: text(row.period_start), periodEnd: text(row.period_end), dueDate: text(row.due_date),
      statusLabel: invoiceStatusLabel(String(row.status)), amountIncVat: priceNumber(row.amount_inc_vat),
      deductedIncVat: deducted ? deducted : null, amountToPay: priceNumber(row.amount_to_pay),
      creditedIncVat: creditedAmount ? creditedAmount : null,
      payment: registeredPaymentText(payments.get(String(row.id))) ?? invoicePaymentText({ status: row.status, paidAt: row.paid_at, providerStatus: provider.get(itemId(row) ?? '') }),
      payments: payments.get(String(row.id)) ?? null,
      hasPdf: (PORTAL_PUBLISHED_INVOICE_STATUSES as readonly unknown[]).includes(row.status) && row.source_system !== PRICE_SERIES_TEST_INVOICE_SOURCE,
      fullyCredited: row.status === 'credited' && row.source_system !== PRICE_SERIES_TEST_INVOICE_SOURCE,
      rebill: rebills.get(String(row.id)) ?? null,
    }
  })
}
