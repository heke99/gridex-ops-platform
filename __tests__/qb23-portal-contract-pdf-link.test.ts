// QB23 (avtalsmallar-plan avsnitt 7): Mina sidor/avtal shows "Ladda ner avtal
// (PDF)" for each signed contract, ended contracts included, and none for an
// unsigned one. The page reads nothing new: the download route
// (app/portal/avtal/[contractId]/pdf/route.ts) checks the customer, the company
// and the hash and refuses in Swedish; see qb23-portal-signed-contract-pdf.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const context = { companyId: '00000000-0000-4000-8000-000000000001', customerIds: ['00000000-0000-4000-8000-000000000011'] }
const contract = (suffix: string, name: string, status: string, signedAt: string | null) => ({
  id: `00000000-0000-4000-8000-000000000${suffix}`, customer_id: context.customerIds[0], site_id: null, contract_name: name,
  contract_type: 'fixed', status, starts_at: '2025-01-01', ends_at: null, signed_at: signedAt, binding_months: 12,
})

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => React.createElement('a', { href }, children),
}))
vi.mock('@/lib/customer-portal/signedContractDocument', () => ({ listPortalContractsWithTerms: async () => new Set(['00000000-0000-4000-8000-000000000102']) }))
vi.mock('@/lib/customer-portal/contractNoticeDates', () => ({ listPortalContractNoticeDates: async () => new Map() }))
vi.mock('@/lib/customer-portal/contractDeliveryEnds', () => ({ listPortalContractDeliveryEnds: async () => new Map() }))
vi.mock('@/lib/customer-portal/db', () => ({
  getCustomerPortalContext: async () => context,
  getPortalSelectedSite: async () => null,
  listPortalSites: async () => [],
  listPortalContractHistory: async () => ({
    contracts: [
      contract('101', 'Avslutat elavtal', 'expired', '2025-01-02T09:00:00Z'),
      contract('102', 'Aktivt elavtal', 'active', '2026-01-02T09:00:00Z'),
      contract('103', 'Osignerat utkast', 'pending_signature', null),
    ],
    nextCursor: null,
  }),
}))

import PortalContractsPage from '@/app/portal/avtal/page'

describe('Ladda ner avtal (PDF) in Mina sidor', () => {
  it('links each signed contract, ended ones included, to its own PDF route; an unsigned one gets no link', async () => {
    const html = renderToStaticMarkup(await PortalContractsPage({ searchParams: Promise.resolve({}) }))
    expect(html).toContain('href="/portal/avtal/00000000-0000-4000-8000-000000000101/pdf"')
    expect(html).toContain('href="/portal/avtal/00000000-0000-4000-8000-000000000102/pdf"')
    expect(html).not.toContain('href="/portal/avtal/00000000-0000-4000-8000-000000000103/pdf"')
    expect(html.match(/Ladda ner avtal \(PDF\)/g)).toHaveLength(2)
  })

  it('links the full terms (lag 2005:59 2 kap. 4 §) of a contract that has them', async () => {
    const html = renderToStaticMarkup(await PortalContractsPage({ searchParams: Promise.resolve({}) }))
    expect(html).toContain('href="/portal/avtal/00000000-0000-4000-8000-000000000102/villkor"')
    expect(html.match(/Ladda ner villkoren \(PDF\)/g)).toHaveLength(1)
  })
})
