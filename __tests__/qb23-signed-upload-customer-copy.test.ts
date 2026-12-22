// QB23 (avtalsmallar-plan avsnitt 7, punkt 2): a signed PDF that staff upload
// when the contract is created reached the customer by no mail at all. Once the
// import is confirmed (directly, or by the exact read-back after a lost
// response) the customer gets one copy of the archived bytes
// (contract.copy_sent, keyed on contract + document hash, so never twice). A
// failed import sends nothing, and a failed copy never undoes the import.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  save: vi.fn(), upload: vi.fn(), consent: vi.fn(), copy: vi.fn(),
  rows: {} as Record<string, { data: unknown; error: unknown }>,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-contracts/frozenFeeGate', () => ({ requireFrozenFeesForSigning: async () => undefined }))
vi.mock('@/lib/customer-contracts/signedAgreementDocument', () => ({ registerSignedAgreementDocument: (row: unknown) => io.save(null, row) }))
vi.mock('@/lib/customer-legal/dynamicPriceConsent', () => ({ confirmStaffDynamicPriceConsentForImport: io.consent }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { storage: { from: () => ({ upload: io.upload }) } } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({
  from: (table: string) => {
    const chain = { select: () => chain, eq: () => chain, maybeSingle: async () => io.rows[table] ?? { data: null, error: null } }
    return chain
  },
}) }))
vi.mock('@/lib/customer-contracts/signedContractCopy', () => ({ sendSignedContractCopy: io.copy }))

import { UPLOADED_SALE } from './helpers/salesChannelFixture'
import { importSignedAgreementForContract } from '@/lib/customer-contracts/importSignedAgreement'

const file = new File(['%PDF-1.4\nunit\n%%EOF'], 'signed.pdf', { type: 'application/pdf' })
const input = { companyId: 'company-a', customerId: 'customer-a', contractId: 'contract-a', siteId: null, meteringPointId: null, file,
  declaredSignedDate: null, dynamicPriceConsentConfirmed: true, actorUserId: 'staff-a', salesChannel: UPLOADED_SALE }

beforeEach(() => {
  io.save.mockReset(); io.upload.mockReset(); io.consent.mockReset(); io.copy.mockReset()
  io.rows = {}
  io.consent.mockResolvedValue('recorded')
  io.upload.mockResolvedValue({ error: null })
  io.copy.mockResolvedValue({ ok: true, status: 'queued', recipient: 'kund@example.test', documentSha256: 'a'.repeat(64), communicationLogId: 'log-1' })
})

describe('the customer copy after a staff-uploaded signed PDF', () => {
  it('is requested once, in the contract\'s company, after a confirmed import', async () => {
    io.save.mockResolvedValueOnce({ id: 'authorization-a' })
    await expect(importSignedAgreementForContract(input)).resolves.toEqual({ documentId: 'authorization-a' })
    expect(io.copy).toHaveBeenCalledOnce()
    expect(io.copy).toHaveBeenCalledWith({ companyId: 'company-a', contractId: 'contract-a', customerId: 'customer-a', source: 'signed_upload', actorUserId: 'staff-a' })
    expect(io.copy.mock.invocationCallOrder[0]).toBeGreaterThan(io.save.mock.invocationCallOrder[0])
  })

  it('is not requested when the import fails', async () => {
    io.save.mockRejectedValueOnce(new Error('import refused'))
    await expect(importSignedAgreementForContract(input)).rejects.toThrow('import refused')
    io.upload.mockResolvedValueOnce({ error: new Error('upload failed') })
    await expect(importSignedAgreementForContract(input)).rejects.toThrow('upload failed')
    expect(io.copy).not.toHaveBeenCalled()
  })

  it('a refused or failing copy never fails the confirmed import', async () => {
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {})
    io.save.mockResolvedValue({ id: 'authorization-a' })
    io.copy.mockResolvedValueOnce({ ok: false, code: 'recipient_missing', message: 'Kunden saknar e-postadress.' })
    await expect(importSignedAgreementForContract(input)).resolves.toEqual({ documentId: 'authorization-a' })
    io.copy.mockRejectedValueOnce(new Error('mail down'))
    await expect(importSignedAgreementForContract(input)).resolves.toEqual({ documentId: 'authorization-a' })
    expect(io.copy).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
