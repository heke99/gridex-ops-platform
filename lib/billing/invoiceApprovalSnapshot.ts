import { createHash } from 'node:crypto'
import { readFrozenInvoiceLegalInformation, type FrozenInvoiceLegalInformation } from '@/lib/billing/invoiceLegalInformation'

/**
 * OPS-1711-71, OPS-1811B-05, DELIVERY01.05: the approval freezes every fact the
 * invoice file or the provider export later reads about the customer, invoice
 * recipient, facility, contract and payment terms. The approval command stores
 * this snapshot and its sha256 on both approval copies after the database has
 * compared every section with the locked current rows. File creation and API
 * export read only the snapshot.
 *
 * Approvals stored before this snapshot existed carry no `invoice_snapshot`.
 * They are read as older approvals: exactly what they saved (the v1 customer
 * identity and the prepared distribution row) is used, and the remaining fields
 * are read as before. Nothing is backfilled.
 */
type Row = Record<string, unknown>

/**
 * Legacy payment term of an invoice file. Used only for invoices prepared before the company's own
 * terms were frozen at preparation (their calculation snapshot carries no `payment_terms`).
 */
export const INVOICE_FILE_DEFAULT_PAYMENT_DAYS = 20

export const INVOICE_APPROVAL_SNAPSHOT_SCHEMA = 'gridex_invoice_approval_snapshot_v1'

/** Exact column lists. The approval SQL compares the same lists with the locked rows. */
export const INVOICE_SNAPSHOT_COLUMNS = {
  customer: ['id', 'customer_number', 'external_customer_id', 'customer_type', 'name', 'full_name', 'company_name',
    'first_name', 'last_name', 'org_number', 'personal_number', 'vat_number', 'email', 'phone', 'invoice_channel',
    'street', 'address_line_1', 'full_address', 'postal_code', 'city', 'country',
    // FK-01 (20261222281000): the customer billing profile delivery is actually read from.
    'billing_street', 'billing_postal_code', 'billing_city', 'billing_country', 'invoice_email'],
  site: ['id', 'facility_id', 'street', 'postal_code', 'city', 'country', 'grid_area_code', 'annual_consumption_kwh'],
  metering_point: ['id', 'metering_point_id', 'ediel_metering_point_id', 'site_facility_id', 'grid_area_code',
    'grid_owner_name', 'estimated_annual_consumption_kwh'],
  contract: ['id', 'contract_name', 'contract_number', 'contract_type', 'actual_start_date', 'actual_start_at',
    'confirmed_start_date', 'confirmed_start_at', 'starts_at', 'expected_start_at', 'ends_at', 'binding_months',
    // QB25 (20261222863000): the notice period in days.
    'notice_months', 'notice_days', 'auto_renew_enabled', 'fixed_price_ore_per_kwh', 'spot_markup_ore_per_kwh', 'markup_ore_per_kwh',
    'monthly_fee_sek',
    // FK-01 (20261222281000): the contract's own recipient, e-mail, reference and billing address.
    'invoice_recipient', 'invoice_email', 'invoice_reference', 'billing_street', 'billing_postal_code', 'billing_city',
    'billing_country', 'billing_address_same_as_site'],
  distribution: ['id', 'invoice_recipient', 'invoice_email', 'invoice_reference', 'invoice_address_snapshot'],
} as const

/**
 * `company_settings`: the company's own payment terms, frozen into the invoice's calculation snapshot at
 * preparation. `file_default`/`provider_config` remain only for invoices prepared before that freeze.
 */
export type InvoicePaymentTerms = { payment_days: number | null; basis: 'company_settings' | 'file_default' | 'provider_config' }

/** Marker written by preparation next to the frozen days in the calculation snapshot. */
export const FROZEN_PAYMENT_TERMS_SOURCE = 'company_billing_settings'

/** Highest accepted frozen term (the settings writer allows 0–90; the approval accepts at most 365). */
const MAX_PAYMENT_DAYS = 365

function validDays(value: unknown, min: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= MAX_PAYMENT_DAYS
}

/**
 * The payment terms frozen into an invoice's calculation snapshot at preparation, `null` for an invoice
 * prepared before the freeze existed (legacy), or an error when a frozen section is present but malformed.
 */
export function frozenInvoicePaymentDays(calculationSnapshot: unknown): number | null {
  if (!isRow(calculationSnapshot) || !Object.hasOwn(calculationSnapshot, 'payment_terms')) return null
  const terms = calculationSnapshot.payment_terms
  if (!isRow(terms) || terms.source !== FROZEN_PAYMENT_TERMS_SOURCE || !validDays(terms.due_days, 0)) {
    throw new InvoiceApprovalSnapshotChangedError()
  }
  return terms.due_days
}

export type InvoiceApprovalSnapshot = {
  schema: typeof INVOICE_APPROVAL_SNAPSHOT_SCHEMA
  customer: Row
  site: Row | null
  metering_point: Row | null
  contract: Row | null
  distribution: Row | null
  payment_terms: InvoicePaymentTerms
  /** FK-07 (20261222890100): the legally required texts. Absent on older approvals, which are rendered as before. */
  legal_information?: FrozenInvoiceLegalInformation
}

export class InvoiceApprovalSnapshotChangedError extends Error {
  readonly code = 'invoice_file_selection_changed'
  constructor() {
    super('Det godkända fakturaunderlaget kan inte verifieras. Granska och godkänn fakturan igen.')
    this.name = 'InvoiceApprovalSnapshotChangedError'
  }
}

function isRow(value: unknown): value is Row {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** Same canonical JSON as the approval review hash. */
export function stableSnapshotJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableSnapshotJson).join(',')}]`
  if (isRow(value)) {
    return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stableSnapshotJson(item)}`).join(',')}}`
  }
  return JSON.stringify(value) ?? 'null'
}

export function invoiceApprovalSnapshotSha256(snapshot: InvoiceApprovalSnapshot): string {
  return createHash('sha256').update(stableSnapshotJson(snapshot)).digest('hex')
}

/** Copy only listed columns that the row actually has, as the database row would. */
function pick(row: Row | null | undefined, columns: readonly string[]): Row | null {
  if (!isRow(row)) return null
  return Object.fromEntries(columns.filter(column => Object.hasOwn(row, column)).map(column => [column, row[column] ?? null]))
}

export function buildInvoiceApprovalSnapshot(input: {
  customer: Row
  site: Row | null
  meteringPoint: Row | null
  contract: Row | null
  distribution: Row | null
  paymentTerms: InvoicePaymentTerms
  legalInformation?: FrozenInvoiceLegalInformation | null
}): InvoiceApprovalSnapshot {
  const customer = pick(input.customer, INVOICE_SNAPSHOT_COLUMNS.customer)
  if (!customer || typeof customer.id !== 'string') throw new Error('Kunduppgifter saknas för fakturans godkännande.')
  return {
    schema: INVOICE_APPROVAL_SNAPSHOT_SCHEMA,
    customer,
    site: pick(input.site, INVOICE_SNAPSHOT_COLUMNS.site),
    metering_point: pick(input.meteringPoint, INVOICE_SNAPSHOT_COLUMNS.metering_point),
    contract: pick(input.contract, INVOICE_SNAPSHOT_COLUMNS.contract),
    distribution: pick(input.distribution, INVOICE_SNAPSHOT_COLUMNS.distribution),
    payment_terms: input.paymentTerms,
    ...(input.legalInformation ? { legal_information: input.legalInformation } : {}),
  }
}

function approvalOf(metadata: unknown): Row {
  return isRow(metadata) && isRow(metadata.approval) ? metadata.approval : {}
}

/**
 * The frozen snapshot of an approved invoice, or null for an older approval
 * that never stored one. Both approval copies must carry the identical snapshot
 * and its hash must reproduce; otherwise the approval is not trusted.
 */
export function readApprovedInvoiceSnapshot(item: Row, invoice: Row): InvoiceApprovalSnapshot | null {
  const itemApproval = approvalOf(item.metadata)
  const mirrorApproval = approvalOf(invoice.metadata)
  const present = [itemApproval, mirrorApproval].map(approval =>
    Object.hasOwn(approval, 'invoice_snapshot') || Object.hasOwn(approval, 'invoice_snapshot_sha256'))
  if (!present[0] && !present[1]) return null
  const snapshot = itemApproval.invoice_snapshot
  const hash = itemApproval.invoice_snapshot_sha256
  if (!present[0] || !present[1] || !isRow(snapshot) || typeof hash !== 'string' || !/^[0-9a-f]{64}$/.test(hash)
      || hash !== mirrorApproval.invoice_snapshot_sha256
      || stableSnapshotJson(snapshot) !== stableSnapshotJson(mirrorApproval.invoice_snapshot)
      || snapshot.schema !== INVOICE_APPROVAL_SNAPSHOT_SCHEMA || !isRow(snapshot.customer)
      || snapshot.customer.id !== item.customer_id || snapshot.customer.id !== invoice.customer_id
      || !isRow(snapshot.payment_terms)
      || createHash('sha256').update(stableSnapshotJson(snapshot)).digest('hex') !== hash) {
    throw new InvoiceApprovalSnapshotChangedError()
  }
  for (const section of ['site', 'metering_point', 'contract', 'distribution'] as const) {
    if (snapshot[section] !== null && !isRow(snapshot[section])) throw new InvoiceApprovalSnapshotChangedError()
  }
  try { readFrozenInvoiceLegalInformation(snapshot.legal_information) } catch { throw new InvoiceApprovalSnapshotChangedError() }
  return snapshot as InvoiceApprovalSnapshot
}

export function snapshotPaymentDays(snapshot: InvoiceApprovalSnapshot | null): number | null {
  const days = snapshot?.payment_terms.payment_days
  // The company's own frozen terms may be 0 days (due on the invoice date); the legacy file term is at least 1.
  return validDays(days, snapshot?.payment_terms.basis === 'company_settings' ? 0 : 1) ? days : null
}
