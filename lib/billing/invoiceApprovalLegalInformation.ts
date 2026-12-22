import { getBaseAppUrl } from '@/lib/auth/urls'
import { loadCompanyInvoiceInformation, type CompanyInvoiceInformation } from '@/lib/billing/invoiceInformationStore'
import {
  blockingInvoiceInformation, buildInvoiceLegalInformation, freezeInvoiceLegalInformation, missingInvoiceInformationMessage,
  type FrozenInvoiceLegalInformation, type MissingInvoiceInformation,
} from '@/lib/billing/invoiceLegalInformation'
import { isConsumerInvoiceCustomer } from '@/lib/billing/invoicePaymentPeriod'
import { resolveContractStartDate } from '@/lib/customer-contracts/operationalDates'
import { supabaseService } from '@/lib/supabase/service'
import { stockholmDateForInstant } from '@/lib/time/stockholm'

type Row = Record<string, unknown>

/** The invoice is not issued: a fact the law requires is missing. The message says which, and where it is filled in. */
export class InvoiceLegalInformationMissingError extends Error {
  readonly code = 'invoice_legal_information_missing'
  constructor(readonly missing: MissingInvoiceInformation[]) {
    super(missingInvoiceInformationMessage(missing))
    this.name = 'InvoiceLegalInformationMissingError'
  }
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function number(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function day(value: unknown): string | null {
  const raw = text(value)
  return raw && /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : null
}

/** The same calendar day one year earlier; the last day of a month stays the last day. */
export function sameDayPreviousYear(date: string): string {
  const [year, month, dayOfMonth] = date.split('-').map(Number)
  const last = (y: number) => new Date(Date.UTC(y, month, 0)).getUTCDate()
  const target = dayOfMonth === last(year) ? last(year - 1) : dayOfMonth
  return `${year - 1}-${String(month).padStart(2, '0')}-${String(target).padStart(2, '0')}`
}

/**
 * The customer's use in the same period last year, only when exactly one issued invoice of this company and customer
 * covers exactly that period for the same metering point. Several invoices (e.g. a correction) give no comparison.
 */
async function previousYearKwh(companyId: string, invoice: Row, underlay: Row): Promise<number | null> {
  const customerId = text(invoice.customer_id), meteringPointId = text(underlay.metering_point_id)
  const start = day(invoice.period_start), end = day(invoice.period_end)
  if (!customerId || !meteringPointId || !start || !end) return null
  const { data, error } = await supabaseService.from('customer_invoices').select('billing_underlay_id,total_kwh,consumption_kwh')
    .eq('company_id', companyId).eq('customer_id', customerId).eq('period_start', sameDayPreviousYear(start)).eq('period_end', sameDayPreviousYear(end))
    .in('status', ['issued', 'sent', 'paid', 'overdue']).limit(100)
  if (error) throw error
  const candidates = (data ?? []) as Row[]
  const underlayIds = candidates.map(row => text(row.billing_underlay_id)).filter((id): id is string => id !== null)
  if (underlayIds.length === 0) return null
  const underlays = await supabaseService.from('billing_underlays').select('id').eq('company_id', companyId).eq('metering_point_id', meteringPointId).in('id', underlayIds)
  if (underlays.error) throw underlays.error
  const matching = new Set((underlays.data ?? []).map(row => row.id))
  const same = candidates.filter(row => matching.has(String(row.billing_underlay_id)))
  return same.length === 1 ? number(same[0].total_kwh) ?? number(same[0].consumption_kwh) : null
}

/** Company facts are read once per command and shared by its invoices. */
export type CompanyInformationReads = Map<string, Promise<CompanyInvoiceInformation>>

/**
 * The frozen legal information for one invoice at approval. In production a missing mandatory fact stops the invoice
 * before it is issued; a test invoice is never stopped here and is approved without the section instead.
 */
export async function invoiceLegalInformationAtApproval(input: {
  companyId: string
  environment: string | null
  invoice: Row; underlay: Row; customer: Row; site: Row | null; meteringPoint: Row | null; contract: Row | null
  now?: Date
  shared?: CompanyInformationReads
}): Promise<FrozenInvoiceLegalInformation | null> {
  const { companyId, invoice, underlay, customer, site, meteringPoint, contract } = input
  const read = input.shared?.get(companyId) ?? loadCompanyInvoiceInformation(companyId)
  input.shared?.set(companyId, read)
  const [company, previous] = await Promise.all([read, previousYearKwh(companyId, invoice, underlay)])
  let baseUrl: string | null = null
  try { baseUrl = getBaseAppUrl() } catch { /* reported as missing */ }
  const information = buildInvoiceLegalInformation({
    invoiceDate: stockholmDateForInstant((input.now ?? new Date()).toISOString()),
    customerKind: isConsumerInvoiceCustomer(customer) ? 'consumer' : 'business',
    annualConsumptionKwh: number(meteringPoint?.estimated_annual_consumption_kwh) ?? number(site?.annual_consumption_kwh),
    company: company.company, energyMix: company.energyMix, salesYears: company.salesYears,
    contract: {
      name: text(contract?.contract_name), number: text(contract?.contract_number),
      startsOn: contract ? resolveContractStartDate(contract, 'planning') : null, endsOn: day(contract?.ends_at),
      // Gridex has no field that records an assigned contract yet.
      assigned: false,
    },
    facility: {
      facilityId: text(site?.facility_id) ?? text(meteringPoint?.site_facility_id) ?? text(meteringPoint?.ediel_metering_point_id) ?? text(meteringPoint?.metering_point_id),
      gridAreaCode: text(meteringPoint?.grid_area_code) ?? text(site?.grid_area_code),
      priceArea: text(invoice.price_area_code) ?? text(underlay.price_area),
    },
    period: { start: day(invoice.period_start), end: day(invoice.period_end), kwh: number(underlay.total_kwh) },
    previousYearKwh: previous,
    actualConsumption: !(text(underlay.source_system) ?? '').includes('consumption_estimate'),
    baseUrl,
  })
  const missing = blockingInvoiceInformation(information)
  if (missing.length > 0) {
    if (input.environment === 'test') return null
    throw new InvoiceLegalInformationMissingError(missing)
  }
  return freezeInvoiceLegalInformation(information)
}
