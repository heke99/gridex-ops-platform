import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const rpc = vi.hoisted(() => vi.fn())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc } }))
vi.mock('@/lib/supabase/tenantDb', () => ({ tenantDb: vi.fn() }))
vi.mock('@/lib/admin/guards', () => ({
  requirePlatformAdminAccess: async () => ({ companyId: input.companyId, userId: input.actorUserId, isPlatformAdmin: true }),
}))
vi.mock('@/app/admin/ediel/certificate-trust/actions', () => ({
  decideTrustEditionAction: vi.fn(), proposeTrustEditionAction: vi.fn(),
}))

import { readTrustAdminOverview } from '@/lib/ediel/security/trustAdmin'
import { readPendingCrlSourceProposals } from '@/lib/ediel/security/crlSourceProposals'
import { readEdielTransportExceptionAlarms } from '@/lib/ediel/transport/exception/administratorAlarms'
import Page from '@/app/admin/ediel/certificate-trust/page'

const id = '11111111-1111-4111-8111-111111111111'
const other = '22222222-2222-4222-8222-222222222222'
const input = { companyId: id, actorUserId: other }
const now = '2027-01-15T12:00:00Z'
const bad = 'private@example.invalid'
const proposal = { id, environment: 'test', receiverEdielId: '12345', registerVersion: '1',
  proposedBy: other, proposedAt: now, validFrom: null, validTo: null }
const crl = { id, code: 'download', failedAt: now, url: 'https://example.invalid/list', previousNextUpdate: null }
const plaintext = { id, messageId: other, environment: 'test', receiverEdielId: '12345', createdAt: now }
const alarm = { id, attemptId: other, messageId: id, responsibleUserId: other, createdAt: now,
  facts: { case: 'crl_refresh_failure', mandatoryTls: true, administratorAlarm: true } }
const reply = (data: unknown) => rpc.mockResolvedValueOnce({ data, error: null })

beforeEach(() => {
  rpc.mockReset()
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  const logged = JSON.stringify(vi.mocked(console.error).mock.calls)
  vi.restoreAllMocks()
  expect(logged).not.toContain(bad)
})

describe('Ediel display lists isolate unreadable rows after the scoped RPC', () => {
  it('keeps readable proposals and both kinds of alarms and reports each list separately', async () => {
    reply({ proposals: [{ ...proposal, proposedBy: bad }, proposal],
      crlAlarms: [crl, { ...crl, id: bad }], plaintextAlarms: [{ ...plaintext, reason: bad }, plaintext] })
    await expect(readTrustAdminOverview(input)).resolves.toEqual({
      proposals: [proposal], crlAlarms: [crl], plaintextAlarms: [plaintext],
      rejected: { proposals: 1, crlAlarms: 1, plaintextAlarms: 1 },
    })
    for (const list of ['ediel_trust_proposals', 'ediel_trust_crl_alarms', 'ediel_trust_plaintext_alarms']) {
      expect(console.error).toHaveBeenCalledWith('gridex_list_rows_rejected', { list, rejected: 1, total: 2 })
    }
  })

  it('does not present an unreadable alarm section as clear, or lose an unrelated proposal', async () => {
    reply({ proposals: [proposal], crlAlarms: [bad], plaintextAlarms: [] })
    const html = renderToStaticMarkup(await Page())
    expect(html).toContain(proposal.receiverEdielId)
    expect(html).toContain('Antal poster som inte kunde visas')
    expect(html).not.toContain('Inga CRL-larm')
    expect(html).toContain('Inga klartextlarm')
    expect(html).not.toContain(bad)
  })

  it('rejects the whole proposal with bad evidence, preserving its neighbour intact', async () => {
    const source = { id, environment: 'test', authorityVersionId: other, url: crl.url,
      evidence: { certificates: [{ table: 'cache', id, fingerprintSha256: 'a'.repeat(64) }] },
      proposedBy: other, proposedAt: now }
    reply([{ ...source, evidence: { certificates: [bad] } }, source])
    await expect(readPendingCrlSourceProposals(input)).resolves.toEqual([source])
    expect(console.error).toHaveBeenCalledWith('gridex_list_rows_rejected',
      { list: 'ediel_crl_source_proposals', rejected: 1, total: 2 })
    reply([bad])
    await expect(readPendingCrlSourceProposals(input)).rejects.toThrow('ediel_crl_source_proposals_unreadable')
  })

  it('keeps unrelated transport alarms while skipping malformed rows and both sides of a conflict', async () => {
    const duplicate = { ...alarm, attemptId: id }
    reply([{ ...alarm, facts: { ...alarm.facts, mandatoryTls: false, extra: bad } }, duplicate, alarm, { ...duplicate, id: other }])
    await expect(readEdielTransportExceptionAlarms(input)).resolves.toMatchObject([{ attemptId: other }])
    expect(console.error).toHaveBeenCalledWith('gridex_list_rows_rejected',
      { list: 'ediel_transport_exception_alarms', rejected: 1, total: 4 })
    expect(console.error).toHaveBeenCalledWith('ediel_transport_exception_alarm_duplicate_attempt', { rejected: 2 })
    reply(Array.from({ length: 101 }, () => alarm))
    await expect(readEdielTransportExceptionAlarms(input)).rejects.toThrow()
  })

  it('still fails closed on a denied RPC or malformed container', async () => {
    for (const read of [readTrustAdminOverview, readPendingCrlSourceProposals, readEdielTransportExceptionAlarms]) {
      rpc.mockResolvedValueOnce({ error: { code: '42501' }, data: [] })
      await expect(read(input)).rejects.toMatchObject({ code: '42501' })
      reply({})
      await expect(read(input)).rejects.toThrow()
    }
  })
})

it('keeps 64-character receiver references but isolates longer values in each list', async () => {
  const valid = '4'.repeat(64)
  const long = valid + '5'
  reply({ proposals: [long, valid].map(receiverEdielId => ({ ...proposal, receiverEdielId })),
    crlAlarms: [], plaintextAlarms: [valid, long].map(receiverEdielId => ({ ...plaintext, receiverEdielId })) })
  await expect(readTrustAdminOverview(input)).resolves.toEqual({
    proposals: [{ ...proposal, receiverEdielId: valid }], crlAlarms: [],
    plaintextAlarms: [{ ...plaintext, receiverEdielId: valid }], rejected: { proposals: 1, plaintextAlarms: 1 },
  })
})
