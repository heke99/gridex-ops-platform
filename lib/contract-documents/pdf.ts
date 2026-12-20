/**
 * The contract document as a PDF: A4, margins, title and headings, bold text,
 * bullets with a hanging indent, two-column tables that wrap, checkboxes drawn
 * as boxes (ticked or empty), "Sida x av y" and a footer with the company name
 * and contract number on every page. When signed, a last page carries the
 * signing certificate (signer, time, method, verification number and the
 * sha256 of the rendered document); a preview has no certificate page.
 *
 * Byte-deterministic: no dates in the metadata (updateMetadata: false), a
 * fixed producer and creator, a fixed font name. The embedded Noto Sans is the
 * same file as the agreement confirmation (agreementPdf.ts), embedded whole
 * because the fontkit subsetter corrupts its glyphs. Bold is drawn by
 * filling and stroking the glyph outline. A character the font lacks is refused.
 */
import { readFile } from 'node:fs/promises'
import { AGREEMENT_UNICODE_FONT_PATH } from '@/lib/customer-contracts/agreementPdf'
import { type RenderedContractBlock, type RenderedContractDocument, type RenderedInline } from './render'
import {
  resolveContractDocumentState,
  signingFieldText,
  type ContractDocumentState,
  type ResolvedSignature,
} from './state'

type PdfLib = typeof import('pdf-lib')
type PdfDocument = Awaited<ReturnType<PdfLib['PDFDocument']['create']>>
type PdfPage = ReturnType<PdfDocument['addPage']>
type PdfFont = Awaited<ReturnType<PdfDocument['embedFont']>>

export const CONTRACT_DOCUMENT_PDF_PRODUCER = 'Gridex avtalsdokument v1'

const PAGE_WIDTH = 595.28
const PAGE_HEIGHT = 841.89
const MARGIN_X = 56.69
const TOP = PAGE_HEIGHT - 56.69
const BOTTOM = 70
const CONTENT_WIDTH = PAGE_WIDTH - 2 * MARGIN_X
const BODY = { size: 10, leading: 14 }
const HEADINGS = {
  1: { size: 16, leading: 21, before: 12, after: 6 },
  2: { size: 13, leading: 17, before: 12, after: 4 },
  3: { size: 11, leading: 15, before: 8, after: 3 },
} as const
const PARAGRAPH_GAP = 6
const CELL_PADDING = 4
const LABEL_COLUMN = 0.38

export class ContractDocumentPdfUnsupportedCharactersError extends Error {
  readonly code = 'contract_document_pdf_unsupported_characters'
  constructor(readonly codePoints: string[]) {
    super(`Avtalsdokumentet innehåller tecken (${codePoints.join(', ')}) som PDF-teckensnittet inte kan visa.`)
    this.name = 'ContractDocumentPdfUnsupportedCharactersError'
  }
}

let fontBytes: Promise<Uint8Array> | null = null
function loadFont(): Promise<Uint8Array> {
  fontBytes ??= readFile(AGREEMENT_UNICODE_FONT_PATH).then((bytes) => new Uint8Array(bytes), (error: unknown) => {
    fontBytes = null
    throw error
  })
  return fontBytes
}

type Run = { text: string; bold: boolean }
type Word = { runs: Run[]; width: number }
type Line = { words: Word[] }

export type ContractDocumentPdfOptions = {
  /** Hide the last four digits of personnummer in the body. Default false: the archived contract is complete. */
  maskIdentities?: boolean
}

class Layout {
  private page!: PdfPage
  private y = TOP
  readonly pages: PdfPage[] = []
  readonly missing = new Set<string>()

  constructor(
    private readonly lib: PdfLib,
    private readonly document: PdfDocument,
    private readonly font: PdfFont,
    private readonly hasGlyph: (point: number) => boolean,
  ) {
    this.newPage()
  }

  newPage(): void {
    this.page = this.document.addPage([PAGE_WIDTH, PAGE_HEIGHT])
    this.pages.push(this.page)
    this.y = TOP
  }

  private atTop(): boolean {
    return this.y === TOP
  }

  ensure(height: number): void {
    if (this.y - height < BOTTOM && !this.atTop()) this.newPage()
  }

  space(amount: number): void {
    if (!this.atTop()) this.y -= amount
  }

  private check(text: string): string {
    for (const character of text) {
      const point = character.codePointAt(0)!
      if (point < 32 || !this.hasGlyph(point)) this.missing.add(`U+${point.toString(16).toUpperCase().padStart(4, '0')}`)
    }
    return text
  }

  width(text: string, size: number): number {
    return this.font.widthOfTextAtSize(this.check(text), size)
  }

  /** Splits runs into words and wraps them to `max` points. */
  wrap(runs: Run[], size: number, max: number): Line[] {
    const words: Word[] = []
    let current: Run[] = []
    const flush = () => {
      if (!current.length) return
      words.push({ runs: current, width: current.reduce((sum, run) => sum + this.width(run.text, size), 0) })
      current = []
    }
    for (const run of runs) {
      run.text.split(/( +)/).forEach((part) => {
        if (!part) return
        if (/^ +$/.test(part)) flush()
        else current.push({ text: part, bold: run.bold })
      })
    }
    flush()
    const space = this.width(' ', size)
    const lines: Line[] = []
    let line: Word[] = []
    let used = 0
    const pushWord = (word: Word) => {
      const needed = line.length ? used + space + word.width : word.width
      if (line.length && needed > max) {
        lines.push({ words: line })
        line = []
        used = 0
      }
      used = line.length ? used + space + word.width : word.width
      line.push(word)
    }
    for (const word of words) {
      if (word.width <= max) {
        pushWord(word)
        continue
      }
      // A word wider than the line (a hash, a long address) is broken by character.
      for (const run of word.runs) {
        let piece = ''
        for (const character of Array.from(run.text)) {
          if (piece && this.width(piece + character, size) > max) {
            pushWord({ runs: [{ text: piece, bold: run.bold }], width: this.width(piece, size) })
            piece = ''
          }
          piece += character
        }
        if (piece) pushWord({ runs: [{ text: piece, bold: run.bold }], width: this.width(piece, size) })
      }
    }
    if (line.length) lines.push({ words: line })
    return lines.length ? lines : [{ words: [] }]
  }

  drawRun(page: PdfPage, text: string, x: number, y: number, size: number, bold: boolean, grey = false): void {
    const { rgb, pushGraphicsState, popGraphicsState, setTextRenderingMode, TextRenderingMode, setLineWidth, setStrokingColor } = this.lib
    const color = grey ? rgb(0.35, 0.35, 0.35) : rgb(0, 0, 0)
    if (bold) {
      page.pushOperators(pushGraphicsState(), setTextRenderingMode(TextRenderingMode.FillAndOutline),
        setLineWidth(size * 0.035), setStrokingColor(color))
    }
    page.drawText(this.check(text), { x, y, size, font: this.font, color })
    if (bold) page.pushOperators(popGraphicsState())
  }

  drawLine(line: Line, x: number, y: number, size: number): void {
    const space = this.width(' ', size)
    let cursor = x
    line.words.forEach((word, index) => {
      if (index) cursor += space
      for (const run of word.runs) {
        this.drawRun(this.page, run.text, cursor, y, size, run.bold)
        cursor += this.width(run.text, size)
      }
    })
  }

  /** Wrapped text at x with the given width; breaks pages between lines. */
  text(runs: Run[], options: { x?: number; width?: number; size?: number; leading?: number } = {}): void {
    const size = options.size ?? BODY.size
    const leading = options.leading ?? BODY.leading
    const x = options.x ?? MARGIN_X
    for (const line of this.wrap(runs, size, options.width ?? CONTENT_WIDTH)) {
      this.ensure(leading)
      this.y -= leading
      this.drawLine(line, x, this.y + (leading - size) / 2 + 1, size)
    }
  }

  heading(runs: Run[], level: 1 | 2 | 3): void {
    const style = HEADINGS[level]
    const lines = this.wrap(runs.map((run) => ({ ...run, bold: true })), style.size, CONTENT_WIDTH)
    // Keep the heading with at least two lines of what follows.
    this.space(style.before)
    this.ensure(lines.length * style.leading + 2 * BODY.leading)
    for (const line of lines) {
      this.y -= style.leading
      this.drawLine(line, MARGIN_X, this.y + 3, style.size)
    }
    this.y -= style.after
  }

  bulletList(items: Run[][]): void {
    for (const item of items) {
      const lines = this.wrap(item, BODY.size, CONTENT_WIDTH - 20)
      lines.forEach((line, index) => {
        this.ensure(BODY.leading)
        this.y -= BODY.leading
        const baseline = this.y + (BODY.leading - BODY.size) / 2 + 1
        if (index === 0) this.drawRun(this.page, '•', MARGIN_X + 7, baseline, BODY.size, false)
        this.drawLine(line, MARGIN_X + 20, baseline, BODY.size)
      })
      this.y -= 2
    }
    this.y -= PARAGRAPH_GAP - 2
  }

  table(header: [Run[], Run[]] | null, rows: [Run[], Run[]][]): void {
    const { rgb } = this.lib
    const labelWidth = CONTENT_WIDTH * LABEL_COLUMN
    const valueWidth = CONTENT_WIDTH - labelWidth
    const grey = rgb(0.75, 0.75, 0.75)
    const layoutRow = (cells: [Run[], Run[]], bold: boolean) => {
      const left = this.wrap(bold ? cells[0].map((run) => ({ ...run, bold: true })) : cells[0], BODY.size, labelWidth - 2 * CELL_PADDING)
      const right = this.wrap(bold ? cells[1].map((run) => ({ ...run, bold: true })) : cells[1], BODY.size, valueWidth - 2 * CELL_PADDING)
      return { left, right, height: Math.max(left.length, right.length) * BODY.leading + 2 * CELL_PADDING }
    }
    const drawRow = (row: ReturnType<typeof layoutRow>, shaded: boolean) => {
      const top = this.y
      if (shaded) {
        this.page.drawRectangle({ x: MARGIN_X, y: top - row.height, width: CONTENT_WIDTH, height: row.height, color: rgb(0.93, 0.93, 0.93) })
      }
      const cell = (lines: Line[], x: number) => lines.forEach((line, index) => {
        const lineTop = top - CELL_PADDING - index * BODY.leading
        this.drawLine(line, x + CELL_PADDING, lineTop - BODY.leading + (BODY.leading - BODY.size) / 2 + 1, BODY.size)
      })
      cell(row.left, MARGIN_X)
      cell(row.right, MARGIN_X + labelWidth)
      this.page.drawLine({ start: { x: MARGIN_X, y: top - row.height }, end: { x: MARGIN_X + CONTENT_WIDTH, y: top - row.height },
        thickness: 0.5, color: grey })
      this.y = top - row.height
    }
    const headerRow = header ? layoutRow(header, true) : null
    const topRule = () => this.page.drawLine({ start: { x: MARGIN_X, y: this.y }, end: { x: MARGIN_X + CONTENT_WIDTH, y: this.y },
      thickness: 0.5, color: grey })
    const first = rows.length ? layoutRow(rows[0], false) : null
    this.ensure((headerRow?.height ?? 0) + (first?.height ?? 0))
    topRule()
    if (headerRow) drawRow(headerRow, true)
    rows.forEach((cells, index) => {
      const row = index === 0 && first ? first : layoutRow(cells, false)
      if (this.y - row.height < BOTTOM) {
        this.newPage()
        topRule()
        if (headerRow) drawRow(headerRow, true)
      }
      drawRow(row, false)
    })
    this.y -= PARAGRAPH_GAP + 2
  }

  checkbox(runs: Run[], ticked: boolean): void {
    const lines = this.wrap(runs, BODY.size, CONTENT_WIDTH - 18)
    this.ensure(BODY.leading * Math.min(lines.length, 2))
    lines.forEach((line, index) => {
      this.ensure(BODY.leading)
      this.y -= BODY.leading
      const baseline = this.y + (BODY.leading - BODY.size) / 2 + 1
      if (index === 0) {
        const { rgb } = this.lib
        const box = { x: MARGIN_X, y: baseline - 1, size: 9 }
        this.page.drawRectangle({ x: box.x, y: box.y, width: box.size, height: box.size, borderColor: rgb(0, 0, 0), borderWidth: 0.8 })
        if (ticked) {
          const color = rgb(0, 0, 0)
          this.page.drawLine({ start: { x: box.x + 1.8, y: box.y + 4.6 }, end: { x: box.x + 3.8, y: box.y + 2 }, thickness: 1.2, color })
          this.page.drawLine({ start: { x: box.x + 3.8, y: box.y + 2 }, end: { x: box.x + 7.4, y: box.y + 7.6 }, thickness: 1.2, color })
        }
      }
      this.drawLine(line, MARGIN_X + 18, baseline, BODY.size)
    })
    this.y -= PARAGRAPH_GAP
  }

  /** Lines that stay together on one page. */
  block(lines: Run[][], options: { rules?: string[] } = {}): void {
    const ruleHeight = (options.rules?.length ?? 0) * 30
    this.ensure(lines.length * BODY.leading + ruleHeight + PARAGRAPH_GAP)
    for (const runs of lines) this.text(runs)
    for (const label of options.rules ?? []) {
      this.y -= 22
      const { rgb } = this.lib
      this.page.drawLine({ start: { x: MARGIN_X, y: this.y }, end: { x: MARGIN_X + 220, y: this.y }, thickness: 0.6, color: rgb(0, 0, 0) })
      this.y -= 8
      this.drawRun(this.page, label, MARGIN_X, this.y, 8, false, true)
    }
    this.y -= PARAGRAPH_GAP + 2
  }

  gap(amount = PARAGRAPH_GAP): void {
    this.y -= amount
  }

  footer(companyName: string, contractNumber: string): void {
    const total = this.pages.length
    this.pages.forEach((page, index) => {
      const left = `${companyName} · Avtal ${contractNumber}`
      const right = `Sida ${index + 1} av ${total}`
      this.drawRun(page, left, MARGIN_X, 36, 8, false, true)
      this.drawRun(page, right, PAGE_WIDTH - MARGIN_X - this.width(right, 8), 36, 8, false, true)
    })
  }
}

function runsOf(content: readonly RenderedInline[], mask: boolean, signature: ResolvedSignature | null): Run[] {
  return content.map((node) => ({
    text: node.signing ? signingFieldText(node.signing, signature) : mask && node.masked ? node.masked : node.text,
    bold: node.bold,
  }))
}

const plain = (text: string, bold = false): Run[] => [{ text, bold }]

function drawBlock(layout: Layout, block: RenderedContractBlock, context: { mask: boolean; checked: ReadonlySet<string>;
  signature: ResolvedSignature | null }): void {
  const runs = (content: readonly RenderedInline[]) => runsOf(content, context.mask, context.signature)
  switch (block.type) {
    case 'heading':
      layout.heading(runs(block.content), block.level)
      return
    case 'paragraph':
      for (const line of block.lines) layout.text(runs(line))
      layout.gap()
      return
    case 'list':
      layout.bulletList(block.items.map(runs))
      return
    case 'table':
      layout.table(block.header ? [runs(block.header[0]), runs(block.header[1])] : null,
        block.rows.map(([label, value]) => [runs(label), runs(value)] as [Run[], Run[]]))
      return
    case 'checkbox':
      layout.checkbox(runs(block.content), context.checked.has(block.key))
      return
    case 'signature':
      if (block.role === 'bolag') {
        layout.block([plain(`För ${block.companyName}`, true), plain(`Utfärdat elektroniskt ${block.issuedAtText}`)])
      } else if (context.signature) {
        const evidence = context.signature
        layout.block([
          plain(`Signerat elektroniskt av ${evidence.signerName}`, true),
          ...(evidence.maskedPersonalNumber ? [plain(`Personnummer ${evidence.maskedPersonalNumber}`)] : []),
          plain(`Tidpunkt ${evidence.signedAtText}`),
          plain(`Metod ${evidence.methodLabel}`),
          ...(evidence.verificationNumber ? [plain(`Verifikation ${evidence.verificationNumber}`)] : []),
        ])
      } else {
        layout.block([plain('Kundens underskrift', true)], { rules: ['Underskrift', 'Namnförtydligande'] })
      }
      return
  }
}

function certificate(layout: Layout, doc: RenderedContractDocument, signature: ResolvedSignature, checked: ReadonlySet<string>): void {
  layout.newPage()
  layout.heading(plain('Signeringsintyg'), 1)
  const rows: [Run[], Run[]][] = [
    [plain('Avtal'), plain(doc.title)],
    [plain('Avtalsnummer'), plain(doc.contractNumber)],
    [plain('Elleverantör'), plain(doc.companyName)],
    [plain('Kund'), plain(doc.customerName)],
    [plain('Undertecknare'), plain(signature.signerName)],
    ...(signature.maskedPersonalNumber ? [[plain('Personnummer'), plain(signature.maskedPersonalNumber)] as [Run[], Run[]]] : []),
    [plain('Tidpunkt'), plain(signature.signedAtText)],
    [plain('Metod'), plain(signature.methodLabel)],
    ...(signature.verificationNumber ? [[plain('Verifikationsnummer'), plain(signature.verificationNumber)] as [Run[], Run[]]] : []),
    [plain('Utfärdat'), plain(doc.issuedAtText)],
    [plain('Mallversion'), plain(doc.templateVersionId)],
    [plain('Mallens kontrollsumma (SHA-256)'), plain(doc.bodySha256)],
    [plain('Dokumentets kontrollsumma (SHA-256)'), plain(doc.documentSha256)],
  ]
  layout.table([plain('Uppgift'), plain('Värde')], rows)
  if (doc.checkboxes.length) {
    layout.heading(plain('Kryssrutor'), 3)
    layout.table([plain('Kryssruta'), plain('Val')], doc.checkboxes.map((checkbox) => [
      plain(checkbox.text),
      plain(checked.has(checkbox.key) ? 'Ikryssad' : 'Inte ikryssad'),
    ] as [Run[], Run[]]))
  }
  layout.text(plain('Intyget visar signeringsuppgifterna för avtalsdokumentet. Dokumentets kontrollsumma beräknas över det ifyllda '
    + 'avtalet och ändras inte av signeringen.'))
}

/**
 * Renders the document with the checkbox states and, when signed, the
 * signing evidence and certificate page. The same input gives the same bytes.
 */
export async function renderContractDocumentPdf(
  doc: RenderedContractDocument,
  state: ContractDocumentState,
  options: ContractDocumentPdfOptions = {},
): Promise<Buffer> {
  const { checked, signature } = resolveContractDocumentState(doc, state)
  const [lib, fontkitModule, bytes] = await Promise.all([import('pdf-lib'), import('@pdf-lib/fontkit'), loadFont()])
  // The CommonJS build arrives as the default export; an ES module build as named exports.
  const fontkit: typeof fontkitModule.default = fontkitModule.default ?? fontkitModule
  const face = fontkit.create(bytes)
  const document = await lib.PDFDocument.create({ updateMetadata: false })
  document.registerFontkit(fontkit)
  // The whole font, not a subset: @pdf-lib/fontkit's subsetter writes corrupt glyph data for this
  // Noto Sans file (letters vanish when the PDF is drawn). customName keeps the font name fixed.
  const font = await document.embedFont(bytes, { subset: false, customName: 'NotoSans-Regular' })
  document.setTitle(doc.title)
  document.setProducer(CONTRACT_DOCUMENT_PDF_PRODUCER)
  document.setCreator(CONTRACT_DOCUMENT_PDF_PRODUCER)
  document.setLanguage('sv-SE')

  const layout = new Layout(lib, document, font, (point) => face.hasGlyphForCodePoint(point))
  const context = { mask: options.maskIdentities ?? false, checked, signature }
  for (const block of doc.blocks) drawBlock(layout, block, context)
  if (signature) certificate(layout, doc, signature, checked)
  layout.footer(doc.companyName, doc.contractNumber)
  if (layout.missing.size) throw new ContractDocumentPdfUnsupportedCharactersError([...layout.missing].sort())
  // Classic cross-reference table, as the other PDFs.
  return Buffer.from(await document.save({ useObjectStreams: false }))
}

