// masterplan: AVT-095
// Ägarbeslut 2026-12-19 (lag 2005:59 2 kap. 9 §): the binding button reads
// "Teckna elavtal med betalningsskyldighet" and the payment obligation is stated directly under it and
// before it, for fixed and dynamic-price contracts alike; the signing
// invitation names the same button.
import fs from 'node:fs'
import path from 'node:path'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ receipt: vi.fn(), poa: vi.fn(), state: vi.fn(), offer: vi.fn() }))
vi.mock('@/lib/customer-contracts/salesChannelStore', async () => (await import('./helpers/salesChannelFixture')).salesChannelStoreMock())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-contracts/agreementSummaryData', async () => (await import('./helpers/agreementSummaryFixture')).agreementSummaryDataMock())
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({
  loadOnlineSignatureReceipt: io.receipt,
  loadOnlineSignaturePoaTerms: io.poa,
  loadOnlineSignaturePoaValidity: vi.fn(async () => null),
  loadSignedReceiptChoices: vi.fn(),
  loadSigningEarlyStartOffer: io.offer,
  frozenPriceSummary: vi.fn(() => 'pris'),
  // The hourly-spot receipt needs the quarter-hour price consent before signing; the fixed one does not.
  loadOnlineSignaturePriceConsent: vi.fn(async (r: { contract_type: string }) => ({ required: r.contract_type === 'hourly_spot', consent: null })),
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

import ContractSigningPage from '@/app/sign/contract/[token]/page'
import { createPortalWithdrawalDb, fixtureId, seedCompany } from './portal-withdrawal-fixture'
import SignSubmitButton, { SIGN_PAYMENT_OBLIGATION_TEXT } from '@/app/sign/contract/[token]/SignSubmitButton'

const A = fixtureId(1), B = fixtureId(2)

const receipt = (contractType: string) => ({
  request_id: 'r', company_id: 'c', customer_id: 'k', contract_id: 'a', company_name: 'Elbolaget', customer_name: 'K', customer_number: '1',
  contract_name: 'A', contract_number: '2', contract_type: contractType, price_area: 'SE3', starts_at: null,
  expires_at: '2030-01-01T00:00:00Z', signed_at: null, signature_snapshot_sha256: null, legal_versions: [],
})

beforeEach(() => {
  vi.stubGlobal('React', React)
  for (const fn of Object.values(io)) fn.mockReset()
  io.poa.mockResolvedValue({ available: false, required: false, siteAddress: null, facilityId: null })
  io.offer.mockResolvedValue({ offered: false })
})

const render = async () => renderToStaticMarkup(await ContractSigningPage({ params: Promise.resolve({ token: 'tok' }) }))

describe('AVT-095: the binding button', () => {
  it('reads "Teckna elavtal med betalningsskyldighet" with the payment obligation directly under it', () => {
    const html = renderToStaticMarkup(React.createElement(SignSubmitButton))
    expect(html).toMatch(/<button type="submit"[^>]*aria-describedby="sign-payment-obligation"[^>]*>Teckna elavtal med betalningsskyldighet<\/button><p id="sign-payment-obligation"[^>]*>Genom att trycka på Teckna elavtal med betalningsskyldighet ingår du ett avtal som innebär att du betalar för elen enligt priset och villkoren ovan\.<\/p>/)
    expect(html).not.toContain('Signera avtal')
  })

  for (const contractType of ['fixed', 'hourly_spot']) {
    it(`the page states the payment obligation before and under the button (${contractType})`, async () => {
      io.receipt.mockResolvedValue(receipt(contractType))
      const html = await render()
      const button = html.indexOf('>Teckna elavtal med betalningsskyldighet</button>')
      expect(button).toBeGreaterThan(0)
      expect(html.indexOf('När du trycker på Teckna elavtal med betalningsskyldighet ingår du avtalet och betalar för elen')).toBeGreaterThan(0)
      expect(html.indexOf('När du trycker på Teckna elavtal med betalningsskyldighet ingår du avtalet och betalar för elen')).toBeLessThan(button)
      expect(html.slice(button)).toContain(SIGN_PAYMENT_OBLIGATION_TEXT)
      expect(html).toContain('som gäller när du trycker på Teckna elavtal med betalningsskyldighet.')
      expect(html).not.toContain('Signera avtal')
    })
  }
})

describe('AVT-095: the signing invitation', () => {
  it('names the "Teckna elavtal med betalningsskyldighet" button and the payment obligation', async () => {
    const { SIGNATURE_REQUEST_TEMPLATE_DEFAULT: invitation } = await vi.importActual<typeof import('@/lib/customer-contracts/onlineSigning')>('@/lib/customer-contracts/onlineSigning')
    expect(invitation.body_html).toContain('<strong>Teckna elavtal med betalningsskyldighet</strong>')
    expect(invitation.body_text).toContain('tryck Teckna elavtal med betalningsskyldighet')
    for (const body of [invitation.body_html, invitation.body_text]) {
      expect(body).toContain('betalar för elen')
      expect(body).not.toContain('Signera avtal')
    }
  })

  it('a stored row that is still the earlier default gets the new text; an edited row is kept', async () => {
    const { SIGNATURE_REQUEST_TEMPLATE_DEFAULT: invitation } = await vi.importActual<typeof import('@/lib/customer-contracts/onlineSigning')>('@/lib/customer-contracts/onlineSigning')
    const migration = fs.readFileSync(path.join(process.cwd(), 'supabase', 'migrations', '20261224170000_withdrawal_fourteen_days_early_start.sql'), 'utf8')
    const update = migration.slice(migration.lastIndexOf('UPDATE public.company_email_templates'))
    const [, oldHtml, oldText] = update.match(/AND t\.body_html = \$tpl\$([\s\S]*?)\$tpl\$\s+AND t\.body_text IS NOT DISTINCT FROM \$tpl\$([\s\S]*?)\$tpl\$/)!
    expect(oldHtml).toContain('Signera avtal')
    const db = await createPortalWithdrawalDb({ migrate: false })
    await seedCompany(db, A)
    await seedCompany(db, B, 'Annat elbolag')
    await db.query(`INSERT INTO company_email_templates (company_id, template_key, name, subject, body_html, body_text) VALUES
      ($1, 'contract.signature_requested', 'Inbjudan', 'Signera', $2, $3),
      ($4, 'contract.signature_requested', 'Inbjudan', 'Signera', '<p>Egen text</p>', $3)`, [A, oldHtml, oldText, B])
    await db.exec(update)
    const rows = (await db.query<{ body_html: string; body_text: string }>(`SELECT body_html, body_text FROM company_email_templates ORDER BY company_id`)).rows
    expect(rows[0]).toEqual({ body_html: invitation.body_html, body_text: invitation.body_text })
    expect(rows[1].body_html).toBe('<p>Egen text</p>')
    await db.close()
  })
})
