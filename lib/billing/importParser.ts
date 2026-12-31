import { firstTextLine, readDelimitedTable } from '@/lib/import/delimitedText'

export type BillingImportIssue = {
  code: string
  severity: 'error' | 'warning' | 'info'
  title: string
  description: string
}

export type BillingImportRow = {
  rowNumber: number
  raw: Record<string, string>
  customerId: string | null
  siteId: string | null
  meteringPointId: string | null
  sourceRequestId: string | null
  gridOwnerId: string | null
  underlayYear: number | null
  underlayMonth: number | null
  status: 'pending' | 'received' | 'validated' | 'exported' | 'failed'
  totalKwh: number | null
  totalSekExVat: number | null
  currency: string
  sourceSystem: string
  issues: BillingImportIssue[]
}

export type BillingImportParseResult = {
  rows: BillingImportRow[]
  issues: BillingImportIssue[]
  delimiter: ';' | ',' | '\t'
}

function normalizeHeader(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^\uFEFF/, '')
    .replace(/[\s-]+/g, '_')
}

function detectDelimiter(firstLine: string): ';' | ',' | '\t' {
  const semicolonCount = (firstLine.match(/;/g) ?? []).length
  const commaCount = (firstLine.match(/,/g) ?? []).length
  const tabCount = (firstLine.match(/\t/g) ?? []).length

  if (tabCount > semicolonCount && tabCount > commaCount) return '\t'
  if (commaCount > semicolonCount) return ','
  return ';'
}

function pick(raw: Record<string, string>, keys: string[]): string | null {
  for (const key of keys) {
    const value = raw[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return null
}

function numberOrNull(value: string | null): number | null {
  if (!value) return null
  const normalized = value.replace(/\s/g, '').replace(',', '.')
  return /^[-+]?\d+(?:\.\d+)?$/.test(normalized) ? Number(normalized) : null
}

function intOrNull(value: string | null): number | null {
  return value && /^\d+$/.test(value) ? Number(value) : null
}

/** Olika värden i kolumner som betyder samma sak får aldrig väljas tyst. */
function hasConflict(raw: Record<string, string>, keys: string[]): boolean {
  return new Set(keys.map((key) => raw[key]?.trim()).filter(Boolean)).size > 1
}

const CUSTOMER_COLUMNS = ['customer_id', 'kund_id', 'customerid']
const METERING_POINT_COLUMNS = ['metering_point_id', 'meter_point_id', 'mätpunkt_id', 'anlaggningsid', 'anläggningsid']
const SITE_COLUMNS = ['site_id', 'customer_site_id', 'anläggning_id']
const REQUEST_COLUMNS = ['source_request_id', 'request_id']
const GRID_OWNER_COLUMNS = ['grid_owner_id', 'nätägare_id', 'natagare_id']
const YEAR_COLUMNS = ['underlay_year', 'year', 'år', 'period_year']
const MONTH_COLUMNS = ['underlay_month', 'month', 'månad', 'period_month']
const KWH_COLUMNS = ['total_kwh', 'kwh', 'consumption_kwh', 'förbrukning_kwh']
const AMOUNT_COLUMNS = ['total_sek_ex_vat', 'amount_ex_vat', 'belopp_ex_moms', 'sek_ex_vat']

function normalizeStatus(value: string | null): BillingImportRow['status'] {
  const normalized = String(value ?? '').trim().toLowerCase()
  if (normalized === 'validated' || normalized === 'exported' || normalized === 'failed' || normalized === 'pending') return normalized
  return 'received'
}

export function parseBillingUnderlayText(input: string): BillingImportParseResult {
  const delimiter = detectDelimiter(firstTextLine(input))
  const { records, unclosedQuoteLine } = readDelimitedTable(input, delimiter)
  if (unclosedQuoteLine !== null) {
    return { rows: [], delimiter, issues: [{
      code: 'unclosed_quote', severity: 'error', title: 'Citattecken saknar slut',
      description: `Citattecknet på rad ${unclosedQuoteLine} avslutas aldrig. Rätta filen och ladda upp den igen.`,
    }] }
  }

  const issues: BillingImportIssue[] = []
  if (records.length < 2) {
    return {
      rows: [],
      delimiter: ';',
      issues: [{
        code: 'empty_import',
        severity: 'error',
        title: 'Importfilen saknar datarader',
        description: 'Lägg till rubrikrad och minst en rad med faktureringsunderlag.',
      }],
    }
  }

  const headers = records[0].cells.map(normalizeHeader)
  const repeated = headers.filter((header, index) => header && headers.indexOf(header) !== index)
  if (repeated.length) {
    return { rows: [], delimiter, issues: [{
      code: 'duplicate_column', severity: 'error', title: 'Samma kolumn finns flera gånger',
      description: `Kolumnen ${[...new Set(repeated)].join(', ')} finns flera gånger i filen. Behåll bara en och ladda upp filen igen.`,
    }] }
  }
  const rows: BillingImportRow[] = []

  for (const { line, cells } of records.slice(1)) {
    const raw: Record<string, string> = {}
    headers.forEach((header, cellIndex) => {
      raw[header] = cells[cellIndex] ?? ''
    })

    const customerId = pick(raw, CUSTOMER_COLUMNS)
    const meteringPointId = pick(raw, METERING_POINT_COLUMNS)
    const underlayYear = intOrNull(pick(raw, YEAR_COLUMNS))
    const underlayMonth = intOrNull(pick(raw, MONTH_COLUMNS))
    const totalKwh = numberOrNull(pick(raw, KWH_COLUMNS))
    const totalSekExVat = numberOrNull(pick(raw, AMOUNT_COLUMNS))
    const rowIssues: BillingImportIssue[] = []

    for (const [columns, label] of [[CUSTOMER_COLUMNS, 'kund'], [METERING_POINT_COLUMNS, 'mätpunkt'], [SITE_COLUMNS, 'anläggning'], [GRID_OWNER_COLUMNS, 'nätägare'], [REQUEST_COLUMNS, 'källärende'],
      [YEAR_COLUMNS, 'år'], [MONTH_COLUMNS, 'månad'], [KWH_COLUMNS, 'förbrukning'], [AMOUNT_COLUMNS, 'belopp']] as const) {
      if (hasConflict(raw, columns)) rowIssues.push({
        code: 'column_conflict', severity: 'error', title: 'Olika värden för samma uppgift',
        description: `Rad ${line} har olika värden för ${label} i flera kolumner. Behåll bara en kolumn.`,
      })
    }
    if (cells.slice(headers.length).some(Boolean)) rowIssues.push({
      code: 'too_many_columns', severity: 'error', title: 'För många kolumner',
      description: `Rad ${line} har fler kolumner än rubrikraden. Kontrollera avgränsare och decimaltecken.`,
    })
    for (const [value, columns, label] of [[totalKwh, KWH_COLUMNS, 'Förbrukningen'], [totalSekExVat, AMOUNT_COLUMNS, 'Beloppet']] as const) {
      const text = pick(raw, columns)
      if (text && value === null) rowIssues.push({
        code: 'number_invalid', severity: 'error', title: 'Talet går inte att läsa',
        description: `${label} "${text}" på rad ${line} är inte ett giltigt tal. Skriv till exempel 1234,56.`,
      })
    }

    if (!customerId) {
      rowIssues.push({
        code: 'customer_id_missing',
        severity: 'error',
        title: 'Kund saknas',
        description: 'Raden måste innehålla kundens id för att kunna importeras säkert.',
      })
    }

    if (!underlayYear || underlayYear < 2000 || underlayYear > 2100 || !underlayMonth || underlayMonth < 1 || underlayMonth > 12) {
      rowIssues.push({
        code: 'period_missing',
        severity: 'error',
        title: 'Period saknas eller är fel',
        description: 'Ange år med fyra siffror och månad 1 till 12.',
      })
    }

    if (totalKwh === null) {
      rowIssues.push({
        code: 'kwh_missing',
        severity: 'warning',
        title: 'kWh saknas',
        description: 'Raden importeras men stoppas tills förbrukningen är ifylld.',
      })
    }

    if (totalSekExVat === null) {
      rowIssues.push({
        code: 'amount_missing',
        severity: 'warning',
        title: 'Belopp saknas',
        description: 'Raden importeras men behöver prismotor eller manuell komplettering.',
      })
    }

    rows.push({
      rowNumber: line,
      raw,
      customerId,
      siteId: pick(raw, SITE_COLUMNS),
      meteringPointId,
      sourceRequestId: pick(raw, REQUEST_COLUMNS),
      gridOwnerId: pick(raw, GRID_OWNER_COLUMNS),
      underlayYear,
      underlayMonth,
      status: rowIssues.some((issue) => issue.severity === 'error') ? 'failed' : normalizeStatus(pick(raw, ['status'])),
      totalKwh,
      totalSekExVat,
      currency: pick(raw, ['currency', 'valuta']) ?? 'SEK',
      sourceSystem: pick(raw, ['source_system', 'källa', 'source']) ?? 'billing_import',
      issues: rowIssues,
    })
  }

  return { rows, issues, delimiter }
}
