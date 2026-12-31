import { DOCUMENT_FONT_GLYPHS, DOCUMENT_FONT_LENGTH, DOCUMENT_FONT_NAME, DOCUMENT_FONT_ZLIB } from './documentFontData'

// PDF:ens inbyggda Helvetica klarar bara västeuropeiska tecken. Rader med andra
// tecken (Łukasz, Šimić, Yıldız) skrivs med det här inbäddade teckensnittet.
// PDF:er utan sådana tecken påverkas inte.

let table: Map<number, { glyph: number; width: number }> | null = null

function glyphs() {
  table ??= new Map(DOCUMENT_FONT_GLYPHS.split(' ').map((entry) => {
    const [point, glyph, width] = entry.split(':')
    return [parseInt(point, 16), { glyph: parseInt(glyph, 16), width: Number(width) }]
  }))
  return table
}

export function documentFontSupports(value: string): boolean {
  return Array.from(value.normalize('NFC')).every(character => glyphs().has(character.codePointAt(0)!))
}

/** Texten som PDF-sträng för det inbäddade teckensnittet. Null om ett tecken saknas. */
export function documentFontText(value: string): string | null {
  const normalized = value.normalize('NFC')
  if (!documentFontSupports(normalized)) return null
  return `<${Array.from(normalized, character =>
    glyphs().get(character.codePointAt(0)!)!.glyph.toString(16).padStart(4, '0')).join('')}>`
}

const hex = (value: number) => value.toString(16).padStart(4, '0')

/** Fem PDF-objekt i nummerordning från `firstId`. Det första är teckensnittet. */
export function documentFontObjects(firstId: number): string[] {
  const data = Buffer.from(DOCUMENT_FONT_ZLIB, 'base64')
  const byGlyph = [...glyphs()].map(([point, value]) => ({ point, ...value })).sort((a, b) => a.glyph - b.glyph)
  const widths = byGlyph.map(({ glyph, width }) => `${glyph} [${width}]`).join(' ')
  const blocks: string[] = []
  for (let index = 0; index < byGlyph.length; index += 100) {
    const part = byGlyph.slice(index, index + 100)
    blocks.push(`${part.length} beginbfchar\n${part.map(({ glyph, point }) => `<${hex(glyph)}> <${hex(point)}>`).join('\n')}\nendbfchar`)
  }
  const unicode = ['/CIDInit /ProcSet findresource begin', '12 dict begin', 'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def', '/CMapName /Adobe-Identity-UCS def',
    '/CMapType 2 def', '1 begincodespacerange', '<0000> <ffff>', 'endcodespacerange', ...blocks,
    'endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end'].join('\n')
  const name = `GDXDOK+${DOCUMENT_FONT_NAME}`
  return [
    `<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /DescendantFonts [${firstId + 1} 0 R] /ToUnicode ${firstId + 4} 0 R >>`,
    `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /FontDescriptor ${firstId + 2} 0 R /CIDToGIDMap /Identity /DW 556 /W [${widths}] >>`,
    `<< /Type /FontDescriptor /FontName /${name} /Flags 32 /FontBBox [-544 -303 1302 980] /ItalicAngle 0 /Ascent 905 /Descent -212 /CapHeight 729 /StemV 80 /FontFile2 ${firstId + 3} 0 R >>`,
    `<< /Length ${data.length} /Length1 ${DOCUMENT_FONT_LENGTH} /Filter /FlateDecode >>\nstream\n${data.toString('latin1')}\nendstream`,
    `<< /Length ${Buffer.byteLength(unicode, 'latin1')} >>\nstream\n${unicode}\nendstream`,
  ]
}
