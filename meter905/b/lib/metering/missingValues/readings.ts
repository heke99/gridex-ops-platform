import { createHash } from 'node:crypto'
import { canonicalUtiltsDecimal, sumUtiltsDecimals, utiltsEnergyQuantityKwh } from '@/lib/ediel/utilts/exactDecimal'
import { isValidSwedishFacilityId } from '@/lib/identity/swedish'
import { stockholmDateTimeInputToUtc, strictIsoDate } from '@/lib/time/stockholm'
import { workbookRows } from './readingsWorkbook'

/** One authenticated request, one file, one point and one continuous Swedish date range.
 * The caller resolves the company, point, direction, capacity and pending request from its
 * own records. Linking mail, detecting replies across files and publishing are separate. */
export type ReadingsInput = {
  fileName: string
  bytes: Uint8Array
  meteringPointId: string
  from: string
  toExclusive: string
  resolution: 'hour' | 'quarter'
  maxKWhPerInterval?: string | number | null
  decimalSeparator?: ',' | '.'
  expectedUnit?: 'kWh' | 'MWh'
}
export type Reading = { row: number; start: string; end: string; kWh: string }
export type ReadingsResult = {
  ok: true
  readings: Reading[]
  fileSha256: string
  format: 'csv' | 'xlsx'
  unit: 'kWh' | 'MWh'
  sheet: string | null
} | { ok: false; issues: { code: string; message: string; row?: number }[] }

const headers = ['Anläggnings-ID', 'Från', 'Till', 'Värde', 'Enhet']
// Same byte and cell budgets as manualMailDocumentParser. No business default for capacity.
const maxRows = 4000

function review(code: string, message: string, row?: number): ReadingsResult {
  return { ok: false, issues: [{ code, message, ...(row == null ? {} : { row }) }] }
}

// A fixed five-column dialect. No multi-line fields, skipped rows, comments or auto-typing.
function csvRows(bytes: Uint8Array) {
  const csv = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/\r?\n$/, '')
  if (/\r(?!\n)/.test(csv) || csv.length > maxRows * 512) throw Error()
  const delimiter = csv.slice(0, 100).split(/\r?\n/)[0].includes(';') ? ';' : ','
  const rows: string[][] = []
  // None of the five fields may contain a quote or newline. Quotes can
  // delimit a decimal comma even when the file delimiter itself is a comma.
  const token = delimiter === ';' ? /(?:"([^"]*)"|([^";]*));/y : /(?:"([^"]*)"|([^",]*)),/y
  const lines = csv.split(/\r?\n/, maxRows + 1)
  if (lines.length > maxRows) throw Error()
  for (const line of lines) {
    if (line.length > 512) throw Error()
    const source = line + delimiter
    token.lastIndex = 0
    const fields = headers.map(() => {
      const match = token.exec(source)
      if (!match) throw Error()
      return match[1] ?? match[2]
    })
    if (token.lastIndex !== source.length) throw Error()
    rows.push(fields)
  }
  return { rows, sheet: null }
}

// Both the clock reading and a stated UTC offset must describe Stockholm.
// The repeated hour is accepted only with its correct explicit offset.
function instant(value: string) {
  const match = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(?::00)?(?:\+0([12]):00)?$/.exec(value)
  if (!match) throw Error()
  return stockholmDateTimeInputToUtc(match[1] + 'T' + match[2], match[3] ? String(Number(match[3]) * 60) : null)
}
function midnight(day: string) {
  if (day !== strictIsoDate(day)) throw Error()
  return Date.parse(instant(day + 'T00:00'))
}

export function parseMissingValuesReadings(input: ReadingsInput): ReadingsResult {
  if (!input || typeof input.meteringPointId !== 'string' || !/^\d{18}$/.test(input.meteringPointId)
    || !isValidSwedishFacilityId(input.meteringPointId)) {
    return review('point', 'Kontrollera beställningens anläggnings-id.')
  }
  const cap = input.maxKWhPerInterval
  if (!(typeof cap === 'string' || typeof cap === 'number' && Number.isFinite(cap) && cap <= Number.MAX_SAFE_INTEGER)
    || !/^\d{1,15}(?:\.\d{1,12})?$/.test(String(cap)) || canonicalUtiltsDecimal(String(cap)) === '0') {
    return review('capacity', 'Kontrollera högsta rimliga kWh per intervall för anläggningen.')
  }
  const limit = canonicalUtiltsDecimal(String(cap))
  let begin: number, finish: number
  const step = input.resolution === 'hour' ? 3600000 : input.resolution === 'quarter' ? 900000 : 0
  try {
    begin = midnight(input.from)
    finish = midnight(input.toExclusive)
    const count = (finish - begin) / step
    if (!Number.isInteger(count) || count < 1 || count >= maxRows) throw Error()
  } catch {
    return review('period', 'Kontrollera beställd period och mätintervall.')
  }
  let separator = input.decimalSeparator
  if (separator !== undefined && separator !== '.' && separator !== ',') {
    return review('decimal', 'Ange ett entydigt decimaltecken.')
  }
  const extension = typeof input.fileName === 'string' && /\.([a-z0-9]+)$/i.exec(input.fileName)?.[1]?.toLowerCase()
  if ((extension !== 'csv' && extension !== 'xlsx') || !(input.bytes instanceof Uint8Array)
    || !input.bytes.byteLength || input.bytes.byteLength > 4 * 1024 * 1024) {
    return review('file', 'Kontrollera filen. Bara CSV i UTF-8 och vanliga XLSX-filer kan läsas automatiskt.')
  }
  const bytes = Buffer.from(input.bytes)
  let parsed: { rows: (string | number)[][]; sheet: string | null }
  try {
    parsed = extension === 'csv' ? csvRows(bytes) : workbookRows(bytes, maxRows)
  } catch {
    return review('format', 'Filen kan inte läsas entydigt. Kontrollera originalets format, blad och celler.')
  }
  const [header, ...data] = parsed.rows
  if (!header || header.length !== headers.length || headers.some((h, i) => h !== header[i])) {
    return review('columns', 'Använd kolumnerna Anläggnings-ID, Från, Till, Värde och Enhet i den ordningen.', 1)
  }

  let unit: 'kWh' | 'MWh' | undefined
  const intervals = new Map<number, Reading>()
  for (const [index, fields] of data.entries()) {
    const row = index + 2
    const [point, from, to, energy, u] = fields
    if (point !== input.meteringPointId) return review('point', 'Anläggnings-id stämmer inte med beställningen.', row)
    if ((u !== 'kWh' && u !== 'MWh') || (unit && unit !== u)
      || (input.expectedUnit !== undefined && input.expectedUnit !== u)) {
      return review('unit', 'Kontrollera att enheten är den beställda och samma på alla rader, kWh eller MWh.', row)
    }
    unit = u
    let start: string, end: string
    try {
      if (typeof from !== 'string' || typeof to !== 'string') throw Error()
      start = instant(from)
      end = instant(to)
    } catch {
      return review('time', 'Kontrollera svensk tid. När en timme återkommer krävs +02:00 eller +01:00.', row)
    }
    const ms = Date.parse(start)
    if (ms < begin || ms >= finish || (ms - begin) % step || Date.parse(end) - ms !== step) {
      return review('period', 'Intervallet följer inte beställningens period eller tidsindelning.', row)
    }
    if (intervals.has(ms)) return review('duplicate', 'Det finns flera värden för samma intervall.', row)

    const literal = String(energy)
    if (!/^(?:0|[1-9]\d{0,14})(?:[.,]\d{1,12})?$/.test(literal)) {
      return review('quantity', 'Värdet måste vara ett icke-negativt decimaltal utan tusentalsavgränsare.', row)
    }
    const mark = literal.includes(',') ? ',' : literal.includes('.') ? '.' : undefined
    if (mark && typeof energy === 'string') {
      if ((separator && mark !== separator) || (!input.decimalSeparator && /^[1-9]\d{0,2}[.,]\d{3}$/.test(literal))) {
        return review('decimal', 'Decimaltecknet är oklart eller varierar mellan raderna.', row)
      }
      separator = mark
    }
    const kWh = utiltsEnergyQuantityKwh(canonicalUtiltsDecimal(literal, mark), unit.toUpperCase())
    if (kWh == null || (kWh !== '0' && sumUtiltsDecimals([limit, '-' + kWh]).startsWith('-'))) {
      return review('capacity', 'Värdet överstiger anläggningens gräns för intervallet.', row)
    }
    intervals.set(ms, { start, end, row, kWh })
  }
  // With unique aligned and bounded intervals, this also proves there is no gap.
  if (!unit || intervals.size !== (finish - begin) / step) {
    return review('gap', 'Alla begärda intervall finns inte med. Kontrollera luckorna innan något sparas.')
  }
  return { ok: true, format: extension, sheet: parsed.sheet, unit, fileSha256: createHash('sha256').update(bytes).digest('hex'),
    readings: Array.from(intervals.values()).sort((a, b) => a.start.localeCompare(b.start)) }
}
