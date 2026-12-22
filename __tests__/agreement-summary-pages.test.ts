// N11/N36/N21: the agreement summary on the signing page and on Mina sidor. Synthetic data only.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>
const io = vi.hoisted(() => ({ tables: {} as Record<string, Row[]>, receipt: {} as Row, document: { status: 'none' } as Row, fail: '' }))
const COMPANY = 'aa000000-0000-4000-8000-000000000001'
const CUSTOMER = 'aa000000-0000-4000-8000-000000000002'
const CONTRACT = 'aa000000-0000-4000-8000-000000000003'

vi.mock('@/lib/customer-contracts/salesChannelStore', async () => (await import('./helpers/salesChannelFixture')).salesChannelStoreMock())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/ediel/retention/customerRecordClasses', () => ({ requireContractRecordsAvailable: async () => undefined }))
vi.mock('@/lib/website/customerApplicationCommunication', () => ({
  companyEmailContext: async () => ({ legalName: 'Exempel Energi AB', organizationNumber: '559999-9999', postalAddress: 'Exempelvägen 1, 111 11 Provstad',
    phone: '010-000 00 00', website: 'https://exempel.invalid', supportEmail: 'kundservice@exempel.invalid' }),
}))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  const filters: Array<(row: Row) => boolean> = []
  const q: Row = {}
  Object.assign(q, {
    select: () => q,
    eq: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return q },
    in: (key: string, values: unknown[]) => { filters.push((row) => values.includes(row[key])); return q },
    maybeSingle: async () => io.fail === table ? { data: null, error: { message: 'x' } }
      : { data: (io.tables[table] ?? []).find((row) => filters.every((f) => f(row))) ?? null, error: null },
  })
  return q
} } }))
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({
  loadOnlineSignatureReceipt: async () => io.receipt,
  loadOnlineSignaturePoaTerms: async () => ({ available: false, required: false, siteAddress: '', facilityId: null }),
  loadOnlineSignaturePoaValidity: async () => null,
  loadSigningEarlyStartOffer: async () => ({ offered: false }),
  loadSignedReceiptChoices: async () => { throw new Error('unread') },
  loadOnlineSignaturePriceConsent: async () => ({ required: false, consent: null }),
  ONLINE_POA_SCOPES: [], ONLINE_POA_TERMS_VERSION: 'unit',
}))
vi.mock('@/lib/customer-contracts/signingIdentity', () => ({ loadSigningIdentityView: async () => null }))
vi.mock('@/lib/customer-contracts/confirmationDelivery', () => ({ loadContractConfirmationState: async () => 'queued' }))
vi.mock('@/lib/customer-contracts/signingPageContractDocument', () => ({ loadSigningPageContractDocument: async () => io.document }))
vi.mock('@/app/sign/contract/[token]/actions', () => ({ signContractAction: vi.fn() }))
vi.mock('@/app/sign/contract/[token]/SignSubmitButton', () => ({ default: () => React.createElement('button', { type: 'submit' }, 'KNAPP') }))
vi.mock('@/lib/customer-portal/db', () => ({ getCustomerPortalContext: async () => ({ companyId: COMPANY, customerIds: [CUSTOMER] }) }))

import SigningPage from '@/app/sign/contract/[token]/page'
import PortalSummaryPage from '@/app/portal/avtal/[contractId]/sammanfattning/page'
import { paymentMethodsContractText } from '@/lib/billing/paymentMethods/catalog'
import { PRICE_ROWS } from './helpers/agreementSummaryFixture'

function seed(customerType: string, contract: Row = {}, snapshot: Row = { vat_rate: 25, price_components: PRICE_ROWS }) {
  io.tables = {
    companies: [{ id: COMPANY, contract_payment_method: 'E-faktura' }],
    customers: [{ id: CUSTOMER, company_id: COMPANY, customer_type: customerType }],
    contract_price_snapshots: [{ id: 'snap', company_id: COMPANY, contract_id: CONTRACT, snapshot_json: snapshot }],
    customer_contracts: [{ id: CONTRACT, company_id: COMPANY, customer_id: CUSTOMER, contract_name: 'Provavtal', contract_number: 'AVT-1', contract_type: 'variable_monthly',
      starts_at: '2027-02-01', ends_at: null, binding_months: null, notice_months: 1, notice_days: null, auto_renew_enabled: false,
      contract_price_snapshot_id: 'snap', price_area_used: 'SE3', ...contract }],
  }
}

async function sign(signed = false) {
  io.receipt = { request_id: 'r', company_id: COMPANY, customer_id: CUSTOMER, contract_id: CONTRACT, company_name: 'Exempel Energi', customer_name: 'Prov Kund', customer_number: '1',
    contract_name: 'Provavtal', contract_number: 'AVT-1', contract_type: 'variable_monthly', price_area: 'SE3', starts_at: '2027-02-01', expires_at: '2035-01-01T00:00:00Z',
    signed_at: signed ? '2027-01-01T10:00:00Z' : null, signature_snapshot_sha256: null, legal_versions: [], pricing_snapshot: {} }
  return renderToStaticMarkup(await SigningPage({ params: Promise.resolve({ token: 'tok' }) }))
}

beforeEach(() => { vi.stubGlobal('React', React); io.document = { status: 'none' }; io.fail = '' })

describe('the signing page', () => {
  it.each([['private', 'Månadsavgift: 50 kr/mån inkl. moms'], ['business', 'Månadsavgift: 40 kr/mån exkl. moms']])(
    'a %s customer without a template sees the summary first and the main terms right before the button', async (type, price) => {
      seed(type)
      const html = await sign()
      expect(html.indexOf('Sammanfattning av avtalet')).toBeLessThan(html.indexOf('Villkor och juridiska dokument'))
      expect(html).toContain('Telefon: 010-000 00 00')
      const before = html.slice(html.indexOf('Det här tecknar du'), html.indexOf('KNAPP'))
      for (const text of [price, 'Exempel Energi AB', 'Organisationsnummer: 559999-9999', 'Avtalstid', 'Uppsägningstiden är 1 månad.', 'E-faktura']) expect(before).toContain(text)
      expect(html).not.toContain('Fast pris och fast tid')
    })

  it.each(['private', 'business'])('a %s customer with a template sees the summary before the document and its checkbox', async (type) => {
    seed(type)
    io.document = { status: 'unsigned', html: '<article>DOKUMENT</article>', documentSha256: 'a'.repeat(64), dynamicPriceConsent: false }
    const html = await sign()
    expect(html.indexOf('Sammanfattning av avtalet')).toBeGreaterThan(-1)
    expect(html.indexOf('Sammanfattning av avtalet')).toBeLessThan(html.indexOf('DOKUMENT'))
    expect(html.indexOf('DOKUMENT')).toBeLessThan(html.indexOf('Det här tecknar du'))
    expect(html).toContain('KNAPP')
  })

  it('ellagen 9 kap. 23 a §: a fixed price shows possibilities, costs and risks before the button', async () => {
    seed('private', { contract_type: 'fixed', binding_months: 12, auto_renew_enabled: true, break_fee_sek: 400 },
      { vat_rate: 25, base_price_components: [{ source_type: 'fixed', label: 'Fast pris', fixed_price_sek_per_kwh: 0.8, price_area: 'SE3' }], price_components: [] })
    const html = await sign()
    expect(html.indexOf('Fast pris och fast tid')).toBeGreaterThan(-1)
    expect(html.indexOf('Fast pris och fast tid')).toBeLessThan(html.indexOf('KNAPP'))
    expect(html).toContain('Brytavgift: 500 kr/händelse inkl. moms')
  })

  it('keeps the summary after signing', async () => {
    seed('private')
    const html = await sign(true)
    expect(html).toContain('Sammanfattning av avtalet')
    expect(html).toContain('Månadsavgift: 50 kr/mån inkl. moms')
    expect(html).not.toContain('KNAPP')
  })

  it.each(['none', 'unsigned'])('offers no button when the summary cannot be read (document %s)', async (status) => {
    seed('private')
    io.document = { status, html: '<p>DOKUMENT</p>', documentSha256: 'a'.repeat(64) }
    io.fail = 'customers'
    const html = await sign()
    expect(html).not.toContain('KNAPP')
    expect(html).toContain('Sammanfattningen av avtalet kunde inte hämtas just nu')
  })
})

describe('Mina sidor', () => {
  const render = async (id = CONTRACT) => renderToStaticMarkup(await PortalSummaryPage({ params: Promise.resolve({ contractId: id }) }))
  it('shows the list of payment methods the company has saved', async () => {
    seed('private')
    io.tables.companies = [{ id: COMPANY, contract_payment_method: paymentMethodsContractText(['bankgiro_ocr', 'e_invoice_bank', 'swish']) }]
    expect(await render()).toContain('Faktura via bankgiro med OCR-nummer, e-faktura i internetbanken eller Swish')
  })
  it('says Autogiro only when the customer has a registered consent', async () => {
    const consent = { id: 'pm', company_id: COMPANY, customer_id: CUSTOMER, method: 'direct_debit', status: 'active', consent_status: 'confirmed' }
    for (const [rows, printed] of [[[], false], [[{ ...consent, status: 'awaiting_consent', consent_status: 'awaiting' }], false],
      [[{ ...consent, customer_id: 'someone-else' }], false], [[consent], true]] as Array<[Row[], boolean]>) {
      seed('private', {}, { vat_rate: 25, price_components: PRICE_ROWS, invoice_delivery_method: 'direct_debit' })
      io.tables.customer_payment_method_changes = rows
      const html = await render()
      expect(html.includes('Autogiro')).toBe(printed)
      expect(html.includes('E-faktura')).toBe(!printed)
    }
  })
  it('gives no summary when the consent cannot be read', async () => {
    seed('private', {}, { vat_rate: 25, price_components: PRICE_ROWS, invoice_delivery_method: 'direct_debit' })
    io.fail = 'customer_payment_method_changes'
    expect(await render()).toContain('Sammanfattningen kunde inte hämtas just nu.')
  })
  it('shows the same summary for the customer\'s own contract, also when it has ended', async () => {
    for (const status of ['active', 'terminated']) {
      seed('private', { status })
      const html = await render()
      for (const text of ['Sammanfattning av avtalet', 'Månadsavgift: 50 kr/mån inkl. moms', 'Spotpåslag: 5 öre/kWh inkl. moms', 'Rörlig avgift: 2,5 öre/kWh inkl. moms']) expect(html).toContain(text)
    }
  })
  it('never shows another customer\'s or another company\'s contract', async () => {
    for (const [contract, id] of [[{ customer_id: 'someone-else' }, CONTRACT], [{ company_id: 'another-company' }, CONTRACT], [{}, 'not-a-uuid']] as Array<[Row, string]>) {
      seed('private', contract)
      const html = await render(id)
      expect(html).toContain('Avtalet finns inte bland dina avtal')
      expect(html).not.toMatch(/Provavtal|AVT-1|Månadsavgift/)
    }
  })
  it('says that a failed read failed', async () => {
    seed('private')
    io.fail = 'contract_price_snapshots'
    expect(await render()).toContain('Sammanfattningen kunde inte hämtas just nu.')
  })
})
