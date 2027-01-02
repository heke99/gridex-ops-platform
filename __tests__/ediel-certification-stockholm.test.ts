import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'
import { savePlatformEvidenceAction } from '@/app/admin/platform/go-live/actions'
import { CertificationEvidencePanel } from '@/components/admin/go-live/CertificationEvidencePanel'

const io = vi.hoisted(() => ({ record: vi.fn(), audit: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: (path: string) => { throw new Error(path) } }))
vi.mock('@/lib/admin/guards', () => ({ requirePlatformAdminActionAccess: async () => ({ userId: 'admin' }) }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/audit/actionLogger', () => ({ logAdminActionAndUsage: io.audit }))
vi.mock('@/lib/ediel/certificationEvidence', () => ({
  PLATFORM_EVIDENCE: ['TGT', 'RESTORE_REPLAY'],
  registerPlatformEvidence: io.record,
}))
vi.mock('@/lib/integrations/tenantWebsiteProvisioning', () => ({}))
vi.mock('@/lib/integrations/tenantWebsiteClient', () => ({}))

beforeEach(() => {
  vi.clearAllMocks()
  io.record.mockResolvedValue('result')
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
  await expect(savePlatformEvidenceAction(form({ tested_at }))).rejects.toThrow('status=prepared')
  expect(io.record).toHaveBeenCalledWith({ actorUserId: 'admin', type: 'TGT', decision: 'approved', externalReference: 'external', documentReference: 'doc', testedAt, validUntil: null, reason: null })
  // Beviset gäller plattformen. Inget bolag skickas med eller står i loggen.
  expect(io.audit.mock.calls[0][0]).toMatchObject({ companyId: null, metadata: { tested_at: testedAt, valid_until: null } })
})

it('distinguishes both autumn occurrences independently for test and expiry', async () => {
  const local = '2026-10-25T02:30'
  const data = form({ tested_at: local, tested_offset: '120', valid_until: '2027-10-31T02:30', valid_until_offset: '60' })
  await expect(savePlatformEvidenceAction(data)).rejects.toThrow('status=prepared')
  const testedAt = '2026-10-25T00:30:00.000Z'
  const validUntil = '2027-10-31T01:30:00.000Z'
  expect(io.record.mock.calls[0][0]).toMatchObject({ testedAt, validUntil })
  expect(io.audit.mock.calls[0][0].metadata).toMatchObject({ tested_at: testedAt, valid_until: validUntil })
})

const invalidTimes: Record<string, string>[] = [
  {},
  { tested_at: '2026-03-29T02:30' }, { tested_at: '2026-02-29T12:00' },
  { tested_at: '2026-10-25T02:30' }, { tested_at: '2026-07-01T12:00', tested_offset: '60' },
  { tested_at: '2026-07-01T12:00Z' }, { tested_at: '2026-07-01T12:00', valid_until: '2026-10-25T02:30' },
  { tested_at: '2026-07-01T12:00', valid_until_offset: '120' },
  { tested_at: '2099-07-01T12:00' }, { tested_at: '2026-07-01T12:00', valid_until: '2026-07-02T12:00' },
]

it.each(invalidTimes)('rejects invalid evidence time %j before any write', async fields => {
  await expect(savePlatformEvidenceAction(form(fields))).rejects.toThrow('status=error')
  expect(io.record).not.toHaveBeenCalled()
  expect(io.audit).not.toHaveBeenCalled()
})

it('rejects a second expiry value instead of choosing one', async () => {
  const data = form({ tested_at: '2026-07-01T12:00', valid_until: '' })
  data.append('valid_until', '2026-07-02T12:00')
  await expect(savePlatformEvidenceAction(data)).rejects.toThrow('status=error')
  expect(io.record).not.toHaveBeenCalled()
  expect(io.audit).not.toHaveBeenCalled()
})

it.each(['AGT', 'SHADOW_PRODUCTION', 'LIVE_TENANT_INTEGRITY', 'LIMITED_PILOT'])('%s cannot be entered by hand', async evidence_type => {
  await expect(savePlatformEvidenceAction(form({ evidence_type, tested_at: '2026-07-01T12:00' }))).rejects.toThrow('Bara TGT och RESTORE_REPLAY')
  expect(io.record).not.toHaveBeenCalled()
})

it('tells a platform admin who is not a super admin that nothing changed', async () => {
  io.record.mockRejectedValue({ message: 'ediel_platform_evidence_forbidden' })
  await expect(savePlatformEvidenceAction(form({ tested_at: '2026-07-01T12:00' }))).rejects.toThrow(/status=blocked&message=Bara\+en\+superadmin/)
  expect(io.audit).not.toHaveBeenCalled()
})

it('revokes only with a reason', async () => {
  await expect(savePlatformEvidenceAction(form({ evidence_status: 'revoked' }))).rejects.toThrow('status=error')
  expect(io.record).not.toHaveBeenCalled()
  await expect(savePlatformEvidenceAction(form({ evidence_status: 'revoked', reason: 'fel rapport' }))).rejects.toThrow('status=prepared')
  expect(io.record.mock.calls[0][0]).toMatchObject({ decision: 'revoked', reason: 'fel rapport', testedAt: null })
})

const item = (type: string, source: string, status: string, extra = {}) => ({ type, source, status, faults: [], ...extra })
const render = (mayApprove: boolean) => renderToStaticMarkup(createElement(CertificationEvidencePanel, { companyId: 'tenant', mayApprove, evidence: { ready: false, missing: [], items: [
  item('TGT', 'platform', 'met', { testedAt: '2026-07-01T22:30:00Z', reference: 'R-1' }), item('RESTORE_REPLAY', 'platform', 'expired'),
  item('AGT', 'actor_test', 'met', { tests: [{ actorRole: 'esco', messageFamily: 'UTILTS' }] }), item('SHADOW_PRODUCTION', 'dry_run', 'missing'),
  item('LIVE_TENANT_INTEGRITY', 'measured', 'failed', { faults: ['tenantless_rows:ediel_outbox', 'could_not_run'] }),
] as never } }))

it('shows where each evidence comes from, with Swedish times', () => {
  const html = render(true)
  for (const text of ['2026-07-02 00:30', 'R-1', 'Gäller hela plattformen', 'aktörstester som en superadmin har godkänt', 'Energitjänsteföretag, Mätvärden', 'Bolagets provkörning',
    'Systemet mäter själv', 'Har gått ut', 'Rader utan bolag finns: ediel_outbox', 'Mätningen gick inte att köra.', '3 bevis saknas', 'svensk tid']) expect(html).toContain(text)
  // Bara plattformens två bevis har ett formulär.
  expect(html.match(/name="tested_at"/g)).toHaveLength(2)
  expect(html.match(/name="valid_until_offset"/g)).toHaveLength(2)
  expect(html).not.toContain('LIMITED_PILOT')
  expect(render(false)).not.toContain('<form')
})
