// Samlad åtgärdsplan 2026-12-19, avsnitt 13 punkt 5: callers of
// ensurePoaPdfArchive keep the specific status of a known archive failure
// (uncertain signer identity, characters no font can draw) instead of a
// generic error. Website fullmakt archive wrapper; scoped to the company.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ ensurePoaPdfArchive: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customers/poaDocuments', () => ({ ensurePoaPdfArchive: mocks.ensurePoaPdfArchive }))

import { ensureWebsitePoaPdfArchive } from '@/lib/website/customerApplicationLegal'
import { WebsiteApplicationError } from '@/lib/website/customerApplicationShared'

const A = { companyId: 'company-a', customerId: 'customer-a', powerOfAttorneyId: 'poa-a' }
const B = { companyId: 'company-b', customerId: 'customer-b', powerOfAttorneyId: 'poa-b' }

beforeEach(() => { mocks.ensurePoaPdfArchive.mockReset() })

describe('website fullmakt archive', () => {
  it('returns the archive and calls it with the exact company scope', async () => {
    mocks.ensurePoaPdfArchive.mockResolvedValue({ path: 'p', pdf: Buffer.from('x') })
    await ensureWebsitePoaPdfArchive(A)
    await ensureWebsitePoaPdfArchive(B)
    expect(mocks.ensurePoaPdfArchive.mock.calls).toEqual([[A], [B]])
  })

  it.each([
    [{ code: 'poa_acceptance_identity_uncertain', uncertain: ['kund'] }, { uncertain: ['kund'] }],
    [{ code: 'poa_pdf_unsupported_characters', codePoints: ['U+1F600'] }, { code_points: ['U+1F600'] }],
  ])('maps a known cause %o to a 409 with its own code and detail', async (fields, detail) => {
    mocks.ensurePoaPdfArchive.mockRejectedValue(Object.assign(new Error('Specifik orsak.'), fields))
    const error = await ensureWebsitePoaPdfArchive(A).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(WebsiteApplicationError)
    expect(error).toMatchObject({ status: 409, code: fields.code, message: 'Specifik orsak.', stage: 'power_of_attorney',
      details: { power_of_attorney_id: 'poa-a', ...detail } })
  })

  it('passes any other failure through unchanged', async () => {
    const storage = new Error('storage down')
    mocks.ensurePoaPdfArchive.mockRejectedValue(storage)
    await expect(ensureWebsitePoaPdfArchive(B)).rejects.toBe(storage)
  })
})
