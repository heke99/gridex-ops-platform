import { priceNumber } from '@/lib/pricing/priceNumber'
import type { CapwayConnectionConfig, CapwayFinancingMode, CapwayInvoiceDebtRow, CapwayPutInvoice } from '@/lib/integrations/billing/capway/types'
import { describedInvoiceRows } from '@/lib/billing/consumerPriceDisplay'
import { isConsumerInvoiceCustomer } from '@/lib/billing/invoicePaymentPeriod'
import { invoiceLegalInformationText, type FrozenInvoiceLegalInformation } from '@/lib/billing/invoiceLegalInformation'
import { purchasableValue } from '@/lib/integrations/billing/capway/statusMapper'
import type { CapwayInvoiceDelivery } from '@/lib/integrations/billing/capway/delivery'
import type { CapwayCreditDeduction } from '@/lib/integrations/billing/capway/creditDeductions'
import type { CapwaySeller } from '@/lib/integrations/billing/capway/seller'

function moneyValue(value: unknown): number {
  if (value === null || value === undefined) return 0
  const amount = typeof value === 'string' && value.trim() ? Number(value.replace(',', '.')) : value
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    throw new Error('Capway-export blockerad: ogiltigt fakturabelopp.')
  }
  return amount
}

function checkedOre(ore: number): number {
  if (!Number.isSafeInteger(ore)) {
    throw new Error('Capway-export blockerad: fakturabeloppet kan inte uttryckas säkert i öre.')
  }
  return ore
}

function amountInOre(value: unknown): number {
  return checkedOre(Math.round(moneyValue(value) * 100))
}

function stringValue(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
}

// FK-14: a person's first and last name come from the customer's own fields. Splitting the full name
// on its last word is kept only for customers that have neither field.
function personName(customer: Record<string, unknown>, name: string | null): { firstname: string | null; lastname: string | null } {
  const firstname = stringValue(customer.first_name)
  const lastname = stringValue(customer.last_name)
  if (firstname || lastname) return { firstname, lastname }
  return splitName(name)
}

function splitName(name: string | null): { firstname: string | null; lastname: string | null } {
  if (!name) return { firstname: null, lastname: null }
  const parts = name.trim().split(/\s+/)
  if (parts.length === 1) return { firstname: parts[0], lastname: null }
  return { firstname: parts.slice(0, -1).join(' '), lastname: parts.at(-1) ?? null }
}

function customerName(customer: Record<string, unknown>): string | null {
  const personalName = [stringValue(customer.first_name), stringValue(customer.last_name)].filter(Boolean).join(' ')
  return stringValue(customer.company_name) ?? (personalName || null) ?? stringValue(customer.name) ?? stringValue(customer.full_name)
}

// FK-14: only the Swedish rates map to a code. SE0 is sent only for a 0 % row without VAT; any other
// rate stops the export instead of being sent as VAT-free.
function vatCodeForRate(rate: number | null, vatOre: number, description: string): string {
  if (rate === null) throw new Error(`Capway-export blockerad: ${description} saknar momssats.`)
  const normalizedRate = rate > 1 ? rate / 100 : rate
  const percent = normalizedRate * 100
  if (Math.abs(percent - 25) < 1e-9) return 'SE25'
  if (Math.abs(percent - 12) < 1e-9) return 'SE12'
  if (Math.abs(percent - 6) < 1e-9) return 'SE6'
  if (percent === 0 && vatOre === 0) return 'SE0'
  throw new Error(`Capway-export blockerad: ${description} har en momssats som inte kan skickas.`)
}

// FK-14, owner decision B1a: itemCount is the quantity (kWh for energy) and itemNetAmount the price per
// unit ex. VAT. The row amount stays in rowPrincipalAmount. The stored unit price is used when quantity
// times unit price is the row amount to the öre; otherwise the price is the row amount per unit, so Capway's
// count times price always reproduces the row. Rows without a positive quantity are one item at the row amount.
function itemCountAndPrice(line: Record<string, unknown>, netOre: number): { itemCount: number; itemNetAmount: number } {
  const quantity = priceNumber(line.quantity)
  if (quantity === null || !(quantity > 0)) return { itemCount: 1, itemNetAmount: netOre / 100 }
  const stored = priceNumber(line.unit_price_ex_vat ?? line.unit_price)
  if (stored !== null && Math.round(quantity * stored * 100) === netOre) return { itemCount: quantity, itemNetAmount: stored }
  return { itemCount: quantity, itemNetAmount: Math.round((netOre / 100 / quantity) * 1e6) / 1e6 }
}

const MAX_ROUNDING_ORE = 50

function invoiceLineDescription(line: Record<string, unknown>): string | null {
  const description = stringValue(line.description)
  if (!description) return null
  const metadata = isObject(line.metadata) ? line.metadata : {}
  const regulatedLabel = stringValue(metadata.invoice_price_label)
  const unit = (stringValue(line.unit) ?? '').toLowerCase()
  const unitPriceExVat = priceNumber(line.unit_price_ex_vat)
  if (
    regulatedLabel &&
    ['Spotpris', 'Medelspotpris'].includes(regulatedLabel) &&
    unit === 'kwh' &&
    unitPriceExVat !== null
  ) {
    const orePerKwh = Math.round(unitPriceExVat * 100 * 1000) / 1000
    return `${description} · ${orePerKwh.toLocaleString('sv-SE')} öre/kWh exkl. moms`
  }
  return description
}

function assertCapwayDebtRowsAreExVat(input: {
  rows: CapwayInvoiceDebtRow[]
  pricingLines: Record<string, unknown>[]
}) {
  input.rows.forEach((row, index) => {
    const line = input.pricingLines[index]
    const description = stringValue(row.description) ?? `rad ${index + 1}`
    const netOre = amountInOre(line.amount_ex_vat)
    const vatOre = amountInOre(line.vat_amount)
    if (!row.vatCode) throw new Error(`Capway-export blockerad: debtRow ${description} saknar vatCode.`)
    if (row.includingVAT !== false) throw new Error(`Capway-export blockerad: debtRow ${description} måste skickas exkl. moms.`)
    if (amountInOre(row.rowPrincipalAmount) !== netOre ||
        Math.abs(Number(row.itemCount) * Number(row.itemNetAmount) * 100 - netOre) >= 0.5 + Math.abs(Number(row.itemCount)) * 5e-5) {
      throw new Error(`Capway-export blockerad: debtRow ${description} matchar inte amount_ex_vat.`)
    }
    if (amountInOre(row.vatAmount) !== vatOre) {
      throw new Error(`Capway-export blockerad: debtRow ${description} matchar inte vat_amount.`)
    }
    // The locked pricing rows can allocate one öre of VAT. Compare the exact
    // identity, and keep older projections that omit the gross amount.
    if (line.amount_inc_vat != null && amountInOre(line.amount_inc_vat) !== checkedOre(netOre + vatOre)) {
      throw new Error(`Capway-export blockerad: fakturarad ${description} matchar inte belopp exkl. moms plus moms.`)
    }
  })
}

// FK-11 (B1b): the seller details Capway prints. Field names need Capway's confirmation of its print template.
function sellerExtraFields(seller: CapwaySeller) {
  return [
    { name: 'seller_legal_name', value: [seller.legalName] },
    { name: 'seller_org_number', value: [seller.orgNumber] },
    { name: 'seller_vat_number', value: [seller.vatNumber] },
    { name: 'seller_address', value: [`${seller.street}, ${seller.postalCode} ${seller.city}`, seller.country] },
    ...(seller.fTaxStatement ? [{ name: 'seller_f_tax', value: [seller.fTaxStatement] }] : []),
  ]
}

/**
 * FK-02 / QB21: the Capway request shape of deducted credit notes, on the direct and the sale (purchase) path
 * alike: one debt row per credit note and VAT rate (negative, except a credited compensation), ex. VAT, in the same debt as the invoice's own
 * rows, so the debt's originalPrincipal + originalVat is the amount to pay. The reservations (v3 and
 * gridex_reserve_purchase_capway_invoice_v1) check exactly rowReference, itemNetAmount, rowPrincipalAmount,
 * vatAmount and includingVAT of the rows whose rowReference starts with KR-; everything else here (texts,
 * itemReference, extra fields) can be adjusted to what Capway asks for without a database change.
 */
export function capwayCreditDebtRows(deductions: CapwayCreditDeduction[]): CapwayInvoiceDebtRow[] {
  return deductions.flatMap(note => note.rows.map(row => {
    const amountExVat = amountInOre(row.amountExVat) / 100
    return {
      rowReference: row.rowReference,
      itemReference: 'credit_note',
      description: `Avdrag kreditnota ${note.creditNumber} för faktura ${note.originalInvoiceNumber}`,
      itemCount: 1,
      itemNetAmount: amountExVat,
      rowPrincipalAmount: amountExVat,
      includingVAT: false,
      vatAmount: amountInOre(row.vatAmount) / 100,
      vatCode: vatCodeForRate(row.vatRate, amountInOre(row.vatAmount), `kreditnota ${note.creditNumber}`),
      extraFields: [
        { name: 'gridex_line_type', value: ['credit_note'] },
        { name: 'gridex_credit_note_id', value: [note.creditNoteId] },
      ],
    }
  }))
}

export function buildCapwayInvoicePayload(input: {
  config: CapwayConnectionConfig
  /** FK-11: the validated issuing legal entity (capwaySeller); the company UUID is never a reference. */
  seller: CapwaySeller
  customer: Record<string, unknown>
  pricingRun: Record<string, unknown>
  pricingLines: Record<string, unknown>[]
  underlay?: Record<string, unknown> | null
  financingMode?: CapwayFinancingMode
  invoiceDate?: string | null
  dueDate?: string | null
  paymentConditionDays?: number | null
  /** FK-01: the frozen, validated delivery (capwayInvoiceDelivery); never read from live customer columns. */
  delivery: CapwayInvoiceDelivery
  /** FK-02: credit notes deducted on this invoice, as listed by gridex_capway_credit_deductions_v2 (partial rows included). */
  creditDeductions?: CapwayCreditDeduction[]
  /**
   * FK-07: the frozen, legally required texts, sent in the documented field debts[].message after the company's own
   * message. Whether Capway prints the whole message needs Capway's confirmation of its print template.
   */
  legalInformation?: FrozenInvoiceLegalInformation | null
}): CapwayPutInvoice {
  const financingMode = input.financingMode ?? input.config.defaultFinancingMode
  const invoiceDate = input.invoiceDate ?? new Date().toISOString()
  // Caller derives customer-type-specific terms before dueDate. Do not silently
  // re-clamp B2B terms to 20 days after that dueDate has already been calculated.
  const paymentConditionDays = Math.max(1, input.paymentConditionDays ?? 20)
  const dueDate = input.dueDate ?? new Date(Date.now() + paymentConditionDays * 86_400_000).toISOString()
  const name = customerName(input.customer)
  const { firstname, lastname } = personName(input.customer, name)
  // FK-14: associations (föreningar) are legal persons, as are businesses and anyone with an organisation number.
  const customerType = stringValue(input.customer.customer_type)
  const juridicalType = customerType === 'business' || customerType === 'association' || stringValue(input.customer.org_number) ? 1 : 0
  const metadata = isObject(input.underlay?.payload) ? input.underlay?.payload as Record<string, unknown> : {}
  const priceArea = stringValue(input.underlay?.price_area) ?? stringValue(metadata.price_area)
  if (!priceArea || !['SE1', 'SE2', 'SE3', 'SE4'].includes(priceArea)) {
    throw new Error('Capway-export blockerad: fakturan saknar giltigt elområde SE1–SE4.')
  }

  const describedLines = describedInvoiceRows(input.pricingLines, isConsumerInvoiceCustomer(input.customer)).filter((line) => {
    if (stringValue(line.description)) return true
    if ([line.amount_ex_vat, line.vat_amount, line.amount_inc_vat].some((amount) => moneyValue(amount) !== 0)) {
      throw new Error('Capway-export blockerad: fakturarad med belopp saknar beskrivning.')
    }
    return false
  })
  const rowLines = describedLines
    .map((line, index) => {
      if ([line.amount_ex_vat, line.vat_amount].some(value => value === null || value === undefined || (typeof value === 'string' && !value.trim()))) {
        throw new Error(`Capway-export blockerad: fakturarad ${stringValue(line.description) ?? index + 1} saknar belopp eller moms.`)
      }
      const netOre = amountInOre(line.amount_ex_vat)
      const amountExVat = netOre / 100
      const vatOre = amountInOre(line.vat_amount)
      const vatAmount = vatOre / 100
      const vatRate = priceNumber(line.vat_rate)
      const description = invoiceLineDescription(line)
      return {
        rowReference: stringValue(line.id) ?? `ROW-${index + 1}`,
        itemReference: stringValue(line.line_type) ?? null,
        description,
        ...itemCountAndPrice(line, netOre),
        rowPrincipalAmount: amountExVat,
        includingVAT: false,
        vatAmount,
        vatCode: vatCodeForRate(vatRate, vatOre, `fakturarad ${description ?? index + 1}`),
        extraFields: [
          { name: 'gridex_line_type', value: [stringValue(line.line_type) ?? 'unknown'] },
          { name: 'gridex_unit', value: [stringValue(line.unit) ?? ''] },
        ],
      }
    })

  assertCapwayDebtRowsAreExVat({ rows: rowLines, pricingLines: describedLines })

  const creditRows = capwayCreditDebtRows(input.creditDeductions ?? [])
  const creditOre = creditRows.reduce((sum, row) => checkedOre(sum + amountInOre(row.rowPrincipalAmount) + amountInOre(row.vatAmount)), 0)

  const invoiceTotals = rowLines.reduce((sum, row) => ({
    principalOre: checkedOre(sum.principalOre + amountInOre(row.rowPrincipalAmount)),
    vatOre: checkedOre(sum.vatOre + amountInOre(row.vatAmount)),
  }), { principalOre: 0, vatOre: 0 })
  const invoiceSubtotalOre = checkedOre(invoiceTotals.principalOre + invoiceTotals.vatOre)
  // Preserve the existing zero-total fallback to the sum of the rows.
  const invoiceTotalOre = amountInOre(input.pricingRun.total_inc_vat) || invoiceSubtotalOre
  // FK-14: the rounding is only the öre adjustment to the invoice total, never a hidden difference.
  const roundingOre = checkedOre(invoiceTotalOre - invoiceSubtotalOre)
  if (Math.abs(roundingOre) > MAX_ROUNDING_ORE) {
    throw new Error('Capway-export blockerad: fakturans totalbelopp skiljer sig från radernas summa med mer än 50 öre.')
  }
  const rounding = roundingOre / 100
  const totals = creditRows.reduce((sum, row) => ({
    principalOre: checkedOre(sum.principalOre + amountInOre(row.rowPrincipalAmount)),
    vatOre: checkedOre(sum.vatOre + amountInOre(row.vatAmount)),
  }), invoiceTotals)
  // QB6-5: the deduction may bring the amount to pay to exactly 0 kr (the invoice is still sent, as a
  // notice); it can never go below 0, since the database splits the last credit row and carries the rest.
  const toPayOre = checkedOre(invoiceTotalOre + creditOre)
  if (creditRows.length > 0 && toPayOre < 0) {
    throw new Error('Capway-export blockerad: kreditnotornas avdrag är större än fakturans belopp.')
  }
  const principal = totals.principalOre / 100
  const vat = totals.vatOre / 100
  const externalReference = stringValue(input.pricingRun.id) ?? `GRIDEX-${Date.now()}`
  const customerNumber = stringValue(input.customer.customer_number)
  const customerRef = customerNumber ?? stringValue(input.customer.external_customer_id) ?? stringValue(input.customer.id)
  const delivery = input.delivery
  const fullAddress = delivery.street && delivery.postalCode && delivery.city
    ? `${delivery.street}, ${delivery.postalCode} ${delivery.city}`
    : null

  return {
    creditorReference: input.seller.creditorReference,
    referenceNumber: customerRef,
    deliverySystemCode: 'Gridex',
    paymentReference: stringValue(input.pricingRun.provider_payment_reference) ?? null,
    service: input.config.defaultService,
    claimantName: input.seller.legalName,
    purchasable: purchasableValue(financingMode),
    invoiceDate,
    paymentCode: input.config.defaultPaymentCode ?? null,
    printCode: input.config.defaultPrintCode ?? null,
    formCode: input.config.defaultFormCode ?? null,
    receiverReference: delivery.reference,
    preferredChannel: delivery.channelCode,
    externalReferenceCode: externalReference,
    paymentProductCode: input.config.defaultPaymentProductCode ?? 'INVOICE',
    customer: {
      customerReference: customerRef,
      idNumber: stringValue(input.customer.personal_number) ?? stringValue(input.customer.org_number),
      juridicalType,
      customerRole: 1,
      firstname: juridicalType === 0 ? firstname : null,
      lastname: juridicalType === 0 ? lastname : name,
      street: delivery.street,
      city: delivery.city,
      zipCode: delivery.postalCode,
      fullAddress,
      countryCode: delivery.country ?? 'SE',
      vatNumber: stringValue(input.customer.vat_number),
      cellularPhone: stringValue(input.customer.phone),
      email: delivery.email,
      languageCode: 'sv-SE',
      currencyCode: 'SEK',
      preferredchannel: delivery.channelCode,
      invoiceChannel: delivery.channelCode,
      extraFields: [
        { name: 'gridex_customer_id', value: [stringValue(input.customer.id) ?? ''] },
        { name: 'gridex_customer_number', value: [customerNumber ?? ''] },
      ],
    },
    debts: [
      {
        // With deducted credit notes the debt is a claim of the amount to pay (>= 0), even when a 0 % credit
        // row leaves the principal below zero and the VAT above it.
        debtPrincipalType: (creditRows.length > 0 ? toPayOre < 0 : principal < 0) ? 2 : 1,
        description: `Elhandel ${String(input.pricingRun.billing_period_start ?? '').slice(0, 7)} · Elområde: ${priceArea}`,
        originalReferenceNumber: externalReference,
        ledgerReference: externalReference,
        originalPrincipal: principal,
        remainingPrincipal: principal,
        originalVat: vat,
        remainingVat: vat,
        rounding,
        currencyCode: 'SEK',
        invoiceDate,
        dueDate,
        paymentCondition: paymentConditionDays,
        message: [stringValue(input.config.rawSettings?.invoice_message) ?? `Elhandel. Elområde: ${priceArea}.`,
          ...(input.legalInformation ? [invoiceLegalInformationText(input.legalInformation)] : [])].join('\n'),
        receiverFullName: delivery.recipient ?? name,
        receiverStreet: delivery.street,
        receiverCity: delivery.city,
        receiverZipCode: delivery.postalCode,
        receiverCountryCode: delivery.country ?? 'SE',
        debtRows: [...rowLines, ...creditRows],
        extraFields: [
          { name: 'gridex_billing_underlay_id', value: [stringValue(input.pricingRun.billing_underlay_id) ?? ''] },
          { name: 'gridex_price_area', value: [priceArea] },
          { name: 'Elområde', value: [priceArea] },
        ],
      },
    ],
    extraFields: [
      { name: 'gridex_pricing_run_id', unique: true, value: [externalReference] },
      { name: 'gridex_company_id', value: [input.config.companyId] },
      { name: 'gridex_customer_number', value: [customerNumber ?? ''] },
      { name: 'gridex_financing_mode', value: [financingMode] },
      { name: 'Elområde', value: [priceArea] },
      ...sellerExtraFields(input.seller),
    ],
    note: [
      {
        noteText: `Gridex export ${externalReference}. Elområde: ${priceArea}. Finansieringsläge: ${financingMode}.`,
        systemCode: 'Gridex',
        important: false,
      },
    ],
  }
}
