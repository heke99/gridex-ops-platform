import { inflateRawSync, inflateSync } from 'node:zlib'
import { firstTextLine, readDelimitedTable, type DelimitedRecord } from '@/lib/import/delimitedText'

export type ParsedCustomerImport = {
  rows: Array<Record<string, string>>
  warnings: string[]
  sourceKind: 'text' | 'csv' | 'excel' | 'pdf'
  rawText?: string
  parserVersion?: string
  ocrStatus?: 'text_extracted' | 'table_extracted' | 'needs_ocr' | 'ai_review_ready'
  documentAiPayload?: Record<string, unknown>
}

const CUSTOMER_IMPORT_PARSER_VERSION = 'customer-import-pdf-ai-v2'

const HEADER_ALIASES: Record<string, string> = {
  kundtyp: 'customer_type',
  customer_type: 'customer_type',
  typ: 'customer_type',
  flode: 'intake_flow_type',
  flöde: 'intake_flow_type',
  intake_flow_type: 'intake_flow_type',
  fornamn: 'first_name',
  förnamn: 'first_name',
  first_name: 'first_name',
  efternamn: 'last_name',
  last_name: 'last_name',
  foretag: 'company_name',
  företag: 'company_name',
  bolag: 'company_name',
  company_name: 'company_name',
  epost: 'email',
  'e-post': 'email',
  email: 'email',
  mail: 'email',
  telefon: 'phone',
  phone: 'phone',
  mobil: 'phone',
  personnummer: 'personal_number',
  personal_number: 'personal_number',
  orgnummer: 'org_number',
  organisationsnummer: 'org_number',
  org_number: 'org_number',
  anlaggningsid: 'facility_id',
  'anläggnings-id': 'facility_id',
  anläggningsid: 'facility_id',
  facility_id: 'facility_id',
  matpunktsid: 'meter_point_id',
  mätpunktsid: 'meter_point_id',
  'mätpunkts-id': 'meter_point_id',
  meter_point_id: 'meter_point_id',
  natagare: 'grid_owner_name',
  nätägare: 'grid_owner_name',
  grid_owner: 'grid_owner_name',
  elomrade: 'price_area_code',
  elområde: 'price_area_code',
  price_area_code: 'price_area_code',
  startdatum: 'move_in_date',
  avtalsstart: 'contract_start_date',
  move_in_date: 'move_in_date',
  arsförbrukning: 'annual_consumption_kwh',
  årsförbrukning: 'annual_consumption_kwh',
  annual_consumption_kwh: 'annual_consumption_kwh',
  adress: 'street',
  gata: 'street',
  street: 'street',
  postnummer: 'postal_code',
  postal_code: 'postal_code',
  ort: 'city',
  stad: 'city',
  city: 'city',
  avtal: 'contract_offer_name',
  kampanj: 'campaign_name',
  natomrade: 'grid_area_code',
  'nätområde': 'grid_area_code',
  nat_omrade: 'grid_area_code',
  'nätområdesid': 'grid_area_code',
  natomradesid: 'grid_area_code',
  grid_area: 'grid_area_code',
  grid_area_code: 'grid_area_code',
  grid_area_id: 'grid_area_code',
  omradesid: 'grid_area_code',
  'områdesid': 'grid_area_code',
  matpunkt: 'meter_point_id',
  kundbekraftelse: 'customer_confirmation_status',
  'kundbekräftelse': 'customer_confirmation_status',
  customer_confirmation: 'customer_confirmation_status',
  customer_confirmation_status: 'customer_confirmation_status',
  fullmakt: 'authorization_status',
  fullmaktsstatus: 'authorization_status',
  power_of_attorney_status: 'authorization_status',
  authorization_status: 'authorization_status',
  fullmakt_giltig_fran: 'authorization_valid_from',
  'fullmakt_giltig_från': 'authorization_valid_from',
  authorization_valid_from: 'authorization_valid_from',
  fullmakt_giltig_till: 'authorization_valid_to',
  authorization_valid_to: 'authorization_valid_to',
  forvantat_startdatum: 'expected_start_date',
  'förväntat_startdatum': 'expected_start_date',
  expected_start_date: 'expected_start_date',
  bekraftat_startdatum: 'confirmed_start_date',
  'bekräftat_startdatum': 'confirmed_start_date',
  confirmed_start_date: 'confirmed_start_date',
  faktiskt_startdatum: 'actual_start_date',
  actual_start_date: 'actual_start_date',
  startdatum_kalla: 'start_date_source',
  'startdatum_källa': 'start_date_source',
  start_date_source: 'start_date_source',
  avtalsform: 'contract_offer_name',
  avtalstyp: 'contract_type_override',
  mixad_del: 'mixed_interval_resolution',
  mixed_interval_resolution: 'mixed_interval_resolution',
  bindningstid: 'binding_months',
  uppsagningstid: 'notice_months',
  'uppsägningstid': 'notice_months',
  nuvarande_elleverantor: 'current_supplier_name',
  'nuvarande_elleverantör': 'current_supplier_name',
  nuvarande_leverantor: 'current_supplier_name',
  'nuvarande_leverantör': 'current_supplier_name',
  fakturamottagare: 'invoice_recipient',
  invoice_recipient: 'invoice_recipient',
  fakturaepost: 'invoice_email',
  'faktura-e-post': 'invoice_email',
  invoice_email: 'invoice_email',
  fakturareferens: 'invoice_reference',
  invoice_reference: 'invoice_reference',
  fakturaadress: 'billing_street',
  billing_address: 'billing_street',
  billing_street: 'billing_street',
  faktura_postnummer: 'billing_postal_code',
  billing_postal_code: 'billing_postal_code',
  faktura_ort: 'billing_city',
  billing_city: 'billing_city',
  faktura_land: 'billing_country',
  billing_country: 'billing_country',
  samlingsfaktura: 'consolidated_invoice',
  fakturaleverans: 'invoice_delivery_method',
  fakturaleveranssatt: 'invoice_delivery_method',
  'fakturaleveranssätt': 'invoice_delivery_method',
  invoice_delivery_method: 'invoice_delivery_method',
  consolidated_invoice: 'consolidated_invoice',
  faktureringsniva: 'billing_level',
  'faktureringsnivå': 'billing_level',
  billing_level: 'billing_level',
  befintlig_kund_id: 'existing_customer_id',
  existing_customer_id: 'existing_customer_id',
}

function normalizeHeader(value: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[()]/g, '')
    .replace(/\s+/g, '_')
    .replace(/å/g, 'a')
    .replace(/ä/g, 'a')
    .replace(/ö/g, 'o')
    .replace(/[^a-z0-9_-]/g, '')

  return HEADER_ALIASES[normalized] ?? HEADER_ALIASES[value.trim().toLowerCase()] ?? normalized
}

const KNOWN_FIELDS = new Set(Object.values(HEADER_ALIASES))

// Fält som avgör vilken kund eller anläggning raden gäller. Två olika värden stoppar importen.
const IDENTITY_FIELDS = new Set([
  'email', 'personal_number', 'org_number', 'facility_id', 'meter_point_id', 'existing_customer_id',
])

/**
 * Kopplar kolumner till fält. Flera kolumner för samma fält väljs aldrig tyst:
 * ett ensamt värde används, olika värden ger varning och för identitetsfält stopp.
 */
function rowsFromRecords(header: DelimitedRecord, records: DelimitedRecord[]): { rows: Array<Record<string, string>>; warnings: string[] } {
  const columns = header.cells.map((name) => ({ name: name.trim(), field: normalizeHeader(name) }))
  const byField = new Map<string, number[]>()
  columns.forEach(({ field }, index) => {
    if (field) byField.set(field, [...(byField.get(field) ?? []), index])
  })
  const names = (field: string) => (byField.get(field) ?? []).map((index) => `"${columns[index].name}"`).join(' och ')
  const warnings: string[] = []
  for (const [field, indexes] of byField) {
    if (indexes.length > 1) warnings.push(`Kolumnerna ${names(field)} betyder samma sak. Behåll bara en av dem.`)
  }

  const stops: string[] = []
  const rows = records.map(({ line, cells }) => {
    const row: Record<string, string> = {}
    for (const [field, indexes] of byField) {
      const values = [...new Set(indexes.map((index) => String(cells[index] ?? '').trim()).filter(Boolean))]
      if (values.length > 1) {
        if (IDENTITY_FIELDS.has(field)) stops.push(`Rad ${line} har olika värden i kolumnerna ${names(field)}. Rätta filen och ladda upp den igen.`)
        else warnings.push(`Rad ${line} har olika värden i kolumnerna ${names(field)}. Fältet lämnas tomt.`)
      }
      row[field] = values.length === 1 ? values[0] : ''
    }
    if (cells.slice(columns.length).some((value) => String(value ?? '').trim())) {
      warnings.push(`Rad ${line} har fler kolumner än rubrikraden. Kontrollera radens värden.`)
    }
    return row
  })
  return stops.length ? { rows: [], warnings: [...stops, ...warnings] } : { rows, warnings }
}

function detectDelimiter(headerLine: string): string {
  const candidates = [';', '\t', '|', ',']
  return candidates
    .map((delimiter) => ({ delimiter, count: headerLine.split(delimiter).length }))
    .sort((a, b) => b.count - a.count)[0]?.delimiter ?? ';'
}

export function parseDelimitedCustomerRows(raw: string): ParsedCustomerImport {
  if (looksLikeUiOnlyText(raw)) {
    return {
      rows: [],
      warnings: ['Texten verkar vara sidans egen hjälpinformation, inte kunddata. Klistra in CSV/tabellrader eller ladda upp filen igen.'],
      sourceKind: 'text',
    }
  }

  const cleaned = stripKnownUiBoilerplate(raw)
  const delimiter = detectDelimiter(firstTextLine(cleaned.text))
  const table = readDelimitedTable(cleaned.text, delimiter)
  if (table.unclosedQuoteLine !== null) {
    return { rows: [], warnings: [`Citattecknet på rad ${table.unclosedQuoteLine} avslutas aldrig. Rätta filen och ladda upp den igen.`, ...cleaned.warnings], sourceKind: 'text' }
  }
  if (table.records.length < 2) {
    return { rows: [], warnings: [...cleaned.warnings, 'Underlaget behöver en rubrikrad och minst en kundrad.'], sourceKind: 'text' }
  }

  const headers = table.records[0].cells.map(normalizeHeader)
  const read = rowsFromRecords(table.records[0], table.records.slice(1))
  const rows = read.rows
  const warnings: string[] = rows.length ? [...cleaned.warnings, ...read.warnings] : [...read.warnings, ...cleaned.warnings]

  if (!headers.includes('email') && !headers.includes('personal_number') && !headers.includes('org_number')) {
    warnings.push('Underlaget saknar tydlig unik kundnyckel. Dubblettkontrollen blir svagare.')
  }

  return { rows, warnings, sourceKind: delimiter === ',' ? 'csv' : 'text' }
}

function decodeXmlEntities(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

type ZipEntry = { name: string; data: Buffer }

function readUInt32LE(buffer: Buffer, offset: number): number {
  return buffer.readUInt32LE(offset)
}

function readUInt16LE(buffer: Buffer, offset: number): number {
  return buffer.readUInt16LE(offset)
}

function readZipEntries(buffer: Buffer): ZipEntry[] {
  const eocdSignature = 0x06054b50
  let eocdOffset = -1
  for (let offset = buffer.length - 22; offset >= Math.max(0, buffer.length - 66000); offset -= 1) {
    if (readUInt32LE(buffer, offset) === eocdSignature) {
      eocdOffset = offset
      break
    }
  }

  if (eocdOffset < 0) return []

  const totalEntries = readUInt16LE(buffer, eocdOffset + 10)
  const centralDirectoryOffset = readUInt32LE(buffer, eocdOffset + 16)
  const entries: ZipEntry[] = []
  let offset = centralDirectoryOffset

  for (let i = 0; i < totalEntries; i += 1) {
    if (readUInt32LE(buffer, offset) !== 0x02014b50) break

    const compressionMethod = readUInt16LE(buffer, offset + 10)
    const compressedSize = readUInt32LE(buffer, offset + 20)
    const fileNameLength = readUInt16LE(buffer, offset + 28)
    const extraLength = readUInt16LE(buffer, offset + 30)
    const commentLength = readUInt16LE(buffer, offset + 32)
    const localHeaderOffset = readUInt32LE(buffer, offset + 42)
    const name = buffer.subarray(offset + 46, offset + 46 + fileNameLength).toString('utf8')

    const localNameLength = readUInt16LE(buffer, localHeaderOffset + 26)
    const localExtraLength = readUInt16LE(buffer, localHeaderOffset + 28)
    const dataStart = localHeaderOffset + 30 + localNameLength + localExtraLength
    const compressed = buffer.subarray(dataStart, dataStart + compressedSize)

    let data: Buffer | null = null
    if (compressionMethod === 0) data = Buffer.from(compressed)
    if (compressionMethod === 8) data = inflateRawSync(compressed)

    if (data) entries.push({ name, data })
    offset += 46 + fileNameLength + extraLength + commentLength
  }

  return entries
}

function parseSharedStrings(xml: string): string[] {
  return Array.from(xml.matchAll(/<si[\s\S]*?<\/si>/g)).map((match) => {
    const textParts = Array.from(match[0].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)).map((part) => decodeXmlEntities(part[1] ?? ''))
    return textParts.join('')
  })
}

function cellColumn(ref: string): number {
  const letters = (ref.match(/[A-Z]+/i)?.[0] ?? '').toUpperCase()
  let value = 0
  for (const letter of letters) {
    value = value * 26 + (letter.charCodeAt(0) - 64)
  }
  return Math.max(0, value - 1)
}

function parseSheetXml(xml: string, sharedStrings: string[]): DelimitedRecord[] {
  return Array.from(xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)).map((rowMatch, rowIndex) => {
    const row: string[] = []
    for (const cellMatch of (rowMatch[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cellMatch[1] ?? ''
      const body = cellMatch[2] ?? ''
      const ref = attrs.match(/r="([A-Z]+\d+)"/)?.[1] ?? ''
      const type = attrs.match(/t="([^"]+)"/)?.[1] ?? ''
      const column = ref ? cellColumn(ref) : row.length
      const rawValue = body.match(/<v>([\s\S]*?)<\/v>/)?.[1] ?? body.match(/<t[^>]*>([\s\S]*?)<\/t>/)?.[1] ?? ''
      const value = type === 's' ? sharedStrings[Number(rawValue)] ?? '' : decodeXmlEntities(rawValue)
      row[column] = value.trim()
    }
    const line = Number(rowMatch[1].match(/\br="(\d+)"/)?.[1] ?? rowIndex + 1)
    return { line, cells: Array.from(row, (value) => value ?? '') }
  }).filter((record) => record.cells.some(Boolean))
}

/** Bladen i den ordning Excel visar dem. Ordningen i zip-filen betyder ingenting. */
function visibleSheets(entries: ZipEntry[]): Array<{ name: string; entry: ZipEntry }> {
  const textOf = (name: string) => entries.find((entry) => entry.name === name)?.data.toString('utf8') ?? ''
  const targets = new Map(Array.from(textOf('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)).map((match) => {
    const target = match[0].match(/\bTarget="([^"]+)"/)?.[1] ?? ''
    return [match[0].match(/\bId="([^"]+)"/)?.[1] ?? '', target.startsWith('/') ? target.slice(1) : `xl/${target}`]
  }))
  return Array.from(textOf('xl/workbook.xml').matchAll(/<sheet\b[^>]*>/g)).flatMap((match) => {
    if (/\bstate="(?:hidden|veryHidden)"/.test(match[0])) return []
    const path = targets.get(match[0].match(/\br:id="([^"]+)"/)?.[1] ?? '')
    const entry = entries.find((candidate) => candidate.name === path)
    return entry ? [{ name: decodeXmlEntities(match[0].match(/\bname="([^"]*)"/)?.[1] ?? ''), entry }] : []
  })
}

export function parseXlsxCustomerRows(buffer: Buffer): ParsedCustomerImport {
  const entries = readZipEntries(buffer)
  const sharedStringsXml = entries.find((entry) => entry.name === 'xl/sharedStrings.xml')?.data.toString('utf8') ?? ''
  const sharedStrings = sharedStringsXml ? parseSharedStrings(sharedStringsXml) : []
  const sheets = visibleSheets(entries)
  const worksheets = entries.filter((entry) => /^xl\/worksheets\/sheet\d+\.xml$/.test(entry.name))
  const firstSheet = sheets[0]?.entry ?? (worksheets.length === 1 ? worksheets[0] : undefined)

  if (!firstSheet) {
    return { rows: [], warnings: ['Kunde inte hitta första bladet i Excel-filen.'], sourceKind: 'excel' }
  }

  const table = parseSheetXml(firstSheet.data.toString('utf8'), sharedStrings)
  if (table.length < 2) {
    return { rows: [], warnings: ['Excel-filen behöver en rubrikrad och minst en kundrad.'], sourceKind: 'excel' }
  }

  const read = rowsFromRecords(table[0], table.slice(1))
  if (sheets.length > 1) {
    read.warnings.push(`Bladet "${sheets[0].name}" lästes. Dessa blad lästes inte: ${sheets.slice(1).map((sheet) => `"${sheet.name}"`).join(', ')}.`)
  }
  return { ...read, sourceKind: 'excel' }
}

function decodePdfString(value: string): string {
  let decoded = ''
  for (let index = 0; index < value.length; index += 1) {
    const char = value[index]
    if (char !== '\\') {
      decoded += char
      continue
    }

    const next = value[index + 1]
    if (!next) continue
    index += 1

    switch (next) {
      case 'n':
        decoded += '\n'
        break
      case 'r':
        decoded += '\n'
        break
      case 't':
        decoded += '\t'
        break
      case 'b':
      case 'f':
        decoded += ' '
        break
      case '(':
      case ')':
      case '\\':
        decoded += next
        break
      default: {
        if (/^[0-7]$/.test(next)) {
          const octal = `${next}${value.slice(index + 1, index + 3)}`.match(/^[0-7]{1,3}/)?.[0] ?? next
          decoded += String.fromCharCode(Number.parseInt(octal, 8))
          index += octal.length - 1
        } else {
          decoded += next
        }
      }
    }
  }

  return decoded
}

function decodePdfHexString(value: string): string {
  const clean = value.replace(/[^0-9a-f]/gi, '')
  if (!clean) return ''
  const even = clean.length % 2 === 0 ? clean : `${clean}0`
  const bytes = Buffer.from(even, 'hex')
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    const chars: string[] = []
    for (let index = 2; index + 1 < bytes.length; index += 2) {
      chars.push(String.fromCharCode(bytes.readUInt16BE(index)))
    }
    return chars.join('')
  }
  return bytes.toString('latin1')
}

function extractPdfTextFromContentStream(stream: string): string {
  const parts: string[] = []
  const textObjects = Array.from(stream.matchAll(/BT([\s\S]*?)ET/g)).map((match) => match[1] ?? stream)
  const candidates = textObjects.length > 0 ? textObjects : [stream]

  for (const candidate of candidates) {
    for (const match of candidate.matchAll(/\((?:\\.|[^\\()])*\)\s*Tj/g)) {
      parts.push(decodePdfString(match[0].replace(/\)\s*Tj$/, '').slice(1)))
    }

    for (const match of candidate.matchAll(/<([0-9a-fA-F\s]+)>\s*Tj/g)) {
      parts.push(decodePdfHexString(match[1] ?? ''))
    }

    for (const arrayMatch of candidate.matchAll(/\[([\s\S]*?)\]\s*TJ/g)) {
      const body = arrayMatch[1] ?? ''
      const arrayParts: string[] = []
      for (const stringMatch of body.matchAll(/\((?:\\.|[^\\()])*\)|<([0-9a-fA-F\s]+)>/g)) {
        const token = stringMatch[0]
        if (token.startsWith('(')) arrayParts.push(decodePdfString(token.slice(1, -1)))
        else arrayParts.push(decodePdfHexString(token.slice(1, -1)))
      }
      if (arrayParts.length > 0) parts.push(arrayParts.join(''))
    }

    for (const match of candidate.matchAll(/\((?:\\.|[^\\()])*\)\s*'/g)) {
      parts.push(decodePdfString(match[0].replace(/\)\s*'$/, '').slice(1)))
    }

    for (const match of candidate.matchAll(/\((?:\\.|[^\\()])*\)\s+\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s+\"/g)) {
      parts.push(decodePdfString(match[0].replace(/\)\s+\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s+\"$/, '').slice(1)))
    }
  }

  return parts.join('\n')
}

function inflatePdfStream(rawStream: Buffer): string | null {
  try {
    return inflateSync(rawStream).toString('latin1')
  } catch {
    try {
      return inflateRawSync(rawStream).toString('latin1')
    } catch {
      return null
    }
  }
}

function bestEffortPdfText(buffer: Buffer): string {
  const raw = buffer.toString('latin1')
  const streamTexts: string[] = []

  const fallbackSource = raw.replace(/<<([\s\S]{0,1200}?)>>\s*stream\r?\n?([\s\S]*?)\r?\n?endstream/g, (stream, header: string, body: string) => {
    const encoded = /\/Filter\b/i.test(header)
    const flate = /\/Filter\s*(?:\/FlateDecode\b|\[\s*\/FlateDecode\s*\])/i.test(header)
    const decoded = flate ? inflatePdfStream(Buffer.from(body, 'latin1')) : encoded ? null : body
    const text = decoded === null ? '' : extractPdfTextFromContentStream(decoded)
    if (text.trim()) streamTexts.push(text)
    // An extracted stream is already represented as text. Filtered bodies
    // never enter the raw fallback, even when the filter cannot be decoded.
    return encoded || text.trim() ? '\n' : stream
  })

  // Filens uppbyggnad och metadata är inte kunddata. En sida med läst text behöver ingen reserv.
  const outsideObjects = streamTexts.length ? '' : fallbackSource
    .replace(/\d+\s+\d+\s+obj\b[\s\S]*?(?:endobj|$)/g, '\n')
    .replace(/\b(?:xref|trailer)\b[\s\S]*?(?=%%EOF|$)/g, '\n')
    .replace(/^%.*$/gm, '')

  const literalText = Array.from<RegExpMatchArray>(outsideObjects.matchAll(/\((?:\\.|[^\\()]){2,}\)/g))
    .map((match) => decodePdfString(match[0].slice(1, -1)))
    .join('\n')

  const fallback = outsideObjects.replace(/[^\x09\x0A\x0D\x20-\x7EÅÄÖåäö]/g, ' ')
  return normalizePdfExtractedText([streamTexts.join('\n'), literalText, fallback].filter(Boolean).join('\n'))
}

function normalizePdfExtractedText(text: string): string {
  return text
    .replace(/\r/g, '\n')
    .replace(/\u0000/g, '')
    .replace(/\s+\n/g, '\n')
    .replace(/\n\s+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function stripKnownUiBoilerplate(raw: string): { text: string; warnings: string[] } {
  const warnings: string[] = []
  const boilerplatePatterns = [
    /Bulkimport och PDF-intag\s+Ladda upp CSV, Excel eller PDF-underlag, eller klistra in tabelltext\. Osäkra rader skapas inte direkt utan hamnar i granskningskön\.?/gi,
    /Öppna granskningskö/gi,
    /Importfil\s+Fallback-avtal\/kampanj\s+Ingen fallback/gi,
  ]

  let text = raw
  for (const pattern of boilerplatePatterns) {
    const before = text
    text = text.replace(pattern, '\n')
    if (before !== text) {
      warnings.push('Sidtext från importvyn filtrerades bort innan parsern kördes.')
    }
  }

  return {
    text: text.replace(/\n{3,}/g, '\n\n').trim(),
    warnings: Array.from(new Set(warnings)),
  }
}

function looksLikeUiOnlyText(raw: string): boolean {
  const text = raw.trim()
  if (!text) return false
  const hasImportHeader = /Bulkimport och PDF-intag/i.test(text)
  const hasCustomerHeaders = /(?:personnummer|organisationsnummer|anläggnings|mätpunkts|email|e-post|kundtyp|customer_type)/i.test(text)
  const hasDelimiter = /[;\t,|]/.test(text)
  return hasImportHeader && !hasCustomerHeaders && !hasDelimiter
}

function splitPdfLines(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
}

function parsePdfPipeOrWhitespaceTable(text: string): ParsedCustomerImport | null {
  const lines = splitPdfLines(text)
  for (const delimiter of [';', '\t', '|', ',']) {
    const isHeader = (line: string) => line.split(delimiter).filter((cell) => KNOWN_FIELDS.has(normalizeHeader(cell))).length >= 2
    const start = lines.findIndex(isHeader)
    if (start < 0) continue
    const width = lines[start].split(delimiter).length
    const candidates = lines.slice(start + 1).filter((line) => line.includes(delimiter) && !isHeader(line))
    const fits = (line: string) => readDelimitedTable(line, delimiter).records[0]?.cells.length === width
    const body = candidates.filter(fits)
    if (!body.length) continue
    const parsed = parseDelimitedCustomerRows([lines[start], ...body].join('\n'))
    const skipped = candidates.length - body.length
    if (skipped) parsed.warnings.push(`${skipped} textrader i PDF-filen passade inte tabellen och lästes inte.`)
    return parsed
  }

  const headerIndex = lines.findIndex((line) =>
    /kund|namn|personnummer|org|e-post|email|anläggnings|mätpunkt|nätägare/i.test(line) &&
    /\s{2,}/.test(line)
  )

  if (headerIndex >= 0 && lines[headerIndex + 1]) {
    const headerParts = lines[headerIndex].split(/\s{2,}/).map(normalizeHeader)
    const rows = lines.slice(headerIndex + 1, headerIndex + 15)
      .map((line) => line.split(/\s{2,}/))
      .filter((cols) => cols.length >= Math.min(3, headerParts.length))
      .map((cols) => {
        const row: Record<string, string> = {}
        headerParts.forEach((header, index) => {
          if (header) row[header] = String(cols[index] ?? '').trim()
        })
        return row
      })
      .filter((row) => Object.values(row).some(Boolean))

    if (rows.length > 0) return { rows, warnings: [], sourceKind: 'pdf', rawText: text }
  }

  return null
}

function extractLabeledValue(text: string, labels: string[]): string {
  for (const label of labels) {
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}-])(?<!Faktura )${label}\\s*[:\\-]\\s*([^\\n\\r]+)`, 'iu')
    const match = text.match(pattern)
    if (match?.[1]?.trim()) return match[1].trim().replace(/\s{2,}.*/, '').trim()
  }
  return ''
}

function describesSeveralCustomers(text: string): boolean {
  return ['E-post|Email|Mail', 'Personnummer|Personnr|Orgnummer|Organisationsnummer'].some((labels) => {
    const found = Array.from(text.matchAll(new RegExp(`(?<![\\p{L}\\p{N}-])(?<!Faktura )(?:${labels})\\s*[:\\-]\\s*(\\S+)`, 'giu')))
    return new Set(found.map((match) => match[1].toLowerCase())).size > 1
  })
}

function normalizeAuthorizationStatus(value: string): string {
  const normalized = value.trim().toLowerCase()
  if (!normalized) return ''
  if (/signerad|signed|ja|yes/.test(normalized)) return 'signed'
  if (/skickad|sent/.test(normalized)) return 'sent'
  if (/utgången|utgangen|expired/.test(normalized)) return 'expired'
  if (/avvisad|revoked|återkallad|aterkallad/.test(normalized)) return 'revoked'
  if (/saknas|nej|missing|no/.test(normalized)) return 'missing'
  return normalized
}

export function parsePdfCustomerRows(buffer: Buffer): ParsedCustomerImport {
  const text = bestEffortPdfText(buffer)
  if (!text.trim() || text.replace(/\s/g, '').length < 40) {
    return {
      rows: [],
      warnings: [
        'PDF-filen verkar vara en bild/skannad PDF utan maskinläsbar text. Den stoppas i granskningsflödet och behöver extern OCR/AI-tolkning innan kundrader skapas.',
      ],
      sourceKind: 'pdf',
      rawText: text,
      parserVersion: CUSTOMER_IMPORT_PARSER_VERSION,
      ocrStatus: 'needs_ocr',
      documentAiPayload: {
        parserVersion: CUSTOMER_IMPORT_PARSER_VERSION,
        extractionMode: 'scanned_pdf_needs_ocr',
      },
    }
  }

  const table = parsePdfPipeOrWhitespaceTable(text)
  if (table?.rows.length) {
    return {
      ...table,
      rows: table.rows.map((row) => ({
        ...row,
        parser_source: 'pdf',
        parser_version: CUSTOMER_IMPORT_PARSER_VERSION,
      })),
      sourceKind: 'pdf',
      rawText: text,
      parserVersion: CUSTOMER_IMPORT_PARSER_VERSION,
      ocrStatus: 'table_extracted',
      warnings: [
        'PDF-tabell lästes maskinellt. Kontrollera förhandsgranskningen innan import.',
        ...(table.warnings ?? []),
      ],
      documentAiPayload: {
        parserVersion: CUSTOMER_IMPORT_PARSER_VERSION,
        extractionMode: 'pdf_text_table',
        rowCount: table.rows.length,
      },
    }
  }

  if (table?.warnings.length) {
    return {
      ...table, sourceKind: 'pdf', rawText: text, parserVersion: CUSTOMER_IMPORT_PARSER_VERSION, ocrStatus: 'needs_ocr',
      documentAiPayload: { parserVersion: CUSTOMER_IMPORT_PARSER_VERSION, extractionMode: 'pdf_table_conflict' },
    }
  }

  if (describesSeveralCustomers(text)) {
    return {
      rows: [],
      warnings: ['PDF-filen verkar gälla flera kunder. Dela upp den i en fil per kund eller använd en tabell.'],
      sourceKind: 'pdf', rawText: text, parserVersion: CUSTOMER_IMPORT_PARSER_VERSION, ocrStatus: 'needs_ocr',
      documentAiPayload: { parserVersion: CUSTOMER_IMPORT_PARSER_VERSION, extractionMode: 'pdf_several_customers' },
    }
  }

  const email = extractLabeledValue(text, ['E-post', 'Email', 'Mail']) || text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] || ''
  const phone = extractLabeledValue(text, ['Telefon', 'Mobil', 'Phone']) || text.match(/\b(?:\+46|0)\d[\d\s-]{6,}\b/)?.[0] || ''
  const identityNumber = extractLabeledValue(text, ['Personnummer', 'Personnr', 'Orgnummer', 'Organisationsnummer']) || text.match(/\b\d{6}[- ]?\d{4}\b/)?.[0] || ''
  const facilityId = extractLabeledValue(text, ['Anläggnings-ID', 'Anläggningsid', 'Facility ID']) || text.match(/\b735\d{15}\b/)?.[0] || ''
  const meterPointId = extractLabeledValue(text, ['Mätpunkts-ID', 'Mätpunktsid', 'Metering point']) || text.match(/\b(?:735|SE)\d{10,}\b/)?.[0] || ''
  const gridAreaCode = extractLabeledValue(text, ['Nätområde', 'Nätområdes-ID', 'Områdes-ID', 'Grid area'])
  const priceArea = (extractLabeledValue(text, ['Elområde', 'Prisområde', 'Price area']) || text.match(/\bSE[1-4]\b/i)?.[0] || '').toUpperCase()
  const gridOwnerName = extractLabeledValue(text, ['Nätägare', 'Grid owner'])
  const currentSupplierName = extractLabeledValue(text, ['Nuvarande elleverantör', 'Nuvarande leverantör', 'Current supplier'])
  const campaignName = extractLabeledValue(text, ['Kampanj', 'Campaign'])
  const contractOfferName = extractLabeledValue(text, ['Avtalsform', 'Avtal', 'Contract'])
  const bindingMonths = extractLabeledValue(text, ['Bindningstid'])
  const noticeMonths = extractLabeledValue(text, ['Uppsägningstid', 'Uppsagningstid'])
  const expectedStartDate = extractLabeledValue(text, ['Förväntat startdatum', 'Startdatum', 'Avtalsstart'])
  const authStatus = normalizeAuthorizationStatus(extractLabeledValue(text, ['Fullmakt', 'Fullmaktsstatus']))
  const customerConfirmation = extractLabeledValue(text, ['Kundbekräftelse', 'Kundbekraftelse'])
  const street = extractLabeledValue(text, ['Adress', 'Gata'])
  const postalCode = extractLabeledValue(text, ['Postnummer'])
  const city = extractLabeledValue(text, ['Ort', 'Stad'])
  const invoiceRecipient = extractLabeledValue(text, ['Fakturamottagare', 'Invoice recipient'])
  const invoiceEmail = extractLabeledValue(text, ['Faktura-e-post', 'Faktura e-post', 'Invoice email'])
  const invoiceReference = extractLabeledValue(text, ['Fakturareferens', 'Invoice reference', 'Referens'])
  const billingStreet = extractLabeledValue(text, ['Fakturaadress', 'Billing address'])
  const billingPostalCode = extractLabeledValue(text, ['Faktura postnummer', 'Billing postal code'])
  const billingCity = extractLabeledValue(text, ['Faktura ort', 'Billing city'])
  const consolidatedInvoice = /samlingsfaktura\s*[:\-]\s*(ja|yes|true)/i.test(text) ? 'true' : ''
  const name = extractLabeledValue(text, ['Namn', 'Kundnamn', 'Customer'])
  const [firstName, ...lastNameParts] = name.split(/\s+/).filter(Boolean)

  const isOrg = /org/i.test(text) || /\b(AB|HB|KB|BRF)\b/i.test(name)
  const row: Record<string, string> = {
    parser_source: 'pdf',
    parser_version: CUSTOMER_IMPORT_PARSER_VERSION,
    customer_type: isOrg ? 'business' : 'private',
    first_name: isOrg ? '' : firstName || '',
    last_name: isOrg ? '' : lastNameParts.join(' '),
    company_name: isOrg ? name : '',
    email,
    phone,
    personal_number: isOrg ? '' : identityNumber,
    org_number: isOrg ? identityNumber : '',
    facility_id: facilityId,
    meter_point_id: meterPointId && meterPointId !== facilityId ? meterPointId : '',
    grid_area_code: gridAreaCode,
    grid_owner_name: gridOwnerName,
    price_area_code: priceArea,
    current_supplier_name: currentSupplierName,
    campaign_name: campaignName,
    contract_offer_name: contractOfferName,
    binding_months: bindingMonths.replace(/\D/g, ''),
    notice_months: noticeMonths.replace(/\D/g, ''),
    expected_start_date: expectedStartDate,
    authorization_status: authStatus,
    customer_confirmation_status: customerConfirmation ? 'confirmed' : '',
    street,
    postal_code: postalCode,
    city,
    country: 'SE',
    invoice_recipient: invoiceRecipient,
    invoice_email: invoiceEmail,
    invoice_reference: invoiceReference,
    billing_street: billingStreet,
    billing_postal_code: billingPostalCode,
    billing_city: billingCity,
    billing_country: 'SE',
    billing_address_same_as_site: billingStreet ? '' : 'true',
    consolidated_invoice: consolidatedInvoice,
  }

  const extractedValues = Object.entries(row).filter(
    ([key, value]) => !['parser_source', 'parser_version', 'country', 'billing_country', 'billing_address_same_as_site'].includes(key) && Boolean(value)
  )

  return {
    rows: extractedValues.length > 0 ? [row] : [],
    warnings: [
      extractedValues.length > 0
        ? 'PDF-underlag kunde inte läsas som tabell. En AI/OCR-granskningsrad skapades från hittade nyckelvärden. Kontrollera saknade fält innan import.'
        : 'PDF-underlag innehöll text men inga säkra kundfält hittades. Skicka underlaget vidare till manuell AI/OCR-granskning.',
    ],
    sourceKind: 'pdf',
    rawText: text,
    parserVersion: CUSTOMER_IMPORT_PARSER_VERSION,
    ocrStatus: extractedValues.length > 0 ? 'ai_review_ready' : 'needs_ocr',
    documentAiPayload: {
      parserVersion: CUSTOMER_IMPORT_PARSER_VERSION,
      extractionMode: 'pdf_labeled_fields',
      extractedFields: extractedValues.map(([key]) => key),
      rawTextSample: text.slice(0, 4000),
    },
  }
}

export async function parseCustomerImportFormData(formData: FormData): Promise<ParsedCustomerImport> {
  const file = formData.get('bulkFile')
  const upload = file && typeof file === 'object' && 'arrayBuffer' in file && 'size' in file
    ? (file as File)
    : null

  if (upload && upload.size > 0) {
    const buffer = Buffer.from(await upload.arrayBuffer())
    const name = upload.name.toLowerCase()
    if (name.endsWith('.xlsx')) return parseXlsxCustomerRows(buffer)
    if (name.endsWith('.xls')) {
      return {
        rows: [],
        warnings: ['Äldre .xls-format stöds inte fullt ut. Exportera till .xlsx eller CSV innan import.'],
        sourceKind: 'excel',
      }
    }
    if (name.endsWith('.pdf')) return parsePdfCustomerRows(buffer)
    return parseDelimitedCustomerRows(buffer.toString('utf8'))
  }

  const raw = String(formData.get('bulkPayload') ?? '').trim()
  return parseDelimitedCustomerRows(raw)
}
