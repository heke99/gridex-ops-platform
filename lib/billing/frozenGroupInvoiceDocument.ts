import { readFrozenInvoiceLegalInformation, type FrozenInvoiceLegalInformation } from './invoiceLegalInformation'

const canonicalFormat = 'gridex_customer_group_invoice_v1'
const decimal = /^-?\d+(?:\.\d+)?$/
const vatRate = /^(?:0(?:\.\d+)?|1(?:\.0+)?)$/
const date = /^\d{4}-\d{2}-\d{2}$/

function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && pattern.test(value)
}

export type FrozenInvoicePriceLine = {
  description: string
  quantity: string | null
  unit: string | null
  unitPriceExVat: string | null
  vatRate?: string
  exVat: string
  vat: string
  total: string
}

export type ConsolidatedInvoiceSite = {
  facilityReference: string
  sourceReference: string
  periodStart: string
  periodEnd: string
  priceArea: string
  quantityKwh: string
  amountExVat: string
  vatAmount: string
  amountIncVat: string
  pricing: FrozenInvoicePriceLine[]
}

export type InvoiceDocumentFields = {
  invoiceReference: string
  invoiceNumber: string
  issuedDate: string
  dueDate: string
  currency: string
  quantityKwh: string
  amountExVat: string
  vatAmount: string
  amountIncVat: string
}

export type FrozenGroupInvoiceDocument = InvoiceDocumentFields & { format: typeof canonicalFormat; sites: ConsolidatedInvoiceSite[]
  /** FK-07: frozen when the invoice was issued; absent on older invoices. */
  legalInformation?: FrozenInvoiceLegalInformation
  /** N31: what the customer states when paying, frozen at issue; absent when the partner makes it or no choice is saved. */
  paymentReference?: string }

export function isFrozenInvoicePriceLine(value: Partial<FrozenInvoicePriceLine> | null): value is FrozenInvoicePriceLine {
  return Boolean(value && typeof value.description === 'string' && value.description.trim() &&
    (value.unit === null || typeof value.unit === 'string') &&
    [value.quantity, value.unitPriceExVat].every(amount => amount === null || matches(amount, decimal)) &&
    (value.vatRate === undefined || matches(value.vatRate, vatRate)) &&
    [value.exVat, value.vat, value.total].every(amount => matches(amount, decimal)))
}

function isSite(site: Partial<ConsolidatedInvoiceSite> | null): site is ConsolidatedInvoiceSite {
  return Boolean(site && typeof site.facilityReference === 'string' && site.facilityReference.trim() &&
    matches(site.sourceReference, /^invoice_source_[A-Za-z0-9_-]{32}$/) &&
    matches(site.periodStart, date) && matches(site.periodEnd, date) && site.periodStart < site.periodEnd &&
    matches(site.priceArea, /^SE[1-4]$/) &&
    [site.quantityKwh, site.amountExVat, site.vatAmount, site.amountIncVat].every(amount => matches(amount, decimal)) &&
    Array.isArray(site.pricing) && site.pricing.length > 0 && site.pricing.every(isFrozenInvoicePriceLine))
}

function hasReadableLegalInformation(value: unknown): boolean {
  try {
    return value === undefined || readFrozenInvoiceLegalInformation(value) !== null
  } catch {
    return false
  }
}

function isDocument(value: Partial<FrozenGroupInvoiceDocument> | null): value is FrozenGroupInvoiceDocument {
  return Boolean(value && value.format === canonicalFormat &&
    typeof value.invoiceReference === 'string' && value.invoiceReference.trim() &&
    typeof value.invoiceNumber === 'string' && value.invoiceNumber.trim() &&
    matches(value.issuedDate, date) && matches(value.dueDate, date) && matches(value.currency, /^[A-Z]{3}$/) &&
    [value.quantityKwh, value.amountExVat, value.vatAmount, value.amountIncVat].every(amount => matches(amount, decimal)) &&
    Array.isArray(value.sites) && value.sites.length >= 2 && value.sites.every(isSite) && hasReadableLegalInformation(value.legalInformation) &&
    (value.paymentReference === undefined || typeof value.paymentReference === 'string' && value.paymentReference.trim() !== '') &&
    new Set(value.sites.map(site => site.sourceReference)).size === value.sites.length)
}

export function decodeFrozenGroupInvoiceDocument(value: unknown): FrozenGroupInvoiceDocument | null {
  return isDocument(value as Partial<FrozenGroupInvoiceDocument> | null) ? value as FrozenGroupInvoiceDocument : null
}
