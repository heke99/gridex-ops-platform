import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ receipt: vi.fn(), poa: vi.fn(), state: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-contracts/agreementSummaryData', async () => (await import('./helpers/agreementSummaryFixture')).agreementSummaryDataMock())
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({
  loadOnlineSignatureReceipt: io.receipt,
  loadOnlineSignaturePoaTerms: io.poa,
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

import ContractSigningPage from '@/app/sign/contract/[token]/page'

beforeEach(() => {
  vi.stubGlobal('React', React)
  io.receipt.mockReset(); io.poa.mockReset(); io.state.mockReset()
})

const receipt = (signed: boolean) => ({
  request_id: 'r', company_id: 'c', company_name: 'Elbolaget', customer_name: 'K', customer_number: '1',
  contract_name: 'A', contract_number: '2', contract_type: 'fixed', price_area: 'SE3', starts_at: null,
  expires_at: '2030-01-01T00:00:00Z', signed_at: signed ? '2030-01-01T00:00:00Z' : null,
  signature_snapshot_sha256: null, legal_versions: [],
})

async function render(token = 'tok') {
  return renderToStaticMarkup(await ContractSigningPage({ params: Promise.resolve({ token }) }))
}

describe('sign contract page E04', () => {
  it('E04: signed page links onward to Mina sidor', async () => {
    io.receipt.mockResolvedValue(receipt(true))
    io.state.mockResolvedValue('queued')
    const html = await render()
    expect(html).toContain('href="/portal"')
    expect(html).toContain('Mina sidor')
    // Lag 2005:59 2 kap. 10 a §: the withdrawal function is on the signed page, without signing in.
    expect(html).toMatch(/href="\/sign\/anger\/[^"]+"[^>]*>Ångra avtalet här/)
  })

  it('the unsigned page has no withdrawal function', async () => {
    io.poa.mockResolvedValue(null)
    io.receipt.mockResolvedValue(receipt(false))
    expect(await render()).not.toContain('/sign/anger/')
  })
})
