import { priceNumber } from '@/lib/pricing/priceNumber'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { buildLinesPdfBuffer, customerContractTypeLabel, wrapPdfLines, type PdfLine } from '@/lib/customer-contracts/agreementPdf'
import type { FrozenGroupInvoiceDocument } from '@/lib/billing/frozenGroupInvoiceDocument'
import { stableSnapshotJson } from '@/lib/billing/invoiceApprovalSnapshot'
import { contractWithPeriodPrice } from '@/lib/billing/renewedContractTerms'
import { consumerPriceLines, describedWithTerm, orePerKwh } from '@/lib/billing/consumerPriceDisplay'
import { ESTIMATED_INVOICE_NOTICE, ESTIMATED_INVOICE_TITLE, hasEstimatedConsumption } from '@/lib/billing/estimatedConsumptionText'
import { isConsumerInvoiceCustomer } from '@/lib/billing/invoicePaymentPeriod'
import { readFrozenInvoiceLegalInformation } from '@/lib/billing/invoiceLegalInformation'
import { readFrozenInvoiceDelivery } from '@/lib/billing/invoiceDistribution'
import { tenantDb } from '@/lib/supabase/tenantDb'

/**
 * FK-06 (fakturakedjan, owner decision B8 2026-12-19): Gridex's own PDF copy of an issued invoice until the
 * copy can be fetched from Capway. The copy is built only from what was frozen when the invoice was issued:
 * the invoice's stored totals, number, dates and reference, its stored lines (customer_invoice_lines, FK-03)
 * or the frozen consolidated document, the approval snapshot for buyer, facility and contract, and the credit
 * notes deducted on it (QB6-4). Nothing is priced or recalculated. Totals are only checked: when the stored
 * lines do not add up to the stored totals exactly, no copy is made.
 *
 * Owner decisions 2026-12-19: the invoice always shows its full amount; a credit note issued against it is not
 * shown here, only on the later invoice where it is deducted (with the amount to pay). Electricity invoices
 * carry no invoice fee; the copy shows only the lines that were issued.
 *
 * The seller's legal details are the issuing company's current registration (legal name, organisation and VAT
 * number, address, F-tax), as the Capway export reads them. The finished copy is saved the first time it is made
 * (savedInvoiceCopy.ts), so a later change of them does not change it.
 */

type Row = Record<string, unknown>

export class InvoiceCopyUnavailableError extends Error {
  readonly code = 'invoice_copy_unavailable'
  constructor(readonly reason: string) {
    super('Fakturakopian kan inte skapas från fakturans sparade uppgifter.')
    this.name = 'InvoiceCopyUnavailableError'
  }
}

function unavailable(reason: string): never {
  throw new InvoiceCopyUnavailableError(reason)
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.replace(/[\r\n\t]+/g, ' ').trim() : null
}

function isRow(value: unknown): value is Row {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/** Exact öre from a stored amount (numeric or its text); null when not a finite amount with at most 2 decimals. */
export function ore(value: unknown): number | null {
  const raw = typeof value === 'number' ? (Number.isFinite(value) ? value.toFixed(10) : '') : typeof value === 'string' ? value.trim() : ''
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(raw)
  if (!match) return null
  const fraction = (match[3] ?? '').replace(/0+$/, '')
  if (fraction.length > 2) return null
  const cents = Number(match[2]) * 100 + Number(fraction.padEnd(2, '0'))
  return Number.isSafeInteger(cents) ? (match[1] ? -cents : cents) : null
}

function requireOre(value: unknown, reason: string): number {
  return ore(value) ?? unavailable(reason)
}

/** Swedish amount with a plain hyphen for minus (the copy's fonts draw it everywhere): 1 234,50 kr. */
export function formatCopyMoney(cents: number, currency = 'SEK'): string {
  const sign = cents < 0 ? '-' : ''
  const absolute = Math.abs(cents)
  const whole = Math.floor(absolute / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')
  const unit = currency === 'SEK' ? 'kr' : currency
  return `${sign}${whole},${String(absolute % 100).padStart(2, '0')} ${unit}`
}

function formatDecimal(value: unknown): string | null {
  const raw = typeof value === 'number' && Number.isFinite(value) ? String(value) : text(value)
  if (!raw || !/^-?\d+(?:\.\d+)?$/.test(raw)) return null
  return raw.replace('.', ',')
}

function formatRate(value: unknown): string | null {
  const rate = priceNumber(value)
  if (rate === null || rate < 0 || rate > 1) return null
  return `${Math.round(rate * 10000) / 100} %`.replace('.', ',')
}

function isoDate(value: unknown): string | null {
  const raw = text(value)
  return raw && /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : null
}

export type InvoiceCopySeller = {
  legalName: string
  orgNumber: string | null
  vatNumber: string | null
  addressLines: string[]
  fTaxApproved: boolean | null
  supportEmail: string | null
}

export type InvoiceCopyDeduction = { creditNumber: string; originalInvoiceNumber: string; amountIncVat: number; released: boolean }

export type InvoiceCopyInput = {
  invoice: Row
  /** Stored lines of an individual invoice (customer_invoice_lines), in their stored order. */
  lines: Row[]
  /** The frozen consolidated document of a group invoice; its sites replace the lines. */
  groupDocument?: FrozenGroupInvoiceDocument | null
  seller: InvoiceCopySeller
  /** Customer identity for invoices approved before the approval snapshot existed. */
  customer?: Row | null
  /** The price version the invoice's period was priced with (billing_underlays.pricing_snapshot). */
  periodPricing?: Row | null
  /** Credit notes deducted on this invoice and the stored amount to pay (QB6-4); never derived here. */
  deductions?: InvoiceCopyDeduction[]
  creditDeductedIncVat?: unknown
  amountToPayIncVat?: unknown
}

/** The approval snapshot mirrored on the invoice, only when its hash reproduces. */
function frozenSnapshot(invoice: Row): Row | null {
  const approval = isRow(invoice.metadata) && isRow(invoice.metadata.approval) ? invoice.metadata.approval : null
  if (!approval || !Object.hasOwn(approval, 'invoice_snapshot')) return null
  const snapshot = approval.invoice_snapshot
  if (!isRow(snapshot) || typeof approval.invoice_snapshot_sha256 !== 'string'
    || createHash('sha256').update(stableSnapshotJson(snapshot)).digest('hex') !== approval.invoice_snapshot_sha256) {
    unavailable('approval_snapshot_unverified')
  }
  return snapshot
}

function buyerName(customer: Row | null): string | null {
  if (!customer) return null
  const person = [text(customer.first_name), text(customer.last_name)].filter(Boolean).join(' ')
  return text(customer.company_name) ?? text(customer.full_name) ?? text(customer.name) ?? (person || null)
}

function invoiceTitle(invoice: Row): string {
  const number = text(invoice.invoice_number)
  return number ? `Faktura ${number}` : 'Faktura'
}

const LINE_TYPE_LABELS: Record<string, string> = {
  energy: 'Elenergi', spot: 'Elenergi', markup: 'Påslag', fixed_fee: 'Fast avgift', monthly_fee: 'Månadsavgift',
  certificate: 'Elcertifikat', discount: 'Rabatt', production: 'Produktion', adjustment: 'Justering',
}

type VatSummary = Map<number, { exVat: number; vat: number }>

function addVat(summary: VatSummary, rate: number, exVat: number, vat: number) {
  const key = Math.round(rate * 10000)
  const current = summary.get(key) ?? { exVat: 0, vat: 0 }
  summary.set(key, { exVat: current.exVat + exVat, vat: current.vat + vat })
}

/**
 * The copy as text lines. Throws InvoiceCopyUnavailableError when the frozen data is incomplete or does not add
 * up; never fills a gap with a computed or live value.
 */
export function buildInvoiceCopyLines(input: InvoiceCopyInput): PdfLine[] {
  const { invoice, seller } = input
  const currency = text(invoice.currency) ?? 'SEK'
  const totalEx = requireOre(invoice.amount_ex_vat, 'amount_ex_vat')
  const totalVat = requireOre(invoice.vat_amount, 'vat_amount')
  const totalInc = requireOre(invoice.amount_inc_vat, 'amount_inc_vat')
  if (totalEx + totalVat !== totalInc) unavailable('totals_inconsistent')
  const invoiceNumber = text(invoice.invoice_number) ?? unavailable('invoice_number')
  const issued = isoDate(invoice.issued_at) ?? unavailable('issued_at')
  const due = isoDate(invoice.due_date) ?? unavailable('due_date')
  const money = (cents: number) => formatCopyMoney(cents, currency)

  const snapshot = frozenSnapshot(invoice)
  const customer = snapshot && isRow(snapshot.customer) ? snapshot.customer : input.customer ?? null
  const delivery = readFrozenInvoiceDelivery({ distribution: snapshot && isRow(snapshot.distribution) ? snapshot.distribution : null,
    deliveryMethod: null })
  const site = snapshot && isRow(snapshot.site) ? snapshot.site : null
  const meteringPoint = snapshot && isRow(snapshot.metering_point) ? snapshot.metering_point : null
  // A renewed contract keeps its signed row; the invoice says the type its period was priced with.
  const contract = snapshot && isRow(snapshot.contract) ? contractWithPeriodPrice(snapshot.contract, input.periodPricing) : null

  const lines: PdfLine[] = []
  const push = (value: string, style: PdfLine['style'] = 'body') => lines.push({ text: value, style })
  push(seller.legalName.toUpperCase(), 'small')
  push(invoiceTitle(invoice), 'title')
  push('Kopia av utfärdad faktura', 'small')
  push('')
  if (hasEstimatedConsumption(input.groupDocument ? input.groupDocument.sites.flatMap(documentSite => documentSite.pricing) : input.lines)) {
    push(ESTIMATED_INVOICE_TITLE.toUpperCase(), 'heading')
    lines.push(...wrapPdfLines(ESTIMATED_INVOICE_NOTICE))
    push('')
  }
  push('SÄLJARE', 'heading')
  push(seller.legalName)
  for (const line of seller.addressLines) push(line)
  if (seller.orgNumber) push(`Organisationsnummer: ${seller.orgNumber}`)
  if (seller.vatNumber) push(`Momsregistreringsnummer: ${seller.vatNumber}`)
  if (seller.fTaxApproved === true) push('Godkänd för F-skatt')
  if (seller.supportEmail) push(`Kundservice: ${seller.supportEmail}`)
  push('')
  push('KÖPARE', 'heading')
  const name = delivery.recipient ?? buyerName(customer)
  if (name) push(name)
  if (text(customer?.customer_number)) push(`Kundnummer: ${text(customer?.customer_number)}`)
  if (delivery.street) push(delivery.street)
  if (delivery.postalCode || delivery.city) push([delivery.postalCode, delivery.city].filter(Boolean).join(' '))
  if (delivery.reference) push(`Er referens: ${delivery.reference}`)
  push('')
  push('FAKTURAUPPGIFTER', 'heading')
  push(`Fakturanummer: ${invoiceNumber}`)
  if (text(invoice.invoice_reference)) push(`Fakturareferens: ${text(invoice.invoice_reference)}`)
  push(`Fakturadatum: ${issued}`)
  push(`Förfallodag: ${due}`)
  if (input.groupDocument?.paymentReference) push(`Betalningsreferens: ${input.groupDocument.paymentReference}`)
  const periodStart = isoDate(invoice.period_start), periodEnd = isoDate(invoice.period_end)
  if (periodStart && periodEnd) push(`Period: ${periodStart} - ${periodEnd}`)
  const facility = text(site?.facility_id) ?? text(meteringPoint?.ediel_metering_point_id) ?? text(meteringPoint?.metering_point_id)
  if (facility) push(`Anläggnings-ID: ${facility}`)
  if (text(invoice.price_area_code)) push(`Elområde: ${text(invoice.price_area_code)}`)
  const contractType = customerContractTypeLabel(text(contract?.contract_type))
  if (contractType) push(`Avtalstyp: ${contractType}`)
  const contractEnd = isoDate(contract?.ends_at)
  if (contractEnd) push(`Avtalet gäller till: ${contractEnd}`)
  const kwh = formatDecimal(invoice.total_kwh)
  if (kwh) push(`Förbrukning: ${kwh} kWh`)
  push('')

  const summary: VatSummary = new Map()
  let sumEx = 0, sumVat = 0
  const exactText = (value: string) => `${formatDecimal(value) ?? value} ${currency === 'SEK' ? 'kr' : currency}`
  if (input.groupDocument) {
    // The frozen consolidated document: its totals must be the invoice's own; sites and price lines are shown as
    // frozen (their unrounded amounts as written), and VAT is shown as the invoice's total.
    const document = input.groupDocument
    if (document.invoiceNumber !== invoiceNumber || ore(document.amountIncVat) !== totalInc
      || ore(document.amountExVat) !== totalEx || ore(document.vatAmount) !== totalVat) unavailable('group_document_mismatch')
    push('ANLÄGGNINGAR', 'heading')
    for (const documentSite of document.sites) {
      push(`Anläggning ${documentSite.facilityReference} (${documentSite.priceArea}), ${documentSite.periodStart} - ${documentSite.periodEnd}`)
      for (const price of documentSite.pricing) {
        const quantity = price.quantity === null ? '' : ` ${formatDecimal(price.quantity)}${price.unit ? ` ${price.unit}` : ''}`
        push(`  ${price.description}${quantity}: ${exactText(price.exVat)} exkl. moms`)
      }
      push(`  Summa anläggning inkl. moms: ${exactText(documentSite.amountIncVat)}`)
    }
    sumEx = totalEx; sumVat = totalVat
  } else {
    if (input.lines.length === 0) unavailable('lines_missing')
    push('FAKTURARADER', 'heading')
    // EIFS 2024:2 4 kap. 1 §: regulated terms, order and öre/kWh on a consumer's invoice approved with the FK-07 texts.
    const consumerPrices = Boolean(snapshot?.legal_information) && isConsumerInvoiceCustomer(snapshot?.customer as { customer_type?: unknown } | null | undefined)
    for (const { line, term } of consumerPrices ? consumerPriceLines(input.lines) : input.lines.map(line => ({ line, term: null }))) {
      const description = describedWithTerm(term, text(line.description) ?? LINE_TYPE_LABELS[String(line.line_type)] ?? 'Fakturarad')
      const ex = requireOre(line.amount_ex_vat, 'line_amount')
      const vat = requireOre(line.vat_amount, 'line_vat')
      const inc = requireOre(line.amount_inc_vat, 'line_total')
      if (ex + vat !== inc) unavailable('line_inconsistent')
      const rate = priceNumber(line.vat_rate) ?? unavailable('line_vat_rate')
      if (rate < 0 || rate > 1) unavailable('line_vat_rate')
      addVat(summary, rate, ex, vat)
      sumEx += ex; sumVat += vat
      const quantity = formatDecimal(line.quantity)
      const unitPrice = formatDecimal(line.unit_price)
      const detail = [quantity ? `${quantity}${text(line.unit) ? ` ${text(line.unit)}` : ''}` : null,
        consumerPrices && orePerKwh(line, currency) ? `à ${orePerKwh(line, currency)}` : unitPrice ? `à ${unitPrice} ${currency === 'SEK' ? 'kr' : currency}${text(line.unit) ? `/${text(line.unit)}` : ''}` : null,
        `moms ${formatRate(rate)}`].filter(Boolean).join(', ')
      push(`${description}: ${money(ex)} exkl. moms (${detail})`)
    }
  }
  // Exact on the öre: the frozen lines must make up the frozen totals.
  if (sumEx !== totalEx || sumVat !== totalVat) unavailable('lines_do_not_add_up')
  push('')
  push('SUMMA', 'heading')
  push(`Belopp exkl. moms: ${money(totalEx)}`)
  for (const [key, part] of [...summary.entries()].sort(([a], [b]) => b - a)) {
    push(`Moms ${formatRate(key / 10000)} på ${money(part.exVat)}: ${money(part.vat)}`)
  }
  push(`Moms totalt: ${money(totalVat)}`)
  push(`Fakturabelopp inkl. moms: ${money(totalInc)}`)

  const deductions = (input.deductions ?? []).filter(note => !note.released)
  const deducted = ore(input.creditDeductedIncVat)
  const toPay = ore(input.amountToPayIncVat)
  if (deductions.length > 0 || deducted !== null) {
    if (deducted === null || toPay === null || deducted <= 0 || toPay !== totalInc - deducted) unavailable('deduction_inconsistent')
    push('')
    push('AVDRAGNA KREDITNOTOR', 'heading')
    for (const note of deductions) {
      push(`Kreditnota ${note.creditNumber} (faktura ${note.originalInvoiceNumber}): ${money(-requireOre(note.amountIncVat.toFixed(2), 'deduction'))}`)
    }
    push(`Avdragna kreditnotor: ${money(-deducted)}`)
    push(`Att betala: ${money(toPay)}`)
  } else {
    push(`Att betala: ${money(totalInc)}`)
  }
  // FK-07: the legally required texts frozen at approval; an older invoice has none and its copy is unchanged.
  const legal = readFrozenInvoiceLegalInformation(input.groupDocument ? input.groupDocument.legalInformation : snapshot?.legal_information)
  if (legal) {
    push('')
    push('INFORMATION OM DITT ELAVTAL', 'heading')
    for (const line of legal.lines) lines.push(...wrapPdfLines(`${line.label}: ${line.text}`))
  }
  push('')
  push('Betalningsreferens (OCR) och betalningsmottagare står på originalfakturan.', 'small')
  push(`Uppgifterna är hämtade från den utfärdade fakturan ${invoiceNumber} och har inte räknats om.`, 'small')
  return lines
}

/** Characters the standard Helvetica (Latin-1) path draws; others go through the embedded Noto Sans font. */
const STANDARD_FONT_TEXT = /^[\x20-\x7e\xa0-\xff]*$/
const UNICODE_FONT_PATH = join(process.cwd(), 'assets', 'fonts', 'noto-sans', 'NotoSans-Regular.ttf')

async function renderUnicodeLines(lines: PdfLine[]): Promise<Buffer> {
  const [{ PDFDocument }, fontkitModule, fontBytes] = await Promise.all([
    import('pdf-lib'), import('@pdf-lib/fontkit'), readFile(UNICODE_FONT_PATH).then(bytes => new Uint8Array(bytes))])
  const fontkit: typeof fontkitModule.default = fontkitModule.default ?? fontkitModule
  const face = fontkit.create(fontBytes)
  for (const line of lines) for (const character of line.text) {
    if (character.codePointAt(0)! < 32 || !face.hasGlyphForCodePoint(character.codePointAt(0)!)) unavailable('unsupported_character')
  }
  // No creation date or producer: the same frozen invoice gives the same bytes.
  const document = await PDFDocument.create({ updateMetadata: false })
  document.registerFontkit(fontkit)
  // The whole font: @pdf-lib/fontkit 1.1.1 subsetting writes Noto Sans glyphs
  // such as Ł, ó and Ž that no viewer can draw (QB23). Still deterministic.
  const font = await document.embedFont(fontBytes, { subset: false })
  const size = (style: PdfLine['style']) => style === 'title' ? 18 : style === 'heading' ? 12 : style === 'small' ? 9 : 10
  let page = document.addPage([595, 842])
  let y = 800
  for (const line of lines) {
    const fontSize = size(line.style)
    if (y < 50) { page = document.addPage([595, 842]); y = 800 }
    if (line.text) page.drawText(line.text, { x: 50, y, size: fontSize, font, maxWidth: 495 })
    y -= fontSize + 5
  }
  return Buffer.from(await document.save({ useObjectStreams: false }))
}

/** The copy as PDF bytes; deterministic for the same frozen input. */
export async function renderInvoiceCopyPdf(input: InvoiceCopyInput): Promise<Buffer> {
  return renderPdfLines(buildInvoiceCopyLines(input))
}

export async function renderPdfLines(lines: PdfLine[]): Promise<Buffer> {
  if (lines.every(line => STANDARD_FONT_TEXT.test(line.text))) return buildLinesPdfBuffer(lines)
  return renderUnicodeLines(lines)
}

/**
 * The issuing company's legal details, read within the invoice's company. A workspace (legal_company_id) issues
 * under its legal owner, which must carry the same organisation number.
 */
export async function loadInvoiceCopySeller(companyId: string): Promise<InvoiceCopySeller | null> {
  const columns = 'id,name,legal_name,org_number,normalized_org_number,vat_number,address_line_1,address_line_2,postal_code,city,'
    + 'country_code,billing_address_line_1,billing_postal_code,billing_city,billing_country_code,f_tax_approved,support_email,legal_company_id'
  const read = async (id: string) => {
    const { data, error } = await tenantDb(companyId).unscoped().from('companies').select(columns).eq('id', id).maybeSingle()
    if (error) throw error
    return (data ?? null) as Row | null
  }
  const company = await read(companyId)
  if (!company) return null
  let issuer = company
  const ownerId = text(company.legal_company_id)
  if (ownerId) {
    const owner = await read(ownerId)
    if (!owner || !text(owner.normalized_org_number) || owner.normalized_org_number !== company.normalized_org_number) return null
    issuer = owner
  }
  const legalName = text(issuer.legal_name) ?? text(issuer.name)
  if (!legalName) return null
  const billing = text(issuer.billing_address_line_1)
  const street = billing ?? text(issuer.address_line_1)
  const second = billing ? null : text(issuer.address_line_2)
  const postal = billing ? text(issuer.billing_postal_code) : text(issuer.postal_code)
  const city = billing ? text(issuer.billing_city) : text(issuer.city)
  return {
    legalName,
    orgNumber: text(issuer.org_number),
    vatNumber: text(issuer.vat_number),
    addressLines: [street, second, [postal, city].filter(Boolean).join(' ') || null].filter((line): line is string => Boolean(line)),
    fTaxApproved: typeof issuer.f_tax_approved === 'boolean' ? issuer.f_tax_approved : null,
    supportEmail: text(company.support_email),
  }
}
