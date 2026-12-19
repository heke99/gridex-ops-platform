import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { saveCertificationEvidenceAction } from '@/app/admin/platform/go-live/actions'
import { CertificationEvidencePanel } from '@/components/admin/go-live/CertificationEvidencePanel'

const io = vi.hoisted(() => ({ record: vi.fn(), pilot: vi.fn(), audit: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (path: string) => { throw new Error(path) } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'admin' }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: io.audit }))
vi.mock('@/lib/ediel/certificationEvidence', () => ({
  REQUIRED_PRODUCTION_EVIDENCE: ['TGT', 'LIMITED_PILOT'],
  recordEdielCertificationEvidence: io.record,
  isEdielCertificationEvidenceApproved: () => false,
}))
vi.mock('@/lib/ediel/capabilityGates', () => ({ recordLimitedPilotEvidence: io.pilot }))
vi.mock('@/lib/integrations/tenantWebsiteProvisioning', () => ({}))
vi.mock('@/lib/integrations/tenantWebsiteClient', () => ({}))

beforeEach(() => {
  vi.clearAllMocks()
  io.record.mockResolvedValue({ id: 'result' })
  io.pilot.mockResolvedValue('pilot')
})

function form(fields: Record<string, string>) {
  const data = new FormData()
  for (const [key, value] of Object.entries({
    company_id: 'tenant', evidence_type: 'TGT', external_reference: 'external',
    evidence_document_reference: 'doc', confirmation: 'APPROVE EVIDENCE', ...fields,
  })) data.set(key, value)
  return data
}

it.each([
  ['2026-07-02T00:30', '2026-07-01T22:30:00.000Z'],
  ['2026-12-01T12:00', '2026-12-01T11:00:00.000Z'],
])('stores and audits Swedish civil time %s as UTC', async (tested_at, testedAt) => {
  await expect(saveCertificationEvidenceAction(form({ tested_at }))).rejects.toThrow('status=prepared')
  expect(io.record).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'tenant', testedAt, validUntil: null }))
  expect(io.audit.mock.calls[0][0].metadata).toMatchObject({ tested_at: testedAt, valid_until: null })
})

it('distinguishes both autumn occurrences independently for test and expiry', async () => {
  const local = '2026-10-25T02:30'
  const data = form({ tested_at: local, tested_offset: '120', valid_until: local, valid_until_offset: '60' })
  await expect(saveCertificationEvidenceAction(data)).rejects.toThrow('status=prepared')
  const testedAt = '2026-10-25T00:30:00.000Z'
  const validUntil = '2026-10-25T01:30:00.000Z'
  expect(io.record.mock.calls[0][0]).toMatchObject({ testedAt, validUntil })
  expect(io.audit.mock.calls[0][0].metadata).toMatchObject({ tested_at: testedAt, valid_until: validUntil })
})

const invalidTimes: Record<string, string>[] = [
  {},
  { tested_at: '2026-03-29T02:30' }, { tested_at: '2026-02-29T12:00' },
  { tested_at: '2026-10-25T02:30' }, { tested_at: '2026-07-01T12:00', tested_offset: '60' },
  { tested_at: '2026-07-01T12:00Z' }, { tested_at: '2026-07-01T12:00', valid_until: '2026-10-25T02:30' },
  { tested_at: '2026-07-01T12:00', valid_until_offset: '120' },
  { evidence_type: 'LIMITED_PILOT', pilot_message_id: 'msg', valid_until: '2026-03-29T02:30' },
]

it.each(invalidTimes)('rejects invalid evidence time %j before any write', async fields => {
  await expect(saveCertificationEvidenceAction(form(fields))).rejects.toThrow('status=error')
  expect(io.record).not.toHaveBeenCalled()
  expect(io.pilot).not.toHaveBeenCalled()
  expect(io.audit).not.toHaveBeenCalled()
})

it('rejects a second expiry value instead of choosing one', async () => {
  const data = form({ tested_at: '2026-07-01T12:00', valid_until: '' })
  data.append('valid_until', '2026-07-02T12:00')
  await expect(saveCertificationEvidenceAction(data)).rejects.toThrow('status=error')
  expect(io.record).not.toHaveBeenCalled()
  expect(io.audit).not.toHaveBeenCalled()
})

it('uses only the pilot writer for the test instant and converts the optional expiry', async () => {
  const data = form({ evidence_type: 'LIMITED_PILOT', pilot_message_id: 'msg', valid_until: '2026-07-02T00:30' })
  await expect(saveCertificationEvidenceAction(data)).rejects.toThrow('status=prepared')
  expect(io.record).not.toHaveBeenCalled()
  expect(io.pilot.mock.calls[0][0]).toMatchObject({ messageId: 'msg', validUntil: '2026-07-01T22:30:00.000Z' })
  expect(io.audit.mock.calls[0][0].metadata.valid_until).toBe('2026-07-01T22:30:00.000Z')
})

it('shows Swedish times with independent selectors and no manual pilot test date', () => {
  const html = renderToStaticMarkup(createElement(CertificationEvidencePanel, {
    companyId: 'tenant', pilotRequired: true, verifiedAt: Date.now(), records: [{
      id: 'test', company_id: 'tenant', environment: 'production', evidence_type: 'TGT', status: 'pending',
      tested_at: '2026-07-01T22:30:00Z', approved_at: null, approved_by: null, valid_until: null,
      external_reference: null, evidence_document_reference: null, engine_schema_version: 'schema',
      metadata: null, created_at: '', updated_at: '',
    }],
  }))
  expect(html).toContain('2026-07-02 00:30')
  expect(html.match(/name="tested_at"/g)).toHaveLength(1)
  expect(html.match(/name="tested_offset"/g)).toHaveLength(1)
  expect(html.match(/name="valid_until_offset"/g)).toHaveLength(2)
  expect(html).toContain('svensk tid')
})
