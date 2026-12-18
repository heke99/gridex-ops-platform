// Review 2026-12-16, finding A4 (step 12 of the serial plan): the customer for a
// staged document extraction comes from the form and must belong to the
// company; a person- or organisationsnummer read from a document without a
// valid check digit is flagged as likely misread. Synthetic ids, no real data.
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  customers: [] as Array<{ id: string; company_id: string }>,
  inserts: [] as Array<Record<string, unknown>>,
}))

vi.mock('server-only', () => ({}))
vi.mock('@/lib/tenant/governance', () => ({ requireCompanyOperationalForWrites: async () => undefined }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      const filters: Array<[string, unknown]> = []
      let insert: Record<string, unknown> | null = null
      const q: Record<string, unknown> = {}
      Object.assign(q, {
        select: () => q,
        eq: (column: string, value: unknown) => { filters.push([column, value]); return q },
        insert: (values: Record<string, unknown>) => { insert = values; state.inserts.push(values); return q },
        maybeSingle: async () => ({
          data: table === 'customers'
            ? state.customers.find((row) => filters.every(([column, value]) => (row as Record<string, unknown>)[column] === value)) ?? null
            : null,
          error: null,
        }),
        single: async () => ({ data: insert, error: null }),
      })
      return q
    },
  },
}))

import { createDocumentAiExtraction, extractContractOrAuthorizationFields } from '@/lib/customers/documentAiExtraction'

const TEXT = 'Fullmakt. Namn: Test Person. Personnummer: 19121212-1212. Anläggnings-ID: 735999000000000006. Signerad med BankID.'

beforeEach(() => {
  state.customers = [{ id: '00000000-0000-4000-8000-00000000000a', company_id: 'company-a' }, { id: '00000000-0000-4000-8000-00000000000b', company_id: 'company-b' }]
  state.inserts = []
})

describe('staged document extraction', () => {
  it("refuses a customer from another company and stores nothing", async () => {
    await expect(createDocumentAiExtraction({ companyId: 'company-a', actorUserId: 'staff-a', customerId: '00000000-0000-4000-8000-00000000000b', rawText: TEXT }))
      .rejects.toThrow('Kunden hittades inte i bolaget.')
    expect(state.inserts).toEqual([])
  })

  it('stores the extraction for a customer in the company', async () => {
    await createDocumentAiExtraction({ companyId: 'company-a', actorUserId: 'staff-a', customerId: '00000000-0000-4000-8000-00000000000a', rawText: TEXT })
    expect(state.inserts).toHaveLength(1)
    expect(state.inserts[0]).toMatchObject({ company_id: 'company-a', customer_id: '00000000-0000-4000-8000-00000000000a', status: 'needs_review', parser_warnings: [] })
  })

  it('refuses a customer reference that is not an id, without a database error', async () => {
    await expect(createDocumentAiExtraction({ companyId: 'company-a', actorUserId: 'staff-a', customerId: 'not-an-id', rawText: TEXT }))
      .rejects.toThrow('Kunden hittades inte i bolaget.')
    expect(state.inserts).toEqual([])
  })

  it('stores an extraction without a customer', async () => {
    await createDocumentAiExtraction({ companyId: 'company-a', actorUserId: 'staff-a', rawText: TEXT })
    expect(state.inserts[0]).toMatchObject({ customer_id: null })
  })

  it('flags a person number with a wrong check digit as likely misread', async () => {
    const misread = TEXT.replace('19121212-1212', '19121212-1213')
    expect(extractContractOrAuthorizationFields(misread).fieldConfidence.personalOrOrgNumber).toBe(0.2)

    await createDocumentAiExtraction({ companyId: 'company-a', actorUserId: 'staff-a', rawText: misread, parserWarnings: [{ code: 'caller' }] })
    expect(state.inserts[0].parser_warnings).toEqual([
      { code: 'caller' },
      expect.objectContaining({ field: 'personalOrOrgNumber', code: 'identity_check_digit_invalid' }),
    ])
  })

  it('keeps normal confidence for valid person and organisation numbers', () => {
    expect(extractContractOrAuthorizationFields(TEXT).fieldConfidence.personalOrOrgNumber).toBe(0.78)
    expect(extractContractOrAuthorizationFields('Organisationsnummer: 556036-0793 fullmakt').fieldConfidence.personalOrOrgNumber).toBe(0.78)
  })
})
