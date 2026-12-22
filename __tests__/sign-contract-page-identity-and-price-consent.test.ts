// Samlad åtgärdsplan 2026-12-19, ui-paket 11 and 24 (no masterplan rule ID).
// The signing page as mounted by ui-paket patch 11 (6B: only the masked personal
// number the contract will freeze, read in the receipt's own company) and patch 24
// (owner decision 2026-12-20: the quarter-hour price consent checkbox whenever the
// receipt requires it, and the recorded consent on the signed receipt).
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  receipt: vi.fn(), poa: vi.fn(), state: vi.fn(), priceConsent: vi.fn(),
  // Two companies with a customer under the same id: only the receipt's company may be read.
  customers: new Map<string, Record<string, unknown>>(),
  identityError: null as unknown,
  selects: [] as Array<{ companyId: string; table: string; columns: string; filters: Array<[string, unknown]> }>,
}))
vi.mock('@/lib/customer-contracts/salesChannelStore', async () => (await import('./helpers/salesChannelFixture')).salesChannelStoreMock())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-contracts/agreementSummaryData', async () => (await import('./helpers/agreementSummaryFixture')).agreementSummaryDataMock())
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({
  loadOnlineSignatureReceipt: io.receipt,
  loadOnlineSignaturePoaTerms: io.poa,
  loadOnlineSignaturePoaValidity: vi.fn(async () => null),
  loadOnlineSignaturePriceConsent: io.priceConsent,
  frozenPriceSummary: vi.fn(() => 'pris'),
  ONLINE_POA_SCOPES: ['supplier_switch', 'facility_information_lookup'],
  ONLINE_POA_TERMS_VERSION: 'unit',
}))
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: { from: () => { throw new Error('unexpected unscoped table access') }, rpc: () => { throw new Error('unexpected rpc') } },
}))
vi.mock('@/lib/supabase/tenantQuery', () => ({
  tenantSelect: (companyId: string, table: string, columns: string) => {
    const entry = { companyId, table, columns, filters: [] as Array<[string, unknown]> }
    io.selects.push(entry)
    const query = {
      eq: (column: string, value: unknown) => { entry.filters.push([column, value]); return query },
      maybeSingle: async () => {
        if (io.identityError) return { data: null, error: io.identityError }
        const company = entry.filters.find(([column]) => column === 'company_id')?.[1]
        const id = entry.filters.find(([column]) => column === 'id')?.[1]
        return { data: io.customers.get(`${String(company)}/${String(id)}`) ?? null, error: null }
      },
    }
    return query
  },
  tenantUpdate: () => { throw new Error('unexpected update') },
  tenantInsert: () => { throw new Error('unexpected insert') },
}))
vi.mock('@/lib/customer-contracts/confirmationDelivery', () => ({ loadContractConfirmationState: io.state }))
// Links without a frozen contract template document (plan 20261219 avtalsmallar, step C; patch 31).
vi.mock('@/lib/customer-contracts/signingPageContractDocument', () => ({ loadSigningPageContractDocument: async () => ({ status: 'none' }) }))
vi.mock('@/app/sign/contract/[token]/actions', () => ({ signContractAction: vi.fn() }))
vi.mock('@/app/sign/contract/[token]/identityDisputeAction', () => ({ disputeSigningIdentityAction: vi.fn() }))
vi.mock('@/app/sign/contract/[token]/SignSubmitButton', () => ({ default: () => React.createElement('button', { type: 'submit' }, 'Teckna elavtal med betalningsskyldighet') }))

import ContractSigningPage from '@/app/sign/contract/[token]/page'
import { DYNAMIC_PRICE_RISK_VERSION } from '@/lib/customer-legal/dynamicPriceConsent'
import { QUARTER_HOUR_PRICE_CONSENT_HEADING, QUARTER_HOUR_PRICE_CONSENT_LABEL } from '@/lib/pricing/quarterHourPriceConsent'
import { quarterHourPriceConsentSummary } from '@/lib/customer-contracts/contractDocumentTerms'

const COMPANY_A = 'company-a'
const COMPANY_B = 'company-b'

const receipt = (signed: boolean, companyId = COMPANY_A) => ({
  request_id: 'r', company_id: companyId, customer_id: 'customer-1', contract_id: 'contract-1', company_name: 'Elbolaget',
  customer_name: 'K', customer_number: '1', contract_name: 'A', contract_number: '2', contract_type: 'fixed', price_area: 'SE3',
  starts_at: null, expires_at: '2030-01-01T00:00:00Z', signed_at: signed ? '2026-12-20T09:15:00Z' : null,
  signature_snapshot_sha256: null, legal_versions: [],
})

const text = (value: string) => renderToStaticMarkup(React.createElement(React.Fragment, null, value))
const render = async () => renderToStaticMarkup(await ContractSigningPage({ params: Promise.resolve({ token: 'tok' }) }))
// The signing form (not the "Stämmer inte" form next to the masked number).
const form = (html: string) => {
  const marker = html.indexOf('name="power_of_attorney_terms_version"')
  return marker < 0 ? '' : html.slice(html.lastIndexOf('<form', marker), html.indexOf('</form>', marker))
}

beforeEach(() => {
  vi.stubGlobal('React', React)
  for (const fn of [io.receipt, io.poa, io.state, io.priceConsent]) fn.mockReset()
  io.customers.clear()
  io.selects.length = 0
  io.identityError = null
  io.customers.set(`${COMPANY_A}/customer-1`, { customer_type: 'private', personal_number: '199001011234', identity_number: null })
  io.customers.set(`${COMPANY_B}/customer-1`, { customer_type: 'private', personal_number: '198502023456', identity_number: null })
  io.poa.mockResolvedValue({ available: true, required: false, siteAddress: null, facilityId: null })
  io.state.mockResolvedValue('queued')
  io.priceConsent.mockResolvedValue({ required: false, consent: null })
})

describe('patch 11: the signing page shows only the masked personal number', () => {
  it('before signing: the masked number of the receipt\'s own customer, with "Stämmer inte", never the full number', async () => {
    io.receipt.mockResolvedValue(receipt(false))
    const html = await render()
    expect(html).toContain('Avtalet tecknas i ditt namn')
    expect(html).toContain('19900101-****')
    expect(html).not.toContain('199001011234')
    expect(html).not.toContain('0101-1234')
    expect(html).not.toContain('19850202')
    expect(html).toContain('Stämmer inte')
    expect(io.selects).toEqual([{ companyId: COMPANY_A, table: 'customers', columns: 'customer_type,personal_number,identity_number',
      filters: [['company_id', COMPANY_A], ['id', 'customer-1']] }])
  })

  it('the other company\'s receipt shows that company\'s customer only', async () => {
    io.receipt.mockResolvedValue(receipt(false, COMPANY_B))
    const html = await render()
    expect(html).toContain('19850202-****')
    expect(html).not.toContain('19900101')
    expect(html).not.toContain('198502023456')
    expect(io.selects.map((entry) => [entry.companyId, entry.filters])).toEqual([[COMPANY_B, [['company_id', COMPANY_B], ['id', 'customer-1']]]])
  })

  it('after signing: the masked number without "Stämmer inte"', async () => {
    io.receipt.mockResolvedValue(receipt(true))
    const html = await render()
    expect(html).toContain('19900101-****')
    expect(html).not.toContain('199001011234')
    expect(html).not.toContain('Stämmer inte')
  })

  it('an unreadable identity or a customer without a personal number shows no number, and signing stays possible', async () => {
    io.receipt.mockResolvedValue(receipt(false))
    io.identityError = { message: 'db down' }
    let html = await render()
    expect(html).not.toContain('Personnummer')
    expect(html).not.toContain('Stämmer inte')
    expect(form(html)).toContain('Teckna elavtal med betalningsskyldighet')
    io.identityError = null
    io.customers.set(`${COMPANY_A}/customer-1`, { customer_type: 'business', personal_number: null, identity_number: '5560000001' })
    html = await render()
    expect(html).not.toContain('Personnummer')
    expect(html).not.toContain('5560000001')
    expect(form(html)).toContain('Teckna elavtal med betalningsskyldighet')
  })
})

describe('patch 24: the quarter-hour price consent', () => {
  it('a receipt that requires the consent shows the required checkbox with the risk version inside the signing form', async () => {
    io.receipt.mockResolvedValue(receipt(false))
    io.priceConsent.mockResolvedValue({ required: true, consent: null })
    const html = form(await render())
    expect(html).toContain(`${text(QUARTER_HOUR_PRICE_CONSENT_HEADING)} – risker`)
    const box = html.match(/<input[^>]*name="dynamic_price_consent"[^>]*>/)![0]
    expect(box).toContain('type="checkbox"')
    expect(box).toContain('value="yes"')
    expect(box).toContain('required=""')
    expect(box).not.toContain('checked')
    expect(html).toContain(`<input type="hidden" name="dynamic_price_risk_version" value="${text(DYNAMIC_PRICE_RISK_VERSION)}"/>`)
    expect(html).toContain(text(QUARTER_HOUR_PRICE_CONSENT_LABEL))
    expect(html.indexOf('name="dynamic_price_consent"')).toBeLessThan(html.indexOf('Teckna elavtal med betalningsskyldighet'))
    expect(io.priceConsent).toHaveBeenCalledWith(expect.objectContaining({ company_id: COMPANY_A, request_id: 'r', signed_at: null }))
  })

  it('a receipt that does not require it shows no consent checkbox, whatever its contract type', async () => {
    io.receipt.mockResolvedValue({ ...receipt(false), contract_type: 'hourly_spot' })
    io.priceConsent.mockResolvedValue({ required: false, consent: null })
    const html = await render()
    expect(html).not.toContain('dynamic_price_consent')
    expect(html).not.toContain(text(QUARTER_HOUR_PRICE_CONSENT_LABEL))
    expect(form(html)).toContain('Teckna elavtal med betalningsskyldighet')
  })

  it('an unreadable requirement does not render a signing form without the checkbox', async () => {
    io.receipt.mockResolvedValue(receipt(false))
    io.priceConsent.mockRejectedValue(new Error('price_consent_requirement_unreadable'))
    await expect(render()).rejects.toThrow('price_consent_requirement_unreadable')
  })

  it('the signed receipt shows the recorded consent with its version and time, and no signing form', async () => {
    io.receipt.mockResolvedValue(receipt(true))
    const consent = { riskInformationVersion: 'risk-v3:abc123', consentedAt: '2026-12-20T09:10:00Z' }
    io.priceConsent.mockResolvedValue({ required: true, consent })
    const html = await render()
    const summary = quarterHourPriceConsentSummary(consent)!
    expect(summary).toContain('risk-v3:abc123')
    expect(summary).toContain('20 december 2026 kl. 10:10')
    expect(html).toContain(text(summary))
    expect(html).not.toContain('<form')
    expect(html).not.toContain('name="dynamic_price_consent"')
  })

  it('a signed receipt without a recorded consent claims none', async () => {
    io.receipt.mockResolvedValue(receipt(true))
    io.priceConsent.mockResolvedValue({ required: false, consent: null })
    const html = await render()
    expect(html).toContain('Signeringen är registrerad')
    expect(html).not.toContain('Samtycke till kvartspris')
  })
})
