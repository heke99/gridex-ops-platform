// Samlad åtgärdsplan 2026-12-19 (2v): scheduled retry of the follow-up of an
// accepted fullmakt signing link (archive, confirmation) and the unblocking of
// work that waited for the fullmakt (gap L4). Per company, bounded, idempotent.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

type Call = { company: string; table: string; filters: Array<[string, ...unknown[]]> }
const mocks = vi.hoisted(() => ({
  calls: [] as Call[],
  results: {} as Record<string, unknown>,
  rpc: vi.fn(),
  ensurePoaPdfArchive: vi.fn(),
  sendCompanyEmail: vi.fn(),
  unblock: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: mocks.rpc } }))
vi.mock('@/lib/supabase/tenantQuery', () => {
  const chain = (call: Call) => {
    const query: Record<string, unknown> = {}
    for (const method of ['eq', 'in', 'gte', 'order', 'limit', 'select', 'is']) {
      query[method] = vi.fn((...args: unknown[]) => { call.filters.push([method, ...args]); return query })
    }
    const result = () => {
      const value = mocks.results[call.table]
      return typeof value === 'function' ? (value as (c: Call) => unknown)(call) : value ?? { data: [], error: null }
    }
    query.maybeSingle = vi.fn(async () => result())
    query.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve)
    return query
  }
  return {
    tenantSelect: (company: string, table: string) => { const call: Call = { company, table, filters: [] }; mocks.calls.push(call); return chain(call) },
    tenantInsert: () => ({ then: (resolve: (value: unknown) => unknown) => Promise.resolve({ error: null }).then(resolve) }),
    tenantUpdate: () => { throw new Error('no update expected') },
  }
})
vi.mock('@/lib/customers/poaSigningLinkUnblock', () => ({ unblockWorkWaitingForPoaSigningLink: mocks.unblock }))
vi.mock('@/lib/customers/poaDocuments', () => ({ ensurePoaPdfArchive: mocks.ensurePoaPdfArchive }))
vi.mock('@/lib/email/sendCompanyEmail', () => ({ sendCompanyEmail: mocks.sendCompanyEmail }))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requireContractRecordsAvailable: vi.fn() }))
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({ evidenceIpHash: () => null }))
vi.mock('@/lib/email/poaMailEvidence', () => ({ poaMailEvidenceFingerprint: () => 'e'.repeat(64), poaPrintedValidityText: () => '' }))
vi.mock('@/lib/auth/urls', () => ({ getBaseAppUrl: () => 'https://sign.example.invalid' }))
vi.mock('@/lib/website/customerApplicationCommunication', () => ({
  companyEmailContext: async () => ({ name: 'Alpha El', supportEmail: 'support@alpha.example.invalid', replyTo: null }),
}))

import { completePoaSigningLinkFollowUp, type PoaSigningLinkView } from '@/lib/customers/poaSigningLink'
import { runPoaSigningLinkFollowUpForCompanies, runPoaSigningLinkFollowUpForCompany, type PoaSigningLinkFollowUpDeps } from '@/lib/customers/poaSigningLinkFollowUpCron'

const COMPANY = '00000000-0000-4000-8000-0000000000a1'
const OTHER_COMPANY = '00000000-0000-4000-8000-0000000000a2'
const CUSTOMER = '00000000-0000-4000-8000-0000000000c1'
const SITE = '00000000-0000-4000-8000-0000000000d1'
const CONTRACT = '00000000-0000-4000-8000-000000000101'
const NOW = new Date('2026-12-19T15:00:00.000Z')
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`

function link(n: number, extra: Record<string, unknown> = {}) {
  return { id: uuid(200 + n), company_id: COMPANY, customer_id: CUSTOMER, customer_contract_id: CONTRACT, customer_site_id: SITE,
    status: 'accepted', signer_kind: 'customer', expires_at: '2026-12-26T12:00:00Z', accepted_at: '2026-12-19T12:00:00Z',
    power_of_attorney_id: uuid(300 + n), terms_snapshot: { contract_name: 'Rörligt' }, terms_sha256: 't'.repeat(64), ...extra }
}
function poa(n: number, extra: Record<string, unknown> = {}) {
  return { id: uuid(300 + n), customer_id: CUSTOMER, customer_site_id: SITE, site_id: SITE, status: 'signed', revoked_at: null,
    document_id: `doc-${n}`, metadata: { poa_signing_link_archive_pending: false }, source: 'ops_poa_signing_link', ...extra }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.calls.length = 0
  mocks.results = {}
})

describe('scheduled follow-up of accepted links, one company', () => {
  it('retries only pending steps, unblocks archived links and skips revoked fullmakter, all within the company', async () => {
    mocks.results.power_of_attorney_signing_links = { data: [link(1), link(2), link(3), link(4)], error: null }
    mocks.results.powers_of_attorney = { data: [
      poa(1, { document_id: null, metadata: { poa_signing_link_archive_pending: true } }), // archive pending
      poa(2), // archived, confirmation missing
      poa(3), // archived and confirmed: nothing to retry
      poa(4, { revoked_at: '2026-12-19T13:00:00Z' }),
    ], error: null }
    mocks.results.communication_logs = { data: [{ id: 'log-3', status: 'queued', metadata: { poa_signing_link_id: uuid(203) } }], error: null }
    const completeFollowUp = vi.fn(async (view: PoaSigningLinkView) => view.linkId === uuid(201)
      ? { archive: 'pending' as const, confirmation: 'pending' as const } : { archive: 'archived' as const, confirmation: 'queued' as const })
    const unblock = vi.fn<PoaSigningLinkFollowUpDeps['unblock']>(async () => true)

    const result = await runPoaSigningLinkFollowUpForCompany({ companyId: COMPANY, now: NOW }, { completeFollowUp, unblock })

    expect(completeFollowUp.mock.calls.map(([view]) => view.linkId)).toEqual([uuid(201), uuid(202)])
    expect(completeFollowUp.mock.calls[0][0]).toMatchObject({ companyId: COMPANY, customerId: CUSTOMER, contractId: CONTRACT,
      powerOfAttorneyId: uuid(301), status: 'accepted', acceptedAt: '2026-12-19T12:00:00Z' })
    // Unblocking follows an archived fullmakt only (link 1's archive is still pending).
    expect(unblock.mock.calls.map(([view]) => view.linkId)).toEqual([uuid(202), uuid(203)])
    expect(result.links).toEqual([
      { linkId: uuid(201), followUp: { archive: 'pending', confirmation: 'pending' }, unblock: 'not_run' },
      { linkId: uuid(202), followUp: { archive: 'archived', confirmation: 'queued' }, unblock: 'done' },
      { linkId: uuid(203), followUp: 'not_needed', unblock: 'done' },
      { linkId: uuid(204), followUp: 'skipped', unblock: 'not_run' },
    ])
    expect(result.ok).toBe(false)
    expect(mocks.calls.every((call) => call.company === COMPANY)).toBe(true)
  })

  it('is bounded by the retry window and the per-run limit', async () => {
    await runPoaSigningLinkFollowUpForCompany({ companyId: COMPANY, now: NOW, limit: 5000 }, { completeFollowUp: vi.fn(), unblock: vi.fn() })
    const read = mocks.calls[0]
    expect(read.table).toBe('power_of_attorney_signing_links')
    expect(read.filters).toEqual(expect.arrayContaining([['eq', 'status', 'accepted'], ['gte', 'accepted_at', '2026-12-05T15:00:00.000Z'], ['limit', 100]]))
  })

  it('ignores a row of another company even if a read returned one', async () => {
    mocks.results.power_of_attorney_signing_links = { data: [link(1, { company_id: OTHER_COMPANY })], error: null }
    const completeFollowUp = vi.fn()
    expect(await runPoaSigningLinkFollowUpForCompany({ companyId: COMPANY, now: NOW }, { completeFollowUp, unblock: vi.fn() }))
      .toEqual({ companyId: COMPANY, ok: true, checked: 0, links: [] })
    expect(completeFollowUp).not.toHaveBeenCalled()
  })

  it('one company failing does not stop the next one', async () => {
    let first = true
    mocks.results.power_of_attorney_signing_links = { get data() { if (first) { first = false; throw new Error('db down') } return [] }, error: null }
    const results = await runPoaSigningLinkFollowUpForCompanies({ companyIds: [COMPANY, OTHER_COMPANY], now: NOW }, { completeFollowUp: vi.fn(), unblock: vi.fn() })
    expect(results).toEqual([
      { companyId: COMPANY, ok: false, checked: 0, links: [], errorCode: 'poa_signing_link_follow_up_company_failed' },
      { companyId: OTHER_COMPANY, ok: true, checked: 0, links: [] },
    ])
    // Each company reads its accepted links and its fullmakter starting today, and nothing else.
    expect(mocks.calls.map((call) => call.company)).toEqual([COMPANY, COMPANY, OTHER_COMPANY, OTHER_COMPANY])
  })
})

describe('a fullmakt chosen to start later (owner decision 2026-12-19)', () => {
  it('is followed up on its first valid day even when accepted outside the retry window', async () => {
    const old = link(5, { accepted_at: '2026-11-01T12:00:00Z' })
    // The retry-window read finds nothing; the read by fullmakt id finds the old link.
    mocks.results.power_of_attorney_signing_links = (call: Call) => ({
      data: call.filters.some(([method, column]) => method === 'in' && column === 'power_of_attorney_id') ? [old] : [], error: null })
    mocks.results.powers_of_attorney = { data: [poa(5, { valid_from: '2026-12-19' })], error: null }
    mocks.results.communication_logs = { data: [{ id: 'log-5', status: 'sent', metadata: { poa_signing_link_id: uuid(205) } }], error: null }
    const unblock = vi.fn<PoaSigningLinkFollowUpDeps['unblock']>(async () => true)
    const result = await runPoaSigningLinkFollowUpForCompany({ companyId: COMPANY, now: NOW }, { completeFollowUp: vi.fn(), unblock })
    expect(unblock.mock.calls.map(([view]) => view.linkId)).toEqual([uuid(205)])
    expect(result.links).toEqual([{ linkId: uuid(205), followUp: 'not_needed', unblock: 'done' }])
    const starting = mocks.calls.find((call) => call.table === 'powers_of_attorney')
    expect(starting?.filters).toEqual(expect.arrayContaining([['eq', 'source', 'ops_poa_signing_link'], ['eq', 'status', 'signed'],
      ['is', 'revoked_at', null], ['in', 'valid_from', ['2026-12-18', '2026-12-19']]]))
    expect(mocks.calls.every((call) => call.company === COMPANY)).toBe(true)
  })
})

describe('unblocking on the first completed archive', () => {
  const view: PoaSigningLinkView = { linkId: uuid(201), companyId: COMPANY, customerId: CUSTOMER, contractId: CONTRACT, status: 'accepted',
    signerKind: 'authorized_representative', expiresAt: '2026-12-26T12:00:00Z', acceptedAt: '2026-12-19T12:00:00Z',
    powerOfAttorneyId: uuid(301), terms: {} as PoaSigningLinkView['terms'], termsSha256: 't'.repeat(64) }

  function arrange(replayed: boolean) {
    mocks.results.powers_of_attorney = { data: poa(1, { reference: 'ref-1' }), error: null }
    mocks.results.power_of_attorney_signing_links = { data: { recipient_email: 'rita@b.example.invalid' }, error: null }
    mocks.results.company_email_templates = { data: { id: 'tpl' }, error: null }
    mocks.ensurePoaPdfArchive.mockResolvedValue({ path: 'p', pdf: Buffer.from('%PDF') })
    mocks.rpc.mockResolvedValue({ data: { power_of_attorney_id: uuid(301), replayed }, error: null })
    mocks.sendCompanyEmail.mockResolvedValue({ ok: true, log: { id: 'log' } })
    mocks.unblock.mockResolvedValue({ requeuedJobIds: [], resumedFacilityRequestIds: [] })
  }

  it('continues work for the same customer, facility and contract when the archive is first completed', async () => {
    arrange(false)
    expect(await completePoaSigningLinkFollowUp(view)).toEqual({ archive: 'archived', confirmation: 'queued' })
    expect(mocks.unblock).toHaveBeenCalledWith({ companyId: COMPANY, customerId: CUSTOMER, siteId: SITE, contractId: CONTRACT,
      powerOfAttorneyId: uuid(301), acceptedAt: '2026-12-19T12:00:00Z' })
  })

  it('does not repeat it on an archive replay (page re-read); the schedule covers a failed run', async () => {
    arrange(true)
    await completePoaSigningLinkFollowUp(view)
    expect(mocks.unblock).not.toHaveBeenCalled()
  })

  it('an unblock failure never fails the follow-up or the confirmation', async () => {
    arrange(false)
    mocks.unblock.mockRejectedValue(new Error('jobs table down'))
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await completePoaSigningLinkFollowUp(view)).toEqual({ archive: 'archived', confirmation: 'queued' })
    expect(mocks.sendCompanyEmail).toHaveBeenCalledTimes(1)
  })
})

describe('the scheduled route', () => {
  it('refuses a request without the scheduler secret before reading anything', async () => {
    const { GET } = await import('@/app/api/cron/customers/poa-signing-link-follow-up/route')
    const response = await GET(new NextRequest('https://ops.example.test/api/cron/customers/poa-signing-link-follow-up'))
    expect(response.status).toBe(401)
    expect(mocks.calls).toEqual([])
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
})
