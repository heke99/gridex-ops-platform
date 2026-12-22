// masterplan: G2-ANGERFUNKTION, AVT-045
// Samlad åtgärdsplan 2026-12-19 §8.1: the signing page offers early start as a
// separate, unticked, optional checkbox only to customers with the withdrawal
// right (ägarbeslut 2), and after signing lists only what the customer accepted
// or received: a declined fullmakt is not among the accepted terms (kö b).
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ receipt: vi.fn(), poa: vi.fn(), state: vi.fn(), choices: vi.fn(), offer: vi.fn() }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-contracts/agreementSummaryData', async () => (await import('./helpers/agreementSummaryFixture')).agreementSummaryDataMock())
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({
  loadOnlineSignatureReceipt: io.receipt,
  loadOnlineSignaturePoaTerms: io.poa,
  loadOnlineSignaturePoaValidity: vi.fn(async () => null),
  loadSignedReceiptChoices: io.choices,
  loadSigningEarlyStartOffer: io.offer,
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
// Links without a frozen contract template document (plan 20261219 avtalsmallar, step C; patch 31).
vi.mock('@/lib/customer-contracts/signingPageContractDocument', () => ({ loadSigningPageContractDocument: async () => ({ status: 'none' }) }))
vi.mock('@/app/sign/contract/[token]/actions', () => ({ signContractAction: vi.fn() }))
vi.mock('@/app/sign/contract/[token]/SignSubmitButton', () => ({ default: () => null }))

import ContractSigningPage from '@/app/sign/contract/[token]/page'
import { agreementLegalSections } from '@/lib/customer-contracts/agreementPdf'
import { EARLY_START_REQUEST_TEXT, EARLY_START_TEXT_VERSION } from '@/lib/customer-legal/portalWithdrawal'

const terms = { id: 'terms-1', module_key: 'terms', title: 'Allmänna villkor', version: '1' }
const poa = { id: 'poa-1', module_key: 'power_of_attorney', title: 'Fullmaktsvillkor', version: '1' }

const receipt = (signed: boolean) => ({
  request_id: 'r', company_id: 'c', customer_id: 'k', contract_id: 'a', company_name: 'Elbolaget', customer_name: 'K', customer_number: '1',
  contract_name: 'A', contract_number: '2', contract_type: 'fixed', price_area: 'SE3', starts_at: null,
  expires_at: '2030-01-01T00:00:00Z', signed_at: signed ? '2026-12-05T10:00:00Z' : null,
  signature_snapshot_sha256: null, legal_versions: [terms, poa],
})
const asPdf = (v: typeof terms) => ({ id: v.id, type: v.module_key, title: v.title, version: v.version })

beforeEach(() => {
  vi.stubGlobal('React', React)
  for (const fn of Object.values(io)) fn.mockReset()
  io.state.mockResolvedValue('queued')
  io.poa.mockResolvedValue(null)
})

async function render() {
  return renderToStaticMarkup(await ContractSigningPage({ params: Promise.resolve({ token: 'tok' }) }))
}

describe('ägarbeslut 2: the early-start checkbox', () => {
  it('is separate, unticked and optional, with the plain Swedish text and its version', async () => {
    io.receipt.mockResolvedValue(receipt(false))
    io.offer.mockResolvedValue({ offered: true })
    const html = await render()
    const box = html.match(/<input[^>]*name="early_start_requested"[^>]*>/)![0]
    expect(box).toContain('type="checkbox"')
    expect(box).not.toContain('checked')
    expect(box).not.toContain('required')
    expect(html).toContain(EARLY_START_REQUEST_TEXT.replace('&', '&amp;'))
    expect(html).toContain(`name="early_start_text_version" value="${EARLY_START_TEXT_VERSION}"`)
    expect(EARLY_START_REQUEST_TEXT).toContain('2 kap. 15 §')
  })

  it('is not shown to a customer without the withdrawal right, or when the right cannot be read', async () => {
    io.receipt.mockResolvedValue(receipt(false))
    io.offer.mockResolvedValue({ offered: false })
    expect(await render()).not.toContain('early_start_requested')
    io.offer.mockRejectedValue(new Error('db'))
    expect(await render()).not.toContain('early_start_requested')
  })
})

describe('kö (b): after signing only accepted terms are listed', () => {
  it('a declined fullmakt is not listed among the terms and the page says no fullmakt was given', async () => {
    io.receipt.mockResolvedValue(receipt(true))
    io.choices.mockResolvedValue({ sections: agreementLegalSections([asPdf(terms), asPdf(poa)], 'not_given'), withdrawalLastDay: '2026-12-21', earlyStartRequested: false })
    const html = await render()
    expect(html).toContain('Allmänna villkor')
    expect(html).not.toContain('Fullmaktsvillkor')
    expect(html).toContain('Du lämnade ingen fullmakt när du tecknade avtalet.')
    expect(html).toContain('Du kan ångra avtalet inom 14 dagar från att du tecknade det, till och med 21 december 2026.')
    expect(html).toContain('Du begärde inte att leveransen ska börja innan ångerfristen har gått ut')
  })

  it('a given fullmakt is listed, and an early-start request is shown', async () => {
    io.receipt.mockResolvedValue(receipt(true))
    io.choices.mockResolvedValue({ sections: agreementLegalSections([asPdf(terms), asPdf(poa)], 'given'), withdrawalLastDay: '2026-12-21', earlyStartRequested: true })
    const html = await render()
    expect(html).toContain('Fullmaktsvillkor')
    expect(html).toContain('Du begärde att leveransen ska kunna börja innan ångerfristen har gått ut.')
  })

  it('when the choices cannot be read, the fullmakt is not listed and the page says so', async () => {
    io.receipt.mockResolvedValue(receipt(true))
    io.choices.mockRejectedValue(new Error('db'))
    const html = await render()
    expect(html).toContain('Allmänna villkor')
    expect(html).not.toContain('Fullmaktsvillkor')
    expect(html).toContain('Vilka villkor du godkände kunde inte visas just nu.')
  })
})
