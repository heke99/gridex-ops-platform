import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateSync } from 'node:zlib'
import { PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { buildLinesPdfBuffer, wrapPdfLines } from '@/lib/customer-contracts/agreementPdf'
import { renderFullmaktPdf } from '@/lib/email/fullmaktPdf'
import { documentFontText } from '@/lib/pdf/documentFont'
import { DOCUMENT_FONT_LENGTH, DOCUMENT_FONT_ZLIB } from '@/lib/pdf/documentFontData'

const names = ['Łukasz Wójcik', 'Šimić Đorđević', 'Yıldız Şahin', 'Дмитрий Иванов']
const structureIsIntact = async (pdf: Buffer) => {
  const parsed = await PDFDocument.load(pdf, { throwOnInvalidObject: true })
  expect(parsed.getPageCount()).toBeGreaterThan(0)
  const text = pdf.toString('latin1')
  const start = Number(/startxref\n(\d+)/.exec(text)![1])
  const offsets = [...text.slice(start).matchAll(/^(\d{10}) 00000 n/gm)].map(match => Number(match[1]))
  offsets.forEach((offset, index) => expect(text.slice(offset, offset + 12)).toMatch(new RegExp(`^${index + 1} 0 obj`)))
}

describe('namn utanför västeuropeiska teckenuppsättningen', () => {
  it.each(names)('fullmakten skapas med %s oförändrat', async (name) => {
    const pdf = renderFullmaktPdf({ customerName: name, legalText: 'Provtext' })
    expect(pdf.toString('latin1')).toContain(documentFontText(`  Namn: ${name}`)!)
    await structureIsIntact(pdf)
  })
  it.each(names)('avtalsbekräftelsen visar %s utan frågetecken', async (name) => {
    const pdf = buildLinesPdfBuffer(wrapPdfLines(`Hej ${name},`))
    expect(pdf.toString('latin1')).toContain(documentFontText(`Hej ${name},`)!)
    expect(pdf.toString('latin1')).not.toMatch(/Hej [^)]*\?/)
    await structureIsIntact(pdf)
  })
  it('svenska namn ger samma fil som förut, utan inbäddat teckensnitt', () => {
    const fullmakt = renderFullmaktPdf({ customerName: 'Åsa Öberg', legalText: 'Provtext' }).toString('latin1')
    expect(fullmakt).toContain('(  Namn: Åsa Öberg) Tj')
    expect(fullmakt).not.toContain('FontFile2')
    expect(buildLinesPdfBuffer(wrapPdfLines('Åsa Öberg')).toString('latin1')).not.toContain('FontFile2')
  })
  it('tecken som inget teckensnitt har stoppar fullmakten i stället för att ändra texten', () => {
    expect(() => renderFullmaktPdf({ customerName: '山田太郎', legalText: 'Provtext' })).toThrow(/Originaltexten har inte ändrats/)
  })
  it('det inbäddade teckensnittet är en hel TrueType-fil', () => {
    const font = inflateSync(Buffer.from(DOCUMENT_FONT_ZLIB, 'base64'))
    expect(font.length).toBe(DOCUMENT_FONT_LENGTH)
    let sum = 0
    for (let index = 0; index < font.length; index += 4) sum = (sum + font.readUInt32BE(index)) >>> 0
    expect(sum).toBe(0xB1B0AFBA)
  })
  const hasReader = (() => { try { execFileSync('which', ['pdftotext']); return true } catch { return false } })()
  it.runIf(hasReader)('en vanlig PDF-läsare kan läsa ut namnen', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'fullmakt-')), 'prov.pdf')
    writeFileSync(file, renderFullmaktPdf({ customerName: names.join(' / '), legalText: 'Provtext' }))
    const text = execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' })
    for (const name of names) expect(text).toContain(name)
  })
})
