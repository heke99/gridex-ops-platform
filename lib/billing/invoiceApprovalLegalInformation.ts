import { meteringPointForCustomer } from '@/lib/billing/customerMeteringPoint'
import { pricedIntervals } from '@/lib/billing/invoiceIntervalSpecification'
import { priceNumber } from '@/lib/pricing/priceNumber'
import { getBaseAppUrl } from '@/lib/auth/urls'
import { loadCompanyInvoiceInformation, type CompanyInvoiceInformation } from '@/lib/billing/invoiceInformationStore'
import {
  blockingInvoiceInformation, buildInvoiceLegalInformation, freezeInvoiceLegalInformation, missingInvoiceInformationMessage,
  type FrozenInvoiceLegalInformation, type InvoiceSiteInformation, type MissingInvoiceInformation,
} from '@/lib/billing/invoiceLegalInformation'
import { isConsumerInvoiceCustomer } from '@/lib/billing/invoicePaymentPeriod'
import { resolveContractStartDate } from '@/lib/customer-contracts/operationalDates'
import { supabaseService } from '@/lib/supabase/service'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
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
 * covers exactly that period for the same metering point with metered consumption: a preliminary invoice and its credit
 * are not the use, the final one after them is. Several such invoices (e.g. a correction) give no comparison.
 */
async function previousYearKwh(companyId: string, invoice: Row, underlay: Row): Promise<number | null> {
  const customerId = text(invoice.customer_id), meteringPointId = text(underlay.metering_point_id)
  const start = day(invoice.period_start), end = day(invoice.period_end)
  if (!customerId || !meteringPointId || !start || !end) return null
  const { data, error } = await tenantSelect(companyId, 'customer_invoices', 'billing_underlay_id,total_kwh,consumption_kwh')
    .eq('customer_id', customerId).eq('period_start', sameDayPreviousYear(start)).eq('period_end', sameDayPreviousYear(end))
    .in('status', ['issued', 'sent', 'paid', 'overdue']).limit(100)
  if (error) throw error
  const candidates = (data ?? []) as unknown as Row[]
  const underlayIds = candidates.map(row => text(row.billing_underlay_id)).filter((id): id is string => id !== null)
  if (underlayIds.length === 0) return null
  const underlays = await tenantSelect(companyId, 'billing_underlays', 'id,source_system,payload').eq('metering_point_id', meteringPointId).in('id', underlayIds)
  if (underlays.error) throw underlays.error
  const matching = new Set(((underlays.data ?? []) as unknown as Row[]).filter(isActualConsumption).map(row => String(row.id)))
  const same = candidates.filter(row => matching.has(String(row.billing_underlay_id)))
  return same.length === 1 ? priceNumber(same[0].total_kwh) ?? priceNumber(same[0].consumption_kwh) : null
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
  const company = readCompany(companyId, input.shared)
  return approvedInformation(input, customer, await company, [await siteInformation(companyId, { invoice, underlay, site, meteringPoint, contract })])
}

type SiteRows = { invoice: Row; underlay: Row; site: Row | null; meteringPoint: Row | null; contract: Row | null }
type SiteFacts = InvoiceSiteInformation & { annualConsumptionKwh: number | null }

function readCompany(companyId: string, shared?: CompanyInformationReads): Promise<CompanyInvoiceInformation> {
  const read = shared?.get(companyId) ?? loadCompanyInvoiceInformation(companyId)
  shared?.set(companyId, read)
  return read
}

/** The final invoice after a preliminary one bills metered consumption, although the pair shares one source name. */
function isActualConsumption(underlay: Row): boolean {
  const source = text(underlay.source_system) ?? ''
  if (source !== 'consumption_estimate_reconciliation') return !source.includes('consumption_estimate')
  return (underlay.payload as Row | null | undefined)?.reconciliation_role === 'charge_final'
}

async function siteInformation(companyId: string, { invoice, underlay, site, contract, ...rows }: SiteRows): Promise<SiteFacts> {
  const meteringPoint = meteringPointForCustomer(rows.meteringPoint, invoice.customer_id)
  const underlayId = text(underlay.id)
  return {
    priceInterval: underlayId ? (await pricedIntervals(companyId, [underlayId])).get(underlayId) ?? null : null,
    annualConsumptionKwh: priceNumber(meteringPoint?.estimated_annual_consumption_kwh) ?? priceNumber(site?.annual_consumption_kwh),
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
    period: { start: day(invoice.period_start), end: day(invoice.period_end), kwh: priceNumber(underlay.total_kwh) },
    previousYearKwh: await previousYearKwh(companyId, invoice, underlay),
    actualConsumption: isActualConsumption(underlay),
  }
}

function approvedInformation(input: { environment: string | null; now?: Date }, customer: Row, company: CompanyInvoiceInformation,
  sites: SiteFacts[]): FrozenInvoiceLegalInformation | null {
  let baseUrl: string | null = null
  try { baseUrl = getBaseAppUrl() } catch { /* reported as missing */ }
  const annual = sites.map(site => site.annualConsumptionKwh)
  const known = annual.filter((kwh): kwh is number => kwh !== null)
  const information = buildInvoiceLegalInformation({
    ...sites[0], moreSites: sites.slice(1),
    invoiceDate: stockholmDateForInstant((input.now ?? new Date()).toISOString()),
    customerKind: isConsumerInvoiceCustomer(customer) ? 'consumer' : 'business',
    annualConsumptionKwh: known.length === annual.length ? known.reduce((sum, kwh) => sum + kwh, 0) : null,
    lowestSiteAnnualKwh: known.length > 0 ? Math.min(...known) : null,
    company: company.company, energyMix: company.energyMix, salesYears: company.salesYears,
    baseUrl,
  })
  const missing = blockingInvoiceInformation(information)
  if (missing.length > 0) {
    if (input.environment === 'test') return null
    throw new InvoiceLegalInformationMissingError(missing)
  }
  return freezeInvoiceLegalInformation(information)
}

async function rowsById(table: 'billing_underlays' | 'customer_sites' | 'metering_points' | 'customer_contracts', companyId: string, ids: Array<string | null>) {
  const wanted = [...new Set(ids.filter((id): id is string => id !== null))]
  const rows = new Map<string, Row>()
  // PostgREST puts the ids in the URL: read them in short batches.
  for (let start = 0; start < wanted.length; start += 100) {
    const { data, error } = await tenantSelect(companyId, table).in('id', wanted.slice(start, start + 100))
    if (error) throw error
    for (const row of (data ?? []) as unknown as Row[]) rows.set(String(row.id), row)
  }
  return rows
}

/**
 * The same information, and the same stop in production, for a consolidated invoice (samlingsfaktura): the company's
 * texts once and the facility, contract and consumption for each facility. Undefined when the invoice is not one.
 */
export async function consolidatedInvoiceLegalInformation(input: {
  companyId: string; invoiceId: string; now?: Date
}): Promise<FrozenInvoiceLegalInformation | null | undefined> {
  const { companyId, invoiceId } = input
  const sources = await supabaseService.rpc('gridex_read_consolidated_invoice_legal_sources_v1', { p_company_id: companyId, p_invoice_id: invoiceId })
  if (sources.error) throw sources.error
  if (sources.data === null) return undefined
  const { environment, customerId, underlayIds } = sources.data as { environment: string; customerId: string; underlayIds: string[] }
  const [customer, underlays] = await Promise.all([
    tenantSelect(companyId, 'customers', 'id,customer_type').eq('id', customerId).maybeSingle(),
    rowsById('billing_underlays', companyId, underlayIds),
  ])
  if (customer.error) throw customer.error
  if (!customer.data || underlayIds.length === 0 || underlays.size !== underlayIds.length) throw new Error('Samlingsfakturans kund eller underlag kunde inte läsas.')
  const siteId = (row: Row) => text(row.customer_site_id) ?? text(row.site_id)
  const contractId = (row: Row) => text(row.customer_contract_id) ?? text(row.contract_id)
  const rows = underlayIds.map(id => underlays.get(id)!)
  const [sites, meteringPoints, contracts, company] = await Promise.all([
    rowsById('customer_sites', companyId, rows.map(siteId)),
    rowsById('metering_points', companyId, rows.map(row => text(row.metering_point_id))),
    rowsById('customer_contracts', companyId, rows.map(contractId)),
    readCompany(companyId),
  ])
  const facts: SiteFacts[] = []
  for (const underlay of rows) {
    facts.push(await siteInformation(companyId, {
      invoice: { customer_id: customerId, period_start: underlay.billing_period_start, period_end: underlay.billing_period_end }, underlay,
      site: sites.get(siteId(underlay) ?? '') ?? null,
      meteringPoint: meteringPoints.get(text(underlay.metering_point_id) ?? '') ?? null,
      contract: contracts.get(contractId(underlay) ?? '') ?? null,
    }))
  }
  return approvedInformation({ environment, now: input.now }, customer.data as Row, company, facts)
}
