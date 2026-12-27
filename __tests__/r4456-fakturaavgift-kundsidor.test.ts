// r4456: 25.18c
// Kundens egna sidor säger att fakturaavgiften inte tas ut och inte får finnas i nya avtal. Alla uppgifter är påhittade.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeAll, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ contract: {} as Record<string, unknown> }))
vi.mock('next/link', () => ({ default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children) }))
vi.mock('@/lib/customer-portal/contractNoticeDates', () => ({ listPortalContractNoticeDates: async () => new Map() }))
vi.mock('@/lib/customer-portal/contractDeliveryEnds', () => ({ listPortalContractDeliveryEnds: async () => new Map() }))
vi.mock('@/lib/customer-portal/db', () => ({
  getCustomerPortalContext: async () => ({ companyId: 'c', customerIds: ['u'] }), getPortalSelectedSite: async () => null, listPortalSites: async () => [],
  listPortalContractHistory: async () => ({ contracts: [{ id: 'k1', customer_id: 'u', site_id: null, contract_name: 'Elavtal, prov', contract_type: 'fixed', status: 'active', starts_at: '2026-01-01', ends_at: null, ...io.contract }], nextCursor: null }),
}))
vi.mock('@/lib/customer-contracts/onlineSigning', () => ({
  loadOnlineSignatureReceipt: async () => ({ request_id: 'r', company_id: 'c', company_name: 'Elbolaget', customer_name: 'K', customer_number: '1', contract_name: 'A', contract_number: '2', contract_type: 'fixed', price_area: 'SE3',
    starts_at: null, expires_at: '2030-01-01T00:00:00Z', signed_at: null, signature_snapshot_sha256: null, legal_versions: [] }),
  loadOnlineSignaturePoaTerms: async () => null, frozenPriceSummary: () => 'pris', ONLINE_POA_TERMS_VERSION: 'unit',
}))
vi.mock('@/lib/customer-contracts/confirmationDelivery', () => ({ loadContractConfirmationState: async () => null }))
vi.mock('@/app/sign/contract/[token]/actions', () => ({ signContractAction: vi.fn() }))
vi.mock('@/app/sign/contract/[token]/SignSubmitButton', () => ({ default: () => null }))

beforeAll(() => { vi.stubGlobal('React', React) })
const text = (html: string) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ')

it.each<[number | null, string, RegExp]>([
  [19, 'consumption', /Fakturaavgift: tas inte ut/], [0, 'consumption', /Fakturaavgift: 0/], [null, 'consumption', /Fakturaavgift: —/], [19, 'production', /Fakturaavgift: 19/],
])('portalen visar avgiften %s kr för %s', async (fee, direction, shown) => {
  io.contract = { invoice_fee_sek: fee, energy_direction: direction }
  const { default: Page } = await import('@/app/portal/avtal/page')
  expect(text(renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) })))).toMatch(shown)
})

it('signeringssidan säger att avgiften inte får finnas i nya avtal, utan startdag', async () => {
  const { default: Page } = await import('@/app/sign/contract/[token]/page')
  const page = text(renderToStaticMarkup(await Page({ params: Promise.resolve({ token: 'tok' }), searchParams: Promise.resolve({ error: 'new_agreement_needed' }) })))
  expect(page).toContain('Det innehåller en fakturaavgift som inte får finnas i nya avtal. Be din elhandlare om ett nytt avtal.')
  expect(page).not.toContain('2027')
})
