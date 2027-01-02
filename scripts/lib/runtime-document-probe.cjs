/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict')
const { Worker } = require('node:worker_threads')
const { once } = require('node:events')
const XLSX = require('xlsx')
const { PDFDocument } = require('pdf-lib')
async function probe() {
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['Mätning', 'kWh'], ['Januari', '12']]), 'Test')
  const bytes = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' })
  const worker = new Worker('./lib/inbound-mail/manualMailDocumentParserWorker.cjs', { workerData: {
    documents: [{ bytes }], manifest: [], mode: 'metering_table',
    limits: { cells: 100, rows: 20, columns: 20, sheets: 2, archiveBytes: 1048576 },
  } })
  const [message] = await once(worker, 'message')
  assert.equal(message.status, 'completed')
  assert.equal(message.tables[0].rows[1][1], '12')
  const pdf = await PDFDocument.create()
  pdf.addPage()
  assert.equal((await PDFDocument.load(await pdf.save())).getPageCount(), 1)
  const sharp = require('sharp')
  const png = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#ffffff' } }).png().toBuffer()
  assert.equal((await sharp(png).metadata()).width, 1)
}
process.exitCode = 1
probe().then(() => { process.exitCode = 0 }).catch(error => { console.error(error) })
