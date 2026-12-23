// OPS-1711-60 (PR #1123): contract status gets its own tone instead of one green badge.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const fixture = vi.hoisted(() => ({ status: 'active' as string | null }))

vi.mock('next/link', () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) =>
    React.createElement('a', { href }, children),
}))
vi.mock('@/lib/customer-portal/signedContractDocument', () => ({ listPortalContractsWithTerms: async () => new Set() }))
vi.mock('@/lib/customer-portal/contractNoticeDates', () => ({ listPortalContractNoticeDates: async () => new Map() }))
vi.mock('@/lib/customer-portal/contractDeliveryEnds', () => ({ listPortalContractDeliveryEnds: async () => new Map() }))
vi.mock('@/lib/customer-portal/db', () => ({
  getCustomerPortalContext: async () => ({ companyId: 'c', customerIds: ['u'] }),
  getPortalSelectedSite: async () => null,
  listPortalSites: async () => [],
  listPortalContractHistory: async () => ({
    contracts: [{
      id: 'k1', customer_id: 'u', site_id: null, contract_name: 'Syntetiskt elavtal', contract_type: 'fixed',
      status: fixture.status, starts_at: '2026-01-01', ends_at: null, binding_months: 12,
    }],
    nextCursor: null,
  }),
}))

import PortalContractsPage from '@/app/portal/avtal/page'

async function badge(status: string | null) {
  fixture.status = status
  const html = renderToStaticMarkup(await PortalContractsPage({ searchParams: Promise.resolve({}) }))
  const m = html.match(/<span class="(rounded-full border [^"]*px-3 py-1[^"]*)">([^<]+)<\/span>/)
  return { classes: m?.[1] ?? '', label: m?.[2] ?? '' }
}

describe('OPS-1711-60 portal contract status badge', () => {
  it.each(['active', 'signed'])('%s is positive', async (s) => {
    expect((await badge(s)).classes).toContain('emerald')
  })
  it.each(['cancelled', 'terminated', 'expired', 'draft'])('%s is not green', async (s) => {
    expect((await badge(s)).classes).not.toContain('emerald')
  })
  it('pending_signature is amber and signature_failed is rose', async () => {
    expect((await badge('pending_signature')).classes).toContain('amber')
    expect((await badge('signature_failed')).classes).toContain('rose')
  })
  it('unknown status is neutral with a check label', async () => {
    const b = await badge('weird')
    expect(b.classes).not.toContain('emerald')
    expect(b.label).toBe('Okänd status – kontakta kundservice')
  })
})
