// lib/email/fullmaktPdf.ts
//
// Generator for a readable "fullmakt" (power of attorney) PDF that can be
// attached to an EXTERNAL grid-owner e-mail. We never attach the raw JSON
// snapshot externally; that snapshot stays internal audit.
//
// A document whose text fits WinAnsi is written as before: a minimal paginated
// PDF in the standard Helvetica font, byte for byte the same as earlier
// originals, so archive and rebind checks still compare equal bytes. Any other
// character (for example "Łódź") is drawn with the embedded Noto Sans font
// (SIL OFL, assets/fonts/noto-sans). Layout 4 embeds the whole font: the
// @pdf-lib/fontkit 1.1.1 subset leaves glyphs such as Ł, ó and Ž undrawable
// (QB23). Layouts 1–3 keep the subset they were made with, so an earlier
// archive re-renders to the same bytes. Only a character that Noto Sans lacks
// is refused with FullmaktPdfUnsupportedCharactersError.
//
// A fullmakt inside a signed agreement (input.agreement) gets a certificate instead: the same
// parties, facility, validity and purposes, then the fullmakt text, the signature and a reference
// to the original. Without input.agreement every byte is as before.
//
// The bytes record the approval only: parties, facility, approved validity,
// text and consent proof. Today's lifecycle status never enters the document.
//
// Layout 4 (owner decision 2026-12-19 on move-out fullmakter, the default) is
// layout 3 where a move-out list (scope move_out) names its purposes: the
// move-out, information from the grid owner including the anläggnings-id, and
// the current contract including when the customer can move. For any list
// without move_out it prints exactly what layout 3 prints.
// Layout 3 (owner decision 2026-12-19 on AVT-026/AVT-067) lists what the
// fullmakt covers, from the shared purpose labels (lib/customers/poaPurposes):
// the switch, information from the grid owner including the anläggnings-id,
// and information about the current contract from the current supplier; it
// read move_out as no named purpose. Layout 2 states the approved period in
// words ("Fullmakten gäller från och med ... till och med ...") and who signed
// for a company customer. Layouts 1, 2 and 3 are the earlier texts, byte for
// byte: they are kept only so an archive made with them can still be compared
// with the record it was made from (rebind). An archived original is never
// changed.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { POA_PURPOSE_INTRO, poaCounterpartiesText, poaPurposeLabels } from '@/lib/customers/poaPurposes'

/** Where a section's values come from. `acceptance` is evidence frozen when the
 * customer approved; `registry` marks a legacy capture read at archiving time. */
export type FullmaktPdfProvenance = 'acceptance' | 'registry'

export type FullmaktPdfLayout = 1 | 2 | 3 | 4
/** Newest first: the default, then every earlier layout an archive may have been made with. */
export const FULLMAKT_PDF_LAYOUTS: readonly FullmaktPdfLayout[] = [4, 3, 2, 1]

export type FullmaktPdfInput = {
  caseReference?: string | null
  powerOfAttorneyId?: string | null
  reference?: string | null
  customerName?: string | null
  customerIdentity?: string | null
  siteAddress?: string | null
  sitePostalCode?: string | null
  siteCity?: string | null
  /** Anläggnings-ID known at approval. Unknown is stated, never left blank. */
  facilityId?: string | null
  meteringPointId?: string | null
  /** Immutable OPS reference that tells two facilities at one address apart. */
  facilityReference?: string | null
  /** The legal fullmakt holder (fullmaktshavare). */
  representativeName?: string | null
  representativeOrganizationNumber?: string | null
  /** A separate workspace that performs the work for the holder, if any. */
  executorName?: string | null
  executorOrganizationNumber?: string | null
  validFrom?: string | null
  /** Last valid day (inclusive): as approved, or by the 12-month rule. */
  validTo?: string | null
  /** default_12_months: no end date was given and the 12-month rule applies. */
  validToRule?: 'approved' | 'default_12_months' | null
  /** The approved period in words (poaValidityPeriodText). Layout 2 and later. */
  validityText?: string | null
  /** A company customer signed through a representative: role and the company signed for. Layout 2 and later. */
  signerRoleLabel?: string | null
  signerSignsFor?: string | null
  signerSignsForOrganizationNumber?: string | null
  /** 4 (default) for every new document; 1, 2 and 3 reproduce earlier originals. */
  layout?: FullmaktPdfLayout
  provenance?: Partial<Record<'holder' | 'customer' | 'facility' | 'validity', FullmaktPdfProvenance>>
  legalTextTitle?: string | null
  legalTextVersion?: string | null
  legalTextVersionId?: string | null
  acceptedAt?: string | null
  signerName?: string | null
  signerIdentityNumber?: string | null
  method?: string | null
  source?: string | null
  legalText?: string | null
  signedScopes?: string[]
  verificationReference?: string | null
  signerIpAddress?: string | null
  bankidVerified?: boolean
  bankidReference?: string | null
  /** The fullmakt is a section of a signed agreement: the document is a certificate that refers to it. */
  agreement?: { documentId: string; sha256: string; signedOn: string; clauses: string | null } | null
}

/** Neither the standard font nor the embedded Noto Sans can show these
 * characters. Nothing is replaced or dropped: the approval stays as captured
 * and archiving can be retried once a font that has them is available. */
export class FullmaktPdfUnsupportedCharactersError extends Error {
  readonly code = 'poa_pdf_unsupported_characters'
  constructor(readonly codePoints: string[]) {
    super(`Fullmaktsunderlaget innehåller Unicode-tecken (${codePoints.join(', ')}) som kräver ett annat PDF-teckensnitt. `
      + 'Godkännandet och originaltexten har inte ändrats. PDF:en kan skapas när ett teckensnitt med tecknen finns.')
    this.name = 'FullmaktPdfUnsupportedCharactersError'
  }
}

const TITLE = 'Fullmakt och godkännandeverifikat'
const CERTIFICATE_TITLE = 'Fullmaktsintyg'

/** The certificate's own part: what the agreement says, how it was signed and where the original is. */
function agreementLines(input: FullmaktPdfInput, agreement: NonNullable<FullmaktPdfInput['agreement']>): string[] {
  const company = val(input.executorName?.trim() || input.representativeName)
  return [
    'Fullmaktens text:',
    ...(agreement.clauses ? [
      `Ur ${company}s avtalsdokument för detta avtal. Ordalydelsen i det signerade originalet gäller.`, '', ...agreement.clauses.split(/\r?\n/),
    ] : ['  Fullmaktens ordalydelse finns i det signerade avtalet. Omfattningen ovan är registrerad av bolagets handläggare, som har kontrollerat avtalet.']),
    '',
    'Underskrift:',
    `  Signeringsdatum: ${val(agreement.signedOn)}`,
    `  Undertecknare: ${val(input.signerName)}`,
    `  Så signerades fullmakten: Kunden har godkänt och skrivit under fullmakten i ett avtal. Det signerade avtalet har laddats upp av ${company}, och bolagets handläggare har kontrollerat kundens kryss och underskrift.`,
    `  Verifikatsnummer: ${val(input.verificationReference)}`,
    '',
    'Original:',
    `  Det signerade avtalet är sparat hos ${company}. Det innehåller även pris och andra villkor och bifogas därför inte.`,
    `  Originalets referens: ${val(agreement.documentId)}`,
    '  Originalets kontrollsumma (SHA-256):',
    `  ${val(agreement.sha256)}`,
  ]
}

function val(value: string | null | undefined): string {
  const trimmed = typeof value === 'string' ? value.trim() : ''
  return trimmed ? trimmed : '-'
}

function pdfEscape(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[\r\n\t]+/g, ' ')
}

const WIN_ANSI: Record<number, number> = { 8364: 128, 8218: 130, 402: 131, 8222: 132, 8230: 133, 8224: 134, 8225: 135,
  710: 136, 8240: 137, 352: 138, 8249: 139, 338: 140, 381: 142, 8216: 145, 8217: 146, 8220: 147, 8221: 148,
  8226: 149, 8211: 150, 8212: 151, 732: 152, 8482: 153, 353: 154, 8250: 155, 339: 156, 382: 158, 376: 159 }
const winAnsiSupported = (point: number) => point >= 32 && point <= 126 || point >= 160 && point <= 255 || Boolean(WIN_ANSI[point])

function unsupportedCodePoints(lines: string[]): string[] {
  const found = new Set<string>()
  for (const line of lines) for (const character of pdfEscape(line).normalize('NFC')) {
    const point = character.codePointAt(0)!
    if (!winAnsiSupported(point)) found.add(`U+${point.toString(16).toUpperCase().padStart(4, '0')}`)
  }
  return [...found].sort()
}

function winAnsi(value: string): string {
  return Array.from(value.normalize('NFC'), (character) => {
    const point = character.codePointAt(0)!
    if (point >= 32 && point <= 126 || point >= 160 && point <= 255) return character
    if (WIN_ANSI[point]) return String.fromCharCode(WIN_ANSI[point])
    throw new FullmaktPdfUnsupportedCharactersError([`U+${point.toString(16).toUpperCase().padStart(4, '0')}`])
  }).join('')
}

// Wrap long lines so they do not run off the page width.
function wrap(line: string, maxChars = 90): string[] {
  if (line.length <= maxChars) return [line]
  const words = line.split(' ')
  const out: string[] = []
  let current = ''
  for (const word of words) {
    if ((current + ' ' + word).trim().length > maxChars) {
      if (current) out.push(current)
      current = word
    } else {
      current = (current + ' ' + word).trim()
    }
  }
  if (current) out.push(current)
  return out
}

const LAYOUT_3_KNOWN_SCOPES = new Set(['supplier_switch', 'facility_information_lookup', 'grid_owner_data', 'current_supplier_contract', 'metering_data'])
const KNOWN_SCOPES = new Set([...LAYOUT_3_KNOWN_SCOPES, 'move_out'])

/** The list as a layout read it: layout 3 predates the move-out rights, where move_out named no purpose. */
function scopesForLayout(scopes: readonly string[], layout: FullmaktPdfLayout): string[] {
  return layout >= 4 ? [...scopes] : scopes.filter((scope) => scope.trim().toLowerCase() !== 'move_out')
}

/** Layouts 3 and 4: every purpose the signed scopes give, in the shared wording. */
function purposeLines(scopes: readonly string[], layout: FullmaktPdfLayout): string[] {
  const labels = poaPurposeLabels(scopesForLayout(scopes, layout))
  const known = layout >= 4 ? KNOWN_SCOPES : LAYOUT_3_KNOWN_SCOPES
  const other = scopes.some((scope) => !known.has(scope.trim().toLowerCase()))
  if (!labels.length) {
    return [other ? '  Ytterligare behörighet enligt godkänd fullmaktstext.' : '  Omfattning framgår av den godkända fullmaktstexten.']
  }
  return [`  ${POA_PURPOSE_INTRO}`, ...labels.map((label) => `  - ${label}`),
    ...(other ? ['  - Ytterligare behörighet enligt godkänd fullmaktstext.'] : [])]
}

const SECTION_NAMES = { holder: 'fullmaktshavare', customer: 'kund', facility: 'anläggning', validity: 'giltighet' } as const

export function buildFullmaktPdfLines(input: FullmaktPdfInput): string[] {
  const address = [val(input.siteAddress), [val(input.sitePostalCode), val(input.siteCity)].filter((p) => p !== '-').join(' ')]
    .filter((p) => p && p !== '-')
    .join(', ')
  const facilityId = input.facilityId?.trim() || null
  const meteringPointId = input.meteringPointId?.trim() || null
  const hasFacility = Boolean(address || facilityId || meteringPointId || input.facilityReference?.trim())
  const executor = input.executorName?.trim() || null
  const layout: FullmaktPdfLayout = input.layout ?? 4
  const role = input.signerRoleLabel?.trim() || null, signsFor = input.signerSignsFor?.trim() || null
  const signsForNumber = input.signerSignsForOrganizationNumber?.trim() || null
  const representative = role
    ? `${role}${signsFor ? ` för ${signsFor}${signsForNumber ? ` (org.nr ${signsForNumber})` : ''}` : ''}, behörig att företräda kunden`
    : null
  const unfrozen = (Object.keys(SECTION_NAMES) as Array<keyof typeof SECTION_NAMES>)
    .filter((section) => input.provenance?.[section] === 'registry').map((section) => SECTION_NAMES[section])

  const lines = [
    input.agreement ? CERTIFICATE_TITLE : TITLE,
    '',
    `Ärendenummer: ${val(input.caseReference)}`,
    `Fullmakt-ID: ${val(input.powerOfAttorneyId)}`,
    `Referens: ${val(input.reference)}`,
    '',
    'Fullmaktsgivare (kund):',
    `  Namn: ${val(input.customerName)}`,
    `  Person-/organisationsnummer: ${val(input.customerIdentity)}`,
    '',
    'Anläggning:',
    ...(hasFacility ? [
      `  Anläggningsadress: ${address || 'saknades vid godkännandet'}`,
      `  Anläggnings-ID: ${facilityId ?? 'okänt vid godkännandet'}`,
      ...(meteringPointId && meteringPointId !== facilityId ? [`  Mätpunkts-ID: ${meteringPointId}`] : []),
      `  Anläggningsreferens: ${val(input.facilityReference)}`,
    ] : ['  Ingen enskild anläggning angavs vid godkännandet.']),
    '',
    'Befullmäktigad (ombud):',
    `  ${val(input.representativeName)} företräder kunden gentemot ${layout >= 3 ? poaCounterpartiesText(scopesForLayout(input.signedScopes ?? [], layout)) ?? 'nätägaren' : 'nätägaren'}.`,
    `  Organisationsnummer: ${val(input.representativeOrganizationNumber)}`,
    ...(executor ? [`  Utförs av: ${executor}${input.executorOrganizationNumber?.trim() ? ` (org.nr ${input.executorOrganizationNumber.trim()})` : ''} för fullmaktshavarens räkning.`] : []),
    '',
    'Giltighet enligt godkännandet:',
    `  Giltig från: ${val(input.validFrom)}`,
    ...(layout === 1 ? [`  Sista giltighetsdag: ${input.validTo?.trim()
      ? `${input.validTo.trim()}${input.validToRule === 'default_12_months' ? ' (12 månader från godkännandet, ingen sista dag angavs)' : ''}`
      : 'ingen sista dag angavs vid godkännandet'}`] : [
      `  Sista giltighetsdag: ${input.validTo?.trim() || 'ingen sista dag angavs vid godkännandet'}`,
      ...(input.validityText?.trim() ? [`  ${input.validityText.trim()}`] : []),
    ]),
    '',
    'Omfattning:',
    ...(layout >= 3 ? purposeLines(input.signedScopes ?? [], layout) : input.signedScopes?.length
      ? input.signedScopes.map((scope) => `  ${scope === 'facility_information_lookup' ? 'Inhämtning av anläggningsuppgifter'
        : scope === 'supplier_switch' ? 'Hantering av leverantörsbyte' : 'Ytterligare behörighet enligt godkänd fullmaktstext'}`)
      : ['  Omfattning framgår av den godkända fullmaktstexten.']),
    '',
    ...(input.agreement ? agreementLines(input, input.agreement) : [
    'Juridisk text:',
    `  Titel: ${val(input.legalTextTitle)}`,
    `  Version: ${val(input.legalTextVersion)}`,
    `  Versions-ID: ${val(input.legalTextVersionId)}`,
    ...(input.legalText ? ['', 'Godkänd fullmaktstext:', ...input.legalText.split(/\r?\n/)] : []),
    '',
    'Godkännande:',
    `  Accepterad: ${val(input.acceptedAt)}`,
    `  Undertecknare: ${val(input.signerName)}`,
    ...(layout >= 2 && representative ? [`  Undertecknat som: ${representative}`] : []),
    `  Undertecknarens person-/org.nr: ${val(input.signerIdentityNumber)}`,
    `  Metod: ${val(input.method)}`,
    `  Källa: ${val(input.source)}`,
    `  Verifikatsnummer: ${val(input.verificationReference)}`,
    `  Undertecknarens registrerade IP-adress: ${val(input.signerIpAddress)}`,
    `  BankID-signatur: ${input.bankidVerified ? 'verifierad' : 'inte verifierad'}`,
    ...(input.bankidVerified && input.bankidReference ? [`  BankID-referens: ${input.bankidReference}`] : []),
    '  Ett registrerat formulärgodkännande innebär inte i sig BankID-signering.',
    ]),
    ...(unfrozen.length ? ['', 'Uppgifternas ursprung:',
      `  Uppgifter om ${unfrozen.join(', ')} frystes inte vid godkännandet. De lästes ur registret när dokumentet skapades och ska kontrolleras mot den godkända texten.`] : []),
  ]

  return lines.flatMap((line) => (line ? wrap(line) : ['']))
}

const PER_PAGE = 47

/** The document as a PDF. WinAnsi text keeps the standard-font bytes; anything
 * else embeds Noto Sans. Every character is checked before a byte is produced. */
export async function renderFullmaktPdf(input: FullmaktPdfInput): Promise<Buffer> {
  const lines = buildFullmaktPdfLines(input)
  const headerLines = [`Verifikatsnummer: ${val(input.verificationReference)}`, `Fullmaktsreferens: ${val(input.reference ?? input.powerOfAttorneyId)}`]
  if (!unsupportedCodePoints([...headerLines, ...lines]).length) return renderStandardFontPdf(input, lines)
  return renderEmbeddedFontPdf(headerLines, lines, input.layout ?? 4)
}

// Builds a minimal valid PDF. Bytes for the content stream are written as
// latin1 (WinAnsi) so å/ä/ö render in the standard Helvetica font.
function renderStandardFontPdf(input: FullmaktPdfInput, lines: string[]): Buffer {
  const perPage = PER_PAGE
  const pageCount = Math.max(1, Math.ceil(lines.length / perPage))
  if (pageCount > 100) throw new Error('Fullmaktsunderlaget är för stort för automatisk PDF-generering.')
  const pageIds = Array.from({ length: pageCount }, (_, index) => 4 + index * 2)
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    `2 0 obj << /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageCount} >> endobj`,
    '3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >> endobj',
  ]
  for (const [index, pageId] of pageIds.entries()) {
    const header = `Verifikatsnummer: ${val(input.verificationReference)}`
    const pageLines = [...wrap(header), ...wrap(`Fullmaktsreferens: ${val(input.reference ?? input.powerOfAttorneyId)}`), `Sida ${index + 1} av ${pageCount}`, '', ...lines.slice(index * perPage, (index + 1) * perPage)]
    const content = ['BT', '/F1 11 Tf', '14 TL', '40 800 Td',
      ...pageLines.map((line, lineIndex) => `${lineIndex === 0 ? '' : 'T* '}(${winAnsi(pdfEscape(line))}) Tj`), 'ET'].join('\n')
    objects.push(
      `${pageId} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${pageId + 1} 0 R >> endobj`,
      `${pageId + 1} 0 obj << /Length ${Buffer.byteLength(content, 'latin1')} >> stream\n${content}\nendstream endobj`,
    )
  }

  let offset = Buffer.byteLength('%PDF-1.4\n', 'latin1')
  const xref = ['0000000000 65535 f ']
  const body =
    objects
      .map((obj) => {
        xref.push(String(offset).padStart(10, '0') + ' 00000 n ')
        offset += Buffer.byteLength(`${obj}\n`, 'latin1')
        return obj
      })
      .join('\n') + '\n'
  const xrefOffset = offset
  const pdf = `%PDF-1.4\n${body}xref\n0 ${objects.length + 1}\n${xref.join('\n')}\ntrailer << /Size ${
    objects.length + 1
  } /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`
  return Buffer.from(pdf, 'latin1')
}

/** Noto Sans Regular, SIL Open Font License 1.1 (assets/fonts/noto-sans/OFL.txt). */
export const FULLMAKT_UNICODE_FONT_PATH = join(process.cwd(), 'assets', 'fonts', 'noto-sans', 'NotoSans-Regular.ttf')
let unicodeFont: Promise<Uint8Array> | null = null
function loadUnicodeFont(): Promise<Uint8Array> {
  unicodeFont ??= readFile(FULLMAKT_UNICODE_FONT_PATH).then((bytes) => new Uint8Array(bytes), (error: unknown) => {
    unicodeFont = null
    throw error
  })
  return unicodeFont
}

const PAGE_WIDTH = 595, PAGE_HEIGHT = 842, MARGIN = 40, FONT_SIZE = 11, LEADING = 14

/** Split a line by measured width; the standard font's 90-character wrap is
 * not enough for wider glyphs. */
function wrapByWidth(line: string, width: (text: string) => number, max: number): string[] {
  if (!line || width(line) <= max) return [line]
  const out: string[] = []
  let current = ''
  for (const word of line.split(' ')) {
    const candidate = current ? `${current} ${word}` : word
    if (width(candidate) <= max) { current = candidate; continue }
    if (current) out.push(current)
    // A single word wider than the line is broken by characters.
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

async function renderEmbeddedFontPdf(headerLines: string[], lines: string[], layout: FullmaktPdfLayout): Promise<Buffer> {
  const [{ PDFDocument }, fontkitModule, fontBytes] = await Promise.all([import('pdf-lib'), import('@pdf-lib/fontkit'), loadUnicodeFont()])
  // The CommonJS build arrives as the default export; an ES module build as named exports.
  const fontkit: typeof fontkitModule.default = fontkitModule.default ?? fontkitModule
  const clean = (line: string) => line.replace(/[\r\n\t]+/g, ' ').normalize('NFC')
  // Check every character against the font before any byte is produced.
  const face = fontkit.create(fontBytes)
  const missing = new Set<string>()
  for (const line of [...headerLines, ...lines]) for (const character of clean(line)) {
    const point = character.codePointAt(0)!
    if (point < 32 || !face.hasGlyphForCodePoint(point)) missing.add(`U+${point.toString(16).toUpperCase().padStart(4, '0')}`)
  }
  if (missing.size) throw new FullmaktPdfUnsupportedCharactersError([...missing].sort())

  // No creation date or producer: the same input gives the same bytes.
  const document = await PDFDocument.create({ updateMetadata: false })
  document.registerFontkit(fontkit)
  // Layout 4 and later: the whole font, since the subset breaks composite
  // glyphs. Earlier layouts reproduce their originals, subset included.
  const font = await document.embedFont(fontBytes, { subset: layout < 4 })
  const width = (text: string) => font.widthOfTextAtSize(text, FONT_SIZE)
  const max = PAGE_WIDTH - 2 * MARGIN
  const body = lines.map(clean).flatMap((line) => wrapByWidth(line, width, max))
  const header = headerLines.map(clean).flatMap((line) => wrapByWidth(line, width, max))
  const pageCount = Math.max(1, Math.ceil(body.length / PER_PAGE))
  if (pageCount > 100) throw new Error('Fullmaktsunderlaget är för stort för automatisk PDF-generering.')
  for (let index = 0; index < pageCount; index += 1) {
    const page = document.addPage([PAGE_WIDTH, PAGE_HEIGHT])
    const pageLines = [...header, `Sida ${index + 1} av ${pageCount}`, '', ...body.slice(index * PER_PAGE, (index + 1) * PER_PAGE)]
    pageLines.forEach((line, lineIndex) => {
      if (line) page.drawText(line, { x: MARGIN, y: 800 - lineIndex * LEADING, size: FONT_SIZE, font })
    })
  }
  // Classic cross-reference table: every object stays visible to the structure check.
  return Buffer.from(await document.save({ useObjectStreams: false }))
}

export async function renderFullmaktPdfBase64(input: FullmaktPdfInput): Promise<string> {
  return (await renderFullmaktPdf(input)).toString('base64')
}
