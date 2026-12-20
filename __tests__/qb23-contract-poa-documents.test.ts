// QB23 (avtalsmallar-plan avsnitt 7): the customer card shows, next to every
// contract including ended ones, the fullmakt PDF archived for that contract.
// The loader reads only the card's company and customer, and only fullmakter
// with an archived original. Two companies.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fake } from './helpers/signedContractFakeSupabase'

vi.mock('server-only', () => ({}))
vi.mock('@/lib/supabase/service', async () => ({ supabaseService: (await import('./helpers/signedContractFakeSupabase')).fakeSupabaseClient() }))

import { listContractPowerOfAttorneyDocuments } from '@/lib/customer-contracts/signedContractAccess'

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const companyA = uuid(1), companyB = uuid(2), customerA = uuid(11), otherCustomerA = uuid(12), customerB = uuid(21)
const contractA = uuid(101), contractEnded = uuid(102), contractB = uuid(201)
const poa = (id: number, companyId: string, customerId: string, contractId: string | null, documentPath: string | null, extra = {}) => ({
  id: uuid(id), company_id: companyId, customer_id: customerId, customer_contract_id: contractId, document_path: documentPath,
  reference: `POA-${id}`, status: 'signed', signed_at: '2026-11-02T09:00:00Z', accepted_at: '2026-11-02T09:00:00Z', created_at: `2026-11-0${id % 9 + 1}T09:00:00Z`, ...extra,
})

beforeEach(() => {
  fake.reset({
    powers_of_attorney: [
      poa(301, companyA, customerA, contractA, `${companyA}/${customerA}/fullmakt-301.pdf`),
      poa(302, companyA, customerA, contractEnded, `${companyA}/${customerA}/fullmakt-302.pdf`, { status: 'expired' }),
      poa(303, companyA, customerA, contractA, null),
      poa(304, companyA, otherCustomerA, contractA, `${companyA}/${otherCustomerA}/fullmakt-304.pdf`),
      poa(305, companyB, customerB, contractA, `${companyB}/${customerB}/fullmakt-305.pdf`),
      poa(306, companyB, customerB, contractB, `${companyB}/${customerB}/fullmakt-306.pdf`),
    ],
  })
})

describe('listContractPowerOfAttorneyDocuments', () => {
  it('maps each contract to the archived fullmakter of the card\'s company and customer, ended contracts included', async () => {
    const map = await listContractPowerOfAttorneyDocuments(companyA, customerA, [contractA, contractEnded, contractB])
    expect(map.get(contractA)?.map((row) => row.id)).toEqual([uuid(301)])
    expect(map.get(contractEnded)?.map((row) => row.id)).toEqual([uuid(302)])
    expect(map.get(contractEnded)?.[0]).toMatchObject({ reference: 'POA-302', status: 'expired' })
    expect(map.has(contractB)).toBe(false)
    for (const read of fake.reads) {
      expect(read.query).toContain(`company_id=eq.${companyA}`)
      expect(read.query).toContain(`customer_id=eq.${customerA}`)
    }
  })

  it('company B sees only its own fullmakt, never company A\'s', async () => {
    const map = await listContractPowerOfAttorneyDocuments(companyB, customerB, [contractA, contractB])
    expect(map.get(contractB)?.map((row) => row.id)).toEqual([uuid(306)])
    expect(map.get(contractA)?.map((row) => row.id)).toEqual([uuid(305)])
  })

  it('reads nothing for no contracts or malformed ids', async () => {
    expect(await listContractPowerOfAttorneyDocuments(companyA, customerA, [])).toEqual(new Map())
    expect(await listContractPowerOfAttorneyDocuments(companyA, 'x', [contractA])).toEqual(new Map())
    expect(await listContractPowerOfAttorneyDocuments(companyA, customerA, ['x'])).toEqual(new Map())
    expect(fake.reads).toEqual([])
  })
})
