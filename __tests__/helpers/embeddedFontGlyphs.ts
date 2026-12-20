// Test-only check of the fonts embedded in a PDF. Reads every FontFile2
// program with pdf-lib, opens it with fontkit and decodes each glyph outline
// that the content streams draw (Identity-H, 2-byte glyph ids). A font program
// whose drawn glyphs cannot be decoded, or decode to nothing where the text has
// ink, is what a viewer shows as blank or wrong letters; pdftotext still reads
// such a file correctly through its ToUnicode map, so text extraction alone
// cannot find it.
import { execFileSync } from 'node:child_process'
import { PDFDict, PDFDocument, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib'
import fontkitModule from '@pdf-lib/fontkit'
import { inflateSync } from 'node:zlib'

type FontkitFace = { numGlyphs: number; getGlyph: (id: number) => { path: { commands: unknown[] } } }
const fontkit = ((fontkitModule as unknown as { default?: unknown }).default ?? fontkitModule) as { create: (bytes: Uint8Array) => FontkitFace }

function decodedStreams(pdf: Buffer): string[] {
  const source = pdf.toString('latin1')
  const out: string[] = []
  for (const match of source.matchAll(/<<([^]*?)>>\s*stream\r?\n/g)) {
    const start = match.index! + match[0].length
    const raw = pdf.subarray(start, source.indexOf('endstream', start))
    if (!/\/FlateDecode/.test(match[1])) { out.push(raw.toString('latin1')); continue }
    try { out.push(inflateSync(raw).toString('latin1')) } catch { /* a font program or image, not text */ }
  }
  return out
}

/** The 2-byte glyph ids every `<hex> Tj` of the PDF draws, with the text the ToUnicode map gives them. */
function drawnGlyphs(pdf: Buffer): Map<number, string> {
  const streams = decodedStreams(pdf)
  const unicode = new Map<number, string>()
  const utf16 = (hex: string) => String.fromCharCode(...(hex.match(/.{4}/g) ?? []).map((unit) => parseInt(unit, 16)))
  for (const cmap of streams.filter((stream) => /begincmap/.test(stream))) {
    for (const block of cmap.match(/beginbfchar([^]*?)endbfchar/g) ?? []) {
      for (const [, code, text] of block.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) unicode.set(parseInt(code, 16), utf16(text))
    }
    for (const block of cmap.match(/beginbfrange([^]*?)endbfrange/g) ?? []) {
      for (const [, from, to, text] of block.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
        for (let code = parseInt(from, 16), offset = 0; code <= parseInt(to, 16); code += 1, offset += 1) {
          unicode.set(code, String.fromCharCode(parseInt(text, 16) + offset))
        }
      }
    }
  }
  const drawn = new Map<number, string>()
  for (const content of streams.filter((stream) => /\bTj\b/.test(stream))) {
    for (const [, hex] of content.matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g)) {
      for (const code of hex.match(/.{4}/g) ?? []) drawn.set(parseInt(code, 16), unicode.get(parseInt(code, 16)) ?? '')
    }
  }
  return drawn
}

export type EmbeddedGlyphReport = {
  fonts: number
  drawn: number
  /** Drawn glyph ids whose outline the embedded program cannot decode. */
  broken: number[]
  /** Drawn glyph ids of visible characters whose outline decodes to no drawing commands. */
  empty: number[]
}

export async function embeddedGlyphReport(pdf: Buffer): Promise<EmbeddedGlyphReport> {
  const document = await PDFDocument.load(pdf, { updateMetadata: false })
  const glyphs = drawnGlyphs(pdf)
  const drawn = [...glyphs.keys()].sort((a, b) => a - b)
  const report: EmbeddedGlyphReport = { fonts: 0, drawn: drawn.length, broken: [], empty: [] }
  for (const [, object] of document.context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFDict)) continue
    const file = object.get(PDFName.of('FontFile2'))
    if (!file) continue
    const stream = document.context.lookup(file)
    if (!(stream instanceof PDFRawStream)) continue
    report.fonts += 1
    const face = fontkit.create(Buffer.from(decodePDFRawStream(stream).decode()))
    for (const id of drawn) {
      if (id >= face.numGlyphs) { report.broken.push(id); continue }
      try {
        if (face.getGlyph(id).path.commands.length === 0 && (glyphs.get(id) ?? '').trim() !== '') report.empty.push(id)
      } catch {
        report.broken.push(id)
      }
    }
  }
  return report
}

/** pdftotext (poppler) when it is installed; null otherwise. */
export function pdftotext(file: string): string | null {
  try {
    return execFileSync('pdftotext', ['-enc', 'UTF-8', file, '-'], { encoding: 'utf8' })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export function hasPdftotext(): boolean {
  try {
    execFileSync('pdftotext', ['-v'], { stdio: 'ignore' })
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== 'ENOENT'
  }
}
