import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { CONTRACT_START_DATE_PENDING_TEXT } from '@/lib/email/contractStartDate'
import type { EmailAttachment } from '@/lib/email/providers/types'
import { customerLegalAcceptanceCategoryForModule } from '@/lib/legal/customerDocumentPackage'
import { withdrawalLastDayForDisplay } from '@/lib/time/withdrawalDeadline'
import { POA_PURPOSE_INTRO, poaPurposeLabels } from '@/lib/customers/poaPurposes'
import {
  contractBillingEndText,
  powerOfAttorneyValidityText,
  QUARTER_HOUR_PRICE_CONSENT_DOCUMENT_HEADING,
  quarterHourPriceConsentText,
  withdrawalRightText,
  type ContractWithdrawalRight,
  type QuarterHourPriceConsentDocument,
} from './contractDocumentTerms'
import { contractNoticePeriod, noticePeriodLabel } from './contractTerm'
import { customerFacingLegalParty, legalPartyLines, legalPartySentence } from '@/lib/tenant/customerFacingSupport'

export type AgreementPdfLegalVersion = {
  type: string
  title: string
  version: string
  id: string
  body?: string | null
}

/**
 * The customer's proven power-of-attorney choice at signing:
 * - 'given': the signing created the mandate;
 * - 'not_given': a fullmakt was offered and the customer signed without it;
 * - 'not_offered': no fullmakt was part of the signing.
 */
export type PowerOfAttorneyChoice = 'given' | 'not_given' | 'not_offered'

export type AgreementLegalSections = {
  /** Terms the customer accepted by signing. */
  accepted: AgreementPdfLegalVersion[]
  /** Information the customer received; not terms they accepted. */
  information: AgreementPdfLegalVersion[]
  /** Null when no fullmakt was part of the signing. */
  powerOfAttorney: { choice: 'given' | 'not_given'; document: AgreementPdfLegalVersion | null } | null
}

// Legacy acceptance types used before canonical module keys.
const LEGACY_INFORMATION_TYPES = new Set(['withdrawal', 'withdrawal_info'])

function isPowerOfAttorneyDocument(version: AgreementPdfLegalVersion) {
  return version.type.trim().toLowerCase() === 'power_of_attorney'
}

function isInformationDocument(version: AgreementPdfLegalVersion) {
  const category = customerLegalAcceptanceCategoryForModule(version.type)
  return category === 'privacy_policy' || category === 'withdrawal'
    || LEGACY_INFORMATION_TYPES.has(version.type.trim().toLowerCase())
}

/**
 * Splits the documents of a signing into what the customer accepted, the
 * information they received and their fullmakt choice. A fullmakt document is
 * never an accepted term: it is listed only when the choice is 'given'. Without
 * a choice (callers whose every listed document was explicitly accepted, such
 * as the website application API) a listed fullmakt counts as given.
 */
export function agreementLegalSections(
  versions: AgreementPdfLegalVersion[],
  powerOfAttorney?: PowerOfAttorneyChoice,
): AgreementLegalSections {
  const poaDocument = versions.find(isPowerOfAttorneyDocument) ?? null
  const choice = powerOfAttorney ?? (poaDocument ? 'given' : 'not_offered')
  const rest = versions.filter((version) => !isPowerOfAttorneyDocument(version))
  return {
    accepted: rest.filter((version) => !isInformationDocument(version)),
    information: rest.filter(isInformationDocument),
    powerOfAttorney: choice === 'not_offered' ? null
      : { choice, document: choice === 'given' ? poaDocument : null },
  }
}

export type AgreementPdfInput = {
  /** AVT-039: the legal name of the company that is party to the agreement. */
  companyName: string
  /** The brand the company sells under; shown only as a brand. */
  brandName?: string | null
  organizationNumber?: string | null
  companyAddress?: string | null
  companySupportEmail?: string | null
  companyPhone?: string | null
  companyWebsite?: string | null
  legalFooter?: string | null
  customerName: string
  customerEmail?: string | null
  customerNumber: string
  contractNumber: string
  contractName: string
  contractDescription?: string | null
  contractType?: string | null
  signedAt: string
  startsAt?: string | null
  withdrawalDeadline?: string | null
  /**
   * The customer's proven early-start choice (lag 2005:59 2 kap. 15 §): true only
   * for an explicit request at signing. Omit or null when it is not known.
   */
  earlyStartRequested?: boolean | null
  /**
   * Who holds the withdrawal right (owner decision 2026-12-19): consumer, sole
   * trader (enskild firma) or none (AB and other companies). Omit when it is
   * not known; then the withdrawal section follows `withdrawalDeadline` only.
   */
  withdrawalRight?: ContractWithdrawalRight | null
  /**
   * The customer-facing last withdrawal day (YYYY-MM-DD) when no stored
   * deadline exists, e.g. a sole trader's period counted from signing.
   */
  withdrawalLastDay?: string | null
  /** The contract's last day; omit or null for an open-ended (tillsvidare) contract. */
  endsAt?: string | null
  /** false: a fixed term that ends with the binding period; see contractBillingEndText. */
  automaticRenewal?: boolean | null
  offerReference: string
  contractPublicationVersionId?: string | null
  pricePlanVersionId?: string | null
  legalBundleVersionId?: string | null
  tenantSnapshotSha256?: string | null
  evidenceId?: string | null
  monthlyFeeSek?: number | null
  /** @deprecated Ignored: an electricity contract has no invoice fee (9 kap. 27 § ellagen). */
  invoiceFeeSek?: number | null
  spotMarkupOrePerKwh?: number | null
  fixedPriceOrePerKwh?: number | null
  variableFeeOrePerKwh?: number | null
  /** Exact customer-facing components from the accepted frozen price snapshot. */
  priceLines?: string[]
  bindingMonths?: number | null
  noticeMonths?: number | null
  /** AVT-015: the notice period in days (customer_contracts.notice_days); wins over noticeMonths. */
  noticeDays?: number | null
  /** Every document of the signing; see agreementLegalSections for how they are labelled. */
  legalVersions: AgreementPdfLegalVersion[]
  /** The proven fullmakt choice. Omit only when every listed document was explicitly accepted. */
  powerOfAttorney?: PowerOfAttorneyChoice
  /** The given fullmakt's stored validity (valid_from/valid_to), printed when known. */
  powerOfAttorneyValidity?: { validFrom?: string | null; validTo?: string | null } | null
  /** The given fullmakt's signed scopes; its purposes are listed (AVT-026/AVT-067). */
  powerOfAttorneyScopes?: readonly string[] | null
  /** Print how the contract runs and how billing ends (all current callers pass true). */
  includeBillingEnd?: boolean
  /**
   * Owner decision 2026-12-20: the recorded consent to quarter-hour pricing
   * (risk information version and time). Printed after the price; omitted when
   * the contract has none. Archived PDFs are never rebuilt, so an earlier
   * original keeps its bytes and its stored hash.
   */
  quarterHourPriceConsent?: QuarterHourPriceConsentDocument | null
  signatureSnapshotSha256?: string | null
}

export type PdfLine = {
  text: string
  style?: 'title' | 'heading' | 'body' | 'small'
}

const CUSTOMER_CONTRACT_TYPE_LABELS: Record<string, string> = {
  fixed: 'Fast pris',
  fixed_price: 'Fast pris',
  variable_monthly: 'Månadsrörligt',
  variable_hourly: 'Timpris',
  spot_hourly: 'Timpris',
  variable_quarterly: 'Kvartspris',
  variable_quarter_hour: 'Kvartspris',
  spot_quarter_hour: 'Kvartspris',
  portfolio: 'Portföljförvaltat',
  portfolio_managed: 'Portföljförvaltat',
  mixed: 'Mixavtal',
  variable_spot: 'Rörligt elpris',
}

export function customerContractTypeLabel(value: string | null | undefined): string | null {
  const normalized = String(value ?? '').trim().toLowerCase()
  if (!normalized) return null
  return CUSTOMER_CONTRACT_TYPE_LABELS[normalized] ?? null
}

/** NFC with typographic dashes and quotes made plain; every other character is kept. */
function normalizedPdfText(value: unknown) {
  return String(value ?? '')
    .normalize('NFC')
    .replace(/[\u2010-\u2015]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
}

/** Characters the standard Helvetica (Latin-1) path can draw. */
const STANDARD_FONT_TEXT = /^[\x20-\x7e\xa0-\xff]*$/

function pdfSafeText(value: unknown) {
  return normalizedPdfText(value).replace(/[^\x20-\x7e\xa0-\xff]/g, '?')
}

function escapePdfString(value: string) {
  const bytes = Buffer.from(pdfSafeText(value), 'latin1')
  let output = ''
  for (const byte of bytes) {
    if (byte === 0x28 || byte === 0x29 || byte === 0x5c) output += `\\${String.fromCharCode(byte)}`
    else if (byte < 0x20 || byte > 0x7e) output += `\\${byte.toString(8).padStart(3, '0')}`
    else output += String.fromCharCode(byte)
  }
  return output
}

function plainText(value: string | null | undefined) {
  return String(value ?? '')
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<\/p\s*>/gi, '\n')
    .replace(/<\/li\s*>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\r/g, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function wrapLine(value: string, maxLength = 82) {
  // Unsupported characters are kept here; only the standard-font writer replaces them.
  const paragraphs = normalizedPdfText(value).split(/\n/)
  const lines: string[] = []
  for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/).filter(Boolean)
    if (words.length === 0) {
      lines.push('')
      continue
    }
    let current = words[0]
    for (const word of words.slice(1)) {
      if (`${current} ${word}`.length <= maxLength) current += ` ${word}`
      else {
        lines.push(current)
        current = word
      }
    }
    lines.push(current)
  }
  return lines.length > 0 ? lines : ['']
}

function formatDateTime(value: string | null | undefined) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('sv-SE', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Europe/Stockholm',
  }).format(date)
}

function formatDate(value: string | null | undefined) {
  if (!value) return '-'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat('sv-SE', { dateStyle: 'long', timeZone: 'Europe/Stockholm' }).format(date)
}

function formatAmount(value: number | null | undefined, unit: string) {
  if (value === null || value === undefined || !Number.isFinite(value)) return null
  return `${new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 4 }).format(value)} ${unit}`
}

function monthLabel(value: number | null | undefined) {
  if (value == null) return 'Ej angivet'
  return `${value} ${value === 1 ? 'månad' : 'månader'}`
}

function cleanAddress(value: string | null | undefined) {
  const parts = String(value ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
  const deduped = parts.filter((part, index) => index === 0 || part.toLocaleLowerCase('sv-SE') !== parts[index - 1]?.toLocaleLowerCase('sv-SE'))
  return deduped.join(', ')
}

function addWrapped(lines: PdfLine[], text: string, style: PdfLine['style'] = 'body', maxLength = 82) {
  for (const wrapped of wrapLine(text, maxLength)) lines.push({ text: wrapped, style })
}

/** The agreement document's lines, as printed. */
export function buildAgreementPdfLines(input: AgreementPdfInput): PdfLine[] {
  return agreementLines(input)
}

function agreementLines(input: AgreementPdfInput): PdfLine[] {
  const lines: PdfLine[] = []
  // AVT-039: the party is the legal company; the brand is only the brand.
  const party = customerFacingLegalParty({
    legalName: input.companyName,
    brandName: input.brandName,
    organizationNumber: input.organizationNumber,
    address: cleanAddress(input.companyAddress),
  })
  const brand = party.brandName ?? party.legalName
  const notice = contractNoticePeriod({ noticeDays: input.noticeDays, noticeMonths: input.noticeMonths })
  const contractTypeLabel = customerContractTypeLabel(input.contractType)
  const priceLines = input.priceLines ?? [
    formatAmount(input.monthlyFeeSek, 'kr/mån'),
    formatAmount(input.spotMarkupOrePerKwh, 'öre/kWh spotpåslag'),
    formatAmount(input.variableFeeOrePerKwh, 'öre/kWh rörlig avgift'),
    formatAmount(input.fixedPriceOrePerKwh, 'öre/kWh fast pris'),
  ].filter((value): value is string => Boolean(value))

  lines.push({ text: brand.toUpperCase(), style: 'small' })
  lines.push({ text: 'AVTALSBEKRÄFTELSE', style: 'title' })
  lines.push({ text: '' })
  addWrapped(lines, `Hej ${input.customerName},`, 'body')
  addWrapped(lines, `Tack för att du har valt ${brand}. Här är en sammanfattning av det elavtal du tecknade ${formatDateTime(input.signedAt)}. Spara denna bekräftelse.`, 'body')
  addWrapped(lines, legalPartySentence(party), 'body')

  lines.push({ text: '' })
  lines.push({ text: 'DITT AVTAL', style: 'heading' })
  addWrapped(lines, `${input.contractName}${input.contractDescription ? ` - ${plainText(input.contractDescription)}` : ''}`)
  lines.push({ text: `Kundnummer: ${input.customerNumber}` })
  lines.push({ text: `Avtalsnummer: ${input.contractNumber}` })
  if (contractTypeLabel) lines.push({ text: `Avtalstyp: ${contractTypeLabel}` })
  // Signing may precede a known delivery start; say so as the confirmation e-mail does.
  lines.push({ text: `Önskat startdatum: ${input.startsAt?.trim() ? formatDate(input.startsAt) : CONTRACT_START_DATE_PENDING_TEXT}` })
  lines.push({ text: `Bindningstid: ${monthLabel(input.bindingMonths)}` })
  lines.push({ text: `Uppsägningstid: ${noticePeriodLabel(notice)}` })
  if (input.includeBillingEnd) {
    for (const text of contractBillingEndText({ endsAt: input.endsAt, bindingMonths: input.bindingMonths, noticeMonths: input.noticeMonths, noticeDays: input.noticeDays, automaticRenewal: input.automaticRenewal })) {
      addWrapped(lines, text)
    }
  }

  // AVT-022: the fullmakt comes first after the customer data, the withdrawal
  // information last (owner plan 2026-12-19).
  const sections = agreementLegalSections(input.legalVersions, input.powerOfAttorney)
  const documentLine = (version: AgreementPdfLegalVersion) =>
    addWrapped(lines, `- ${version.title}${version.version ? ` (version ${version.version})` : ''}`, 'small', 88)

  if (sections.powerOfAttorney) {
    const document = sections.powerOfAttorney.document
    lines.push({ text: '' })
    lines.push({ text: 'FULLMAKT', style: 'heading' })
    addWrapped(lines, sections.powerOfAttorney.choice === 'given'
      ? `Du gav ${party.legalName} fullmakt${document ? ` enligt ${document.title}${document.version ? ` (version ${document.version})` : ''}` : ''}.`
      : 'Du lämnade ingen fullmakt när du tecknade avtalet.')
    const validity = sections.powerOfAttorney.choice === 'given' ? powerOfAttorneyValidityText(input.powerOfAttorneyValidity) : null
    if (validity) addWrapped(lines, validity)
    const purposes = sections.powerOfAttorney.choice === 'given' ? poaPurposeLabels(input.powerOfAttorneyScopes ?? []) : []
    if (purposes.length) {
      addWrapped(lines, POA_PURPOSE_INTRO)
      for (const purpose of purposes) addWrapped(lines, `- ${purpose}`)
    }
  }

  lines.push({ text: '' })
  lines.push({ text: 'PRIS', style: 'heading' })
  if (priceLines.length > 0) {
    for (const price of priceLines) addWrapped(lines, price)
  } else {
    addWrapped(lines, 'Pris enligt det publicerade erbjudande som accepterades när avtalet tecknades.')
  }

  const consent = quarterHourPriceConsentText(input.quarterHourPriceConsent)
  if (consent) {
    lines.push({ text: '' })
    lines.push({ text: QUARTER_HOUR_PRICE_CONSENT_DOCUMENT_HEADING, style: 'heading' })
    consent.forEach((text, index) => addWrapped(lines, text, index === consent.length - 1 ? 'small' : 'body', index === consent.length - 1 ? 96 : 82))
  }

  lines.push({ text: '' })
  lines.push({ text: 'ACCEPTERADE VILLKOR OCH DOKUMENT', style: 'heading' })
  if (sections.accepted.length === 0) {
    lines.push({ text: 'Inga separata juridiska dokument registrerades.' })
  } else {
    sections.accepted.forEach(documentLine)
  }

  if (sections.information.length > 0) {
    lines.push({ text: '' })
    lines.push({ text: 'INFORMATION DU HAR FÅTT', style: 'heading' })
    sections.information.forEach(documentLine)
  }

  // The same last day as the withdrawal e-mail and the case engine (lag 1930:173).
  // Owner decision 2026-12-19: always 14 days from signing, never longer; AB has no right.
  const right = input.withdrawalRight ?? null
  const lastDay = right === 'none' ? null
    : (input.withdrawalDeadline ? withdrawalLastDayForDisplay(input.withdrawalDeadline) : '') || input.withdrawalLastDay || null
  // A stored deadline proves a withdrawal right even when the holder is not given.
  const withdrawal = right === null && !input.withdrawalDeadline ? null
    : withdrawalRightText({ right: right ?? 'consumer', lastDay, earlyStartRequested: input.earlyStartRequested ?? null })
  if (withdrawal) {
    lines.push({ text: '' })
    lines.push({ text: 'ÅNGERRÄTT', style: 'heading' })
    for (const text of withdrawal) addWrapped(lines, text)
  }

  addWrapped(lines, 'De fullständiga, versionslåsta dokumenten finns bevarade tillsammans med ditt avtal. Den här bekräftelsen återger kunduppgifterna och de kommersiella huvudvillkoren utan interna system- eller bevisuppgifter.', 'small', 88)

  lines.push({ text: '' })
  lines.push({ text: 'AVTALSPART OCH KONTAKT', style: 'heading' })
  for (const text of legalPartyLines(party)) addWrapped(lines, text)
  lines.push({ text: `Kundservice: ${input.companySupportEmail ?? '-'}${input.companyPhone ? ` · ${input.companyPhone}` : ''}` })
  if (input.companyWebsite) lines.push({ text: `Webbplats: ${input.companyWebsite}` })

  lines.push({ text: '' })
  addWrapped(lines, 'Bekräftelsen är digitalt skapad. Tekniska versions- och signaturbevis lagras säkert separat och visas inte i kunddokumentet.', 'small', 88)

  return lines
}

const PAGE_WIDTH = 595
const PAGE_HEIGHT = 842
const LEFT = 48
const TOP = 792
const MAX_TEXT_HEIGHT = 700

function lineMetrics(style: PdfLine['style']) {
  if (style === 'title') return { font: 'F2', size: 20, leading: 26 }
  if (style === 'heading') return { font: 'F2', size: 11, leading: 17 }
  if (style === 'small') return { font: 'F1', size: 8.5, leading: 12 }
  return { font: 'F1', size: 10, leading: 14 }
}

function contentStream(lines: PdfLine[]) {
  const commands = ['BT', '48 792 Td']
  let currentFont = ''
  let currentSize = 0
  for (const line of lines) {
    const metrics = lineMetrics(line.style)
    if (metrics.font !== currentFont || metrics.size !== currentSize) {
      commands.push(`/${metrics.font} ${metrics.size} Tf`)
      currentFont = metrics.font
      currentSize = metrics.size
    }
    commands.push(`0 -${metrics.leading} Td`)
    commands.push(`(${escapePdfString(line.text)}) Tj`)
  }
  commands.push('ET')
  return Buffer.from(commands.join('\n'), 'latin1')
}

function paginate(lines: PdfLine[]): PdfLine[][] {
  const pages: PdfLine[][] = []
  let page: PdfLine[] = []
  let usedHeight = 0
  const maxHeight = MAX_TEXT_HEIGHT

  for (const line of lines) {
    const metrics = lineMetrics(line.style)
    if (page.length > 0 && usedHeight + metrics.leading > maxHeight) {
      pages.push(page)
      page = []
      usedHeight = 0
    }
    page.push(line)
    usedHeight += metrics.leading
  }
  if (page.length > 0) pages.push(page)
  return pages.length > 0 ? pages : [[{ text: 'AVTALSBEKRÄFTELSE', style: 'title' }]]
}

export function buildAgreementPdfBuffer(input: AgreementPdfInput): Buffer {
  return buildLinesPdfBuffer(agreementLines(input))
}

/** Wraps free text into PDF lines of the given style (shared by all generated documents). */
export function wrapPdfLines(text: string, style: PdfLine['style'] = 'body', maxLength = 82): PdfLine[] {
  const lines: PdfLine[] = []
  addWrapped(lines, text, style, maxLength)
  return lines
}

/** Renders prepared lines into a self-contained A4 PDF (Helvetica, WinAnsi), paginated. */
export function buildLinesPdfBuffer(lines: PdfLine[]): Buffer {
  const pages = paginate(lines)

  const objects: Buffer[] = []
  const addObject = (body: Buffer | string) => {
    objects.push(Buffer.isBuffer(body) ? body : Buffer.from(body, 'latin1'))
    return objects.length
  }

  const catalogId = addObject('')
  const pagesId = addObject('')
  const fontRegularId = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
  const fontBoldId = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')
  const pageIds: number[] = []

  for (const lines of pages) {
    const stream = contentStream(lines)
    const contentId = addObject(Buffer.concat([
      Buffer.from(`<< /Length ${stream.length} >>\nstream\n`, 'latin1'),
      stream,
      Buffer.from('\nendstream', 'latin1'),
    ]))
    const pageId = addObject(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`)
    pageIds.push(pageId)
  }

  objects[catalogId - 1] = Buffer.from(`<< /Type /Catalog /Pages ${pagesId} 0 R >>`, 'latin1')
  objects[pagesId - 1] = Buffer.from(`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`, 'latin1')

  const chunks: Buffer[] = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')]
  const offsets = [0]
  let offset = chunks[0].length
  objects.forEach((body, index) => {
    offsets.push(offset)
    const object = Buffer.concat([
      Buffer.from(`${index + 1} 0 obj\n`, 'latin1'),
      body,
      Buffer.from('\nendobj\n', 'latin1'),
    ])
    chunks.push(object)
    offset += object.length
  })

  const xrefOffset = offset
  const xref = [
    `xref\n0 ${objects.length + 1}\n`,
    '0000000000 65535 f \n',
    ...offsets.slice(1).map((value) => `${String(value).padStart(10, '0')} 00000 n \n`),
    `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`,
  ].join('')
  chunks.push(Buffer.from(xref, 'latin1'))
  return Buffer.concat(chunks)
}

export function buildAgreementPdfAttachment(input: AgreementPdfInput): EmailAttachment {
  const safeContractNumber = input.contractNumber.replace(/[^a-zA-Z0-9_-]+/g, '-') || 'avtal'
  return {
    filename: `avtalsbekraftelse-${safeContractNumber}.pdf`,
    content: buildAgreementPdfBuffer(input).toString('base64'),
    contentType: 'application/pdf',
  }
}

/** Neither the standard font nor the embedded Noto Sans can draw these characters. */
export class AgreementPdfUnsupportedCharactersError extends Error {
  readonly code = 'agreement_pdf_unsupported_characters'
  constructor(readonly codePoints: string[]) {
    super(`Avtalsbekräftelsen innehåller tecken (${codePoints.join(', ')}) som inget tillgängligt PDF-teckensnitt kan visa.`)
    this.name = 'AgreementPdfUnsupportedCharactersError'
  }
}

/** Noto Sans Regular, SIL Open Font License 1.1 (assets/fonts/noto-sans/OFL.txt); the same file as the fullmakt PDF. */
export const AGREEMENT_UNICODE_FONT_PATH = join(process.cwd(), 'assets', 'fonts', 'noto-sans', 'NotoSans-Regular.ttf')
let unicodeFont: Promise<Uint8Array> | null = null
function loadUnicodeFont(): Promise<Uint8Array> {
  unicodeFont ??= readFile(AGREEMENT_UNICODE_FONT_PATH).then((bytes) => new Uint8Array(bytes), (error: unknown) => {
    unicodeFont = null
    throw error
  })
  return unicodeFont
}

/** Split a line by measured width; Noto glyphs can be wider than the 82-character wrap assumes. */
function wrapByWidth(line: string, width: (text: string) => number, max: number): string[] {
  if (!line || width(line) <= max) return [line]
  const out: string[] = []
  let current = ''
  for (const word of line.split(' ')) {
    const candidate = current ? `${current} ${word}` : word
    if (width(candidate) <= max) { current = candidate; continue }
    if (current) out.push(current)
    let piece = ''
    for (const character of Array.from(word)) {
      if (piece && width(piece + character) > max) { out.push(piece); piece = '' }
      piece += character
    }
    current = piece
  }
  if (current) out.push(current)
  return out
}

/** Renders lines with the embedded Noto Sans font; every character is checked first. */
async function buildUnicodeLinesPdfBuffer(lines: PdfLine[]): Promise<Buffer> {
  const [{ PDFDocument }, fontkitModule, fontBytes] = await Promise.all([import('pdf-lib'), import('@pdf-lib/fontkit'), loadUnicodeFont()])
  // The CommonJS build arrives as the default export; an ES module build as named exports.
  const fontkit: typeof fontkitModule.default = fontkitModule.default ?? fontkitModule
  const face = fontkit.create(fontBytes)
  const missing = new Set<string>()
  for (const line of lines) for (const character of line.text) {
    const point = character.codePointAt(0)!
    if (point < 32 || !face.hasGlyphForCodePoint(point)) missing.add(`U+${point.toString(16).toUpperCase().padStart(4, '0')}`)
  }
  if (missing.size) throw new AgreementPdfUnsupportedCharactersError([...missing].sort())

  // No creation date or producer: the same input gives the same bytes.
  const document = await PDFDocument.create({ updateMetadata: false })
  document.registerFontkit(fontkit)
  const font = await document.embedFont(fontBytes, { subset: true })
  const measured = lines.flatMap((line) => {
    const { size } = lineMetrics(line.style)
    return wrapByWidth(line.text, (text) => font.widthOfTextAtSize(text, size), PAGE_WIDTH - 2 * LEFT)
      .map((text) => ({ ...line, text }))
  })
  for (const pageLines of paginate(measured)) {
    const page = document.addPage([PAGE_WIDTH, PAGE_HEIGHT])
    let y = TOP
    for (const line of pageLines) {
      const metrics = lineMetrics(line.style)
      y -= metrics.leading
      if (line.text) page.drawText(line.text, { x: LEFT, y, size: metrics.size, font })
    }
  }
  // Classic cross-reference table, as the fullmakt PDF.
  return Buffer.from(await document.save({ useObjectStreams: false }))
}

/**
 * The agreement confirmation as a PDF. Text that fits Latin-1 gives the same
 * bytes as buildAgreementPdfBuffer (Helvetica); any other character (for
 * example "Łódź") is drawn with the embedded Noto Sans font instead of being
 * replaced. A character Noto Sans lacks is refused, never replaced.
 * Already archived PDFs are never rebuilt: callers read the archived original.
 */
export async function renderAgreementPdfBuffer(input: AgreementPdfInput): Promise<Buffer> {
  const lines = agreementLines(input)
  if (lines.every((line) => STANDARD_FONT_TEXT.test(line.text))) return buildLinesPdfBuffer(lines)
  return buildUnicodeLinesPdfBuffer(lines)
}

export async function renderAgreementPdfAttachment(input: AgreementPdfInput): Promise<EmailAttachment> {
  const safeContractNumber = input.contractNumber.replace(/[^a-zA-Z0-9_-]+/g, '-') || 'avtal'
  return {
    filename: `avtalsbekraftelse-${safeContractNumber}.pdf`,
    content: (await renderAgreementPdfBuffer(input)).toString('base64'),
    contentType: 'application/pdf',
  }
}
