// Rättningsplanen: V2-Z18-E37 (rättningsplanen steg 11)
// 324 i Gridex egen Z18 är B77-B80. E37 är nätets orsak i Z15 (P 26.A r4 s. 36).
import { describe, expect, it } from 'vitest'
import { serviceEvidenceArchiveSchema } from '@/lib/ediel/services/evidenceReview'

const terms = serviceEvidenceArchiveSchema.shape.terms
const bas = { valid_from: '2026-12-01T00:00:00+01:00', valid_to: null }

describe('Z18-orsak (V2-Z18-E37)', () => {
  it.each(['B77', 'B78', 'B79', 'B80'])('godtar %s som orsak i egen Z18', (kod) => {
    expect(terms.safeParse({ ...bas, permission_termination_reason: kod }).success).toBe(true)
  })
  it('avvisar E37 som orsak i egen Z18', () => {
    expect(terms.safeParse({ ...bas, permission_termination_reason: 'E37' }).success).toBe(false)
  })
})
