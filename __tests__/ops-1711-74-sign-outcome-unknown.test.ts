// ops-finding: OPS-1711-74, OPS-1711-76
// A failed finalize call whose receipt cannot be re-read has an unknown outcome. It must not be reported as
// "not signed"; the customer re-reads the same link. A verified unsigned receipt still reports not_signed.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ finalize: vi.fn(), receipt: vi.fn(), poa: vi.fn(), state: vi.fn() }))
vi.mock('next/headers', () => ({ headers: async () => new Headers() }))
vi.mock('next/navigation', () => ({
  redirect: (url: string) => { throw Object.assign(new Error('NEXT_REDIRECT'), { url }) },
  unstable_rethrow: () => undefined,
}))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-contracts/agreementSummaryData', async () => (await import('./helpers/agreementSummaryFixture')).agreementSummaryDataMock())
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({
  finalizeOnlineContractSignature: io.finalize,
  loadOnlineSignatureReceipt: io.receipt,
  loadOnlineSignaturePoaTerms: io.poa,
  loadOnlineSignaturePoaValidity: vi.fn(async () => null),
  onlineSignatureFailureCode: () => 'unit',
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
vi.mock('@/app/sign/contract/[token]/SignSubmitButton', () => ({ default: () => null }))

import { signContractAction } from '@/app/sign/contract/[token]/actions'
import ContractSigningPage from '@/app/sign/contract/[token]/page'

const receipt = (signed: boolean) => ({
  request_id: 'r', company_id: 'c', company_name: 'Elbolaget', customer_name: 'K', customer_number: '1',
  contract_name: 'A', contract_number: '2', contract_type: 'fixed', price_area: 'SE3', starts_at: null,
  expires_at: '2030-01-01T00:00:00Z', signed_at: signed ? '2030-01-01T00:00:00Z' : null,
  signature_snapshot_sha256: null, legal_versions: [],
})

beforeEach(() => {
  vi.stubGlobal('React', React)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  for (const fn of Object.values(io)) fn.mockReset()
  io.finalize.mockRejectedValue(new TypeError('fetch failed'))
  io.poa.mockResolvedValue({ available: true, required: false })
})

async function redirectOf() {
  const form = new FormData(); form.set('token', 'tok')
  const error = await signContractAction(form).then(() => null, (e: { url?: string }) => e)
  return error?.url
}

describe('OPS-1711-74 unknown signing outcome', () => {
  it('an unreadable receipt after a failed finalize is reported as unknown, not as not signed', async () => {
    io.receipt.mockRejectedValue(new TypeError('fetch failed'))
    expect(await redirectOf()).toBe('/sign/contract/tok?error=outcome_unknown')
  })

  it('a verified unsigned receipt still reports not_signed', async () => {
    io.receipt.mockResolvedValue(receipt(false))
    expect(await redirectOf()).toBe('/sign/contract/tok?error=not_signed')
  })

  it('a refusal the customer can act on is explained on the page, without the database code', async () => {
    io.receipt.mockResolvedValue(receipt(false))
    io.finalize.mockRejectedValue({ code: '55000', message: 'signature_tenant_not_operational' })
    expect(await redirectOf()).toBe('/sign/contract/tok?error=not_signed&reason=elhandlaren')
    const html = renderToStaticMarkup(await ContractSigningPage({ params: Promise.resolve({ token: 'tok' }), searchParams: Promise.resolve({ error: 'not_signed', reason: 'elhandlaren' }) }))
    expect(html).toContain('Din elhandlare behöver rätta avtalet först')
    expect(html).not.toContain('Försök igen, eller')
  })

  it('a stored signature is reported as signed', async () => {
    io.receipt.mockResolvedValue(receipt(true))
    expect(await redirectOf()).toBe('/sign/contract/tok?signed=1')
  })

  it('the page shows an unknown outcome neutrally and offers to re-read the same link', async () => {
    io.receipt.mockResolvedValue(receipt(false))
    const html = renderToStaticMarkup(await ContractSigningPage({ params: Promise.resolve({ token: 'tok' }), searchParams: Promise.resolve({ error: 'outcome_unknown' }) }))
    expect(html).not.toContain('Avtalet kunde inte signeras')
    expect(html).toContain('Vi kunde inte bekräfta om signeringen sparades')
    expect(html).toContain('href="/sign/contract/tok"')
  })

  it('a signed page with unreadable confirmation status offers to re-read the status (OPS-1711-76)', async () => {
    io.receipt.mockResolvedValue(receipt(true))
    io.state.mockRejectedValue(new Error('db'))
    const html = renderToStaticMarkup(await ContractSigningPage({ params: Promise.resolve({ token: 'tok' }) }))
    expect(html).toContain('Status för avtalsbekräftelsen saknas')
    expect(html).toContain('Läs in status igen')
    expect(html).toContain('href="/sign/contract/tok"')
  })
})
