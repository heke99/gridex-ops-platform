// masterplan-free: plan 20261219 avtalsmallar step C, ui-paket patch 31.
// The customer's signing page shows the frozen contract template document with its checkboxes
// inside the signing form (and the document with the signed states afterwards); the staff
// signing page mounts the template preview and the send form's facility fields, and refuses
// to send while the template cannot be filled. Synthetic companies and people only.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

type Row = Record<string, unknown>

const io = vi.hoisted(() => ({
  receipt: vi.fn(), poa: vi.fn(), offer: vi.fn(), state: vi.fn(), document: vi.fn(),
  tables: {} as Record<string, Row[]>, staffView: vi.fn(), contract: vi.fn(), canWrite: true, identity: vi.fn(),
}))

// Skyddade kunder prövas i r443-sviterna; kunden här är inte skyddad.
vi.mock('@/lib/customers/protectedIdentity', async original => ({ ...await original<object>(), protectedCustomerAccess: async () => 'none' }))
vi.mock('@/lib/customer-contracts/salesChannelStore', async () => (await import('./helpers/salesChannelFixture')).salesChannelStoreMock())
vi.mock('server-only', () => ({}))
vi.mock('@/lib/customer-contracts/agreementSummaryData', async () => (await import('./helpers/agreementSummaryFixture')).agreementSummaryDataMock())
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({
  loadOnlineSignatureReceipt: io.receipt,
  loadOnlineSignaturePoaTerms: io.poa,
  loadOnlineSignaturePoaValidity: vi.fn(async () => null),
  loadSignedReceiptChoices: vi.fn(async () => null),
  loadSigningEarlyStartOffer: io.offer,
  frozenPriceSummary: vi.fn(() => 'Det frysta priset'),
  // Patch 24: the quarter-hour consent box is shown when the receipt requires it (hourly_spot here).
  loadOnlineSignaturePriceConsent: vi.fn(async (r: { contract_type: string }) => ({ required: r.contract_type === 'hourly_spot', consent: null })),
  ONLINE_POA_SCOPES: ['supplier_switch', 'facility_information_lookup'],
  ONLINE_POA_TERMS_VERSION: 'unit',
}))
vi.mock('@/lib/customer-contracts/signingIdentity', async (original) => ({
  ...(await original<typeof import('@/lib/customer-contracts/signingIdentity')>()),
  loadSigningIdentityView: io.identity,
}))
vi.mock('@/app/sign/contract/[token]/identityDisputeAction', () => ({ disputeSigningIdentityAction: vi.fn() }))
vi.mock('@/lib/customer-contracts/confirmationDelivery', () => ({ loadContractConfirmationState: io.state }))
vi.mock('@/lib/customer-contracts/signingPageContractDocument', () => ({ loadSigningPageContractDocument: io.document }))
vi.mock('@/app/sign/contract/[token]/actions', () => ({ signContractAction: vi.fn() }))
vi.mock('@/app/sign/contract/[token]/SignSubmitButton', () => ({ default: () => React.createElement('button', { type: 'submit' }, 'Teckna elavtal med betalningsskyldighet') }))

// Staff page.
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))
vi.mock('@/lib/admin/guards', () => ({ requireAdminPageAccess: vi.fn(async () => ({ userId: 'u' })), isPlatformAdminContext: () => false }))
vi.mock('@/lib/tenant/entityGuards', () => ({ loadCustomerTenantContext: vi.fn(async () => ({ companyId: 'co-a' })), assertContractTenant: vi.fn(async () => undefined) }))
vi.mock('@/lib/admin/actionPresentation', () => ({ canPresentAdminAction: vi.fn(async () => io.canWrite) }))
vi.mock('@/lib/tenant/governance', () => ({ canSendSignatureForCompany: vi.fn(async () => true) }))
vi.mock('@/lib/customer-contracts/autoSendSigningLink', () => ({ contractHasValidSigningSite: vi.fn(async () => true), SIGNING_LINK_SITE_REQUIRED_MESSAGE: 'x' }))
vi.mock('@/app/admin/customers/[id]/contracts/[contractId]/signature/actions', () => ({ sendContractSignatureLinkAction: vi.fn() }))
vi.mock('@/app/admin/customers/[id]/contracts/[contractId]/signature/templateActions', () => ({ saveContractTemplateFieldsAction: vi.fn() }))
vi.mock('@/components/admin/customers/PoaValidityFields', () => ({ default: () => null }))
vi.mock('@/lib/customer-contracts/db', () => ({ getCustomerContractById: io.contract }))
vi.mock('@/lib/customer-contracts/contractTemplateStaff', () => ({ loadContractTemplateStaffView: io.staffView }))
vi.mock('@/lib/supabase/service', () => ({ supabaseService: { from(table: string) {
  const filters: Array<(r: Row) => boolean> = []
  const q: Record<string, unknown> = {}
  const rows = () => (io.tables[table] ?? []).filter((r) => filters.every((f) => f(r)))
  Object.assign(q, {
    select: () => q, order: () => q, limit: () => q, in: () => q,
    eq: (k: string, v: unknown) => { filters.push((r) => r[k] === undefined || r[k] === v); return q },
    is: (k: string, v: unknown) => { filters.push((r) => (r[k] ?? null) === v); return q },
    single: async () => ({ data: rows()[0] ?? null, error: null }),
    then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null, count: rows().length }).then(resolve),
  })
  return q
} } }))

import { DYNAMIC_PRICE_RISK_INFORMATION } from '@/lib/customer-legal/dynamicPriceConsent'
import SigningPage from '@/app/sign/contract/[token]/page'
import StaffPage from '@/app/admin/customers/[id]/contracts/[contractId]/signature/page'

const DOCUMENT_SHA = 'a'.repeat(64)
const DOCUMENT_HTML = '<article class="contract-document" data-document-sha256="' + DOCUMENT_SHA + '"><h1>Elavtal Kvartspris</h1>'
  + '<p class="contract-checkbox"><label><input type="checkbox" name="contract_checkbox" value="villkor.accept" data-checkbox-key="villkor.accept" required> Jag godkänner avtalsvillkoren.</label></p></article>'

const receipt = (signed = false) => ({
  request_id: 'r', company_id: 'co-a', customer_id: 'k', contract_id: 'ct', company_name: 'Testkraft', customer_name: 'Cecilia Exempel', customer_number: 'K-1',
  contract_name: 'Kvartspris', contract_number: 'AVT-1', contract_type: 'hourly_spot', price_area: 'SE3', starts_at: null,
  expires_at: '2035-01-01T00:00:00Z', signed_at: signed ? '2027-02-03T13:05:00Z' : null, signature_snapshot_sha256: signed ? 'b'.repeat(64) : null,
  legal_versions: [{ id: 'legal-1', module_key: 'general_terms', title: 'Allmänna avtalsvillkor', body: 'Villkorstext' }],
})

async function signingPage(query: Record<string, string> = {}) {
  vi.stubGlobal('React', React)
  return renderToStaticMarkup(await SigningPage({ params: Promise.resolve({ token: 'tok' }), searchParams: Promise.resolve(query) }))
}

beforeEach(() => {
  for (const fn of [io.receipt, io.poa, io.offer, io.state, io.document, io.staffView, io.contract]) fn.mockReset()
  io.receipt.mockResolvedValue(receipt())
  io.poa.mockResolvedValue({ available: true, required: true, siteAddress: 'Kundvägen 2, 234 56 Provby', facilityId: null })
  io.offer.mockResolvedValue({ offered: true })
  io.state.mockResolvedValue('queued')
  io.canWrite = true
  io.identity.mockReset()
  io.identity.mockResolvedValue({ maskedPersonalNumber: null, canDispute: false })
})

describe('the customer signing page with a frozen contract document', () => {
  it('shows the document with its checkboxes inside the signing form, then the terms, then the button', async () => {
    io.document.mockResolvedValue({ status: 'unsigned', html: DOCUMENT_HTML, documentSha256: DOCUMENT_SHA, dynamicPriceConsent: true })
    const html = await signingPage()
    const form = html.slice(html.indexOf('<form'), html.indexOf('</form>'))
    expect(form).toContain(`<input type="hidden" name="contract_document_sha256" value="${DOCUMENT_SHA}"/>`)
    expect(form).toContain('name="contract_checkbox" value="villkor.accept"')
    expect(form.indexOf('Elavtal Kvartspris')).toBeLessThan(form.indexOf('Villkor och juridiska dokument'))
    expect(form.indexOf('Villkor och juridiska dokument')).toBeLessThan(form.indexOf('>Teckna elavtal med betalningsskyldighet</button>'))
    // The risk information is shown with the document's consent box; the old form fields are gone.
    expect(form).toContain(DYNAMIC_PRICE_RISK_INFORMATION[0])
    for (const name of ['power_of_attorney_accepted', 'dynamic_price_consent', 'early_start_requested', 'power_of_attorney_terms_version']) {
      expect(html).not.toContain(`name="${name}"`)
    }
    // The receipt summary is replaced by the document; the terms are listed once.
    expect(html).not.toContain('Avtalsnummer')
    expect(html.match(/Villkor och juridiska dokument/g)).toHaveLength(1)
  })

  it('patch 11: the masked personal number and "Stämmer inte" stay with the document, outside the signing form', async () => {
    io.identity.mockResolvedValue({ maskedPersonalNumber: '19811218-****', canDispute: true })
    io.document.mockResolvedValue({ status: 'unsigned', html: DOCUMENT_HTML, documentSha256: DOCUMENT_SHA, dynamicPriceConsent: false })
    const html = await signingPage()
    expect(html).toContain('19811218-****')
    expect(html).toContain('Stämmer inte')
    const signingForm = html.slice(html.lastIndexOf('<form'), html.lastIndexOf('</form>'))
    expect(signingForm).toContain('name="contract_document_sha256"')
    expect(signingForm).not.toContain('identity_dispute_reason')
    expect(html.indexOf('19811218-****')).toBeLessThan(html.lastIndexOf('<form'))
  })

  it('a fixed-price document shows no risk list', async () => {
    io.document.mockResolvedValue({ status: 'unsigned', html: DOCUMENT_HTML, documentSha256: DOCUMENT_SHA, dynamicPriceConsent: false })
    expect(await signingPage()).not.toContain(DYNAMIC_PRICE_RISK_INFORMATION[0])
  })

  it('explains a refused signing with the refusal text; the query string never adds its own text', async () => {
    io.document.mockResolvedValue({ status: 'unsigned', html: DOCUMENT_HTML, documentSha256: DOCUMENT_SHA, dynamicPriceConsent: false })
    const required = await signingPage({ error: 'contract_checkbox', reason: 'contract_checkbox_required', checkbox: 'villkor.accept' })
    expect(required).toMatch(/role="alert"[^>]*>Kryssa i rutan &quot;[^<]+&quot; för att kunna signera avtalet\.</)
    const forged = await signingPage({ error: 'contract_checkbox', reason: '<script>x</script>', checkbox: '<b>x</b>' })
    expect(forged).toContain('Avtalet kunde inte signeras. Kontrollera kryssrutorna och försök igen.')
    expect(forged).not.toContain('<script>x')
    expect(forged).not.toContain('&lt;script&gt;')
  })

  it('a document that fails its check, or cannot be read, is not shown and cannot be signed', async () => {
    for (const result of [Promise.resolve({ status: 'unverifiable' }), Promise.reject(new Error('read failed'))]) {
      io.document.mockReturnValue(result)
      const html = await signingPage()
      expect(html).not.toContain('>Teckna elavtal med betalningsskyldighet</button>')
      expect(html).not.toContain('name="contract_checkbox"')
      expect(html).not.toContain('name="power_of_attorney_accepted"')
      expect(html).toContain('Avtalet kunde inte hämtas eller kontrolleras just nu, så det kan inte signeras.')
    }
  })

  it('an unverifiable fullmakt gives no button for a document either', async () => {
    io.document.mockResolvedValue({ status: 'unsigned', html: DOCUMENT_HTML, documentSha256: DOCUMENT_SHA, dynamicPriceConsent: false })
    io.poa.mockResolvedValue({ available: false, required: true, siteAddress: '', facilityId: null })
    const html = await signingPage()
    expect(html).not.toContain('>Teckna elavtal med betalningsskyldighet</button>')
    expect(html).toContain('Fullmaktsvillkoren kunde inte verifieras.')
  })

  it('after signing: the document with the signed states, no form', async () => {
    io.receipt.mockResolvedValue(receipt(true))
    io.document.mockResolvedValue({ status: 'signed', html: DOCUMENT_HTML.replace(' required>', ' checked disabled>') })
    const html = await signingPage()
    expect(html).toContain('aria-label="Ditt signerade avtal"')
    expect(html).toContain('checked disabled')
    expect(html).not.toContain('<form')
    expect(html).toContain('Signeringen är registrerad')
  })

  it('signed, but the states cannot be shown: a plain status, no claim about the boxes', async () => {
    io.receipt.mockResolvedValue(receipt(true))
    io.document.mockResolvedValue({ status: 'signed_unavailable' })
    const html = await signingPage()
    expect(html).toContain('Det signerade avtalet kunde inte visas just nu. Signeringen är giltig')
    expect(html).not.toContain('name="contract_checkbox"')
  })

  it('a link without a document keeps the existing page and form', async () => {
    io.document.mockResolvedValue({ status: 'none' })
    const html = await signingPage()
    expect(html).toContain('Avtalsnummer')
    expect(html).toContain('name="power_of_attorney_accepted"')
    expect(html).toContain('name="dynamic_price_consent"')
    expect(html).not.toContain('name="contract_document_sha256"')
  })
})

describe('the staff signing page with a published contract template', () => {
  const facility = { facilityId: null, gridAreaId: null, priceArea: null, address: { street: 'Kundvägen 2', postalCode: null, city: 'Provby' } }
  const view = (overrides: Row = {}) => ({
    status: 'ready', templateTitle: 'Kvartspris privat', templateVersionNumber: 3, missing: [], html: DOCUMENT_HTML.replace(' required>', ' disabled>'),
    documentSha256: DOCUMENT_SHA, editPath: 'draft_update', expectedUpdatedAt: '2027-01-10T08:00:00Z', fields: [], readOnlyNote: null,
    portfolios: [], representative: null, reasonRequired: false, facility, facilityCompletableAtSend: false, ...overrides,
  })

  beforeEach(() => {
    io.tables = {
      customers: [{ id: 'cu', company_id: 'co-a', full_name: 'Cecilia Exempel', email: 'kund@exempel.example' }],
      customer_contracts: [{ id: 'ct', customer_id: 'cu', company_id: 'co-a', status: 'draft', signed_at: null, contract_name: 'Kvartspris' }],
      customer_contract_signature_requests: [],
    }
    io.contract.mockResolvedValue({ id: 'ct', customer_id: 'cu', company_id: 'co-a' })
  })

  async function staffPage() {
    vi.stubGlobal('React', React)
    return renderToStaticMarkup(await StaffPage({ params: Promise.resolve({ id: 'cu', contractId: 'ct' }), searchParams: Promise.resolve({}) }))
  }

  it('mounts the preview and adds the facility fields to the send form', async () => {
    io.staffView.mockResolvedValue(view())
    const html = await staffPage()
    expect(io.contract).toHaveBeenCalledWith('ct', { companyId: 'co-a' })
    expect(io.staffView).toHaveBeenCalledWith({ companyId: 'co-a', contract: expect.objectContaining({ id: 'ct' }) })
    expect(html).toContain('Avtalsdokument från avtalsmallen')
    expect(html).toContain('Kvartspris privat (version 3)')
    const form = html.slice(html.lastIndexOf('<form'), html.lastIndexOf('</form>'))
    expect(form).toContain('name="recipient_email"')
    expect(form).toContain('name="facility_postal_code"')
    // The stored site has no postnummer: it must be entered before sending.
    expect(form).toMatch(/<input required=""[^>]*name="facility_postal_code"/)
    expect(form).not.toMatch(/<input required=""[^>]*name="facility_street"/)
    expect(form).toContain('value="Kundvägen 2"')
    expect(html).toContain('kryssar i rutorna och signerar')
  })

  it('missing values other than the facility address block the send form', async () => {
    io.staffView.mockResolvedValue(view({ status: 'missing_values', html: null, documentSha256: null,
      missing: [{ key: 'pris.manadsavgift', label: 'Månadsavgift', reason: 'Prisplanen saknar månadsavgift.' }] }))
    const html = await staffPage()
    expect(html).toContain('Signeringslänken kan skickas när avtalsdokumentet ovan kan fyllas i.')
    expect(html).not.toContain('name="recipient_email"')
  })

  it('a missing facility address alone keeps the send form, with the address fields to complete', async () => {
    io.staffView.mockResolvedValue(view({ status: 'missing_values', html: null, documentSha256: null, facilityCompletableAtSend: true,
      missing: [{ key: 'anlaggning.adress', label: 'Anläggningens adress', reason: 'Anläggningens adress saknar postnummer.' }] }))
    const html = await staffPage()
    expect(html).toContain('name="recipient_email"')
    expect(html).toContain('name="facility_postal_code"')
  })

  it('an unreadable template blocks the send (fail closed)', async () => {
    io.staffView.mockRejectedValue(new Error('read failed'))
    const html = await staffPage()
    expect(html).toContain('Avtalsmallen kunde inte läsas just nu.')
    expect(html).not.toContain('name="recipient_email"')
  })

  it('without a template the send form is unchanged', async () => {
    io.staffView.mockResolvedValue({ status: 'no_template' })
    const html = await staffPage()
    expect(html).not.toContain('Avtalsdokument från avtalsmallen')
    expect(html).toContain('name="recipient_email"')
    expect(html).not.toContain('name="facility_postal_code"')
    expect(html).toContain('kunden signerar genom att trycka på en enda knapp')
  })

  it('a signed contract reads no template', async () => {
    io.tables.customer_contracts[0] = { ...io.tables.customer_contracts[0], status: 'signed', signed_at: '2027-02-03T13:05:00Z' }
    await staffPage()
    expect(io.contract).not.toHaveBeenCalled()
    expect(io.staffView).not.toHaveBeenCalled()
  })
})
