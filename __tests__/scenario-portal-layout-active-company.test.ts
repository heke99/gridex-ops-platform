// scenario: K26, K25
// K26: the portal header names the active electricity company of the resolved
// context. K25: the customer-service contact comes from that same company's
// branding only; a branding of another company gives no contact link.
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

const io = vi.hoisted(() => ({ context: null as unknown }))
vi.mock('server-only', () => ({}))
vi.mock('@/lib/auth/logoutAction', () => ({ logoutAction: async () => undefined, portalLogoutAction: async () => undefined }))
vi.mock('@/lib/customer-portal/db', () => ({ listPortalCompanyChoices: async () => [], getCustomerPortalContext: async () => io.context }))

import PortalLayout from '@/app/portal/layout'
import { usePortalSupportHref } from '@/app/portal/supportContact'

function SupportProbe() {
  const href = usePortalSupportHref()
  return href ? createElement('a', { href }, 'kontakt') : createElement('span', null, 'ingen kontakt')
}

const alfa = 'aa000000-0000-4000-8000-000000000001'
const beta = 'bb000000-0000-4000-8000-000000000002'
function context(brandingCompany: string, portalName: string) {
  return {
    companyId: alfa, customerIds: ['cc000000-0000-4000-8000-000000000003'], userEmail: 'kund@example.invalid',
    branding: { companyId: brandingCompany, portalName, supportEmail: `support@${portalName.toLowerCase()}.example` },
  }
}
async function render() {
  return renderToStaticMarkup(await PortalLayout({ children: createElement(SupportProbe) }))
}

it('names the active company and links its own customer service', async () => {
  io.context = context(alfa, 'Alfael')
  const html = await render()
  expect(html).toContain('Alfael')
  expect(html).toContain('mailto:support@alfael.example')
  expect(html).not.toContain('Koppla kund')
})

it('withholds a contact that belongs to another company', async () => {
  io.context = context(beta, 'Betael')
  const html = await render()
  expect(html).not.toContain('mailto:')
})
