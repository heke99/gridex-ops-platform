import { meteringPointForCustomer } from '@/lib/billing/customerMeteringPoint'
import { readFrozenInvoiceDelivery } from '@/lib/billing/invoiceDistribution'
import { contractWithPeriodPrice } from '@/lib/billing/renewedContractTerms'
import type { InvoiceLegalLine } from '@/lib/billing/invoiceLegalInformation'
import { createHash, randomUUID } from 'node:crypto'
import {
  approval,
  assertItemStillReady,
  loadItemContext,
  type ItemContextSharedReads,
} from '@/lib/billing/invoiceApprovedDispatch'
import { INVOICE_FILE_DEFAULT_PAYMENT_DAYS, readApprovedInvoiceSnapshot, snapshotPaymentDays, type InvoiceApprovalSnapshot } from '@/lib/billing/invoiceApprovalSnapshot'
import { renderNordfinInvoiceXml, type NordfinRenderOptions } from '@/lib/billing/nordfinInvoiceXml'
import { roundInvoiceMoney } from '@/lib/pricing/exactInvoiceDecimal'
import { InvoiceProviderConfigError, isFileProvider, loadNordfinClientId, requireTenantInvoiceProvider, rpcError, type FileProvider, type InvoiceProviderEnvironment } from '@/lib/billing/providers/registry'
import { buildXlsxWorkbook } from '@/lib/billing/xlsx'
import { resolveContractStartDate } from '@/lib/customer-contracts/operationalDates'
import { holdRestrictedInvoiceExports, readActiveInvoiceExportHolds } from '@/lib/gdpr/invoiceExportRestriction'
import { assertOutboundAllowed } from '@/lib/platform/outboundFreeze'
import { supabaseService } from '@/lib/supabase/service'
import { tenantDb } from '@/lib/supabase/tenantDb'
import { tenantSelect } from '@/lib/supabase/tenantQuery'
import { requireCompanyOperationalForWrites } from '@/lib/tenant/governance'
import { addCalendarDays } from '@/lib/time/stockholm'
import { invoicePaymentReference } from '@/lib/billing/invoicePaymentReference'
import { describedInvoiceRows } from '@/lib/billing/consumerPriceDisplay'
import { isConsumerInvoiceCustomer, requiredInvoiceDueDate } from '@/lib/billing/invoicePaymentPeriod'
import { recordInvoiceDueDateAtSend } from '@/lib/billing/invoiceDueDateRecord'
import { parseCapwayCreditDeductions } from '@/lib/integrations/billing/capway/creditDeductions'
import { loadInvoiceCopySeller, type InvoiceCopySeller } from '@/lib/billing/invoiceCopyPdf'

/**
 * Invoice file export: for tenants whose invoice provider reads a file instead of an API.
 * Approved invoices pass the same readiness checks as an API send, are written as rows into one
 * immutable file and remain reserved pending verified handoff. The
 * archive keeps the original rows. New versioned exports also keep the exact rendered bytes.
 */
export const INVOICE_FILE_FORMAT_VERSION = 'gridex_invoice_file_v1'
const LEGACY_ARTIFACT_RENDERER_VERSION = 'gridex_invoice_file_bytes_v1'
const NEUTRAL_ARTIFACT_RENDERER_VERSION = 'gridex_neutral_invoice_file_bytes_v2'
type InvoiceFileRendererVersion = typeof LEGACY_ARTIFACT_RENDERER_VERSION | typeof NEUTRAL_ARTIFACT_RENDERER_VERSION
export type InvoiceFileFormat = 'csv' | 'xlsx' | 'json' | 'nordfin_xml'

type Row = Record<string, unknown>

export type InvoiceFileRow = {
  invoice_export_item_id: string
  invoice_number: string | null
  invoice_reference?: string | null
  customer_number: string | null
  customer_name: string
  customer_type: 'private' | 'business'
  identity_number: string | null
  recipient: string | null
  email: string | null
  delivery_method?: 'paper' | 'email'
  reference: string | null
  street: string | null
  postal_code: string | null
  city: string | null
  country: string | null
  billing_month: string
  period_start: string | null
  period_end: string | null
  price_area: string | null
  kwh: number
  amount_ex_vat: number
  vat_amount: number
  amount_inc_vat: number
  currency: string
  invoice_date: string
  due_date: string
  lines: Array<{ description: string; quantity: number | null; unit: string | null; unit_price_ex_vat: number | null; amount_ex_vat: number; line_type?: string | null; vat_rate?: number | null; vat_amount?: number | null; amount_inc_vat?: number | null }>
  /** Facility facts for electricity invoices (Nordfin's added fields). */
  electricity?: InvoiceFileElectricity | null
  /** Nordfin client id, fixed when the file is created. */
  nordfin_client_id?: string | null
  /**
   * Row 4v (owner decision 2026-12-19) / QB21 (2026-12-20): credit notes deducted on this invoice in the neutral
   * file and in Nordfin files, exactly as the database derives them (gridex_invoice_file_credit_deductions_v2).
   * The database allocates them when the file is created and refuses the file if they differ. `lines` and the
   * amounts above stay the invoice's own.
   */
  credit_deductions?: InvoiceFileCreditDeduction[]
  /**
   * FK-10 N3: the issuing company in the neutral file, read once per file when it is created (the company's
   * registration then, or its legal owner's for a workspace). Absent in older files and in Nordfin files.
   */
  seller?: InvoiceFileSeller | null
  /**
   * FK-07: the legally required texts frozen at approval, in the file for whoever prints the invoice. Absent for
   * invoices approved before the freeze. Not written to Nordfin XML: no element for it is confirmed.
   */
  legal_information?: InvoiceLegalLine[]
  /**
   * FK-10 N4: what the customer states when paying (invoicePaymentReference). Absent when the partner makes the
   * OCR, on credits and in older files.
   */
  payment_reference?: string
  /** Deducted credit notes inc. VAT (positive); present only when something is deducted. */
  credit_deducted_inc_vat?: number
  /** The invoice's own total minus the deduction; what the customer is asked to pay. */
  amount_to_pay_inc_vat?: number
}

export type InvoiceFileSeller = {
  name: string
  org_number: string | null
  vat_number: string | null
  address: string | null
  /** The F-tax statement only when the company has it approved; never assumed. */
  f_tax: string | null
}

/** FK-10 N3: the seller block of the neutral file from the company's registration. */
export function invoiceFileSeller(seller: InvoiceCopySeller | null): InvoiceFileSeller | null {
  if (!seller) return null
  return {
    name: seller.legalName,
    org_number: seller.orgNumber,
    vat_number: seller.vatNumber,
    address: seller.addressLines.length ? seller.addressLines.join(', ') : null,
    f_tax: seller.fTaxApproved === true ? 'Godkänd för F-skatt' : null,
  }
}

export type InvoiceFileCreditDeduction = {
  creditNumber: string
  originalInvoiceNumber: string
  /** Deducted on this invoice inc. VAT, negative, two decimals as written by the database. */
  amountIncVat: string
  rows: Array<{ rowReference: string; vatRate: string; amountExVat: string; vatAmount: string }>
}

export type InvoiceFileFacility = {
  facility_id: string | null
  metering_point_id: string | null
  site_street: string | null
  site_postal_code: string | null
  site_city: string | null
  price_area: string | null
  grid_area: string | null
  grid_owner: string | null
  period_start: string | null
  period_end: string | null
  consumption_kwh: number
  estimated_annual_kwh: number | null
}

export type InvoiceFileContract = {
  name: string | null
  number: string | null
  type: string | null
  start_date: string | null
  binding_months: number | null
  binding_end_date: string | null
  binding_months_remaining: number | null
  notice_months: number | null
  /** Only present when the contract states its notice period in days (stored older rows lack it). */
  notice_days?: number
  auto_renew: boolean | null
  fixed_price_ore_per_kwh: number | null
  spot_markup_ore_per_kwh: number | null
  monthly_fee_sek: number | null
}

export type InvoiceFileReconciliation = {
  role: 'credit_preliminary' | 'charge_final'
  reconciled_month: string | null
  preliminary_kwh: number | null
  final_kwh: number | null
  difference_kwh: number | null
  /** FK-10 N6: on a credit leg, the number of the invoice it credits. */
  credited_invoice_number?: string | null
}

export type InvoiceFileElectricity = {
  /** credit = the invoice credits an earlier (e.g. preliminary) charge. */
  invoice_type: 'debit' | 'credit'
  /** How the billed consumption was established. */
  consumption_basis: 'measured' | 'estimated' | 'measured_with_estimate' | 'reconciliation'
  reconciliation: InvoiceFileReconciliation | null
  facility_count: number
  facilities: InvoiceFileFacility[]
  contract: InvoiceFileContract | null
  average_price_ore_per_kwh: number | null
}

function text(value: unknown) {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function num(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? parsed : null
  }
  return null
}

function money(value: unknown) {
  return roundInvoiceMoney(num(value) ?? 0)
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Row)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

export function rowsSha256(rows: InvoiceFileRow[]) {
  return createHash('sha256').update(stableJson(rows)).digest('hex')
}

function stockholmDate(date: Date) {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Stockholm', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date)
}

/** Same default payment term as the API send (20 days). */
export const INVOICE_FILE_PAYMENT_DAYS = INVOICE_FILE_DEFAULT_PAYMENT_DAYS

export function invoiceDates(now: Date, paymentDays: number = INVOICE_FILE_PAYMENT_DAYS) {
  const invoiceDate = stockholmDate(now)
  return { invoiceDate, dueDate: addCalendarDays(invoiceDate, paymentDays) }
}

function customerName(customer: Row) {
  return text(customer.name)
    ?? text(customer.company_name)
    ?? ([text(customer.first_name), text(customer.last_name)].filter(Boolean).join(' ') || 'Okänd kund')
}

function approvedCustomerIdentity(item: Row, invoice: Row, customer: Row) {
  const itemIdentity = approval(item.metadata).customer_identity
  const invoiceIdentity = approval(invoice.metadata).customer_identity
  if (itemIdentity === undefined && invoiceIdentity === undefined) {
    return { number: text(customer.customer_number), name: customerName(customer) }
  }

  const snapshot = itemIdentity as Row | null | undefined
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)
      || snapshot.version !== 1
      || typeof snapshot.customer_id !== 'string' || !snapshot.customer_id
      || snapshot.customer_id !== item.customer_id || snapshot.customer_id !== invoice.customer_id
      || snapshot.customer_id !== customer.id
      || typeof snapshot.name !== 'string' || text(snapshot.name) !== snapshot.name
      || (snapshot.number !== null && (typeof snapshot.number !== 'string' || text(snapshot.number) !== snapshot.number))
      || stableJson(snapshot) !== stableJson(invoiceIdentity)) {
    throw staleSelection()
  }
  return { number: snapshot.number, name: snapshot.name }
}

function creditDeductionUnreadable(): never {
  throw new InvoiceProviderConfigError('invoice_file_credit_deduction_invalid', 'Kreditnotornas avdrag på fakturan kunde inte läsas. Ingen fil skapades.')
}

/**
 * Row 4v: the credit deduction section of a neutral file row from the database's derivation. The strict
 * reader checks every note and row; the written values are the database's own strings, so the file row
 * equals what the allocation trigger re-derives. Nothing is computed here except the sum of the deduction.
 */
export function invoiceFileCreditSection(raw: unknown, invoiceAmountIncVat: unknown):
  Pick<InvoiceFileRow, 'credit_deductions' | 'credit_deducted_inc_vat' | 'amount_to_pay_inc_vat'> {
  try {
    parseCapwayCreditDeductions(raw)
  } catch {
    creditDeductionUnreadable()
  }
  const notes = (raw as Row[]).map(note => ({
    creditNumber: note.creditNumber as string,
    originalInvoiceNumber: note.originalInvoiceNumber as string,
    amountIncVat: note.amountIncVat as string,
    rows: (note.rows as Row[]).map(row => {
      if (typeof row.vatRate !== 'string' || typeof row.amountExVat !== 'string' || typeof row.vatAmount !== 'string') {
        creditDeductionUnreadable()
      }
      return { rowReference: row.rowReference as string, vatRate: row.vatRate, amountExVat: row.amountExVat, vatAmount: row.vatAmount }
    }),
  }))
  const deductedOre = notes.reduce((sum, note) => sum - Math.round(Number(note.amountIncVat) * 100), 0)
  const totalOre = Math.round((num(invoiceAmountIncVat) ?? NaN) * 100)
  if (deductedOre === 0) return { credit_deductions: notes }
  if (!Number.isSafeInteger(totalOre) || deductedOre < 0 || deductedOre > totalOre) creditDeductionUnreadable()
  return { credit_deductions: notes, credit_deducted_inc_vat: deductedOre / 100, amount_to_pay_inc_vat: (totalOre - deductedOre) / 100 }
}

async function loadInvoiceFileCreditSection(companyId: string, invoiceId: string, invoiceAmountIncVat: unknown, provider: FileProvider) {
  // QB21: the same derivation for the neutral file and Nordfin (20261222660000). Company-scoped by its
  // arguments and callable only by the service role. Not in the generated types yet.
  const db = tenantDb(companyId).unscoped()
  const rpc = db.rpc.bind(db) as unknown as (name: string, args: Row) =>
    PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>
  const { data, error } = await rpc('gridex_invoice_file_credit_deductions_v2', { p_company: companyId, p_invoice: invoiceId, p_provider: provider })
  if (error) creditDeductionUnreadable()
  return invoiceFileCreditSection(data, invoiceAmountIncVat)
}

/**
 * QB21: one invoice per customer and contract in a file carries the deduction. The database allocates per row
 * when the file is created; a second row for the same customer and contract (e.g. a reconciliation leg) would
 * re-derive against the first row's allocation and stop the whole file. Its row carries no deduction section,
 * so nothing is allocated for it and any rest waits for the next invoice.
 */
export function invoiceFileCreditKey(invoice: Row): string | null {
  const customer = text(invoice.customer_id)
  const contract = text(invoice.customer_contract_id) ?? text(invoice.contract_id)
  return customer && contract ? `${customer}:${contract}` : null
}

/** Format check for a frozen invoice e-mail: one @, a dotted domain, no whitespace or control characters. */
export function isInvoiceEmailAddress(value: string) {
  return value.length <= 254 && /^[^\s@\x00-\x1f\x7f]+@[^\s@\x00-\x1f\x7f.]+(\.[^\s@\x00-\x1f\x7f.]+)+$/.test(value)
}

export function buildInvoiceFileRow(input: {
  item: Row
  invoice: Row
  customer: Row
  underlay: Row
  lines: Row[]
  legacyItem: Row | null
  billingMonth: string
  now: Date
  site?: Row | null
  meteringPoint?: Row | null
  contract?: Row | null
  nordfinClientId?: string | null
  provider?: FileProvider
  qualifiedLegacyDeliveryMethod?: InvoiceFileRow['delivery_method']
  /** Frozen payment term from the approval snapshot; older approvals use the file default. */
  paymentDays?: number | null
  /** Due date recorded at send (gridex_freeze_invoice_due_date_v1); it may skip the 28th only for a documented deviation. */
  recordedDueDate?: string | null
}): InvoiceFileRow {
  const itemId = text(input.item.id)
  if (!itemId) throw new Error('Fakturaposten saknar ID.')
  const business = text(input.customer.customer_type) === 'business' || Boolean(text(input.customer.org_number))
  const selectedMethod = input.qualifiedLegacyDeliveryMethod ?? (input.invoice.calculation_snapshot as Row | null)?.invoice_delivery_method
  const deliveryMethod = selectedMethod === 'paper' || selectedMethod === 'email' ? selectedMethod : null
  // FK-01: the same frozen delivery reader as the Capway export.
  const delivery = readFrozenInvoiceDelivery({ distribution: input.legacyItem, deliveryMethod })
  // Owner decision 2026-12-03: counted from the day the file is produced for sending; consumers no earlier than the 28th.
  const { invoiceDate } = invoiceDates(input.now)
  const computedDueDate = requiredInvoiceDueDate({ sendDate: invoiceDate, paymentDays: input.paymentDays ?? INVOICE_FILE_PAYMENT_DAYS,
    consumer: isConsumerInvoiceCustomer(input.customer) })
  const minimumDueDate = requiredInvoiceDueDate({ sendDate: invoiceDate, paymentDays: input.paymentDays ?? INVOICE_FILE_PAYMENT_DAYS,
    consumer: isConsumerInvoiceCustomer(input.customer), documentedDeviation: true })
  if (input.recordedDueDate != null && input.recordedDueDate !== computedDueDate && input.recordedDueDate !== minimumDueDate) {
    throw new Error('Förfallodagen som registrerades vid utskicket stämmer inte med betalningsvillkoren.')
  }
  const dueDate = input.recordedDueDate ?? computedDueDate
  const neutral = input.provider === 'file_export'
  const invoiceReference = text(input.invoice.invoice_reference)
  if (neutral && !invoiceReference) throw staleSelection()
  const invoiceNumber = text(input.invoice.invoice_number)
  // eslint-disable-next-line no-control-regex
  const hasControlCharacter = invoiceNumber !== null && /[\x00-\x1f\x7f]/.test(invoiceNumber)
  if (input.provider === 'nordfin' && (!invoiceNumber || invoiceNumber !== input.invoice.invoice_number || hasControlCharacter)) {
    throw nordfinNumberRequired()
  }
  const identity = approvedCustomerIdentity(input.item, input.invoice, input.customer)
  const electricity = buildElectricity({ ...input, invoiceDate })
  const paymentReference = electricity.invoice_type === 'credit' ? null : invoicePaymentReference(input.underlay, invoiceNumber)
  return {
    invoice_export_item_id: itemId,
    // OPS-1811-11: no file-local reserve number; the row carries only the invoice's own stored number.
    invoice_number: invoiceNumber,
    ...(neutral ? { invoice_reference: invoiceReference } : {}),
    customer_number: identity.number,
    customer_name: identity.name,
    customer_type: business ? 'business' : 'private',
    identity_number: business ? text(input.customer.org_number) : text(input.customer.personal_number),
    recipient: delivery.recipient,
    email: delivery.email,
    ...(deliveryMethod ? { delivery_method: deliveryMethod } : {}),
    reference: delivery.reference,
    street: delivery.street,
    postal_code: delivery.postalCode,
    city: delivery.city,
    country: delivery.country,
    billing_month: input.billingMonth,
    period_start: text(input.item.period_start),
    period_end: text(input.item.period_end),
    price_area: text(input.invoice.price_area_code) ?? text(input.underlay.price_area),
    kwh: num(input.item.total_kwh) ?? 0,
    amount_ex_vat: money(input.item.amount_ex_vat),
    vat_amount: money(input.item.vat_amount),
    amount_inc_vat: money(input.item.amount_inc_vat),
    currency: text(input.item.currency) ?? 'SEK',
    invoice_date: invoiceDate,
    due_date: dueDate,
    lines: describedInvoiceRows(input.lines, isConsumerInvoiceCustomer(input.customer))
      .filter((line) => text(line.description))
      .map((line) => ({
        description: text(line.description) as string,
        quantity: num(line.quantity),
        unit: text(line.unit),
        unit_price_ex_vat: num(line.unit_price_ex_vat) ?? num(line.unit_price),
        amount_ex_vat: money(line.amount_ex_vat),
        line_type: text(line.line_type),
        vat_rate: num(line.vat_rate),
        vat_amount: num(line.vat_amount) === null ? null : money(line.vat_amount),
        amount_inc_vat: num(line.amount_inc_vat) === null ? null : money(line.amount_inc_vat),
      })),
    ...(paymentReference ? { payment_reference: paymentReference } : {}),
    electricity,
    nordfin_client_id: input.nordfinClientId ?? null,
  }
}

function addMonths(date: string, months: number) {
  const [y, m, d] = date.slice(0, 10).split('-').map(Number)
  const target = new Date(Date.UTC(y, m - 1 + months, 1))
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
  target.setUTCDate(Math.min(d, lastDay))
  return target.toISOString().slice(0, 10)
}

/** Whole months left from `from` until `end` (0 when the binding has ended). */
export function monthsRemaining(from: string, end: string) {
  const [fy, fm, fd] = from.slice(0, 10).split('-').map(Number)
  const [ey, em, ed] = end.slice(0, 10).split('-').map(Number)
  const months = (ey - fy) * 12 + (em - fm) - (ed < fd ? 1 : 0)
  return Math.max(0, months)
}

/** A withdrawn contract no longer binds the customer: no binding period, notice period or renewal may stand on its invoice. */
async function withoutWithdrawnTerms(companyId: string, contractId: string | null, contract: Row | null): Promise<Row | null> {
  if (!contract || !contractId) return contract
  if (!num(contract.binding_months) && !num(contract.notice_months) && !num(contract.notice_days) && contract.auto_renew_enabled !== true) return contract
  // The latest decided withdrawal applies (gridex_billing_source.contract_withdrawal_stands_v1).
  const { data, error } = await tenantSelect(companyId, 'customer_cases', 'metadata').eq('customer_contract_id', contractId).eq('case_type', 'withdrawal')
    .not('metadata->withdrawalDecision', 'is', null).order('created_at', { ascending: false }).order('id', { ascending: true }).limit(1).maybeSingle()
  if (error) throw error
  const decision = ((data as Row | null)?.metadata as Row | null)?.withdrawalDecision as Row | undefined
  return decision?.decision === 'valid' ? { ...contract, binding_months: null, notice_months: null, notice_days: null, auto_renew_enabled: null } : contract
}

function buildContract(contract: Row | null, invoiceDate: string): InvoiceFileContract | null {
  if (!contract) return null
  // OPS-1811B-19: the shared resolver (actual, then confirmed, then planned) anchors binding in the file.
  const start = resolveContractStartDate(contract, 'planning')
  const type = text(contract.contract_type)
  const bindingMonths = num(contract.binding_months)
  const noticeDays = num(contract.notice_days)
  // OPS-1811B-17: binding end = start + binding_months. The contract end (ends_at)
  // is the delivery end and never stands in for the binding end; without both a
  // start and positive binding months the binding end is unknown.
  const bindingEnd = bindingMonths && bindingMonths > 0 && start ? addMonths(start, bindingMonths) : null
  return {
    name: text(contract.contract_name),
    number: text(contract.contract_number),
    type,
    start_date: start,
    binding_months: bindingMonths,
    binding_end_date: bindingEnd,
    binding_months_remaining: bindingEnd ? monthsRemaining(invoiceDate, bindingEnd) : null,
    notice_months: num(contract.notice_months),
    ...(noticeDays === null ? {} : { notice_days: noticeDays }),
    auto_renew: typeof contract.auto_renew_enabled === 'boolean' ? contract.auto_renew_enabled : null,
    fixed_price_ore_per_kwh: num(contract.fixed_price_ore_per_kwh),
    spot_markup_ore_per_kwh: num(contract.spot_markup_ore_per_kwh) ?? num(contract.markup_ore_per_kwh),
    monthly_fee_sek: num(contract.monthly_fee_sek),
  }
}

function consumptionBasis(underlay: Row): InvoiceFileElectricity['consumption_basis'] {
  const source = text(underlay.source_system) ?? ''
  if (source === 'consumption_estimate_reconciliation') return 'reconciliation'
  if (source === 'consumption_estimate') return 'estimated'
  if (source.includes('consumption_estimate')) return 'measured_with_estimate'
  return 'measured'
}

function buildReconciliation(underlay: Row): InvoiceFileReconciliation | null {
  const payload = (underlay.payload ?? {}) as Row
  const role = text(payload.reconciliation_role)
  if (role !== 'credit_preliminary' && role !== 'charge_final') return null
  return {
    role,
    reconciled_month: text(payload.reconciled_month),
    preliminary_kwh: num(payload.preliminary_kwh),
    final_kwh: num(payload.final_kwh),
    difference_kwh: num(payload.difference_kwh),
    // FK-10 N6: the credit leg names the preliminary invoice it credits (bound by 20261222340000).
    ...(role === 'credit_preliminary' && text(payload.credited_invoice_number)
      ? { credited_invoice_number: text(payload.credited_invoice_number) } : {}),
  }
}

function buildElectricity(input: {
  item: Row
  invoice: Row
  underlay: Row
  site?: Row | null
  meteringPoint?: Row | null
  contract?: Row | null
  invoiceDate: string
}): InvoiceFileElectricity {
  const site = input.site ?? null
  const mp = input.meteringPoint ?? null
  const kwh = num(input.item.total_kwh) ?? 0
  const amountExVat = money(input.item.amount_ex_vat)
  const credit = text(input.underlay.settlement_type) === 'credit_invoice' || text(input.underlay.energy_direction) === 'consumption_correction'
  // One invoice covers one billing underlay, i.e. one facility; the list form also carries
  // future consolidated invoices without changing the file layout.
  const facilities: InvoiceFileFacility[] = [{
    facility_id: text(site?.facility_id) ?? text(mp?.site_facility_id),
    metering_point_id: text(mp?.metering_point_id) ?? text(mp?.ediel_metering_point_id),
    site_street: text(site?.street),
    site_postal_code: text(site?.postal_code),
    site_city: text(site?.city),
    price_area: text(input.invoice.price_area_code) ?? text(input.underlay.price_area),
    grid_area: text(mp?.grid_area_code) ?? text(site?.grid_area_code),
    grid_owner: text(mp?.grid_owner_name),
    period_start: text(input.item.period_start) ?? text(input.underlay.billing_period_start),
    period_end: text(input.item.period_end) ?? text(input.underlay.billing_period_end),
    consumption_kwh: kwh,
    estimated_annual_kwh: num(mp?.estimated_annual_consumption_kwh) ?? num(site?.annual_consumption_kwh),
  }]
  return {
    invoice_type: credit ? 'credit' : 'debit',
    consumption_basis: consumptionBasis(input.underlay),
    reconciliation: buildReconciliation(input.underlay),
    facility_count: facilities.length,
    facilities,
    // A renewed contract is shown with the price and type this period was priced with.
    contract: buildContract(input.contract ? contractWithPeriodPrice(input.contract, input.underlay.pricing_snapshot) : null, input.invoiceDate),
    average_price_ore_per_kwh: kwh !== 0 ? Math.round((amountExVat / kwh) * 10000) / 100 : null,
  }
}

async function loadFacility(companyId: string, underlay: Row) {
  const siteId = text(underlay.customer_site_id) ?? text(underlay.site_id)
  const mpId = text(underlay.metering_point_id)
  const contractId = text(underlay.customer_contract_id) ?? text(underlay.contract_id)
  const [site, mp, contract] = await Promise.all([
    siteId ? tenantSelect(companyId, 'customer_sites', 'facility_id,street,postal_code,city,grid_area_code,annual_consumption_kwh').eq('id', siteId).maybeSingle() : null,
    mpId ? tenantSelect(companyId, 'metering_points', 'metering_point_id,ediel_metering_point_id,site_facility_id,grid_area_code,grid_owner_name,estimated_annual_consumption_kwh,customer_id').eq('id', mpId).maybeSingle() : null,
    contractId ? tenantSelect(companyId, 'customer_contracts', 'contract_name,contract_number,contract_type,actual_start_date,actual_start_at,confirmed_start_date,confirmed_start_at,starts_at,expected_start_at,ends_at,binding_months,notice_months,notice_days,auto_renew_enabled,fixed_price_ore_per_kwh,spot_markup_ore_per_kwh,markup_ore_per_kwh,monthly_fee_sek').eq('id', contractId).maybeSingle() : null,
  ])
  for (const result of [site, mp, contract]) if (result?.error) throw result.error
  return {
    site: (site?.data ?? null) as Row | null,
    meteringPoint: meteringPointForCustomer((mp?.data ?? null) as Row | null, underlay.customer_id),
    contract: (contract?.data ?? null) as Row | null,
  }
}

/** Older approvals saved no snapshot: read exactly what they saved and the rest as before (no backfill). */
async function loadOlderApprovalSources(
  companyId: string,
  itemId: string,
  context: Awaited<ReturnType<typeof loadItemContext>>,
  legacyRowFor: (itemId: string) => Promise<Row | null>,
) {
  const legacyItem = await legacyRowFor(itemId)
  const facility = await loadFacility(companyId, context.underlay)
  return { ...facility, legacyItem, customer: context.customer }
}

async function loadSelection(companyId: string) {
  const { data, error } = await tenantDb(companyId)
    .unscoped()
    .from('companies')
    .select('invoice_export_target_system,billing_provider_environment,invoice_export_enabled')
    .eq('id', companyId)
    .maybeSingle()
  if (error) throw error
  const row = (data ?? {}) as Row
  const selected = requireTenantInvoiceProvider(row)
  if (!isFileProvider(selected.provider)) {
    throw new InvoiceProviderConfigError('invoice_file_provider_not_active', 'Bolaget skickar fakturor via API, inte via fil.')
  }
  if (row.invoice_export_enabled !== true) {
    throw new InvoiceProviderConfigError('invoice_file_provider_not_active', 'Filexport är inte aktiverad för bolaget.')
  }
  return { provider: selected.provider as FileProvider, environment: selected.environment }
}

export type InvoiceFileSelectionItem = { itemId: string; reviewHash: string; approvedAt: string; approvedBy: string }
export type InvoiceFileIntentScope = {
  provider: FileProvider
  environment: InvoiceProviderEnvironment
  selection: InvoiceFileSelectionItem[]
  groups?: InvoiceFileGroupSelectionItem[]
}

export type InvoiceFileGroupSelectionItem = { invoiceId: string; reviewHash: string }

export function isInvoiceFileGroupSelectionItem(value: unknown): value is InvoiceFileGroupSelectionItem {
  if (!value || typeof value !== 'object') return false
  const { invoiceId, reviewHash } = value as Row
  return typeof invoiceId === 'string' && ARCHIVE_UUID.test(invoiceId) &&
    typeof reviewHash === 'string' && ARCHIVE_SHA256.test(reviewHash)
}

function typedSelection(scope: InvoiceFileIntentScope) {
  const groups = scope.groups ?? []
  if (!groups.length) return scope.selection
  return [
    ...scope.selection.map(item => ({ kind:'individual', ...item })),
    ...groups.map(group => ({ kind:'group', ...group })),
  ]
}

const ARCHIVE_SHA256 = /^[0-9a-f]{64}$/
const ARCHIVE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_ARTIFACT_BYTES = 16 * 1024 * 1024
const MAX_ARTIFACT_SET_BYTES = 24 * 1024 * 1024

export type InvoiceFileArtifact = {
  format: InvoiceFileFormat
  fileName: string
  contentType: string
  bodyBase64: string
  byteLength: number
  sha256: string
  rendererVersion: string
}

type CreateInvoiceFileInput = {
  companyId: string
  billingMonth: string
  actorUserId: string
  exportIntentId?: string
  exportIntentScope?: InvoiceFileIntentScope
  now?: Date
}

type InvoiceFileIntentReceipt = { fileId: string; rowCount: number; sha256: string; replayed: boolean }
type InvoiceFileArtifactManifest = Omit<InvoiceFileArtifact, 'bodyBase64'>
type FrozenInvoiceFileReceipt = InvoiceFileIntentReceipt & {
  createdAt: string
  artifacts: InvoiceFileArtifactManifest[]
  /** GDPR art. 18: invoices/consolidated documents of the request held as restricted_review, not in the file. */
  heldForReview?: number
}

type HeldInvoiceExports = { heldItemIds: string[]; heldGroupInvoiceIds: string[] }

/** GDPR art. 18: the request without held invoices and consolidated documents. */
function withoutHeldInvoiceExports(scope: InvoiceFileIntentScope, held: HeldInvoiceExports): InvoiceFileIntentScope {
  const items = new Set(held.heldItemIds.map(id => id.toLowerCase()))
  const groups = new Set(held.heldGroupInvoiceIds.map(id => id.toLowerCase()))
  return {
    ...scope,
    selection: scope.selection.filter(item => !items.has(item.itemId.toLowerCase())),
    ...(scope.groups ? { groups: scope.groups.filter(group => !groups.has(group.invoiceId.toLowerCase())) } : {}),
  }
}

function heldCount(scope: InvoiceFileIntentScope, effective: InvoiceFileIntentScope) {
  return scope.selection.length - effective.selection.length + (scope.groups?.length ?? 0) - (effective.groups?.length ?? 0)
}

function restrictionCheckFailed() {
  return new InvoiceProviderConfigError('invoice_file_restriction_check_failed', 'Kontrollen av begränsning av behandling (GDPR) kunde inte göras. Ingen fil skapades. Försök igen.')
}

export function isInvoiceFileSelectionItem(value: unknown): value is InvoiceFileSelectionItem {
  if (!value || typeof value !== 'object') return false
  const { itemId, reviewHash, approvedAt, approvedBy } = value as Row
  return typeof itemId === 'string' && ARCHIVE_UUID.test(itemId) &&
    typeof reviewHash === 'string' && ARCHIVE_SHA256.test(reviewHash) &&
    typeof approvedBy === 'string' && ARCHIVE_UUID.test(approvedBy) &&
    typeof approvedAt === 'string' && /^\d{4}-\d{2}-\d{2}T/.test(approvedAt) && Number.isFinite(Date.parse(approvedAt))
}

function staleSelection() {
  return new InvoiceProviderConfigError('invoice_file_selection_changed', 'Det godkända fakturaunderlaget har ändrats. Ladda om sidan och kontrollera urvalet.')
}

function differentIntentScope() {
  return new InvoiceProviderConfigError('invoice_file_intent_scope_mismatch', 'Begäran hör till en annan fakturaperiod, leverantör eller miljö.')
}

function nordfinNumberRequired() {
  return new InvoiceProviderConfigError('nordfin_invoice_number_required', 'En faktura saknar fakturanummer. Lägg upp bolagets nummerserie för fakturor under Faktureringsinställningar.')
}

/**
 * FYND 2 / OPS-1811-11: a Nordfin file needs a stored legal number on every invoice. The database assigns it
 * once from the company's qualified internal issuer series (set up by staff under Faktureringsinställningar; never a file-local reserve);
 * without that series it refuses with nordfin_invoice_number_required and nothing is written.
 */
async function issueInvoiceNumbers(input: CreateInvoiceFileInput & { exportIntentScope: InvoiceFileIntentScope }, environment: string) {
  const { error } = await supabaseService.rpc('gridex_issue_nordfin_invoice_numbers_v1', {
    p_company_id: input.companyId,
    p_environment: environment,
    p_export_item_ids: input.exportIntentScope.selection.map(item => item.itemId),
    p_actor_user_id: input.actorUserId,
  })
  if (error) throw intentError(error)
}

function intentError(error: { code?: string; message: string }) {
  if (error.code === '23514' && error.message === 'nordfin_invoice_number_required') return nordfinNumberRequired()
  if (error.code === '22023' && error.message === 'invoice_file_intent_scope_mismatch') {
    return differentIntentScope()
  }
  if (error.code === '23514' && error.message === 'invoice_file_contract_case_hold') {
    return new InvoiceProviderConfigError(error.message, 'En faktura i urvalet omfattas av ett aktivt avtalsstopp. Ingen fil skapades.')
  }
  if ((error.code === '40001' || error.code === '23514') && error.message === 'invoice_file_selection_changed') return staleSelection()
  if (error.code === '23514' &&
      (error.message === 'billing_finalized_supply_basis_changed' || error.message === 'ended_supply_pricing_basis_changed')) {
    return staleSelection()
  }
  if (error.code === '23514' && error.message === 'billing_source_correction_required') {
    return new InvoiceProviderConfigError(error.message, 'En mäträttelse är registrerad för en faktura i urvalet. Kontrollera underlaget före ny export.')
  }
  if (error.code === '55P03' && error.message === 'invoice_correction_source_busy') {
    return new InvoiceProviderConfigError(error.message, 'Fakturaunderlaget är tillfälligt låst. Försök igen om en stund.')
  }
  if (error.code === '55P03' && error.message === 'invoice_file_finance_lock_busy') {
    return new InvoiceProviderConfigError('invoice_file_finance_lock_busy', 'Fakturaarkivet är tillfälligt upptaget. Försök igen om en stund.')
  }
  if (error.code === '22023' && error.message === 'invoice_file_selection_too_large') {
    return new InvoiceProviderConfigError('invoice_file_selection_too_large', 'Urvalet är större än vad en fakturafil får innehålla.')
  }
  if (error.code === '22023' && error.message === 'invoice_file_artifacts_too_large') {
    return new InvoiceProviderConfigError('invoice_file_artifacts_too_large', 'Fakturafilen överskrider storleksgränsen.')
  }
  return rpcError(error)
}

function decodeInvoiceFileIntent(value: unknown): InvoiceFileIntentReceipt {
  const fields = value && typeof value === 'object' ? value as Row : {}
  const { fileId, rowCount, rowsSha256, replayed } = fields
  if (typeof fileId !== 'string' || typeof rowCount !== 'number' || !Number.isSafeInteger(rowCount) || rowCount < 1 ||
      typeof rowsSha256 !== 'string' || !/^[0-9a-f]{64}$/.test(rowsSha256) || typeof replayed !== 'boolean') {
    throw new Error('invoice_file_invalid_intent_receipt')
  }
  return { fileId, rowCount, sha256: rowsSha256, replayed }
}

function invoiceFileIntentArgs(input: CreateInvoiceFileInput) {
  return {
    p_company_id: input.companyId,
    p_billing_month: input.billingMonth,
    p_actor_user_id: input.actorUserId,
    p_intent_id: input.exportIntentId,
  }
}

function archiveFormats(provider: FileProvider): InvoiceFileFormat[] {
  return provider === 'nordfin' ? ['csv', 'xlsx', 'json', 'nordfin_xml'] : ['csv', 'xlsx', 'json']
}

function renderInvoiceFileArtifacts(
  file: Parameters<typeof renderInvoiceFile>[0],
  provider: FileProvider,
) {
  const rendererVersion = provider === 'file_export' ? NEUTRAL_ARTIFACT_RENDERER_VERSION : LEGACY_ARTIFACT_RENDERER_VERSION
  let totalBytes = 0
  return archiveFormats(provider).map(format => {
    const rendered = renderInvoiceFile(file, format, rendererVersion)
    const body = Buffer.from(rendered.body)
    totalBytes += body.byteLength
    if (body.byteLength > MAX_ARTIFACT_BYTES || totalBytes > MAX_ARTIFACT_SET_BYTES) {
      throw new InvoiceProviderConfigError('invoice_file_artifacts_too_large', 'Fakturafilen överskrider storleksgränsen.')
    }
    return {
      format, fileName: rendered.fileName, contentType: rendered.contentType,
      bodyBase64: body.toString('base64'), byteLength: body.byteLength,
      sha256: createHash('sha256').update(body).digest('hex'), rendererVersion,
    }
  })
}

function frozenInvoiceFileArgs(input: CreateInvoiceFileInput, scope: InvoiceFileIntentScope) {
  return {
    ...invoiceFileIntentArgs(input),
    p_provider: scope.provider,
    p_environment: scope.environment,
    p_selection: typedSelection(scope),
  }
}

function decodeFrozenInvoiceFileReceipt(value: unknown, scope: InvoiceFileIntentScope): FrozenInvoiceFileReceipt {
  const core = decodeInvoiceFileIntent(value)
  const { provider, environment, createdAt, artifacts } = value as Row
  const expectedFormats: InvoiceFileFormat[] = scope.groups?.length ? ['json'] : archiveFormats(scope.provider)
  if (provider !== scope.provider || environment !== scope.environment || !ARCHIVE_UUID.test(core.fileId) ||
      core.rowCount !== scope.selection.length + (scope.groups?.length ?? 0) || typeof createdAt !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(createdAt) || !Number.isFinite(Date.parse(createdAt)) ||
      !Array.isArray(artifacts) || artifacts.length !== expectedFormats.length) {
    throw new Error('invoice_file_invalid_intent_receipt')
  }
  for (const artifact of artifacts as Row[]) {
    const formatIndex = expectedFormats.indexOf(artifact?.format as InvoiceFileFormat)
    if (formatIndex === -1 || typeof artifact.fileName !== 'string' || typeof artifact.contentType !== 'string' ||
        typeof artifact.byteLength !== 'number' || !Number.isSafeInteger(artifact.byteLength) ||
        artifact.byteLength < 1 || artifact.byteLength > MAX_ARTIFACT_BYTES ||
        typeof artifact.sha256 !== 'string' || !ARCHIVE_SHA256.test(artifact.sha256) ||
        typeof artifact.rendererVersion !== 'string' || !artifact.rendererVersion ||
        Object.hasOwn(artifact, 'bodyBase64')) {
      throw new Error('invoice_file_invalid_intent_receipt')
    }
    expectedFormats.splice(formatIndex, 1)
  }
  return { ...core, createdAt, artifacts: artifacts as InvoiceFileArtifactManifest[] }
}

export async function readFrozenInvoiceFileIntent(input: CreateInvoiceFileInput) {
  const requested = input.exportIntentScope
  if (!requested || !input.exportIntentId) return null
  // GDPR art. 18: a file was frozen without the invoices held when it was built.
  let held: HeldInvoiceExports
  try {
    held = await readActiveInvoiceExportHolds({
      companyId: input.companyId,
      itemIds: requested.selection.map(item => item.itemId),
      groupInvoiceIds: requested.groups?.map(group => group.invoiceId),
    })
  } catch {
    throw restrictionCheckFailed()
  }
  const scope = withoutHeldInvoiceExports(requested, held)
  if (scope.selection.length + (scope.groups?.length ?? 0) === 0) return null
  const { data, error } = await supabaseService.rpc('gridex_read_invoice_file_intent_v2', frozenInvoiceFileArgs(input, scope))
  if (error) throw intentError(error)
  if (data === null) return null
  const receipt = decodeFrozenInvoiceFileReceipt(data, scope)
  if (!receipt.replayed) throw new Error('invoice_file_invalid_intent_receipt')
  const heldForReview = heldCount(requested, scope)
  return heldForReview > 0 ? { ...receipt, heldForReview } : receipt
}

export async function previewInvoiceFileSelection(input: {
  companyId: string; billingMonth: string; provider: FileProvider; environment: InvoiceProviderEnvironment
}) {
  const { data, error } = await supabaseService.rpc('gridex_preview_invoice_file_selection_v2', {
    p_company_id: input.companyId,
    p_billing_month: input.billingMonth,
    p_provider: input.provider,
    p_environment: input.environment,
  })
  if (error) throw intentError(error)
  if (!Array.isArray(data) || data.length > 1000 || !data.every(isInvoiceFileSelectionItem) ||
      new Set(data.map(item => item.itemId.toLowerCase())).size !== data.length) {
    throw staleSelection()
  }
  return data.map(({ itemId, reviewHash, approvedAt, approvedBy }) => ({ itemId, reviewHash, approvedAt, approvedBy }))
}

export async function previewInvoiceFileGroups(input: {
  companyId: string; billingMonth: string; environment: InvoiceProviderEnvironment; actorUserId: string
}): Promise<InvoiceFileGroupSelectionItem[]> {
  const { data, error } = await supabaseService.rpc('gridex_preview_mixed_invoice_group_selection_v1', {
    p_company_id: input.companyId, p_billing_month: input.billingMonth,
    p_environment: input.environment, p_actor_user_id: input.actorUserId,
  })
  if (error || !Array.isArray(data) || data.length > 1000 || !data.every(isInvoiceFileGroupSelectionItem)) throw staleSelection()
  return data.map(({ invoiceId, reviewHash }) => ({ invoiceId, reviewHash }))
}

function unverifiedInvoiceFileDelivery() {
  return new InvoiceProviderConfigError('invoice_file_delivery_unverified', 'Det valda leveranssättet kan inte verifieras i det godkända fakturaunderlaget.')
}

async function qualifyLegacyInvoiceFileDelivery(
  companyId: string,
  context: Awaited<ReturnType<typeof loadItemContext>>,
): Promise<InvoiceFileRow['delivery_method']> {
  const calculation = context.invoice.calculation_snapshot as Row | null
  if (calculation?.schema !== 'gridex_invoice_calculation_v1' || calculation.invoice_delivery_method !== undefined) return
  const snapshotId = text(calculation.contract_price_snapshot_id)
  if (!snapshotId) return

  const sourceHash = text(calculation.contract_price_snapshot_hash)
  const contractId = text(context.item.customer_contract_id)
  if (!sourceHash || !contractId || contractId !== calculation.customer_contract_id) throw unverifiedInvoiceFileDelivery()

  const { data, error } = await tenantSelect(companyId, 'contract_price_snapshots', 'invoice_delivery_method,snapshot_json')
    .eq('id', snapshotId)
    .eq('contract_id', contractId)
    .eq('snapshot_hash', sourceHash)
    .maybeSingle()
  if (error) throw error
  if (!data) throw unverifiedInvoiceFileDelivery()

  const snapshot = data as Row
  const columnMethod = text(snapshot.invoice_delivery_method)
  const snapshotMethod = text((snapshot.snapshot_json as Row | null)?.invoice_delivery_method)
  if (columnMethod && snapshotMethod && columnMethod !== snapshotMethod) throw unverifiedInvoiceFileDelivery()
  const method = snapshotMethod ?? columnMethod
  if (!method) return
  const calculationHash = context.invoice.calculation_snapshot_sha256
  const selectedApproval = approval(context.item.metadata)
  const mirrorApproval = approval(context.invoice.metadata)
  // Historic approval hashed the JavaScript payload. Only accept exact stored JSON
  // that reproduces the same hash and agrees with both retained approval copies.
  if (context.invoice.status !== 'draft' ||
      selectedApproval.calculation_snapshot_sha256 !== calculationHash ||
      stableJson(selectedApproval) !== stableJson(mirrorApproval) ||
      createHash('sha256').update(stableJson(calculation)).digest('hex') !== calculationHash) {
    throw unverifiedInvoiceFileDelivery()
  }
  if (method !== 'paper' && method !== 'email') {
    throw new InvoiceProviderConfigError('invoice_file_delivery_unsupported', 'Filexporten stöder inte fakturans valda leveranssätt.')
  }
  return method
}

async function prepareInvoiceFileRows(
  input: CreateInvoiceFileInput,
  selected: Awaited<ReturnType<typeof loadSelection>>,
  candidates: InvoiceFileSelectionItem[],
) {
  if (candidates.length === 0) throw new InvoiceProviderConfigError('invoice_file_empty', 'Det finns inga godkända fakturor att lägga i en fil.')
  const nordfinClientId = selected.provider === 'nordfin' ? await loadNordfinClientId(input.companyId, selected.environment) : null
  if (selected.provider === 'nordfin' && !nordfinClientId) {
    throw new InvoiceProviderConfigError('nordfin_client_id_missing', 'Nordfins ClientId saknas för bolaget. Ange det under Fakturering → Integrationer.')
  }

  const now = input.now ?? new Date()
  const rows: InvoiceFileRow[] = []
  const deductedFor = new Set<string>()
  // FK-10 N3: one read of the issuing company for the whole neutral file.
  const seller = selected.provider === 'file_export' ? invoiceFileSeller(await loadInvoiceCopySeller(input.companyId)) : null
  // The export run and company are the same for every item of this command (scenario 5).
  // Items approved before OPS-1711-71 still read their frozen legacy row; those rows are read
  // once in bounded groups, and only if such an item is present.
  const shared: ItemContextSharedReads = new Map()
  const candidateIds = candidates.map(candidate => candidate.itemId)
  let legacyById: Map<string, Row> | null = null
  const legacyRowFor = async (itemId: string): Promise<Row | null> => {
    if (!legacyById) {
      const loaded = new Map<string, Row>()
      for (let offset = 0; offset < candidateIds.length; offset += 200) {
        const legacyRows = await tenantSelect(input.companyId, 'billing_export_run_items', 'id,invoice_recipient,invoice_email,invoice_reference,invoice_address_snapshot')
          .in('id', candidateIds.slice(offset, offset + 200))
        if (legacyRows.error) throw legacyRows.error
        for (const row of (legacyRows.data ?? []) as Row[]) {
          const id = text(row.id)
          if (!id) continue
          if (loaded.has(id)) throw staleSelection()
          loaded.set(id, row)
        }
      }
      legacyById = loaded
    }
    const row = legacyById.get(itemId)
    return row ? (({ id: _id, ...frozen }) => frozen)(row) : null
  }
  for (const candidate of candidates) {
    const { itemId } = candidate
    const context = await loadItemContext(input.companyId, itemId, shared)
    const currentApproval = approval(context.item.metadata)
    if (context.item.status !== 'pending' || context.item.export_file_id ||
        currentApproval.status !== 'approved' || currentApproval.review_hash !== candidate.reviewHash ||
        currentApproval.approved_at !== candidate.approvedAt || currentApproval.approved_by !== candidate.approvedBy ||
        context.run.provider !== selected.provider ||
        context.run.environment !== selected.environment || context.run.billing_month !== input.billingMonth) {
      throw staleSelection()
    }
    // Same checks as an API send: the invoice must still match its underlay and locked pricing.
    await assertItemStillReady(context)
    // A new approval froze every field the file reads; never read live rows for it.
    let snapshot: InvoiceApprovalSnapshot | null
    try {
      snapshot = readApprovedInvoiceSnapshot(context.item, context.invoice)
    } catch {
      throw staleSelection()
    }
    const qualifiedLegacyDeliveryMethod = await qualifyLegacyInvoiceFileDelivery(input.companyId, context)
    const frozen = snapshot
      ? {
          site: snapshot.site, meteringPoint: snapshot.metering_point, contract: snapshot.contract,
          legacyItem: snapshot.distribution, customer: snapshot.customer,
        }
      : await loadOlderApprovalSources(input.companyId, itemId, context, legacyRowFor)
    // Owner decision 2026-12-03: the rule applied (incl. a documented deviation from the 28th) is recorded at send.
    const invoiceId = text(context.invoice.id)
    if (!invoiceId) throw staleSelection()
    const recordedDueDate = await recordInvoiceDueDateAtSend({
      companyId: input.companyId, invoiceId, sendDate: invoiceDates(now).invoiceDate,
      paymentDays: snapshotPaymentDays(snapshot) ?? INVOICE_FILE_PAYMENT_DAYS, consumer: isConsumerInvoiceCustomer(frozen.customer),
    })
    const row = buildInvoiceFileRow({
      ...frozen,
      contract: await withoutWithdrawnTerms(input.companyId, text(context.underlay.customer_contract_id) ?? text(context.underlay.contract_id), frozen.contract),
      recordedDueDate,
      provider: selected.provider,
      qualifiedLegacyDeliveryMethod,
      nordfinClientId,
      item: context.item,
      invoice: context.invoice,
      underlay: context.underlay,
      lines: context.lines,
      billingMonth: input.billingMonth,
      now,
      paymentDays: snapshotPaymentDays(snapshot),
    })
    // Row 4v / QB21: credit notes on earlier sent invoices of this customer and contract are deducted here, in
    // the neutral file and in Nordfin files. The database derives them and allocates them once when the file is
    // created (20261222641000, 20261222660000).
    const creditKey = invoiceFileCreditKey(context.invoice)
    if (creditKey && !deductedFor.has(creditKey)) {
      deductedFor.add(creditKey)
      Object.assign(row, await loadInvoiceFileCreditSection(input.companyId, invoiceId, context.invoice.amount_inc_vat, selected.provider))
    }
    if (selected.provider === 'file_export' && seller) row.seller = seller
    if (snapshot?.legal_information) row.legal_information = snapshot.legal_information.lines
    // Use only the chosen transport in the approved draft. Historical drafts may lack that choice.
    const completePostalAddress = row.street && row.postal_code && row.city && row.country
    if (row.delivery_method === 'paper' && !completePostalAddress) {
      throw new InvoiceProviderConfigError('invoice_distribution_paper_address_missing', 'Pappersfaktura har valts men den frysta fakturaadressen är ofullständig.')
    }
    if (row.delivery_method === 'email' && !row.email) {
      throw new InvoiceProviderConfigError('invoice_distribution_email_missing', 'Faktura via e-post har valts men en bekräftad fryst faktura-e-post saknas.')
    }
    if (!row.delivery_method && !row.email && !completePostalAddress) {
      throw new InvoiceProviderConfigError('invoice_distribution_missing', 'Fakturan saknar bekräftad faktura-e-post eller komplett fryst fakturaadress.')
    }
    // Presence is not enough: a malformed stored address would be written into the file as the e-mail channel.
    if (row.email && !isInvoiceEmailAddress(row.email)) {
      throw new InvoiceProviderConfigError('invoice_distribution_email_invalid', `Faktura ${row.invoice_number ?? itemId} har en ogiltig fryst faktura-e-post.`)
    }
    rows.push(row)
  }

  return rows
}

function withHeld(receipt: FrozenInvoiceFileReceipt, heldForReview: number): FrozenInvoiceFileReceipt {
  return heldForReview > 0 ? { ...receipt, heldForReview } : receipt
}

export async function createInvoiceFile(input: CreateInvoiceFileInput) {
  const requestedScope = input.exportIntentScope
  if (!requestedScope || !input.exportIntentId || requestedScope.selection.some(item => !isInvoiceFileSelectionItem(item)) ||
      new Set(requestedScope.selection.map(item => item.itemId.toLowerCase())).size !== requestedScope.selection.length) {
    throw new InvoiceProviderConfigError('invoice_file_intent_invalid', 'Begäran att skapa fakturafil är ogiltig.')
  }
  const previous = await readFrozenInvoiceFileIntent(input)
  if (previous) return previous

  await requireCompanyOperationalForWrites(input.companyId)

  const now = input.now ?? new Date()
  let selected: Awaited<ReturnType<typeof loadSelection>>
  let prepared: Awaited<ReturnType<typeof prepareInvoiceFileRows>>
  let intentScope = requestedScope
  let heldForReview = 0
  try {
    await assertOutboundAllowed({ companyId: input.companyId, channel: 'invoice_export' })
    selected = await loadSelection(input.companyId)
    if (selected.provider !== requestedScope.provider || selected.environment !== requestedScope.environment) {
      throw differentIntentScope()
    }
    // GDPR art. 18 (owner decision 2026-12-02): restricted invoices and whole consolidated
    // documents with restricted data are held as restricted_review; the rest of the batch continues.
    let held: HeldInvoiceExports
    try {
      held = await holdRestrictedInvoiceExports({
        companyId: input.companyId, actorUserId: input.actorUserId, stage: 'build',
        itemIds: requestedScope.selection.map(item => item.itemId),
        groupInvoiceIds: requestedScope.groups?.map(group => group.invoiceId),
      })
    } catch {
      throw restrictionCheckFailed()
    }
    intentScope = withoutHeldInvoiceExports(requestedScope, held)
    heldForReview = heldCount(requestedScope, intentScope)
    if (intentScope.selection.length + (intentScope.groups?.length ?? 0) === 0) {
      throw new InvoiceProviderConfigError('invoice_file_all_restricted', 'Alla valda fakturor är spärrade för granskning (GDPR art. 18). Ingen fil skapades.')
    }
    input = { ...input, exportIntentScope: intentScope }
    // Without a number an invoice cannot be issued, whichever file provider the company has.
    if (intentScope.selection.length) await issueInvoiceNumbers({ ...input, exportIntentScope: intentScope }, selected.environment)
    if (intentScope.groups?.length) {
      if (intentScope.provider !== 'file_export') throw differentIntentScope()
      // FK-10: the same full row as in the ordinary neutral file, with the customer's deducted credit notes.
      const individualRows = intentScope.selection.length
        ? await prepareInvoiceFileRows({ ...input, now }, selected, intentScope.selection) : []
      const { p_provider: _provider, ...args } = frozenInvoiceFileArgs(input, intentScope)
      // 20261222891000; not in the generated types yet.
      const mixedRpc = supabaseService.rpc.bind(supabaseService) as unknown as (name: string, values: Row) =>
        PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }>
      const { data, error } = await mixedRpc('gridex_prepare_mixed_invoice_month_file_v2', { ...args, p_rows: individualRows })
      if (error?.code === '23514' && error.message === 'invoice_file_contract_case_hold') throw intentError(error)
      if (error?.code === '40001' || error?.code === '23514') throw staleSelection()
      if (error) throw intentError(error)
      return withHeld(decodeFrozenInvoiceFileReceipt(data, intentScope), heldForReview)
    }
    prepared = await prepareInvoiceFileRows({ ...input, now }, selected, intentScope.selection)
  } catch (error) {
    // A concurrent copy could have committed while this request qualified its rows.
    const committed = await readFrozenInvoiceFileIntent(input)
    if (committed) return committed
    throw error
  }
  const rows = prepared
  const sha = rowsSha256(rows)
  const proposedFileId = randomUUID()
  const createdAt = now.toISOString()
  const artifacts = renderInvoiceFileArtifacts({
    id: proposedFileId, billing_month: input.billingMonth, rows, rows_sha256: sha, created_at: createdAt,
  }, selected.provider)
  const { data, error } = await supabaseService.rpc('gridex_write_invoice_file_intent_v2', {
    ...frozenInvoiceFileArgs(input, intentScope),
    p_file_id: proposedFileId,
    p_created_at: createdAt,
    p_rows: rows,
    p_rows_sha256: sha,
    p_artifacts: artifacts,
  })
  if (error) {
    const committed = await readFrozenInvoiceFileIntent(input)
    if (committed) return committed
    throw intentError(error)
  }
  const receipt = withHeld(decodeFrozenInvoiceFileReceipt(data, intentScope), heldForReview)
  if (receipt.replayed) return receipt
  if (receipt.fileId !== proposedFileId || receipt.createdAt !== createdAt || receipt.sha256 !== sha ||
      artifacts.some(expected => !receipt.artifacts.some(actual =>
        actual.format === expected.format && actual.sha256 === expected.sha256 && actual.byteLength === expected.byteLength &&
        actual.fileName === expected.fileName && actual.contentType === expected.contentType && actual.rendererVersion === expected.rendererVersion))) {
    throw new Error('invoice_file_invalid_intent_receipt')
  }
  return receipt
}

export type InvoiceFileRecord = {
  id: string
  billing_month: string
  environment: string
  provider: FileProvider
  row_count: number
  total_inc_vat: number
  rows_sha256: string
  created_at: string
  preparation_kind?: 'mixed_neutral_v1' | null
  handoff_phase?: 'legacy_unverified' | 'created'
  handoff_recipient?: string | null
}

type InvoiceFileArchiveRecord = InvoiceFileRecord & { artifact_archive_version: number | null }

const INVOICE_FILE_METADATA_COLUMNS = 'id,billing_month,environment,provider,row_count,total_inc_vat,rows_sha256,created_at,preparation_kind,handoff_phase,handoff_recipient,artifact_archive_version'

export async function listInvoiceFiles(companyId: string, limit = 24) {
  const { data, error } = await tenantSelect(companyId, 'invoice_export_files', INVOICE_FILE_METADATA_COLUMNS)
    .order('created_at', { ascending: false })
    .limit(limit)
  if (error) throw error
  return (data ?? []) as unknown as InvoiceFileArchiveRecord[]
}

export async function loadInvoiceFileReceipt(companyId: string, fileId: unknown) {
  if (typeof fileId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(fileId)) return null

  const { data, error } = await tenantSelect(companyId, 'invoice_export_files', INVOICE_FILE_METADATA_COLUMNS)
    .eq('id', fileId)
    .maybeSingle()
  if (error) throw error
  if (data === null) return null
  const receipt = data as unknown as InvoiceFileArchiveRecord
  if (typeof receipt.rows_sha256 !== 'string' || !ARCHIVE_SHA256.test(receipt.rows_sha256)) {
    throw new Error('invoice_file_invalid_receipt_digest')
  }
  return receipt
}

const PERIOD_RECONCILIATION_STATUSES = ['pending', 'locked', 'incomplete', 'superseded', 'already_locked'] as const
const CURRENT_PERIOD_STATUSES = ['open', 'locked', 'exported', 'closed', 'reopened'] as const
type PeriodReconciliationStatus = (typeof PERIOD_RECONCILIATION_STATUSES)[number]
type CurrentPeriodStatus = (typeof CURRENT_PERIOD_STATUSES)[number]

export async function loadInvoiceFilePeriodReconciliation(companyId: string, file: InvoiceFileRecord) {
  const { data, error } = await supabaseService.rpc('gridex_read_invoice_export_period_reconciliation_v1', {
    p_company_id: companyId,
    p_file_id: file.id,
  })
  if (error) throw error
  const receipt = data && typeof data === 'object' ? data as Row : {}
  const status = receipt.status as PeriodReconciliationStatus
  const currentPeriodStatus = receipt.currentPeriodStatus as CurrentPeriodStatus
  if (receipt.fileId !== file.id || receipt.billingMonth !== file.billing_month ||
      !PERIOD_RECONCILIATION_STATUSES.includes(status) || !CURRENT_PERIOD_STATUSES.includes(currentPeriodStatus)) {
    throw new Error('invoice_file_invalid_period_reconciliation')
  }
  return { status, currentPeriodStatus, retryingAfterFailure: status === 'pending' && receipt.reason === 'reconcile_failed',
    awaitingHandoff: status === 'pending' && receipt.reason === 'awaiting_verified_handoff' }
}

export async function loadInvoiceFile(companyId: string, fileId: string) {
  const { data, error } = await tenantSelect(companyId, 'invoice_export_files', 'id,billing_month,environment,provider,row_count,total_inc_vat,rows,rows_sha256,created_at,preparation_kind,handoff_phase,handoff_recipient')
    .eq('id', fileId)
    .maybeSingle()
  if (error) throw error
  return (data ?? null) as unknown as (InvoiceFileRecord & { rows: InvoiceFileRow[] }) | null
}

const CSV_COLUMNS: Array<[keyof InvoiceFileRow, string]> = [
  ['invoice_number', 'Fakturanummer'],
  ['customer_number', 'Kundnummer'],
  ['customer_name', 'Kundnamn'],
  ['customer_type', 'Kundtyp'],
  ['identity_number', 'Person-/organisationsnummer'],
  ['recipient', 'Fakturamottagare'],
  ['email', 'Faktura-e-post'],
  ['reference', 'Referens'],
  ['street', 'Gatuadress'],
  ['postal_code', 'Postnummer'],
  ['city', 'Ort'],
  ['country', 'Land'],
  ['billing_month', 'Fakturamånad'],
  ['period_start', 'Period från'],
  ['period_end', 'Period till'],
  ['price_area', 'Elområde'],
  ['kwh', 'Förbrukning kWh'],
  ['amount_ex_vat', 'Belopp exkl moms'],
  ['vat_amount', 'Moms'],
  ['amount_inc_vat', 'Belopp inkl moms'],
  ['currency', 'Valuta'],
  ['invoice_date', 'Fakturadatum'],
  ['due_date', 'Förfallodatum'],
  ['invoice_export_item_id', 'Gridex-ID'],
]

/** FK-10 N6: a number is written as a plain decimal, never in exponent form (1e-7). */
function plainNumber(value: number) {
  const raw = String(value)
  return /e/i.test(raw) && Number.isFinite(value)
    ? new Intl.NumberFormat('en-US', { useGrouping: false, maximumFractionDigits: 20 }).format(value)
    : raw
}

/** Row 4v: the deduction columns, only in files where an invoice carries a deduction (older files render unchanged). */
const CREDIT_COLUMNS: Array<[string, (row: InvoiceFileRow) => unknown]> = [
  ['Avdragna kreditnotor', row => row.credit_deducted_inc_vat ?? null],
  ['Kreditnotor', row => (row.credit_deductions ?? [])
    .map(note => `${note.creditNumber} (faktura ${note.originalInvoiceNumber}) ${note.amountIncVat}`).join(', ') || null],
  ['Att betala', row => row.amount_to_pay_inc_vat ?? null],
]

/** FK-10 N3: the seller columns, only in files that carry the seller (older files render unchanged). */
const SELLER_COLUMNS: Array<[string, (row: InvoiceFileRow) => unknown]> = [
  ['Säljare', row => row.seller?.name ?? null],
  ['Säljarens organisationsnummer', row => row.seller?.org_number ?? null],
  ['Säljarens momsregistreringsnummer', row => row.seller?.vat_number ?? null],
  ['Säljarens adress', row => row.seller?.address ?? null],
  ['F-skatt', row => row.seller?.f_tax ?? null],
]

/** FK-07: only in files with an invoice that carries the frozen texts (older files render unchanged). */
const LEGAL_COLUMNS: Array<[string, (row: InvoiceFileRow) => unknown]> = [
  ['Fakturainformation enligt lag', row => row.legal_information?.map(line => `${line.label}: ${line.text}`).join('\n') ?? null],
]

/** FK-10 N4: only in files with an invoice that carries a payment reference (older files render unchanged). */
const PAYMENT_COLUMNS: Array<[string, (row: InvoiceFileRow) => unknown]> = [
  ['Betalningsreferens', row => row.payment_reference ?? null],
]

/** N26: only in files with an invoice on estimated consumption (older files render unchanged). */
const ESTIMATE_COLUMNS: Array<[string, (row: InvoiceFileRow) => unknown]> = [
  ['Uppskattad förbrukning', row => row.electricity?.consumption_basis === 'estimated' ? 'Ja, preliminär faktura'
    : row.electricity?.consumption_basis === 'measured_with_estimate' ? 'Delvis, preliminär faktura' : 'Nej'],
]
const isEstimatedRow = (row: InvoiceFileRow) => row.electricity?.consumption_basis === 'estimated' || row.electricity?.consumption_basis === 'measured_with_estimate'

function csvCell(value: unknown) {
  if (value === null || value === undefined) return ''
  const raw = typeof value === 'number' ? plainNumber(value) : String(value)
  // Guard against spreadsheet formula injection from customer-entered text.
  const safe = /^[=+\-@\t\r]/.test(raw) && typeof value === 'string' ? `'${raw}` : raw
  return /[;"\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

function nordfinXmlDownload(file: { billing_month: string; id: string }, body: string) {
  return {
    fileName: `nordfin-fakturor-${file.billing_month}-${file.id.slice(0, 8)}.xml`,
    contentType: 'application/xml; charset=utf-8',
    body,
  }
}

export function renderInvoiceFile(
  file: { id: string; billing_month: string; rows: InvoiceFileRow[]; rows_sha256: string; created_at: string },
  format: InvoiceFileFormat,
  rendererVersion: InvoiceFileRendererVersion = LEGACY_ARTIFACT_RENDERER_VERSION,
  options: NordfinRenderOptions = {},
) {
  const base = `fakturor-${file.billing_month}-${file.id.slice(0, 8)}`
  if (format === 'nordfin_xml') {
    return nordfinXmlDownload(file, renderNordfinInvoiceXml(file.rows, options))
  }
  const neutral = rendererVersion === NEUTRAL_ARTIFACT_RENDERER_VERSION
  if (format === 'json') {
    return {
      fileName: `${base}.json`,
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({
        format: INVOICE_FILE_FORMAT_VERSION,
        ...(neutral ? { renderer_version: rendererVersion } : {}),
        file_id: file.id, billing_month: file.billing_month, created_at: file.created_at, rows_sha256: file.rows_sha256, invoices: file.rows,
      }, null, 2),
    }
  }
  const baseColumns: Array<[keyof InvoiceFileRow, string]> = neutral
    ? [...CSV_COLUMNS, ['invoice_reference', 'Fakturareferens']]
    : CSV_COLUMNS
  const columns: Array<[string, (row: InvoiceFileRow) => unknown]> = [
    ...baseColumns.map(([key, label]): [string, (row: InvoiceFileRow) => unknown] => [label, row => row[key]]),
    // QB21: Nordfin's review formats show the deduction too; files without one render unchanged.
    ...(file.rows.some(row => row.credit_deducted_inc_vat !== undefined) ? CREDIT_COLUMNS : []),
    ...(neutral && file.rows.some(row => row.seller) ? SELLER_COLUMNS : []),
    ...(file.rows.some(row => row.legal_information) ? LEGAL_COLUMNS : []),
    ...(file.rows.some(row => row.payment_reference) ? PAYMENT_COLUMNS : []),
    ...(file.rows.some(isEstimatedRow) ? ESTIMATE_COLUMNS : []),
  ]
  if (format === 'xlsx') {
    const headers = columns.map(([label]) => label)
    const rows = file.rows.map((row) => Object.fromEntries(columns.map(([label, read]) => [label, read(row)])))
    return {
      fileName: `${base}.xlsx`,
      contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      body: buildXlsxWorkbook(headers, rows),
    }
  }
  const lines = [
    columns.map(([label]) => csvCell(label)).join(';'),
    ...file.rows.map((row) => columns.map(([, read]) => csvCell(read(row))).join(';')),
  ]
  return {
    fileName: `${base}.csv`,
    contentType: 'text/csv; charset=utf-8',
    body: `﻿${lines.join('\r\n')}\r\n`,
  }
}

/** A Nordfin file defaults to Nordfin XML; csv/xlsx/json stay available for review. */
export function parseInvoiceFileFormat(value: string | null, provider: FileProvider = 'file_export'): InvoiceFileFormat {
  if (value === 'xlsx' || value === 'json' || value === 'csv' || value === 'nordfin_xml') return value
  return provider === 'nordfin' ? 'nordfin_xml' : 'csv'
}
