// ediel-defect: steg 8 (ett original per UNH i S1)
// Rättningsplanen steg 8 del 2
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => { throw new Error('no table access expected') } } }))

import { splitReceivedInterchange } from '@/lib/inbound-mail/edielInboundProcessor'
import { parseEdifactPayload } from '@/lib/inbound-mail/edielEmailParser'
import { tokenizeEdifact } from '@/lib/ediel/core/edifactTokenizer'

const UNA = "UNA:+.? '"
const UNB = 'UNB+UNOC:3+7350000000001:14+7365560000000:14+261210:1000+ICREF1++23-DDQ-PRODAT'
const message = (ref: string, code: string, doc: string) =>
  `UNH+${ref}+PRODAT:D:96B:UN:E2SE6A'BGM+${code}+${doc}+9'DTM+137:202612101000:203'UNT+4+${ref}'`

describe('S1 stores one original per UNH', () => {
  it('a two-message interchange becomes two self-contained posts; no field crosses between them', () => {
    const raw = `${UNA}${UNB}'${message('M1', 'Z04', 'DOC1')}${message('M2', 'Z06', 'DOC2')}UNZ+2+ICREF1'`
    const merged = parseEdifactPayload(raw)
    const posts = splitReceivedInterchange(merged)
    expect(posts).toHaveLength(2)
    expect(posts.map(post => [post.transactionReference, post.messageCode, post.bgmReference, post.interchangeReference]))
      .toEqual([['M1', 'Z04', 'DOC1', 'ICREF1'], ['M2', 'Z06', 'DOC2', 'ICREF1']])
    for (const post of posts) {
      const tags = tokenizeEdifact(post.rawPayload).segments.map(segment => segment.tag)
      expect(tags.filter(tag => tag === 'UNH')).toHaveLength(1)
      expect(post.rawPayload).toMatch(/UNZ\+1\+ICREF1'$/)
      expect(post.rawPayload.startsWith(UNA)).toBe(true)
    }
    expect(posts[0].rawPayload).not.toContain('DOC2')
    expect(posts[1].rawPayload).not.toContain('DOC1')
  })

  it('a single-message interchange is passed through unchanged', () => {
    const raw = `${UNA}${UNB}'${message('M1', 'Z04', 'DOC1')}UNZ+1+ICREF1'`
    const parsed = parseEdifactPayload(raw)
    expect(splitReceivedInterchange(parsed)).toEqual([parsed])
  })
})
