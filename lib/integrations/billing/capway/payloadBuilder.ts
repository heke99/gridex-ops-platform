import { consumptionBasis, consumptionLabel } from '@/lib/billing/partnerConsumption'
import { CapwayInvoiceReview, invoiceCodes, vatCode, productionRows } from './invoiceChecks'
import type { CapwayConnectionConfig, CapwayFinancingMode, CapwayInvoiceDebtRow, CapwayPutInvoice } from '@/lib/integrations/billing/capway/types'
import type { ProductionOffset } from '@/lib/production/invoiceOffset'
import { purchasableValue } from '@/lib/integrations/billing/capway/statusMapper'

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

function numberValue(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Number(value.replace(',', '.'))
    return Number.isFinite(parsed) ? parsed : 0
  }
  return 0
}

function isObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value))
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

function checkedTax(line: Record<string, unknown>) {
  const netOre = amountInOre(line.amount_ex_vat)
  if (line.vat_amount == null) throw new CapwayInvoiceReview('capway_vat_review')
  let vatOre: number
  try { vatOre = amountInOre(line.vat_amount) } catch { throw new CapwayInvoiceReview('capway_vat_review') }
  return { netOre, vatOre, code: vatCode(line.vat_rate, netOre, vatOre) }
}

export function checkCapwayBeforeDueDate(config: CapwayConnectionConfig, lines: Record<string, unknown>[], offset?: ProductionOffset) {
  for (const line of [...lines, ...productionRows(offset)]) {
    if (stringValue(line.description) || moneyValue(line.amount_ex_vat) !== 0 || moneyValue(line.vat_amount) !== 0) checkedTax(line)
  }
  invoiceCodes(config)
}

function invoiceLineDescription(line: Record<string, unknown>): string | null {
  const description = stringValue(line.description)
  if (!description) return null
  const metadata = isObject(line.metadata) ? line.metadata : {}
  const regulatedLabel = stringValue(metadata.invoice_price_label)
  const unit = (stringValue(line.unit) ?? '').toLowerCase()
  const unitPriceExVat = numberValue(line.unit_price_ex_vat)
  if (
    regulatedLabel &&
    ['Spotpris', 'Medelspotpris'].includes(regulatedLabel) &&
    unit === 'kwh' &&
    Number.isFinite(unitPriceExVat)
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
    if (amountInOre(row.rowPrincipalAmount) !== netOre || amountInOre(row.itemNetAmount) !== netOre) {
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

export function buildCapwayInvoicePayload(input: {
  config: CapwayConnectionConfig
  company: Record<string, unknown> | null
  customer: Record<string, unknown>
  pricingRun: Record<string, unknown>
  pricingLines: Record<string, unknown>[]
  underlay?: Record<string, unknown> | null
  financingMode?: CapwayFinancingMode
  invoiceDate?: string | null
  dueDate?: string | null
  paymentConditionDays?: number | null
  productionOffset?: ProductionOffset
}): CapwayPutInvoice {
  const offset = input.productionOffset
  if (offset && (!offset.frozenAt || offset.reversedAt || BigInt(offset.amountToPayOre) <= BigInt(0))) {
    throw new Error('Capway-export blockerad: fakturan har inget att betala eller ett avdrag som inte är godkänt.')
  }
  const production = productionRows(offset)
  const pricingLines: Record<string, unknown>[] = offset ? [...input.pricingLines, ...production] : input.pricingLines
  const financingMode = input.financingMode ?? input.config.defaultFinancingMode
  const invoiceDate = input.invoiceDate ?? new Date().toISOString()
  // Caller derives customer-type-specific terms before dueDate. Do not silently
  // re-clamp B2B terms to 20 days after that dueDate has already been calculated.
  const paymentConditionDays = Math.max(1, input.paymentConditionDays ?? 20)
  const dueDate = input.dueDate ?? new Date(Date.now() + paymentConditionDays * 86_400_000).toISOString()
  const name = customerName(input.customer)
  const { firstname, lastname } = splitName(name)
  const juridicalType = stringValue(input.customer.customer_type) === 'business' || stringValue(input.customer.org_number) ? 1 : 0
  const metadata = isObject(input.underlay?.payload) ? input.underlay?.payload as Record<string, unknown> : {}
  const basis = consumptionBasis(input.underlay ?? {})
  const basisText = basis === 'measured' ? '' : ' · ' + consumptionLabel(basis, metadata.reconciliation_role)
  const priceArea = stringValue(input.underlay?.price_area) ?? stringValue(metadata.price_area)
  if (!priceArea || !['SE1', 'SE2', 'SE3', 'SE4'].includes(priceArea)) {
    throw new Error('Capway-export blockerad: fakturan saknar giltigt elområde SE1–SE4.')
  }

  const describedLines = pricingLines.filter((line) => {
    if (stringValue(line.description)) return true
    if ([line.amount_ex_vat, line.vat_amount, line.amount_inc_vat].some((amount) => moneyValue(amount) !== 0)) {
      throw new Error('Capway-export blockerad: fakturarad med belopp saknar beskrivning.')
    }
    return false
  })
  const rowLines = describedLines
    .map((line, index) => {
      const { netOre, vatOre, code } = checkedTax(line)
      const amountExVat = netOre / 100
      return {
        rowReference: stringValue(line.id) ?? `ROW-${index + 1}`,
        itemReference: stringValue(line.line_type) ?? null,
        description: invoiceLineDescription(line),
        itemCount: numberValue(line.quantity) || 1,
        itemNetAmount: amountExVat,
        rowPrincipalAmount: amountExVat,
        includingVAT: false,
        vatAmount: vatOre / 100,
        vatCode: code,
        extraFields: [
          { name: 'gridex_line_type', value: [stringValue(line.line_type) ?? 'unknown'] },
          { name: 'gridex_unit', value: [stringValue(line.unit) ?? ''] },
        ],
      }
    })

  assertCapwayDebtRowsAreExVat({ rows: rowLines, pricingLines: describedLines })
  const codes = invoiceCodes(input.config)

  const totals = rowLines.reduce((sum, row) => ({
    principalOre: checkedOre(sum.principalOre + amountInOre(row.rowPrincipalAmount)),
    vatOre: checkedOre(sum.vatOre + amountInOre(row.vatAmount)),
  }), { principalOre: 0, vatOre: 0 })
  const subtotalOre = checkedOre(totals.principalOre + totals.vatOre)
  // Preserve the existing zero-total fallback to the sum of the rows.
  const productionOre = checkedOre(production.reduce((sum, line) => sum + amountInOre(line.amount_inc_vat), 0))
  const totalOre = offset ? checkedOre(amountInOre(input.pricingRun.total_inc_vat) + productionOre) : amountInOre(input.pricingRun.total_inc_vat) || subtotalOre
  if (offset && totalOre !== Number(offset.amountToPayOre)) throw new Error('Capway-export blockerad: summan stämmer inte med det kunden ska betala.')
  const principal = totals.principalOre / 100
  const vat = totals.vatOre / 100
  const rounding = checkedOre(totalOre - subtotalOre) / 100
  const externalReference = stringValue(input.pricingRun.id) ?? `GRIDEX-${Date.now()}`
  const customerNumber = stringValue(input.customer.customer_number)
  const customerRef = customerNumber ?? stringValue(input.customer.external_customer_id) ?? stringValue(input.customer.id)
  const address = stringValue(input.customer.full_address) ?? stringValue(input.customer.address_line_1) ?? stringValue(input.customer.street)

  return {
    creditorReference: stringValue(input.config.rawSettings?.creditor_reference) ?? stringValue(input.company?.org_number) ?? input.config.companyId,
    referenceNumber: customerRef,
    deliverySystemCode: 'Gridex',
    paymentReference: stringValue(input.pricingRun.provider_payment_reference) ?? null,
    service: codes.service,
    claimantName: stringValue(input.company?.name) ?? null,
    purchasable: purchasableValue(financingMode),
    invoiceDate,
    paymentCode: codes.payment,
    printCode: codes.print,
    formCode: codes.form,
    receiverReference: stringValue(input.customer.email),
    preferredChannel: codes.channel,
    externalReferenceCode: externalReference,
    paymentProductCode: codes.product,
    customer: {
      customerReference: customerRef,
      idNumber: stringValue(input.customer.personal_number) ?? stringValue(input.customer.org_number),
      juridicalType,
      customerRole: 1,
      firstname: juridicalType === 0 ? firstname : null,
      lastname: juridicalType === 0 ? lastname : name,
      street: address,
      city: stringValue(input.customer.city),
      zipCode: stringValue(input.customer.postal_code),
      fullAddress: address,
      countryCode: stringValue(input.customer.country) ?? 'SE',
      vatNumber: stringValue(input.customer.vat_number),
      cellularPhone: stringValue(input.customer.phone),
      email: stringValue(input.customer.email),
      languageCode: 'sv-SE',
      currencyCode: 'SEK',
      preferredchannel: codes.channel,
      invoiceChannel: codes.channel,
      extraFields: [
        { name: 'gridex_customer_id', value: [stringValue(input.customer.id) ?? ''] },
        { name: 'gridex_customer_number', value: [customerNumber ?? ''] },
      ],
    },
    debts: [
      {
        // Med avdrag kan beloppet före moms bli negativt fast kunden ska betala. Då avgör summan.
        debtPrincipalType: (offset ? totalOre : principal) < 0 ? 2 : 1,
        description: `Elhandel ${String(input.pricingRun.billing_period_start ?? '').slice(0, 7)} · Elområde: ${priceArea}${basisText}`,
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
        message: stringValue(input.config.rawSettings?.invoice_message) ?? `Elhandel. Elområde: ${priceArea}.`,
        receiverFullName: name,
        receiverStreet: address,
        receiverCity: stringValue(input.customer.city),
        receiverZipCode: stringValue(input.customer.postal_code),
        receiverCountryCode: stringValue(input.customer.country) ?? 'SE',
        debtRows: rowLines,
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
