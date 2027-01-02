import { createHash } from 'node:crypto'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'

/** comma: cellerna är åtskilda med kommatecken, så ett decimalkomma kan ha delat ett värde. */
export type MeteringTable = { name: string; rows: string[][]; comma?: boolean }
export type MeteringFile = { kind: 'table'; tables: MeteringTable[] } | { kind: 'unreadable'; reason: string }
export type MailAttachment = { mimePart: number | null; filename: string; contentType: string; sha256: string; contentBase64: string }

const LIMITS = Object.freeze({ fileBytes: 4 * 1024 * 1024, cells: 200_000, rows: 40_000, columns: 40, sheets: 5, archiveBytes: 48 * 1024 * 1024, milliseconds: 20_000 })
const unreadable = (reason: string): MeteringFile => ({ kind: 'unreadable', reason })

function csv(bytes: Buffer): MeteringFile {
  let text: string
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes) } catch { text = new TextDecoder('windows-1252').decode(bytes) }
  if (text.includes('\0')) return unreadable('Filens text går inte att läsa.')
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)
  if (lines.length > LIMITS.rows) return unreadable('Filen är för stor för att läsas automatiskt.')
  // Ett kommatecken kan vara ett decimaltecken. Semikolon och tabb går därför före.
  const separator = lines.some(line => line.includes(';')) ? ';' : lines.some(line => line.includes('\t')) ? '\t' : ','
  const rows = lines.map(line => {
    const cells: string[] = ['']
    let quoted = false
    for (let i = 0; i < line.length; i += 1) {
      const char = line[i]
      if (char === '"') { if (quoted && line[i + 1] === '"') { cells[cells.length - 1] += '"'; i += 1 } else quoted = !quoted }
      else if (char === separator && !quoted) cells.push('')
      else cells[cells.length - 1] += char
    }
    return cells.map(cell => cell.trim())
  })
  if (rows.some(row => row.length > LIMITS.columns)) return unreadable('Filen har för många kolumner.')
  return { kind: 'table', tables: [{ name: 'CSV', rows, ...(separator === ',' ? { comma: true } : {}) }] }
}

/** Bara oförändrade originalbytes. Excel öppnas i samma skyddade läsare som övriga mejlbilagor. */
export async function readMeteringFile(file: MailAttachment): Promise<MeteringFile> {
  const bytes = Buffer.from(file.contentBase64, 'base64')
  if (!bytes.length || bytes.length > LIMITS.fileBytes) return unreadable('Filen är tom eller för stor.')
  if (createHash('sha256').update(bytes).digest('hex') !== file.sha256) return unreadable('Filen stämmer inte med originalet i mejlet.')
  const excel = bytes.length > 8 && (bytes.readUInt32LE(0) === 0x04034b50 || bytes.subarray(0, 8).toString('hex') === 'd0cf11e0a1b11ae1')
  if (bytes.subarray(0, 5).toString('ascii') === '%PDF-') return unreadable('Värden i en PDF läses inte in automatiskt. Öppna filen och be nätägaren om en Excel- eller CSV-fil om värdena behövs i systemet.')
  if (!excel) return /\.csv$/i.test(file.filename) || /^text\/csv/i.test(file.contentType) ? csv(bytes) : unreadable('Filtypen kan inte läsas in automatiskt. Öppna filen och läs den.')
  if (/\.(?:xlsm|xlsb|xlam|xltm)$/i.test(file.filename)) return unreadable('Filen innehåller makron och öppnas inte.')
  // Ett avbrott måste lämna svaret oläst för nästa körning. Det får
  // inte bli ett filavslag eller en begäran om ny fil hos nätägaren.
  return new Promise((resolve, reject) => {
    let done = false
    let worker: Worker | undefined
    const finish = (result?: MeteringFile) => {
      if (done) return
      done = true
      clearTimeout(timer)
      void worker?.terminate().catch(() => undefined)
      if (result) resolve(result)
      else reject(Object.assign(new Error('Systemet kunde inte läsa bilagan. Ett nytt försök görs automatiskt.'), { code: 'metering_reader_unavailable' }))
    }
    const data = Uint8Array.from(bytes)
    const timer = setTimeout(() => finish(), LIMITS.milliseconds)
    try {
      worker = new Worker(join(process.cwd(), 'lib/inbound-mail/manualMailDocumentParserWorker.cjs'), {
        workerData: { mode: 'metering_table', documents: [{ bytes: data }], manifest: [], limits: LIMITS }, transferList: [data.buffer as ArrayBuffer],
        resourceLimits: { maxOldGenerationSizeMb: 256, maxYoungGenerationSizeMb: 32, stackSizeMb: 4 },
      })
    } catch { finish(); return }
    worker.once('message', (value: { status?: string; tables?: MeteringTable[]; reasons?: string[] }) => {
      if (value?.status === 'completed' && Array.isArray(value.tables)) return finish({ kind: 'table', tables: value.tables })
      if (value?.status !== 'needs_review' || !Array.isArray(value.reasons) || !value.reasons.length
        || value.reasons.includes('document_parse_failed')) return finish()
      finish(unreadable(value?.reasons?.includes('document_macros_unsupported') ? 'Filen innehåller makron och öppnas inte.'
        : value?.reasons?.some(reason => /external|formula/.test(reason)) ? 'Filen hämtar värden från andra filer och kan inte läsas säkert.' : 'Filen går inte att läsa säkert. Öppna den och kontrollera.'))
    })
    worker.once('error', () => finish())
    worker.once('exit', () => finish())
  })
}
