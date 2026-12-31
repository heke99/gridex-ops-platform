// finding: K15, E01
// Ägarbeslut: kundportalen får bara tenantens egen kontaktväg. Ett okopplat
// konto (K15) har ingen verifierad tenant och får därför ingen plattformsadress.
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ context: null as Record<string, unknown> | null }))
vi.mock('@/lib/customer-portal/db', () => ({ listPortalCompanyChoices: async () => [], getCustomerPortalContext: async () => io.context }))
vi.mock('@/lib/auth/logoutAction', () => ({ logoutAction: vi.fn(), portalLogoutAction: vi.fn() }))
vi.mock('@/app/portal/supportContact', () => ({
  PortalSupportContact: ({ href, children }: { href: string | null; children: React.ReactNode }) =>
    React.createElement('div', { 'data-support-href': href ?? 'none' }, children),
}))

import PortalLayout from '@/app/portal/layout'

const branding = (companyId: string | null, supportEmail: string | null) => ({
  companyId, brandName: 'B', portalName: 'P', supportEmail, websiteUrl: null, logoUrl: null, primaryColor: '#047857',
})

beforeEach(() => { vi.stubGlobal('React', React) })

async function render() {
  return renderToStaticMarkup(await PortalLayout({ children: React.createElement('main', null, 'x') }))
}

it('K15: okopplat konto utan tenant får ingen kontaktadress', async () => {
  io.context = { companyId: null, customerIds: [], branding: branding(null, null) }
  const html = await render()
  expect(html).toContain('data-support-href="none"')
  expect(html).not.toContain('mailto:')
})

it('K15: adress från ett annat bolag än kundens visas aldrig', async () => {
  io.context = { companyId: 'company-A', customerIds: ['customer-A'], branding: branding('company-B', 'kund@bolag-b.se') }
  const html = await render()
  expect(html).toContain('data-support-href="none"')
  expect(html).not.toContain('bolag-b.se')
})

it('E01: kopplad kund får sitt eget bolags adress', async () => {
  io.context = { companyId: 'company-A', customerIds: ['customer-A'], branding: branding('company-A', 'kund@bolag-a.se') }
  const html = await render()
  expect(html).toContain('data-support-href="mailto:kund@bolag-a.se"')
})
