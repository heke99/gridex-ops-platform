// lib/email/fullmaktPdf.ts
//
// Dependency-free generator for a readable "fullmakt" (power of attorney) PDF
// that can be attached to an EXTERNAL grid-owner e-mail. We never attach the raw
// JSON snapshot externally; that snapshot stays internal audit. This builds a
// minimal, valid paginated PDF (Helvetica + WinAnsiEncoding so Swedish
// characters render) from the locked POA/legal snapshot.
//
// The bytes record the approval only: parties, facility, approved validity,
// text and consent proof. Today's lifecycle status never enters the document.
//
// The output is a base64 string ready for the e-mail attachment payload.

/** Where a section's values come from. `acceptance` is evidence frozen when the
 * customer approved; `registry` marks a legacy capture read at archiving time. */
export type FullmaktPdfProvenance = 'acceptance' | 'registry'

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
  /** Last valid day as approved (inclusive). */
  validTo?: string | null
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
}

/** The standard WinAnsi font cannot show these characters. Nothing is replaced
 * or dropped: the approval stays as captured and archiving can be retried once a
 * Unicode font is available. */
export class FullmaktPdfUnsupportedCharactersError extends Error {
  readonly code = 'poa_pdf_unsupported_characters'
  constructor(readonly codePoints: string[]) {
    super(`Fullmaktsunderlaget innehåller Unicode-tecken (${codePoints.join(', ')}) som kräver ett annat PDF-teckensnitt. `
      + 'Godkännandet och originaltexten har inte ändrats. PDF:en kan skapas när ett Unicode-teckensnitt finns.')
    this.name = 'FullmaktPdfUnsupportedCharactersError'
  }
}

const TITLE = 'Fullmakt och godkännandeverifikat'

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

const SECTION_NAMES = { holder: 'fullmaktshavare', customer: 'kund', facility: 'anläggning', validity: 'giltighet' } as const

export function buildFullmaktPdfLines(input: FullmaktPdfInput): string[] {
  const address = [val(input.siteAddress), [val(input.sitePostalCode), val(input.siteCity)].filter((p) => p !== '-').join(' ')]
    .filter((p) => p && p !== '-')
    .join(', ')
  const facilityId = input.facilityId?.trim() || null
  const meteringPointId = input.meteringPointId?.trim() || null
  const hasFacility = Boolean(address || facilityId || meteringPointId || input.facilityReference?.trim())
  const executor = input.executorName?.trim() || null
  const unfrozen = (Object.keys(SECTION_NAMES) as Array<keyof typeof SECTION_NAMES>)
    .filter((section) => input.provenance?.[section] === 'registry').map((section) => SECTION_NAMES[section])

  const lines = [
    TITLE,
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
    `  ${val(input.representativeName)} företräder kunden gentemot nätägaren.`,
    `  Organisationsnummer: ${val(input.representativeOrganizationNumber)}`,
    ...(executor ? [`  Utförs av: ${executor}${input.executorOrganizationNumber?.trim() ? ` (org.nr ${input.executorOrganizationNumber.trim()})` : ''} för fullmaktshavarens räkning.`] : []),
    '',
    'Giltighet enligt godkännandet:',
    `  Giltig från: ${val(input.validFrom)}`,
    `  Sista giltighetsdag: ${input.validTo?.trim() || 'ingen sista dag angavs vid godkännandet'}`,
    '',
    'Omfattning:',
    ...(input.signedScopes?.length
      ? input.signedScopes.map((scope) => `  ${scope === 'facility_information_lookup' ? 'Inhämtning av anläggningsuppgifter'
        : scope === 'supplier_switch' ? 'Hantering av leverantörsbyte' : 'Ytterligare behörighet enligt godkänd fullmaktstext'}`)
      : ['  Omfattning framgår av den godkända fullmaktstexten.']),
    '',
    'Juridisk text:',
    `  Titel: ${val(input.legalTextTitle)}`,
    `  Version: ${val(input.legalTextVersion)}`,
    `  Versions-ID: ${val(input.legalTextVersionId)}`,
    ...(input.legalText ? ['', 'Godkänd fullmaktstext:', ...input.legalText.split(/\r?\n/)] : []),
    '',
    'Godkännande:',
    `  Accepterad: ${val(input.acceptedAt)}`,
    `  Undertecknare: ${val(input.signerName)}`,
    `  Undertecknarens person-/org.nr: ${val(input.signerIdentityNumber)}`,
    `  Metod: ${val(input.method)}`,
    `  Källa: ${val(input.source)}`,
    `  Verifikatsnummer: ${val(input.verificationReference)}`,
    `  Undertecknarens registrerade IP-adress: ${val(input.signerIpAddress)}`,
    `  BankID-signatur: ${input.bankidVerified ? 'verifierad' : 'inte verifierad'}`,
    ...(input.bankidVerified && input.bankidReference ? [`  BankID-referens: ${input.bankidReference}`] : []),
    '  Ett registrerat formulärgodkännande innebär inte i sig BankID-signering.',
    ...(unfrozen.length ? ['', 'Uppgifternas ursprung:',
      `  Uppgifter om ${unfrozen.join(', ')} frystes inte vid godkännandet. De lästes ur registret när dokumentet skapades och ska kontrolleras mot den godkända texten.`] : []),
  ]

  return lines.flatMap((line) => (line ? wrap(line) : ['']))
}

// Builds a minimal valid PDF. Bytes for the content stream are written as
// latin1 (WinAnsi) so å/ä/ö render in the standard Helvetica font.
export function renderFullmaktPdf(input: FullmaktPdfInput): Buffer {
  const lines = buildFullmaktPdfLines(input)
  const headerLines = [`Verifikatsnummer: ${val(input.verificationReference)}`, `Fullmaktsreferens: ${val(input.reference ?? input.powerOfAttorneyId)}`]
  // Check every character before any byte is produced, and report them all at once.
  const unsupported = unsupportedCodePoints([...headerLines, ...lines])
  if (unsupported.length) throw new FullmaktPdfUnsupportedCharactersError(unsupported)
  const perPage = 47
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

export function renderFullmaktPdfBase64(input: FullmaktPdfInput): string {
  return renderFullmaktPdf(input).toString('base64')
}
