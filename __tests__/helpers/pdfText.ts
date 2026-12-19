// Test-only text extraction for the fullmakt PDFs. Inflates every FlateDecode
// stream, reads the embedded font's ToUnicode CMap and maps the hex glyph codes
// drawn with Tj back to text, one entry per drawn line. Supports only what
// pdf-lib writes for an embedded font (Identity-H, 2-byte codes).
import { inflateSync } from 'node:zlib'

function streams(pdf: Buffer): string[] {
  const out: string[] = []
  const source = pdf.toString('latin1')
  const pattern = /<<([^]*?)>>\s*stream\r?\n/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(source))) {
    const start = match.index + match[0].length
    const end = source.indexOf('endstream', start)
    const raw = pdf.subarray(start, end)
    out.push(/\/FlateDecode/.test(match[1]) ? inflateSync(raw).toString('latin1') : raw.toString('latin1'))
  }
  return out
}

// ToUnicode values are UTF-16BE code units.
const hexToText = (hex: string) => String.fromCharCode(...(hex.match(/.{4}/g) ?? []).map((unit) => parseInt(unit, 16)))

export function embeddedPdfText(pdf: Buffer): string[] {
  const all = streams(pdf)
  const map = new Map<string, string>()
  for (const cmap of all.filter((stream) => /begincmap/.test(stream))) {
    for (const block of cmap.match(/beginbfchar([^]*?)endbfchar/g) ?? []) {
      for (const [, code, unicode] of block.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) map.set(code.toUpperCase(), hexToText(unicode))
    }
    for (const block of cmap.match(/beginbfrange([^]*?)endbfrange/g) ?? []) {
      for (const [, from, to, unicode] of block.matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>/g)) {
        for (let code = parseInt(from, 16), offset = 0; code <= parseInt(to, 16); code += 1, offset += 1) {
          map.set(code.toString(16).toUpperCase().padStart(from.length, '0'), String.fromCharCode(parseInt(unicode, 16) + offset))
        }
      }
    }
  }
  const lines: string[] = []
  for (const content of all.filter((stream) => /\bTj\b/.test(stream))) {
    for (const [, hex] of content.matchAll(/<([0-9A-Fa-f]*)>\s*Tj/g)) {
      lines.push((hex.match(/.{4}/g) ?? []).map((code) => map.get(code.toUpperCase()) ?? '\uFFFD').join(''))
    }
  }
  return lines
}
