import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ receipt: vi.fn(), state: vi.fn(), rows: new Map<string, unknown>(), eqCalls: [] as unknown[][], selects: [] as string[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-contracts/agreementSummaryData', async () => (await import('./helpers/agreementSummaryFixture')).agreementSummaryDataMock())
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({
  loadOnlineSignatureReceipt: io.receipt,
  loadOnlineSignaturePoaTerms: vi.fn(),
  loadOnlineSignaturePoaValidity: vi.fn(async () => null),
  frozenPriceSummary: vi.fn(() => 'pris'),
  // No quarter-hour price consent is required or recorded for these receipts.
  loadOnlineSignaturePriceConsent: vi.fn(async () => ({ required: false, consent: null })),
  ONLINE_POA_SCOPES: ['supplier_switch', 'facility_information_lookup'],
  ONLINE_POA_TERMS_VERSION: 'unit',
}))
// The page reads the customer's masked personal number in its own module; these receipts have none to show.
vi.mock('@/lib/customer-contracts/signingIdentity', () => ({
  loadSigningIdentityView: vi.fn(async () => ({ maskedPersonalNumber: null, canDispute: false })),
}))
vi.mock('@/lib/customer-contracts/confirmationDelivery', () => ({ loadContractConfirmationState: io.state }))
vi.mock('@/app/sign/contract/[token]/actions', () => ({ signContractAction: vi.fn() }))
vi.mock('@/app/sign/contract/[token]/SignSubmitButton', () => ({ default: () => null }))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => ({
      select: (cols: string) => {
        io.selects.push(`${table}:${cols}`)
        return { eq: (col: string, id: string) => { io.eqCalls.push([col, id]); return { maybeSingle: async () => ({ data: io.rows.get(id) ?? null, error: null }) } } }
      },
    }),
  },
}))

import ContractSigningPage from '@/app/sign/contract/[token]/page'

beforeEach(() => {
  vi.stubGlobal('React', React)
  io.receipt.mockReset(); io.state.mockReset(); io.rows.clear(); io.eqCalls.length = 0; io.selects.length = 0
})

const receipt = (companyId: string) => ({
  request_id: 'r', company_id: companyId, company_name: 'Elbolaget', customer_name: 'K', customer_number: '1',
  contract_name: 'A', contract_number: '2', contract_type: 'fixed', price_area: 'SE3', starts_at: null,
  expires_at: '2030-01-01T00:00:00Z', signed_at: '2030-01-01T00:00:00Z',
  signature_snapshot_sha256: null, legal_versions: [],
})
const render = async () => renderToStaticMarkup(await ContractSigningPage({ params: Promise.resolve({ token: 't' }) }))

describe('sign contract page E06', () => {
  it('failed confirmation shows only the verified company contact link', async () => {
    io.rows.set('c1', { support_email: 'a@bolag1.se', branding: {} })
    io.rows.set('c2', { support_email: 'b@bolag2.se', branding: {} })
    io.receipt.mockResolvedValue(receipt('c1'))
    io.state.mockResolvedValue('failed')
    const html = await render()
    expect(html).toContain('href="mailto:a@bolag1.se"')
    expect(html).not.toContain('bolag2.se')
    expect(io.eqCalls).toEqual([['id', 'c1']])
    expect(io.selects).toEqual(['companies:support_email,branding'])
  })

  it('prefers branding.support_email and shows no link when contact is missing or invalid', async () => {
    io.rows.set('c1', { support_email: 'a@bolag1.se', branding: { support_email: 'brand@bolag1.se' } })
    io.receipt.mockResolvedValue(receipt('c1'))
    io.state.mockResolvedValue('failed')
    expect(await render()).toContain('href="mailto:brand@bolag1.se"')
    io.rows.set('c1', { support_email: 'inte-en-epost', branding: {} })
    expect(await render()).not.toContain('mailto:')
    io.rows.clear()
    expect(await render()).not.toContain('mailto:')
  })

  it('does not read contact when confirmation did not fail', async () => {
    io.receipt.mockResolvedValue(receipt('c1'))
    io.state.mockResolvedValue('queued')
    await render()
    expect(io.selects).toEqual([])
  })
})
