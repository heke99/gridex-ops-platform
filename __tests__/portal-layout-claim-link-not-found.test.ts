// scenario: K04, K11, K12
import { existsSync } from 'node:fs'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ customerIds: [] as string[] }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth/logoutAction', () => ({ logoutAction: async () => {}, portalLogoutAction: async () => {} }))
vi.mock('@/lib/customer-portal/db', () => ({ listPortalCompanyChoices: async () => [],
  getCustomerPortalContext: async () => ({
    userEmail: 'kund@example.invalid', companyId: null, customerIds: state.customerIds, customers: [],
    branding: { portalName: 'Mina sidor', companyId: null, supportEmail: null },
  }),
}))

import PortalLayout from '@/app/portal/layout'

it('shows Koppla kund only for an account without a customer link', async () => {
  state.customerIds = []
  expect(renderToStaticMarkup(await PortalLayout({ children: null }))).toContain('/portal/koppla-kund')
  state.customerIds = ['00000000-0000-4000-8000-000000000002']
  expect(renderToStaticMarkup(await PortalLayout({ children: null }))).not.toContain('/portal/koppla-kund')
})

it('has a Swedish portal not-found page linking to the invoice list', async () => {
  expect(existsSync('app/portal/not-found.tsx')).toBe(true)
  const { default: NotFound } = await import('@/app/portal/not-found')
  const html = renderToStaticMarkup(NotFound())
  expect(html).toContain('hittades inte')
  expect(html).toContain('href="/portal/fakturor"')
})
