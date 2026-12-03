// finding: tenant-storage F1/F2 bypass (reviewer: percent-encoded dot segments)
import { describe, expect, it } from 'vitest'
import { isCompanyPrefixedStorageObject, legacyCustomerRootSegment, normalizedStorageObjectName } from '@/lib/tenant/storageObjectScope'

const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'

describe('storage object names that Storage/fetch would decode or resolve are refused', () => {
  it.each([
    `companies/${A}/%2e%2e/%2e%2e/companies/${B}/secret.pdf`,
    `companies/${A}/%2E%2E/%2E%2E/companies/${B}/secret.pdf`,
    `companies/${A}/.%2e/.%2e/companies/${B}/secret.pdf`,
    `companies/${A}/%2e./%2e./companies/${B}/secret.pdf`,
    `companies/${A}/x%2f..%2f..%2fcompanies%2f${B}%2fsecret.pdf`,
    `companies/${A}/a.pdf?/../../companies/${B}/s.pdf`,
    `companies/${A}/a.pdf#/../../companies/${B}/s.pdf`,
    `companies/${A}/a b.pdf`,
    `companies/${A}/filå.pdf`,
    `${A}/%2e%2e/companies/${B}/secret.pdf`,
  ])('refuses %s', name => {
    expect(normalizedStorageObjectName(name)).toBeNull()
  })

  it('still accepts the canonical company prefix and legacy customer root', () => {
    const ok = normalizedStorageObjectName(`companies/${A}/invoices/2026-11/inv_1.pdf`)
    expect(ok).not.toBeNull()
    expect(isCompanyPrefixedStorageObject(ok!, A)).toBe(true)
    expect(isCompanyPrefixedStorageObject(ok!, B)).toBe(false)
    const legacy = normalizedStorageObjectName(`${B}/fullmakt.pdf`)
    expect(legacy && legacyCustomerRootSegment(legacy)).toBe(B)
  })
})

describe('POA document path check refuses encoded traversal', () => {
  it('rejects %2e%2e out of the customer prefix and keeps the canonical path', async () => {
    const { assertPoaDocumentPath } = await import('@/lib/customers/poaDocuments')
    const C = '33333333-3333-4333-8333-333333333333'
    const scope = { companyId: A, customerId: C, powerOfAttorneyId: '44444444-4444-4444-8444-444444444444' } as never
    expect(() => assertPoaDocumentPath(`companies/${A}/customers/${C}/%2e%2e/%2e%2e/%2e%2e/companies/${B}/x.pdf`, scope)).toThrow()
    expect(() => assertPoaDocumentPath(`${C}/%2e%2e/companies/${B}/x.pdf`, scope)).toThrow()
    expect(() => assertPoaDocumentPath(`companies/${A}/customers/${C}/powers-of-attorney/p/fullmakt.pdf`, scope)).not.toThrow()
  })
})
