// masterplan: owner decisions D4 (B1) and D7 (AVT-043), 2026-12-19
// Server library of the separate fullmakt signing link: hashing, e-mail to the
// right recipient, delivery audit, acceptance follow-up (archive + confirmation).
import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  sendCompanyEmail: vi.fn(),
  ensurePoaPdfArchive: vi.fn(),
  tenantSelect: vi.fn(),
  tenantInsert: vi.fn(),
  requireContractRecordsAvailable: vi.fn(),
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { rpc: mocks.rpc } }))
vi.mock('@/lib/email/sendCompanyEmail', () => ({ sendCompanyEmail: mocks.sendCompanyEmail }))
vi.mock('@/lib/customers/poaDocuments', () => ({ ensurePoaPdfArchive: mocks.ensurePoaPdfArchive }))
vi.mock('@/lib/supabase/tenantQuery', () => ({ tenantSelect: mocks.tenantSelect, tenantInsert: mocks.tenantInsert }))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requireContractRecordsAvailable: mocks.requireContractRecordsAvailable }))
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({ evidenceIpHash: (ip: string | null) => (ip ? `hmac:${ip}` : null) }))
vi.mock('@/lib/email/poaMailEvidence', async (importOriginal) => ({ ...await importOriginal<object>(), poaMailEvidenceFingerprint: () => 'e'.repeat(64) }))
vi.mock('@/lib/auth/urls', () => ({ getBaseAppUrl: () => 'https://sign.example.invalid' }))
const contact = vi.hoisted(() => ({ supportEmail: 'support@alpha.example.invalid' as string | null, replyTo: null as string | null }))
vi.mock('@/lib/website/customerApplicationCommunication', () => ({
  companyEmailContext: async () => ({ name: 'Alpha El', ...contact }),
}))

import {
  acceptPoaSigningLink,
  createAndSendPoaSigningLink,
  hashPoaSigningLinkToken,
  openPoaSigningLink,
  readPoaSigningLinkFollowUp,
  revokePoaSigningLink,
} from '@/lib/customers/poaSigningLink'

const COMPANY = '00000000-0000-4000-8000-0000000000a1'
const CUSTOMER = '00000000-0000-4000-8000-0000000000c1'
const CONTRACT = '00000000-0000-4000-8000-000000000101'
const LINK = '00000000-0000-4000-8000-000000000201'
const POA = '00000000-0000-4000-8000-000000000301'
const ACTOR = '00000000-0000-4000-8000-0000000000e1'
const sha = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex')

function chain(result: unknown) {
  const query: Record<string, unknown> = {}
  for (const method of ['eq', 'in', 'select', 'is', 'order', 'limit']) query[method] = vi.fn(() => query)
  query.maybeSingle = vi.fn(async () => result)
  query.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result).then(resolve)
  return query
}

function created(overrides: Record<string, unknown> = {}) {
  return {
    link_id: LINK, company_id: COMPANY, customer_id: CUSTOMER, customer_contract_id: CONTRACT, customer_site_id: 'site-1',
    metering_point_id: null, status: 'pending', signer_kind: 'customer', recipient_email: 'kund@example.invalid',
    expires_at: '2026-12-26T12:00:00Z', superseded_link_id: null, terms_sha256: 't'.repeat(64),
    terms: { contract_name: 'Rörligt', contract_number: 'A-1', signer: { name: 'Kim Kund' }, customer: { name: 'Kim Kund' } },
    ...overrides,
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  contact.supportEmail = 'support@alpha.example.invalid'
  mocks.requireContractRecordsAvailable.mockResolvedValue(undefined)
})

describe('starting a link', () => {
  it('stores only the token hash, mails the raw token link to the recipient and records the delivery', async () => {
    mocks.rpc.mockImplementation(async (name: string) => (name === 'gridex_create_poa_signing_link_v2'
      ? { data: created(), error: null } : { data: { outcome: 'sent' }, error: null }))
    mocks.sendCompanyEmail.mockResolvedValue({ ok: true, log: { id: 'log-1' } })

    const result = await createAndSendPoaSigningLink({ companyId: COMPANY, customerId: CUSTOMER, contractId: CONTRACT, actorUserId: ACTOR })

    expect(result).toMatchObject({ linkId: LINK, delivery: 'sent', recipientEmail: 'kund@example.invalid', signerKind: 'customer' })
    expect(mocks.requireContractRecordsAvailable).toHaveBeenCalledWith({ companyId: COMPANY, contractId: CONTRACT })
    const createArgs = mocks.rpc.mock.calls[0][1] as Record<string, unknown>
    const mail = mocks.sendCompanyEmail.mock.calls[0][0] as { variables: Record<string, unknown> }
    const token = String(mail.variables.power_of_attorney_url).replace('https://sign.example.invalid/sign/fullmakt/', '')
    expect(token).toMatch(/^[0-9a-f]{64}$/)
    expect(createArgs).toMatchObject({ p_company_id: COMPANY, p_customer_id: CUSTOMER, p_contract_id: CONTRACT, p_actor_user_id: ACTOR,
      p_token_hash: sha(token), p_representative: null,
      p_validity: { schema: 'gridex_poa_validity_choice_v1', starts: 'on_signing', start_date: null, ends: 'months', months: 12, end_date: null } })
    expect(createArgs).not.toHaveProperty('p_expires_in_hours')
    expect(JSON.stringify(createArgs)).not.toContain(token)
    expect(mail).toMatchObject({ companyId: COMPANY, customerId: CUSTOMER, to: 'kund@example.invalid',
      templateKey: 'contract.power_of_attorney_required', legalOrCritical: true, idempotencyKey: `poa_signing_link:${LINK}:request`,
      variables: { customer_name: 'Kim Kund', company_name: 'Alpha El', contract_name: 'Rörligt', support_email: 'support@alpha.example.invalid' } })
    expect(mocks.rpc).toHaveBeenLastCalledWith('gridex_record_poa_signing_link_delivery_v1', expect.objectContaining({
      p_company_id: COMPANY, p_link_id: LINK, p_outcome: 'sent', p_communication_log_id: 'log-1' }))
  })

  it('names the company as customer service, never the recipient, when the company has no approved contact', async () => {
    contact.supportEmail = null
    mocks.rpc.mockImplementation(async (name: string) => (name === 'gridex_create_poa_signing_link_v2'
      ? { data: created(), error: null } : { data: { outcome: 'sent' }, error: null }))
    mocks.sendCompanyEmail.mockResolvedValue({ ok: true, log: { id: 'log-1' } })
    await createAndSendPoaSigningLink({ companyId: COMPANY, customerId: CUSTOMER, contractId: CONTRACT, actorUserId: ACTOR })
    expect(mocks.sendCompanyEmail.mock.calls[0][0]).toMatchObject({ to: 'kund@example.invalid', variables: { support_email: 'kundservice hos Alpha El' } })
  })

  it('sends a business customer link to the representative given, with a normalised identity', async () => {
    mocks.rpc.mockImplementation(async (name: string) => (name === 'gridex_create_poa_signing_link_v2'
      ? { data: created({ signer_kind: 'authorized_representative', recipient_email: 'rita@b.example.invalid' }), error: null }
      : { data: {}, error: null }))
    mocks.sendCompanyEmail.mockResolvedValue({ ok: true, log: { id: 'log-2' } })
    await createAndSendPoaSigningLink({ companyId: COMPANY, customerId: CUSTOMER, contractId: CONTRACT, actorUserId: ACTOR,
      representative: { name: ' Rita R ', role: 'firmatecknare', email: 'Rita@B.example.invalid', personalNumber: '850505-1238' } })
    expect(mocks.rpc.mock.calls[0][1]).toMatchObject({ p_representative: { name: 'Rita R', role: 'firmatecknare',
      email: 'rita@b.example.invalid', personal_number: '198505051238' } })
    expect(mocks.sendCompanyEmail.mock.calls[0][0]).toMatchObject({ to: 'rita@b.example.invalid' })
  })

  it('rejects an invalid representative before anything is written', async () => {
    await expect(createAndSendPoaSigningLink({ companyId: COMPANY, customerId: CUSTOMER, contractId: CONTRACT, actorUserId: ACTOR,
      representative: { name: 'Rita', role: 'firmatecknare', email: 'rita@b.example.invalid', personalNumber: '850505-1234' } }))
      .rejects.toThrow(/Personnumret/)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('records send_failed when the e-mail is not queued or the queue throws', async () => {
    mocks.rpc.mockImplementation(async (name: string) => (name === 'gridex_create_poa_signing_link_v2'
      ? { data: created(), error: null } : { data: {}, error: null }))
    mocks.sendCompanyEmail.mockResolvedValueOnce({ ok: false, log: { id: 'log-3' }, error: 'sender' })
    expect((await createAndSendPoaSigningLink({ companyId: COMPANY, customerId: CUSTOMER, contractId: CONTRACT, actorUserId: ACTOR })).delivery)
      .toBe('send_failed')
    expect(mocks.rpc).toHaveBeenLastCalledWith('gridex_record_poa_signing_link_delivery_v1', expect.objectContaining({
      p_outcome: 'send_failed', p_error_code: 'email_not_queued' }))
    mocks.sendCompanyEmail.mockRejectedValueOnce(new Error('outbox down'))
    await createAndSendPoaSigningLink({ companyId: COMPANY, customerId: CUSTOMER, contractId: CONTRACT, actorUserId: ACTOR })
    expect(mocks.rpc).toHaveBeenLastCalledWith('gridex_record_poa_signing_link_delivery_v1', expect.objectContaining({
      p_outcome: 'send_failed', p_error_code: 'email_queue_failed' }))
  })

  it('freezes the staff validity choice and refuses an invalid one before anything is written', async () => {
    mocks.rpc.mockImplementation(async (name: string) => (name === 'gridex_create_poa_signing_link_v2'
      ? { data: created(), error: null } : { data: {}, error: null }))
    mocks.sendCompanyEmail.mockResolvedValue({ ok: true, log: { id: 'log-v' } })
    await createAndSendPoaSigningLink({ companyId: COMPANY, customerId: CUSTOMER, contractId: CONTRACT, actorUserId: ACTOR,
      validity: { starts: 'on_signing', ends: 'months', months: '24' } })
    expect(mocks.rpc.mock.calls[0][1]).toMatchObject({ p_validity: { starts: 'on_signing', ends: 'months', months: 24, end_date: null } })
    mocks.rpc.mockClear()
    await expect(createAndSendPoaSigningLink({ companyId: COMPANY, customerId: CUSTOMER, contractId: CONTRACT, actorUserId: ACTOR,
      validity: { starts: 'fixed_date', start_date: '2020-01-01' } })).rejects.toThrow('Startdatumet kan inte ligga bakåt i tiden.')
    expect(mocks.rpc).not.toHaveBeenCalled()
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'poa_validity_too_long' } })
    await expect(createAndSendPoaSigningLink({ companyId: COMPANY, customerId: CUSTOMER, contractId: CONTRACT, actorUserId: ACTOR }))
      .rejects.toThrow('Fullmakten kan gälla högst 36 månader.')
  })

  it('refuses a database receipt for another company and maps database refusals to staff messages', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: created({ company_id: 'other' }), error: null })
    await expect(createAndSendPoaSigningLink({ companyId: COMPANY, customerId: CUSTOMER, contractId: CONTRACT, actorUserId: ACTOR }))
      .rejects.toThrow('poa_signing_link_receipt_invalid')
    expect(mocks.sendCompanyEmail).not.toHaveBeenCalled()
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'poa_signing_link_valid_poa_exists' } })
    await expect(createAndSendPoaSigningLink({ companyId: COMPANY, customerId: CUSTOMER, contractId: CONTRACT, actorUserId: ACTOR }))
      .rejects.toThrow('Avtalet har redan en giltig fullmakt för leverantörsbytet.')
    mocks.rpc.mockResolvedValueOnce({ data: null, error: { message: 'poa_signing_link_scope_invalid' } })
    await expect(revokePoaSigningLink({ companyId: COMPANY, linkId: LINK, actorUserId: ACTOR, reason: 'fel' }))
      .rejects.toThrow('Länken hittades inte i valt bolag.')
  })
})

describe('the token link', () => {
  it('a malformed token is not found without reaching the database', async () => {
    expect(await openPoaSigningLink('../etc')).toEqual({ ok: false, code: 'not_found' })
    expect(await acceptPoaSigningLink({ token: 'x', termsSha256: 'y' })).toEqual({ read: { ok: false, code: 'not_found' }, followUp: null })
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(() => hashPoaSigningLinkToken('A'.repeat(63))).toThrow('poa_signing_link_token_invalid')
  })

  it('passes the refusal code through and an unknown code as not_found', async () => {
    const token = 'a'.repeat(64)
    mocks.rpc.mockResolvedValueOnce({ data: { ok: false, code: 'expired' }, error: null })
    expect(await openPoaSigningLink(token)).toEqual({ ok: false, code: 'expired' })
    expect(mocks.rpc).toHaveBeenCalledWith('gridex_open_poa_signing_link_v1', { p_token_hash: sha(token) })
    mocks.rpc.mockResolvedValueOnce({ data: { ok: false, code: 'weird' }, error: null })
    expect(await openPoaSigningLink(token)).toEqual({ ok: false, code: 'not_found' })
  })

  const acceptedView = { ok: true, already_accepted: false, link_id: LINK, company_id: COMPANY, customer_id: CUSTOMER,
    customer_contract_id: CONTRACT, status: 'accepted', signer_kind: 'customer', expires_at: '2026-12-26T12:00:00Z',
    accepted_at: '2026-12-19T12:00:00Z', power_of_attorney_id: POA, terms_sha256: 't'.repeat(64),
    terms: { contract_name: 'Rörligt', contract_number: 'A-1', facility: { facility_id: '735999000000000017' } } }

  it('accepts with the shown terms and signer evidence, archives the PDF and mails the confirmation with it', async () => {
    const pdf = Buffer.from('%PDF-1.4 test')
    mocks.rpc.mockImplementation(async (name: string) => {
      if (name === 'gridex_accept_poa_signing_link_v1') return { data: acceptedView, error: null }
      if (name === 'gridex_complete_poa_signing_link_archive_v1') return { data: { power_of_attorney_id: POA }, error: null }
      return { data: null, error: { message: 'unexpected' } }
    })
    mocks.tenantSelect.mockImplementation((_company: string, table: string) => chain(table === 'power_of_attorney_signing_links'
      ? { data: { recipient_email: 'kund@example.invalid' }, error: null }
      : { data: { id: POA, reference: 'poa_verification_1', fullmakt_snapshot: { signer: { name: 'Kim Kund' },
        valid_from: '2027-01-15', valid_to: '2028-01-14' } }, error: null }))
    mocks.tenantInsert.mockReturnValue(chain({ error: null }))
    mocks.ensurePoaPdfArchive.mockResolvedValue({ path: `companies/${COMPANY}/customers/${CUSTOMER}/powers-of-attorney/${POA}/fullmakt-x.pdf`, pdf })
    mocks.sendCompanyEmail.mockResolvedValue({ ok: true, log: { id: 'log-c' } })

    const token = 'b'.repeat(64)
    const result = await acceptPoaSigningLink({ token, termsSha256: 'T'.repeat(64), ipAddress: '203.0.113.7', userAgent: 'UA' })

    expect(result.read).toMatchObject({ ok: true, view: { powerOfAttorneyId: POA, status: 'accepted' } })
    expect(result.followUp).toEqual({ archive: 'archived', confirmation: 'queued' })
    expect(mocks.rpc).toHaveBeenCalledWith('gridex_accept_poa_signing_link_v1', { p_token_hash: sha(token), p_terms_sha256: 't'.repeat(64),
      p_signer_ip: '203.0.113.7', p_signer_ip_hash: 'hmac:203.0.113.7', p_user_agent: 'UA' })
    expect(mocks.ensurePoaPdfArchive).toHaveBeenCalledWith({ companyId: COMPANY, customerId: CUSTOMER, powerOfAttorneyId: POA })
    expect(mocks.rpc).toHaveBeenCalledWith('gridex_complete_poa_signing_link_archive_v1', expect.objectContaining({
      p_company_id: COMPANY, p_customer_id: CUSTOMER, p_poa_id: POA, p_sha256: createHash('sha256').update(pdf).digest('hex'),
      p_size_bytes: pdf.byteLength }))
    expect(mocks.sendCompanyEmail).toHaveBeenCalledWith(expect.objectContaining({ to: 'kund@example.invalid',
      templateKey: 'poa.signing_link_confirmation', idempotencyKey: `poa_signing_link:${LINK}:confirmation`,
      attachments: [{ filename: 'fullmakt-poa_verification_1.pdf', content: pdf.toString('base64'), contentType: 'application/pdf' }],
      variables: expect.objectContaining({ customer_name: 'Kim Kund', facility_id: '735999000000000017',
        poa_validity_text: 'Fullmakten gäller från och med 2027-01-15 till och med 2028-01-14.' }) }))
    // Every read in the follow-up is bound to the link's company.
    expect(mocks.tenantSelect.mock.calls.every(([company]) => company === COMPANY)).toBe(true)
  })

  it('keeps the acceptance and sends no confirmation while the archive cannot be verified', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: acceptedView, error: null })
    mocks.tenantSelect.mockImplementation(() => chain({ data: { id: POA }, error: null }))
    mocks.ensurePoaPdfArchive.mockRejectedValue(new Error('storage down'))
    const result = await acceptPoaSigningLink({ token: 'c'.repeat(64), termsSha256: 't'.repeat(64), ipAddress: '203.0.113.7' })
    expect(result.read.ok).toBe(true)
    expect(result.followUp).toEqual({ archive: 'pending', confirmation: 'pending' })
    expect(mocks.sendCompanyEmail).not.toHaveBeenCalled()
  })

  it('keeps the specific status when the archive fails for a known cause', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: acceptedView, error: null })
    mocks.tenantSelect.mockImplementation(() => chain({ data: { id: POA }, error: null }))
    mocks.ensurePoaPdfArchive.mockRejectedValue(Object.assign(new Error('Fullmaktens kund vid godkännandet kan inte fastställas.'),
      { code: 'poa_acceptance_identity_uncertain', uncertain: ['kund'] }))
    const result = await acceptPoaSigningLink({ token: 'e'.repeat(64), termsSha256: 't'.repeat(64), ipAddress: '203.0.113.7' })
    expect(result.followUp).toEqual({ archive: 'pending', confirmation: 'pending', archiveIssue: {
      code: 'poa_acceptance_identity_uncertain', message: 'Fullmaktens kund vid godkännandet kan inte fastställas.', detail: { uncertain: ['kund'] } } })
    expect(mocks.sendCompanyEmail).not.toHaveBeenCalled()
  })

  it('a refusal runs no follow-up', async () => {
    mocks.rpc.mockResolvedValueOnce({ data: { ok: false, code: 'superseded' }, error: null })
    expect(await acceptPoaSigningLink({ token: 'd'.repeat(64), termsSha256: 't'.repeat(64), ipAddress: '203.0.113.7' }))
      .toEqual({ read: { ok: false, code: 'superseded' }, followUp: null })
    expect(mocks.ensurePoaPdfArchive).not.toHaveBeenCalled()
  })
})

describe('reading the follow-up state when the accepted page is viewed again', () => {
  const view = { linkId: LINK, companyId: COMPANY, customerId: CUSTOMER, contractId: CONTRACT, powerOfAttorneyId: POA,
    status: 'accepted', acceptedAt: '2026-12-19T12:00:00Z' } as unknown as Parameters<typeof readPoaSigningLinkFollowUp>[0]
  const reads = (poa: unknown, logs: unknown[]) => mocks.tenantSelect.mockImplementation((_company: string, table: string) =>
    chain(table === 'communication_logs' ? { data: logs, error: null } : { data: poa, error: null }))

  it('reports a completed follow-up without running anything', async () => {
    reads({ id: POA, document_id: 'doc-1', metadata: {} }, [{ id: 'log-1' }])
    expect(await readPoaSigningLinkFollowUp(view)).toEqual({ archive: 'archived', confirmation: 'queued' })
    expect(mocks.ensurePoaPdfArchive).not.toHaveBeenCalled()
    expect(mocks.sendCompanyEmail).not.toHaveBeenCalled()
    expect(mocks.rpc).not.toHaveBeenCalled()
    expect(mocks.tenantSelect.mock.calls.every(([company]) => company === COMPANY)).toBe(true)
  })

  it('reports a pending archive or confirmation, and nothing for a fullmakt it cannot read', async () => {
    reads({ id: POA, document_id: null, metadata: { poa_signing_link_archive_pending: true } }, [])
    expect(await readPoaSigningLinkFollowUp(view)).toEqual({ archive: 'pending', confirmation: 'pending' })
    reads(null, [])
    expect(await readPoaSigningLinkFollowUp(view)).toBeNull()
    expect(await readPoaSigningLinkFollowUp({ ...view, status: 'pending' } as typeof view)).toBeNull()
  })
})
