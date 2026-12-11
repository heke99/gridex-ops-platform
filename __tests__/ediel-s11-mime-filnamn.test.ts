// Rättningsplanen: G-E48-MIME-FILNAMN (rättningsplanen steg 11)
// Egna MIME-filnamn följer T 24.A r7 Bil. A.1.3: A-Z, a-z, -, _ och punkt (inte först).
import { describe, expect, it } from 'vitest'
import { buildInnerEdifactMimeForSmime, sanitizeMimeToken } from '@/lib/ediel/transport/index.part-1'

const tillatet = /^[A-Za-z_-][A-Za-z._-]*$/

describe('Egna MIME-filnamn (G-E48-MIME-FILNAMN)', () => {
  it('tar bort siffror och andra tecken utanför den rekommenderade listan', () => {
    const namn = sanitizeMimeToken('outbound_PRODAT_Z03_20261210T101500.edi')
    expect(namn).toMatch(tillatet)
    expect(namn.endsWith('.edi')).toBe(true)
  })
  it('börjar aldrig med punkt och faller tillbaka på edifact', () => {
    expect(sanitizeMimeToken('.123')).toBe('edifact')
    expect(sanitizeMimeToken('.abc')).toMatch(tillatet)
  })
  it('den inre S/MIME-entiteten bär ett tillåtet filnamn', () => {
    const mime = buildInnerEdifactMimeForSmime({ filename: 'outbound_UTILTS_E73_20261210T101500.edi', decodedPayload: "UNA:+.? 'UNB'", encoding: 'latin1' }).toString('ascii')
    const filename = /filename=([^\r\n]+)/.exec(mime)?.[1] ?? ''
    expect(filename).toMatch(tillatet)
  })
})
