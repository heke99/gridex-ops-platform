import { afterEach, expect, it, vi } from 'vitest'
import { isEdielCertificationEvidenceApproved as approved, recordEdielCertificationEvidence as record } from '@/lib/ediel/certificationEvidence'

const upsert = vi.hoisted(() => vi.fn(() => ({ select: () => ({ single: async () => ({ data: {}, error: null }) }) })))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from: () => ({ upsert }) } }))

const instant = '2026-03-01T00:00:00Z'
const now = Date.parse(instant)
const future = '2026-03-01T00:00:00.000001+00:00'
const row = {
  status: 'passed', external_reference: 'test', evidence_document_reference: 'doc',
  approved_by: 'admin', tested_at: instant, approved_at: instant, valid_until: null,
}
const input = {
  companyId: 'company', evidenceType: 'AGT', status: 'passed', externalReference: 'test',
  evidenceDocumentReference: 'doc', approvedBy: 'admin', testedAt: instant,
} as const

afterEach(() => { vi.useRealTimers(); vi.clearAllMocks() })

it('accepts simultaneous testing and approval across offsets until the exclusive expiry', () => {
  expect(approved({ ...row, tested_at: '2026-03-01T01:00:00+01:00', valid_until: future }, now)).toBe(true)
  expect(approved(row, now)).toBe(true)
  expect(approved(row, NaN)).toBe(false)
})

it.each([
  { approved_at: future }, { approved_at: '2026-02-28T23:59:59.999999Z' },
  { tested_at: '2026-02-29T00:00:00Z' }, { tested_at: '2026-03-01T00:00:00' },
  { valid_until: instant }, { valid_until: 123 }, { valid_until: '' }, { valid_until: undefined },
])('withholds production clearance for %j', patch => {
  expect(approved({ ...row, ...patch }, now)).toBe(false)
})

it('rejects bad timestamps before writing evidence', async () => {
  vi.useFakeTimers({ now })
  await expect(record({ ...input, testedAt: future })).rejects.toThrow('certification_evidence_tested_at_future')
  await expect(record({ ...input, validUntil: '2026-04-31T00:00:00Z' })).rejects.toThrow('certification_evidence_valid_until_invalid')
  expect(upsert).not.toHaveBeenCalled()
  await record({ ...input, validUntil: future })
  expect(upsert).toHaveBeenCalledWith(expect.objectContaining({
    company_id: 'company', environment: 'production', approved_at: new Date(now).toISOString(), valid_until: future,
  }), expect.anything())
})
