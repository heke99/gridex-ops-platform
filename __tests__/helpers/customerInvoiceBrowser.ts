// r4456: 19.5. Riktiga läsvyer med samma bolagsval som i den lokala kundresan.
import { createElement, type ComponentProps } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { prerenderToNodeStream } from 'react-dom/static'
import { text } from 'node:stream/consumers'
import { expect, vi } from 'vitest'
import type { Shot } from './ownerScreenshots'
import type { Page } from '@playwright/test'
import type { NativeRestStack } from './nativeRestStack'
import CustomerWorkspaceNav from '@/components/admin/customers/CustomerWorkspaceNav'
import { tenantWorkspaceGroups } from '@/app/admin/customers/[id]/workspaceGroups'
import {
  CUSTOMER_WORKSPACE_TABS, canShowCustomerWorkspaceTab, customerTabHref, normalizeWorkspaceTab,
} from '@/app/admin/customers/[id]/page.part-1'
import { readCustomerMeterImportOutcomes } from '@/lib/billing/readCustomerMeterImportOutcomes'
import CustomerBillingMeteringCard from '@/components/admin/customers/CustomerBillingMeteringCard'
import AdminBillingPage from '@/app/admin/billing/page'
import InvoiceReviewDetailPage from '@/app/admin/billing/invoices/[id]/page'
import {
  listBillingUnderlaysByCustomerId, listMeteringValuesByCustomerId,
  listGridOwnerDataRequestsByCustomerId, listOutboundRequestsByCustomerId,
} from '@/lib/cis/db'

const reader = vi.hoisted(() => ({ companyId: '', userId: '' }))
vi.mock('next/navigation', async load => ({
  ...await load<typeof import('next/navigation')>(), useRouter: () => ({}),
}))
vi.mock('@/components/admin/AdminHeader', () => ({ default: () => null }))
vi.mock('@/components/admin/ui/AdminActionsMenu', () => ({ default: () => null }))
vi.mock('@/lib/admin/actionPresentation', () => ({
  canPresentOperationalAction: async () => false, canPresentCompanyOperationalAction: async () => false,
}))
vi.mock('@/lib/auth/requirePermissionServer', () => ({
  requirePermissionServer: async (permission: string) => {
    expect(permission).toBe('billing_underlay.read')
    return { ...reader, roles: [], permissions: [permission] }
  },
}))
vi.mock('@/lib/tenant/adminScope', async load => ({
  ...await load<typeof import('@/lib/tenant/adminScope')>(),
  resolveAdminSelectedCompanyReadScope: async () => ({ companyId: reader.companyId, isPlatformAdmin: false }),
}))

type Card = ComponentProps<typeof CustomerBillingMeteringCard>
type Draft = { id: string; customer_number: string; customer_name: string; kwh: number; amount: number; month: string; status: string }
const clean = (s: string) => s.replace(/\s+/g,' ')

export function invoiceScreens(stack: NativeRestStack, company: { id: string; actor: string }, customerId: string) {
  const companyId = company.id
  const draft = async () => {
    const { rows } = await stack.db().query<Draft>(`
      select i.id, c.customer_number, i.total_kwh::float8 kwh, i.amount_inc_vat::float8 amount, p.status,
        coalesce(nullif(trim(c.company_name),''),nullif(trim(concat_ws(' ',c.first_name,c.last_name)),''),c.customer_number) as customer_name,
        to_char(make_date(u.underlay_year,u.underlay_month,1),'YYYY-MM') as month
      from invoice_export_items i join billing_underlays u on u.company_id=i.company_id and u.id=i.billing_underlay_id
        join customer_invoices p on p.company_id=i.company_id and p.invoice_export_item_id=i.id
        join customers c on c.company_id=i.company_id and c.id=i.customer_id
      where i.company_id=$1 and i.customer_id=$2 and u.customer_id=$2`, [companyId, customerId])
    expect(rows).toHaveLength(1)
    expect(rows[0].status).toBe('draft')
    return rows[0]
  }
  async function render(url: URL) {
    Object.assign(reader, { companyId, userId: company.actor })
    if (url.pathname === '/admin/customers/' + customerId) {
      const activeTab = normalizeWorkspaceTab(url.searchParams.get('tab'))
      if (activeTab === 'overview') {
        const groups = tenantWorkspaceGroups(tab => canShowCustomerWorkspaceTab(tab, false, true))
        return renderToStaticMarkup(createElement(CustomerWorkspaceNav, {
          activeTab,
          groups: groups.map(group => ({
            ...group, tabs: group.tabs.map(id => ({
              id, label: CUSTOMER_WORKSPACE_TABS.find(tab => tab.id === id)!.label, href: customerTabHref(customerId, id),
            })),
          })),
        }))
      }
      expect(activeTab).toBe('billing-metering')
      const options = { companyId, limit: 100 }
      const [sites, points, meteringValues, billingUnderlays, dataRequests, outboundRequests] = await Promise.all([
        stack.db().query<Card['sites'][number]>('select * from customer_sites where company_id=$1 and customer_id=$2',[companyId, customerId]),
        stack.db().query<Card['meteringPoints'][number]>('select * from metering_points where company_id=$1 and customer_id=$2',[companyId, customerId]),
        listMeteringValuesByCustomerId(customerId, options),
        listBillingUnderlaysByCustomerId(customerId, options),
        listGridOwnerDataRequestsByCustomerId(customerId, { companyId, limit: 50 }),
        listOutboundRequestsByCustomerId(customerId, { companyId, limit: 50 }),
      ])
      const meterImportOutcomes = await readCustomerMeterImportOutcomes({
        companyId, customerId, actorUserId: company.actor, requestIds: dataRequests.map(row => row.id),
      })
      return renderToStaticMarkup(createElement(CustomerBillingMeteringCard, {
        customerId, sites: sites.rows, meteringPoints: points.rows, meteringValues, billingUnderlays,
        canReadBilling: true, isPlatformAdmin: false, gridOwners: [], dataRequests, outboundRequests, meterImportOutcomes,
      }))
    }
    const invoice = await draft()
    if (url.pathname === '/admin/billing') {
      expect(url.searchParams.get('customer')).toBe(customerId)
      expect(url.searchParams.get('month')).toBe(invoice.month)
      // Även samlingsfakturornas del av sidan läser asynkront.
      const page = await AdminBillingPage({ searchParams: Promise.resolve(Object.fromEntries(url.searchParams)) })
      const { prelude } = await prerenderToNodeStream(page)
      return text(prelude)
    }
    expect(url.pathname).toBe('/admin/billing/invoices/' + invoice.id)
    return renderToStaticMarkup(await InvoiceReviewDetailPage({ params: Promise.resolve({ id: invoice.id }) }))
  }
  async function check(page: Page, shot?: Shot) {
    const invoice = await draft()
    const usage = new Intl.NumberFormat('sv-SE', { maximumFractionDigits: 3 }).format(invoice.kwh) + ' kWh'
    const amount = new Intl.NumberFormat('sv-SE', { currency: 'SEK', style: 'currency' }).format(invoice.amount)
    const verify = (content: string, customer: string) => {
      expect(clean(content)).toContain(clean(customer))
      expect(clean(content)).toContain(clean(usage))
      expect(clean(content)).toContain(clean(amount))
    }
    await shot?.('09-kort')
    await page.getByRole('link', { name: 'Fakturor', exact: true }).click()
    const link = page.getByRole('link', { name: 'Öppna fakturor', exact: true })
    await link.waitFor()
    expect(await page.locator('body').innerText()).toContain(invoice.month)
    await shot?.('10-matvarden')
    await link.click()
    const detail = page.getByRole('link', { name: 'Visa faktura', exact: true })
    verify(await detail.locator('xpath=ancestor::tr').innerText(), invoice.customer_number)
    await shot?.('11-fakturor')
    await detail.click()
    await page.waitForURL('**/admin/billing/invoices/' + invoice.id)
    await shot?.('12-faktura')
    verify(await page.locator('body').innerText(), invoice.customer_name)
  }
  return { render, check }
}
