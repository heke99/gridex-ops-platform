// QB23 (avtalsmallar-plan avsnitt 7, punkt 2): a signed PDF that staff upload in
// the customer intake reached the customer by no mail. After the upload is
// archived (the import trigger binds the signed_contract_pdf row and the
// contract hash) the customer gets one copy of exactly those bytes
// (contract.copy_sent, keyed on contract + document hash, so never twice, also
// not together with the contract-create upload). Without a contract nothing is
// sent, a failed upload sends nothing, and a failed copy never fails the intake.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ save: vi.fn(), upload: vi.fn(), audit: vi.fn(), consent: vi.fn(), copy: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-contracts/signedAgreementDocument', () => ({ registerSignedAgreementDocument: (row: unknown) => io.save(null, row) }))
vi.mock('@/lib/customer-legal/dynamicPriceConsent', () => ({
  confirmStaffDynamicPriceConsentForImport: io.consent, STAFF_DYNAMIC_PRICE_CONSENT_REQUIRED_MESSAGE: 'samtycke',
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { storage: { from: () => ({ upload: io.upload }) } } }))
vi.mock('@/lib/supabase/server', () => ({ createSupabaseServerClient: async () => ({}) }))
vi.mock('@/app/admin/customers/actions.part-1', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/app/admin/customers/actions.part-1')>(), insertAuditLog: io.audit,
}))
vi.mock('@/lib/customer-contracts/signedContractCopy', () => ({ sendSignedContractCopy: io.copy }))

import { uploadCustomerIntakeDocuments } from '@/app/admin/customers/actions.part-2'

const file = () => new File(['%PDF-1.4\nintake\n%%EOF'], 'signed.pdf', { type: 'application/pdf' })
const params = (company: 'a' | 'b', contractId: string | null) => ({
  companyId: `company-${company}`, actorUserId: `staff-${company}`, customerId: `customer-${company}`, siteId: null,
  meteringPointId: null, contractId, existingPowerOfAttorneyId: null, existingAuthorizationDocumentId: null, signedScopes: [],
  signedAgreementFile: file(), dynamicPriceConsentConfirmed: true, signedPowerOfAttorneyFile: null, gridInvoiceFile: null,
  authorizationValidFrom: null, authorizationValidTo: null,
})

beforeEach(() => {
  for (const mock of Object.values(io)) mock.mockReset()
  io.consent.mockResolvedValue('recorded')
  io.upload.mockResolvedValue({ error: null })
  io.audit.mockResolvedValue(undefined)
  io.save.mockImplementation(async (_client: unknown, row: { companyId: string }) => ({ id: `authorization-${row.companyId}` }))
  io.copy.mockResolvedValue({ ok: true, status: 'queued', recipient: 'kund@example.test', documentSha256: 'a'.repeat(64), communicationLogId: 'log-1' })
})

describe('the customer copy after a signed PDF uploaded in the intake', () => {
  it('is requested once per company, for that company\'s contract and customer, after the archived upload', async () => {
    await uploadCustomerIntakeDocuments(params('a', 'contract-a'))
    await uploadCustomerIntakeDocuments(params('b', 'contract-b'))
    expect(io.copy).toHaveBeenCalledTimes(2)
    expect(io.copy).toHaveBeenNthCalledWith(1, { companyId: 'company-a', contractId: 'contract-a', customerId: 'customer-a', source: 'signed_upload', actorUserId: 'staff-a' })
    expect(io.copy).toHaveBeenNthCalledWith(2, { companyId: 'company-b', contractId: 'contract-b', customerId: 'customer-b', source: 'signed_upload', actorUserId: 'staff-b' })
    expect(io.copy.mock.invocationCallOrder[0]).toBeGreaterThan(io.save.mock.invocationCallOrder[0])
  })

  it('is not requested without a contract or when the upload fails', async () => {
    await expect(uploadCustomerIntakeDocuments(params('a', null))).rejects.toThrow('kan bara laddas upp tillsammans med ett avtal')
    expect(io.upload).not.toHaveBeenCalled()
    io.upload.mockResolvedValueOnce({ error: new Error('upload failed') })
    await expect(uploadCustomerIntakeDocuments(params('a', 'contract-a'))).rejects.toThrow('upload failed')
    expect(io.copy).not.toHaveBeenCalled()
  })

  it('a refused or failing copy never fails the intake upload', async () => {
    const warn = vi.spyOn(console, 'error').mockImplementation(() => {})
    io.copy.mockResolvedValueOnce({ ok: false, code: 'recipient_missing', message: 'Kunden saknar e-postadress.' })
    await expect(uploadCustomerIntakeDocuments(params('a', 'contract-a'))).resolves.toMatchObject({ uploadedDocumentIds: ['authorization-company-a'] })
    io.copy.mockRejectedValueOnce(new Error('mail down'))
    await expect(uploadCustomerIntakeDocuments(params('a', 'contract-a'))).resolves.toMatchObject({ uploadedDocumentIds: ['authorization-company-a'] })
    expect(io.copy).toHaveBeenCalledTimes(2)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })
})
