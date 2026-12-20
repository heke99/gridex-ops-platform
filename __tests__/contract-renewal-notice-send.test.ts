// QB23: renewal and end notices go only through sendCompanyEmail and only from the company's
// own verified domain (owner decision 2026-12-20). The held result of the verified-sender rule
// ({ ok:false, held:true, error:'verified_sender_required', senderMode:'verified_sender_required' })
// is never treated as sent.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ sendCompanyEmail: vi.fn(), getEffectiveSender: vi.fn(), getCompanyEmailTemplate: vi.fn() }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: {} }))
vi.mock('@/lib/email/sendCompanyEmail', () => ({ sendCompanyEmail: mocks.sendCompanyEmail }))
vi.mock('@/lib/email/companyEmailSettings', () => ({ getEffectiveSender: mocks.getEffectiveSender }))
vi.mock('@/lib/email/emailTemplates', () => ({ getCompanyEmailTemplate: mocks.getCompanyEmailTemplate }))

import { companySenderVerified, mapNoticeSendResult, noticeIdempotencyKey, sendContractNoticeEmail } from '@/lib/contract-renewals/send'

const COMPANY = '00000000-0000-4000-8000-0000000000a1'
const OTHER = '00000000-0000-4000-8000-0000000000b1'
const input = {
  companyId: COMPANY, customerId: '00000000-0000-4000-8000-0000000000c1', contractId: '00000000-0000-4000-8000-000000000101',
  kind: 'binding_end_notice' as const, termEndOn: '2027-03-01', to: 'faktura.anna@example.invalid', variables: { term_end_date: '1 mars 2027' }, actorUserId: null,
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getEffectiveSender.mockImplementation(async (companyId: string) => companyId === COMPANY
    ? { mode: 'verified_domain', senderEmail: 'kundservice@alpha.example.invalid' }
    : { mode: 'fallback', senderEmail: 'noreply@platform.example.invalid' })
})

describe('send result mapping', () => {
  it('held, sent, skipped and failed', () => {
    expect(mapNoticeSendResult({ ok: false, held: true, error: 'verified_sender_required', senderMode: 'verified_sender_required', log: { id: 'log-1' } }))
      .toEqual({ outcome: 'held' })
    expect(mapNoticeSendResult({ ok: false, error: 'verified_sender_required', log: null })).toEqual({ outcome: 'held' })
    expect(mapNoticeSendResult({ ok: true, log: { id: 'log-2' }, senderMode: 'verified_domain' })).toEqual({ outcome: 'sent', logId: 'log-2', senderMode: 'verified_domain' })
    expect(mapNoticeSendResult({ ok: true, log: null })).toEqual({ outcome: 'failed', error: 'email_send_failed' })
    expect(mapNoticeSendResult({ ok: false, skipped: true, log: { id: 'log-3' } })).toEqual({ outcome: 'skipped' })
    expect(mapNoticeSendResult({ ok: false, error: 'email_delivery_uncertain_requires_reconciliation', log: { id: 'log-4' } }))
      .toEqual({ outcome: 'failed', error: 'email_delivery_uncertain_requires_reconciliation' })
  })
})

describe('verified sender only', () => {
  it('the platform fallback or a blocked sender is not verified', async () => {
    expect(await companySenderVerified(COMPANY)).toBe(true)
    expect(await companySenderVerified(OTHER)).toBe(false)
    mocks.getEffectiveSender.mockRejectedValueOnce(new Error('E-postavsändaren är avstängd för bolaget.'))
    expect(await companySenderVerified(COMPANY)).toBe(false)
  })

  it('without a verified sender nothing reaches sendCompanyEmail', async () => {
    expect(await sendContractNoticeEmail({ ...input, companyId: OTHER })).toEqual({ outcome: 'held' })
    expect(mocks.sendCompanyEmail).not.toHaveBeenCalled()
  })

  it('sends as a legal notice with one idempotency key per contract, kind and term end', async () => {
    mocks.sendCompanyEmail.mockResolvedValue({ ok: true, log: { id: 'log-9' }, senderMode: 'verified_domain' })
    expect(await sendContractNoticeEmail(input)).toEqual({ outcome: 'sent', logId: 'log-9', senderMode: 'verified_domain' })
    expect(mocks.sendCompanyEmail).toHaveBeenCalledWith(expect.objectContaining({
      companyId: COMPANY, customerId: input.customerId, eventKey: 'contract.renewal_information', templateKey: 'contract.renewal_information',
      to: input.to, legalOrCritical: true, idempotencyKey: `contract-renewal:binding_end_notice:${input.contractId}:2027-03-01`,
      metadata: expect.objectContaining({ contract_id: input.contractId, contract_notice_kind: 'binding_end_notice', term_end_on: '2027-03-01' }),
    }))
    expect(noticeIdempotencyKey('fixed_term_end_notice', input.contractId, '2027-03-01')).toBe(`contract-end-notice:${input.contractId}:2027-03-01`)
  })

  it('a held result after the check (sender lost meanwhile) is held, a throw is a failure', async () => {
    mocks.sendCompanyEmail.mockResolvedValueOnce({ ok: false, held: true, error: 'verified_sender_required', senderMode: 'verified_sender_required', log: { id: 'log-h' } })
    expect(await sendContractNoticeEmail(input)).toEqual({ outcome: 'held' })
    mocks.sendCompanyEmail.mockRejectedValueOnce(new Error('outbox down'))
    expect(await sendContractNoticeEmail(input)).toEqual({ outcome: 'failed', error: 'outbox down' })
  })
})
