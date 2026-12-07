// scenario: E03, E05, E15
// E03: the address of the site is shown in the signing form next to a required
// power-of-attorney checkbox, and the form is not submittable when required terms
// cannot be verified. E05: reopening the same link after signing shows the stored
// receipt and no new signing form. E15: without a facility ID the customer is told
// it is fetched from the grid owner, not asked for it.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ receipt: vi.fn(), poa: vi.fn(), state: vi.fn() }))
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({
  loadOnlineSignatureReceipt: io.receipt,
  loadOnlineSignaturePoaTerms: io.poa,
  frozenPriceSummary: vi.fn(() => 'pris'),
  ONLINE_POA_TERMS_VERSION: 'unit',
}))
vi.mock('@/lib/customer-contracts/confirmationDelivery', () => ({ loadContractConfirmationState: io.state }))
vi.mock('@/app/sign/contract/[token]/actions', () => ({ signContractAction: vi.fn() }))
vi.mock('@/app/sign/contract/[token]/SignSubmitButton', () => ({ default: () => React.createElement('button', { type: 'submit' }, 'Signera avtalet') }))

import ContractSigningPage from '@/app/sign/contract/[token]/page'

beforeEach(() => {
  vi.stubGlobal('React', React)
  io.receipt.mockReset(); io.poa.mockReset(); io.state.mockReset()
})
const receipt = (signed: boolean) => ({
  request_id: 'r', company_id: 'c', company_name: 'Elbolaget', customer_name: 'K', customer_number: '1',
  contract_name: 'A', contract_number: '2', contract_type: 'fixed', price_area: 'SE3', starts_at: null,
  expires_at: '2030-01-01T00:00:00Z', signed_at: signed ? '2030-01-01T00:00:00Z' : null,
  signature_snapshot_sha256: signed ? 'ab'.repeat(32) : null, legal_versions: [],
})
const render = async () => renderToStaticMarkup(await ContractSigningPage({ params: Promise.resolve({ token: 'tok' }) }))
const form = (html: string) => html.slice(html.indexOf('<form'), html.indexOf('</form>'))

it('E03: the form shows the site address and requires the power of attorney', async () => {
  io.receipt.mockResolvedValue(receipt(false))
  io.poa.mockResolvedValue({ available: true, required: true, siteAddress: 'Synttorget 1, Stockholm', facilityId: '735999000000000010' })
  const html = form(await render())
  expect(html).toContain('Anläggning: Synttorget 1, Stockholm.')
  expect(html).toMatch(/<input type="checkbox" required=""[^>]*name="power_of_attorney_accepted" value="yes"/)
  expect(html).toContain('Signera avtalet')
})

it('E03: required but unverifiable terms give no submit button', async () => {
  io.receipt.mockResolvedValue(receipt(false))
  io.poa.mockResolvedValue({ available: false, required: true, siteAddress: 'Synttorget 1, Stockholm', facilityId: null })
  const html = await render()
  expect(html).toContain('Fullmaktsvillkoren kunde inte verifieras')
  expect(html).not.toContain('Signera avtalet')
})

it('E15: a missing facility ID is fetched with the power of attorney, not asked for', async () => {
  io.receipt.mockResolvedValue(receipt(false))
  io.poa.mockResolvedValue({ available: true, required: true, siteAddress: 'Synttorget 1, Stockholm', facilityId: null })
  const html = form(await render())
  expect(html).toContain('Anläggnings-ID hämtas från nätägaren med din fullmakt.')
  expect(html).not.toMatch(/name="facility_id"/)
})

it('E05: reopening a signed link shows the receipt and no signing form', async () => {
  io.receipt.mockResolvedValue(receipt(true))
  io.poa.mockResolvedValue({ available: true, required: true, siteAddress: 'x', facilityId: null })
  io.state.mockResolvedValue('sent')
  const html = await render()
  expect(html).toContain('Signeringen är registrerad')
  expect(html).toContain('Kontrollkod för signeringen: ' + 'ab'.repeat(32))
  expect(html).not.toContain('<form')
})
