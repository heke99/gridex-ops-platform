import { crc32, inflateRawSync } from 'node:zlib'
import { XMLParser } from 'fast-xml-parser'
import { canonicalUtiltsDecimal } from '@/lib/ediel/utilts/exactDecimal'

// Restricted OOXML table. Read cell literals, never calculated caches, rendered strings
// or a second automatically selected sheet. Unsupported workbooks go to manual review.
function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('metering_workbook_requires_review')
}

// Same central/local directory, inflation and CRC checks as manualMailDocumentParserWorker.
// Read only the original, verified buffers. No filesystem extraction, external resources
// or general-purpose workbook interpreter.
function workbookParts(bytes: Buffer) {
  const end = bytes.length - 22
  const u16 = (offset: number) => bytes.readUInt16LE(offset)
  const u32 = (offset: number) => bytes.readUInt32LE(offset)
  check(end > 0 && u32(end) === 0x06054b50 && !u16(end + 20) && !u32(end + 4))
  const count = u16(end + 10), directory = u32(end + 16)
  check(count > 0 && count <= 32 && count === u16(end + 8) && directory + u32(end + 12) === end)
  const parts = new Map<string, string>()
  let remaining = 16 * 1024 * 1024
  let cursor = directory
  const ranges: [number, number][] = []
  for (let i = 0; i < count; i++) {
    check(cursor + 46 < end && u32(cursor) === 0x02014b50)
    const flags = u16(cursor + 8), method = u16(cursor + 10)
    const packed = u32(cursor + 20), size = u32(cursor + 24), length = u16(cursor + 28)
    const local = u32(cursor + 42), next = cursor + 46 + length + u16(cursor + 30) + u16(cursor + 32)
    check(next <= end && length && !(flags & ~0x806) && [0, 8].includes(method) && !u16(cursor + 34))
    const name = bytes.toString('utf8', cursor + 46, cursor + 46 + length)
    check(!parts.has(name) && /^(?:\[Content_Types\]\.xml|_rels\/\.rels|docProps\/(?:core|app)\.xml|xl\/(?:_rels\/workbook\.xml\.rels|(?:workbook|styles|metadata|sharedStrings|theme\/theme1|worksheets\/sheet1)\.xml))$/.test(name))
    check(local + 30 < directory && u32(local) === 0x04034b50 && u16(local + 6) === flags
      && u16(local + 8) === method && u16(local + 26) === length
      && u32(local + 14) === u32(cursor + 16) && u32(local + 18) === packed && u32(local + 22) === size)
    const start = local + 30 + length + u16(local + 28)
    check(size > 0 && size <= remaining && start + packed <= directory
      && bytes.toString('utf8', local + 30, local + 30 + length) === name)
    const source = bytes.subarray(start, start + packed)
    const body = method === 0 ? source : inflateRawSync(source, { maxOutputLength: size })
    check(body.length === size && crc32(body) === u32(cursor + 16))
    remaining -= size
    ranges.push([local, start + packed])
    const text = new TextDecoder('utf-8', { fatal: true }).decode(body)
    check(!text.includes(String.fromCharCode(0)) && !/<!|TargetMode\s*=|externalLink/i.test(text))
    parts.set(name, text)
    cursor = next
  }
  ranges.sort(([a], [b]) => a - b)
  check(cursor === end && ranges.every(([start, finish], i) =>
    start === (i ? ranges[i - 1][1] : 0) && finish <= directory) && ranges[ranges.length - 1][1] === directory)
  check(parts.has('_rels/.rels'))
  return parts
}

type Node = Record<string, unknown>
function node(value: unknown): Node {
  check(value && typeof value === 'object' && !Array.isArray(value))
  return value as Node
}
function list(value: unknown): Node[] {
  return (Array.isArray(value) ? value : [value]).map(node)
}

// Numeric Excel dates are local civil times in the 1900 system. Accept
// only an explicit full date + time format and an exact minute, allowing
// for the floating-point representation of day fractions (< 0.01 ms).
function excelTime(value: string) {
  check(/^\d{5}(?:\.\d{1,15})?$/.test(value))
  const serial = Number(value)
  const minutes = Math.round(serial * 1440)
  check(Math.abs(minutes - serial * 1440) * 60000 < 0.01)
  return new Date(Date.UTC(1899, 11, 30) + minutes * 60000).toISOString().slice(0, 16)
}

function cellValue(cell: Node, strings: unknown[], col: number, formats: string[]) {
  const kind = cell['@_t'] ?? 'n'
  const style = cell['@_s'] ?? '0'
  check(typeof style === 'string' && /^\d+$/.test(style))
  const format = formats[Number(style)]
  check(Object.keys(cell).every(key => ['@_r', '@_t', '@_s', kind === 'inlineStr' ? 'is' : 'v'].includes(key)))
  const v = kind === 'inlineStr' ? node(cell.is).t : cell.v
  check(typeof v === 'string' && v.length <= 96)
  if (col === 1 || col === 2) {
    if (kind === 'n' && format && /^yyyy-mm-dd hh:mm(?::ss)?$/i.test(format)) return excelTime(v)
  }
  check(format === 'General' || (format === '@' && kind !== 'n'))
  if (kind === 's') {
    const s = strings[Number(v)]
    check(/^(?:0|[1-9]\d*)$/.test(v) && typeof s === 'string' && s.length <= 96)
    return s
  }
  if (kind === 'str' || kind === 'inlineStr') return v
  // Excel numbers cannot safely preserve 18-digit ids.
  check(col === 3 && kind === 'n' && /^\d{1,15}(?:\.\d{1,12})?$/.test(v))
  const n = Number(v)
  check(canonicalUtiltsDecimal(v) === String(n) && String(n).replace('.', '').length <= 15)
  return n
}

export function workbookRows(bytes: Buffer, maxRows: number) {
  const parts = workbookParts(bytes)
  const parser = new XMLParser({ ignoreAttributes: false, processEntities: false,
    parseTagValue: false, trimValues: false, maxNestedTags: 32, strictReservedNames: true })
  const xml = (name: string): Node => {
    const text = parts.get(name)
    check(text && text.length <= 4 * 1024 * 1024 && !/\b(?:hidden|zeroHeight)\s*=\s*["'](?:1|true)["']/i.test(text))
    check(text.split('<', 100001).length <= 100000)
    return node(parser.parse(text, true))
  }
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const overrides = list(node(xml('[Content_Types].xml').Types).Override)
    .filter(x => x['@_PartName'] === '/xl/workbook.xml')
  check(overrides.length === 1 && overrides[0]['@_ContentType'] ===
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml')
  const book = node(xml('xl/workbook.xml').workbook)
  if (book.workbookPr) check(['0', 'false', undefined].includes(node(book.workbookPr)['@_date1904'] as string))
  const styles = node(xml('xl/styles.xml').styleSheet)
  const custom = styles.numFmts ? list(node(styles.numFmts).numFmt) : []
  const definitions = new Map<string, string>([['0', 'General'], ['49', '@']])
  for (const row of custom) {
    const id = row['@_numFmtId'], value = row['@_formatCode']
    check(typeof id === 'string' && typeof value === 'string' && !definitions.has(id))
    definitions.set(id, value)
  }
  const formats = list(node(styles.cellXfs).xf).map(x => definitions.get(String(x['@_numFmtId'] ?? '0')) ?? '')
  const page = node(node(book.sheets).sheet)
  const sheet = page['@_name']
  check(book['@_xmlns'] === main && typeof sheet === 'string' && sheet.length && sheet.length <= 31
    && (!page['@_state'] || page['@_state'] === 'visible') && typeof page['@_r:id'] === 'string')
  const rels = list(node(xml('xl/_rels/workbook.xml.rels').Relationships).Relationship)
  const targets = rels.filter(r => r['@_Id'] === page['@_r:id'])
  check(targets.length === 1 && targets[0]['@_Target'] === 'worksheets/sheet1.xml'
    && String(targets[0]['@_Type']).endsWith('/worksheet'))
  const strings = parts.has('xl/sharedStrings.xml')
    ? list(node(xml('xl/sharedStrings.xml').sst).si).map(item => item.t) : []
  const ws = node(xml('xl/worksheets/sheet1.xml').worksheet)
  check(ws['@_xmlns'] === main && !['mergeCells', 'autoFilter', 'conditionalFormatting', 'hyperlinks', 'drawing', 'extLst']
    .some(k => k in ws))
  const data = node(ws.sheetData)
  check(Object.keys(data).every(key => key === 'row'))
  const lines = list(data.row)
  check(lines.length <= maxRows)
  const rows = lines.map((row, i) => {
    const cells = list(row.c)
    check(row['@_r'] === String(i + 1) && cells.length === 5)
    return cells.map((cell, j) => {
      check(cell['@_r'] === 'ABCDE'[j] + (i + 1))
      return cellValue(cell, strings, j, formats)
    })
  })
  return { sheet, rows }
}
