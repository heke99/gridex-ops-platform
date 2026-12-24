// Rättningsplanen: V2-Z18-E37 (rättningsplanen steg 11)
// r4456: NY.44
// 324 i Gridex egen Z18V är B80 när avtalet har upphört och B79 när kunden har återkallat (NY.44).
// Provet godtog förut även B77 och B78. E37 är nätets orsak i Z15 (P 26.A r4 s. 36).
import { describe, expect, it } from 'vitest'
import { edielServiceCommandSchema } from '@/lib/ediel/services/administration'
import { serviceEvidenceArchiveSchema } from '@/lib/ediel/services/evidenceReview'

const terms = serviceEvidenceArchiveSchema.shape.terms
const bas = { valid_from: '2026-12-01T00:00:00+01:00', valid_to: null }
const id = '00000000-0000-4000-8000-000000000001'
const registrera = (kod: string) => edielServiceCommandSchema.safeParse({ action: 'stage_evidence', commandId: id, assignmentId: id, expectedVersion: 1,
  fields: { ...bas, kind: 'service_contract', source_reference: 'uppsägning', source_sha256: 'a'.repeat(64), source_version: '1', permission_termination_reason: kod } }).success

describe('Z18-orsak (V2-Z18-E37, NY.44)', () => {
  it.each(['B79', 'B80'])('godtar %s som orsak i egen Z18', (kod) => {
    expect(terms.safeParse({ ...bas, permission_termination_reason: kod }).success).toBe(true)
    expect(registrera(kod)).toBe(true)
  })
  it.each(['B77', 'B78', 'E37'])('avvisar %s som orsak i egen Z18', (kod) => {
    expect(terms.safeParse({ ...bas, permission_termination_reason: kod }).success).toBe(false)
    expect(registrera(kod)).toBe(false)
  })
})
