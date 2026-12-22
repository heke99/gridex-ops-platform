// finding: E01, K15
// Ägarbeslut: OPS visar eller använder aldrig en plattformskontaktadress.
// Kontaktväg kommer bara från det verifierade bolagets (tenantens) egna uppgifter.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({
  receipt: vi.fn(), poa: vi.fn(), state: vi.fn(),
  company: null as Record<string, unknown> | null,
  companyFilters: [] as Array<[string, unknown]>,
}))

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
vi.mock('@/lib/supabase/service', () => ({
  supabaseService: {
    from: (table: string) => {
      expect(table).toBe('companies')
      const query = {
        select: () => query,
        eq: (column: string, value: unknown) => { io.companyFilters.push([column, value]); return query },
        maybeSingle: async () => ({ data: io.company, error: null }),
      }
      return query
    },
  },
}))

import ContractSigningPage from '@/app/sign/contract/[token]/page'
import { loadVerifiedCompanySupportMailto } from '@/app/sign/contract/[token]/companyContact'

const PLATFORM_ADDRESSES = ['plattform@gridex.example', 'support@gridex.se', 'no-reply@gridex.se']

beforeEach(() => {
  vi.stubGlobal('React', React)
  io.receipt.mockReset(); io.poa.mockReset(); io.state.mockReset()
  io.company = null
  io.companyFilters.length = 0
  // Även om en plattformsavsändare är konfigurerad får den inte bli kundens kontaktväg.
  vi.stubEnv('PLATFORM_FALLBACK_FROM_EMAIL', PLATFORM_ADDRESSES[0])
  vi.stubEnv('DEFAULT_FROM_EMAIL', PLATFORM_ADDRESSES[0])
})
afterEach(() => { vi.unstubAllEnvs() })

const receipt = {
  request_id: 'r', company_id: 'company-A', company_name: 'Elbolaget', customer_name: 'K', customer_number: '1',
  contract_name: 'A', contract_number: '2', contract_type: 'fixed', price_area: 'SE3', starts_at: null,
  expires_at: '2030-01-01T00:00:00Z', signed_at: '2030-01-01T00:00:00Z',
  signature_snapshot_sha256: null, legal_versions: [],
}

async function render(token = 'tok') {
  return renderToStaticMarkup(await ContractSigningPage({ params: Promise.resolve({ token }) }))
}

function expectNoPlatformContact(html: string) {
  for (const address of PLATFORM_ADDRESSES) expect(html).not.toContain(address)
}

describe('E01/K15: ingen plattformskontaktadress i OPS', () => {
  it('E01: utgången signeringslänk visar ingen kontaktadress alls när bolaget inte kan verifieras', async () => {
    const rejected = Object.assign(new Error('expired'), { code: '55000', message: 'signature_link_expired' })
    io.receipt.mockRejectedValue(rejected)
    const html = await render()
    expect(html).toContain('Kontakta din elhandlare')
    expect(html).not.toContain('mailto:')
    expectNoPlatformContact(html)
  })

  it('E01: misslyckad bekräftelse visar det verifierade bolagets egen adress, aldrig plattformens', async () => {
    io.receipt.mockResolvedValue(receipt)
    io.state.mockResolvedValue('failed')
    io.company = { support_email: 'kundservice@elbolaget.se', branding: {} }
    const html = await render()
    expect(html).toContain('mailto:kundservice@elbolaget.se')
    expectNoPlatformContact(html)
    expect(io.companyFilters).toEqual([['id', 'company-A']])
  })

  it('K15: bolag utan egen kontaktadress får ingen ersättningsadress från plattformen', async () => {
    io.company = { support_email: null, branding: { support_email: '  ' } }
    await expect(loadVerifiedCompanySupportMailto('company-A')).resolves.toBeNull()
    io.company = null
    await expect(loadVerifiedCompanySupportMailto('company-A')).resolves.toBeNull()
  })

  it('K15: bolagets varumärkesadress går före bolagsadressen och båda är tenantens egna', async () => {
    io.company = { support_email: 'info@elbolaget.se', branding: { support_email: 'hjalp@elbolaget.se' } }
    await expect(loadVerifiedCompanySupportMailto('company-A')).resolves.toBe('mailto:hjalp@elbolaget.se')
    io.company = { support_email: 'info@elbolaget.se', branding: { support_email: 'inte-en-adress' } }
    await expect(loadVerifiedCompanySupportMailto('company-A')).resolves.toBe('mailto:info@elbolaget.se')
  })
})
